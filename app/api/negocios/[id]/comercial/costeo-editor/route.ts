// app/api/negocios/[id]/comercial/costeo-editor/route.ts
// COSTEO EN EL SISTEMA — editor integrado (pestaña "Costeo", arriba del Auditor Técnico). Mismo
// Motor Comercial que el costeo subido como archivo (ver comercial/costeo/route.ts), pero editado
// como una planilla dentro del negocio: sin bajar el Excel, llenarlo aparte y volver a subirlo.
//
//   GET  → estado actual del editor: lo guardado si ya existe, o recién derivado del manifiesto
//          de viabilidad (global o por línea, según adaptarViabilidadACosteo) si todavía no hay
//          nada. ?recargar=1 trae los ítems nuevos que el manifiesto tenga y no estén ya en la
//          planilla, sin tocar lo que el usuario ya tipeó (ver fusionarConViabilidad).
//   PUT  → guarda lo editado y lo ingresa como una nueva versión de checklist_comercial_costeo
//          (origen='editor') — misma alerta, mismo auto-precarga del checklist que el Excel.
import { mensajeSeguro } from '@/app/lib/errores-api';
import { NextRequest, NextResponse } from 'next/server';
import pool from '@/app/lib/db';
import { leerOpciones } from '@/app/lib/opciones-empresa';
import { puedeVerNegocioAsignado, permisosCrudosDeUsuario } from '@/app/lib/api-auth';
import { ahoraChileSQL } from '@/app/lib/tz';
import { adaptarViabilidadACosteo } from '@/app/lib/generar-costeo';
import {
  datosCosteoAEditor, fusionarConViabilidad, editorAFilasCosteo, filasSinLink, resumenCambiosCosteo, MARGEN_VENTA_DEFECTO, type EstadoCosteoEditor,
  numeroInvalidoDelCosteo,
} from '@/app/lib/costeo-editor';
import { itemsEsperadosDelInforme } from '@/app/lib/costeo-editor-fusion';
import { referenciaIntegridad } from '@/app/lib/costeo-integridad';
import { documentosDelNegocio, informeConNombres, listaDeRespaldo, viabilidadFallo, ultimaConfirmacion, ultimaLecturaImagen } from '@/app/lib/costeo-control';
import { lecturaDeInforme } from '@/app/lib/costeo-validacion';
import { IVA } from '@/app/lib/costeo-comparativo';
import { lineasDelInforme, lineasOfertablesDelInforme, presupuestoPorRubro } from '@/app/lib/checklist-comercial';
import { leerDecisionLineas, guardarLineasOfertadas } from '@/app/lib/lineas-oferta';
import { presupuestoDeLineaEsUnitario } from '@/app/lib/motor-comercial';
import { cargarNegocio, leerInforme, nombreDe, sincronizar } from '../route';
import { ingresarVersionCosteo } from '../costeo/route';
import { costeoCongelado } from '@/app/lib/congelamiento';
import { obtenerAsignacion, sincronizarProductosConCosteo } from '@/app/lib/compras';
import { fusionarEdicionCompras, cambiosDeCompras, mensajeCambiosCompras } from '@/app/lib/costeo-compras';
import { auditarFilasCambiadasEnSegundoPlano } from '@/app/lib/auditor-compras';
import { registrarEvento } from '@/app/lib/historial';
import { registrarActividad } from '@/app/lib/actividad';
import { publicarCambio } from '@/app/lib/sse-bus';
import { mezclarCosteos } from '@/app/lib/costeo-editor-mezcla';
import { cambiosDeCantidad } from '@/app/lib/costeo-cantidad';
import { avisarCambioDeCantidad, ultimaAlertaCantidad } from '@/app/lib/costeo-aviso-cantidad';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string }> };

function getUser(req: NextRequest) {
  const id = req.headers.get('x-user-id');
  const rol = req.headers.get('x-user-rol');
  return { id: id ? parseInt(id) : null, rol };
}

// EL COSTEO DEL SISTEMA ERA ADMIN-ONLY (03-sep-2026, decisión del usuario: "ese costeo solo debe
// estar habilitado para los admin de momento, después será habilitado para todos"). 28-sep-2026,
// pedido explícito: en vez de abrirlo a todos, un asistente puntual puede trabajarlo igual que un
// admin si tiene el permiso `costeo_editor` (se otorga desde /admin/usuarios) — la pestaña "Costeo"
// del negocio ya lo refleja (page.tsx, `hayCosteo`), pero el gate real vive acá: cualquiera con
// acceso al negocio podía leer y escribir el costeo llamando a esta ruta directo sin este chequeo.
async function tienePermisoCosteoEditor(userId: number): Promise<boolean> {
  const p = await permisosCrudosDeUsuario(userId);
  return !!p.costeo_editor;
}

function sinAccesoCosteo() {
  return NextResponse.json(
    { error: 'El costeo del sistema está habilitado solo para administradores o para quien tenga el permiso "Costeo — trabajarlo".' },
    { status: 403 },
  );
}

