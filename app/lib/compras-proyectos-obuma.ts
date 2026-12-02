// app/lib/compras-proyectos-obuma.ts
// "PROYECTOS" DE OBUMA — hallazgo del 22-sep-2026 (soporte de Obuma, por correo, fuera de la doc
// pública): `/v1.0/ext-proyectos.list.json` expone el módulo real de Proyectos SIN pedir el header
// `access-url` de v2.0 que la cuenta no tiene contratado. Reemplaza por completo el intento anterior
// (reconstrucción aproximada por centro de costo + login-scraping de la web con las credenciales
// personales del usuario — ver obuma-proyectos-scraper.ts, ya no se usa). Con esto se cruza TODO en
// vivo, por API real, sin login: `proyecto_id` del Proyecto es el MISMO `rel_proyecto_id` que trae
// `contabilidadCentrosDeCostos.list.json` — confirmado en vivo (folio 155 → proyecto_id 30532,
// exactamente el ID que ya usaba la reconstrucción vieja) — así que ya no hace falta aproximar nada.
import { conOrigenObuma, enModoPruebas } from '@/app/lib/obuma-cupo';
import pool from '@/app/lib/db';
import {
  centrosDeCostoCompleto, comprasOcCompleto, comprasCompleto, proyectosExtCompleto, clientesObumaCompleto,
  proveedoresObumaCompleto, ESTADOS_PROYECTO_OBUMA, type ObumaCentroCosto,
} from '@/app/lib/obuma';
import { mencionaCodigo } from '@/app/lib/ordenes-compra';
import { estadoCompraEfectivo } from '@/app/lib/compras-estado-core';
import { motivoNoSuma, signoCompra, gastoDeCompra, impuestoDeCompra, type MotivoNoSuma } from '@/app/lib/compras-gasto-proyecto-core';
import { lectorConCopia, fuentesFallidas, type MetaLectura } from '@/app/lib/compras-copia-obuma-core';

export interface NegocioCoincidente {
  negocioId: number; licitacionCodigo: string; licitacionNombre: string | null;
  /** true = no coincide el código completo, sino organismo-número-año (ej. proyecto «R126» de un negocio «LP26», readjudicación). */
  aproximado?: boolean;
  /** Estado de la compra en Compras. No se guarda en el snapshot: la ruta lo agrega al responder, siempre al día. */
  estadoCompra?: string | null;
}

export interface OcDelProyecto {
  compraOcId: string; folio: string | null; fecha: string | null; estado: string | null;
  proveedorNombre: string | null; proveedorRut: string | null; total: number;
  /** Neto + exento (sin IVA), como lo informa Obuma. `total` es con IVA, como lo lista Obuma. Opcional: los snapshots antiguos no lo traen. */
  neto?: number;
}

// Tope de OC que se listan en detalle por proyecto — hay centros de costo genéricos (ej. el propio
// nombre de la empresa) con miles de OC adentro; mostrarlas todas sería un payload enorme para una
// pantalla de comparación. El total/cantidad ya se cuentan sobre TODAS, esto es solo el detalle.
const TOPE_OC_DETALLE = 100;

/** Un documento de compra contabilizado en el centro de costo del proyecto (factura, nota de crédito, gasto propio). */
export interface DocumentoDelProyecto {
  folio: string; tipo: string;              // tipo SII: 33 factura · 61 nota de crédito · 0 = gasto propio sin documento
  proveedorNombre: string | null;           // null = gasto propio (horas extras, retiros…)
  total: number;                            // CON IVA; las notas de crédito vienen en NEGATIVO
  neto?: number;                            // lo que Obuma suma al gasto (compras-gasto-proyecto-core.ts), NC en negativo. Opcional: snapshots antiguos no lo traen
  anulada?: boolean;                        // anulada en Obuma: cuenta igual, su nota de crédito la compensa
  noSuma?: MotivoNoSuma;                    // solo en `documentosSinSumar`
  observacion: string | null; fecha: string | null;
  /** Impuesto adicional comprobado (con signo): el proyecto no lo suma. null = no calza con el total. Sin el campo = copia anterior;
   *  no se sube VERSION_SNAPSHOT a propósito: la copia vieja sigue sirviendo de respaldo si falla la lectura siguiente. */
  impuesto?: number | null; impuestoConCredito?: number;
}

