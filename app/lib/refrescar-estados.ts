// app/lib/refrescar-estados.ts
// Capa 2 del estado de Mercado Público: refresco AUTORITATIVO desde la API para las licitaciones
// ASIGNADAS (negocios) que siguen vivas. El estado (CodigoEstado) se cachea al asignar y NO se
// actualiza solo; estado-mp.ts (Capa 1) solo deriva Publicada→Cerrada por FECHA. Los estados
// terminales que la fecha NO puede saber —Cerrada(6), Desierta(7), Adjudicada(8), Revocada(18),
// Suspendida(19)— requieren consultar la API. Aquí, por cada código asignado vivo, 1 llamada a MP;
// si el estado real difiere y es DEFINITIVO, se escribe `licitacion_estado` en AMBAS tablas:
//   · negocios             → lo ven el detalle del negocio, la lista y Análisis.
//   · alertas_licitaciones → lo ve el radar/buscador (las asignadas también viven ahí).
// Como el front lee `licitacion_estado` vía los helpers de estado-mp.ts en todas las vistas, con
// solo actualizar la columna los badges muestran el estado real en todos lados, sin tocar el front.
//
// Usa la API oficial (api.mercadopublico.cl), que NO exige IP chilena → corre donde sea. Best-effort
// y acotado en tiempo: se engancha como paso final del cron /api/cron/alertas. Las POSTULADAS se
// refrescan aparte (procesar-postuladas.ts, que además promueve a ADJUDICADA/PERDIDA), así que aquí
// se excluyen para no duplicar trabajo.

import pool from '@/app/lib/db';
import { getMercadoPublicoClient } from '@/app/lib/mercado-publico';
import { CODIGO_ESTADO_MP, codigoEstadoMP } from '@/app/lib/estado-mp';
import { registrarActividad } from '@/app/lib/actividad';
import { registrarEvento } from '@/app/lib/historial';
import { enviarCorreoCambio } from '@/app/lib/email';
import { ahoraChileSQL } from '@/app/lib/tz';
import { adjudicacionPorCliente, construirConReadjudicacion, enriquecer, guardarCache } from '@/app/lib/adjudicacion';
import { avisarResultadoLicitacion } from '@/app/lib/avisar-resultado-licitacion';
import { destinatariosDe, reservarCorreo } from '@/app/lib/avisos-destinatarios';
import { encolarAvisoWhatsapp } from '@/app/lib/whatsapp-avisos';
import type { Licitacion } from '@/app/types/mercado-publico.types';

const CODIGO_CONCURRENCIA = 4;       // detalles de MP consultados en paralelo
const PRESUPUESTO_MS       = 25_000; // tope de tiempo del paso (margen bajo maxDuration del cron)
const TIMEOUT_DETALLE_MS   = 8_000;  // timeout por llamada a MP
const MAX_CODIGOS          = 400;    // backstop de cuántos códigos se sondean por corrida

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

// Con CODIGO_CONCURRENCIA=4 en ráfaga (sin espera), la API de MP responde 429 (rate-limit) en
// la mayoría de las llamadas — medido en vivo: 14/20 con 429. `obtenerPorCodigoRapido` no distingue
// eso de "no existe" y devuelve null, así que la mitad del trabajo se perdía en silencio (estados Y
// fecha_fin_preguntas). Mismo patrón de backoff que `enriquecerYCachear` (licitaciones-cache.ts),
// pero por-código (no serializa todo el lote): hasta 3 reintentos con espera creciente ante 429.
async function obtenerConReintento(
  client: ReturnType<typeof getMercadoPublicoClient>,
  codigo: string,
  timeoutMs: number,
  maxReintentos = 3,
  baseDelayMs = 700,
  maxDelayMs = 5_000,
) {
  let delay = baseDelayMs;
  for (let intento = 0; intento <= maxReintentos; intento++) {
    const { lic, status } = await client.obtenerDetalleConEstado(codigo, timeoutMs);
    if (status !== 429) return lic;
    if (intento === maxReintentos) return null;
    await sleep(delay);
    delay = Math.min(Math.round(delay * 1.7), maxDelayMs);
  }
  return null;
}

// Estados DEFINITIVOS que solo la API sabe (la fecha no los deriva). Si MP reporta uno de estos
// y difiere del cacheado, se persiste. Publicada(5) no se persiste (no aporta sobre la fecha).
const ESTADOS_DEFINITIVOS = new Set([6, 7, 8, 18, 19]);

// Estados que DISPARAN CORREO y WhatsApp a encargado + admins + Compras (decisión del dueño, 09-nov-2026). El resto de terminales
// (Adjudicada/Suspendida) igual se persisten y avisan por campana, pero sin correo.
const ESTADOS_CON_CORREO = new Set(['Cerrada', 'Revocada', 'Desierta']);

// Estados del pipeline YA resueltos: no se refrescan aquí (POSTULADA la maneja procesar-postuladas).
const PIPELINE_RESUELTOS = ['POSTULADA', 'ADJUDICADA', 'PERDIDA', 'REVOCADA', 'DESIERTA', 'DESCARTADA'];