// Perfil de Compras: puede VER el costeo (GET), nunca modificarlo (PUT y ficha-producto siguen
// siendo solo admin). Lee los permisos guardados de verdad, ignorando el rol.
// `compras_auditor` (06-nov-2026, pedido del dueño): el Auditor de Compras también lo VE (botón «Ver costeo»), solo lectura:
// no es operador (esOperadorCompras no lo incluye), así que el editor queda congelado y PATCH/PUT lo niegan.
async function esVisorCompras(userId: number): Promise<boolean> {
  const p = await permisosCrudosDeUsuario(userId);
  return !!(p.compras_ver || p.compras_todo || p.compras || p.compras_auditor || p.costeo_ver);
}

// ¿Puede el perfil de Compras cargar costo real / agregar filas? Solo quien OPERA (compras o ver y
// operar todo); "solo ver" mira sin tocar. Ver fusionarEdicionCompras para lo que sí puede escribir.
async function esOperadorCompras(userId: number): Promise<boolean> {
  const p = await permisosCrudosDeUsuario(userId);
  if (esSoloVerCosteo(p)) return false;
  return !!(p.compras || p.compras_todo);
}

// `costeo_ver` (09-nov-2026, pedido del dueño): ve el costeo de cualquier negocio SOLO LECTURA, aunque
// además tenga permisos de operar Compras. Si tiene `costeo_editor`, ese manda (puede trabajarlo).
// Todo el perfil «Auditor de Compras» (`compras_auditor`) queda igual: ve el costeo, nunca lo edita,
// aunque se le haya sumado `compras_todo` u otro permiso de operar.
function esSoloVerCosteo(p: Awaited<ReturnType<typeof permisosCrudosDeUsuario>>): boolean {
  return !!(p.costeo_ver || p.compras_auditor) && !p.costeo_editor;
}

async function puedeAgregarFilas(userId: number, rol: string | null): Promise<{ fila: boolean; gasto: boolean; adicional: boolean }> {
  if (rol === 'admin') return { fila: true, gasto: true, adicional: true };
  const p = await permisosCrudosDeUsuario(userId);
  return { fila: !!p.costeo_agregar_fila, gasto: !!p.costeo_agregar_gasto, adicional: !!p.costeo_agregar_adicional };
}

async function estadoGuardado(negocioId: number): Promise<EstadoCosteoEditor | null> {
  const [rows] = await pool.query(
    `SELECT modalidad, datos_json FROM negocio_costeo_editor WHERE negocio_id = ? LIMIT 1`,
    [negocioId],
  ) as any;
  const row = (rows as any[])[0];
  if (!row) return null;
  try {
    const datos = typeof row.datos_json === 'string' ? JSON.parse(row.datos_json) : row.datos_json;
    // ofertamos: default true — costeos guardados antes de que este campo existiera no lo traen.
    const grupos = (datos?.grupos || []).map((g: any) => ({ ...g, ofertamos: g.ofertamos !== false }));
    return { modalidad: row.modalidad, margenVenta: Number(datos?.margenVenta) || MARGEN_VENTA_DEFECTO, grupos };
  } catch { return null; }
}

// GUARDADO SOBRE UNA COPIA VIEJA (21-oct-2026, 2711-19-LP26): una pestaña abierta desde antes de
// otro guardado mandaba su copia entera y pisaba lo nuevo sin aviso (volvían filas borradas y se
// perdían cantidades). El editor manda la marca `actualizado_at` con la que cargó; si en la BD hay
// otra, alguien guardó entremedio y se rechaza. Sin la marca (cliente viejo) se guarda como antes.
async function marcaGuardado(negocioId: number): Promise<{ at: string | null; por: string | null }> {
  const [rows] = await pool.query(
    `SELECT DATE_FORMAT(actualizado_at, '%Y-%m-%d %H:%i:%s') AS at, actualizado_por_nombre AS por
       FROM negocio_costeo_editor WHERE negocio_id = ? LIMIT 1`, [negocioId]) as any;
  const row = (rows as any[])[0];
  return { at: row?.at ?? null, por: row?.por ?? null };
}

// Si la pantalla manda además su `base` (lo que tenía al cargar), en vez de rechazar se JUNTAN los dos
// trabajos (costeo-editor-mezcla.ts). Solo las pantallas viejas, sin `base`, siguen recibiendo el 409.
async function conflictoDeVersion(negocioId: number, body: any): Promise<NextResponse | null> {
  if (body && 'base' in body) return null;
  if (!body || !('baseActualizadoAt' in body)) return null;
  const actual = await marcaGuardado(negocioId);
  if ((body.baseActualizadoAt ?? null) === actual.at) return null;
  const hora = actual.at ? actual.at.slice(11, 16) : '';
  return NextResponse.json({
    error: `${actual.por || 'Otra persona'} guardó este costeo${hora ? ` a las ${hora}` : ''}, después de que abriste esta pantalla. Recarga para ver su versión antes de guardar: si guardas ahora, borrarías sus cambios.`,
    conflicto: true,
  }, { status: 409 });
}

