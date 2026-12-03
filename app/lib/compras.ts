// app/lib/compras.ts
// MÓDULO DE COMPRAS — Fase 1: esqueleto de entrada (spec "ESPECIFICACIÓN FUNCIONAL — MÓDULO DE
// COMPRAS v2.0", sep-2026, §3-§5). Cuando el negocio pasa a ADJUDICADA (GANADO), este módulo:
//   1) abre una asignación con plazo de 3h hábiles para que el jefe de ventas designe un encargado
//      de Compras, con fallback automático al de menor carga si vence el plazo (§3.3);
//   2) marca la Cadena de Urgencia si el plazo de entrega ofertado es acotado (§3.7);
//   3) arma el Resumen Ejecutivo — de solo lectura, congelado al abrirse (§4);
//   4) siembra las tareas de Validación y Administrativas del catálogo enunciativo (§5).
//
// QUÉ NO ES ESTE ARCHIVO: no duplica el circuito de "Entrega de Proyectos" (Frente F.1,
// app/lib/entrega-proyecto.ts) — ese resuelve "quién debe acusar recibo de que ganamos". Compras
// resuelve "quién ejecuta la compra y con qué tareas". `construirResumenEjecutivo()` de
// entrega-proyecto.ts se REUSA como base del Resumen Ejecutivo (mismo dato, una sola fuente) y acá
// solo se le suman los campos propios de Compras (presupuesto, boleta/contrato exigidos, plazo de
// aceptación de OC, margen previsto) — ver ResumenEjecutivoCompras más abajo.
//
// SIN FERIADOS: "hábil" acá es Lunes-Viernes, sin calendario de feriados chilenos (simplificación
// explícita de Fase 1 — el peor caso es una tarea que aparece con un día de margen de más).
import pool from '@/app/lib/db';
import { ahoraChileSQL } from '@/app/lib/tz';
import { TAREAS_CON_ARCHIVO, CLAVES_ARCHIVO_FIJAS, CLAVES_ARCHIVO_EDITABLES } from '@/app/lib/compras-tarea-archivo-config';
import { registrarEvento } from '@/app/lib/historial';
import { permisosDeUsuario } from '@/app/lib/api-auth';
import { construirResumenEjecutivo, type ResumenEjecutivo } from '@/app/lib/entrega-proyecto';
import { obtenerContactosCliente } from '@/app/lib/congelamiento';
import { enviarAvisoComprasGanado, enviarAvisoOcPorVencer, enviarAvisoPrecompra } from '@/app/lib/email';
import { publicarCambio } from '@/app/lib/sse-bus';
import { destinatariosDe } from '@/app/lib/avisos-destinatarios';
import { encolarAvisoWhatsapp } from '@/app/lib/whatsapp-avisos';
import { normalizarEstado, getEstadoPipeline } from '@/app/lib/pipeline';
import { plazoEntregaDetectadoNegocio } from '@/app/lib/compras-agente-documentos';
import { parsearDiasDeTexto } from '@/app/lib/numeros';
import { interpretarPlazoOfertado } from '@/app/lib/compras-reloj-sugerido';
import { sinTareasRetiradas } from '@/app/lib/compras-tareas-retiradas';
import { calcularHitosGantt, planificarTarea, type AnclaTarea, type EntradaAnclas, type FaseTarea, type HitosGantt } from '@/app/lib/compras-plan';
import { emparejarProductos, type ProductoExistente } from '@/app/lib/compras-producto-sync';
import { costeoGanadoDelNegocio } from '@/app/lib/compras-costeo-ganadas';
import { actaEnNumeracionDelCosteo, type LineaDeActa } from '@/app/lib/compras-lineas-ganadas-core';
import { decidirNoAdjudicadas, esSubestadoFuera, type DecisionNoAdjudicadas } from '@/app/lib/compras-no-adjudicadas';
import { listarPagosOc, ocsConFacturas, ocPagada, ocSoloFacturasAnuladas } from '@/app/lib/compras-pagos-oc';
import { estadoCompraEfectivo, type EstadoCompra } from '@/app/lib/compras-estado-core';
import { borrarCarga, guardarCarga, hayTablaCombustible } from '@/app/lib/compras-combustible';
import { validarCarga, type CargaCombustible } from '@/app/lib/compras-combustible-core';
import { esEstadoCancelada, procesarOcCancelada, reabrirSiOcVigente, registrarCancelacionManual, quitarCancelacionManual } from '@/app/lib/compras-oc-cancelada';

// ── Aritmética de fechas "de pared" (sin reinterpretar zona horaria) ───────────────────────────
// Se trabaja con Date "flotantes": los componentes de la hora de Chile (que ya vienen como texto de
// ahoraChileSQL()/columnas DATETIME) se cargan en un Date vía Date.UTC(), y se leen de vuelta con
// los getters UTC*. Nunca se usa el reloj real ni Intl acá adentro: es aritmética de calendario
// pura, no conversión de zona.
function parsearFechaPared(s: string): Date {
  const [fecha, hora] = String(s).replace('T', ' ').slice(0, 19).split(' ');
  const [y, mo, d] = fecha.split('-').map(Number);
  const [h, mi, se] = (hora || '00:00:00').split(':').map(Number);
  return new Date(Date.UTC(y, (mo || 1) - 1, d || 1, h || 0, mi || 0, se || 0));
}

function aTextoFechaPared(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
}

const HORA_INICIO_JORNADA = 9;
const HORA_FIN_JORNADA = 18;

function esDiaHabil(d: Date): boolean {
  const dow = d.getUTCDay(); // 0 domingo … 6 sábado
  return dow >= 1 && dow <= 5;
}

function alProximoInicioDeJornada(d: Date): Date {
  if (esDiaHabil(d) && d.getUTCHours() < HORA_INICIO_JORNADA) {
    return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), HORA_INICIO_JORNADA, 0, 0));
  }
  if (esDiaHabil(d) && d.getUTCHours() >= HORA_INICIO_JORNADA && d.getUTCHours() < HORA_FIN_JORNADA) return d;
  let x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1, HORA_INICIO_JORNADA, 0, 0));
  while (!esDiaHabil(x)) x = new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth(), x.getUTCDate() + 1, HORA_INICIO_JORNADA, 0, 0));
  return x;
}

/** Suma horas HÁBILES (Lun-Vie, 09:00-18:00) a una fecha de pared. Usado por el SLA de asignación (§3.3). */
export function sumarHorasHabiles(inicio: Date, horas: number): Date {
  let d = alProximoInicioDeJornada(inicio);
  let restante = horas;
  while (restante > 0) {
    const finJornada = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), HORA_FIN_JORNADA, 0, 0));
    const disponibleHoy = (finJornada.getTime() - d.getTime()) / 3_600_000;
    if (restante <= disponibleHoy) { d = new Date(d.getTime() + restante * 3_600_000); restante = 0; }
    else {
      restante -= disponibleHoy;
      d = alProximoInicioDeJornada(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1, HORA_INICIO_JORNADA, 0, 0)));
    }
  }
  return d;
}

/** Suma días HÁBILES (Lun-Vie, cuenta días completos) a una fecha de pared. Usado por plazos de tareas. */
export function sumarDiasHabiles(inicio: Date, dias: number): Date {
  let d = new Date(inicio);
  let restantes = dias;
  while (restantes > 0) {
    d = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1, d.getUTCHours(), d.getUTCMinutes(), 0));
    if (esDiaHabil(d)) restantes--;
  }
  return d;
}

/** Suma días CORRIDOS a una fecha de pared. */
export function sumarDiasCorridos(inicio: Date, dias: number): Date {
  return new Date(inicio.getTime() + dias * 86_400_000);
}

// ── Resumen Ejecutivo extendido (§4) ────────────────────────────────────────────────────────────
export interface ResumenEjecutivoCompras extends ResumenEjecutivo {
  presupuestoProyecto: number | null;
  fechaCierreLicitacion: string | null;
  plazoEntregaOfertado: string | null;       // texto, ej. "45 días corridos — Entrega en bodega del cliente"
  plazoEntregaDias: number | null;           // el mismo dato, en crudo (alimenta la Cadena de Urgencia)
  hitoInicioPlazo: string | null;            // desde cuándo corre el plazo (emisión OC, aceptación OC, firma contrato, decreto)
  requiereBoletaFielCumplimiento: boolean;
  requiereFirmaContrato: boolean;
  plazoAceptacionOC: string;
  existeCosteo: boolean;
  montoCosteado: number | null;
  margenPrevisto: number | null;             // % — (precio de venta neto − costo neto) / precio de venta neto
  /** El costeo cubre solo una parte de la venta: el margen se calculó sobre la venta de lo costeado, no sobre el total adjudicado. */
  margenSobreCosteo?: { ventaCosteada: number; ventaTotal: number };
  /** El negocio no tiene costeo con monto: montoCosteado es el costo de la compra aprobada. */
  costoDesdeCompraAprobada?: boolean;
  /** Licitación por línea con adjudicación parcial: el monto costeado es solo el de las líneas ganadas. */
  costeoGanado?: { ganadas: number[]; postuladas: number[]; perdidas: number[]; costoPostulado: number; filasSinLinea: boolean };
}

/** Lo que el informe de viabilidad sabe de plazos, ya normalizado. Todo puede venir null: una
 *  licitación sin análisis IA, o con un esquema viejo, no debe romper la apertura de Compras. */
export interface PlazosDelInforme {
  plazoEntregaTexto: string | null;   // el de las bases (tope ofertable), tal como lo dice el informe
  plazoEntregaDias: number | null;    // el mismo, en crudo — alimenta la Cadena de Urgencia (§3.7)
  hitoInicioPlazo: string | null;     // desde cuándo corre (§4.2 campo 6)
  plazoAceptacionOC: string | null;   // §4.2 campo 10 — el REAL de estas bases, no el tope legal
}

/**
 * Lee los plazos del informe de viabilidad. DOS ESQUEMAS conviven en la base y hay que soportar
 * los dos: el prompt v3 los guarda bajo `plazos` (con `frontera`, `plazo_entrega_ofertable` y
 * `aceptacion_oc`), mientras que versiones anteriores usaban `linea_tiempo` (con
 * `frontera_inicio_computo` y una lista de `hitos`).
 *
 * BUG REAL (04-sep-2026, 1114-12-LE26): el código solo miraba `linea_tiempo`. Ese informe —como
 * todos los del prompt v3— trae `plazos`, así que el Resumen Ejecutivo salía sin plazo de entrega,
 * sin hito de inicio y con el plazo de aceptación de OC genérico ("tope legal 5 días"), cuando el
 * informe decía textualmente 2 días hábiles desde la emisión de la OC. Tres de los 14 campos
 * obligatorios de §4.2, vacíos por leer la clave equivocada.
 */
export function leerPlazosDelInforme(informe: any): PlazosDelInforme {
  const vacio: PlazosDelInforme = { plazoEntregaTexto: null, plazoEntregaDias: null, hitoInicioPlazo: null, plazoAceptacionOC: null };
  const nucleo = informe?._informe_ia_v3 || informe?._informe_ia || informe;
  if (!nucleo || typeof nucleo !== 'object') return vacio;

  const p = nucleo.plazos;
  const lt = nucleo.linea_tiempo;
  const out: PlazosDelInforme = { ...vacio };

  // Viabilidad v4.0 (P3): hitos fijos en su unidad original + inicio y rango del plazo de entrega.
  // Nada se infiere: si las bases no indican el plazo de aceptación de la OC, se dice así.
  if (nucleo._schema === 'v4' && p) {
    const ini = p.inicio_plazo_entrega;
    if (ini?.evento) {
      const d = ini.desfase?.cantidad != null ? ` (+${ini.desfase.cantidad} ${ini.desfase.unidad || ''})`.trimEnd() : '';
      out.hitoInicioPlazo = `${ini.evento}${d}`;
    }
    const pe = p.plazo_entrega;
    if (pe && (pe.max || pe.min)) {
      out.plazoEntregaTexto = [pe.min ? `mínimo ${pe.min}` : '', pe.max ? `máximo ${pe.max}` : ''].filter(Boolean).join(' · ') + (pe.unidad ? ` ${pe.unidad}` : '');
      const n = /(\d+)/.exec(String(pe.max || pe.min));
      if (n) out.plazoEntregaDias = Number(n[1]);
    }
    const acept = Array.isArray(p.hitos) ? p.hitos.find((h: any) => h?.hito === 'ACEPTACION_OC') : null;
    if (acept?.estado === 'EXISTE' && acept.plazo != null) out.plazoAceptacionOC = `${acept.plazo} ${acept.unidad_original || ''}`.trim();
    else if (acept?.estado === 'NO_INDICADO') out.plazoAceptacionOC = 'No indicado en las bases (aceptar la OC el mismo día)';
    return out;
  }

  // Desde cuándo corre el plazo: `plazos.frontera` (v3) o `linea_tiempo.frontera_inicio_computo`.
  const frontera = p?.frontera || lt?.frontera_inicio_computo;
  if (frontera) {
    out.hitoInicioPlazo = [frontera.descripcion, /^[a-z]+(?:_[a-z]+)*$/.test(String(frontera.base_computo || '')) ? null : frontera.base_computo].filter(Boolean).join(' — ') || null;   // base_computo viene a veces como código interno ("aceptacion_oc"): no se muestra
  }

  // Plazo de entrega. En v3 viene ya redactado ("50 días corridos"); si no, se arma del hito de
  // entrega de la línea de tiempo.
  const ofertable = p?.plazo_entrega_ofertable;
  if (ofertable?.valor) {
    out.plazoEntregaTexto = String(ofertable.valor);
    const n = /(\d+)/.exec(String(ofertable.valor));
    if (n) out.plazoEntregaDias = Number(n[1]);
  } else if (ofertable?.duracion != null) {
    out.plazoEntregaDias = Number(ofertable.duracion);
    out.plazoEntregaTexto = `${ofertable.duracion} ${ofertable.unidad || 'días'}`.trim();
  } else {
    const hitos = Array.isArray(p?.hitos) ? p.hitos : Array.isArray(lt?.hitos) ? lt.hitos : [];
    const entrega = hitos.find((h: any) => /entrega/i.test(String(h?.hito || '')));
    if (entrega) {
      const dias = entrega.duracion_dias ?? entrega.duracion_corridos ?? entrega.duracion;
      out.plazoEntregaDias = dias != null ? Number(dias) : null;
      out.plazoEntregaTexto = [
        out.plazoEntregaDias != null ? `${out.plazoEntregaDias} ${entrega.unidad || entrega.tipo_dias || 'días'}`.trim() : null,
        entrega.hito,
      ].filter(Boolean).join(' — ') || null;
    }
  }

  // Plazo para aceptar la OC: el de ESTAS bases si el informe lo identificó.
  const ac = p?.aceptacion_oc;
  if (ac?.duracion != null) {
    // La IA a veces trae la unidad con el número adentro («48 horas hábiles»): salía «48 48 horas hábiles» (QA 13-nov).
    const unidad = String(ac.unidad || 'días').trim();
    out.plazoAceptacionOC = (unidad.startsWith(String(ac.duracion)) ? unidad : `${ac.duracion} ${unidad}`).trim()
      + (ac.inferido ? ' (inferido de las bases)' : '');
  }

  return out;
}

/**
 * Arma el Resumen Ejecutivo de Compras: la base (`construirResumenEjecutivo`, ya usada por Entrega
 * de Proyectos) más los campos propios de Compras. Los campos de bases (boleta/contrato/hito de
 * plazo) salen del informe de viabilidad IA, que YA los extrae (Módulo Plazos del prompt v3) — no
 * se dispara ninguna llamada nueva a IA. Cobertura parcial: si la licitación no tiene ese análisis,
 * el campo queda en null/false y se anota en `faltantes`, nunca se inventa.
 */
export async function construirResumenEjecutivoCompras(
  negocioId: number, licitacionCodigo: string,
): Promise<ResumenEjecutivoCompras> {
  const base = await construirResumenEjecutivo(negocioId, licitacionCodigo);
  const faltantes = [...base.faltantes];

  // BUG REAL (11-sep-2026, reportado por el usuario contra el negocio 717): el presupuesto que
  // publica Mercado Público viene CON IVA por defecto — es la misma regla que ya usan
  // viabilidad-ia.ts y motor-comercial.ts (÷1,19 salvo régimen Ley FORA/exento) — pero acá se
  // tomaba crudo de `licitaciones_cache.monto`, así que el "Presupuesto del proyecto" del Resumen
  // Ejecutivo salía CON IVA mientras `montoCosteado`, `montoNuestro` y toda cotización son NETO:
  // una comparación de peras con manzanas ($41.176.471 bruto contra $40.378.376 neto, en ese caso
  // real). El informe de viabilidad SÍ sabe distinguir bruto/neto/régimen (leyó las bases de
  // verdad) — se usa como fuente PRIMARIA para el presupuesto; `licitaciones_cache.monto` (sin
  // ningún dato de régimen) queda como respaldo, convertido con el mismo supuesto por defecto que
  // el resto del sistema.
  const IVA = 1.19;
  let presupuestoProyecto: number | null = null;
  let presupuestoProyectoBrutoMP: number | null = null;
  let fechaCierreLicitacion: string | null = null;
  try {
    const [rows] = await pool.query(
      `SELECT monto, DATE_FORMAT(fecha_cierre, '%Y-%m-%d %H:%i:%s') AS fecha_cierre
         FROM licitaciones_cache WHERE codigo = ? LIMIT 1`,
      [licitacionCodigo],
    ) as any;
    const f = (rows as any[])[0];
    if (f) {
      presupuestoProyectoBrutoMP = f.monto != null ? Number(f.monto) : null;
      fechaCierreLicitacion = f.fecha_cierre || null;
    }
  } catch (e) {
    console.error('[compras] licitaciones_cache no legible:', String(e).slice(0, 150));
  }

  let requiereBoletaFielCumplimiento = false;
  let requiereFirmaContrato = false;
  let plazos: PlazosDelInforme = { plazoEntregaTexto: null, plazoEntregaDias: null, hitoInicioPlazo: null, plazoAceptacionOC: null };
  try {
    const [rows] = await pool.query(
      `SELECT informe_ejecutivo FROM viabilidad_licitacion WHERE licitacion_codigo = ? LIMIT 1`,
      [licitacionCodigo],
    ) as any;
    const raw = (rows as any[])[0]?.informe_ejecutivo;
    const informe = raw ? (typeof raw === 'string' ? JSON.parse(raw) : raw) : null;
    // El esquema v2.1/v3 del PROMPT 2 guarda estos campos en la raíz del informe crudo; según la
    // versión que analizó esta licitación puede venir directo o envuelto en _informe_ia(_v3).
    const nucleo = informe?._informe_ia_v3 || informe?._informe_ia || informe;
    const adm = nucleo?.requisitos_admisibilidad;
    if (adm && nucleo?._schema === 'v4') {
      // v4.0 (P6): garantías y contrato con estado EXISTE / NO_EXISTE / NO_INDICADO.
      requiereBoletaFielCumplimiento = adm.garantias?.fiel_cumplimiento?.estado === 'EXISTE';
      requiereFirmaContrato = adm.garantias?.contrato?.estado === 'EXISTE';
    } else if (adm) {
      requiereBoletaFielCumplimiento = !!(adm.fiel_cumplimiento?.exige ?? adm.boleta?.aplica);
      requiereFirmaContrato = !!adm.contrato?.exige;
    }
    plazos = leerPlazosDelInforme(informe);
    // Mismo criterio que motor-comercial.ts (línea ~298): el `.neto` ya viene calculado por la IA
    // que leyó las bases reales; si falta, se deriva del `.bruto` respetando `con_iva`/`regimen_fora`
    // — nunca al revés (preferir `.bruto` sin convertir mezclaba unidades, el bug de arriba).
    if (nucleo?.presupuesto) {
      const pres = nucleo.presupuesto;
      const exento = !!pres.presupuesto_exento || !!pres.regimen_fora || pres.con_iva === false;
      // Un 0 es «sin presupuesto» (informes guardados): queda vacío para que valga el respaldo de MP.
      presupuestoProyecto = Number(pres.neto) || (exento ? Number(pres.bruto) : Number(pres.bruto) / IVA) || null;
    }
    if (!adm && !nucleo?.plazos && !nucleo?.linea_tiempo) {
      faltantes.push('Sin informe de viabilidad IA con datos de bases: boleta, contrato e inicio del plazo no se pudieron determinar automáticamente.');
    }
  } catch (e) {
    console.error('[compras] informe de viabilidad no legible:', String(e).slice(0, 150));
  }

  // Respaldo: sin informe de viabilidad (o sin su bloque de presupuesto), se usa el monto crudo de
  // MP — no trae dato de régimen, así que se aplica el supuesto por defecto del resto del sistema
  // ("viene con IVA salvo que se sepa lo contrario"). Peor que el informe real, mejor que nada.
  if (presupuestoProyecto == null && presupuestoProyectoBrutoMP != null) {
    presupuestoProyecto = presupuestoProyectoBrutoMP / IVA;
  }

  // §4.2 campo 5 pide el plazo "declarado en NUESTRA oferta", no el máximo que permitían las bases.
  // Orden de fuentes (pedido explícito del usuario, 15-sep-2026 — "prefiero que lo tome del
  // auditor y que la IA solo lo verifique"):
  //   1. El Auditor Técnico EN VIVO (tabla `checklist_comercial`, bloque COMERCIAL) — es la fuente
  //      de verdad, y el usuario la sigue editando/aprobando DESPUÉS de que el negocio se congela
  //      (bypass de admin, ver congelamiento.ts). Por eso se lee la tabla en vivo y NO solo el
  //      paquete congelado — un negocio viejo puede tener el criterio cargado hoy aunque se haya
  //      congelado hace semanas sin ese dato.
  //   2. Si la tabla en vivo no tiene ese criterio (negocio sin fila ni siquiera creada todavía):
  //      el paquete congelado (`base.plazosComprometidos`), por si el criterio se borró de la
  //      tabla en vivo pero el traspaso ya lo había capturado.
  //   3. Si ninguno de los dos existe: el plazo que la auditoría con IA detectó leyendo los
  //      documentos reales — ya NO es la fuente preferida, queda solo de respaldo mientras nadie
  //      cargó el dato en el Auditor Técnico.
  //   4. Si tampoco hay auditoría de IA corrida: queda en null y se anota en faltantes — nunca se
  //      rellena con un texto genérico.
  let plazoEntregaOfertado: string | null = null;
  let plazoEntregaDias = plazos.plazoEntregaDias;
  try {
    const [rows] = await pool.query(
      `SELECT valor_texto FROM checklist_comercial
        WHERE negocio_id = ? AND bloque = 'COMERCIAL' AND tipo = 'dato' AND titulo LIKE '%entrega%'
          AND valor_texto IS NOT NULL AND valor_texto <> ''
        ORDER BY updated_at DESC LIMIT 1`,
      [negocioId],
    ) as any;
    const vivo = (rows as any[])[0]?.valor_texto?.trim();
    if (vivo) {
      plazoEntregaOfertado = vivo;
      const n = /(\d+)/.exec(vivo);
      if (n) plazoEntregaDias = Number(n[1]);
    }
  } catch (e) {
    console.error('[compras] no se pudo leer checklist_comercial en vivo:', String(e).slice(0, 150));
  }
  if (!plazoEntregaOfertado) {
    const comprometido = (base.plazosComprometidos || []).find(pl => /entrega/i.test(pl.titulo) && (pl.valor || '').trim());
    plazoEntregaOfertado = comprometido?.valor?.trim() || null;
  }
  if (!plazoEntregaOfertado) {
    try {
      const detectado = await plazoEntregaDetectadoNegocio(negocioId);
      if (detectado?.citaVerificada && detectado.texto) {
        plazoEntregaOfertado = detectado.texto;
        if (detectado.dias != null) plazoEntregaDias = detectado.dias;
      }
    } catch (e) {
      console.error('[compras] no se pudo leer plazoEntregaDetectado:', String(e).slice(0, 150));
    }
  }
  if (!plazoEntregaOfertado) {
    faltantes.push('Plazo de entrega ofertado: sin dato del Auditor Técnico ni de la auditoría con IA — cárgalo en el Auditor Técnico o corre "Auditar este negocio completo con IA".');
  }
  const hitoInicioPlazo = plazos.hitoInicioPlazo;

  // Plazo para aceptar la OC (§5.2): el de estas bases si el informe lo identificó, si no el legal.
  const plazoAceptacionOC = plazos.plazoAceptacionOC
    ? `${plazos.plazoAceptacionOC} — según las bases de esta licitación.`
    : 'Plazo de las bases; tope legal 5 días corridos si no está declarado.';

  // ── Costeo: el paquete congelado es la foto de la POSTULACIÓN, no del momento de ganar ──────
  // BUG REAL (04-sep-2026, negocio 717): el paquete de 1114-12-LE26 se congeló el 06-ago con
  // `costeo: null` — en ese momento no había costeo cargado. El costeo apareció después y quedó
  // vigente en checklist_comercial_costeo, pero el Resumen Ejecutivo seguía diciendo "sin costeo"
  // y sin margen previsto, que es justo el número del que depende la Compuerta 2 (§10.3, piso del
  // 20%). Si el paquete no lo trae, se busca AHORA en la fuente viva.
  // 11-nov-2026 (1004823-11-LE26, negocio 1382): el Resumen mostraba $36.646.234 de «Monto costeado»
  // (v6 de 16-oct, las 3 líneas del llamado, congelada al postular) cuando el costeo vigente (v7,
  // solo la línea ofertada) valía $19.915.714: el paquete mandaba aunque el costeo se hubiera editado
  // después (permiso costeo_editar_postulado). Ahora manda SIEMPRE el vigente; el congelado queda
  // solo de respaldo si no hay ninguno vivo.
  let costeo = base.costeo;
  {
    try {
      const [rows] = await pool.query(
        `SELECT version, archivo_nombre, total_costo_neto, total_precio_neto
           FROM checklist_comercial_costeo WHERE negocio_id = ? AND vigente = 1 LIMIT 1`,
        [negocioId],
      ) as any;
      const r = (rows as any[])[0];
      if (r) {
        costeo = {
          totalCostoNeto: r.total_costo_neto != null ? Number(r.total_costo_neto) : null,
          totalPrecioNeto: r.total_precio_neto != null ? Number(r.total_precio_neto) : null,
          archivoNombre: r.archivo_nombre, version: r.version,
        };
      }
    } catch (e) {
      console.error('[compras] costeo vigente no legible:', String(e).slice(0, 150));
    }
  }

  // ── Contactos del cliente: mismo caso ────────────────────────────────────────────────────────
  // Si MP estaba caído cuando se congeló el paquete, el hueco quedó ahí. Se vuelve a pedir ahora
  // (§4.2 campo 11: "nombre, teléfono, correo, todo dato disponible") — es la primera tarea del
  // encargado, §5.3, así que llegar sin ese dato es llegar sin poder empezar.
  let contactosCliente = base.contactosCliente;
  if (!contactosCliente) {
    try { contactosCliente = await obtenerContactosCliente(licitacionCodigo); } catch { /* MP caído: queda el faltante */ }
  }
  // El teléfono/correo del "Operador de la compra" salen del ACTA (acta-adjudicacion.ts), que casi
  // siempre se lee DESPUÉS de que este paquete se congeló — el bloque de arriba no dispara porque
  // `contactosCliente` YA viene con datos (organismo, nombre) desde la API de MP al congelar, así
  // que esos 2 campos se quedaban sin completar para siempre aunque el acta los tuviera. Se
  // completan acá con una consulta directa (sin pasar por la API de MP, que ya respondió arriba).
  if (contactosCliente && (!contactosCliente.usuarioTelefono || !contactosCliente.usuarioEmail)) {
    try {
      const [[c2]] = await pool.query(
        `SELECT contacto_telefono, contacto_email FROM adjudicacion_cache WHERE licitacion_codigo = ? LIMIT 1`,
        [licitacionCodigo],
      ) as any;
      if (c2?.contacto_telefono || c2?.contacto_email) {
        contactosCliente = {
          ...contactosCliente,
          usuarioTelefono: contactosCliente.usuarioTelefono || c2.contacto_telefono || null,
          usuarioEmail: contactosCliente.usuarioEmail || c2.contacto_email || null,
        };
      }
    } catch (e) {
      console.error('[compras] contacto del acta no legible:', String(e).slice(0, 150));
    }
  }

  const existeCosteo = !!costeo;
  let montoCosteado = costeo?.totalCostoNeto ?? null;
  // Solo las líneas que ganamos (2378-117-LP26: postulamos 2, ganamos 1 y el costo mostraba las 2).
  let costeoGanado: ResumenEjecutivoCompras['costeoGanado'];
  if (montoCosteado != null && montoCosteado > 0) {
    const g = await costeoGanadoDelNegocio(negocioId, montoCosteado);
    if (g?.parcial) {
      costeoGanado = { ganadas: g.ganadas, postuladas: g.postuladas, perdidas: g.perdidas, costoPostulado: montoCosteado, filasSinLinea: g.filasSinLinea };
      montoCosteado = g.costo;
    }
  }
  const { margen: margenPrevisto, sobreCosteo: margenSobreCosteo } = calcularMargenPrevisto(base.montoNuestro, montoCosteado, costeo?.totalPrecioNeto ?? null, !!costeoGanado);
  if (!existeCosteo) faltantes.push('El negocio no tiene costeo registrado: no se puede calcular el margen previsto.');

  // Los faltantes que trae la base se recalculan: el respaldo de arriba puede haberlos resuelto, y
  // dejarlos igual sería avisar de un hueco que ya no existe.
  const faltantesFinales = faltantes.filter(f =>
    !(contactosCliente && /contactos del cliente/i.test(f)) &&
    !(existeCosteo && /costeo/i.test(f)));
  if (!plazoEntregaOfertado) faltantesFinales.push('No se pudo determinar el plazo de entrega: revísalo en las bases.');

  return {
    ...base, faltantes: faltantesFinales, costeo, contactosCliente,
    presupuestoProyecto, fechaCierreLicitacion,
    plazoEntregaOfertado, plazoEntregaDias, hitoInicioPlazo,
    requiereBoletaFielCumplimiento, requiereFirmaContrato, plazoAceptacionOC,
    existeCosteo, montoCosteado, margenPrevisto, margenSobreCosteo, costeoGanado,
  };
}