// Detección de estado terminal por NOMBRE. IMPORTANTE: MP usa códigos INCONSISTENTES para el mismo
// estado (verificado en vivo: 2831-17-LR26 "Revocada" llega como CodigoEstado 15, no 18), así que
// comparar solo por número se pierde casos reales. El texto ("Revocada"/"Desierta"/…) es fiable:
// el cliente lo expone en EstadoNombre (cae al Estado crudo de la API cuando el código no está en
// el mapa). Se resuelve por nombre primero y, de respaldo, por el código conocido.
const TERMINALES_POR_NOMBRE: Array<[RegExp, string]> = [
  [/revocad/, 'Revocada'],
  [/desiert/, 'Desierta'],
  [/adjudicad/, 'Adjudicada'],
  [/suspend/, 'Suspendida'],
  [/cerrad/, 'Cerrada'],
];

function normNombre(s: string | number | null | undefined): string {
  return (s ?? '').toString().normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

const fmtCLP = (n: number) =>
  new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP', maximumFractionDigits: 0 }).format(n);

// Nombre canónico del estado DEFINITIVO de la licitación (uno de los 5 terminales), o null si sigue
// publicada / no es terminal. Por NOMBRE primero (robusto ante códigos MP variables), luego por código.
export function estadoDefinitivoCanonico(lic: { EstadoNombre?: string; CodigoEstado?: number | null }): string | null {
  const texto = normNombre(lic.EstadoNombre);
  for (const [re, nombre] of TERMINALES_POR_NOMBRE) if (re.test(texto)) return nombre;
  const cod = codigoEstadoMP(lic.CodigoEstado ?? null);
  if (cod != null && ESTADOS_DEFINITIVOS.has(cod)) return CODIGO_ESTADO_MP[cod] ?? null;
  return null;
}

// ── Barrido DETERMINISTA (sin API): Publicada vencida → Cerrada, en TODA la base ──────────────
// El estado terminal más común (Cerrada por cierre) NO necesita la API: es pura fecha. Este barrido
// persiste `licitacion_estado='Cerrada'` para cada licitación cuyo cierre ya pasó y que sigue figurando
// Publicada, en negocios (cualquier pipeline, incluidas POSTULADA/etc.: es el estado de MP, no el
// nuestro) y en el radar (alertas_licitaciones). Es barato (2 UPDATEs), cubre las ~1000+ que hoy están
// desactualizadas y se corre en cada cron. SILENCIOSO: no dispara campana/correo (un cierre por fecha
// es predecible y son demasiadas para notificar). Los estados que la fecha NO puede saber
// (Revocada/Desierta/Adjudicada) se refrescan desde la API por separado, y esos SÍ notifican (asignadas).
export async function marcarCerradasPorFecha(): Promise<{ negocios: number; radar: number }> {
  // Publicada, código '5', o sin estado; con cierre en el pasado.
  //
  // OJO ZONA HORARIA: NO comparar contra NOW() del servidor MySQL de Bluehost — corre en OTRA
  // zona (verificado: 2h atrasado respecto a Chile) y con eso una licitación recién se
  // considera "cerrada" hasta 2h después de que cerró de verdad. Se pasa la hora de pared
  // chilena como parámetro (mismo patrón que el resto del código, ver app/lib/tz.ts).
  const pub = `(licitacion_estado IS NULL OR licitacion_estado IN ('Publicada','5'))`;
  const venc = `licitacion_cierre IS NOT NULL AND licitacion_cierre < ?`;
  const ahora = ahoraChileSQL();
  let negocios = 0, radar = 0;
  try {
    // OJO: NO se toca updated_at (evita falsear el semáforo de frescura del negocio).
    const [rn] = await pool.query(
      `UPDATE negocios SET licitacion_estado = 'Cerrada' WHERE activo = TRUE AND ${pub} AND ${venc}`,
      [ahora],
    ) as any[];
    negocios = (rn as any)?.affectedRows ?? 0;
  } catch (e) { console.error('[refrescar-estados] barrido negocios falló:', String(e)); }
  try {
    const [rr] = await pool.query(
      `UPDATE alertas_licitaciones SET licitacion_estado = 'Cerrada' WHERE ${pub} AND ${venc}`,
      [ahora],
    ) as any[];
    radar = (rr as any)?.affectedRows ?? 0;
  } catch (e) { console.error('[refrescar-estados] barrido radar falló:', String(e)); }
  if (negocios || radar) console.log(`[refrescar-estados] barrido Cerrada por fecha: ${negocios} negocios, ${radar} radar`);
  return { negocios, radar };
}

// Persiste la fecha de cierre de preguntas (campo OFICIAL `FechaFinPreguntas` de la API de MP —
// no confundir con `preguntas_respuestas_cache`, que es el scraper del FORO de preguntas/respuestas,
// más lento y pensado para otra cosa). Viene GRATIS en la misma respuesta que ya pedimos para el
// estado, así que se guarda de paso en cada refresco (bulk cada 2h + on-demand al abrir/asignar):
// alimenta el slider "Destacadas" de Negocios sin ninguna llamada extra a MP. Best-effort.
async function persistirFechaFinPreguntas(codigo: string, lic: { FechaFinPreguntas?: string }): Promise<void> {
  if (!lic.FechaFinPreguntas) return;
  const fecha = new Date(lic.FechaFinPreguntas);
  if (isNaN(fecha.getTime())) return;
  try {
    await pool.query(
      `UPDATE negocios SET fecha_fin_preguntas = ?
       WHERE licitacion_codigo = ? AND activo = TRUE
         AND (fecha_fin_preguntas IS NULL OR fecha_fin_preguntas <> ?)`,
      [fecha, codigo, fecha],
    );
  } catch { /* columna puede no existir aún (migración 46 pendiente) — no bloquear el refresco */ }
}

// Umbral para considerar un cambio de fecha REAL (no ruido de redondeo al ida-y-vuelta entre la
// API y MySQL). Mismo criterio que licitaciones-cache.ts (5 min), redefinido acá para no crear un
// import circular (licitaciones-cache.ts ya importa notificarCambioFechaCierre DESDE este archivo).
const UMBRAL_CAMBIO_FECHA_MS = 5 * 60 * 1000;

// Detecta y persiste un cambio REAL de fecha de cierre para un negocio asignado. Bug real
// (caso 552975-50-LE26): el organismo movió el cierre de 23-jul a 27-jul y `negocios.licitacion_cierre`
// se quedó con el valor viejo — nada lo refrescaba tras la asignación, así que el calendario/
// lista/semana de Negocios seguía mostrando la fecha vencida. `notificarCambioFechaCierre` (abajo)
// YA EXISTÍA (con su campana+correo a admin+asignado) pero nadie la llamaba con la fecha nueva
// persistida: solo se disparaba desde el enriquecimiento del RADAR general (licitaciones-cache.ts),
// que no prioriza las ya asignadas. Aquí sí: corre en el mismo refresco que ya consulta MP para el
// estado (bulk cada ~4h vía /api/cron/alertas + cada 2h si alguien tiene Negocios abierto + al
// asignar/abrir el detalle) — sin llamadas extra a MP ni cron nuevo.
async function persistirCambioFechaCierre(codigo: string, fechaCierreRaw: string | undefined): Promise<void> {
  if (!fechaCierreRaw) return;
  const nueva = new Date(fechaCierreRaw);
  if (isNaN(nueva.getTime())) return;
  try {
    const [rows] = await pool.query(
      `SELECT licitacion_cierre FROM negocios WHERE licitacion_codigo = ? AND activo = TRUE LIMIT 1`,
      [codigo],
    ) as any[];
    const row = (rows as any[])[0];
    if (!row) return; // sin negocio activo con este código
    const anterior = row.licitacion_cierre ? new Date(row.licitacion_cierre) : null;
    if (anterior && Math.abs(nueva.getTime() - anterior.getTime()) < UMBRAL_CAMBIO_FECHA_MS) return; // sin cambio real

    await pool.query(
      `UPDATE negocios SET licitacion_cierre = ? WHERE licitacion_codigo = ? AND activo = TRUE`,
      [nueva, codigo],
    );
    // El radar (alertas_licitaciones) se alinea de paso — mismo patrón que el estado más abajo.
    await pool.query(
      `UPDATE alertas_licitaciones SET licitacion_cierre = ? WHERE licitacion_codigo = ?`,
      [nueva, codigo],
    ).catch(() => {});

    // Si el cierre se movió al FUTURO, el barrido por fecha (marcarCerradasPorFecha) ya la había
    // dejado en 'Cerrada': se reabre, o la ficha seguiría diciendo «Cerrada» con plazo vigente
    // (1080089-59-LP26: cierre 09→11-dic). Solo reabre las marcadas por fecha; si MP dijera otro
    // estado terminal, lo corrige el flujo de estado más abajo.
    if (nueva.getTime() > Date.now()) {
      await pool.query(
        `UPDATE negocios SET licitacion_estado = 'Publicada' WHERE licitacion_codigo = ? AND activo = TRUE AND licitacion_estado = 'Cerrada'`,
        [codigo],
      ).catch(() => {});
      await pool.query(
        `UPDATE alertas_licitaciones SET licitacion_estado = 'Publicada' WHERE licitacion_codigo = ? AND licitacion_estado = 'Cerrada'`,
        [codigo],
      ).catch(() => {});
    }

    if (anterior) {
      console.log(`[refrescar-estados] ${codigo}: cierre ${anterior.toISOString()} → ${nueva.toISOString()}`);
      await notificarCambioFechaCierre(codigo, anterior, nueva).catch(e =>
        console.error(`[refrescar-estados] notificar cambio de fecha "${codigo}" falló:`, String(e)));
    }
  } catch (e) {
    console.error(`[refrescar-estados] persistirCambioFechaCierre "${codigo}" falló:`, String(e));
  }
}

// Persiste el estado en negocios + alertas y, SI hubo transición real, notifica una sola vez.
// El UPDATE es ATÓMICO con guardia `licitacion_estado <> ?`: affectedRows>0 ⇒ cambió de verdad,
// aun si dos corridas (cron + on-demand) coinciden → la notificación no se duplica.
// notificar: si dispara campana/correo/historial cuando hay transición. true para asignadas en vivo
// (cron/on-demand); false para BACKFILL inicial (evita inundar de correos por cambios históricos) y
// para el barrido del radar (no hay a quién avisar de 10k licitaciones no asignadas).
export async function persistirYNotificar(codigo: string, nombre: string, notificar = true, lic?: Licitacion): Promise<boolean> {
  const [res] = await pool.query(
    `UPDATE negocios SET licitacion_estado = ?, updated_at = NOW()
     WHERE licitacion_codigo = ? AND activo = TRUE
       AND (licitacion_estado IS NULL OR licitacion_estado <> ?)`,
    [nombre, codigo, nombre],
  ) as any[];
  const cambioNegocio = ((res as any)?.affectedRows ?? 0) > 0;
  // El radar (tabla alertas_licitaciones) se alinea siempre (idempotente); no gatilla notificación
  // por sí solo. Puede haber varias filas por código (una por perfil): se actualizan todas.
  const [resR] = await pool.query(
    `UPDATE alertas_licitaciones SET licitacion_estado = ?
     WHERE licitacion_codigo = ? AND (licitacion_estado IS NULL OR licitacion_estado <> ?)`,
    [nombre, codigo, nombre],
  ).catch(() => [{ affectedRows: 0 }] as any[]);
  const cambioRadar = ((resR as any)?.affectedRows ?? 0) > 0;

  // Solo notificamos si cambió un NEGOCIO (hay a quién avisar); el radar puro no notifica.
  if (cambioNegocio && notificar) {
    await notificarCambioEstado(codigo, nombre, lic).catch(e =>
      console.error(`[refrescar-estados] notificar "${codigo}" falló:`, String(e)));
  }
  return cambioNegocio || cambioRadar;
}

// Bitácora + campana + correo cuando MP cambia el estado a uno terminal. Best-effort.
//
// CASO ESPECIAL 'Adjudicada' (agregado ago-2026, auditoría de latencia): esta ruta cubre TODOS
// los negocios activos que NO llegaron a marcarse 'POSTULADA' en nuestro pipeline (ASIGNADO,
// EN_PROCESO, POSIBLE_ADJ, ANEXOS) — medido en producción, es la vía que más "Adjudicada" detecta
// (118 vs 68 de procesar-postuladas.ts en el histórico), pero antes NO distinguía ganamos/perdimos
// (MP no lo dice directo, hay que cruzar RUT) y por eso tampoco mandaba correo (solo estaba en
// ESTADOS_CON_CORREO Cerrada/Revocada/Desierta). Con `lic` ya disponible (misma llamada a MP,
// sin costo extra) se reusa adjudicacion.ts para saber si ganamos y se dispara el MISMO aviso
// (campana+correo, ver avisar-resultado-licitacion.ts) que procesar-postuladas.ts.
async function notificarCambioEstado(codigo: string, nombre: string, lic?: Licitacion): Promise<void> {
  // Negocios activos del código (asignado + email + nombre de la licitación).
  const [nrows] = await pool.query(
    `SELECT n.licitacion_nombre, n.asignado_a, n.cliente_id, u.nombre AS usuario_nombre, u.email AS usuario_email
     FROM negocios n JOIN usuarios u ON u.id = n.asignado_a AND u.activo = TRUE
     WHERE n.licitacion_codigo = ? AND n.activo = TRUE`,
    [codigo],
  ) as any[];
  const negs = nrows as Array<{ licitacion_nombre: string | null; asignado_a: number; cliente_id: number; usuario_nombre: string | null; usuario_email: string | null }>;

  // Sin negocio ACTIVO con un usuario asignado VÁLIDO (activo) → no la trabaja nadie:
  // NO se notifica (ni a los admins). Antes, si el asignado había sido eliminado o el
  // negocio quedó inactivo, el JOIN dejaba `negs` vacío pero igual se avisaba a todos los
  // admins con solo el código ("2295-68-LE26 pasó a Adjudicada") → ruido de licitaciones
  // ajenas del radar general de Mercado Público. La bitácora del código igual se registra
  // aparte (persistirYNotificar solo llama aquí cuando cambió un negocio del código).
  if (negs.length === 0) {
    await registrarActividad({
      usuarioId: null, accion: 'estado_mp',
      entidadTipo: 'licitacion', entidadId: codigo,
      descripcion: `Mercado Público marcó la licitación como ${nombre}`,
      metadata: { licitacion_codigo: codigo, estado: nombre },
    }).catch(() => {});
    return;
  }
  const licNombre = negs[0]?.licitacion_nombre || codigo;

  // 'Adjudicada': MP no dice directo si ganamos o perdimos (hay que cruzar RUT contra nuestras
  // empresas) — reusa la misma lógica y el MISMO aviso (campana+correo) que procesar-postuladas.ts,
  // en vez del genérico de abajo (que además nunca incluyó 'Adjudicada' en ESTADOS_CON_CORREO).
  if (nombre === 'Adjudicada' && lic) {
    try {
      const base = await construirConReadjudicacion(lic, codigo);
      await guardarCache(codigo, await enriquecer(base, 1)); // la caché compartida guarda la perspectiva de Grupo ICA, como siempre
      // «Ganaste» depende de los RUT de CADA empresa: se calcula por empresa-cliente del negocio.
      const adjPorCliente = new Map((await adjudicacionPorCliente(base, negs)).map(g => [g.clienteId, g.adj]));
      for (const n of negs) {
        if (!n.asignado_a) continue;
        const adj = adjPorCliente.get(Number(n.cliente_id ?? 1))!;
        const mensaje = adj.ganamos
          ? `🏆 ¡Adjudicada! Ganaste ${licNombre}${adj.montoNuestro ? ` · ${fmtCLP(adj.montoNuestro)}` : ''}`
          : `Resultado publicado: ${licNombre} se adjudicó a terceros`;
        await registrarEvento({
          tipo: 'RESULTADO_ADJUDICACION',
          licitacionCodigo: codigo, licitacionNombre: licNombre,
          usuarioId: n.asignado_a, usuarioNombre: n.usuario_nombre,
          actorId: null, actorNombre: 'Mercado Público',
          mensaje,
          metadata: { licitacion_codigo: codigo, resultado: adj.ganamos ? 'ganada' : 'perdida', monto_nuestro: adj.montoNuestro },
        }).catch(() => {});
        await avisarResultadoLicitacion({
          tipo: adj.ganamos ? 'ganada' : 'perdida',
          codigo, nombre: licNombre, monto: adj.montoNuestro ?? null,
          asignado: { id: n.asignado_a, nombre: n.usuario_nombre, email: n.usuario_email },
          clienteId: Number(n.cliente_id ?? 1),
        });
      }
      // Además del aviso, el negocio POSTULADA/POSIBLE_ADJ pasa a ADJUDICADA/PERDIDA (y abre Entrega y Compras si
      // ganamos). Antes solo avisaba y dependía de que el cron de postuladas lo moviera después: caso 2446-240-LE26,
      // quedó en POSIBLE ADJ con el aviso de «Ganaste» ya enviado. Sin avisar de nuevo.
      try {
        const [filas] = await pool.query(
          `SELECT n.id, n.licitacion_codigo, n.licitacion_nombre, n.asignado_a, n.cliente_id, u.nombre AS usuario_nombre, u.email AS usuario_email
           FROM negocios n JOIN usuarios u ON u.id = n.asignado_a AND u.activo = TRUE
           WHERE n.licitacion_codigo = ? AND n.activo = TRUE`, [codigo],
        ) as any[];
        const { promoverYAvisar } = await import('@/app/lib/procesar-postuladas');
        const st = { adjudicadas: 0, perdidas: 0, entregasAbiertas: 0, comprasAbiertas: 0 };
        for (const g of await adjudicacionPorCliente(base, filas as any[])) await promoverYAvisar(codigo, g.negocios, g.adj, st, { avisar: false });
      } catch (e) {
        console.error(`[refrescar-estados] promover "${codigo}" falló (el aviso ya salió):`, String(e).slice(0, 200));
      }
      return;
    } catch (e) {
      console.error(`[refrescar-estados] resultado adjudicación "${codigo}" falló, sigue aviso genérico:`, String(e));
      // Sigue al flujo genérico de abajo como respaldo (al menos campana, sin distinguir ganamos/perdimos).
    }
  }

  // Destinatarios (regla única, avisos-reglas.ts): encargado de la licitación + admins + Compras de la(s) empresa(s) que la
  // trabajan. Multi-cliente: un admin o Compras no se entera de lo de otra empresa.
  const empresasDeLaLicitacion = [...new Set(negs.map(n => Number(n.cliente_id ?? 1)))];

  // 1) Historial de la licitación (actor = Mercado Público). Aparece en el timeline del detalle.
  await registrarActividad({
    usuarioId: null, accion: 'estado_mp',
    entidadTipo: 'licitacion', entidadId: codigo,
    descripcion: `Mercado Público marcó la licitación como ${nombre}`,
    metadata: { licitacion_codigo: codigo, estado: nombre },
  });

  const dest = new Map<number, { nombre: string | null; email: string | null }>();
  for (const cid of empresasDeLaLicitacion) {
    const asignados = negs.filter(n => Number(n.cliente_id ?? 1) === cid).map(n => Number(n.asignado_a));
    for (const d of await destinatariosDe('estado_mp', cid, asignados)) dest.set(Number(d.id), { nombre: d.nombre, email: d.email });
  }
  // El asignado siempre se entera (aunque su ficha no venga en la lista de la empresa).
  for (const n of negs) if (n.asignado_a && !dest.has(Number(n.asignado_a))) dest.set(Number(n.asignado_a), { nombre: n.usuario_nombre, email: n.usuario_email });

  // 2) Campana + SSE.
  const mensaje = `${licNombre} pasó a ${nombre} en Mercado Público`;
  for (const [uid, u] of dest) {
    registrarEvento({
      tipo: 'ESTADO_MP', licitacionCodigo: codigo, licitacionNombre: licNombre,
      usuarioId: uid, usuarioNombre: u.nombre,
      actorId: null, actorNombre: 'Mercado Público',
      mensaje, metadata: { licitacion_codigo: codigo, estado: nombre },
    }).catch(() => {});
  }

  // 3) Correo y WhatsApp SOLO para Cerrada/Revocada/Desierta (best-effort). El correo lleva freno anti-duplicado.
  if (ESTADOS_CON_CORREO.has(nombre)) {
    if (process.env.ALERTAS_EMAIL !== 'false') {
      for (const [uid, u] of dest) {
        if (!u.email) continue;
        if (!(await reservarCorreo(`estado_mp:${codigo}:${nombre}:${uid}`))) continue;
        enviarCorreoCambio({
          to: u.email, nombre: u.nombre, codigo, licitacionNombre: licNombre,
          cambios: [{ tipo: 'Estado', detalle: `Estado en Mercado Público: ${nombre}` }],
          actorNombre: 'Mercado Público',
        }).catch(() => {});
      }
    }
    for (const cid of empresasDeLaLicitacion) {
      const asignados = negs.filter(n => Number(n.cliente_id ?? 1) === cid).map(n => Number(n.asignado_a));
      await encolarAvisoWhatsapp({
        tipo: 'estado_mp', codigo, nombre: licNombre, detalle: nombre,
        asignadoId: asignados[0] ?? null, encargadosIds: asignados, clienteId: cid, claveExtra: `${codigo}:${nombre}`,
      });
    }
  }
}

// Bitácora + campana + correo cuando cambia la FECHA DE CIERRE de una licitación asignada. Caso
// real 1305525-31-LE26: el organismo extendió el plazo un día (20→21 jul) y nadie se enteró — el
// TTL de refresco del caché era demasiado laxo para licitaciones a punto de cerrar (ver
// planificarEnriquecimiento en licitaciones-cache.ts, que ahora refresca más seguido cerca del
// cierre y llama a esta función cuando detecta que la fecha cambió de verdad).
// MISMO patrón que notificarCambioEstado: solo avisa si hay un negocio ACTIVO con asignado VÁLIDO
// (si nadie la trabaja, no hay a quién avisar — evita ruido de las miles de licitaciones del radar
// general). A diferencia del estado (que solo notifica en los 3 terminales "graves"), un cambio de
// fecha SIEMPRE dispara correo: afecta directamente cuándo hay que tener la oferta lista.
export async function notificarCambioFechaCierre(codigo: string, fechaAnterior: Date, fechaNueva: Date): Promise<void> {
  const [nrows] = await pool.query(
    `SELECT n.licitacion_nombre, n.asignado_a, n.cliente_id, u.nombre AS usuario_nombre, u.email AS usuario_email
     FROM negocios n JOIN usuarios u ON u.id = n.asignado_a AND u.activo = TRUE
     WHERE n.licitacion_codigo = ? AND n.activo = TRUE`,
    [codigo],
  ) as any[];
  const negs = nrows as Array<{ licitacion_nombre: string | null; asignado_a: number; cliente_id: number; usuario_nombre: string | null; usuario_email: string | null }>;
  if (negs.length === 0) return; // nadie la trabaja → sin destinatario, sin ruido

  const licNombre = negs[0]?.licitacion_nombre || codigo;
  // Multi-cliente: solo los admin de la(s) empresa(s) que trabajan esta licitación.
  const [arows] = await pool.query(
    `SELECT id, nombre, email, cliente_id FROM usuarios WHERE (rol = 'admin' OR JSON_UNQUOTE(JSON_EXTRACT(permisos, '$.avisos_admin')) = 'true') AND activo = TRUE`,
  ) as any[];
  const empresasDeLaLicitacion = new Set(negs.map(n => Number(n.cliente_id ?? 1)));
  const admins = (arows as Array<{ id: number; nombre: string | null; email: string | null; cliente_id: number }>)
    .filter(a => empresasDeLaLicitacion.has(Number(a.cliente_id)));

  const fmtFecha = (d: Date) => d.toLocaleString('es-CL', {
    timeZone: 'America/Santiago', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
  });
  const detalle = `El cierre cambió de ${fmtFecha(fechaAnterior)} a ${fmtFecha(fechaNueva)} (hora Chile).`;

  // 1) Historial de la licitación (actor = Mercado Público).
  await registrarActividad({
    usuarioId: null, accion: 'fecha_cierre_mp',
    entidadTipo: 'licitacion', entidadId: codigo,
    descripcion: `Mercado Público cambió la fecha de cierre — ${detalle}`,
    metadata: { licitacion_codigo: codigo, fecha_anterior: fechaAnterior.toISOString(), fecha_nueva: fechaNueva.toISOString() },
  }).catch(() => {});

  // Destinatarios = asignado(s) + admins, deduplicados por id de usuario.
  const dest = new Map<number, { nombre: string | null; email: string | null }>();
  for (const n of negs) if (n.asignado_a) dest.set(Number(n.asignado_a), { nombre: n.usuario_nombre, email: n.usuario_email });
  for (const a of admins) dest.set(Number(a.id), { nombre: a.nombre, email: a.email });

  // 2) Campana + SSE.
  const mensaje = `${licNombre}: el cierre cambió a ${fmtFecha(fechaNueva)}`;
  for (const [uid, u] of dest) {
    registrarEvento({
      tipo: 'FECHA_CIERRE_CAMBIO', licitacionCodigo: codigo, licitacionNombre: licNombre,
      usuarioId: uid, usuarioNombre: u.nombre,
      actorId: null, actorNombre: 'Mercado Público',
      mensaje, metadata: { licitacion_codigo: codigo, fecha_anterior: fechaAnterior.toISOString(), fecha_nueva: fechaNueva.toISOString() },
    }).catch(() => {});
  }

  // 3) Correo — siempre (a diferencia del estado, un cambio de fecha importa en todos los casos).
  for (const [, u] of dest) {
    if (!u.email) continue;
    enviarCorreoCambio({
      to: u.email, nombre: u.nombre, codigo, licitacionNombre: licNombre,
      cambios: [{ tipo: 'Fecha de cierre', detalle }],
      cierre: fechaNueva.toISOString(),
      actorNombre: 'Mercado Público',
    }).catch(() => {});
  }
}

export async function refrescarEstadosAsignadas(
  opts: { presupuestoMs?: number; timeoutMs?: number; notificar?: boolean; maxCodigos?: number; clienteId?: number } = {},
): Promise<{ codigos: number; actualizadas: number; errores: number }> {
  const presupuestoMs = opts.presupuestoMs ?? PRESUPUESTO_MS;
  const timeoutMs      = opts.timeoutMs ?? TIMEOUT_DETALLE_MS;
  const notificar      = opts.notificar ?? true;
  // Gobernador de cuota diaria (ver presupuestoPorCorrida en mercado-publico.ts): límite de
  // códigos de ESTA corrida, más chico que el backstop MAX_CODIGOS cuando la cuota anda escasa.
  const maxCodigos      = Math.max(0, Math.min(opts.maxCodigos ?? MAX_CODIGOS, MAX_CODIGOS));
  const stats = { codigos: 0, actualizadas: 0, errores: 0 };
  const inicio = Date.now();

  // Códigos asignados VIVOS (pipeline no resuelto). Se trae el estado cacheado para comparar y
  // así solo escribir cuando cambia. Orden: primero las que AÚN no cierran (la más próxima antes:
  // un cambio de fecha o revocación se avisa a tiempo) y después las ya vencidas, las más recientes
  // primero. Antes iban por cierre ASC y las vencidas hace meses agotaban el presupuesto, así que
  // las que cierran hoy nunca se revisaban (caso 1080089-59-LP26: cierre movido 09→11-dic sin aviso).
  // NO se filtran por cierre: una revocación/suspensión puede ocurrir con la licitación aún publicada.
  let filas: Array<{ codigo: string; estado_cache: string | null }> = [];
  try {
    const placeholders = PIPELINE_RESUELTOS.map(() => '?').join(',');
    const [rows] = await pool.query(
      `SELECT n.licitacion_codigo AS codigo,
              MAX(n.licitacion_estado) AS estado_cache
       FROM negocios n
       WHERE n.activo = TRUE
         AND (n.estado_pipeline IS NULL OR n.estado_pipeline NOT IN (${placeholders}))
         ${opts.clienteId ? 'AND n.cliente_id = ?' : ''}
       GROUP BY n.licitacion_codigo
       ORDER BY COALESCE(MIN(n.licitacion_cierre) < ?, 1) ASC,
                CASE WHEN MIN(n.licitacion_cierre) >= ? THEN MIN(n.licitacion_cierre) END ASC,
                MIN(n.licitacion_cierre) DESC
       LIMIT ${MAX_CODIGOS}`,
      // Multi-cliente: el refresco manual solo sondea los negocios de la empresa de quien lo pide; el cron (sin clienteId) sondea todos.
      [...PIPELINE_RESUELTOS, ...(opts.clienteId ? [opts.clienteId] : []), ahoraChileSQL(), ahoraChileSQL()],
    ) as any[];
    filas = rows as Array<{ codigo: string; estado_cache: string | null }>;
  } catch (e) {
    console.error('[refrescar-estados] carga inicial falló:', String(e));
    return stats;
  }

  if (filas.length === 0) return stats;
  if (maxCodigos === 0) { console.warn('[refrescar-estados] sin presupuesto de cuota diaria de MP restante — se salta esta corrida.'); return stats; }
  if (filas.length > maxCodigos) filas = filas.slice(0, maxCodigos);

  const client = getMercadoPublicoClient();

  const procesarCodigo = async (fila: { codigo: string; estado_cache: string | null }) => {
    if (Date.now() - inicio > presupuestoMs) return; // sin presupuesto → salta (se retoma la próxima corrida)
    const codigo = fila.codigo;
    try {
      const lic = await obtenerConReintento(client, codigo, timeoutMs);
      if (!lic) return;

      // Fecha de cierre de preguntas: SIEMPRE se guarda, sin depender de si el estado es terminal
      // (la mayoría de los negocios activos siguen "Publicada", que es justo cuando importa avisar).
      await persistirFechaFinPreguntas(codigo, lic);
      await persistirCambioFechaCierre(codigo, lic.FechaCierre);

      // Estado DEFINITIVO por nombre (robusto ante códigos MP variables). null = sigue publicada.
      const nombre = estadoDefinitivoCanonico(lic);
      if (!nombre) return;

      // Corto-circuito barato: si el cache ya coincide, ni intentamos escribir.
      if (normNombre(fila.estado_cache) === normNombre(nombre)) return;

      // Persistir (negocios + alertas) y notificar UNA vez si fue transición real.
      const cambio = await persistirYNotificar(codigo, nombre, notificar, lic);
      if (cambio) {
        stats.actualizadas++;
        console.log(`[refrescar-estados] ${codigo}: ${fila.estado_cache ?? '—'} → ${nombre}`);
      }
    } catch (e) {
      stats.errores++;
      console.error(`[refrescar-estados] "${codigo}" falló:`, String(e));
    }
  };

  // Concurrencia limitada (no golpear MP en ráfaga).
  let i = 0;
  const workers = Array.from({ length: Math.min(CODIGO_CONCURRENCIA, filas.length) }, async () => {
    while (i < filas.length) {
      const idx = i++;
      await procesarCodigo(filas[idx]);
    }
  });
  await Promise.all(workers);

  stats.codigos = filas.length;
  return stats;
}

// Refresco PUNTUAL de UN código (sensación de tiempo real al abrir el detalle de un negocio, o
// al asignarlo).
// Cache-first en el sentido de que solo escribe si el estado definitivo de la API difiere del
// cacheado. Devuelve el nombre canónico persistido, o null si no cambió / no se pudo consultar.
//
// NUNCA NOTIFICA (sep-2026, auditoría de tiempo real — pedido explícito del dueño): antes solo
// 'Adjudicada' estaba blindada acá; el resto de los terminales (Cerrada/Revocada/Desierta/
// Suspendida) SÍ disparaban campana+correo con solo abrir el detalle de un negocio — bastaba con
// que MP hubiera cambiado el estado entre que el cron pasó y alguien entrara a mirar. El dueño fue
// explícito: NINGUNA alerta puede depender de que alguien abra una pantalla, para NINGÚN estado —
// solo el barrido automático (estados-asignadas / procesar-postuladas, cada 5 min) tiene permitido
// dispararla, así el tiempo de aviso es SIEMPRE acotado y predecible ("cerrada→adjudicada en ≤5
// min"), nunca "cuando a alguien se le ocurra mirar". Aquí solo se deja server el
// `licitacion_estado` crudo (para que el detalle no muestre un estado viejo) sin avisar; el
// barrido programado (que corre igual, en paralelo, cada 5 min) es el único que notifica.
export async function refrescarEstadoCodigo(
  codigo: string,
  estadoCache: string | null,
  timeoutMs = TIMEOUT_DETALLE_MS,
): Promise<string | null> {
  try {
    const client = getMercadoPublicoClient();
    const lic = await obtenerConReintento(client, codigo, timeoutMs);
    if (!lic) return null;
    await persistirFechaFinPreguntas(codigo, lic);
    await persistirCambioFechaCierre(codigo, lic.FechaCierre);
    const nombre = estadoDefinitivoCanonico(lic);
    if (!nombre) return null;
    if (normNombre(estadoCache) === normNombre(nombre)) return null;
    const cambio = await persistirYNotificar(codigo, nombre, false, lic);
    if (cambio) console.log(`[refrescar-estados] on-demand ${codigo}: ${estadoCache ?? '—'} → ${nombre}`);
    // Devuelve el nombre aunque no haya "cambio" nuevo (otra corrida pudo escribirlo): el detalle
    // igual debe reflejar el estado terminal actual.
    return nombre;
  } catch (e) {
    console.error(`[refrescar-estados] on-demand "${codigo}" falló:`, String(e));
    return null;
  }
}

// ── Refresco RODANTE del RADAR completo (alertas_licitaciones) ────────────────────────────────
// Para capturar Revocada/Desierta/Adjudicada en TODO el radar (no solo asignadas). Como son ~10k y
// la API tiene tope de tasa, se procesa un LOTE por corrida, priorizando por cierre DESC (las más
// recientes primero: es donde ocurren las transiciones que importan en tiempo real). Se excluyen las
// que YA tienen un estado DEFINITIVO de API (Desierta/Adjudicada/Revocada) → esas dejan de gastar
// llamadas y el foco se corre naturalmente hacia el resto. Las "Cerrada"/"Publicada" recientes se
// re-consultan (una Cerrada puede pasar a Adjudicada semanas después). SILENCIOSO: no notifica (el
// radar no está asignado a nadie); si un código además es un negocio, el refresco de asignadas avisa.
export async function refrescarEstadosRadar(
  opts: { limite?: number; presupuestoMs?: number; timeoutMs?: number } = {},
): Promise<{ codigos: number; actualizadas: number; errores: number }> {
  const limite        = opts.limite ?? 400;
  const presupuestoMs = opts.presupuestoMs ?? PRESUPUESTO_MS;
  const timeoutMs      = opts.timeoutMs ?? TIMEOUT_DETALLE_MS;
  const stats = { codigos: 0, actualizadas: 0, errores: 0 };
  const inicio = Date.now();

  let codigos: string[] = [];
  try {
    // Candidatas: radar sin estado DEFINITIVO de API todavía (Publicada/Cerrada/otros), por cierre
    // DESC (recientes primero). Un código puede tener varias filas → DISTINCT.
    const [rows] = await pool.query(
      `SELECT licitacion_codigo AS codigo
       FROM alertas_licitaciones
       WHERE (licitacion_estado IS NULL
              OR licitacion_estado NOT IN ('Desierta','Adjudicada','Revocada'))
       GROUP BY licitacion_codigo
       ORDER BY MAX(licitacion_cierre) DESC
       LIMIT ${Math.max(1, limite)}`,
    ) as any[];
    codigos = (rows as Array<{ codigo: string }>).map(r => r.codigo);
  } catch (e) {
    console.error('[refrescar-estados] radar carga inicial falló:', String(e));
    return stats;
  }
  if (codigos.length === 0) return stats;

  const client = getMercadoPublicoClient();
  const procesar = async (codigo: string) => {
    if (Date.now() - inicio > presupuestoMs) return;
    try {
      const lic = await obtenerConReintento(client, codigo, timeoutMs);
      if (!lic) return;
      const nombre = estadoDefinitivoCanonico(lic);
      if (!nombre) return;                          // sigue publicada → nada que persistir
      const cambio = await persistirYNotificar(codigo, nombre, false); // radar = silencioso
      if (cambio) stats.actualizadas++;
    } catch (e) {
      stats.errores++;
      console.error(`[refrescar-estados] radar "${codigo}" falló:`, String(e));
    }
  };

  let i = 0;
  const workers = Array.from({ length: Math.min(CODIGO_CONCURRENCIA, codigos.length) }, async () => {
    while (i < codigos.length) await procesar(codigos[i++]);
  });
  await Promise.all(workers);
  stats.codigos = codigos.length;
  if (stats.actualizadas) console.log(`[refrescar-estados] radar: ${stats.actualizadas} actualizadas de ${stats.codigos} consultadas`);
  return stats;
}