/** Junta lo de esta pantalla con lo que otra persona guardó entremedio. null = nadie guardó: se escribe tal cual. */
async function juntarConLoGuardado(negocioId: number, body: any) {
  if (!body?.base && body?.base !== null) return null;
  const actual = await marcaGuardado(negocioId);
  if ((body.baseActualizadoAt ?? null) === actual.at) return null;
  const guardado = await estadoGuardado(negocioId);
  if (!guardado) return null;
  const mio = { modalidad: body.modalidad, margenVenta: body.margenVenta, grupos: Array.isArray(body.grupos) ? body.grupos : [] };
  return { ...mezclarCosteos<any>(body.base, mio, guardado), por: actual.por || 'Otra persona' };
}

// Un guardado a la vez por negocio: dos simultáneos leerían lo mismo y el segundo borraría al primero.
const colas = new Map<string, Promise<unknown>>();
function enCola<T>(clave: string, tarea: () => Promise<T>): Promise<T> {
  const r = (colas.get(clave) ?? Promise.resolve()).then(tarea, tarea);
  colas.set(clave, r.catch(() => {}));
  return r;
}

// REGISTRO DE CAMBIOS del costeo (apartado propio en el editor, fuera de las tablas): cada guardado
// queda en checklist_comercial_costeo (quién, cuándo, totales) y el detalle de qué cambió, en un
// evento COSTEO_GUARDADO del historial con la misma versión. Se suman los cambios del perfil de
// Compras (PATCH), que no crean versión.
export interface EntradaRegistroCosteo {
  fecha: string;                 // hora de pared de Chile, 'YYYY-MM-DD HH:mm:ss'
  quien: string;
  accion: string;
  cambios: string[] | null;
  totalVenta: number | null;
  totalCosto: number | null;
}

async function registroDeCambios(negocio: { id: number; licitacion_codigo: string }): Promise<EntradaRegistroCosteo[]> {
  const fecha = (v: any) => v instanceof Date ? ahoraChileSQL(v) : String(v || '').slice(0, 19).replace('T', ' ');
  const meta = (v: any) => { try { return (typeof v === 'string' ? JSON.parse(v) : v) || {}; } catch { return {}; } };
  const [versiones] = await pool.query(
    `SELECT version, subido_por_nombre, subido_at, total_costo_neto, total_precio_neto
       FROM checklist_comercial_costeo WHERE negocio_id = ? AND origen = 'editor'
      ORDER BY subido_at DESC LIMIT 60`, [negocio.id]) as any;
  const [eventos] = await pool.query(
    `SELECT tipo, actor_nombre, mensaje, metadata, created_at FROM historial_eventos
      WHERE licitacion_codigo = ? AND tipo IN ('COSTEO_GUARDADO', 'COMPRAS_COSTEO_ACTUALIZADO', 'COSTEO_ACTUALIZADO_VIABILIDAD')
      ORDER BY created_at DESC LIMIT 120`, [negocio.licitacion_codigo]) as any;
  const delNegocio = (eventos as any[]).map(e => ({ ...e, meta: meta(e.metadata) })).filter(e => Number(e.meta.negocio_id) === negocio.id);
  const cambiosPorVersion = new Map<number, string[]>();
  for (const e of delNegocio) if (e.tipo === 'COSTEO_GUARDADO' && Array.isArray(e.meta.cambios)) cambiosPorVersion.set(Number(e.meta.version), e.meta.cambios);

  const out: EntradaRegistroCosteo[] = (versiones as any[]).map(v => ({
    fecha: fecha(v.subido_at), quien: v.subido_por_nombre || 'Usuario', accion: `Guardó el costeo (versión ${v.version})`,
    cambios: cambiosPorVersion.get(Number(v.version)) ?? null,
    totalVenta: v.total_precio_neto != null ? Number(v.total_precio_neto) : null,
    totalCosto: v.total_costo_neto != null ? Number(v.total_costo_neto) : null,
  }));
  for (const e of delNegocio) if (e.tipo === 'COMPRAS_COSTEO_ACTUALIZADO') {
    out.push({ fecha: fecha(e.created_at), quien: e.actor_nombre || 'Compras', accion: e.mensaje, cambios: null, totalVenta: null, totalCosto: null });
  } else if (e.tipo === 'COSTEO_ACTUALIZADO_VIABILIDAD') {
    out.push({ fecha: fecha(e.created_at), quien: e.actor_nombre || 'Re-análisis de viabilidad', accion: e.mensaje, cambios: Array.isArray(e.meta.cambios) ? e.meta.cambios : null, totalVenta: null, totalCosto: null });
  }
  return out.sort((a, b) => b.fecha.localeCompare(a.fecha));
}