/** Cifras de OC de un proyecto, para COMPARAR con Obuma sin mezclar cosas. Cantidad y montos de un mismo conjunto de OC. */
export interface ResumenOcProyecto { cantidad: number; neto: number; total: number }

export interface ProyectoObuma {
  documentos: DocumentoDelProyecto[];
  proyectoId: string;               // proyecto_id real de Obuma, o `centro-<id>` si el centro no tiene Proyecto asociado
  tieneProyectoReal: boolean;       // true = viene de ext-proyectos.list.json (ficha real)
  folio: number | null;
  nombre: string | null;            // real (ficha) si tieneProyectoReal, si no null
  referencia: string | null;        // campo real "Referencia" de la ficha del Proyecto
  cliente: string | null;
  presupuesto: number | null;
  costo: number | null;
  precioNeto: number | null;
  facturadoMonto: number | null;
  estado: string | null;            // ya mapeado a texto (Abierto/Cerrado/Cancelado/Rechazado/En proceso), o null si no tiene ficha
  fechaIngreso: string | null;      // fecha/hora real de creación del Proyecto en Obuma (para mostrar, cortada a fecha en la UI)
  fechaInicio: string | null;
  centros: { id: string; nombre: string; codigo: string; activo: boolean }[];
  totalGastado: number;             // suma de órdenes de compra (comprasOc)
  cantidadOc: number;
  totalFacturado: number;           // suma de facturas/compras reales (compras.list.json)
  cantidadFacturas: number;
  negociosCoincidentes: NegocioCoincidente[];
  ocs: OcDelProyecto[];
  ocsTruncadas: boolean;
  ordenFecha: string | null;        // criterio real de orden: fecha de creación del Proyecto (si tiene ficha), si no la OC más reciente
  // ── Cifras para comparar con Obuma (se AGREGAN: `totalGastado`/`cantidadOc` siguen contando las anuladas porque el Resumen
  // comparativo de Compras las explica aparte, ver compras-resumen-comparativo.ts). Opcionales: los snapshots antiguos no las traen. ──
  ocVigentes?: ResumenOcProyecto;     // OC que NO están anuladas (lo que de verdad se compró o se comprometió)
  ocPendientes?: ResumenOcProyecto;   // parte de las vigentes en estado EMITIDA/SOLICITADA: comprometido, todavía sin factura
  ocAnuladas?: { cantidad: number; total: number }; // ANULADA en Obuma: no son gasto
  documentosNeto?: number;            // gasto contabilizado como lo suma Obuma (sin insumos ni horas): ver compras-gasto-proyecto-core.ts
  /** Documentos del centro de costo SIN cuenta contable: Obuma no los suma al proyecto (se muestran para corregirlos allá). */
  documentosSinSumar?: DocumentoDelProyecto[];
  documentosTruncados?: boolean;      // el detalle de `documentos` se corta en TOPE_OC_DETALLE (cantidad y totales cuentan todos)
  /** OC VIGENTES de Obuma que mencionan el código de este proyecto pero están en el centro de costo de OTRO proyecto (o sin centro):
   *  Obuma no las cuenta aquí. No se suman; se muestran para que el equipo las corrija en Obuma (caso #201 / OC 4026, 20-nov-2026). */
  ocEnOtroCentro?: { codigo: string; cantidad: number; neto: number; ocs: (OcDelProyecto & { centroNombre: string | null })[] };
}