/** Margen previsto = (venta − costo) / venta. QA 24-nov: en 727202-72-LP26 se restaba el costo de 13 líneas ($11,8 M) a la venta de las 141 ($188,6 M) y daba 93,7 %
 *  (el comparativo, sobre lo costeado, daba 21,3 %). Si el costeo trae su propia venta y es menos del 75 % de la adjudicada, el margen se calcula sobre esa venta y se avisa.
 *  Con adjudicación parcial por línea (`hayGanadoParcial`) el costo ya viene filtrado a las líneas ganadas: no se toca. */
function calcularMargenPrevisto(montoNuestro: number | null | undefined, costo: number | null, precioCosteo: number | null | undefined, hayGanadoParcial: boolean)
  : { margen: number | null; sobreCosteo?: { ventaCosteada: number; ventaTotal: number } } {
  if (!montoNuestro || montoNuestro <= 0 || costo == null) return { margen: null };
  let venta = montoNuestro; let sobreCosteo: { ventaCosteada: number; ventaTotal: number } | undefined;
  if (!hayGanadoParcial && precioCosteo && precioCosteo > 0 && precioCosteo < montoNuestro * 0.75) { venta = precioCosteo; sobreCosteo = { ventaCosteada: precioCosteo, ventaTotal: montoNuestro }; }
  return { margen: Math.round(((venta - costo) / venta) * 1000) / 10, sobreCosteo };
}

// Cadena de Urgencia (§3.7/§15.2): plazo comprometido menor a 3 días. Simplificación de Fase 1: no
// distingue hábiles/corridos para este umbral — cualquiera de los dos bajo 3 ya es urgente.
function esUrgentePorPlazo(plazoEntregaDias: number | null): boolean {
  return plazoEntregaDias != null && plazoEntregaDias < 3;
}

// ── Apertura (§3) ───────────────────────────────────────────────────────────────────────────────

/**
 * Abre Compras para un negocio recién ganado. IDEMPOTENTE (INSERT IGNORE sobre la PK): si ya
 * estaba abierta no hace nada. Nunca lanza — un fallo acá no debe romper la promoción a ADJUDICADA.
 * Devuelve true solo si la ABRIÓ en esta llamada (para saber si corresponde loguear).
 */