async function estadoDesdeViabilidad(negocio: { id: number; licitacion_codigo: string; cliente_id?: number | null }, informe: any): Promise<EstadoCosteoEditor | null> {
  if (!informe) return null;
  const conNombres = await informeConNombres(negocio, informe).catch(e => { console.error('[costeo nombres]', String(e).slice(0, 160)); return informe; });
  const datos = adaptarViabilidadACosteo(negocio.licitacion_codigo, conNombres);
  if (!datos.grupos.some(g => g.items.length > 0)) return null;
  return datosCosteoAEditor(datos);
}

// ═══ GET ══════════════════════════════════════════════════════════════════════════════════════
export async function GET(request: NextRequest, { params }: Params) {
  const { id: userId, rol } = getUser(request);
  if (!userId) return NextResponse.json({ error: 'No autenticado' }, { status: 401 });
  const puedeTrabajarCosteo = rol === 'admin' || await tienePermisoCosteoEditor(userId);
  // Solo lectura para el perfil de Compras (ve todos los negocios del módulo, no modifica) — no
  // aplica si ya puede trabajarlo completo (admin o `costeo_editor`).
  const soloLectura = !puedeTrabajarCosteo && await esVisorCompras(userId);
  if (!puedeTrabajarCosteo && !soloLectura) return sinAccesoCosteo();
  const { id } = await params;

  try {
    const negocio = await cargarNegocio(id);
    if (!negocio) return NextResponse.json({ error: 'No encontrado' }, { status: 404 });
    if (!soloLectura && !(await puedeVerNegocioAsignado(userId, rol, negocio.asignado_a)))
      return NextResponse.json({ error: 'Sin permisos' }, { status: 403 });

    const params2 = new URL(request.url).searchParams;
    const recargar = params2.get('recargar') === '1';
    const informe = await leerInforme(negocio.licitacion_codigo, negocio.cliente_id);
    // Mismo presupuesto que usa el Motor Comercial para su alerta "Sobre presupuesto"
    // (comercial/costeo/route.ts) — así el cuadro comparativo y la alerta hablan del mismo número.
    // El presupuesto del informe se publica CON IVA (`bruto`) y el `neto` es su derivado ÷1,19 —
    // ver la normalización determinista en viabilidad-ia.ts. La comparación contra la oferta es
    // SIEMPRE en neto, así que si faltara el neto se deriva acá en vez de colar un bruto.
    const conIva = informe?.presupuesto?.con_iva !== false;
    const brutoGlobal = Number(informe?.presupuesto?.bruto) || null;
    const presupuestoPublicado: number | null =
      Number(informe?.presupuesto?.neto) || (brutoGlobal != null ? (conIva ? brutoGlobal / IVA : brutoGlobal) : null);
    // …pero el tope que de verdad importa es el DE CADA LÍNEA: en la mayoría de las licitaciones el
    // presupuesto se publica por línea y el global es solo la suma. Comparar una línea contra el
    // global da una distancia inventada (caso real 1271359-92-LE26: canasta 1 tope $17.839.600
    // c/IVA, canasta 2 $21.478.000, global $33.040.000 — con el global, la canasta 2 parecía tener
    // 40% de holgura cuando en realidad iba 8% SOBRE su tope).
    // Mismo guardarraíl que el Motor Comercial: si `presupuesto_linea` × cantidad reconstruye el
    // global, lo guardado es el precio máximo POR UNIDAD y no sirve de tope de la línea (2296-48-LE26).
    //
    // Y VA CON IVA: `presupuesto_linea` guarda el monto tal como lo publican las bases —"viene IVA
    // incluido en ambos formatos soportados", ver el backfill de presupuesto en viabilidad-ia.ts—
    // así que hay que pasarlo a neto para compararlo contra la oferta (que es neta). Verificado
    // contra el informe real de 1271359-92-LE26: línea 1 = $17.839.600 y línea 2 = $21.478.000,
    // los MISMOS montos que el comercial tipeó a mano en su Excel (celdas F10 y F15), y sus netos
    // ÷1,19 son los que la planilla usa como tope (K9 = $14.991.261, K14 = $18.048.739).
    // El guardarraíl del "unitario" se evalúa con el monto CRUDO: ya prueba contra el global neto
    // y contra el global × 1,19, así que no le importa en qué moneda venga.
    const presupuestosPorLinea: Record<number, number> = {};
    for (const l of lineasDelInforme(informe)) {
      if (l.presupuestoLinea == null || l.presupuestoLinea <= 0) continue;
      if (presupuestoDeLineaEsUnitario(l, presupuestoPublicado)) continue;
      presupuestosPorLinea[l.linea] = conIva ? l.presupuestoLinea / IVA : l.presupuestoLinea;
    }
    // Solo la propuesta fresca de viabilidad, SIN tocar lo guardado ni mezclar nada — el front la
    // usa para fusionar contra su estado LOCAL (que puede traer cambios sin guardar, como un
    // "Separar por línea" recién hecho) en vez de perderlos al pisarlos con lo que hay en la BD.
    if (params2.get('soloViabilidad') === '1') {
      const desde = await estadoDesdeViabilidad(negocio, informe);
      return NextResponse.json({ success: true, estado: desde, sinViabilidad: !desde, presupuestoPublicado, presupuestosPorLinea });
    }

    const guardado = await estadoGuardado(negocio.id);
    const desdeViab = (!guardado || recargar) ? await estadoDesdeViabilidad(negocio, informe) : null;

    let estado: EstadoCosteoEditor | null = null;
    let agregados = 0;
    let reclasificados = 0;
    let sinGuardar = false;
    if (guardado && recargar && desdeViab) {
      const r = fusionarConViabilidad(guardado, desdeViab);
      estado = r.estado; agregados = r.agregados; reclasificados = r.reclasificados;
    } else if (guardado) {
      estado = guardado;
    } else if (desdeViab) {
      // aún no se guardó ninguna versión — es solo la propuesta inicial, con el recargo propio de la empresa si lo configuró
      const { recargo_costeo } = await leerOpciones(Number(negocio.cliente_id ?? 1));
      estado = recargo_costeo != null ? { ...desdeViab, margenVenta: recargo_costeo } : desdeViab; sinGuardar = true;
    }

    // La viabilidad falló o no dejó productos, pero los documentos ya se leyeron: propuesta hecha con código. Si nunca se
    // corrió, sigue la regla de siempre (sin viabilidad no hay costeo).
    const conRespaldo = !estado && (!!informe || await viabilidadFallo(negocio).catch(() => false));
    const respaldo = conRespaldo ? await listaDeRespaldo(negocio).catch(e => { console.error('[costeo sin IA]', String(e).slice(0, 160)); return null; }) : null;
    if (respaldo) {
      const { recargo_costeo } = await leerOpciones(Number(negocio.cliente_id ?? 1));
      const propuesta = datosCosteoAEditor(respaldo.datos);
      estado = recargo_costeo != null ? { ...propuesta, margenVenta: recargo_costeo } : propuesta; sinGuardar = true;
    }

    // ── UNA SOLA DECISIÓN DE LÍNEAS PARA TODA LA APP (03-sep-2026) ────────────────────────────
    // El interruptor "¿ofertamos esta hoja?" del editor y el selector de líneas a ofertar del
    // negocio eran dos memorias distintas de la MISMA decisión: se podía apagar la línea 1 arriba
    // y seguir viéndola encendida —y sumando al total— en el costeo. Manda la tabla del selector
    // (negocio_lineas_oferta, migración 78), que es la que ya consumen el Auditor Técnico y el
    // Motor Comercial; el editor la refleja y también la escribe (ver el PUT), así la decisión se
    // toma en cualquiera de los dos lados y el otro queda al día.
    if (estado) {
      const decision = new Map((await leerDecisionLineas(negocio.id)).map(d => [d.linea, d.ofertamos]));
      if (decision.size) {
        estado = { ...estado, grupos: estado.grupos.map(g =>
          g.linea != null && decision.has(g.linea) ? { ...g, ofertamos: decision.get(g.linea)! } : g) };
      }
    }

    return NextResponse.json({
      success: true, estado, sinGuardar, agregados, reclasificados, presupuestoPublicado, presupuestosPorLinea,
      actualizadoAt: (await marcaGuardado(negocio.id)).at,
      sinViabilidad: !guardado && !desdeViab,
      avisoSinIA: respaldo?.aviso ?? null,
      presupuestoPorRubro: presupuestoPorRubro(informe),
      // Señal roja de arriba: la última vez que alguien cambió la cantidad de un ítem (quién, día y hora).
      alertaCantidad: await ultimaAlertaCantidad(negocio),
      // Cuántos ítems piden las bases y trae la viabilidad: el editor avisa si el costeo tiene menos (727202-72-LP26).
      itemsEsperados: itemsEsperadosDelInforme(informe, (estado?.grupos || []).filter(g => g.ofertamos === false && g.linea != null).map(g => g.linea as number)),
      // Líneas de MP, productos declarados y si el informe salió cortado: avisos de costeo incompleto.
      integridad: referenciaIntegridad(informe),
      // Producto y cantidad leídos de los propios documentos (sin IA): el editor cruza el costeo contra ellos.
      // Si falla la lectura queda «por confirmar» (nunca «verificado»). `confirmacion`: quién lo comparó a mano.
      control: await Promise.all([documentosDelNegocio(negocio), ultimaConfirmacion(negocio), ultimaLecturaImagen(negocio)])
        .then(([d, confirmacion, lecturaImagen]) => ({ ...d, confirmacion, lecturaImagen, lecturaIA: lecturaDeInforme(informe) }))
        .catch(e => { console.error('[costeo-control]', String(e).slice(0, 160)); return { documentos: [], fuentes: [], confirmacion: null, lecturaIA: lecturaDeInforme(informe) }; }),
      // congelado = el editor deshabilita todos los campos: así el perfil de Compras lo ve sin poder tocarlo.
      congelado: soloLectura || await costeoCongelado(negocio.id, userId, rol),
      // El editor habilita SOLO costo real, links y filas nuevas cuando esto es true (ver PATCH).
      modoCompras: soloLectura && await esOperadorCompras(userId),
      // Exportar el costeo digital a Excel: administradores o quien tenga el permiso `costeo_exportar`.
      esAdmin: rol === 'admin' || !!(await permisosCrudosDeUsuario(userId)).costeo_exportar,
      // Botones «Agregar fila / gasto extra / costo adicional» (permisos costeo_agregar_*, 30-oct-2026). Admin: los tres.
      puedeAgregar: await puedeAgregarFilas(userId, rol),
      registro: await registroDeCambios(negocio).catch(e => { console.error('[comercial/costeo-editor] registro de cambios:', String(e).slice(0, 150)); return []; }),
    });
  } catch (error) {
    console.error('[comercial/costeo-editor][GET]', String(error));
    // Tabla puede no existir todavía (migración 85 pendiente) — no romper la pestaña por eso.
    return NextResponse.json({ success: true, estado: null, sinViabilidad: true, migracionPendiente: true });
  }
}