export interface MetaProyectosObuma {
  totalReportadoPorObuma: number | null; // lo que Obuma dice tener en ext-proyectos.list.json (data-total-items)
  totalConFicha: number;                 // los que de verdad se lograron traer y armar
  completo: boolean;                     // totalConFicha === totalReportadoPorObuma (o no se pudo confirmar)
  fuentesConError: string[];             // qué fuentes fallaron esta corrida (la función sigue funcionando igual, con menos datos)
  generadoAt?: string;                   // cuándo se armó el snapshot guardado en BD (ISO)
  version?: number;                      // formato del snapshot: si es menor que VERSION_SNAPSHOT se recalcula al leerlo
  fallaUltimaLectura?: MetaLectura['fallaUltimaLectura'];
  incompleta?: boolean;                  // ver compras-copia-obuma-core.ts
  /** Cuántas OC, documentos de compra y proyectos leyó Obuma en esta corrida: sirve para comprobar que no falta nada. */
  leidoDeObuma?: { oc: number; documentos: number; proyectos: number };
}

/** Sube cuando se agregan campos al snapshot: un snapshot guardado con otra versión no se muestra, se recalcula. */
const VERSION_SNAPSHOT = 5;

/** Código de licitación dentro de la referencia o el nombre de un Proyecto («ID2446-240-LE26», «1095439-8-LP26», «2827-72-R126»…). */
const CODIGO_LICITACION_RE = /(\d{3,7}-\d{1,4}-(?:L[A-Z0-9]|R1|CO|SE|AG)\d{2})/i;

/** Organismo-número-año de un código («ID2827-72-R126» → «2827-72-26»): la modalidad (LP, LE, R1…) cambia al readjudicar, lo demás no. */
const CLAVE_LICITACION_RE = /(?<![0-9-])(\d{3,7})-(\d{1,4})-[A-Z][A-Z0-9](\d{2})(?![0-9A-Z])/gi;
function clavesLicitacion(texto: string): string[] {
  return [...String(texto || '').matchAll(CLAVE_LICITACION_RE)].map(m => `${m[1]}-${m[2]}-${m[3]}`);
}

let cacheProyectos: { en: number; datos: ProyectoObuma[]; meta: MetaProyectosObuma } | null = null;
const CACHE_PROYECTOS_MS = 5 * 60_000;

/** Trae una fuente de Obuma con tolerancia a fallos — si UNA falla (rate limit, timeout, Obuma
 *  caído un rato), el resto de la pantalla sigue funcionando con lo que sí se pudo traer, en vez de
 *  romper toda la carga por un solo endpoint. Pedido explícito del usuario (22-sep-2026: "hazlo más
 *  robusto"). Cada fallo se anota en `fuentesConError` para que quede visible, no silencioso. */
async function conTolerancia<T>(nombre: string, fn: () => Promise<T>, valorPorDefecto: T, errores: string[]): Promise<T> {
  try {
    return await fn();
  } catch (e: any) {
    console.warn(`[compras-proyectos-obuma] fuente "${nombre}" falló, sigue con datos parciales:`, String(e?.message || e).slice(0, 200));
    errores.push(nombre);
    return valorPorDefecto;
  }
}

/** Junta el Proyecto real (ext-proyectos.list.json) con sus centros de costo (mismo `proyecto_id` =
 *  `rel_proyecto_id`), sus OC (comprasOc) y sus facturas reales (compras.list.json) — todo por API,
 *  sin login. Los centros de costo sin Proyecto asociado (ej. "TECNOMAQ", "ADMINISTRACION" — gasto
 *  general de la empresa, no un proyecto puntual) siguen apareciendo, como entradas sin ficha.
 *  Orden: fecha de CREACIÓN del Proyecto, la más nueva primero (pedido explícito del usuario,
 *  22-sep-2026); los que no tienen ficha (centros sueltos) se ordenan por su última OC. */