export async function abrirComprasSiCorresponde(
  negocioId: number, licitacionCodigo: string, asignadoOriginal: number | null,
  opts: { precompra?: boolean } = {},
): Promise<boolean> {
  const precompra = !!opts.precompra;
  try {
    const [ya] = await pool.query(`SELECT 1 FROM compras_asignacion WHERE negocio_id = ? LIMIT 1`, [negocioId]) as any;
    if ((ya as any[]).length > 0) {
      // Ya abierta: si llega la adjudicación firme, la pre-compra pasa a ganada; si vuelve a POSIBLE ADJ,
      // se reabre la que se había cerrado por no adjudicarse. En ambos casos no es una apertura nueva.
      if (precompra) await reabrirPrecompra(negocioId);
      else await promoverPrecompraAGanada(negocioId, licitacionCodigo);
      return false;
    }

    const resumen = await construirResumenEjecutivoCompras(negocioId, licitacionCodigo);
    const ahora = ahoraChileSQL();
    const vencimiento = aTextoFechaPared(sumarHorasHabiles(parsearFechaPared(ahora), 3));
    const urgente = esUrgentePorPlazo(resumen.plazoEntregaDias);

    let r: any;
    try {
      [r] = await pool.query(
        `INSERT IGNORE INTO compras_asignacion
           (negocio_id, licitacion_codigo, ganado_at, vencimiento_asignacion_at, urgente, resumen_json, resumen_generado_at, created_at, precompra, precompra_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [negocioId, licitacionCodigo, ahora, vencimiento, urgente ? 1 : 0, JSON.stringify(resumen), ahora, ahora, precompra ? 1 : 0, precompra ? ahora : null],
      ) as any;
    } catch (e: any) {
      if (e?.code !== 'ER_BAD_FIELD_ERROR') throw e;
      // Migration-145 sin aplicar: una pre-compra NO puede abrirse como si fuera ganada.
      if (precompra) { console.error('[compras] pre-compra no abierta: falta aplicar migration-145.'); return false; }
      [r] = await pool.query(
        `INSERT IGNORE INTO compras_asignacion
           (negocio_id, licitacion_codigo, ganado_at, vencimiento_asignacion_at, urgente, resumen_json, resumen_generado_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [negocioId, licitacionCodigo, ahora, vencimiento, urgente ? 1 : 0, JSON.stringify(resumen), ahora, ahora],
      ) as any;
    }
    if (!r?.affectedRows) return false; // otra corrida la abrió primero

    await notificarProyectoGanadoCompras(negocioId, licitacionCodigo, resumen.licitacionNombre, asignadoOriginal, urgente, {
      organismo: resumen.organismo, monto: resumen.montoNuestro,
      plazoEntrega: resumen.plazoEntregaOfertado, vencimientoAsignacion: vencimiento,
    }, precompra);

    console.log(`[compras] ${precompra ? 'PRE-COMPRA abierta' : 'abierta'} para negocio ${negocioId} (${licitacionCodigo})${urgente ? ' · URGENTE' : ''}` +
      (resumen.faltantes.length ? ` · ${resumen.faltantes.length} faltante(s) en el resumen` : ''));
    return true;
  } catch (e) {
    console.error('[compras] abrir compras falló (no bloquea la adjudicación):', String(e).slice(0, 300));
    return false;
  }
}

// ── Pre-compra: Compras abierto en POSIBLE ADJ, antes de la adjudicación firme ──────────────────

/** ¿Este negocio está en pre-compra (abierto, sin adjudicación firme)? false si no hay fila o falta la migration-145. */
export async function esPrecompra(negocioId: number): Promise<boolean> {
  try {
    const [rows] = await pool.query(`SELECT precompra FROM compras_asignacion WHERE negocio_id = ? LIMIT 1`, [negocioId]) as any;
    return !!(rows as any[])[0]?.precompra;
  } catch (e: any) {
    if (e?.code === 'ER_BAD_FIELD_ERROR') return false;
    throw e;
  }
}

/** Llegó la adjudicación firme: la pre-compra pasa a ganada. ganado_at pasa a la fecha real (ancla de la vista mensual). */
async function promoverPrecompraAGanada(negocioId: number, licitacionCodigo: string): Promise<void> {
  if (!(await esPrecompra(negocioId))) return;
  const ahora = ahoraChileSQL();
  await pool.query(
    `UPDATE compras_asignacion
        SET precompra = 0, ganado_at = ?,
            cierre_legado = NULL, cierre_legado_nota = NULL, cierre_legado_por = NULL, cierre_legado_por_nombre = NULL, cierre_legado_at = NULL
      WHERE negocio_id = ? AND precompra = 1`,
    [ahora, negocioId],
  );
  const [rows] = await pool.query(`SELECT asignado_a FROM compras_asignacion WHERE negocio_id = ? LIMIT 1`, [negocioId]) as any;
  const encargado = (rows as any[])[0]?.asignado_a ?? null;
  if (encargado) {
    await registrarEvento({
      tipo: 'COMPRAS_ASIGNADO', licitacionCodigo, usuarioId: Number(encargado), actorId: null, actorNombre: 'Mercado Público',
      mensaje: `🏆 ${licitacionCodigo} se adjudicó: tu pre-compra pasa a Compras en firme (ya se puede comprar).`,
      metadata: { negocio_id: negocioId, precompra_confirmada: true },
    }).catch(() => {});
  }
  publicarCambio('compras');
  console.log(`[compras] pre-compra confirmada como ganada: negocio ${negocioId} (${licitacionCodigo})`);
  // Llegó la adjudicación firme: lo que el asistente eligió en el Auditor pasa solo a Compras (una vez; en segundo plano).
  void import('@/app/lib/compras-del-auditor').then(m => m.traspasarDelAuditorAlGanar(negocioId)).catch(() => {});
}

/** La licitación volvió a POSIBLE ADJ: se quita el cierre «sin adjudicar» que se había puesto. */
async function reabrirPrecompra(negocioId: number): Promise<void> {
  await pool.query(
    `UPDATE compras_asignacion
        SET cierre_legado = NULL, cierre_legado_nota = NULL, cierre_legado_por = NULL, cierre_legado_por_nombre = NULL, cierre_legado_at = NULL
      WHERE negocio_id = ? AND precompra = 1 AND cierre_legado = 'PRECOMPRA_SIN_ADJUDICAR'`,
    [negocioId],
  );
  publicarCambio('compras');
}

/** La licitación salió de POSIBLE ADJ sin ganarse (perdida, revocada, desierta o devuelta): se cierra la pre-compra conservando todo el trabajo. */
async function cerrarPrecompraSinAdjudicar(negocioId: number, licitacionCodigo: string, motivo: string): Promise<void> {
  const [r] = await pool.query(
    `UPDATE compras_asignacion
        SET cierre_legado = 'PRECOMPRA_SIN_ADJUDICAR', cierre_legado_nota = ?, cierre_legado_por = NULL,
            cierre_legado_por_nombre = 'Sistema', cierre_legado_at = ?
      WHERE negocio_id = ? AND precompra = 1 AND cierre_legado IS NULL`,
    [motivo, ahoraChileSQL(), negocioId],
  ) as any;
  if (!r?.affectedRows) return;
  const [rows] = await pool.query(`SELECT asignado_a FROM compras_asignacion WHERE negocio_id = ? LIMIT 1`, [negocioId]) as any;
  const encargado = (rows as any[])[0]?.asignado_a ?? null;
  if (encargado) {
    await registrarEvento({
      tipo: 'COMPRAS_CIERRE_LEGADO', licitacionCodigo, usuarioId: Number(encargado), actorId: null, actorNombre: 'Sistema',
      mensaje: `La pre-compra de ${licitacionCodigo} se cerró: ${motivo}`,
      metadata: { negocio_id: negocioId, estado: 'PRECOMPRA_SIN_ADJUDICAR' },
    }).catch(() => {});
  }
  publicarCambio('compras');
}

/**
 * Engancha Compras con el estado del negocio. Se llama cada vez que cambia estado_pipeline:
 *  · POSIBLE_ADJ → abre la pre-compra (o reabre la cerrada).
 *  · ADJUDICADA  → si había pre-compra, la confirma como ganada. NO abre Compras desde cero: eso sigue
 *                  siendo del acta de Mercado Público (procesar-postuladas).
 *  · cualquier otro → si había pre-compra, la cierra «sin adjudicar».
 * Nunca lanza.
 */
export async function sincronizarPrecompraConEstado(
  negocioId: number, licitacionCodigo: string, asignadoOriginal: number | null, estadoNuevo: string | null,
): Promise<void> {
  try {
    const estado = normalizarEstado(estadoNuevo);
    if (estado === 'POSIBLE_ADJ') {
      await abrirComprasSiCorresponde(negocioId, licitacionCodigo, asignadoOriginal, { precompra: true });
    } else if (estado === 'ADJUDICADA') {
      await promoverPrecompraAGanada(negocioId, licitacionCodigo);
    } else {
      await cerrarPrecompraSinAdjudicar(negocioId, licitacionCodigo,
        `la licitación pasó a ${getEstadoPipeline(estadoNuevo)?.label || estadoNuevo || 'otro estado'} sin adjudicarse.`);
    }
  } catch (e) {
    console.error('[compras] sincronizar pre-compra falló (no bloquea el cambio de estado):', String(e).slice(0, 300));
  }
}

/**
 * Quién debe enterarse de que hay un proyecto nuevo esperando encargado de Compras: el asistente
 * comercial que lo trabajó, todos los admin, y cualquiera con el permiso `aprobar_comercial`
 * ("jefe de ventas" — ya es el permiso de quien aprueba el negocio comercial, no se creó uno nuevo).
 */
export async function destinatariosAperturaCompras(asignadoOriginal: number | null): Promise<number[]> {
  const ids = new Set<number>();
  if (asignadoOriginal) ids.add(Number(asignadoOriginal));
  try {
    // Compras es solo de Grupo ICA (cliente 1): los avisos no pueden llegar a usuarios de otras empresas-cliente.
    const [rows] = await pool.query(`SELECT id, rol FROM usuarios WHERE activo = TRUE AND COALESCE(cliente_id, 1) = 1`) as any;
    for (const u of rows as any[]) {
      if (u.rol === 'admin') { ids.add(Number(u.id)); continue; }
      if (u.rol === 'externo') continue;
      const p = await permisosDeUsuario(Number(u.id), u.rol);
      if (p.aprobar_comercial) ids.add(Number(u.id));
    }
  } catch (e) {
    console.error('[compras] no se pudo resolver destinatarios de apertura:', String(e).slice(0, 150));
  }
  return Array.from(ids);
}

async function notificarProyectoGanadoCompras(
  negocioId: number, licitacionCodigo: string, licitacionNombre: string | null,
  asignadoOriginal: number | null, urgente: boolean,
  datosCorreo: { organismo: string | null; monto: number | null; plazoEntrega: string | null; vencimientoAsignacion: string },
  precompra = false,
): Promise<void> {
  const destinatarios = await destinatariosAperturaCompras(asignadoOriginal);
  // Pre-compra: además de los de siempre, quienes tienen el permiso `compras` (son los candidatos a encargado).
  if (precompra) {
    try {
      for (const c of await candidatosEncargado()) if (!destinatarios.includes(c.id)) destinatarios.push(c.id);
    } catch (e) {
      console.error('[compras] no se pudieron sumar los encargados a la pre-compra:', String(e).slice(0, 150));
    }
  }
  const prefijo = urgente ? '🔴 URGENTE — ' : '🛒 ';
  const mensaje = precompra
    ? `${prefijo}Posible adjudicación, abre PRE-COMPRA: ${licitacionNombre || licitacionCodigo}. Asignar encargado (3h hábiles); aún no se puede comprar.`
    : `${prefijo}Proyecto ganado, entra a Compras: ${licitacionNombre || licitacionCodigo}. Asignar encargado (3h hábiles).`;

  // Correo además de la campana: la spec (§3.2/§22) pide los DOS canales — "se notifica a todos los
  // intervinientes, por sistema y correo". Se resuelve nombre y correo de una sola consulta para no
  // pegarle a la tabla una vez por destinatario.
  let contactos = new Map<number, { nombre: string | null; email: string | null }>();
  if (destinatarios.length) {
    try {
      const [urows] = await pool.query(
        `SELECT id, nombre, email FROM usuarios WHERE id IN (${destinatarios.map(() => '?').join(',')})`,
        destinatarios,
      ) as any;
      contactos = new Map((urows as any[]).map(u => [Number(u.id), { nombre: u.nombre ?? null, email: u.email ?? null }]));
    } catch (e) {
      console.error('[compras] no se pudieron leer los correos de los destinatarios:', String(e).slice(0, 150));
    }
  }

  for (const uid of destinatarios) {
    const contacto = contactos.get(uid);
    try {
      await registrarEvento({
        tipo: 'COMPRAS_PROYECTO_GANADO',
        licitacionCodigo, licitacionNombre,
        usuarioId: uid, usuarioNombre: contacto?.nombre ?? null,
        actorId: null, actorNombre: 'Mercado Público',
        mensaje,
        metadata: { negocio_id: negocioId, licitacion_codigo: licitacionCodigo, urgente, requiere_asignacion: true, precompra },
      });
    } catch (e) {
      console.error(`[compras] no se pudo notificar al usuario ${uid}:`, String(e).slice(0, 150));
    }
    // El correo NUNCA bloquea la apertura: si el SMTP está caído, la campana ya avisó y el módulo
    // igual quedó abierto (enviarAvisoComprasGanado devuelve false y sigue).
    if (!contacto?.email) continue;
    try {
      if (precompra) {
        await enviarAvisoPrecompra({
          to: contacto.email, nombre: contacto.nombre, para: uid === Number(asignadoOriginal) ? 'asistente' : 'compras',
          codigo: licitacionCodigo, licitacionNombre, organismo: datosCorreo.organismo, monto: datosCorreo.monto,
          plazoEntrega: datosCorreo.plazoEntrega, negocioId,
        });
        continue;
      }
      await enviarAvisoComprasGanado({
        to: contacto.email, nombre: contacto.nombre,
        codigo: licitacionCodigo, licitacionNombre, organismo: datosCorreo.organismo, monto: datosCorreo.monto,
        urgente, plazoEntrega: datosCorreo.plazoEntrega,
        vencimientoAsignacion: datosCorreo.vencimientoAsignacion, negocioId,
      });
    } catch (e) {
      console.error(`[compras] no se pudo enviar el correo al usuario ${uid}:`, String(e).slice(0, 150));
    }
  }
}

// ── Asignación (§3.3) ───────────────────────────────────────────────────────────────────────────
export interface CandidatoEncargado { id: number; nombre: string | null; carga: number }

/** Candidatos a Encargado de Compras: admin + cualquiera con el permiso `compras`, con su carga actual. */
export async function candidatosEncargado(): Promise<CandidatoEncargado[]> {
  // Los permisos vienen en la misma lectura (misma regla que permisosDeUsuario): antes se pedían usuario por usuario, en serie (~1,2 s, 22-oct-2026).
  // Compras es solo de Grupo ICA (cliente 1).
  const [rows] = await pool.query(`SELECT id, nombre, rol, permisos FROM usuarios WHERE activo = TRUE AND COALESCE(cliente_id, 1) = 1`) as any;
  const candidatos: Array<{ id: number; nombre: string | null }> = [];
  const adminsSinMarca: Array<{ id: number; nombre: string | null }> = [];
  for (const u of rows as any[]) {
    if (u.rol === 'externo') continue;
    let p: any = {};
    try { p = u.permisos ? (typeof u.permisos === 'string' ? JSON.parse(u.permisos) : u.permisos) : {}; } catch { /* permisos ilegibles = sin permisos extra */ }
    if (p?.compras) candidatos.push({ id: Number(u.id), nombre: u.nombre });
    else if (u.rol === 'admin') adminsSinMarca.push({ id: Number(u.id), nombre: u.nombre });
  }
  // Quién puede ser encargado lo decide el permiso «Encargado de Compras» del perfil (antes entraban TODOS los admin).
  // Solo si nadie lo tiene marcado se usan los admin, para que la lista nunca quede vacía.
  if (candidatos.length === 0) candidatos.push(...adminsSinMarca);
  if (candidatos.length === 0) return [];
  const ids = candidatos.map(c => c.id);
  const ph = ids.map(() => '?').join(',');
  const [cargaRows] = await pool.query(
    `SELECT responsable_id, COUNT(*) AS n FROM compras_tarea WHERE responsable_id IN (${ph}) AND estado <> 'HECHA' AND ${sinTareasRetiradas('catalogo_clave')} GROUP BY responsable_id`,
    ids,
  ) as any;
  const cargaPorId = new Map<number, number>((cargaRows as any[]).map(r => [Number(r.responsable_id), Number(r.n)]));
  return candidatos.map(c => ({ ...c, carga: cargaPorId.get(c.id) || 0 }));
}

/** Asigna (manual o por fallback) un encargado de Compras y le siembra las tareas del catálogo. */
export async function asignarEncargado(
  negocioId: number, encargadoId: number, encargadoNombre: string | null, asignadoPorId: number | null,
): Promise<void> {
  const ahora = ahoraChileSQL();
  const [r] = await pool.query(
    `UPDATE compras_asignacion SET asignado_a = ?, asignado_at = ?, asignado_por = ? WHERE negocio_id = ?`,
    [encargadoId, ahora, asignadoPorId, negocioId],
  ) as any;
  if (!r?.affectedRows) throw new Error('No existe apertura de Compras para este negocio.');

  const [rows] = await pool.query(`SELECT licitacion_codigo FROM compras_asignacion WHERE negocio_id = ? LIMIT 1`, [negocioId]) as any;
  const licitacionCodigo = (rows as any[])[0]?.licitacion_codigo || null;

  await crearTareasCatalogoSiCorresponde(negocioId, encargadoId, encargadoNombre);
  const [yaTeniaProductos] = await pool.query(`SELECT 1 FROM compras_producto WHERE negocio_id = ? LIMIT 1`, [negocioId]) as any;
  await poblarProductosCompra(negocioId).catch(e =>
    console.error(`[compras] no se pudieron poblar los productos del negocio ${negocioId}:`, String(e).slice(0, 200)));
  // Primera asignación (los productos recién nacen): lo que el asistente eligió en el Auditor pasa solo a Compras. En segundo plano y sin bloquear.
  if (!(yaTeniaProductos as any[]).length) void import('@/app/lib/compras-del-auditor').then(m => m.traspasarDelAuditorAlGanar(negocioId)).catch(() => {});

  await registrarEvento({
    tipo: 'COMPRAS_ASIGNADO',
    licitacionCodigo, usuarioId: encargadoId, usuarioNombre: encargadoNombre,
    actorId: asignadoPorId, actorNombre: asignadoPorId == null ? 'Sistema (fallback automático)' : null,
    mensaje: `Se te asignó Compras de ${licitacionCodigo}${asignadoPorId == null ? ' (asignación automática por carga)' : ''}.`,
    metadata: { negocio_id: negocioId, automatico: asignadoPorId == null },
  });
}

// OC_CANCELADA (10-nov-2026): el organismo canceló la OC y no quedó otra vigente → «Compras cerradas» (compras-oc-cancelada.ts).
export type CierreLegado = 'ENTREGADA' | 'NO_REALIZADA' | 'PRECOMPRA_SIN_ADJUDICAR' | 'OC_CANCELADA';

/**
 * Marca rápida para el backlog histórico (migration-107, 11-sep-2026): negocios ADJUDICADA que se
 * entregaron o no se concretaron ANTES de que existiera Compras, y que no tiene sentido arrastrar
 * por el flujo completo de Entrega (§16, con verificación/acta/firma) o Fracaso (§14.6, con
 * dictamen del jefe de ventas) — nadie va a reconstruir esos pasos para algo cerrado hace meses.
 * A propósito NO toca `compras_entrega` ni `compras_fracaso`: esta es una marca aparte, para no
 * mezclar "se verificó de verdad" con "se declara cerrado por ser historial viejo".
 */
export async function marcarCierreLegado(
  negocioId: number, estado: CierreLegado, nota: string | null, userId: number, userNombre: string | null, fundamento: string | null = null,
): Promise<void> {
  const ahora = ahoraChileSQL();
  const [r] = await pool.query(
    `UPDATE compras_asignacion
        SET cierre_legado = ?, cierre_legado_nota = ?, cierre_legado_por = ?, cierre_legado_por_nombre = ?, cierre_legado_at = ?
      WHERE negocio_id = ?`,
    [estado, nota || null, userId, userNombre, ahora, negocioId],
  ) as any;
  if (!r?.affectedRows) throw new Error('No existe apertura de Compras para este negocio.');

  const [rows] = await pool.query(`SELECT licitacion_codigo FROM compras_asignacion WHERE negocio_id = ? LIMIT 1`, [negocioId]) as any;
  const licitacionCodigo = (rows as any[])[0]?.licitacion_codigo || null;
  // Cancelada a mano (12-nov-2026): a los de Compras les salta el modal para escribir el motivo.
  // Con motivo escrito al cancelar (23-nov-2026) ya viene fundamentada y no se vuelve a pedir.
  if (estado === 'NO_REALIZADA') { await registrarCancelacionManual(negocioId, fundamento ? { texto: fundamento, usuarioId: userId, usuarioNombre: userNombre } : undefined); publicarCambio('compras'); }

  await registrarEvento({
    tipo: 'COMPRAS_CIERRE_LEGADO',
    licitacionCodigo, actorId: userId, actorNombre: userNombre,
    // QA 24-nov: al cancelar desde la ficha decía «no realizada (backlog histórico)»; ahora dice lo que es: cerrada o cancelada.
    mensaje: `Se ${estado === 'ENTREGADA' ? 'cerró' : 'canceló'} ${licitacionCodigo}${nota ? `: "${nota}"` : ''}.`,
    metadata: { negocio_id: negocioId, estado, nota },
  });
}

/** Deshace la marca de cierre legado (por si se marcó por error). */
export async function quitarCierreLegado(negocioId: number): Promise<void> {
  await pool.query(
    `UPDATE compras_asignacion
        SET cierre_legado = NULL, cierre_legado_nota = NULL, cierre_legado_por = NULL, cierre_legado_por_nombre = NULL, cierre_legado_at = NULL
      WHERE negocio_id = ?`,
    [negocioId],
  );
  // Al deshacer el cierre, el estado vuelve un paso atrás: Pagada o Cerrada → Entregada; Cancelada → En proceso.
  try {
    await pool.query(`UPDATE compras_asignacion SET estado_compra = CASE WHEN estado_compra IN ('PAGADA', 'CERRADA') THEN 'ENTREGADA' ELSE 'EN_PROCESO' END WHERE negocio_id = ? AND estado_compra IN ('PAGADA', 'CERRADA', 'CANCELADA')`, [negocioId]);
  } catch (e: any) { if (e?.code !== 'ER_BAD_FIELD_ERROR') throw e; }
  await quitarCancelacionManual(negocioId);
}


export async function crearTareasCatalogoSiCorresponde(
  negocioId: number, responsableId: number, responsableNombre: string | null,
): Promise<void> {
  const [ya] = await pool.query(`SELECT catalogo_clave FROM compras_tarea WHERE negocio_id = ?`, [negocioId]) as any;
  const yaExistentes = new Set((ya as any[]).map(r => r.catalogo_clave).filter(Boolean));
  if (yaExistentes.size > 0) {
    // No reasignables hoy (§5.1: "hay una sola persona encargada") — solo se completa el
    // responsable de tareas que por algún motivo hubieran quedado sin nadie.
    await pool.query(
      `UPDATE compras_tarea SET responsable_id = ?, responsable_nombre = ? WHERE negocio_id = ? AND responsable_id IS NULL`,
      [responsableId, responsableNombre, negocioId],
    );
    // Backfill: negocios asignados ANTES de que existiera una tarea nueva en el catálogo (ej.
    // "contacto_pagos", §17.3, sumada en migration-96) nunca la sembraron — se completa acá, sin
    // tocar las que ya existen.
    await sembrarTareasFaltantes(negocioId, responsableId, responsableNombre, yaExistentes);
    return;
  }

  const [asigRows] = await pool.query(
    `SELECT DATE_FORMAT(ganado_at, '%Y-%m-%d %H:%i:%s') AS ganado_at, resumen_json
       FROM compras_asignacion WHERE negocio_id = ? LIMIT 1`,
    [negocioId],
  ) as any;
  const asig = (asigRows as any[])[0];
  if (!asig) return;
  let resumen: ResumenEjecutivoCompras | null = null;
  try { resumen = JSON.parse(asig.resumen_json); } catch { /* se sigue sin el resumen: no bloquea */ }

  const [catalogo] = await pool.query(
    `SELECT clave, categoria, titulo, descripcion, plazo_dias, plazo_tipo, orden
       FROM compras_tarea_catalogo WHERE activo = TRUE AND ${sinTareasRetiradas('clave')} ORDER BY orden`,
  ) as any;

  const ganadoAt = parsearFechaPared(asig.ganado_at);
  const ahora = ahoraChileSQL();
  const filas: unknown[][] = [];
  for (const c of catalogo as any[]) {
    // Boleta y contrato solo se crean si el Resumen Ejecutivo los marca como exigidos.
    if (c.clave === 'boleta_fiel_cumplimiento' && resumen && !resumen.requiereBoletaFielCumplimiento) continue;
    if (c.clave === 'firma_contrato' && resumen && !resumen.requiereFirmaContrato) continue;

    const plazoAt = c.plazo_dias == null ? null
      : aTextoFechaPared(c.plazo_tipo === 'CORRIDOS' ? sumarDiasCorridos(ganadoAt, c.plazo_dias) : sumarDiasHabiles(ganadoAt, c.plazo_dias));

    filas.push([negocioId, c.clave, c.categoria, c.titulo, c.descripcion, 'PENDIENTE',
      responsableId, responsableNombre, plazoAt, ahora, 0, null, c.orden]);
  }
  if (filas.length === 0) return;
  const ph = filas.map(() => '(?,?,?,?,?,?,?,?,?,?,?,?,?)').join(',');
  await pool.query(
    `INSERT INTO compras_tarea
       (negocio_id, catalogo_clave, categoria, titulo, descripcion, estado,
        responsable_id, responsable_nombre, plazo_at, creado_at, es_manual, creado_por, orden)
     VALUES ${ph}`,
    filas.flat(),
  );
}

/** Backfill del catálogo: inserta las tareas de `compras_tarea_catalogo` que un negocio YA
 *  asignado todavía no tiene (porque la tarea se agregó al catálogo después). Mismo criterio de
 *  boleta/contrato condicionales que `crearTareasCatalogoSiCorresponde`. */
async function sembrarTareasFaltantes(
  negocioId: number, responsableId: number, responsableNombre: string | null, yaExistentes: Set<string>,
): Promise<void> {
  const [catalogo] = await pool.query(
    `SELECT clave, categoria, titulo, descripcion, plazo_dias, plazo_tipo, orden FROM compras_tarea_catalogo WHERE activo = TRUE AND ${sinTareasRetiradas('clave')} ORDER BY orden`,
  ) as any;
  const faltantes = (catalogo as any[]).filter(c => !yaExistentes.has(c.clave));
  if (faltantes.length === 0) return;

  const [asigRows] = await pool.query(
    `SELECT DATE_FORMAT(ganado_at, '%Y-%m-%d %H:%i:%s') AS ganado_at, resumen_json, cierre_legado FROM compras_asignacion WHERE negocio_id = ? LIMIT 1`,
    [negocioId],
  ) as any;
  const asig = (asigRows as any[])[0];
  if (!asig) return;
  // Negocios cerrados como histórico (ya entregados / no realizados) no reciben tareas nuevas del catálogo.
  if (asig.cierre_legado) return;
  let resumen: ResumenEjecutivoCompras | null = null;
  try { resumen = JSON.parse(asig.resumen_json); } catch { /* sigue sin resumen */ }

  const ganadoAt = parsearFechaPared(asig.ganado_at);
  const ahora = ahoraChileSQL();
  const filas: unknown[][] = [];
  for (const c of faltantes) {
    if (c.clave === 'boleta_fiel_cumplimiento' && resumen && !resumen.requiereBoletaFielCumplimiento) continue;
    if (c.clave === 'firma_contrato' && resumen && !resumen.requiereFirmaContrato) continue;
    const plazoAt = c.plazo_dias == null ? null
      : aTextoFechaPared(c.plazo_tipo === 'CORRIDOS' ? sumarDiasCorridos(ganadoAt, c.plazo_dias) : sumarDiasHabiles(ganadoAt, c.plazo_dias));
    filas.push([negocioId, c.clave, c.categoria, c.titulo, c.descripcion, 'PENDIENTE', responsableId, responsableNombre, plazoAt, ahora, 0, null, c.orden]);
  }
  if (filas.length === 0) return;
  const ph2 = filas.map(() => '(?,?,?,?,?,?,?,?,?,?,?,?,?)').join(',');
  await pool.query(
    `INSERT INTO compras_tarea (negocio_id, catalogo_clave, categoria, titulo, descripcion, estado, responsable_id, responsable_nombre, plazo_at, creado_at, es_manual, creado_por, orden)
     VALUES ${ph2}`,
    filas.flat(),
  );
}

/**
 * Barrido del fallback automático (§3.3): asignaciones sin encargado cuyo plazo de 3h hábiles ya
 * venció. Pensado para un cron frecuente (cada 15-30 min). Nunca lanza por negocio: un fallo en uno
 * no debe frenar el resto del barrido.
 */
export interface ResumenFallbackAsignacion { revisadas: number; asignadas: number }

export async function asignacionAutomaticaFallback(): Promise<ResumenFallbackAsignacion> {
  const resumen: ResumenFallbackAsignacion = { revisadas: 0, asignadas: 0 };
  const ahora = ahoraChileSQL();
  const [rows] = await pool.query(
    `SELECT negocio_id FROM compras_asignacion WHERE asignado_a IS NULL AND vencimiento_asignacion_at <= ?`,
    [ahora],
  ) as any;
  const pendientes = rows as Array<{ negocio_id: number }>;
  resumen.revisadas = pendientes.length;

  for (const p of pendientes) {
    try {
      const candidatos = await candidatosEncargado();
      if (candidatos.length === 0) {
        console.warn(`[compras] fallback: ningún usuario con permiso 'compras' — no se pudo asignar negocio ${p.negocio_id}`);
        continue;
      }
      candidatos.sort((a, b) => a.carga - b.carga);
      const elegido = candidatos[0];
      await asignarEncargado(p.negocio_id, elegido.id, elegido.nombre, null);
      resumen.asignadas++;
    } catch (e) {
      console.error(`[compras] fallback de asignación falló para negocio ${p.negocio_id}:`, String(e).slice(0, 200));
    }
  }
  return resumen;
}

// ── Lectura para pantalla ───────────────────────────────────────────────────────────────────────
/** Orden de compra DEL CLIENTE (§3.6). No es la OC que nosotros le emitimos al proveedor (esa vive
 *  en OBUMA, §11.1): es la que el organismo emite a nuestro favor en Mercado Público. Manda sobre
 *  lo ofertado — "si el monto o alcance adjudicado difiere de lo ofertado, manda siempre la orden
 *  de compra" — por eso se guarda su monto y la marca de que difiere, no solo el número. */
export interface OrdenCompraCliente {
  numero: string | null;
  emitidaAt: string | null;      // fecha de emisión (YYYY-MM-DD)
  aceptadaAt: string | null;     // fecha en que el EM la aceptó en el portal
  monto: number | null;          // total CON IVA — es lo que muestra el portal
  totalNeto: number | null;      // el neto, que es lo comparable contra lo adjudicado
  difiere: boolean;              // el alcance/monto no calza con lo ofertado
  observacion: string | null;
  registradaPorNombre: string | null;
  actualizadaAt: string | null;
  // De dónde salió: 'mp' = la trajo el sistema solo desde Mercado Público · 'manual' = la tipeó
  // alguien · null = todavía no hay OC.
  origen: 'mp' | 'manual' | null;
  codigoMp: string | null;       // código de la orden en MP — la llave contra `ordenes_compra`
  estadoMp: string | null;       // Enviada a proveedor · Aceptada · Cancelada…
  vinculadaAt: string | null;
}

export interface AsignacionCompras {
  negocioId: number; licitacionCodigo: string;
  ganadoAt: string; vencimientoAsignacionAt: string; urgente: boolean;
  /** Cuándo se postuló en Negocios (negocios.postulada_en, migration-76). null = sin registro. */
  postuladaAt: string | null;
  asignadoA: number | null; asignadoNombre: string | null; asignadoAt: string | null; asignadoPor: number | null;
  /** Otros encargados del negocio (migration-142): mismo acceso operativo que el principal. Vacío si la tabla aún no existe. */
  coencargados: Array<{ id: number; nombre: string | null }>;
  resumen: ResumenEjecutivoCompras | null;
  ordenCompra: OrdenCompraCliente;
  cierreLegado: CierreLegado | null; cierreLegadoNota: string | null; cierreLegadoAt: string | null; cierreLegadoPorNombre: string | null;
  /** Estado de la compra (migration-203): Abierta / En proceso / Entregada / Pagada / Cancelada. */
  estadoCompra: EstadoCompra;
  /** Pre-compra (migration-145): abierto en POSIBLE ADJ, sin adjudicación firme. Bloquea OC a proveedores y SKU en Obuma. */
  precompra: boolean;
}

/** Co-encargados del negocio. Si la migration-142 todavía no se aplicó, devuelve [] (todo sigue como antes con un solo encargado). */
export async function listarCoencargados(negocioId: number): Promise<Array<{ id: number; nombre: string | null }>> {
  try {
    const [rows] = await pool.query(
      `SELECT c.usuario_id AS id, u.nombre FROM compras_coencargado c LEFT JOIN usuarios u ON u.id = c.usuario_id WHERE c.negocio_id = ? ORDER BY c.asignado_at, c.usuario_id`, [negocioId]) as any;
    return (rows as any[]).map(r => ({ id: Number(r.id), nombre: r.nombre ?? null }));
  } catch (e: any) {
    if (e?.code === 'ER_NO_SUCH_TABLE') return [];
    throw e;
  }
}

/** Deja exactamente a estos usuarios como co-encargados del negocio (el principal no cuenta) y avisa a los que entran. */
export async function fijarCoencargados(negocioId: number, usuarioIds: number[], actorId: number | null): Promise<void> {
  const [[neg]] = await pool.query(`SELECT licitacion_codigo, asignado_a FROM compras_asignacion WHERE negocio_id = ? LIMIT 1`, [negocioId]) as any;
  if (!neg) throw new Error('No existe apertura de Compras para este negocio.');
  const ids = [...new Set(usuarioIds.map(Number).filter(n => Number.isFinite(n) && n > 0 && n !== Number(neg.asignado_a)))];
  const previos = new Set((await listarCoencargados(negocioId)).map(c => c.id));
  const ahora = ahoraChileSQL();
  if (ids.length) {
    const [us] = await pool.query(`SELECT id, nombre FROM usuarios WHERE id IN (?) AND activo = TRUE AND rol <> 'externo'`, [ids]) as any;
    const validos = new Map((us as any[]).map(u => [Number(u.id), u.nombre as string | null]));
    if (validos.size !== ids.length) throw new Error('Alguno de los usuarios elegidos no existe, está inactivo o es externo (un cliente no puede ser encargado).');
    await pool.query(`DELETE FROM compras_coencargado WHERE negocio_id = ? AND usuario_id NOT IN (?)`, [negocioId, ids]);
    for (const id of ids.filter(i => !previos.has(i))) {
      await pool.query(`INSERT INTO compras_coencargado (negocio_id, usuario_id, asignado_por, asignado_at) VALUES (?, ?, ?, ?)`, [negocioId, id, actorId, ahora]);
      await registrarEvento({
        tipo: 'COMPRAS_ASIGNADO', licitacionCodigo: neg.licitacion_codigo, usuarioId: id, usuarioNombre: validos.get(id) ?? null,
        actorId, actorNombre: null, mensaje: `Se te sumó como encargado de Compras de ${neg.licitacion_codigo}.`,
        metadata: { negocio_id: negocioId, coencargado: true },
      });
    }
  } else {
    await pool.query(`DELETE FROM compras_coencargado WHERE negocio_id = ?`, [negocioId]);
  }
}

export async function obtenerAsignacion(negocioId: number): Promise<AsignacionCompras | null> {
  // Las tres lecturas van en paralelo: corre en cada GET de Compras y en serie sumaba tres viajes a la base (22-oct-2026).
  const [[rows], coencargados, precompra] = await Promise.all([pool.query(
    `SELECT ca.negocio_id, ca.licitacion_codigo, ca.urgente, ca.asignado_a, ca.asignado_por, ca.resumen_json,
            ca.cierre_legado, ca.cierre_legado_nota, ca.cierre_legado_por_nombre, ca.estado_compra,
            DATE_FORMAT(ca.cierre_legado_at, '%Y-%m-%d %H:%i:%s') AS cierre_legado_at,
            DATE_FORMAT(ca.ganado_at, '%Y-%m-%d %H:%i:%s') AS ganado_at,
            DATE_FORMAT(ca.vencimiento_asignacion_at, '%Y-%m-%d %H:%i:%s') AS vencimiento_asignacion_at,
            DATE_FORMAT(ca.asignado_at, '%Y-%m-%d %H:%i:%s') AS asignado_at,
            ca.oc_numero, ca.oc_monto, ca.oc_difiere, ca.oc_observacion, ca.oc_registrada_por_nombre,
            ca.oc_origen, ca.oc_codigo_mp, ca.oc_estado_mp, ca.oc_total_neto,
            DATE_FORMAT(ca.oc_vinculada_at, '%Y-%m-%d %H:%i:%s') AS oc_vinculada_at,
            DATE_FORMAT(ca.oc_emitida_at, '%Y-%m-%d') AS oc_emitida_at,
            DATE_FORMAT(ca.oc_aceptada_at, '%Y-%m-%d') AS oc_aceptada_at,
            DATE_FORMAT(ca.oc_actualizada_at, '%Y-%m-%d %H:%i:%s') AS oc_actualizada_at,
            u.nombre AS asignado_nombre,
            (SELECT DATE_FORMAT(n.postulada_en, '%Y-%m-%d %H:%i:%s') FROM negocios n WHERE n.id = ca.negocio_id) AS postulada_en
       FROM compras_asignacion ca LEFT JOIN usuarios u ON u.id = ca.asignado_a
      WHERE ca.negocio_id = ? LIMIT 1`,
    [negocioId],
  ) as any, listarCoencargados(negocioId), esPrecompra(negocioId)]);
  const r = (rows as any[])[0];
  if (!r) return null;
  let resumen: ResumenEjecutivoCompras | null = null;
  try { resumen = JSON.parse(r.resumen_json); } catch { /* se muestra sin resumen antes que romper */ }
  // El resumen es una foto guardada al ganar: el costeo se sigue editando después (negocio 1382,
  // 11-nov-2026: foto con $36,6M y costeo vigente de $19,9M). Monto costeado y margen salen SIEMPRE
  // del costeo vigente; el resto de la foto no se toca.
  if (resumen) {
    try {
      const [[c]] = await pool.query(
        `SELECT version, archivo_nombre, total_costo_neto, total_precio_neto
           FROM checklist_comercial_costeo WHERE negocio_id = ? AND vigente = 1 LIMIT 1`,
        [negocioId],
      ) as any;
      // Un costeo vigente en $0 (editor abierto y nunca llenado) no es un costo: daba «$0 neto» y
      // margen 100 % (4152-22-LE26, 13-nov-2026). En ese caso manda la compra aprobada, más abajo.
      if (c && Number(c.total_costo_neto) > 0) {
        const costo = c.total_costo_neto != null ? Number(c.total_costo_neto) : null;
        resumen.costeo = {
          totalCostoNeto: costo,
          totalPrecioNeto: c.total_precio_neto != null ? Number(c.total_precio_neto) : null,
          archivoNombre: c.archivo_nombre, version: c.version,
        };
        resumen.existeCosteo = true;
        resumen.montoCosteado = costo;
        resumen.costeoGanado = undefined;
        // Solo las líneas que ganamos: el total del costeo suma también las que se llevó otro proveedor.
        if (costo != null && costo > 0) {
          const g = await costeoGanadoDelNegocio(negocioId, costo);
          if (g?.parcial) {
            resumen.costeoGanado = { ganadas: g.ganadas, postuladas: g.postuladas, perdidas: g.perdidas, costoPostulado: costo, filasSinLinea: g.filasSinLinea };
            resumen.montoCosteado = g.costo;
          }
        }
        const costoMostrado = resumen.montoCosteado;
        const m = calcularMargenPrevisto(resumen.montoNuestro, costoMostrado, resumen.costeo?.totalPrecioNeto ?? null, !!resumen.costeoGanado);
        resumen.margenPrevisto = m.margen;
        resumen.margenSobreCosteo = m.sobreCosteo;
      }
    } catch (e) {
      console.error('[compras] costeo vigente no legible (asignación):', String(e).slice(0, 150));
    }
    // Sin costeo con monto: el costo previsto es el de la compra aprobada por el jefe de ventas.
    if (!(resumen.montoCosteado && resumen.montoCosteado > 0)) {
      try {
        const [[a]] = await pool.query(
          `SELECT detalle_json FROM compras_aprobacion WHERE negocio_id = ? AND tipo = 'COMPRA' AND estado = 'APROBADA' LIMIT 1`,
          [negocioId],
        ) as any;
        const costo = a ? Number(JSON.parse(a.detalle_json || '{}').costoTotal) : NaN;
        if (costo > 0) {
          resumen.existeCosteo = true;
          resumen.montoCosteado = costo;
          resumen.costoDesdeCompraAprobada = true;
          resumen.margenPrevisto = (resumen.montoNuestro && resumen.montoNuestro > 0)
            ? Math.round(((resumen.montoNuestro - costo) / resumen.montoNuestro) * 1000) / 10
            : null;
        } else if (resumen.montoCosteado === 0) {
          resumen.existeCosteo = false; resumen.montoCosteado = null; resumen.margenPrevisto = null;
        }
      } catch (e) {
        console.error('[compras] compra aprobada no legible (asignación):', String(e).slice(0, 150));
      }
    }
  }
  return {
    precompra,
    negocioId: r.negocio_id, licitacionCodigo: r.licitacion_codigo,
    ganadoAt: r.ganado_at, vencimientoAsignacionAt: r.vencimiento_asignacion_at, urgente: !!r.urgente,
    postuladaAt: r.postulada_en ?? null,
    asignadoA: r.asignado_a, asignadoNombre: r.asignado_nombre, asignadoAt: r.asignado_at, asignadoPor: r.asignado_por,
    coencargados,
    resumen,
    cierreLegado: (r.cierre_legado as CierreLegado | null) ?? null,
    cierreLegadoNota: r.cierre_legado_nota ?? null,
    cierreLegadoAt: r.cierre_legado_at ?? null,
    cierreLegadoPorNombre: r.cierre_legado_por_nombre ?? null,
    estadoCompra: estadoCompraEfectivo(r.cierre_legado, r.estado_compra),
    ordenCompra: {
      numero: r.oc_numero ?? null,
      emitidaAt: r.oc_emitida_at ?? null,
      aceptadaAt: r.oc_aceptada_at ?? null,
      monto: r.oc_monto == null ? null : Number(r.oc_monto),
      totalNeto: r.oc_total_neto == null ? null : Number(r.oc_total_neto),
      difiere: !!r.oc_difiere,
      observacion: r.oc_observacion ?? null,
      registradaPorNombre: r.oc_registrada_por_nombre ?? null,
      actualizadaAt: r.oc_actualizada_at ?? null,
      origen: (r.oc_origen as 'mp' | 'manual' | null) ?? null,
      codigoMp: r.oc_codigo_mp ?? null,
      estadoMp: r.oc_estado_mp ?? null,
      vinculadaAt: r.oc_vinculada_at ?? null,
    },
  };
}

export interface ComprasFila {
  negocioId: number; licitacionCodigo: string; licitacionNombre: string | null; licitacionOrganismo: string | null;
  licitacionRegion: string | null;
  /** Empresa que postuló (negocios.empresa_id): para ver en la lista si es de Inversiones Claro o de Comercial MP sin abrir la licitación. */
  empresaId: number | null; empresaNombre: string | null;
  urgente: boolean; asignadoA: number | null; asignadoNombre: string | null; asignadoAt: string | null;
  vencimientoAsignacionAt: string; ganadoAt: string; montoNuestro: number | null;
  tareasTotal: number; tareasHechas: number; tareasVencidas: number;
  // Fecha de la OC del cliente (§3.6) — ancla de la vista mensual (spec pedía el reloj de entrega,
  // pero ese depende del Auditor Técnico y no todos los negocios cargados pasaron por ahí). Es
  // `oc_aceptada_at` (o `oc_emitida_at` si aún no la aceptan) — la fecha que trae Mercado Público
  // en la OC misma, NO `oc_vinculada_at` (cuándo la enganchó NUESTRO sync): esa segunda depende de
  // cuándo corrió el cron o una prueba manual, así que dos negocios que llegaron a Compras en
  // momentos distintos podían mostrar el mismo día del mes solo porque el sync los tocó juntos.
  ocFecha: string | null;
  // Marca rápida de backlog histórico (migration-107) — ver marcarCierreLegado(). null = negocio
  // activo normal.
  cierreLegado: CierreLegado | null;
  estadoCompra: EstadoCompra;
  /** Facturas de venta al cliente ya cargadas (compras_factura_venta): sirve para marcar la fila «con factura». */
  facturasVenta: number;
  // Pre-compra (migration-145): abierto en POSIBLE ADJ, sin adjudicación firme.
  precompra: boolean;
  // Solo pre-compras: fecha ESTIMADA de adjudicación que informa Mercado Público (ficha). null si no la trae.
  adjudicacionEstimadaAt: string | null;
  // Las bases exigen boleta/garantía de fiel cumplimiento (dato del Resumen Ejecutivo al abrir el negocio).
  fielCumplimiento: boolean;
  // Por qué `urgente` es true (Cadena de Urgencia, §3.7/§15.2): el plazo de entrega OFERTADO es
  // menor a 3 días — no es una cuenta regresiva de cuánto falta desde hoy, es que el compromiso
  // mismo era muy corto. Se manda para poder explicarlo en pantalla (spec pedía el botón
  // "Urgentes" pero nunca decía por qué algo calificaba).
  plazoEntregaDias: number | null;
  // Quien preparó/postuló la licitación EN NEGOCIOS (negocios.asignado_a) — pedido explícito del
  // usuario, 15-sep-2026: en el calendario de Compras quiere ver también a ese "asistente", no solo
  // al encargado de Compras que la ejecuta después de ganada (que puede ser otra persona).
  postuladoPorNombre: string | null;
  // Cuándo se postuló (negocios.postulada_en). null = sin registro.
  postuladaAt: string | null;
  // Días para aceptar la OC según ESTAS bases (§5.2) — parseado del texto libre del resumen
  // ejecutivo (`resumen.plazoAceptacionOC`, ej. "2 días — según las bases..."). null si el informe
  // nunca lo identificó; la carta Gantt usa entonces el tope legal (5 días corridos) como estimado.
  plazoAceptacionOCDias: number | null;
  // Desde cuándo corre el plazo de entrega según las bases (texto del resumen). La carta Gantt lo
  // usa para saber si el plazo parte en la adjudicación; si no, parte al aceptarse la OC.
  hitoInicioPlazo: string | null;
  // Hitos de la carta Gantt (pantalla /compras, vista Gantt) — una tarea por fila, con las mismas
  // fechas que espera GanttComprasCard (app/negocios/[id]/GanttComprasCard.tsx) para poder abrir
  // ESE mismo Gantt de tareas ya existente (creadoAt→cerradoAt/plazoAt) en el panel de detalle, en
  // vez de construir una segunda versión más pobre.
  tareasGantt: Array<{
    id: number; titulo: string; categoria: string; estado: EstadoTarea; responsableNombre: string | null;
    plazoAt: string | null; creadoAt: string; cerradoAt: string | null; vencida: boolean;
    fase: FaseTarea | null; planInicioAt: string | null; planFinAt: string | null;
  }>;
  // Hitos del Gantt calculados en el servidor (compras-plan.ts): adjudicación, OC, inicio del plazo
  // según las bases y entrega.
  hitosGantt: HitosGantt | null;
}

/** Listado transversal (pantalla /compras): una fila por negocio con asignación y avance de tareas. */
export async function listarAsignacionesCompras(): Promise<ComprasFila[]> {
  const ahora = ahoraChileSQL();
  // Lo que no depende de la consulta principal sale a la par; las tareas, apenas se tienen los ids (antes 5 viajes en serie, 22-oct-2026).
  const precompraP = pool.query(`SELECT negocio_id FROM compras_asignacion WHERE precompra = 1`).then(([r]) => r as any[]);
  precompraP.catch(() => {});   // se relanza en su await; esto solo evita que quede suelto si la principal falla antes
  const [rows] = await pool.query(
    `SELECT ca.negocio_id, ca.licitacion_codigo, ca.urgente, ca.asignado_a, ca.resumen_json, ca.cierre_legado, ca.estado_compra,
            DATE_FORMAT(ca.ganado_at, '%Y-%m-%d %H:%i:%s') AS ganado_at,
            DATE_FORMAT(ca.vencimiento_asignacion_at, '%Y-%m-%d %H:%i:%s') AS vencimiento_asignacion_at,
            DATE_FORMAT(ca.asignado_at, '%Y-%m-%d %H:%i:%s') AS asignado_at,
            DATE_FORMAT(COALESCE(ca.oc_aceptada_at, ca.oc_emitida_at), '%Y-%m-%d') AS oc_fecha,
            DATE_FORMAT(ca.oc_emitida_at, '%Y-%m-%d') AS oc_emitida_at,
            DATE_FORMAT(ca.oc_aceptada_at, '%Y-%m-%d') AS oc_aceptada_at,
            n.licitacion_nombre, COALESCE(NULLIF(n.licitacion_organismo, ''), lc.organismo,
              (SELECT o.comprador_organismo FROM ordenes_compra o WHERE o.licitacion_codigo = n.licitacion_codigo AND o.comprador_organismo <> '' LIMIT 1)) AS licitacion_organismo,
            COALESCE(NULLIF(n.licitacion_region, ''), lc.region) AS licitacion_region, u.nombre AS asignado_nombre,
            up.nombre AS postulado_por_nombre, DATE_FORMAT(n.postulada_en, '%Y-%m-%d %H:%i:%s') AS postulada_en, n.empresa_id AS empresa_id, em.razon_social AS empresa_nombre,
            (SELECT COUNT(*) FROM compras_tarea t WHERE t.negocio_id = ca.negocio_id AND ${sinTareasRetiradas('t.catalogo_clave')}) AS tareas_total,
            (SELECT COUNT(*) FROM compras_factura_venta fv WHERE fv.negocio_id = ca.negocio_id) AS facturas_venta,
            (SELECT COUNT(*) FROM compras_tarea t WHERE t.negocio_id = ca.negocio_id AND t.estado = 'HECHA' AND ${sinTareasRetiradas('t.catalogo_clave')}) AS tareas_hechas,
            (SELECT COUNT(*) FROM compras_tarea t WHERE t.negocio_id = ca.negocio_id AND t.estado <> 'HECHA' AND t.plazo_at IS NOT NULL AND t.plazo_at < ? AND ${sinTareasRetiradas('t.catalogo_clave')}) AS tareas_vencidas
       FROM compras_asignacion ca
       JOIN negocios n ON n.id = ca.negocio_id
       LEFT JOIN licitaciones_cache lc ON lc.codigo = n.licitacion_codigo
       LEFT JOIN usuarios u ON u.id = ca.asignado_a
       LEFT JOIN usuarios up ON up.id = n.asignado_a
       LEFT JOIN empresas em ON em.id = n.empresa_id
      ORDER BY ca.urgente DESC, ca.ganado_at DESC`,
    [ahora],
  ) as any;
  const negocioIds = (rows as any[]).map(r => r.negocio_id);
  const phIds = negocioIds.map(() => '?').join(',');
  const tareasP = negocioIds.length > 0 ? (
    pool.query(
      `SELECT t.id, t.negocio_id, t.categoria, t.titulo, t.estado, t.responsable_nombre,
              DATE_FORMAT(t.plazo_at, '%Y-%m-%d %H:%i:%s') AS plazo_at,
              DATE_FORMAT(t.creado_at, '%Y-%m-%d %H:%i:%s') AS creado_at,
              DATE_FORMAT(t.cerrado_at, '%Y-%m-%d %H:%i:%s') AS cerrado_at,
              c.fase, c.ancla, c.desfase_horas, c.duracion_horas
         FROM compras_tarea t
         LEFT JOIN compras_tarea_catalogo c ON c.clave = t.catalogo_clave
        WHERE t.negocio_id IN (${phIds}) AND ${sinTareasRetiradas('t.catalogo_clave')} ORDER BY t.orden, t.id`,
      negocioIds,
    ) as any
  ) : null;
  tareasP?.catch(() => {});   // ídem: se relanza en su await
  // Aparte del SELECT principal para tolerar que la migration-145 aún no esté aplicada.
  const precompraPorNegocio = new Set<number>();
  const adjEstimadaPorCodigo = new Map<string, string>();
  try {
    const pc = await precompraP;
    for (const x of pc as any[]) precompraPorNegocio.add(Number(x.negocio_id));
    if (precompraPorNegocio.size > 0) {
      const cods = (rows as any[]).filter(r => precompraPorNegocio.has(Number(r.negocio_id))).map(r => r.licitacion_codigo);
      const [ac] = await pool.query(
        `SELECT licitacion_codigo, DATE_FORMAT(fecha_estimada_adjudicacion, '%Y-%m-%d %H:%i:%s') AS f FROM adjudicacion_cache WHERE licitacion_codigo IN (?)`, [cods]) as any;
      for (const x of ac as any[]) if (x.f) adjEstimadaPorCodigo.set(x.licitacion_codigo, x.f);
    }
  } catch (e: any) {
    if (e?.code !== 'ER_BAD_FIELD_ERROR') throw e;
  }
  // Tareas de TODOS los negocios en una sola consulta (carta Gantt, §pantalla /compras) — evitar
  // el N+1 de pedirlas una por una como hace el detalle de cada negocio (listarTareas).
  const tareasPorNegocio = new Map<number, ComprasFila['tareasGantt']>();
  const hitosPorNegocio = new Map<number, HitosGantt>();
  if (tareasP) {
    const [tRows] = await tareasP;
    for (const r of rows as any[]) {
      hitosPorNegocio.set(r.negocio_id, calcularHitosGantt(entradaAnclasDeFila(r)));
    }

    for (const t of tRows as any[]) {
      const arr = tareasPorNegocio.get(t.negocio_id) || [];
      const plan = planDeTarea(
        { fase: t.fase ?? null, ancla: t.ancla ?? null, desfaseHoras: t.desfase_horas ?? null, duracionHoras: t.duracion_horas ?? null },
        t.plazo_at, hitosPorNegocio.get(t.negocio_id) ?? null);
      arr.push({
        id: t.id, titulo: t.titulo, categoria: t.categoria, estado: t.estado, responsableNombre: t.responsable_nombre,
        plazoAt: plan.plazoAt, creadoAt: t.creado_at, cerradoAt: t.cerrado_at,
        fase: plan.fase, planInicioAt: plan.planInicioAt, planFinAt: plan.planFinAt,
        vencida: t.estado !== 'HECHA' && !!plan.plazoAt && plan.plazoAt < ahora,
      });
      tareasPorNegocio.set(t.negocio_id, arr);
    }
  }
  return (rows as any[]).map(r => {
    let montoNuestro: number | null = null;
    let plazoEntregaDias: number | null = null;
    let plazoAceptacionOCDias: number | null = null;
    let hitoInicioPlazo: string | null = null;
    let fielCumplimiento = false;
    try {
      const resumen = JSON.parse(r.resumen_json);
      fielCumplimiento = !!resumen?.requiereBoletaFielCumplimiento;
      montoNuestro = resumen?.montoNuestro ?? null;
      plazoEntregaDias = resumen?.plazoEntregaDias ?? null;
      plazoAceptacionOCDias = parsearDiasDeTexto(resumen?.plazoAceptacionOC ?? null);
      hitoInicioPlazo = resumen?.hitoInicioPlazo ?? null;
    } catch { /* fila sin resumen legible */ }
    return {
      negocioId: r.negocio_id, licitacionCodigo: r.licitacion_codigo,
      licitacionNombre: r.licitacion_nombre, licitacionOrganismo: r.licitacion_organismo,
      licitacionRegion: r.licitacion_region ?? null,
      empresaId: r.empresa_id != null ? Number(r.empresa_id) : null, empresaNombre: r.empresa_nombre ?? null,
      urgente: !!r.urgente, asignadoA: r.asignado_a, asignadoNombre: r.asignado_nombre, asignadoAt: r.asignado_at,
      // En pre-compra la fecha que ordena y ubica la fila es la adjudicación ESTIMADA de Mercado Público (aún no se ganó nada).
      vencimientoAsignacionAt: r.vencimiento_asignacion_at,
      ganadoAt: (precompraPorNegocio.has(Number(r.negocio_id)) && adjEstimadaPorCodigo.get(r.licitacion_codigo)) || r.ganado_at, montoNuestro,
      tareasTotal: Number(r.tareas_total), tareasHechas: Number(r.tareas_hechas), tareasVencidas: Number(r.tareas_vencidas),
      ocFecha: r.oc_fecha,
      facturasVenta: Number(r.facturas_venta) || 0,
      cierreLegado: (r.cierre_legado as CierreLegado | null) ?? null,
      estadoCompra: estadoCompraEfectivo(r.cierre_legado, r.estado_compra),
      precompra: precompraPorNegocio.has(Number(r.negocio_id)),
      adjudicacionEstimadaAt: precompraPorNegocio.has(Number(r.negocio_id)) ? (adjEstimadaPorCodigo.get(r.licitacion_codigo) ?? null) : null,
      plazoEntregaDias,
      fielCumplimiento,
      postuladoPorNombre: r.postulado_por_nombre ?? null,
      postuladaAt: r.postulada_en ?? null,
      plazoAceptacionOCDias,
      hitoInicioPlazo,
      tareasGantt: tareasPorNegocio.get(r.negocio_id) || [],
      hitosGantt: hitosPorNegocio.get(r.negocio_id) ?? null,
    };
  });
}

// ── Tareas (§5) ─────────────────────────────────────────────────────────────────────────────────
export type EstadoTarea = 'PENDIENTE' | 'EN_CURSO' | 'HECHA';

/** Un campo del formulario de registro de una tarea. Vive en `compras_tarea_catalogo.campos_json`,
 *  no en el código (§1.3.5: los catálogos son configuración editable, no listas cerradas): agregar
 *  una pregunta al cuestionario del vendedor es un UPDATE, no un deploy. */
export interface CampoRegistroTarea {
  clave: string;
  etiqueta: string;
  tipo: 'texto' | 'parrafo' | 'si_no';
  placeholder?: string;
}

export interface TareaCompras {
  id: number; catalogoClave: string | null; categoria: string; titulo: string; descripcion: string | null;
  estado: EstadoTarea; responsableId: number | null; responsableNombre: string | null;
  plazoAt: string | null; creadoAt: string; primerContactoAt: string | null;
  cerradoAt: string | null; cerradoPorNombre: string | null; notaCierre: string | null;
  esManual: boolean; vencida: boolean;
  // Gantt por fases (migration-143): fase de la tarea y su tramo planificado, calculado desde el
  // hito del que cuelga (compras-plan.ts). null = sin fase (tarea manual) o el hito aún no existe.
  fase: FaseTarea | null; planInicioAt: string | null; planFinAt: string | null;
  // Qué se hizo en la tarea (§5.3/§5.4): las preguntas vienen del catálogo, las respuestas quedan
  // en la instancia. `hallazgo` = se ejecutó, pero lo que se encontró NO es lo esperado.
  campos: CampoRegistroTarea[];
  registro: Record<string, string> | null;
  registroAt: string | null;
  hallazgo: boolean;
}

/** Los campos declarados por el catálogo, tolerando basura: una tarea con el JSON mal escrito se
 *  muestra sin formulario antes que romper la pantalla entera de Compras. */
export function parsearCamposCatalogo(json: string | null): CampoRegistroTarea[] {
  if (!json) return [];
  try {
    const d = JSON.parse(json);
    const campos = Array.isArray(d) ? d : d?.campos;
    if (!Array.isArray(campos)) return [];
    return campos
      .filter((c: any) => c && typeof c.clave === 'string' && typeof c.etiqueta === 'string')
      .map((c: any) => ({
        clave: c.clave,
        etiqueta: c.etiqueta,
        tipo: c.tipo === 'parrafo' || c.tipo === 'si_no' ? c.tipo : 'texto',
        placeholder: typeof c.placeholder === 'string' ? c.placeholder : undefined,
      }));
  } catch { return []; }
}

/** Datos de la asignación que alimentan los hitos del Gantt (una fila de `compras_asignacion`). */
const SQL_ANCLAS = `DATE_FORMAT(ca.ganado_at, '%Y-%m-%d %H:%i:%s') AS ganado_at, ca.resumen_json,
            DATE_FORMAT(ca.oc_emitida_at, '%Y-%m-%d') AS oc_emitida_at,
            DATE_FORMAT(ca.oc_aceptada_at, '%Y-%m-%d') AS oc_aceptada_at`;

export function construirEntradaAnclas(
  d: { ganadoAt: string; ocEmitidaAt: string | null; ocAceptadaAt: string | null }, resumen: any,
): EntradaAnclas {
  // "1 día corrido", "2 días hábiles": las bases dicen si el plazo cuenta días hábiles o corridos.
  const entrega = interpretarPlazoOfertado(resumen?.plazoEntregaOfertado);
  const aceptacion = interpretarPlazoOfertado(resumen?.plazoAceptacionOC);
  return {
    ganadoAt: d.ganadoAt, ocEmitidaAt: d.ocEmitidaAt ?? null, ocAceptadaAt: d.ocAceptadaAt ?? null,
    hitoInicioPlazo: resumen?.hitoInicioPlazo ?? null,
    plazoEntregaDias: entrega?.dias ?? resumen?.plazoEntregaDias ?? null,
    plazoEntregaTipo: entrega?.tipo ?? 'CORRIDOS',
    plazoAceptacionOCDias: parsearDiasDeTexto(resumen?.plazoAceptacionOC ?? null),
    plazoAceptacionTipo: aceptacion?.tipo ?? 'CORRIDOS',
  };
}

function entradaAnclasDeFila(r: any): EntradaAnclas {
  let resumen: any = null;
  try { resumen = JSON.parse(r.resumen_json); } catch { /* sin resumen legible: los hitos quedan sin dato */ }
  return construirEntradaAnclas({ ganadoAt: r.ganado_at, ocEmitidaAt: r.oc_emitida_at, ocAceptadaAt: r.oc_aceptada_at }, resumen);
}

/** Hitos del Gantt de un negocio (adjudicación, OC, inicio del plazo, entrega). null si no está asignado. */
export async function obtenerHitosGantt(negocioId: number): Promise<HitosGantt | null> {
  const [rows] = await pool.query(
    `SELECT ${SQL_ANCLAS}
       FROM compras_asignacion ca
      WHERE ca.negocio_id = ? LIMIT 1`,
    [negocioId],
  ) as any;
  const r = (rows as any[])[0];
  return r ? calcularHitosGantt(entradaAnclasDeFila(r)) : null;
}

/** Fase, tramo planificado y plazo efectivo de una tarea. Con ancla distinta de la adjudicación el
 *  plazo sale del plan (no existe antes de que el hito exista, así que tampoco puede estar vencida). */
function planDeTarea(
  cfg: { fase: FaseTarea | null; ancla: AnclaTarea | null; desfaseHoras: number | null; duracionHoras: number | null },
  plazoAt: string | null, h: HitosGantt | null,
): { fase: FaseTarea | null; planInicioAt: string | null; planFinAt: string | null; plazoAt: string | null } {
  if (!cfg.ancla || !h) return { fase: cfg.fase, planInicioAt: null, planFinAt: null, plazoAt };
  const p = planificarTarea({ ancla: cfg.ancla, desfaseHoras: cfg.desfaseHoras, duracionHoras: cfg.duracionHoras, plazoAt }, h);
  return { fase: cfg.fase, planInicioAt: p.inicio, planFinAt: p.fin, plazoAt: cfg.ancla === 'ADJUDICACION' ? plazoAt : p.fin };
}

export async function listarTareas(negocioId: number): Promise<TareaCompras[]> {
  const ahora = ahoraChileSQL();
  const hitos = await obtenerHitosGantt(negocioId);
  const [rows] = await pool.query(
    `SELECT t.id, t.catalogo_clave, t.categoria, t.titulo, t.descripcion, t.estado,
            t.responsable_id, t.responsable_nombre,
            DATE_FORMAT(t.plazo_at, '%Y-%m-%d %H:%i:%s') AS plazo_at,
            DATE_FORMAT(t.creado_at, '%Y-%m-%d %H:%i:%s') AS creado_at,
            DATE_FORMAT(t.primer_contacto_at, '%Y-%m-%d %H:%i:%s') AS primer_contacto_at,
            DATE_FORMAT(t.cerrado_at, '%Y-%m-%d %H:%i:%s') AS cerrado_at,
            DATE_FORMAT(t.registro_at, '%Y-%m-%d %H:%i:%s') AS registro_at,
            t.cerrado_por_nombre, t.nota_cierre, t.es_manual, t.registro_json, t.hallazgo,
            c.campos_json, c.fase, c.ancla, c.desfase_horas, c.duracion_horas
       FROM compras_tarea t
       LEFT JOIN compras_tarea_catalogo c ON c.clave = t.catalogo_clave
      WHERE t.negocio_id = ? AND ${sinTareasRetiradas('t.catalogo_clave')} ORDER BY t.orden, t.id`,
    [negocioId],
  ) as any;
  return (rows as any[]).map(r => {
    const plan = planDeTarea(
      { fase: r.fase ?? null, ancla: r.ancla ?? null, desfaseHoras: r.desfase_horas ?? null, duracionHoras: r.duracion_horas ?? null },
      r.plazo_at, hitos);
    return {
      id: r.id, catalogoClave: r.catalogo_clave, categoria: r.categoria, titulo: r.titulo, descripcion: r.descripcion,
      estado: r.estado, responsableId: r.responsable_id, responsableNombre: r.responsable_nombre,
      plazoAt: plan.plazoAt, creadoAt: r.creado_at, primerContactoAt: r.primer_contacto_at,
      cerradoAt: r.cerrado_at, cerradoPorNombre: r.cerrado_por_nombre, notaCierre: r.nota_cierre,
      esManual: !!r.es_manual,
      fase: plan.fase, planInicioAt: plan.planInicioAt, planFinAt: plan.planFinAt,
      vencida: r.estado !== 'HECHA' && !!plan.plazoAt && plan.plazoAt < ahora,
      campos: parsearCamposCatalogo(r.campos_json ?? null),
      registro: (() => { try { return r.registro_json ? JSON.parse(r.registro_json) : null; } catch { return null; } })(),
      registroAt: r.registro_at ?? null,
      hallazgo: !!r.hallazgo,
    };
  });
}

/** Tarea manual (§5.1: "se crean tareas propias de cada proyecto fuera del catálogo"). */
export async function crearTareaManual(negocioId: number, p: {
  titulo: string; descripcion: string | null; responsableId: number | null; responsableNombre: string | null; creadoPor: number | null;
}): Promise<number> {
  const ahora = ahoraChileSQL();
  const [maxRow] = await pool.query(`SELECT COALESCE(MAX(orden), 0) AS m FROM compras_tarea WHERE negocio_id = ?`, [negocioId]) as any;
  const orden = (Number((maxRow as any[])[0]?.m) || 0) + 1;
  const [r] = await pool.query(
    `INSERT INTO compras_tarea
       (negocio_id, catalogo_clave, categoria, titulo, descripcion, estado, responsable_id, responsable_nombre, creado_at, es_manual, creado_por, orden)
     VALUES (?, NULL, 'MANUAL', ?, ?, 'PENDIENTE', ?, ?, ?, 1, ?, ?)`,
    [negocioId, p.titulo, p.descripcion, p.responsableId, p.responsableNombre, ahora, p.creadoPor, orden],
  ) as any;
  return (r as any).insertId;
}

// Sin estado "incumplida" (§5.1): solo PENDIENTE → EN_CURSO → HECHA. Volver a PENDIENTE/EN_CURSO
// limpia los datos de cierre en vez de dejarlos colgando de un estado que ya no aplica.
export async function cambiarEstadoTarea(
  tareaId: number, estado: EstadoTarea, p: { actorId: number | null; actorNombre: string | null; notaCierre?: string | null },
): Promise<void> {
  const ahora = ahoraChileSQL();
  const sets: string[] = ['estado = ?'];
  const params: unknown[] = [estado];
  if (estado === 'EN_CURSO') { sets.push('primer_contacto_at = COALESCE(primer_contacto_at, ?)'); params.push(ahora); }
  if (estado === 'HECHA') {
    sets.push('cerrado_at = ?', 'cerrado_por = ?', 'cerrado_por_nombre = ?', 'nota_cierre = ?');
    params.push(ahora, p.actorId, p.actorNombre, p.notaCierre ?? null);
  } else {
    sets.push('cerrado_at = NULL', 'cerrado_por = NULL', 'cerrado_por_nombre = NULL');
  }
  params.push(tareaId);
  await pool.query(`UPDATE compras_tarea SET ${sets.join(', ')} WHERE id = ?`, params);
}

// ── Registro de ejecución de la tarea (§5.3/§5.4) ───────────────────────────────────────────────

/**
 * Guarda QUÉ SE HIZO en una tarea: las respuestas al formulario que declara su catálogo, más la
 * marca de hallazgo. Es lo que la spec pide para las dos tareas obligatorias — el contacto inicial
 * "queda registrado en el sistema" (§5.3) y la validación de la cotización tiene salida explícita:
 * "cotización validada, o hallazgo levantado" (§5.4).
 *
 * Solo se guardan las claves que el catálogo declara: un cliente que mande campos de más no puede
 * inflar la fila con datos que nadie va a saber leer después.
 *
 * NO cambia el estado de la tarea — se puede ir anotando mientras está EN_CURSO y cerrarla aparte
 * (§5.1: el cierre sin ejecución no está permitido, pero anotar sin cerrar sí).
 */
export async function guardarRegistroTarea(
  tareaId: number,
  p: { registro: Record<string, unknown>; hallazgo: boolean },
  actor?: { id: number; nombre: string | null },
): Promise<void> {
  const [rows] = await pool.query(
    `SELECT t.registro_json, t.hallazgo, t.negocio_id, t.titulo, t.catalogo_clave, c.campos_json
       FROM compras_tarea t LEFT JOIN compras_tarea_catalogo c ON c.clave = t.catalogo_clave
      WHERE t.id = ? LIMIT 1`,
    [tareaId],
  ) as any;
  const fila = (rows as any[])[0];
  if (!fila) throw new Error('Tarea no encontrada.');
  const hallazgoNuevo = p.hallazgo && !fila.hallazgo; // solo dispara en la transición false→true

  const campos = parsearCamposCatalogo(fila.campos_json ?? null);
  const limpio: Record<string, string> = {};
  for (const c of campos) {
    const v = p.registro[c.clave];
    if (v == null) continue;
    const txt = String(v).trim().slice(0, 4000);
    if (txt) limpio[c.clave] = txt;
  }
  // Boleta y contrato: el archivo y sus datos los escribe la subida y no están en el formulario del catálogo; se conservan al guardar.
  // El archivo manda siempre lo ya guardado (no se acepta una URL que llegue del navegador); los datos leídos, la persona puede corregirlos.
  const cfgArchivo = fila.catalogo_clave ? TAREAS_CON_ARCHIVO[fila.catalogo_clave] : null;
  if (cfgArchivo) {
    let previo: Record<string, unknown> = {};
    try { previo = fila.registro_json ? JSON.parse(fila.registro_json) : {}; } catch { /* registro ilegible */ }
    for (const k of CLAVES_ARCHIVO_FIJAS) if (typeof previo[k] === 'string' && previo[k]) limpio[k] = previo[k] as string;
    for (const k of CLAVES_ARCHIVO_EDITABLES) { const v = String(p.registro[k] ?? '').trim().slice(0, 100); if (v) limpio[k] = v; }
  }
  // Una tarea manual (o una del catálogo sin formulario) igual puede llevar su nota: sin campos
  // declarados no hay nada que validar, así que se acepta el texto libre tal cual.
  if (campos.length === 0 && typeof p.registro.observaciones === 'string') {
    const txt = p.registro.observaciones.trim().slice(0, 4000);
    if (txt) limpio.observaciones = txt;
  }

  await pool.query(
    `UPDATE compras_tarea SET registro_json = ?, registro_at = ?, hallazgo = ? WHERE id = ?`,
    [Object.keys(limpio).length ? JSON.stringify(limpio) : null, ahoraChileSQL(), p.hallazgo ? 1 : 0, tareaId],
  );

  // §9.2 — origen AUTOMATICA: "las validaciones son fuente natural: 'sin stock' o 'plazo
  // incompatible' es una incidencia y debe abrirse sola." El hallazgo de una tarea de Validación es
  // exactamente esa señal. Vive acá (no en compras-incidencias.ts) para no crear un ciclo de
  // imports entre los dos archivos — mismo criterio que invalidarAprobacionesCompras.
  if (hallazgoNuevo) {
    const ahora = ahoraChileSQL();
    const descripcion = `Hallazgo en la tarea "${fila.titulo}": ${Object.entries(limpio).map(([k, v]) => `${etiquetaCampo(k)}: ${v}`).join(' · ') || 'sin detalle adicional'}`;
    await pool.query(
      `INSERT INTO compras_incidencia
         (negocio_id, tarea_id, naturaleza, origen, tipo_libre, descripcion, estado, abierta_por, abierta_por_nombre, abierta_at, created_at, updated_at)
       VALUES (?, ?, 'DEFENSIVA', 'AUTOMATICA', 'Hallazgo en tarea de validación', ?, 'ABIERTA', ?, ?, ?, ?, ?)`,
      [fila.negocio_id, tareaId, descripcion.slice(0, 2000), actor?.id ?? null, actor?.nombre ?? null, ahora, ahora, ahora],
    );
    await registrarEvento({
      tipo: 'COMPRAS_INCIDENCIA_ABIERTA', licitacionCodigo: null, actorId: actor?.id, actorNombre: actor?.nombre,
      mensaje: `Se abrió una incidencia automática por hallazgo en "${fila.titulo}".`,
      metadata: { negocio_id: fila.negocio_id, tarea_id: tareaId, automatica: true },
    });
  }
}

// ── Orden de compra del cliente (§3.6) ──────────────────────────────────────────────────────────

/** Lo que se puede registrar de la OC del organismo. Todo opcional: la OC llega por partes (primero
 *  el número y la emisión, la aceptación días después), y obligar a tenerlo todo junto haría que no
 *  se registre nada hasta el final. */
export interface DatosOrdenCompraCliente {
  numero?: string | null;
  emitidaAt?: string | null;    // YYYY-MM-DD
  aceptadaAt?: string | null;   // YYYY-MM-DD
  monto?: number | null;
  difiere?: boolean;
  observacion?: string | null;
}

const soloFecha = (v: string | null | undefined): string | null => {
  const t = (v || '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(t) ? t : null;
};

/**
 * Registra (o corrige) la orden de compra del cliente. Devuelve si además se dio por hecha la tarea
 * "Aceptación de la orden de compra": cuando se anota la fecha de aceptación, esa tarea ya está
 * cumplida por definición y pedirle al encargado que la marque a mano aparte es pedirle que
 * escriba dos veces el mismo hecho.
 *
 * La aceptación en el portal la ejecuta el EM (§3.6), pero quien deja constancia acá es quien esté
 * operando Compras — por eso se guarda el nombre de quien registró, no el de quien aceptó.
 */
export async function registrarOrdenCompraCliente(
  negocioId: number, datos: DatosOrdenCompraCliente,
  actor: { id: number | null; nombre: string | null },
): Promise<{ tareaAceptacionCerrada: boolean }> {
  const ahora = ahoraChileSQL();
  const aceptadaAt = soloFecha(datos.aceptadaAt);
  const [r] = await pool.query(
    `UPDATE compras_asignacion
        SET oc_numero = ?, oc_emitida_at = ?, oc_aceptada_at = ?, oc_monto = ?, oc_difiere = ?,
            oc_observacion = ?, oc_registrada_por = ?, oc_registrada_por_nombre = ?, oc_actualizada_at = ?,
            oc_origen = 'manual'
      WHERE negocio_id = ?`,
    [
      (datos.numero || '').trim() || null,
      soloFecha(datos.emitidaAt),
      aceptadaAt,
      Number.isFinite(datos.monto as number) ? datos.monto : null,
      datos.difiere ? 1 : 0,
      (datos.observacion || '').trim() || null,
      actor.id, actor.nombre, ahora, negocioId,
    ],
  ) as any;
  if (!r?.affectedRows) throw new Error('No existe apertura de Compras para este negocio.');

  let tareaAceptacionCerrada = false;
  if (aceptadaAt) {
    const [t] = await pool.query(
      `UPDATE compras_tarea
          SET estado = 'HECHA', cerrado_at = ?, cerrado_por = ?, cerrado_por_nombre = ?,
              nota_cierre = COALESCE(nota_cierre, ?), primer_contacto_at = COALESCE(primer_contacto_at, ?)
        WHERE negocio_id = ? AND catalogo_clave = 'aceptar_oc' AND estado <> 'HECHA'`,
      [ahora, actor.id, actor.nombre, `Orden de compra aceptada el ${aceptadaAt}.`, ahora, negocioId],
    ) as any;
    tareaAceptacionCerrada = !!t?.affectedRows;
  }

  const [asig] = await pool.query(
    `SELECT licitacion_codigo, asignado_a FROM compras_asignacion WHERE negocio_id = ? LIMIT 1`, [negocioId],
  ) as any;
  const fila = (asig as any[])[0];

  // El aviso solo tiene sentido si la OC difiere de lo ofertado: ahí manda la OC (§3.6) y el
  // encargado tiene que rehacer cuentas. Registrar una OC que calza no es noticia para nadie.
  if (datos.difiere && fila?.asignado_a) {
    try {
      await registrarEvento({
        tipo: 'COMPRAS_OC_DIFIERE',
        licitacionCodigo: fila.licitacion_codigo,
        usuarioId: Number(fila.asignado_a), usuarioNombre: null,
        actorId: actor.id, actorNombre: actor.nombre,
        mensaje: `La orden de compra de ${fila.licitacion_codigo} difiere de lo ofertado — manda la OC. Revisa alcance y monto.`,
        metadata: { negocio_id: negocioId, oc_numero: (datos.numero || '').trim() || null, oc_monto: datos.monto ?? null },
      });
    } catch (e) {
      console.error('[compras] no se pudo avisar que la OC difiere:', String(e).slice(0, 150));
    }
  }

  return { tareaAceptacionCerrada };
}

/**
 * Vuelve a armar el Resumen Ejecutivo de un negocio que ya está en Compras, y lo guarda.
 *
 * PENDIENTE #1 DE LA SPEC (§21): "¿el resumen se regenera cuando cambian datos del proyecto tras la
 * asignación, o queda congelado como foto del momento de ganar?". La respuesta que toma este
 * módulo, acotada a lo que el problema real exige: **NO se regenera solo, pero se puede regenerar a
 * mano**. Congelado sigue siendo el default —nadie quiere que la foto se mueva sola por la
 * espalda—, pero cuando la foto salió MAL (el paquete de traspaso se congeló antes de que
 * existiera el costeo, o Mercado Público estaba caído y no dio los contactos) tiene que haber una
 * salida que no sea borrar la fila a mano en la base.
 *
 * Es una acción explícita de una persona, no un cron. Lo que NO toca: la asignación, el encargado,
 * las tareas ya sembradas ni lo que se haya registrado en ellas.
 */
export async function regenerarResumen(negocioId: number): Promise<ResumenEjecutivoCompras> {
  const [rows] = await pool.query(
    `SELECT licitacion_codigo FROM compras_asignacion WHERE negocio_id = ? LIMIT 1`, [negocioId],
  ) as any;
  const licitacionCodigo = (rows as any[])[0]?.licitacion_codigo;
  if (!licitacionCodigo) throw new Error('No existe apertura de Compras para este negocio.');

  const resumen = await construirResumenEjecutivoCompras(negocioId, licitacionCodigo);
  const ahora = ahoraChileSQL();
  await pool.query(
    // La urgencia se recalcula con el resumen: si recién ahora se supo el plazo de entrega, la
    // Cadena de Urgencia (§3.7) tiene que activarse igual, aunque llegue tarde.
    `UPDATE compras_asignacion SET resumen_json = ?, resumen_generado_at = ?, urgente = ? WHERE negocio_id = ?`,
    [JSON.stringify(resumen), ahora, esUrgentePorPlazo(resumen.plazoEntregaDias) ? 1 : 0, negocioId],
  );
  return resumen;
}

// ── La OC del cliente llega sola desde Mercado Público (§3.6) ───────────────────────────────────

/** Lo que trae una orden de compra de MP, ya normalizado — lo llena ordenes-compra.ts al guardarla. */
export interface OrdenCompraMP {
  codigo: string;              // código de la orden en MP, ej. "1114-45-SE26"
  estado: string | null;       // Enviada a proveedor · Aceptada · Cancelada…
  fechaEmision: string | null; // YYYY-MM-DD — envío al proveedor, o creación si no hay envío
  fechaAceptacion: string | null;
  total: number | null;        // con IVA, como lo muestra el portal
  totalNeto: number | null;
}

/**
 * Engancha una orden de compra recién traída de Mercado Público a la ficha de Compras del negocio
 * ganado. Idempotente: si ya está enganchada esa misma OC en ese mismo estado, no hace nada y no
 * vuelve a avisar (el listado diario de MP es de MOVIMIENTOS — una orden reaparece cada vez que
 * cambia de estado, y avisar de nuevo por lo mismo es ruido).
 *
 * Lo que MP escribe: código, estado, fechas y montos. Es la fuente oficial — §3.6: "manda siempre
 * la orden de compra". Lo que NUNCA pisa: la observación escrita por una persona, y la marca
 * `difiere` cuando ya estaba encendida (alguien pudo marcarla porque cambió el ALCANCE, no el
 * monto; apagarla porque las cifras calzan sería borrar un hallazgo humano).
 *
 * Si había una OC anotada a mano con OTRO número, no se pierde: queda dicho en la observación.
 *
 * Nunca lanza: un problema acá no puede romper la sincronización de órdenes de compra.
 */
/**
 * ¿El monto de la orden de compra difiere de lo que se nos adjudicó? (§3.6: "si el monto o alcance
 * adjudicado difiere de lo ofertado, manda siempre la orden de compra").
 *
 * Se compara NETO contra NETO. `total` de la orden viene CON IVA y el monto adjudicado del resumen
 * es neto: compararlos directo marcaba una diferencia falsa del 19% en TODAS las órdenes, o sea la
 * alerta se habría vuelto ruido el primer día.
 *
 * Tolerancia de 1%: el portal redondea por línea y esas monedas de diferencia no son un cambio de
 * alcance. Sin ninguno de los dos datos no se afirma nada — false es "no consta que difiera", no
 * "calza" (ver la regla de no inventar datos del proyecto).
 */
export function ocDifiereDeLoAdjudicado(totalNetoOC: number | null, montoAdjudicado: number | null): boolean {
  if (!totalNetoOC || !montoAdjudicado || montoAdjudicado <= 0) return false;
  return Math.abs(totalNetoOC - montoAdjudicado) / montoAdjudicado > 0.01;
}

/**
 * Clave sin el TIPO de la licitación: "1271359-92-LE26" y "1271359-92-R126" son el mismo proceso
 * (número-correlativo-año); MP cambia el tipo (LE → R1) entre el llamado y la orden de compra.
 */
export function claveLicitacionSinTipo(codigo: string | null | undefined): string | null {
  const m = String(codigo || '').trim().toUpperCase().match(/^([0-9]+-[0-9]+)-[A-Z]+[0-9]?([0-9][0-9])$/);
  return m ? `${m[1]}-${m[2]}` : null;
}

/** `clienteId` (multiempresa): empresa-cliente dueña de la OC. Solo se engancha a una ficha de Compras de un negocio de ESA empresa
 *  (dos empresas pueden haber ofertado la misma licitación). Sin él, se asume Grupo ICA (los llamadores viejos eran solo de ICA). */
export async function vincularOrdenCompraDeMP(
  licitacionCodigo: string, oc: OrdenCompraMP, clienteId: number = 1,
): Promise<{ vinculada: boolean; difiere: boolean; negocioId: number | null }> {
  const nada = { vinculada: false, difiere: false, negocioId: null };
  try {
    const DE_LA_EMPRESA = `negocio_id IN (SELECT id FROM negocios WHERE COALESCE(cliente_id, 1) = ?)`;
    const COLS = `negocio_id, licitacion_codigo, asignado_a, oc_codigo_mp, oc_estado_mp, oc_numero, oc_origen,
              oc_difiere, oc_observacion, resumen_json`;
    const [rows] = await pool.query(
      `SELECT ${COLS} FROM compras_asignacion WHERE licitacion_codigo = ? AND ${DE_LA_EMPRESA} LIMIT 1`,
      [licitacionCodigo, clienteId],
    ) as any;
    let ficha = (rows as any[])[0];
    if (!ficha) {
      // Mismo proceso con otro tipo en el código (LE26 → R126): solo si hay UNA ficha, nunca adivinar.
      const clave = claveLicitacionSinTipo(licitacionCodigo);
      if (clave) {
        const [cand] = await pool.query(
          `SELECT ${COLS} FROM compras_asignacion WHERE licitacion_codigo LIKE ? AND ${DE_LA_EMPRESA}`,
          [`${clave.split('-').slice(0, 2).join('-')}-%`, clienteId],
        ) as any;
        const iguales = (cand as any[]).filter(c => claveLicitacionSinTipo(c.licitacion_codigo) === clave);
        if (iguales.length === 1) ficha = iguales[0];
      }
    }
    if (!ficha) return nada;   // la licitación no está (todavía) en Compras: nada que enganchar
    licitacionCodigo = String(ficha.licitacion_codigo);   // avisos y logs con el código de la ficha

    // Ya enganchada, misma orden y mismo estado → nada nuevo que contar.
    if (ficha.oc_codigo_mp === oc.codigo && (ficha.oc_estado_mp || null) === (oc.estado || null)) {
      return { vinculada: false, difiere: !!ficha.oc_difiere, negocioId: Number(ficha.negocio_id) };
    }

    // ¿Difiere de lo ofertado? Ver ocDifiereDeLoAdjudicado.
    let adjudicado: number | null = null;
    try { adjudicado = JSON.parse(ficha.resumen_json)?.montoNuestro ?? null; } catch { /* sin resumen legible */ }
    const difierePorMonto = ocDifiereDeLoAdjudicado(oc.totalNeto, adjudicado);
    const difiere = difierePorMonto || !!ficha.oc_difiere;   // solo se ENCIENDE, nunca se apaga sola

    // El número anotado a mano que no calza con el de MP no se borra: se deja dicho.
    const notaPrevia = (ficha.oc_observacion || '').trim();
    const numeroManualDistinto = ficha.oc_origen === 'manual' && ficha.oc_numero
      && String(ficha.oc_numero).trim() !== oc.codigo;
    const observacion = [
      notaPrevia || null,
      numeroManualDistinto ? `Antes estaba anotada a mano como "${String(ficha.oc_numero).trim()}"; Mercado Público informa ${oc.codigo}.` : null,
      difierePorMonto && adjudicado
        ? `El neto de la orden (${Math.round(oc.totalNeto as number).toLocaleString('es-CL')}) no calza con lo adjudicado (${Math.round(adjudicado).toLocaleString('es-CL')}).`
        : null,
    ].filter(Boolean).join(' ') || null;

    const ahora = ahoraChileSQL();
    await pool.query(
      `UPDATE compras_asignacion
          SET oc_origen = 'mp', oc_codigo_mp = ?, oc_estado_mp = ?, oc_numero = ?,
              oc_emitida_at = ?, oc_aceptada_at = ?, oc_monto = ?, oc_total_neto = ?,
              oc_difiere = ?, oc_observacion = ?, oc_vinculada_at = ?, oc_actualizada_at = ?
        WHERE negocio_id = ?`,
      [oc.codigo, oc.estado, oc.codigo, oc.fechaEmision, oc.fechaAceptacion, oc.total, oc.totalNeto,
       difiere ? 1 : 0, observacion, ahora, ahora, ficha.negocio_id],
    );

    // Aceptada en el portal = la tarea administrativa está cumplida, no hay que pedirle a nadie que
    // la marque a mano (mismo criterio que registrarOrdenCompraCliente).
    if (oc.fechaAceptacion) {
      await pool.query(
        `UPDATE compras_tarea
            SET estado = 'HECHA', cerrado_at = ?, cerrado_por_nombre = 'Mercado Público',
                nota_cierre = COALESCE(nota_cierre, ?), primer_contacto_at = COALESCE(primer_contacto_at, ?)
          WHERE negocio_id = ? AND catalogo_clave = 'aceptar_oc' AND estado <> 'HECHA'`,
        [ahora, `Orden ${oc.codigo} aceptada en el portal el ${oc.fechaAceptacion}.`, ahora, ficha.negocio_id],
      );
    }

    // OC cancelada por el organismo → sale a «Compras cerradas» y se pide fundamento; OC vigente → deshace ese cierre.
    try {
      if (esEstadoCancelada(oc.estado)) await procesarOcCancelada(Number(ficha.negocio_id));
      else await reabrirSiOcVigente(Number(ficha.negocio_id), oc.codigo);
    } catch (e) { console.error('[compras] cierre por OC cancelada falló:', String(e).slice(0, 200)); }

    await avisarOrdenCompraLlegada(Number(ficha.negocio_id), licitacionCodigo, ficha.asignado_a, oc, difierePorMonto);
    console.log(`[compras] OC ${oc.codigo} (${oc.estado || 'sin estado'}) enganchada al negocio ${ficha.negocio_id}${difierePorMonto ? ' · DIFIERE de lo adjudicado' : ''}`);
    // Tiempo real (pedido explícito, 11-sep-2026): quien tenga /compras o el dashboard abiertos
    // ahora mismo debe verlo sin refrescar a mano — mismo bus que usa el resto de los tableros
    // (app/lib/sse-bus.ts), no la campana personal de arriba, que es aparte.
    publicarCambio('compras');
    return { vinculada: true, difiere, negocioId: Number(ficha.negocio_id) };
  } catch (e) {
    console.error('[compras] no se pudo enganchar la orden de compra:', String(e).slice(0, 250));
    return nada;
  }
}

/**
 * Avisa que llegó (o cambió) la orden de compra del cliente. Va al encargado si ya hay uno; si
 * todavía no se asignó, a quienes tienen que enterarse igual (jefes de ventas y admins) — la OC
 * llega cuando llega, no espera a que alguien tome el caso.
 */
async function avisarOrdenCompraLlegada(
  negocioId: number, licitacionCodigo: string, asignadoA: number | null,
  oc: OrdenCompraMP, difierePorMonto: boolean,
): Promise<void> {
  const destinatarios = asignadoA ? [Number(asignadoA)] : await destinatariosAperturaCompras(null);
  const aceptada = !!oc.fechaAceptacion;
  const mensaje = difierePorMonto
    ? `⚠️ Llegó la orden de compra ${oc.codigo} de ${licitacionCodigo}, y el monto NO calza con lo adjudicado. Manda la OC: revisa alcance y monto.`
    : aceptada
      ? `Orden de compra ${oc.codigo} de ${licitacionCodigo}: aceptada en el portal.`
      : `📄 Llegó la orden de compra ${oc.codigo} de ${licitacionCodigo}${oc.estado ? ` (${oc.estado})` : ''}. Queda por aceptarla en el portal.`;

  for (const uid of destinatarios) {
    try {
      await registrarEvento({
        tipo: difierePorMonto ? 'COMPRAS_OC_DIFIERE' : 'COMPRAS_OC_RECIBIDA',
        licitacionCodigo,
        usuarioId: uid, usuarioNombre: null,
        actorId: null, actorNombre: 'Mercado Público',
        mensaje,
        metadata: {
          negocio_id: negocioId, oc_codigo: oc.codigo, oc_estado: oc.estado,
          oc_total_neto: oc.totalNeto, difiere: difierePorMonto,
        },
      });
    } catch (e) {
      console.error(`[compras] aviso de OC al usuario ${uid} falló:`, String(e).slice(0, 150));
    }
  }
}

/**
 * Recordatorio de que se acaba el plazo para ACEPTAR la OC en el portal (campana + correo al encargado,
 * coencargados y admins). Desde que faltan <24 h hasta 24 h después de vencida (para no resucitar OC
 * viejas), dos veces al día: a las 09:00 y a las 17:00 Chile; el texto dice si faltan <24 h, <3 h o si ya venció.
 * El límite sale del mismo cálculo del Gantt (plazo de las bases desde que llegó la OC).
 * Pensado para el cron frecuente de compras-asignacion.
 */
export async function avisarAceptacionOcPorVencer(): Promise<{ revisadas: number; avisadas: number }> {
  const res = { revisadas: 0, avisadas: 0 };
  // Dueño, 05-nov-2026: estos avisos llegan DOS veces al día, a las 09:00 y a las 17:00 hora Chile.
  // El cron corre cada 20 min: solo actúa dentro de esas dos horas, y cada OC recibe a lo más un
  // aviso por turno (si la corrida de las :00 falla, la de las :20 lo recupera).
  const ahoraSQL = ahoraChileSQL();
  const hora = Number(ahoraSQL.slice(11, 13));
  if (hora !== 9 && hora !== 17) return res;
  const turno = `${ahoraSQL.slice(0, 10)} ${hora === 9 ? 'am' : 'pm'}`;
  const [rows] = await pool.query(
    `SELECT ca.negocio_id, ca.licitacion_codigo, ca.asignado_a, ca.oc_codigo_mp, ca.oc_numero, ${SQL_ANCLAS}
       FROM compras_asignacion ca
      WHERE ca.oc_emitida_at IS NOT NULL AND ca.oc_aceptada_at IS NULL
        AND ca.cierre_legado IS NULL AND COALESCE(ca.oc_estado_mp, '') NOT LIKE 'Cancel%'
        AND NOT EXISTS (SELECT 1 FROM compras_tarea t WHERE t.negocio_id = ca.negocio_id
                           AND t.catalogo_clave = 'aceptar_oc' AND t.estado = 'HECHA')`,
  ) as any;
  const ahoraMs = parsearFechaPared(ahoraSQL).getTime();

  for (const r of rows as any[]) {
    res.revisadas++;
    try {
      const limite = calcularHitosGantt(entradaAnclasDeFila(r)).ocLimite;
      const horas = (parsearFechaPared(limite).getTime() - ahoraMs) / 3_600_000;
      const etapa: 'h24' | 'h3' | 'vencida' | null =
        horas <= -24 ? null : horas <= 0 ? 'vencida' : horas <= 3 ? 'h3' : horas <= 24 ? 'h24' : null;
      if (!etapa) continue;

      const codigoOc = String(r.oc_codigo_mp || r.oc_numero || '');
      const cod = String(r.licitacion_codigo);
      const [ya] = await pool.query(
        `SELECT 1 FROM historial_eventos WHERE tipo = 'COMPRAS_OC_POR_VENCER' AND licitacion_codigo = ?
            AND metadata LIKE ? AND metadata LIKE ? LIMIT 1`,
        [cod, `%"turno":"${turno}"%`, `%"oc_codigo":"${codigoOc}"%`],
      ) as any;
      if ((ya as any[]).length) continue;

      // Quién lo recibe (09-nov-2026, decisión del dueño; avisos-reglas.ts): Compras, la encargada de Mercado Público y los
      // encargados de esta licitación (asignado y coencargados de Compras). Los admins ya no.
      const enc = [r.asignado_a, ...(await listarCoencargados(Number(r.negocio_id))).map(c => Number(c.id))].map(Number).filter(Boolean);
      const [lic] = await pool.query(`SELECT licitacion_nombre AS n, cliente_id AS c FROM negocios WHERE id = ? LIMIT 1`, [r.negocio_id]).catch(() => [[]]) as any;
      const cid = Number((lic as any[])[0]?.c) || 1;
      const us = await destinatariosDe('oc_vencer', cid, enc);
      if (us.length === 0) continue;
      const nombreLic: string | null = (lic as any[])[0]?.n ?? null;
      const dd = limite.slice(0, 10).split('-').reverse().join('-');
      const mensaje = etapa === 'vencida'
        ? `❗ Venció el plazo para aceptar la OC ${codigoOc} de ${cod} (límite ${dd}). Acéptala en el portal ya.`
        : `⏰ La OC ${codigoOc} de ${cod} ${etapa === 'h3' ? 'vence en menos de 3 horas' : 'vence en menos de 24 horas'} (límite ${dd} ${limite.slice(11, 16)}). Acéptala en el portal.`;

      for (const u of us as any[]) {
        await registrarEvento({
          tipo: 'COMPRAS_OC_POR_VENCER', licitacionCodigo: cod,
          usuarioId: Number(u.id), usuarioNombre: null, actorId: null, actorNombre: 'Mercado Público', mensaje,
          metadata: { negocio_id: Number(r.negocio_id), oc_codigo: codigoOc, etapa, limite, turno },
        }).catch(e => console.error(`[compras] aviso de OC por vencer al usuario ${u.id} falló:`, String(e).slice(0, 150)));
        if (u.email && process.env.ALERTAS_EMAIL !== 'false') {
          await enviarAvisoOcPorVencer({
            to: u.email, nombre: u.nombre, codigoOc, licitacionCodigo: cod, licitacionNombre: nombreLic,
            limite, etapa, negocioId: Number(r.negocio_id),
          });
        }
      }
      // WhatsApp: los mismos destinatarios, con «OC por vencer» activado en su perfil. Una vez por OC, etapa y turno.
      await encolarAvisoWhatsapp({
        tipo: 'oc_vencer', codigo: cod, nombre: nombreLic, asignadoId: Number(r.asignado_a) || null, encargadosIds: enc, clienteId: cid,
        ordenCodigo: codigoOc, detalle: etapa === 'vencida' ? `Venció el plazo (límite ${dd}). Acéptala en el portal ya.` : `Vence en menos de ${etapa === 'h3' ? '3' : '24'} horas (límite ${dd} ${limite.slice(11, 16)}).`,
        claveExtra: `${codigoOc}:${etapa}:${turno}`,
      });
      res.avisadas++;
    } catch (e) {
      console.error(`[compras] aviso de OC por vencer del negocio ${r.negocio_id} falló:`, String(e).slice(0, 200));
    }
  }
  return res;
}

export interface AceptacionOc {
  codigo: string;
  aceptada: boolean;
  /** Fecha en que se aceptó (aceptadas) — 'YYYY-MM-DD HH:mm:ss'. */
  aceptadaEn: string | null;
  /** Último momento para aceptar (mismo cálculo del Gantt y de los avisos). null si la OC no está enganchada a un negocio. */
  limite: string | null;
  /** Horas que faltan para el límite (negativo = ya venció). */
  horas: number | null;
}

/**
 * Pantalla «Aceptación» de Órdenes de compra: nuestras OC aún sin aceptar (con su límite, mismo cálculo
 * del Gantt) y las ya aceptadas. Las sin aceptar salen de la más próxima a vencer a la más lejana; las
 * que no tienen negocio enganchado (sin límite calculable) van al final. Las canceladas no entran.
 */
export async function estadoAceptacionOcs(clienteId: number): Promise<{ porAceptar: AceptacionOc[]; aceptadas: AceptacionOc[] }> {
  const [rows] = await pool.query(
    `SELECT oc.codigo, oc.codigo_estado, oc.fecha_aceptacion, ca.negocio_id,
            DATE_FORMAT(ca.oc_aceptada_at, '%Y-%m-%d %H:%i:%s') AS ca_aceptada_at,
            (SELECT COUNT(*) FROM compras_tarea t WHERE t.negocio_id = ca.negocio_id
                AND t.catalogo_clave = 'aceptar_oc' AND t.estado = 'HECHA') AS tarea_hecha,
            ${SQL_ANCLAS}
       FROM ordenes_compra oc
       LEFT JOIN compras_asignacion ca
              ON ca.oc_codigo_mp = oc.codigo
              OR (ca.oc_codigo_mp IS NULL AND ca.licitacion_codigo = oc.licitacion_codigo)
      WHERE oc.es_nuestra = 1 AND COALESCE(oc.cliente_id, 1) = ? AND (oc.codigo_estado IS NULL OR oc.codigo_estado <> 9)
        AND COALESCE(oc.fecha_envio, oc.fecha_creacion) >= DATE_SUB(NOW(), INTERVAL 120 DAY)`,
    [clienteId],
  ) as any;

  const ahoraSQL = ahoraChileSQL();
  const ahoraMs = parsearFechaPared(ahoraSQL).getTime();
  const porAceptar: AceptacionOc[] = [];
  const aceptadas: AceptacionOc[] = [];
  const vistos = new Set<string>();

  for (const r of rows as any[]) {
    if (vistos.has(r.codigo)) continue;
    vistos.add(r.codigo);
    const estadoAceptada = [6, 12, 13, 14, 15].includes(Number(r.codigo_estado));
    const aceptada = !!r.fecha_aceptacion || !!r.ca_aceptada_at || Number(r.tarea_hecha) > 0 || estadoAceptada;
    if (aceptada) {
      const f = r.fecha_aceptacion ? new Date(r.fecha_aceptacion).toISOString() : (r.ca_aceptada_at || null);
      aceptadas.push({ codigo: r.codigo, aceptada: true, aceptadaEn: f, limite: null, horas: null });
      continue;
    }
    let limite: string | null = null;
    if (r.negocio_id && r.ganado_at) {
      try { limite = calcularHitosGantt(entradaAnclasDeFila(r)).ocLimite; } catch { limite = null; }
    }
    porAceptar.push({
      codigo: r.codigo, aceptada: false, aceptadaEn: null, limite,
      horas: limite ? (parsearFechaPared(limite).getTime() - ahoraMs) / 3_600_000 : null,
    });
  }
  porAceptar.sort((a, b) => (a.horas ?? Infinity) - (b.horas ?? Infinity));
  aceptadas.sort((a, b) => String(b.aceptadaEn ?? '').localeCompare(String(a.aceptadaEn ?? '')));
  return { porAceptar, aceptadas: aceptadas.slice(0, 100) };
}

/**
 * Engancha a sus fichas de Compras las órdenes de compra que YA están guardadas en `ordenes_compra`
 * pero que nunca se vincularon — las que llegaron antes de que este enganche existiera, y las de
 * cualquier corrida en que la licitación todavía no estaba abierta en Compras.
 *
 * Idempotente (vincularOrdenCompraDeMP no repite trabajo ni avisos). Pensada para correr junto al
 * cron de asignación: barata, una consulta y un UPDATE por orden nueva.
 */
export async function engancharOrdenesCompraPendientes(limite = 25): Promise<{ revisadas: number; enganchadas: number }> {
  const res = { revisadas: 0, enganchadas: 0 };
  try {
    const [rows] = await pool.query(
      `SELECT oc.codigo, oc.licitacion_codigo, oc.estado, oc.total, oc.total_neto, COALESCE(oc.cliente_id, 1) AS cliente_id,
              DATE_FORMAT(COALESCE(oc.fecha_envio, oc.fecha_creacion), '%Y-%m-%d') AS emitida,
              DATE_FORMAT(oc.fecha_aceptacion, '%Y-%m-%d') AS aceptada
         FROM ordenes_compra oc
         JOIN compras_asignacion ca
           ON ca.licitacion_codigo = oc.licitacion_codigo
           OR (SUBSTRING_INDEX(ca.licitacion_codigo, '-', 2) = SUBSTRING_INDEX(oc.licitacion_codigo, '-', 2)
               AND RIGHT(ca.licitacion_codigo, 2) = RIGHT(oc.licitacion_codigo, 2))
        WHERE oc.es_nuestra = 1
          -- solo la ficha de Compras de la MISMA empresa dueña de la OC
          AND ca.negocio_id IN (SELECT id FROM negocios WHERE COALESCE(cliente_id, 1) = COALESCE(oc.cliente_id, 1))
          AND (ca.oc_codigo_mp IS NULL OR ca.oc_codigo_mp <> oc.codigo
               OR COALESCE(ca.oc_estado_mp, '') <> COALESCE(oc.estado, ''))
        GROUP BY oc.codigo
        ORDER BY oc.fecha_creacion DESC
        LIMIT ?`,
      [limite],
    ) as any;
    for (const r of rows as any[]) {
      res.revisadas++;
      const { vinculada } = await vincularOrdenCompraDeMP(r.licitacion_codigo, {
        codigo: r.codigo, estado: r.estado ?? null,
        fechaEmision: r.emitida ?? null, fechaAceptacion: r.aceptada ?? null,
        total: r.total == null ? null : Number(r.total),
        totalNeto: r.total_neto == null ? null : Number(r.total_neto),
      }, Number(r.cliente_id) || 1);
      if (vinculada) res.enganchadas++;
    }
  } catch (e) {
    console.error('[compras] enganche de órdenes pendientes falló:', String(e).slice(0, 200));
  }
  return res;
}

// ── Estados y subestados de cobertura por producto (§14) ───────────────────────────────────────
// El proyecto es dicotómico (se entrega o no se entrega, §14.1); lo que tiene grados es CADA
// producto. "Cobertura total o nada" (§14.2): con un solo producto pendiente, el proyecto entero
// no se puede entregar.
export type TipoServicio = 'FLETE' | 'ADICIONAL' | 'COMBUSTIBLE';
export type SubestadoProducto = 'PENDIENTE' | 'COTIZANDO' | 'COMPRADO' | 'EN_BODEGA' | 'LISTO_ENTREGA' | 'ENTREGADO' | 'RENUNCIADO' | 'NO_ADJUDICADA';

export interface ProductoCompra {
  id: number; negocioId: number; correlativo: number | null; descripcion: string;
  cantidad: number | null; unidad: string | null; montoUnitario: number | null;
  subestado: SubestadoProducto;
  /** Parte que se compra aparte (migration-163): los pernos de una butaca «que incluye pernos». null = producto del costeo. */
  productoPadreId: number | null;
  /** Servicio que se compra con proveedor, cotización, SKU y OC pero no se vende (flete de toda la entrega, armado; migration-177). No es del costeo ni del acta. */
  esServicio: boolean;
  /** Tipo del servicio (migration-181): 'FLETE' o 'ADICIONAL' (grúa, armado…). null = no es servicio o es anterior a la migración (se trata como flete). */
  servicioTipo: TipoServicio | null;
  renunciaMotivo: string | null; renunciaPropuestaPorNombre: string | null; renunciaPropuestaAt: string | null;
  renunciaAprobadaPorNombre: string | null; renunciaAprobadaAt: string | null;
  /** Cantidad a comprar cambiada a mano desde «Compara precios» (migration-179): `cantidad` es la que se compra y `cantidadCosteo`,
   *  la del costeo. Todo null = la cantidad es la del costeo. */
  cantidadCosteo: number | null; cantidadMotivo: string | null; cantidadCambiadaPorNombre: string | null; cantidadCambiadaAt: string | null;
}

/** Puebla `compras_producto` con los PRODUCTOS REALES a comprar — no el catálogo de MercadoPúblico,
 *  que a menudo agrupa varios productos distintos bajo una sola línea/ítem (caso real 1114-12-LE26:
 *  el catálogo de MP trae UN ítem "Sensores de presión" cuyo texto menciona también "plataformas
 *  satelitales", pero Viabilidad y el Costeo ya lo saben desglosado en 2 productos reales: "línea
 *  real" 1 y 2 del análisis, un espacio de numeración PROPIO que no tiene por qué coincidir con el
 *  correlativo de MP). La fuente correcta es el mismo Costeo digital que ya usa Viabilidad/el Anexo
 *  Económico (`negocio_costeo_editor`, vía `editorAFilasCosteo` — spec §6.4: "la estructura
 *  conceptual de la tabla se mantiene"), no `adjudicacion_cache.lineas`.
 *
 *  NO se filtra por `adjudicacion_cache.lineas`/correlativo: probado en 1114-12-LE26 que filtrar así
 *  descartaba en silencio un producto real (la línea 2 del costeo no calzaba con el único correlativo
 *  1 del catálogo de MP — espacios de numeración distintos). Si una línea específica de verdad no se
 *  ganó, se saca a mano con "Renunciar línea" (§14.5) una vez visible — mejor un producto de más que
 *  uno perdido sin que nadie lo note.
 *
 *  Idempotente: no repite si ya hay filas para el negocio. Sin costeo cargado en el editor, cae al
 *  desglose del acta de MP; sin ninguno de los dos, a una sola fila "global". */
export async function poblarProductosCompra(negocioId: number): Promise<void> {
  await poblarProductosCompraBase(negocioId);
  await aplicarAdjudicacionPorLinea(negocioId).catch(e => console.error('[compras] adjudicación por línea:', String(e).slice(0, 200)));
}

const DESCRIPCION_PROYECTO_GLOBAL = 'Proyecto (adjudicación total, sin detalle de líneas)';
/** Motivo con que la sincronización saca de la compra lo que ya no está en el costeo (y la marca para revivirlo si vuelve). */
const MOTIVO_FUERA_DEL_COSTEO = 'Ya no está en el costeo';

export async function poblarProductosCompraBase(negocioId: number): Promise<void> {
  const [ya] = await pool.query(`SELECT 1 FROM compras_producto WHERE negocio_id = ? LIMIT 1`, [negocioId]) as any;
  if ((ya as any[]).length > 0) return;

  const [negRows] = await pool.query(
    `SELECT licitacion_codigo, monto_ofertado FROM negocios WHERE id = ? LIMIT 1`, [negocioId],
  ) as any;
  const neg = (negRows as any[])[0];
  if (!neg) return;

  const ahora = ahoraChileSQL();
  const filasCosteo = await filasProductoDelCosteo(neg.licitacion_codigo);

  if (filasCosteo.length > 0) {
    const filas = filasCosteo.map(f => [
      negocioId, f.lineaPublicada ?? null, (f.detalle || 'Producto sin nombre').slice(0, 500),
      f.cantidadOriginal ?? null, f.unidad ?? null, f.precioUnitarioSinDecimales ?? null, 'PENDIENTE', ahora, ahora,
    ]);
    const ph = filas.map(() => '(?,?,?,?,?,?,?,?,?)').join(',');
    await pool.query(
      `INSERT INTO compras_producto
         (negocio_id, correlativo, descripcion, cantidad, unidad, monto_unitario, subestado, created_at, updated_at)
       VALUES ${ph}`,
      filas.flat(),
    );
    return;
  }

  // Sin costeo digital todavía: cae al desglose del acta de MP si lo trae (mejor que la fila global).
  const [adjRows] = await pool.query(
    `SELECT lineas FROM adjudicacion_cache WHERE licitacion_codigo = ? LIMIT 1`, [neg.licitacion_codigo],
  ) as any;
  let nuestras: any[] = [];
  try {
    const lineas = JSON.parse((adjRows as any[])[0]?.lineas || '[]');
    if (Array.isArray(lineas)) nuestras = lineas.filter((l: any) => l?.esNuestra);
  } catch { /* sigue al fallback global de abajo */ }

  if (nuestras.length === 0) {
    await pool.query(
      `INSERT INTO compras_producto (negocio_id, descripcion, monto_unitario, subestado, created_at, updated_at)
       VALUES (?, ?, ?, 'PENDIENTE', ?, ?)`,
      [negocioId, DESCRIPCION_PROYECTO_GLOBAL, neg.monto_ofertado ?? null, ahora, ahora],
    );
    return;
  }

  const filas = nuestras.map((l: any) => [
    negocioId, l.correlativo ?? null, String(l.producto || l.descripcion || 'Producto sin nombre').slice(0, 500),
    l.cantidad ?? null, l.unidad ?? null, l.montoUnitario ?? null, 'PENDIENTE', ahora, ahora,
  ]);
  const ph = filas.map(() => '(?,?,?,?,?,?,?,?,?)').join(',');
  await pool.query(
    `INSERT INTO compras_producto
       (negocio_id, correlativo, descripcion, cantidad, unidad, monto_unitario, subestado, created_at, updated_at)
     VALUES ${ph}`,
    filas.flat(),
  );
}

/**
 * Sincroniza "Productos y cobertura" (compras_producto) contra el Costeo digital vigente —
 * pedido explícito del usuario (15-sep-2026: "la idea es que lo saque del costeo"). `poblarProductosCompra`
 * solo puebla UNA VEZ, al abrirse Compras; si en ese momento no había costeo cargado todavía, cayó
 * al desglose del acta de MP (genérico) y se quedó así para siempre, aunque después se cargara el
 * costeo real con el detalle correcto por producto. Este botón/acción manual lo reemplaza a mano.
 *
 * MERGE, no reemplazo ciego: hace match por `correlativo` (la línea publicada) contra lo que ya
 * hay, para no perder el subestado ni el historial de renuncia de un producto que sigue siendo el
 * mismo — solo actualiza descripción/cantidad/unidad/monto. Los ítems del costeo sin correlativo
 * que calzan (mismo orden) con filas sin correlativo también actualizan; el resto se inserta como
 * PENDIENTE nuevo.
 *
 * Lo que ya NO está en el costeo sale de la compra (5-nov-2026, negocio 979 / 2446-240-LE26: se borraron filas del
 * costeo y Compras las seguía mostrando; el equipo tuvo que renunciarlas a mano). Sin nada colgando se borra; con
 * cotizaciones/veredicto y todavía sin comprar queda RENUNCIADO con MOTIVO_FUERA_DEL_COSTEO (si vuelve al costeo,
 * revive). Lo ya comprado o más adelante y lo que tiene una renuncia propuesta no se toca: se informa como «conservados».
 */
export async function sincronizarProductosConCosteo(negocioId: number): Promise<{ actualizados: number; agregados: number; retirados: number; conservados: number }> {
  const [negRows] = await pool.query(`SELECT licitacion_codigo FROM negocios WHERE id = ? LIMIT 1`, [negocioId]) as any;
  const licitacionCodigo = (negRows as any[])[0]?.licitacion_codigo;
  if (!licitacionCodigo) throw new Error('Negocio no encontrado.');

  const filasCosteo = await filasProductoDelCosteo(licitacionCodigo);
  if (filasCosteo.length === 0) throw new Error('Este negocio no tiene Costeo cargado todavía.');

  const [existentesRows] = await pool.query(
    // Las partes que se compran aparte y los servicios no vienen del costeo: no se emparejan con sus filas (ni se borran como duplicados).
    // Las renunciadas a mano van al final: una fila del costeo se empareja primero con un producto vigente de su línea.
    `SELECT id, correlativo, descripcion, renuncia_motivo FROM compras_producto WHERE negocio_id = ? AND producto_padre_id IS NULL${(await hayColumnaServicio()) ? ' AND es_servicio = 0' : ''}
      ORDER BY (subestado = 'RENUNCIADO' AND COALESCE(renuncia_motivo, '') <> ?), correlativo IS NULL, correlativo, id`,
    [negocioId, MOTIVO_FUERA_DEL_COSTEO],
  ) as any;
  const existentes = existentesRows as (ProductoExistente & { renuncia_motivo: string | null })[];
  const { existentePorFila } = emparejarProductos(existentes, filasCosteo);

  const ahora = ahoraChileSQL();
  let actualizados = 0;
  const aInsertar: any[][] = [];
  // Cantidad a comprar cambiada a mano en Compras (migration-179): la sincronización no la pisa, solo actualiza la del costeo.
  const conCantidadCompra = await hayColumnaCantidadCompra();

  for (let i = 0; i < filasCosteo.length; i++) {
    const f = filasCosteo[i];
    const descripcion = (f.detalle || 'Producto sin nombre').slice(0, 500);
    const cantidad = f.cantidadOriginal ?? null;
    const unidad = f.unidad ?? null;
    const montoUnitario = f.precioUnitarioSinDecimales ?? null;
    const idExistente = existentePorFila[i];

    if (idExistente != null) {
      // COALESCE: si el producto se creó cuando la fila aún no tenía línea, ahora recibe su correlativo.
      await pool.query(conCantidadCompra
        ? `UPDATE compras_producto SET descripcion = ?, cantidad_costeo = IF(cantidad_motivo IS NULL, NULL, ?), cantidad = IF(cantidad_motivo IS NULL, ?, cantidad),
              unidad = ?, monto_unitario = ?, correlativo = COALESCE(correlativo, ?), updated_at = ? WHERE id = ?`
        : `UPDATE compras_producto SET descripcion = ?, cantidad = ?, unidad = ?, monto_unitario = ?, correlativo = COALESCE(correlativo, ?), updated_at = ? WHERE id = ?`,
        conCantidadCompra
          ? [descripcion, cantidad, cantidad, unidad, montoUnitario, f.lineaPublicada ?? null, ahora, idExistente]
          : [descripcion, cantidad, unidad, montoUnitario, f.lineaPublicada ?? null, ahora, idExistente],
      );
      actualizados++;
    } else {
      aInsertar.push([negocioId, f.lineaPublicada ?? null, descripcion, cantidad, unidad, montoUnitario, 'PENDIENTE', ahora, ahora]);
    }
  }

  if (aInsertar.length) {
    const ph = aInsertar.map(() => '(?,?,?,?,?,?,?,?,?)').join(',');
    await pool.query(
      `INSERT INTO compras_producto
         (negocio_id, correlativo, descripcion, cantidad, unidad, monto_unitario, subestado, created_at, updated_at)
       VALUES ${ph}`,
      aInsertar.flat(),
    );
  }

  const emparejados = new Set(existentePorFila.filter((x): x is number => x != null));

  // Volvió al costeo un producto que esta misma sincronización había sacado: vuelve a la compra, con sus partes.
  const revivir = existentes.filter(e => emparejados.has(e.id) && e.renuncia_motivo === MOTIVO_FUERA_DEL_COSTEO).map(e => e.id);
  if (revivir.length) {
    await pool.query(
      `UPDATE compras_producto
          SET subestado = 'PENDIENTE', renuncia_motivo = NULL, renuncia_aprobada_por_nombre = NULL, renuncia_aprobada_at = NULL, updated_at = ?
        WHERE negocio_id = ? AND (id IN (?) OR producto_padre_id IN (?)) AND renuncia_motivo = ?`,
      [ahora, negocioId, revivir, revivir, MOTIVO_FUERA_DEL_COSTEO],
    );
  }

  // Lo que ya no está en el costeo: filas borradas del costeo, duplicados heredados del bug de emparejamiento y la fila
  // «Proyecto (adjudicación total…)» de poblarProductosCompraBase (caso 2446-240-LE26). Lo ya renunciado o no adjudicado no se toca.
  const sobrantes = existentes.filter(e => !emparejados.has(e.id)).map(e => e.id);
  let retirados = 0, conservados = 0;
  if (sobrantes.length) {
    // Sin nada colgando (ni partes, cotizaciones, veredicto o auditoría): se borra.
    const [borrados] = await pool.query(
      `DELETE FROM compras_producto
        WHERE negocio_id = ? AND id IN (?)
          AND subestado = 'PENDIENTE' AND renuncia_motivo IS NULL
          AND id NOT IN (SELECT padre FROM (SELECT producto_padre_id AS padre FROM compras_producto WHERE negocio_id = ? AND producto_padre_id IS NOT NULL) h)
          AND NOT EXISTS (SELECT 1 FROM compras_cotizacion_item ci WHERE ci.producto_id = compras_producto.id)
          AND NOT EXISTS (SELECT 1 FROM compras_veredicto v WHERE v.producto_id = compras_producto.id)
          AND NOT EXISTS (SELECT 1 FROM compras_auditoria_cotizacion a WHERE a.producto_id = compras_producto.id)`,
      [negocioId, sobrantes, negocioId],
    ) as any;
    // Con historial pero todavía sin comprar: sale de la compra sin perderlo. Sus partes salen con él (igual que al aprobar una renuncia).
    const [fuera] = await pool.query(
      `UPDATE compras_producto
          SET subestado = 'RENUNCIADO', renuncia_motivo = ?, renuncia_aprobada_por_nombre = 'Sincronización con el costeo', renuncia_aprobada_at = ?, updated_at = ?
        WHERE negocio_id = ? AND (id IN (?) OR producto_padre_id IN (?)) AND subestado IN ('PENDIENTE', 'COTIZANDO') AND renuncia_motivo IS NULL`,
      [MOTIVO_FUERA_DEL_COSTEO, ahora, ahora, negocioId, sobrantes, sobrantes],
    ) as any;
    const [quedan] = await pool.query(
      `SELECT COUNT(*) AS n FROM compras_producto WHERE negocio_id = ? AND id IN (?) AND subestado NOT IN ('RENUNCIADO', 'NO_ADJUDICADA')`,
      [negocioId, sobrantes],
    ) as any;
    retirados = Number(borrados?.affectedRows || 0) + Number(fuera?.affectedRows || 0);
    conservados = Number((quedan as any[])[0]?.n || 0);
    // Igual que renunciar a mano: cambió el alcance de la compra, la aprobación ya dada no vale (§10.5; decisión del dueño 5-nov-2026).
    if (retirados > 0) await invalidarAprobacionesCompras(negocioId, 'Se sacaron del costeo productos de la compra.');
  }

  // Una línea nueva (o recién traída del costeo) que el acta dio a otro proveedor entra ya atenuada.
  await aplicarAdjudicacionPorLinea(negocioId).catch(e => console.error('[compras] adjudicación por línea:', String(e).slice(0, 200)));

  return { actualizados, agregados: aInsertar.length, retirados, conservados };
}

/** Lee el Costeo digital del negocio (mismo origen que Viabilidad/Anexo Económico) y lo aplana a
 *  filas producto por producto, con la línea REAL de cada una (`lineaPublicada`). [] si el negocio
 *  todavía no tiene costeo cargado en el editor. */
async function filasProductoDelCosteo(licitacionCodigo: string): Promise<import('@/app/lib/motor-comercial').FilaCosteo[]> {
  const { editorAFilasCosteo, MARGEN_VENTA_DEFECTO } = await import('@/app/lib/costeo-editor');
  const [negRows] = await pool.query(
    `SELECT id FROM negocios WHERE licitacion_codigo = ? AND activo = TRUE ORDER BY id DESC LIMIT 1`, [licitacionCodigo],
  ) as any;
  const negocioId = (negRows as any[])[0]?.id;
  if (!negocioId) return [];
  const [rows] = await pool.query(`SELECT modalidad, datos_json FROM negocio_costeo_editor WHERE negocio_id = ? LIMIT 1`, [negocioId]) as any;
  const row = (rows as any[])[0];
  if (!row) return [];
  try {
    const datos = typeof row.datos_json === 'string' ? JSON.parse(row.datos_json) : row.datos_json;
    const grupos = (datos?.grupos || []).map((g: any) => ({ ...g, ofertamos: g.ofertamos !== false }));
    return editorAFilasCosteo({ modalidad: row.modalidad, margenVenta: Number(datos?.margenVenta) || MARGEN_VENTA_DEFECTO, grupos });
  } catch {
    return [];
  }
}

/** ¿Ya está aplicada migration-177 (compras_producto.es_servicio)? Se consulta una vez: en un entorno viejo la lista de productos carga igual. */
let columnaServicio: Promise<boolean> | null = null;
export function hayColumnaServicio(): Promise<boolean> {
  columnaServicio ??= pool.query(`SHOW COLUMNS FROM compras_producto LIKE 'es_servicio'`)
    .then(([r]) => (r as any[]).length > 0).catch(() => { columnaServicio = null; return false; });
  return columnaServicio;
}

/** ¿Ya está aplicada migration-181 (compras_producto.servicio_tipo)? Sin ella todo funciona y los servicios se tratan como fletes. */
let columnaServicioTipo: Promise<boolean> | null = null;
export function hayColumnaServicioTipo(): Promise<boolean> {
  columnaServicioTipo ??= pool.query(`SHOW COLUMNS FROM compras_producto LIKE 'servicio_tipo'`)
    .then(([r]) => (r as any[]).length > 0).catch(() => { columnaServicioTipo = null; return false; });
  return columnaServicioTipo;
}

/** ¿Ya está aplicada migration-179 (cantidad a comprar con observación)? Igual que hayColumnaServicio: sin ella todo funciona como antes. */
let columnaCantidadCompra: Promise<boolean> | null = null;
export function hayColumnaCantidadCompra(): Promise<boolean> {
  columnaCantidadCompra ??= pool.query(`SHOW COLUMNS FROM compras_producto LIKE 'cantidad_motivo'`)
    .then(([r]) => (r as any[]).length > 0).catch(() => { columnaCantidadCompra = null; return false; });
  return columnaCantidadCompra;
}

export async function listarProductosCompra(negocioId: number): Promise<ProductoCompra[]> {
  const [conServicio, conCantidad, conTipo] = await Promise.all([hayColumnaServicio(), hayColumnaCantidadCompra(), hayColumnaServicioTipo()]);
  const colServicio = `${conServicio ? 'es_servicio' : '0 AS es_servicio'}, ${conTipo ? 'servicio_tipo' : 'NULL AS servicio_tipo'}`;
  const colCantidad = conCantidad
    ? `cantidad_costeo, cantidad_motivo, cantidad_cambiada_por_nombre, DATE_FORMAT(cantidad_cambiada_at, '%Y-%m-%d %H:%i:%s') AS cantidad_cambiada_at`
    : 'NULL AS cantidad_costeo, NULL AS cantidad_motivo, NULL AS cantidad_cambiada_por_nombre, NULL AS cantidad_cambiada_at';
  const [rows] = await pool.query(
    `SELECT id, negocio_id, correlativo, producto_padre_id, ${colServicio}, descripcion, cantidad, ${colCantidad}, unidad, monto_unitario, subestado,
            renuncia_motivo, renuncia_propuesta_por_nombre, DATE_FORMAT(renuncia_propuesta_at, '%Y-%m-%d %H:%i:%s') AS renuncia_propuesta_at,
            renuncia_aprobada_por_nombre, DATE_FORMAT(renuncia_aprobada_at, '%Y-%m-%d %H:%i:%s') AS renuncia_aprobada_at
       FROM compras_producto WHERE negocio_id = ? ORDER BY correlativo IS NULL, correlativo, id`,
    [negocioId],
  ) as any;
  return (rows as any[]).map(r => ({
    id: r.id, negocioId: r.negocio_id, correlativo: r.correlativo, descripcion: r.descripcion,
    cantidad: r.cantidad == null ? null : Number(r.cantidad), unidad: r.unidad,
    montoUnitario: r.monto_unitario == null ? null : Number(r.monto_unitario),
    subestado: r.subestado, productoPadreId: r.producto_padre_id ?? null, esServicio: !!r.es_servicio,
    servicioTipo: r.es_servicio && (r.servicio_tipo === 'FLETE' || r.servicio_tipo === 'ADICIONAL' || r.servicio_tipo === 'COMBUSTIBLE') ? r.servicio_tipo : null, renunciaMotivo: r.renuncia_motivo,
    renunciaPropuestaPorNombre: r.renuncia_propuesta_por_nombre, renunciaPropuestaAt: r.renuncia_propuesta_at,
    renunciaAprobadaPorNombre: r.renuncia_aprobada_por_nombre, renunciaAprobadaAt: r.renuncia_aprobada_at,
    cantidadCosteo: r.cantidad_costeo == null ? null : Number(r.cantidad_costeo), cantidadMotivo: r.cantidad_motivo ?? null,
    cantidadCambiadaPorNombre: r.cantidad_cambiada_por_nombre ?? null, cantidadCambiadaAt: r.cantidad_cambiada_at ?? null,
  }));
}

/** Cambia la CANTIDAD A COMPRAR de un producto sin tocar el costeo (migration-179): el costeo dice 30 y se compran 20.
 *  La observación es obligatoria y queda a la vista en Compara precios y en la aprobación. Volver a la cantidad del costeo
 *  borra el cambio. Ajusta el escenario elegido (subtotal del producto y costo total, el flete no cambia) para que el
 *  cuadro y el monto a aprobar cuadren, y anula las aprobaciones ya dadas (se aprobó otra cantidad). */
export async function cambiarCantidadCompra(
  productoId: number, cantidadNueva: number, motivo: string, actorId: number, actorNombre: string | null,
): Promise<void> {
  if (!(await hayColumnaCantidadCompra())) throw new Error('Falta aplicar migration-179 (cantidad a comprar) en la base de datos.');
  if (!Number.isFinite(cantidadNueva) || cantidadNueva <= 0) throw new Error('La cantidad tiene que ser mayor que cero.');
  const [rows] = await pool.query(
    `SELECT cp.negocio_id, cp.descripcion, cp.cantidad, cp.cantidad_costeo, cp.cantidad_motivo, cp.unidad, cp.subestado, n.licitacion_codigo
       FROM compras_producto cp JOIN negocios n ON n.id = cp.negocio_id WHERE cp.id = ?`, [productoId],
  ) as any;
  const p = (rows as any[])[0];
  if (!p) throw new Error('Producto no encontrado.');
  if (['RENUNCIADO', 'NO_ADJUDICADA'].includes(p.subestado)) throw new Error('Este producto ya no está en la compra.');
  const anterior = p.cantidad == null ? null : Number(p.cantidad);
  const delCosteo = p.cantidad_motivo != null ? (p.cantidad_costeo == null ? null : Number(p.cantidad_costeo)) : anterior;
  const vuelveAlCosteo = delCosteo != null && cantidadNueva === delCosteo;
  const obs = String(motivo || '').trim().slice(0, 500);
  if (!vuelveAlCosteo && !obs) throw new Error('Escribe la observación: por qué se compra una cantidad distinta a la del costeo.');
  if (cantidadNueva === anterior && (vuelveAlCosteo ? p.cantidad_motivo == null : obs === p.cantidad_motivo)) return;

  const ahora = ahoraChileSQL();
  await pool.query(
    `UPDATE compras_producto SET cantidad = ?, cantidad_costeo = ?, cantidad_motivo = ?, cantidad_cambiada_por = ?, cantidad_cambiada_por_nombre = ?,
            cantidad_cambiada_at = ?, updated_at = ? WHERE id = ?`,
    vuelveAlCosteo
      ? [cantidadNueva, null, null, null, null, null, ahora, productoId]
      : [cantidadNueva, delCosteo, obs, actorId, actorNombre, ahora, ahora, productoId],
  );

  if (cantidadNueva !== anterior) {
    // El escenario elegido guarda subtotal por producto y costo total: se corrige solo la diferencia de este producto.
    const [esc] = await pool.query(`SELECT id, detalle_json, costo_total FROM compras_escenario WHERE negocio_id = ? AND elegido = 1`, [p.negocio_id]) as any;
    for (const e of esc as any[]) {
      let detalle: any = null;
      try { detalle = typeof e.detalle_json === 'string' ? JSON.parse(e.detalle_json) : e.detalle_json; } catch { continue; }
      const item = (detalle?.porProducto as any[] | undefined)?.find(x => x.productoId === productoId);
      if (!item || item.precioUnitario == null) continue;
      const subtotalNuevo = Number(item.precioUnitario) * cantidadNueva;
      const delta = subtotalNuevo - Number(item.subtotal || 0);
      item.cantidad = cantidadNueva; item.subtotal = subtotalNuevo;
      await pool.query(`UPDATE compras_escenario SET detalle_json = ?, costo_total = ? WHERE id = ?`, [JSON.stringify(detalle), Number(e.costo_total) + delta, e.id]);
    }
    await invalidarAprobacionesCompras(p.negocio_id, `Cambió la cantidad a comprar de "${p.descripcion}".`);
  }

  const un = p.unidad ? ` ${p.unidad}` : '';
  await registrarEvento({
    tipo: 'COMPRAS_CANTIDAD_CAMBIADA', licitacionCodigo: p.licitacion_codigo, actorId, actorNombre,
    mensaje: vuelveAlCosteo
      ? `La cantidad a comprar de "${p.descripcion}" volvió a la del costeo (${cantidadNueva}${un}).`
      : `Cantidad a comprar de "${p.descripcion}": ${anterior ?? '—'} → ${cantidadNueva}${un} (costeo: ${delCosteo ?? '—'}). Observación: ${obs}`,
    metadata: { negocio_id: p.negocio_id, producto_id: productoId, anterior, nueva: cantidadNueva, costeo: delCosteo, motivo: vuelveAlCosteo ? null : obs },
  });
}

// NO_ADJUDICADA no está acá a propósito: es un hecho del acta de MP que solo aplica
// aplicarAdjudicacionPorLinea; nadie lo pone ni lo saca a mano.
const SUBESTADOS_VALIDOS: SubestadoProducto[] = ['PENDIENTE', 'COTIZANDO', 'COMPRADO', 'EN_BODEGA', 'LISTO_ENTREGA', 'ENTREGADO', 'RENUNCIADO'];

export async function cambiarSubestadoProducto(productoId: number, subestado: SubestadoProducto): Promise<void> {
  if (!SUBESTADOS_VALIDOS.includes(subestado)) throw new Error(`Subestado inválido: ${subestado}`);
  const [r] = await pool.query(
    `UPDATE compras_producto SET subestado = ?, updated_at = ? WHERE id = ? AND subestado NOT IN ('RENUNCIADO', 'NO_ADJUDICADA')`,
    [subestado, ahoraChileSQL(), productoId],
  ) as any;
  if (!r?.affectedRows) throw new Error('Producto no encontrado, renunciado o no adjudicado (no admite cambio de estado).');
}

/** Propone renunciar a una línea (§14.5): "las circunstancias las plantea el encargado de compras,
 *  la aprueba el jefe de ventas". Queda PROPUESTA hasta que alguien con permiso de aprobación la
 *  confirme — no sale del cómputo de cobertura hasta ese momento. */
export async function proponerRenunciaLinea(
  productoId: number, motivo: string, actorId: number, actorNombre: string | null,
): Promise<void> {
  const ahora = ahoraChileSQL();
  const [r] = await pool.query(
    `UPDATE compras_producto
        SET renuncia_motivo = ?, renuncia_propuesta_por = ?, renuncia_propuesta_por_nombre = ?, renuncia_propuesta_at = ?,
            renuncia_aprobada_por = NULL, renuncia_aprobada_por_nombre = NULL, renuncia_aprobada_at = NULL
      WHERE id = ? AND subestado NOT IN ('RENUNCIADO', 'NO_ADJUDICADA')`,
    [motivo, actorId, actorNombre, ahora, productoId],
  ) as any;
  if (!r?.affectedRows) throw new Error('Producto no encontrado, ya renunciado o no adjudicado.');

  const [prodRows] = await pool.query(
    `SELECT cp.negocio_id, cp.descripcion, n.licitacion_codigo FROM compras_producto cp
       JOIN negocios n ON n.id = cp.negocio_id WHERE cp.id = ?`, [productoId],
  ) as any;
  const prod = (prodRows as any[])[0];
  if (prod) {
    await registrarEvento({
      tipo: 'COMPRAS_RENUNCIA_PROPUESTA', licitacionCodigo: prod.licitacion_codigo, actorId, actorNombre,
      mensaje: `Se propuso renunciar a la línea "${prod.descripcion}": ${motivo}. Pendiente de aprobación del jefe de ventas (spec §14.5).`,
      metadata: { negocio_id: prod.negocio_id, producto_id: productoId },
    });
  }
}

export async function aprobarRenunciaLinea(productoId: number, actorId: number, actorNombre: string | null): Promise<void> {
  const ahora = ahoraChileSQL();
  const [r] = await pool.query(
    `UPDATE compras_producto
        SET subestado = 'RENUNCIADO', renuncia_aprobada_por = ?, renuncia_aprobada_por_nombre = ?, renuncia_aprobada_at = ?, updated_at = ?
      WHERE id = ? AND renuncia_motivo IS NOT NULL AND subestado NOT IN ('RENUNCIADO', 'NO_ADJUDICADA')`,
    [actorId, actorNombre, ahora, ahora, productoId],
  ) as any;
  if (!r?.affectedRows) throw new Error('No hay renuncia propuesta pendiente para este producto.');
  // Sus partes que se compran aparte (los pernos de la butaca) salen con él: sin el producto no tienen para qué comprarse.
  await pool.query(
    `UPDATE compras_producto
        SET subestado = 'RENUNCIADO', renuncia_motivo = COALESCE(renuncia_motivo, 'Se renunció al producto del que es parte'),
            renuncia_aprobada_por = ?, renuncia_aprobada_por_nombre = ?, renuncia_aprobada_at = ?, updated_at = ?
      WHERE producto_padre_id = ? AND subestado NOT IN ('RENUNCIADO', 'NO_ADJUDICADA')`,
    [actorId, actorNombre, ahora, ahora, productoId],
  );

  // Renunciar una línea cambia el alcance de la compra — invalida cualquier aprobación ya dada (§10.5).
  const [prodRows] = await pool.query(
    `SELECT cp.negocio_id, cp.descripcion, n.licitacion_codigo FROM compras_producto cp
       JOIN negocios n ON n.id = cp.negocio_id WHERE cp.id = ?`, [productoId],
  ) as any;
  const prod = (prodRows as any[])[0];
  if (prod) {
    await invalidarAprobacionesCompras(prod.negocio_id, 'Se renunció a una línea del proyecto.');
    await registrarEvento({
      tipo: 'COMPRAS_RENUNCIA_APROBADA', licitacionCodigo: prod.licitacion_codigo, actorId, actorNombre,
      mensaje: `Se aprobó la renuncia a la línea "${prod.descripcion}". Formalizar por correo con el cliente (spec §14.5).`,
      metadata: { negocio_id: prod.negocio_id, producto_id: productoId },
    });
  }
}

/** PARTE QUE SE COMPRA APARTE (migration-163, pedido del 21-oct-2026, compra 1090): la fila del costeo es «Butaca … incluye pernos de
 *  fijación», pero la butaca se compra a un proveedor y los pernos a otro. La parte es un producto más de Compras (se cotiza, se compra
 *  directo, se aprueba, lleva SKU/OC y se entrega) colgado del suyo: hereda su línea (así el acta la deja fuera junto con él), no tiene
 *  precio de venta (lo que paga el cliente sigue en el producto) y no se empareja con el costeo. Cambia el alcance de la compra (§10.5). */
export async function crearParteProducto(
  productoPadreId: number, datos: { descripcion: string; cantidad: number; unidad?: string | null },
  actorId: number, actorNombre: string | null,
): Promise<number> {
  const descripcion = datos.descripcion.trim().slice(0, 500);
  if (!descripcion) throw new Error('Falta qué se compra aparte.');
  if (!Number.isFinite(datos.cantidad) || datos.cantidad <= 0) throw new Error('La cantidad debe ser mayor a cero.');
  const [rows] = await pool.query(
    `SELECT cp.negocio_id, cp.correlativo, cp.descripcion, cp.subestado, cp.producto_padre_id, n.licitacion_codigo
       FROM compras_producto cp JOIN negocios n ON n.id = cp.negocio_id WHERE cp.id = ? LIMIT 1`, [productoPadreId],
  ) as any;
  const padre = (rows as any[])[0];
  if (!padre) throw new Error('Producto no encontrado.');
  if (padre.producto_padre_id != null) throw new Error('Una parte no puede tener partes: agrégala al producto principal.');
  if (esSubestadoFuera(padre.subestado)) throw new Error('Ese producto quedó fuera de la compra.');

  const ahora = ahoraChileSQL();
  const [r] = await pool.query(
    `INSERT INTO compras_producto (negocio_id, correlativo, producto_padre_id, descripcion, cantidad, unidad, monto_unitario, subestado, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, NULL, 'PENDIENTE', ?, ?)`,
    [padre.negocio_id, padre.correlativo, productoPadreId, descripcion, datos.cantidad, datos.unidad?.trim().slice(0, 30) || null, ahora, ahora],
  ) as any;
  await invalidarAprobacionesCompras(padre.negocio_id, 'Se agregó una parte que se compra aparte: cambió el alcance de la compra.');
  await registrarEvento({
    tipo: 'COMPRAS_PARTE_AGREGADA', licitacionCodigo: padre.licitacion_codigo, actorId, actorNombre,
    mensaje: `Se agregó «${descripcion}» (${datos.cantidad}${datos.unidad ? ` ${datos.unidad}` : ''}) para comprar aparte de «${String(padre.descripcion).slice(0, 80)}».`,
    metadata: { negocio_id: padre.negocio_id, producto_id: r.insertId, producto_padre_id: productoPadreId },
  }).catch(() => {});
  return r.insertId as number;
}

/** Quita una parte agregada por error. Solo si todavía no tiene nada colgando (cotización, compra rápida, veredicto): lo que ya se
 *  cotizó o compró es historial, y para sacarlo de la compra está «Renunciar». */
export async function eliminarParteProducto(productoId: number, actorId: number, actorNombre: string | null): Promise<void> {
  const [rows] = await pool.query(
    `SELECT cp.*, n.licitacion_codigo
       FROM compras_producto cp JOIN negocios n ON n.id = cp.negocio_id WHERE cp.id = ? LIMIT 1`, [productoId],
  ) as any;
  const p = (rows as any[])[0];
  const esServicio = !!p?.es_servicio;
  if (!p || (p.producto_padre_id == null && !esServicio)) throw new Error('Solo se puede quitar una parte o un servicio agregado en Compras.');
  const tiene = async (sql: string) => {
    try { const [x] = await pool.query(sql, [productoId]) as any; return (x as any[]).length > 0; }
    catch (e: any) { if (e?.code === 'ER_NO_SUCH_TABLE') return false; throw e; }
  };
  // Un flete (servicio) nace con su cotización, así que las cotizaciones no lo bloquean: se van con él. Lo que sí lo bloquea es una
  // compra o un veredicto, que son historial.
  // Un gasto (flete, adicional, combustible) que el jefe RECHAZÓ no se compra: se puede borrar aunque ya tuviera SKU o quedara «Comprado»
  // por una aprobación que se deshizo. (Antes el SKU o el estado lo trababan y solo quedaba «Renunciar».)
  const rechazado = esServicio && await tiene(`SELECT 1 FROM compras_compra_rapida WHERE producto_id = ? AND estado = 'RECHAZADA' LIMIT 1`);
  if (!rechazado && (!(p.subestado === 'PENDIENTE' || (esServicio && p.subestado === 'COTIZANDO'))
    || (!esServicio && await tiene(`SELECT 1 FROM compras_cotizacion_item WHERE producto_id = ? LIMIT 1`))
    || (!esServicio && await tiene(`SELECT 1 FROM compras_compra_rapida WHERE producto_id = ? LIMIT 1`))
    || (!esServicio && await tiene(`SELECT 1 FROM compras_veredicto WHERE producto_id = ? LIMIT 1`))
    || (esServicio && await tiene(`SELECT 1 FROM compras_sku WHERE producto_id = ? LIMIT 1`))))
    throw new Error(esServicio
      ? 'Este flete ya se compró o ya tiene SKU: no se puede quitar. Si ya no va, usa «Renunciar».'
      : 'Esta parte ya tiene cotizaciones o una compra: no se puede quitar. Si ya no va, usa «Renunciar».');
  if (esServicio) {
    // El veredicto de la IA y la decisión de aprobación sobre este flete eran de una compra que ya no lo incluye.
    let cotIds: number[] = [];
    try {
      const [cr] = await pool.query(`SELECT DISTINCT cotizacion_id FROM compras_cotizacion_item WHERE producto_id = ?`, [productoId]) as any;
      cotIds = (cr as any[]).map(x => Number(x.cotizacion_id)).filter(Boolean);
    } catch (e: any) { if (e?.code !== 'ER_NO_SUCH_TABLE' && e?.code !== 'ER_BAD_FIELD_ERROR') throw e; }
    for (const t of ['compras_cotizacion_item', 'compras_cotizacion_adicional', 'compras_veredicto', 'compras_aprobacion_linea', 'compras_compra_rapida', ...(rechazado ? ['compras_sku'] : [])]) {
      try { await pool.query(`DELETE FROM ${t} WHERE producto_id = ?`, [productoId]); }
      catch (e: any) { if (e?.code !== 'ER_NO_SUCH_TABLE') throw e; }
    }
    // La cotización «directa» que nació solo para este gasto queda huérfana: se va con él.
    for (const cid of cotIds) {
      try {
        const [rest] = await pool.query(`SELECT 1 FROM compras_cotizacion_item WHERE cotizacion_id = ? LIMIT 1`, [cid]) as any;
        if ((rest as any[]).length === 0) await pool.query(`DELETE FROM compras_cotizacion WHERE id = ? AND negocio_id = ?`, [cid, p.negocio_id]);
      } catch { /* si no se puede limpiar, la cotización queda sin ítems: inofensivo */ }
    }
  }
  await pool.query(`DELETE FROM compras_producto WHERE id = ?`, [productoId]);
  if (esServicio) await borrarCarga(productoId).catch(() => {});
  // Un servicio es costo, no alcance de lo vendido: quitarlo no invalida las aprobaciones.
  if (!esServicio) await invalidarAprobacionesCompras(p.negocio_id, 'Se quitó una parte que se compraba aparte: cambió el alcance de la compra.');
  else await sincronizarTareaAprobacion(p.negocio_id).catch(() => {});
  await registrarEvento({
    tipo: esServicio ? 'COMPRAS_SERVICIO_QUITADO' : 'COMPRAS_PARTE_QUITADA', licitacionCodigo: p.licitacion_codigo, actorId, actorNombre,
    mensaje: `Se quitó ${esServicio ? 'el servicio' : 'la parte'} «${String(p.descripcion).slice(0, 80)}»${esServicio ? '.' : ' que se iba a comprar aparte.'}`,
    metadata: { negocio_id: p.negocio_id, producto_id: productoId, producto_padre_id: p.producto_padre_id },
  }).catch(() => {});
}

/** SERVICIO (migration-177, pedido del 02-nov-2026, 387-55-LE26): el transporte que lleva TODA la entrega junta se compra a un proveedor
 *  con cotización, SKU y OC propios, pero no es de ninguna línea ni se vende. Es un producto más de Compras: sin línea del costeo, sin
 *  precio de venta, sin producto del que colgar (a diferencia de una «parte»), fuera de la cobertura de entrega y del acta. Su costo va al
 *  costo real como gasto. Es costo, no alcance de lo vendido: agregarlo NO invalida las aprobaciones ya dadas. */
export async function crearServicioProducto(
  negocioId: number, datos: { descripcion: string; cantidad: number; unidad?: string | null; tipo?: TipoServicio | null; combustible?: CargaCombustible | null },
  actorId: number, actorNombre: string | null,
): Promise<number> {
  const descripcion = datos.descripcion.trim().slice(0, 500);
  if (!descripcion) throw new Error('Falta qué servicio se compra (ej. Transporte y armado a la obra).');
  if (!Number.isFinite(datos.cantidad) || datos.cantidad <= 0) throw new Error('La cantidad debe ser mayor a cero.');
  if (!(await hayColumnaServicio())) throw new Error('Falta aplicar la migración de servicios (migration-177) en esta base.');
  const conTipo = await hayColumnaServicioTipo();
  if ((datos.tipo === 'ADICIONAL' || datos.tipo === 'COMBUSTIBLE') && !conTipo) throw new Error('Falta aplicar la migración 181 (node scripts/aplicar-migration-181.mjs) para los adicionales.');
  if (datos.tipo === 'COMBUSTIBLE') {
    // Se valida ANTES de crear nada: una carga sin litros o sin neto no puede llegar a la OC.
    const errorCarga = datos.combustible ? validarCarga(datos.combustible) : 'Faltan los datos de la carga de combustible.';
    if (errorCarga) throw new Error(errorCarga);
    if (!(await hayTablaCombustible())) throw new Error('Falta aplicar la migración 202 (node scripts/aplicar-migration-202.mjs) para el combustible.');
  }
  const [rows] = await pool.query(`SELECT licitacion_codigo FROM negocios WHERE id = ? LIMIT 1`, [negocioId]) as any;
  const negocio = (rows as any[])[0];
  if (!negocio) throw new Error('Negocio no encontrado.');
  const ahora = ahoraChileSQL();
  const [r] = await pool.query(
    `INSERT INTO compras_producto (negocio_id, correlativo, producto_padre_id, es_servicio, ${conTipo ? 'servicio_tipo, ' : ''}descripcion, cantidad, unidad, monto_unitario, subestado, created_at, updated_at)
     VALUES (?, NULL, NULL, 1, ${conTipo ? '?, ' : ''}?, ?, ?, NULL, 'PENDIENTE', ?, ?)`,
    [negocioId, ...(conTipo ? [datos.tipo ?? 'FLETE'] : []), descripcion, datos.cantidad, datos.unidad?.trim().slice(0, 30) || null, ahora, ahora],
  ) as any;
  if (datos.tipo === 'COMBUSTIBLE' && datos.combustible) {
    try { await guardarCarga(negocioId, r.insertId, datos.combustible); }
    catch (e) { await pool.query(`DELETE FROM compras_producto WHERE id = ?`, [r.insertId]); throw e; }   // nunca queda un servicio de combustible sin sus datos
  }
  await registrarEvento({
    tipo: 'COMPRAS_SERVICIO_AGREGADO', licitacionCodigo: negocio.licitacion_codigo, actorId, actorNombre,
    mensaje: `Se agregó ${datos.tipo === 'ADICIONAL' ? 'el adicional' : datos.tipo === 'COMBUSTIBLE' ? 'la carga de combustible' : 'el servicio'} «${descripcion}» (${datos.cantidad}${datos.unidad ? ` ${datos.unidad}` : ''}): se cotiza, lleva SKU y OC, y no se vende.`,
    metadata: { negocio_id: negocioId, producto_id: r.insertId },
  }).catch(() => {});
  return r.insertId as number;
}

// ── Compuertas de aprobación (§10) ──────────────────────────────────────────────────────────────
// "Todo cambio posterior a una aprobación la invalida y devuelve el proyecto a la bandeja" (§10.5).
// Vive acá (no en compras-aprobaciones.ts) para que tanto ese módulo como compras-auditor.ts (al
// elegir un escenario) puedan llamarla sin crear un ciclo de imports entre los tres archivos.
export async function invalidarAprobacionesCompras(negocioId: number, motivo: string, conservarLineas: number[] = []): Promise<void> {
  const ahora = ahoraChileSQL();
  await pool.query(
    `UPDATE compras_aprobacion
        SET estado = 'PENDIENTE', motivo = ?, resuelto_por = NULL, resuelto_por_nombre = NULL, resuelto_at = NULL,
            comentario_resolucion = NULL, updated_at = ?
      WHERE negocio_id = ? AND estado LIKE 'APROBADA%'`,
    [motivo, ahora, negocioId],
  );
  await sincronizarTareaAprobacion(negocioId);
  // Las decisiones por producto (aprobado/rechazado) eran sobre la compra anterior: al cambiar el escenario hay que volver a decidirlas.
  // `conservarLineas`: productos cuya compra no cambió (misma cotización) al ampliar la selección: su decisión sigue valiendo.
  await (conservarLineas.length
    ? pool.query(`DELETE FROM compras_aprobacion_linea WHERE negocio_id = ? AND producto_id NOT IN (?)`, [negocioId, conservarLineas])
    : pool.query(`DELETE FROM compras_aprobacion_linea WHERE negocio_id = ?`, [negocioId])
  ).catch(() => { /* migración 147 sin aplicar */ });
}

/** Cierra sola una tarea del catálogo cuando ocurre el hecho que ella pide (mismo criterio que `aprobar_compra`): anotar el
 *  mismo hecho dos veces dejaba la tarea «vencida» aunque la entrega ya estuviera hecha. Solo cierra (nunca reabre) y nunca pisa una ya hecha.
 *  Nunca bloquea la acción principal. */
export async function cerrarTareaDeCatalogo(negocioId: number, clave: string, actor: { id: number; nombre: string | null } | null, nota: string): Promise<void> {
  try {
    const ahora = ahoraChileSQL();
    await pool.query(
      `UPDATE compras_tarea
          SET estado = 'HECHA', cerrado_at = ?, cerrado_por = ?, cerrado_por_nombre = ?,
              nota_cierre = COALESCE(nota_cierre, ?), primer_contacto_at = COALESCE(primer_contacto_at, ?)
        WHERE negocio_id = ? AND catalogo_clave = ? AND estado <> 'HECHA'`,
      [ahora, actor?.id ?? null, actor?.nombre ?? null, nota, ahora, negocioId, clave],
    );
  } catch (e) {
    console.error(`[compras] no se pudo cerrar la tarea ${clave}:`, String(e).slice(0, 200));
  }
}

/** La tarea «Emisión de órdenes de compra a proveedores» (`emitir_oc_proveedores`) se cierra sola cuando ya hay al menos una OC emitida en
 *  Obuma y NINGUNA línea vigente sigue en Pendiente/Cotizando (todas compradas o más allá). Nadie la cerraba: la 1191 tenía 8 OC y las 21
 *  líneas «Comprado» y la tarea seguía pendiente. Solo cierra (nunca reabre). Nunca bloquea la acción principal. */
export async function sincronizarTareaOcProveedores(negocioId: number): Promise<void> {
  try {
    const [ya] = await pool.query(
      `SELECT 1 FROM compras_tarea WHERE negocio_id = ? AND catalogo_clave = 'emitir_oc_proveedores' AND estado <> 'HECHA' LIMIT 1`, [negocioId]) as any;
    if (!(ya as any[]).length) return;
    // OC vigentes: las emitidas en Obuma que no estén anuladas allá + las OC propias (Comercial MP) no anuladas + las hechas directo en
    // Obuma para esta licitación. Antes contaba solo las de Licitank, anuladas incluidas.
    const [[oc]] = await pool.query(
      `SELECT
         (SELECT COUNT(*) FROM compras_orden_compra_obuma o LEFT JOIN obuma_compras c ON c.compra_oc_id = o.obuma_compra_oc_id
           WHERE o.negocio_id = ? AND COALESCE(c.estado, '') NOT LIKE '%ANULAD%')
       + (SELECT COUNT(*) FROM compras_oc_propia WHERE negocio_id = ? AND estado <> 'ANULADA')
       + (SELECT COUNT(*) FROM obuma_compras c JOIN negocios n ON n.licitacion_codigo = c.licitacion_codigo
           WHERE n.id = ? AND COALESCE(c.estado, '') NOT LIKE '%ANULAD%'
             AND c.compra_oc_id NOT IN (SELECT obuma_compra_oc_id FROM compras_orden_compra_obuma WHERE negocio_id = ? AND obuma_compra_oc_id IS NOT NULL)) AS n`,
      [negocioId, negocioId, negocioId, negocioId]) as any;
    if (!Number(oc?.n)) return;
    const [[pend]] = await pool.query(
      `SELECT COUNT(*) AS n FROM compras_producto
        WHERE negocio_id = ? AND subestado IN ('PENDIENTE', 'COTIZANDO')`, [negocioId]) as any;
    if (Number(pend?.n)) return;
    await cerrarTareaDeCatalogo(negocioId, 'emitir_oc_proveedores', null, `Órdenes de compra emitidas a los proveedores (${Number(oc.n)}).`);
  } catch (e) {
    console.error('[compras] no se pudo sincronizar la tarea de OC a proveedores:', String(e).slice(0, 200));
  }
}

/** «costo_correcto» → «Costo correcto»: los hallazgos automáticos mostraban las claves crudas del formulario. */
function etiquetaCampo(k: string): string { const t = k.replace(/_/g, ' ').trim(); return t.charAt(0).toUpperCase() + t.slice(1); }

const NOTA_APROBACION_AUTO = 'Compra y margen aprobados por el jefe de ventas.';

/** La tarea «Aprobación de la compra y el margen» (catálogo `aprobar_compra`) ES esta acción: se cierra sola cuando las DOS compuertas
 *  están aprobadas (con o sin cambios) y se reabre si una se deshace o se invalida. Sin esto la tarea quedaba «vencida» aunque el jefe
 *  ya hubiera aprobado, y el banner de «siguiente paso» seguía mandando a una tarea ya resuelta. Solo reabre la que cerró ella misma.
 *  Nunca bloquea la acción principal. */
export async function sincronizarTareaAprobacion(negocioId: number, actor?: { id: number; nombre: string | null }): Promise<void> {
  try {
    const [rows] = await pool.query(`SELECT tipo, estado FROM compras_aprobacion WHERE negocio_id = ?`, [negocioId]) as any;
    const aprobada = (tipo: string) => (rows as any[]).some(r => r.tipo === tipo && String(r.estado).startsWith('APROBADA'));
    if (aprobada('COMPRA') && aprobada('MARGEN')) {
      const ahora = ahoraChileSQL();
      await pool.query(
        `UPDATE compras_tarea
            SET estado = 'HECHA', cerrado_at = ?, cerrado_por = ?, cerrado_por_nombre = ?,
                nota_cierre = COALESCE(nota_cierre, ?), primer_contacto_at = COALESCE(primer_contacto_at, ?)
          WHERE negocio_id = ? AND catalogo_clave = 'aprobar_compra' AND estado <> 'HECHA'`,
        [ahora, actor?.id ?? null, actor?.nombre ?? null, NOTA_APROBACION_AUTO, ahora, negocioId],
      );
    } else {
      await pool.query(
        `UPDATE compras_tarea
            SET estado = 'PENDIENTE', cerrado_at = NULL, cerrado_por = NULL, cerrado_por_nombre = NULL, nota_cierre = NULL
          WHERE negocio_id = ? AND catalogo_clave = 'aprobar_compra' AND estado = 'HECHA' AND nota_cierre = ?`,
        [negocioId, NOTA_APROBACION_AUTO],
      );
    }
  } catch (e) {
    console.error('[compras] no se pudo sincronizar la tarea de aprobación:', String(e).slice(0, 200));
  }
}

export interface CoberturaProyecto { total: number; listos: number; renunciados: number; noAdjudicadas: number; cobertura: boolean }

/** Cobertura total o nada (§14.2): las líneas RENUNCIADAS (§14.5) y las NO ADJUDICADAS (el acta de MP
 *  se las dio a otro proveedor) salen del cómputo; de las que quedan, TODAS deben estar en ENTREGADO
 *  para que el proyecto sea entregable. */
export async function coberturaProyecto(negocioId: number): Promise<CoberturaProyecto> {
  // Un servicio (flete, armado) no es algo que se entregue al cliente: no cuenta para la cobertura.
  const productos = (await listarProductosCompra(negocioId)).filter(p => !p.esServicio);
  const vigentes = productos.filter(p => !esSubestadoFuera(p.subestado));
  const listos = vigentes.filter(p => p.subestado === 'ENTREGADO').length;
  const noAdjudicadas = productos.filter(p => p.subestado === 'NO_ADJUDICADA').length;
  return {
    total: vigentes.length, listos, renunciados: productos.length - vigentes.length - noAdjudicadas, noAdjudicadas,
    cobertura: vigentes.length > 0 && listos === vigentes.length,
  };
}

export interface ResultadoAdjudicacionPorLinea extends DecisionNoAdjudicadas {
  /** Quién se llevó cada línea que no ganamos (para rotularla en pantalla). */
  perdidas: Array<{ correlativo: number; proveedor: string | null; montoUnitario: number | null }>;
  /** Las líneas que el acta nos adjudicó (para el detalle del "Precio de venta ganado"). */
  ganadas: Array<{ correlativo: number | null; producto: string | null; descripcion: string | null; cantidad: number | null; unidad: string | null; montoUnitario: number | null }>;
  /** Precio unitario adjudicado en el acta, por id de producto (solo los reconocidos sin duda). */
  precioActa?: Record<number, number>;
}

/** Cruza "Productos y cobertura" con el acta de MP y deja NO_ADJUDICADA lo que ofertamos y no ganamos.
 *  Solo licitaciones por línea con adjudicación parcial (ver compras-no-adjudicadas.ts). Lee el acta
 *  SOLO desde la caché (nunca golpea MP) y es idempotente: se puede llamar en cada carga. Si algo
 *  falla o falta el acta, no toca nada. */
export async function aplicarAdjudicacionPorLinea(negocioId: number): Promise<ResultadoAdjudicacionPorLinea> {
  const sinCambios: ResultadoAdjudicacionPorLinea = { marcar: [], restaurar: [], conflictos: [], omitido: 'sin acta', revisarAMano: null, perdidas: [], ganadas: [] };
  // Los productos se leen a la par del acta (antes esperaban a que llegara: un viaje más a la base en cada carga, 22-oct-2026).
  const productosP = listarProductosCompra(negocioId);
  productosP.catch(() => {});   // si se sale antes (sin acta), que su error no quede suelto
  const [negRows] = await pool.query(`SELECT licitacion_codigo FROM negocios WHERE id = ? LIMIT 1`, [negocioId]) as any;
  const codigo = (negRows as any[])[0]?.licitacion_codigo;
  if (!codigo) return sinCambios;

  const { obtenerAdjudicacion } = await import('@/app/lib/adjudicacion');
  const acta = await obtenerAdjudicacion(codigo, { sinRed: true, clienteId: 1 }).catch(() => null);
  if (!acta) return sinCambios;

  const lineas = acta.lineasAdjudicadas || [];
  const productos = await productosP;
  // Misma detección que la venta (compras-lineas-ganadas): el acta pasa a la numeración del costeo antes de marcar productos.
  const { lineas: lineasCosteo, venta } = await actaSegunCosteo(negocioId, codigo, lineas).catch(e => { console.error('[compras] líneas ganadas del costeo:', String(e).slice(0, 150)); return { lineas, venta: null }; });
  // Las partes que se compran aparte repiten la línea de su producto: se deciden con él (si no, su correlativo repetido impedía cruzar).
  const d = decidirNoAdjudicadas(productos.filter(p => p.productoPadreId == null && !p.esServicio).map(p => ({ id: p.id, correlativo: p.correlativo, subestado: p.subestado })), lineasCosteo, acta.esAdjudicada, venta);
  const partesDe = (ids: number[]) => productos.filter(p => p.productoPadreId != null && ids.includes(p.productoPadreId)).map(p => p.id);
  d.marcar.push(...partesDe(d.marcar).filter(id => ['PENDIENTE', 'COTIZANDO'].includes(productos.find(p => p.id === id)!.subestado)));
  d.restaurar.push(...partesDe(d.restaurar).filter(id => productos.find(p => p.id === id)!.subestado === 'NO_ADJUDICADA'));

  const ahora = ahoraChileSQL();
  if (d.marcar.length) {
    // La condición de estado se repite en el UPDATE: si entre la lectura y la escritura alguien marcó
    // la línea como COMPRADO, esa fila no se toca.
    await pool.query(
      `UPDATE compras_producto SET subestado = 'NO_ADJUDICADA', updated_at = ?
        WHERE negocio_id = ? AND id IN (${d.marcar.map(() => '?').join(',')}) AND subestado IN ('PENDIENTE', 'COTIZANDO')`,
      [ahora, negocioId, ...d.marcar],
    );
    // Cambia el alcance de la compra: cualquier aprobación ya dada se revisa de nuevo (§10.5).
    await invalidarAprobacionesCompras(negocioId, 'Una línea ofertada no fue adjudicada: cambió el alcance de la compra.');
    await registrarEvento({
      tipo: 'COMPRAS_LINEA_NO_ADJUDICADA', licitacionCodigo: codigo, actorId: null, actorNombre: 'Sistema',
      mensaje: `El acta de MP no nos adjudicó ${d.marcar.length} línea(s) ofertada(s): salen de la cobertura y de las listas de trabajo (se conservan atenuadas).`,
      metadata: { negocio_id: negocioId, producto_ids: d.marcar },
    }).catch(() => {});
  }
  if (d.restaurar.length) {
    await pool.query(
      `UPDATE compras_producto SET subestado = 'PENDIENTE', updated_at = ?
        WHERE negocio_id = ? AND id IN (${d.restaurar.map(() => '?').join(',')}) AND subestado = 'NO_ADJUDICADA'`,
      [ahora, negocioId, ...d.restaurar],
    );
    await invalidarAprobacionesCompras(negocioId, 'El acta corrigió la adjudicación: una línea vuelve a ser nuestra.');
  }

  const perdidas = lineasCosteo
    .filter(l => l.correlativo != null && !l.esNuestra && String(l.rutProveedor || '').trim())
    .map(l => ({ correlativo: Number(l.correlativo), proveedor: l.proveedor ?? null, montoUnitario: l.montoUnitario ?? null }));
  const ganadas = lineas.filter(l => l.esNuestra).map(l => ({
    correlativo: l.correlativo ?? null, producto: l.producto ?? null,
    // La descripción de MP trae viñetas y saltos de línea: solo la primera línea, para el listado.
    descripcion: l.descripcion ? String(l.descripcion).split(/[\r\n]/)[0].trim().slice(0, 200) : null,
    cantidad: l.cantidad ?? null, unidad: l.unidad ?? null, montoUnitario: l.montoUnitario ?? null,
  }));
  // Precio al que de verdad se ganó cada producto (el del acta), cuando su línea es UNA sola y la cantidad coincide.
  const precioActa: Record<number, number> = {};
  for (const p of productos) {
    if (p.productoPadreId != null || p.esServicio || p.correlativo == null) continue;
    // Varios productos en la misma línea (acta global): el monto del acta es del conjunto, no el precio de cada uno (727202-72-LP26).
    if (productos.some(o => o.id !== p.id && o.productoPadreId == null && !o.esServicio && o.correlativo === p.correlativo)) continue;
    const l = lineasCosteo.find(x => Number(x.correlativo) === Number(p.correlativo));
    if (l?.esNuestra && Number(l.montoUnitario) > 0 && Number(l.cantidad) === Number(p.cantidad)) precioActa[p.id] = Number(l.montoUnitario);
  }
  return { ...d, perdidas, ganadas, precioActa };
}

async function actaSegunCosteo<T extends LineaDeActa>(negocioId: number, codigo: string, acta: T[]) {
  const { cargarEstadoCosteo } = await import('@/app/lib/auditor-compras');
  const { ganadasDeNegocio, lineasManuales } = await import('@/app/lib/compras-lineas-ganadas');
  const estado = await cargarEstadoCosteo(negocioId);
  if (!estado) return { lineas: acta, venta: null };
  const [[fila], manuales] = await Promise.all([
    pool.query(`SELECT n.cliente_id, ca.oc_total_neto FROM negocios n LEFT JOIN compras_asignacion ca ON ca.negocio_id = n.id WHERE n.id = ? LIMIT 1`, [negocioId]).then(([r]: any) => r as any[]),
    lineasManuales([negocioId]),
  ]);
  const decision = await ganadasDeNegocio({
    codigo, clienteId: Number(fila?.cliente_id ?? 1), estado, ocNeto: Number(fila?.oc_total_neto) || null,
    manual: manuales.get(negocioId) ?? null, siempreActa: true,
  });
  return {
    lineas: decision ? actaEnNumeracionDelCosteo(acta, decision) : acta,
    // Con adjudicación global se muestra todo: solo un costeo por línea puede descartar productos por la decisión de la venta.
    venta: estado.modalidad === 'por_linea' ? decision : null,
  };
}

// ── Contadores por pestaña (UI, sep-2026) ───────────────────────────────────────────────────────
// La pantalla se reordenó en 5 pestañas por etapa (ver ComprasSection.tsx) para no apilar 12
// tarjetas — pero eso escondió información: antes de entrar a "Entrega y Cierre" no había forma de
// saber si había una incidencia abierta esperando. Este resumen es SOLO para pintar un número en
// cada pestaña ("2 tareas vencidas", "1 incidencia abierta") — nunca decide nada, y cada conteo se
// obtiene con su propia consulta liviana envuelta en try/catch: si una tabla no existe todavía o
// una consulta falla, ese contador queda en 0 en vez de romper toda la pantalla.
export interface ResumenFasesCompras {
  tareas: { vencidas: number };
  // Auditoría 07-oct-2026: el stepper pintaba ✓ en «Costeo» y «Aprobación» sin que nadie hubiera elegido compra ni aprobado nada
  // (bastaba con "no hay aprobaciones PENDIENTES"). Ahora se sabe si de verdad ocurrió.
  costeo: { productosSinCotizacion: number; escenarioElegido: boolean };
  aprobacion: { compuertasPendientes: number; compraAprobada: boolean; margenAprobado: boolean; compraRechazada?: boolean; margenRechazado?: boolean };
  compra: { hitosAdminPendientes: number | null }; // null = Compuerta 1 no aprobada, no aplica todavía
  entrega: { incidenciasAbiertas: number; resultadoCerrado: boolean };
}

async function contarProductosSinCotizacion(negocioId: number): Promise<number> {
  try {
    const [[r]]: any = await pool.query(
      `SELECT COUNT(*) n FROM compras_producto p
        WHERE p.negocio_id = ? AND p.subestado NOT IN ('RENUNCIADO', 'NO_ADJUDICADA')
          AND NOT EXISTS (
            SELECT 1 FROM compras_cotizacion_item ci
              JOIN compras_cotizacion c ON c.id = ci.cotizacion_id
             WHERE c.negocio_id = p.negocio_id AND ci.producto_id = p.id AND ci.cumple != 'NO_ES_EL_PRODUCTO'
          )`,
      [negocioId],
    );
    return Number(r?.n || 0);
  } catch { return 0; }
}

/** Negocios con la COMPRA ya aprobada (compra directa o cuadro de compra): desde ahí trabaja el perfil Auditor de Compras. Con `negocioId`, solo ese. */
export async function negociosConCompraAprobada(negocioId?: number): Promise<Set<number>> {
  const filtro = negocioId != null ? ' AND negocio_id = ?' : '';
  const args = negocioId != null ? [negocioId] : [];
  // Dos vías de aprobar: el cuadro de compra (compras_aprobacion) y la compra directa/rápida (compras_compra_rapida, salta la compuerta 1).
  const [[cuadro], rapida] = await Promise.all([
    pool.query(`SELECT DISTINCT negocio_id FROM compras_aprobacion WHERE tipo = 'COMPRA' AND estado LIKE 'APROBADA%'${filtro}`, args) as Promise<any>,
    (pool.query(`SELECT DISTINCT negocio_id FROM compras_compra_rapida WHERE estado = 'APROBADA'${filtro}`, args) as Promise<any>).catch(() => [[]]),
  ]);
  return new Set([...(cuadro as any[]), ...(rapida[0] as any[])].map(r => Number(r.negocio_id)));
}

/** Auditor de Compras "acotado": tiene `compras_auditor` y ningún permiso amplio de Compras (esos ven todo, como siempre). */
export function esAuditorAcotado(p: Record<string, boolean | undefined>): boolean {
  return !!p.compras_auditor && !(p.compras_todo || p.compras || p.aprobar_comercial);
}

async function estadoDelFlujo(negocioId: number): Promise<{ escenarioElegido: boolean; compraAprobada: boolean; margenAprobado: boolean; compraRechazada: boolean; margenRechazado: boolean }> {
  try {
    const [[[e]], [aprs]]: any = await Promise.all([
      pool.query(`SELECT COUNT(*) n FROM compras_escenario WHERE negocio_id = ? AND elegido = 1`, [negocioId]),
      pool.query(`SELECT tipo, estado FROM compras_aprobacion WHERE negocio_id = ?`, [negocioId]),
    ]);
    const ok = (tipo: string) => (aprs as any[]).some(a => a.tipo === tipo && String(a.estado).startsWith('APROBADA'));
    const rech = (tipo: string) => (aprs as any[]).some(a => a.tipo === tipo && a.estado === 'RECHAZADA');
    return { escenarioElegido: Number(e?.n || 0) > 0, compraAprobada: ok('COMPRA'), margenAprobado: ok('MARGEN'), compraRechazada: rech('COMPRA'), margenRechazado: rech('MARGEN') };
  } catch { return { escenarioElegido: false, compraAprobada: false, margenAprobado: false, compraRechazada: false, margenRechazado: false }; }
}

async function contarCompuertasPendientes(negocioId: number): Promise<number> {
  try {
    const [[r]]: any = await pool.query(
      `SELECT COUNT(*) n FROM compras_aprobacion WHERE negocio_id = ? AND estado = 'PENDIENTE'`,
      [negocioId],
    );
    return Number(r?.n || 0);
  } catch { return 0; }
}

/** null si la Compuerta 1 (compra) todavía no está aprobada — §11.2 dice que estos hitos son
 *  "tareas paralelas AL APROBARSE la compra", así que antes de eso el contador no aplica (mismo
 *  criterio que ya usa RepartoAdminCard.tsx para decidir si se muestra). */
async function contarHitosAdminPendientes(negocioId: number): Promise<number | null> {
  try {
    // Todo se lee a la vez (antes eran 5 viajes en serie a la base, 22-oct-2026); si la compra no está aprobada se descarta.
    // Desde el 21-oct-2026 (migration-157) lo pendiente es: el proyecto de Obuma sin vincular y cada
    // OC sin pago total/saldo registrado. La factura llega sola desde Obuma y la provisión de fondos
    // se quitó; pago y anticipo únicos por negocio ya no se usan (eran uno para todas las OC).
    // "No aplica" es una resolución tan válida como marcarlo hecho (bug real del 17-sep-2026).
    const [[[apr]], [[r]], [[noAplica]], ocs, pagos, [gastosOc]]: any = await Promise.all([
      pool.query(`SELECT estado FROM compras_aprobacion WHERE negocio_id = ? AND tipo = 'COMPRA' LIMIT 1`, [negocioId]),
      pool.query(`SELECT carpeta_proyecto_creada_at FROM compras_reparto_administrativo WHERE negocio_id = ?`, [negocioId]),
      pool.query(`SELECT COUNT(*) n FROM compras_reparto_respaldo WHERE negocio_id = ? AND hito = 'carpetaProyectoCreada' AND estado = 'NO_APLICA'`, [negocioId]),
      ocsConFacturas(negocioId),
      listarPagosOc(negocioId),
      // OC que ya se anotaron como «gasto extra» (combustible, flete…): no se pagan por «Pagos por OC», no cuentan como pendientes.
      pool.query(`SELECT DISTINCT oc_obuma_folio FROM compras_gasto WHERE negocio_id = ? AND oc_obuma_folio IS NOT NULL AND oc_obuma_folio <> ''`, [negocioId]),
    ]);
    if (!apr || !String(apr.estado).startsWith('APROBADA')) return null;
    const carpetaPendiente = !r?.carpeta_proyecto_creada_at && !Number(noAplica?.n) ? 1 : 0;
    const comoGasto = new Set((gastosOc as any[]).map(g => String(g.oc_obuma_folio)));
    return carpetaPendiente + ocs.filter((o: any) => !comoGasto.has(String(o.folio)) && !ocPagada(pagos, o) &&!ocSoloFacturasAnuladas(o)).length;
  } catch { return null; }
}

async function contarIncidenciasAbiertas(negocioId: number): Promise<number> {
  try {
    const [[r]]: any = await pool.query(
      `SELECT COUNT(*) n FROM compras_incidencia WHERE negocio_id = ? AND estado = 'ABIERTA'`,
      [negocioId],
    );
    return Number(r?.n || 0);
  } catch { return 0; }
}

/** true solo con el resultado cerrado y completo: es lo que da por terminado el paso «Entrega y cierre». */
async function resultadoCerradoCompleto(negocioId: number): Promise<boolean> {
  try {
    const [[r]]: any = await pool.query(`SELECT incompleto FROM compras_cierre_resultado WHERE negocio_id = ? LIMIT 1`, [negocioId]);
    return !!r && !Number(r.incompleto);
  } catch { return false; }
}

export async function obtenerResumenFases(negocioId: number, tareas: { vencida: boolean }[]): Promise<ResumenFasesCompras> {
  const [productosSinCotizacion, compuertasPendientes, hitosAdminPendientes, incidenciasAbiertas, resultadoCerrado, estadoFlujo] =
    await Promise.all([
      contarProductosSinCotizacion(negocioId),
      contarCompuertasPendientes(negocioId),
      contarHitosAdminPendientes(negocioId),
      contarIncidenciasAbiertas(negocioId),
      resultadoCerradoCompleto(negocioId),
      estadoDelFlujo(negocioId),
    ]);
  return {
    tareas: { vencidas: tareas.filter(t => t.vencida).length },
    costeo: { productosSinCotizacion, escenarioElegido: estadoFlujo.escenarioElegido },
    aprobacion: { compuertasPendientes, compraAprobada: estadoFlujo.compraAprobada, margenAprobado: estadoFlujo.margenAprobado, compraRechazada: estadoFlujo.compraRechazada, margenRechazado: estadoFlujo.margenRechazado },
    compra: { hitosAdminPendientes },
    entrega: { incidenciasAbiertas, resultadoCerrado },
  };
}