// ═══ PATCH — edición del perfil de COMPRAS ═════════════════════════════════════════════════════
// Compras no modifica el costeo de los asistentes: solo carga costo real y links de las filas
// existentes y agrega/edita/borra filas propias (regla en fusionarEdicionCompras, que ignora todo
// lo demás que mande el cliente). NO ingresa versión al Motor Comercial: no cambia lo cotizado.
export async function PATCH(request: NextRequest, ctx: Params) {
  const { id } = await ctx.params;
  return enCola(id, () => guardarCompras(request, ctx));
}

async function guardarCompras(request: NextRequest, { params }: Params) {
  const { id: userId, rol } = getUser(request);
  if (!userId) return NextResponse.json({ error: 'No autenticado' }, { status: 401 });
  if (rol === 'admin') return NextResponse.json({ error: 'El administrador guarda con el botón normal del costeo.' }, { status: 400 });
  if (!(await esOperadorCompras(userId))) return NextResponse.json({ error: 'Sin permiso para editar el costeo de Compras.' }, { status: 403 });
  const { id } = await params;
  try {
    const negocio = await cargarNegocio(id);
    if (!negocio) return NextResponse.json({ error: 'No encontrado' }, { status: 404 });
    const guardado = await estadoGuardado(negocio.id);
    if (!guardado) return NextResponse.json({ error: 'Este negocio aún no tiene un costeo guardado por el equipo de licitaciones.' }, { status: 409 });
    const body = await request.json().catch(() => ({}));
    const conflicto = await conflictoDeVersion(negocio.id, body);
    if (conflicto) return conflicto;
    const pc = await permisosCrudosDeUsuario(userId);
    const junto = await juntarConLoGuardado(negocio.id, body);
    const r = fusionarEdicionCompras(guardado, junto?.estado ?? body, { fila: !!pc.costeo_agregar_fila, gasto: !!pc.costeo_agregar_gasto, adicional: !!pc.costeo_agregar_adicional });
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: 400 });

    const nombreActor = request.headers.get('x-user-nombre') || (await nombreDe(userId)) || 'Usuario';
    const ahora = ahoraChileSQL();
    await pool.query(
      `UPDATE negocio_costeo_editor SET datos_json = ?, actualizado_por = ?, actualizado_por_nombre = ?, actualizado_at = ? WHERE negocio_id = ?`,
      [JSON.stringify(r.estado), userId, nombreActor, ahora, negocio.id],
    );
    // Bitácora: quién cargó qué costo o agregó qué gasto, y cuándo — el resto del módulo ya lo
    // hace en cada mutación y este guardado era el único que no dejaba huella (§18).
    const cambios = cambiosDeCompras(guardado, r.estado);
    if (cambios.hayCambios) {
      await registrarEvento({
        tipo: 'COMPRAS_COSTEO_ACTUALIZADO', licitacionCodigo: negocio.licitacion_codigo,
        actorId: userId, actorNombre: nombreActor, mensaje: mensajeCambiosCompras(cambios),
        metadata: { negocio_id: negocio.id, ...cambios },
      });
    }
    obtenerAsignacion(negocio.id).then(asig => {
      if (!asig) return;
      // Auditor de Compras (PROMPT 5): al cambiar un link o un costo, se audita esa línea en segundo plano.
      auditarFilasCambiadasEnSegundoPlano(negocio.id, guardado, r.estado, { id: userId, nombre: nombreActor });
      return sincronizarProductosConCosteo(negocio.id);
    }).catch(e => console.error('[comercial/costeo-editor][PATCH] no se pudo sincronizar Productos y cobertura (no crítico):', String(e).slice(0, 150)));
    publicarCambio('compras'); // el costo real consolidado y el dashboard de Compras se actualizan solos
    return NextResponse.json({ success: true, estado: r.estado, actualizadoAt: ahora, junto: junto && { por: junto.por, choques: junto.choques } });
  } catch (error) {
    console.error('[comercial/costeo-editor][PATCH]', String(error));
    return NextResponse.json({ error: mensajeSeguro(error, 'No se pudo completar la operación.') }, { status: 500 });
  }
}