async function calcularProyectosObuma(forzar = false): Promise<{ proyectos: ProyectoObuma[]; meta: MetaProyectosObuma }> {
  if (!forzar && cacheProyectos && Date.now() - cacheProyectos.en < CACHE_PROYECTOS_MS) {
    return { proyectos: cacheProyectos.datos, meta: cacheProyectos.meta };
  }

  const fuentesConError: string[] = [];
  const [centros, ocs, facturas, { datos: proyectosExt, totalReportado }, clientes, proveedores, negociosRows] = await Promise.all([
    conTolerancia('centros de costo', centrosDeCostoCompleto, [], fuentesConError),
    conTolerancia('órdenes de compra', comprasOcCompleto, [], fuentesConError),
    conTolerancia('facturas/compras', comprasCompleto, [], fuentesConError),
    conTolerancia('proyectos (ext-proyectos)', proyectosExtCompleto, { datos: [], totalReportado: null }, fuentesConError),
    conTolerancia('clientes', clientesObumaCompleto, [], fuentesConError),
    conTolerancia('proveedores', proveedoresObumaCompleto, [], fuentesConError),
    pool.query(
      `SELECT id, licitacion_codigo, licitacion_nombre FROM negocios
        WHERE activo = TRUE AND licitacion_codigo IS NOT NULL AND licitacion_codigo <> ''`,
    ).then(([r]) => r as { id: number; licitacion_codigo: string; licitacion_nombre: string | null }[])
      .catch(e => { console.warn('[compras-proyectos-obuma] negocios (BD) falló:', String(e).slice(0, 150)); fuentesConError.push('negocios (BD)'); return []; }),
  ]);

  // Obuma a veces responde sin error y sin filas: para estas fuentes eso también es una lectura fallida.
  for (const [nombre, filas] of [['centros de costo', centros], ['órdenes de compra', ocs], ['facturas/compras', facturas],
    ['proyectos (ext-proyectos)', proyectosExt], ['proveedores', proveedores]] as const) {
    if (!filas.length && !fuentesConError.includes(nombre)) fuentesConError.push(nombre);
  }

  const negociosPorClave = new Map<string, typeof negociosRows>();
  for (const n of negociosRows) {
    for (const clave of new Set(clavesLicitacion(n.licitacion_codigo))) {
      negociosPorClave.set(clave, [...(negociosPorClave.get(clave) || []), n]);
    }
  }
  const nombreCentroPorId = new Map(centros.map(c => [c.id, c.nombre]));
  // Texto de cada OC (referencia + observación + concepto) en mayúsculas, una sola vez, para buscar códigos de licitación sin repetir trabajo.
  const ocsConTexto = ocs.map(o => ({ o, t: `${o.compra_oc_referencia || ''} ${o.compra_oc_observacion || ''} ${String((o as Record<string, unknown>).compra_oc_concepto || '')}`.toUpperCase() }));
  const clientePorId = new Map(clientes.map(c => [c.cliente_id, c.cliente_razon_social]));
  const proveedorPorIdMap = new Map(proveedores.map(p => [p.proveedor_id, { nombre: p.proveedor_razon_social, rut: p.proveedor_rut }]));
  const centrosPorProyectoId = new Map<string, ObumaCentroCosto[]>();
  const centrosSueltos: ObumaCentroCosto[] = [];
  for (const c of centros) {
    if (c.relProyectoId) {
      if (!centrosPorProyectoId.has(c.relProyectoId)) centrosPorProyectoId.set(c.relProyectoId, []);
      centrosPorProyectoId.get(c.relProyectoId)!.push(c);
    } else {
      centrosSueltos.push(c);
    }
  }

  function num(v: unknown): number | null {
    const n = Number(v);
    return Number.isFinite(n) && v !== '' && v !== '0' ? n : (v === '0' ? 0 : null);
  }

  function armarEntrada(
    proyectoId: string, tieneProyectoReal: boolean, grupo: ObumaCentroCosto[],
    ficha: { folio: number | null; nombre: string | null; referencia: string | null; cliente: string | null;
      presupuesto: number | null; costo: number | null; precioNeto: number | null; facturadoMonto: number | null;
      estado: string | null; fechaIngreso: string | null; fechaInicio: string | null },
  ): ProyectoObuma {
    const ids = new Set(grupo.map(c => c.id));
    const ocsDelGrupo = ids.size ? ocs.filter(oc => ids.has(String(oc.compra_oc_centro_costo))) : [];
    const totalGastado = ocsDelGrupo.reduce((s, oc) => s + (Number(oc.compra_oc_total) || 0), 0);
    // Suma como Obuma: la NOTA DE CRÉDITO resta (759-21-LE26) y las ANULADAS SÍ cuentan: botarlas y restar igual su nota
    // restaba dos veces (PR-210, factura 81227 de PTM).
    const delCentro = ids.size ? facturas.filter(f => ids.has(String(f.compra_centro_costo))) : [];
    const facturasDelGrupo = delCentro.filter(f => !motivoNoSuma(f));
    const totalFacturado = facturasDelGrupo.reduce((s, f) => s + signoCompra(f) * (Number(f.compra_total) || 0), 0);
    const documentosNeto = facturasDelGrupo.reduce((s, f) => s + signoCompra(f) * gastoDeCompra(f), 0);
    const aDocumento = (f: (typeof facturas)[number]): DocumentoDelProyecto => ({
      folio: String(f.compra_folio || ''), tipo: String(f.compra_tipo_dcto || '0'),
      proveedorNombre: String(f.rel_proveedor_id) !== '0' ? (proveedorPorIdMap.get(String(f.rel_proveedor_id))?.nombre ?? null) : null,
      total: signoCompra(f) * (Number(f.compra_total) || 0),
      neto: signoCompra(f) * gastoDeCompra(f),
      observacion: String(f.compra_observacion || '').replace(/\s+/g, ' ').trim() || null,
      fecha: String(f.compra_fechaingreso || '').slice(0, 10) || null,
      ...(String(f.compra_anulada) === '1' ? { anulada: true } : {}),
      ...(() => {
        const i = impuestoDeCompra(f);
        return { impuesto: i.impuesto == null ? null : i.impuesto && signoCompra(f) * i.impuesto, ...(i.conCredito ? { impuestoConCredito: signoCompra(f) * i.conCredito } : {}) };
      })(),
    });
    const documentos: DocumentoDelProyecto[] = facturasDelGrupo.slice(0, TOPE_OC_DETALLE).map(aDocumento);
    // Las guías no son gasto; lo que se avisa es lo que quedó sin cuenta contable.
    const documentosSinSumar: DocumentoDelProyecto[] = delCentro.filter(f => motivoNoSuma(f) === 'SIN_CUENTA').slice(0, TOPE_OC_DETALLE)
      .map(f => ({ ...aDocumento(f), noSuma: 'SIN_CUENTA' }));

    const vistos = new Set<number>();
    const negociosCoincidentes: NegocioCoincidente[] = [];
    const candidatosMatch = [ficha.referencia, ...grupo.map(c => c.nombre)].filter(Boolean) as string[];
    for (const texto of candidatosMatch) {
      for (const n of negociosRows) {
        if (vistos.has(n.id)) continue;
        if (mencionaCodigo(texto, n.licitacion_codigo)) {
          vistos.add(n.id);
          negociosCoincidentes.push({ negocioId: n.id, licitacionCodigo: n.licitacion_codigo, licitacionNombre: n.licitacion_nombre });
        }
      }
    }
    // Segunda pasada, solo si el código completo no calzó con nadie: mismo organismo-número-año con otra modalidad
    // (2827-72-R126 ↔ 2827-72-LP26). Vale únicamente si UN solo negocio tiene esa clave.
    if (negociosCoincidentes.length === 0) {
      for (const clave of new Set(candidatosMatch.flatMap(clavesLicitacion))) {
        const unicos = negociosPorClave.get(clave);
        if (unicos?.length === 1 && !vistos.has(unicos[0].id)) {
          vistos.add(unicos[0].id);
          negociosCoincidentes.push({ negocioId: unicos[0].id, licitacionCodigo: unicos[0].licitacion_codigo, licitacionNombre: unicos[0].licitacion_nombre, aproximado: true });
        }
      }
    }

    // Costo de la OC = neto + exento + impuestos adicionales (impuesto específico del combustible: Obuma lo deja fuera de neto y exento,
    // solo en `compra_oc_impuestos_adicionales`; OC 4088–4093 de 2736-44-LE26). Es lo mismo que total − IVA.
    const netoOc = (oc: Record<string, unknown>) => (Number(oc.compra_oc_neto) || 0) + (Number(oc.compra_oc_exento) || 0) + (Number(oc.compra_oc_impuestos_adicionales) || 0);
    const estadoOc = (oc: Record<string, unknown>) => String(oc.compra_oc_estado || '').toUpperCase();
    const resumirOc = (arr: typeof ocsDelGrupo): ResumenOcProyecto => ({
      cantidad: arr.length, neto: arr.reduce((s, o) => s + netoOc(o), 0), total: arr.reduce((s, o) => s + (Number(o.compra_oc_total) || 0), 0),
    });
    const ocVigentes = ocsDelGrupo.filter(o => estadoOc(o) !== 'ANULADA');
    const ocPendientes = ocVigentes.filter(o => estadoOc(o) === 'EMITIDA' || estadoOc(o) === 'SOLICITADA');
    const ocAnuladas = ocsDelGrupo.filter(o => estadoOc(o) === 'ANULADA');

    const ordenadas = [...ocsDelGrupo].sort((a, b) => String(b.compra_oc_fecha_ingreso || '').localeCompare(String(a.compra_oc_fecha_ingreso || '')));
    const detalleOc = (oc: (typeof ocs)[number]): OcDelProyecto => {
      const prov = proveedorPorIdMap.get(String(oc.rel_proveedor_id));
      return {
        compraOcId: oc.compra_oc_id, folio: oc.compra_oc_folio || null,
        fecha: oc.compra_oc_fecha_ingreso || null, estado: oc.compra_oc_estado || null,
        proveedorNombre: prov?.nombre || null, proveedorRut: prov?.rut || null, total: Number(oc.compra_oc_total) || 0,
        neto: netoOc(oc),
      };
    };
    const ocsDetalle: OcDelProyecto[] = ordenadas.slice(0, TOPE_OC_DETALLE).map(detalleOc);

    // OC de Obuma que hablan de este proyecto (su código de licitación) pero están en otro centro de costo: Obuma no las cuenta aquí.
    let ocEnOtroCentro: ProyectoObuma['ocEnOtroCentro'];
    const codigoProyecto = tieneProyectoReal ? (CODIGO_LICITACION_RE.exec(`${ficha.referencia || ''} ${ficha.nombre || ''}`)?.[1]?.toUpperCase() ?? null) : null;
    if (codigoProyecto) {
      const sueltas = ocsConTexto
        .filter(({ o, t }) => estadoOc(o) !== 'ANULADA' && !ids.has(String(o.compra_oc_centro_costo)) && t.includes(codigoProyecto) && mencionaCodigo(t, codigoProyecto))
        .map(x => x.o);
      if (sueltas.length) {
        ocEnOtroCentro = {
          codigo: codigoProyecto, cantidad: sueltas.length, neto: sueltas.reduce((s, o) => s + netoOc(o), 0),
          ocs: sueltas.slice(0, 30).map(oc => ({ ...detalleOc(oc), centroNombre: nombreCentroPorId.get(String(oc.compra_oc_centro_costo)) || null })),
        };
      }
    }

    // Criterio de orden pedido explícito (22-sep-2026): fecha de CREACIÓN del proyecto, no de su
    // última actividad — un proyecto real ordena por cuándo se creó en Obuma. Los centros sin
    // ficha (sin fecha de creación propia) caen a la fecha de su OC más reciente.
    const ordenFecha = tieneProyectoReal ? ficha.fechaIngreso : (ordenadas[0]?.compra_oc_fecha_ingreso || null);

    return {
      documentos, proyectoId, tieneProyectoReal, folio: ficha.folio, nombre: ficha.nombre, referencia: ficha.referencia,
      cliente: ficha.cliente, presupuesto: ficha.presupuesto, costo: ficha.costo, precioNeto: ficha.precioNeto,
      facturadoMonto: ficha.facturadoMonto, estado: ficha.estado, fechaIngreso: ficha.fechaIngreso, fechaInicio: ficha.fechaInicio,
      centros: grupo.map(c => ({ id: c.id, nombre: c.nombre, codigo: c.codigo, activo: c.activo })),
      totalGastado, cantidadOc: ocsDelGrupo.length, totalFacturado, cantidadFacturas: facturasDelGrupo.length,
      negociosCoincidentes, ocs: ocsDetalle, ocsTruncadas: ocsDelGrupo.length > ocsDetalle.length, ordenFecha,
      ocVigentes: resumirOc(ocVigentes), ocPendientes: resumirOc(ocPendientes),
      ocAnuladas: { cantidad: ocAnuladas.length, total: ocAnuladas.reduce((s, o) => s + (Number(o.compra_oc_total) || 0), 0) },
      documentosNeto, documentosTruncados: facturasDelGrupo.length > documentos.length, ocEnOtroCentro,
      ...(documentosSinSumar.length ? { documentosSinSumar } : {}),
    };
  }

  const resultado: ProyectoObuma[] = [];
  const proyectoIdsVistos = new Set<string>();

  for (const p of proyectosExt) {
    const proyectoId = p.proyecto_id;
    proyectoIdsVistos.add(proyectoId);
    const grupo = centrosPorProyectoId.get(proyectoId) || [];
    resultado.push(armarEntrada(proyectoId, true, grupo, {
      folio: Number(p.proyecto_folio) || null, nombre: p.proyecto_nombre || null,
      referencia: p.proyecto_referencia || null, cliente: clientePorId.get(p.rel_cliente_id) || null,
      presupuesto: num(p.proyecto_presupuesto), costo: num(p.proyecto_costo), precioNeto: num(p.proyecto_valor),
      facturadoMonto: num(p.proyecto_facturado_monto), estado: ESTADOS_PROYECTO_OBUMA[p.proyecto_estado] || p.proyecto_estado || null,
      fechaIngreso: p.proyecto_ingreso_fecha || null,
      fechaInicio: p.proyecto_fecha_inicio && p.proyecto_fecha_inicio !== '0000-00-00' ? p.proyecto_fecha_inicio : null,
    }));
  }

  // Centros de costo con rel_proyecto_id que NO vino en ext-proyectos.list.json (proyecto borrado,
  // muy viejo, o de otra empresa vinculada a la misma cuenta) — igual se muestran, sin ficha.
  for (const [proyectoId, grupo] of centrosPorProyectoId) {
    if (proyectoIdsVistos.has(proyectoId)) continue;
    resultado.push(armarEntrada(proyectoId, false, grupo, {
      folio: null, nombre: null, referencia: null, cliente: null, presupuesto: null, costo: null,
      precioNeto: null, facturadoMonto: null, estado: null, fechaIngreso: null, fechaInicio: null,
    }));
  }

  // Centros de costo sueltos, sin ningún Proyecto asociado (gasto general de la empresa).
  for (const c of centrosSueltos) {
    resultado.push(armarEntrada(`centro-${c.id}`, false, [c], {
      folio: null, nombre: null, referencia: null, cliente: null, presupuesto: null, costo: null,
      precioNeto: null, facturadoMonto: null, estado: null, fechaIngreso: null, fechaInicio: null,
    }));
  }

  resultado.sort((a, b) => {
    if (a.ordenFecha && b.ordenFecha) return b.ordenFecha.localeCompare(a.ordenFecha);
    if (a.ordenFecha && !b.ordenFecha) return -1;
    if (!a.ordenFecha && b.ordenFecha) return 1;
    return (b.folio ?? -1) - (a.folio ?? -1);
  });

  const totalConFicha = resultado.filter(p => p.tieneProyectoReal).length;
  const meta: MetaProyectosObuma = {
    totalReportadoPorObuma: totalReportado,
    totalConFicha,
    completo: totalReportado == null ? fuentesConError.length === 0 : totalConFicha === totalReportado,
    fuentesConError,
    version: VERSION_SNAPSHOT,
    leidoDeObuma: { oc: ocs.length, documentos: facturas.length, proyectos: proyectosExt.length },
  };

  // Una lectura fallida no se guarda ni en memoria: el siguiente intento vuelve a preguntarle a Obuma.
  if (fuentesFallidas(meta).length) meta.completo = false;
  else cacheProyectos = { en: Date.now(), datos: resultado, meta };
  return { proyectos: resultado, meta };
}


// ── Persistencia: los proyectos se crean de vez en cuando, no hay por qué rearmarlos contra Obuma en
// cada visita. Se guarda el resultado armado en BD y la pantalla lo lee al tiro; se refresca solo en
// segundo plano si el snapshot es viejo, o a mano con `forzar`. (Pedido del usuario, 23-sep-2026.)
// Cada renovación son ~23 llamadas; el botón «Actualizar» sigue siendo inmediato.
const SNAPSHOT_VIEJO_MS = 2 * 3600_000;
let tablaSnapshotLista = false;

async function asegurarTablaSnapshot() {
  if (tablaSnapshotLista) return;
  await pool.query(`CREATE TABLE IF NOT EXISTS obuma_proyectos_snapshot (
    id INT NOT NULL PRIMARY KEY,
    datos LONGTEXT NOT NULL,
    meta TEXT NOT NULL,
    generado_at DATETIME NOT NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci`);
  tablaSnapshotLista = true;
}

async function leerCopia() {
  const [rows] = await pool.query(`SELECT datos, meta, generado_at FROM obuma_proyectos_snapshot WHERE id = 1`) as any[];
  if (!rows[0]) return null;
  try {
    const meta = JSON.parse(rows[0].meta) as MetaProyectosObuma;
    // Un snapshot de una versión anterior no trae los campos nuevos (OC vigentes, netos…): se recalcula en vez de mostrarlo incompleto.
    if (meta.version !== VERSION_SNAPSHOT) return null;
    return { proyectos: JSON.parse(rows[0].datos) as ProyectoObuma[], meta, generadoAt: new Date(rows[0].generado_at) };
  } catch { return null; /* ilegible: se recalcula */ }
}