// ═══ PUT — guarda lo editado y lo ingresa como nueva versión del Motor Comercial ═══════════════
export async function PUT(request: NextRequest, ctx: Params) {
  const { id } = await ctx.params;
  return enCola(id, () => guardarCosteo(request, ctx));
}

async function guardarCosteo(request: NextRequest, { params }: Params) {
  const { id: userId, rol } = getUser(request);
  if (!userId) return NextResponse.json({ error: 'No autenticado' }, { status: 401 });
  if (rol !== 'admin' && !(await tienePermisoCosteoEditor(userId))) return sinAccesoCosteo();
  const { id } = await params;

  try {
    const negocio = await cargarNegocio(id);
    if (!negocio) return NextResponse.json({ error: 'No encontrado' }, { status: 404 });
    if (!(await puedeVerNegocioAsignado(userId, rol, negocio.asignado_a)))
      return NextResponse.json({ error: 'Sin permisos' }, { status: 403 });
    if (await costeoCongelado(negocio.id, userId, rol))
      return NextResponse.json({ error: 'Este negocio ya se postuló: el Auditor Técnico quedó congelado, de solo lectura.' }, { status: 409 });

    const body = await request.json().catch(() => ({}));
    const conflicto = await conflictoDeVersion(negocio.id, body);
    if (conflicto) return conflicto;
    const junto = await juntarConLoGuardado(negocio.id, body);
    if (junto) Object.assign(body, junto.estado);
    const margenVenta = Number(body.margenVenta);
    const estado: EstadoCosteoEditor = {
      modalidad: body.modalidad === 'por_linea' || body.modalidad === 'por_categoria' ? body.modalidad : 'suma_alzada',
      margenVenta: Number.isFinite(margenVenta) ? margenVenta : MARGEN_VENTA_DEFECTO,
      grupos: Array.isArray(body.grupos) ? body.grupos : [],
    };
    const invalido = numeroInvalidoDelCosteo(estado);
    if (invalido) return NextResponse.json({ error: invalido }, { status: 400 });
    const filas = editorAFilasCosteo(estado);
    if (!filas.length) return NextResponse.json({ error: 'No hay ítems con datos para guardar' }, { status: 400 });

    // El link del producto es obligatorio en todo ítem ya cotizado — ver filasSinLink. Se corta acá
    // y no solo en el botón del editor: el front puede avisar, pero la garantía de que ningún
    // precio quede sin respaldo tiene que estar donde se escribe de verdad.
    const sinLink = filasSinLink(estado);
    if (sinLink.length) {
      const muestra = sinLink.slice(0, 4).map(f => `"${f.detalle.slice(0, 40)}"`).join(', ');
      return NextResponse.json({
        error: `Falta el link del producto en ${sinLink.length} ítem(s) ya cotizado(s): ${muestra}${sinLink.length > 4 ? `, y ${sinLink.length - 4} más` : ''}. Cada uno necesita en Link 1 un link o un comentario de al menos 5 caracteres (Link 2 y 3 son opcionales).`,
        itemsSinLink: sinLink,
      }, { status: 400 });
    }

    const nombreActor = request.headers.get('x-user-nombre') || (await nombreDe(userId)) || 'Usuario';
    const ahora = ahoraChileSQL();

    const estadoPrevio = await estadoGuardado(negocio.id);
    await pool.query(
      `INSERT INTO negocio_costeo_editor (negocio_id, modalidad, datos_json, actualizado_por, actualizado_por_nombre, actualizado_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE modalidad = VALUES(modalidad), datos_json = VALUES(datos_json),
         actualizado_por = VALUES(actualizado_por), actualizado_por_nombre = VALUES(actualizado_por_nombre),
         actualizado_at = VALUES(actualizado_at)`,
      [negocio.id, estado.modalidad, JSON.stringify(estado), userId, nombreActor, ahora],
    );

    // El interruptor de cada hoja ES la decisión de líneas del negocio (ver el GET): apagar la
    // línea 1 acá tiene que atenuarla también en el Auditor Técnico y sacarla de las alertas del
    // Motor Comercial, sin obligar a repetir la misma decisión en dos pantallas.
    await propagarDecisionDeLineas(negocio, estado, userId);

    const { version, alertas, totales } = await ingresarVersionCosteo(negocio, filas, {
      origen: 'editor', archivoUrl: null, archivoNombre: 'Costeo (editor interno)',
      userId, nombreActor,
    });

    // Registro de cambios del costeo: qué cambió en ESTE guardado (ver registroDeCambios).
    const cambios = resumenCambiosCosteo(estadoPrevio, estado);
    await registrarEvento({
      tipo: 'COSTEO_GUARDADO', licitacionCodigo: negocio.licitacion_codigo,
      actorId: userId, actorNombre: nombreActor, mensaje: `${nombreActor} guardó el costeo (versión ${version}): ${cambios.slice(0, 3).join("; ")}`.slice(0, 500),
      metadata: { negocio_id: negocio.id, version, cambios },
    });

    await registrarActividad({
      usuarioId: Number(userId), accion: 'costeo', entidadTipo: 'licitacion', entidadId: negocio.licitacion_codigo,
      descripcion: `Guardó el costeo (versión ${version}): ${cambios.slice(0, 3).join('; ')}`.slice(0, 300), metadata: { licitacion_codigo: negocio.licitacion_codigo, version },
    });

    // Cambió la cantidad de algún ítem ya guardado: campana a los admin y señal roja arriba del costeo (no crítico).
    try { await avisarCambioDeCantidad(negocio, { id: Number(userId), nombre: nombreActor }, cambiosDeCantidad(estadoPrevio, estado)); }
    catch (e) { console.error('[comercial/costeo-editor] aviso de cambio de cantidad falló (no crítico):', String(e).slice(0, 150)); }

    // Si Compras ya está abierto para este negocio, "Productos y cobertura" se mantiene al día
    // solo (pedido explícito del usuario, 15-sep-2026: "la idea es que lo saque del costeo") — sin
    // esto, guardar un costeo nuevo/corregido DESPUÉS de ganar no se reflejaba ahí hasta apretar el
    // botón manual "Sincronizar con costeo". No crítico: si falla, el costeo igual quedó guardado.
    obtenerAsignacion(negocio.id).then(asig => {
      if (!asig) return;
      auditarFilasCambiadasEnSegundoPlano(negocio.id, estadoPrevio, estado, { id: userId, nombre: nombreActor });
      return sincronizarProductosConCosteo(negocio.id);
    }).catch(e => console.error('[comercial/costeo-editor] no se pudo sincronizar Productos y cobertura (no crítico):', String(e).slice(0, 150)));

    publicarCambio('compras'); // idem: el admin también carga costo real desde acá
    return NextResponse.json({ success: true, version, alertas, totales, actualizadoAt: ahora,
      ...(junto ? { estado, junto: { por: junto.por, choques: junto.choques } } : {}) });
  } catch (error) {
    console.error('[comercial/costeo-editor][PUT]', String(error));
    return NextResponse.json({ error: mensajeSeguro(error, 'No se pudo completar la operación.') }, { status: 500 });
  }
}