// Una lectura fallida nunca reemplaza una copia buena (compras-copia-obuma-core.ts).
const listarConCopia = lectorConCopia<ProyectoObuma, MetaProyectosObuma>({
  calcular: calcularProyectosObuma,
  leer: leerCopia,
  guardar: async (r, generadoAt) => {
    if (enModoPruebas()) return;   // datos grabados: no pisan la copia compartida
    await pool.query(
      `REPLACE INTO obuma_proyectos_snapshot (id, datos, meta, generado_at) VALUES (1, ?, ?, ?)`,
      [JSON.stringify(r.proyectos), JSON.stringify(r.meta), generadoAt],
    );
  },
  viejaMs: SNAPSHOT_VIEJO_MS,
});

export async function listarProyectosObuma(forzar = false): Promise<{ proyectos: ProyectoObuma[]; meta: MetaProyectosObuma }> {
  await asegurarTablaSnapshot();
  // Sin forzar es una pantalla mirando: su renovación respeta la reserva de cupo.
  return forzar ? listarConCopia(true) : conOrigenObuma('pantalla', () => listarConCopia(false));
}

/** Agrega a cada negocio coincidente el estado actual de su compra (Abierta, En proceso, Entregada, Cerrada, Pagada, Cancelada,
 *  Pre-compra). Se lee en cada respuesta y no del snapshot, para que un cambio de estado en Compras se vea al tiro. */
export async function agregarEstadoCompra(proyectos: ProyectoObuma[]): Promise<ProyectoObuma[]> {
  const ids = [...new Set(proyectos.flatMap(p => p.negociosCoincidentes.map(n => n.negocioId)))];
  if (!ids.length) return proyectos;
  const estados = new Map<number, string>();
  try {
    const [rows] = await pool.query(
      `SELECT negocio_id, precompra, cierre_legado, estado_compra FROM compras_asignacion WHERE negocio_id IN (?)`, [ids]) as any;
    for (const r of rows as any[]) estados.set(r.negocio_id, r.precompra ? 'PRECOMPRA' : estadoCompraEfectivo(r.cierre_legado, r.estado_compra));
  } catch (e) {
    console.warn('[compras-proyectos-obuma] estado de Compras no disponible:', String(e).slice(0, 150));
  }
  return proyectos.map(p => p.negociosCoincidentes.length
    ? { ...p, negociosCoincidentes: p.negociosCoincidentes.map(n => ({ ...n, estadoCompra: estados.get(n.negocioId) ?? null })) }
    : p);
}