/**
 * Lleva los interruptores "¿ofertamos esta hoja?" del editor a la decisión de líneas del negocio.
 *
 * Se manda SIEMPRE la lista completa de líneas conocidas (no solo las que tienen hoja): guardar
 * únicamente las hojas presentes dejaría implícitamente fuera de la oferta a una línea que el
 * costeo todavía no llegó a cotizar, que nadie decidió descartar.
 *
 * Y solo se escribe cuando hay un CAMBIO real: si nadie tocó ningún interruptor, guardar una
 * decisión "ofertamos todas" apagaría el banner del selector sin que nadie lo haya contestado.
 */
async function propagarDecisionDeLineas(
  negocio: { id: number; licitacion_codigo: string; cliente_id: number },
  estado: EstadoCosteoEditor,
  userId: number,
): Promise<void> {
  try {
    const hojas = estado.grupos.filter(g => g.linea != null);
    if (!hojas.length) return; // costeo global o por categoría: no hay decisión de líneas que tomar

    const informe = await leerInforme(negocio.licitacion_codigo, negocio.cliente_id);
    const conocidas = new Map(informe ? lineasOfertablesDelInforme(informe).map(l => [l.linea, l.descripcion]) : []);
    if (!conocidas.size) return; // sin líneas en el informe no se puede validar contra qué se está decidiendo

    const previo = new Map((await leerDecisionLineas(negocio.id)).map(d => [d.linea, d.ofertamos]));
    const lineas = [...conocidas.keys()].sort((a, b) => a - b).map(n => {
      const hoja = hojas.find(g => g.linea === n);
      return {
        linea: n,
        nombre: conocidas.get(n) ?? null,
        ofertamos: hoja ? !!hoja.ofertamos : (previo.get(n) ?? true),
      };
    });
    if (!lineas.some(l => l.ofertamos)) return;                    // apagarlas todas no es una decisión válida
    if (!previo.size && lineas.every(l => l.ofertamos)) return;    // nada apagado y sin decisión previa: no hay nada que registrar
    if (previo.size && lineas.every(l => previo.get(l.linea) === l.ofertamos)) return; // sin cambios

    await guardarLineasOfertadas({
      negocioId: negocio.id, licitacionCodigo: negocio.licitacion_codigo, lineas, usuarioId: userId,
    });
    // Volver a incluir una línea tiene que CREAR su trabajo, no solo marcarla — mismo motivo que
    // en el PUT de /lineas-oferta.
    if (informe) await sincronizar(negocio.id, negocio.licitacion_codigo, informe);
  } catch (e) {
    // La decisión de líneas es un efecto lateral del guardado: si falla, el costeo igual se guarda.
    console.error('[comercial/costeo-editor] propagar decisión de líneas falló (no bloquea):', String(e).slice(0, 200));
  }
}
