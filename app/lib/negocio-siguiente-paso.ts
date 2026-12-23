// «¿QUÉ HAGO AHORA?» de un negocio que todavía no se postula: decisión PURA (sin red ni BD), igual que
// compras-siguiente-paso.ts en Compras. Mira en qué va y devuelve UN solo paso, con el botón que lleva a hacerlo.

import { PASOS_VIABILIDAD, enLista } from './viabilidad-pasos';

// Sin «Costear» como paso aparte (dueño, 22-dic-2026): ponerle costo a los productos es parte de «Cotizar».
export const PASOS_NEGOCIO = ['Decidir', 'Cotizar', 'Aprobar', 'Anexos', 'Postular'] as const;

/** Conteos del negocio (GET /api/negocios/[id]/avance), sobre los productos que SÍ se ofertan. Nunca montos. */
export interface AvanceNegocio {
  productos: number; sinCosto: number; sinCotizacion: number; sinAprobar: number;
  /** Con costo Y cotización. */
  cotizados: number;
  /** El precio contra el presupuesto; null = no hay presupuesto informado. */
  presupuesto: EstadoPresupuesto | null;
  /** De los sin aprobar: cuántos esperan respuesta y cuántos fueron rechazados. */
  enAprobacion: number; rechazados: number;
  /** Motivo del último rechazo; null si no hay o si quien mira no tiene permiso del Auditor. */
  motivoRechazo: string | null;
  /** Todo aprobado, pero el Auditor igual no deja seguir (p. ej. una licitación global con ítems «No oferto»). */
  aviso: string | null;
  /** Documentos de la oferta. */
  anexos: AnexoAvance[];
}
/** `archivo` = no está unido a la lista de anexos, pero en Documentos hay uno con el mismo número. */
export interface AnexoAvance { titulo: string; listo: boolean; observado: boolean; archivo?: string }

/** incompleto = faltan precios · parcial = no pasa el total, pero se oferta solo una parte de la licitación: no se afirma que cabe. */
export type EstadoPresupuesto = 'pasa' | 'dentro' | 'parcial' | 'incompleto';
export function compararPresupuesto(p: { tope: number | null; venta: number; lineaPasa: boolean; sinPrecio: number; parcial: boolean }): EstadoPresupuesto | null {
  if (p.lineaPasa || (p.tope && p.venta > p.tope)) return 'pasa';
  return !p.tope ? null : p.sinPrecio ? 'incompleto' : p.parcial ? 'parcial' : 'dentro';
}
function puntoPresupuesto(e: EstadoPresupuesto | null): PuntoPaso {
  if (e === 'pasa') return { texto: 'El precio pasa el presupuesto', ok: false };
  if (e === 'dentro') return { texto: 'Precio dentro del presupuesto', ok: true };
  if (e === 'incompleto') return { texto: 'Hasta ahora no pasa el presupuesto, pero faltan precios', ok: null };
  if (e === 'parcial') return { texto: 'No pasa el presupuesto total, pero ofertamos solo una parte: compáralo tú', ok: null };
  return { texto: 'La licitación no informa presupuesto', ok: null };
}
export type DestinoPaso = 'viabilidad' | 'gestion' | 'costeo' | 'auditor' | 'anexos' | 'postulacion' | 'postular';
export interface PasoNegocio { n: number; titulo: string; detalle: string; destino: DestinoPaso; boton: string }

const cuantos = (n: number) => (n === 1 ? '1 producto' : `${n} productos`);

/** `porVer` = pestañas de la viabilidad que faltan por ver, por su nombre. `etapa` = estado_pipeline ya normalizado. null = no hay nada que guiar (postulada, cerrada o sin datos aún). */
export function siguientePasoNegocio(etapa: string, viabilidadVista: boolean, a: AvanceNegocio | null, porVer: string[] = [], dias: number | null = null): PasoNegocio | null {
  if (etapa === 'ASIGNADO') {
    if (porVer.length) return {
      n: 1, titulo: 'Revisa la viabilidad para poder decidir', detalle: `Te falta ver: ${enLista(porVer)}.`, destino: 'viabilidad',
      boton: porVer.length === PASOS_VIABILIDAD.length ? 'Empezar a revisar' : `Seguir: ${porVer[0]}`,
    };
    return viabilidadVista
      ? { n: 1, titulo: '¿Vamos con esta licitación?', detalle: 'Ya revisaste la viabilidad. Si sigues, pasa a «En proceso» y se abren el Costeo y el Auditor. Si no, descártala con su motivo.', destino: 'gestion', boton: 'Decidir' }
      : { n: 1, titulo: 'Revisa si conviene participar', detalle: 'Qué piden, qué te deja fuera, cuánto pagan y cuándo cierra.', destino: 'viabilidad', boton: 'Ver viabilidad' };
  }
  if (!['EN_PROCESO', 'ANEXOS', 'ANEXO_LISTO', 'VISADO'].includes(etapa) || !a) return null;
  if (a.productos === 0 && !a.aviso) return { n: 2, titulo: 'Arma la lista de productos', detalle: 'Abre el costeo y trae los productos que piden las bases.', destino: 'costeo', boton: 'Abrir costeo' };
  if (a.sinCosto > 0) return { n: 2, titulo: `Ponle costo a ${cuantos(a.sinCosto)}`, detalle: `De ${a.productos} en total. Busca el precio en tiendas o proveedores y pega el link de donde lo sacaste.`, destino: 'costeo', boton: 'Abrir costeo' };
  if (a.presupuesto === 'pasa') return { n: 2, titulo: 'El precio pasa el presupuesto', detalle: 'Así la oferta puede quedar fuera. Busca costos más bajos o ajusta el margen antes de seguir.', destino: 'costeo', boton: 'Ajustar costeo' };
  if (a.sinCotizacion > 0) return { n: 2, titulo: `Falta cotización para ${cuantos(a.sinCotizacion)}`, detalle: 'Sube todas las cotizaciones juntas: el sistema las lee y las reparte en cada producto.', destino: 'auditor', boton: 'Subir cotizaciones' };
  if (a.rechazados > 0) return { n: 3, titulo: `Rechazaron ${cuantos(a.rechazados)}`, detalle: a.motivoRechazo ?? 'Revisa el motivo en el Auditor, corrígelo y vuelve a mandarlo.', destino: 'auditor', boton: 'Corregir' };
  if (a.sinAprobar > 0 && a.sinAprobar === a.enAprobacion) return { n: 3, titulo: `Esperando la aprobación de ${cuantos(a.enAprobacion)}`, detalle: 'Ya se mandaron a aprobar. Falta la respuesta de quien aprueba.', destino: 'auditor', boton: 'Ver productos' };
  if (a.sinAprobar > 0) return { n: 3, titulo: `Falta aprobar ${cuantos(a.sinAprobar)}`, detalle: 'Compara cada producto con lo que piden las bases y mándalo a aprobar.', destino: 'auditor', boton: 'Enviar a aprobar' };
  if (a.aviso) return { n: 3, titulo: 'Revisa lo que no se oferta', detalle: a.aviso, destino: 'auditor', boton: 'Revisar productos' };
  const faltan = a.anexos.filter(x => !x.listo).map(x => x.titulo);
  if ((etapa === 'EN_PROCESO' || etapa === 'ANEXOS') && (!a.anexos.length || faltan.length)) return {
    n: 4, destino: 'anexos', boton: 'Preparar anexos',
    ...(faltan.length
      ? { titulo: faltan.length === 1 ? 'Falta 1 anexo' : `Faltan ${faltan.length} anexos`, detalle: `Falta: ${enLista(faltan.length > 3 ? [...faltan.slice(0, 3), `${faltan.length - 3} más`] : faltan)}.` }
      : { titulo: 'Prepara los anexos', detalle: 'Los productos están aprobados: ahora se llenan los formularios de la licitación.' }),
  };
  if (puntosPostular(a, dias).some(p => p.ok === false)) return { n: 5, titulo: 'Falta poco para postular', detalle: 'Revisa la lista final antes de subir la oferta.', destino: 'postulacion', boton: 'Revisar la oferta' };
  return dias !== null && dias < 0
    ? { n: 5, titulo: 'La licitación ya cerró', detalle: 'Si alcanzaron a subir la oferta, márcala como postulada. Si no, descártala con su motivo.', destino: 'postular', boton: 'Marcar como postulada' }
    : a.anexos.some(x => x.archivo)
      ? { n: 5, titulo: 'Confirma los anexos y postula', detalle: 'Algunos anexos se reconocieron en Documentos por su número. Ábrelos y confirma que son los finales; después sube la oferta en Mercado Público y márcala aquí.', destino: 'postular', boton: 'Marcar como postulada' }
      : { n: 5, titulo: 'Todo listo: postula en Mercado Público', detalle: 'Sube la oferta en Mercado Público y después márcala aquí como postulada.', destino: 'postular', boton: 'Marcar como postulada' };
}

// ── Barra de cada paso ───────────────────────────────────────────────────────
/** ok null = no se puede comprobar con los datos que hay: se muestra, pero no suma ni resta. */
export interface PuntoPaso { texto: string; ok: boolean | null }
/** total 0 = todavía no hay nada que contar. */
export interface BarraPaso { hechos: number; total: number; puntos: PuntoPaso[]; destino: DestinoPaso | null }

export const cierreEnDias = (dias: number) => (dias < 0 ? 'Ya cerró' : dias === 0 ? 'Cierra hoy' : dias === 1 ? 'Cierra mañana' : `Cierra en ${dias} días`);

function puntosPostular(a: AvanceNegocio, dias: number | null): PuntoPaso[] {
  const faltan = a.anexos.filter(x => !x.listo).length;
  const garantias = a.anexos.filter(x => /garant[ií]a.*seriedad|seriedad.*oferta|boleta/i.test(x.titulo));
  return [
    { texto: 'Productos aprobados', ok: a.sinAprobar === 0 && !a.aviso },
    puntoPresupuesto(a.presupuesto),
    { texto: !a.anexos.length ? 'La lista de anexos aún no se arma' : faltan ? `Anexos con su archivo (${faltan === 1 ? 'falta 1' : `faltan ${faltan}`})` : 'Anexos con su archivo', ok: a.anexos.length > 0 && !faltan },
    ...garantias.map(g => ({ texto: g.titulo, ok: g.listo })),
    { texto: dias === null ? 'Sin fecha de cierre' : cierreEnDias(dias), ok: dias === null || dias < 0 ? null : true },
  ];
}

const contar = (puntos: PuntoPaso[]) => ({ hechos: puntos.filter(p => p.ok).length, total: puntos.filter(p => p.ok !== null).length, puntos });

/** Las 5 barras, en el orden de PASOS_NEGOCIO. `porVer` sin definir = la decisión no se cuenta por pestañas. */
export function barrasNegocio(etapa: string, a: AvanceNegocio | null, porVer: string[] | undefined, dias: number | null): BarraPaso[] {
  const decidir: BarraPaso = etapa !== 'ASIGNADO' ? { hechos: 0, total: 0, puntos: [{ texto: 'Ya se decidió seguir con esta licitación', ok: true }], destino: 'viabilidad' }
    : porVer ? { ...contar(PASOS_VIABILIDAD.map(p => ({ texto: p.label, ok: !porVer.includes(p.label) }))), destino: 'viabilidad' }
    : { hechos: 0, total: 0, puntos: [{ texto: 'Revisa la viabilidad y decide si seguimos', ok: false }], destino: 'viabilidad' };
  if (!a) return [decidir, ...PASOS_NEGOCIO.slice(1).map((): BarraPaso => ({ hechos: 0, total: 0, puntos: [{ texto: 'Se abre cuando la licitación pase a «En proceso»', ok: null }], destino: null }))];
  const n = a.productos, de = (hechos: number) => `${hechos} de ${n}`;
  return [
    decidir,
    {
      hechos: a.cotizados, total: n, destino: n === 0 || a.sinCosto || a.presupuesto === 'pasa' ? 'costeo' : 'auditor',
      puntos: n === 0 ? [{ texto: 'Falta la lista de productos', ok: false }] : [
        { texto: `Con costo: ${de(n - a.sinCosto)}`, ok: !a.sinCosto },
        { texto: `Con cotización: ${de(n - a.sinCotizacion)}`, ok: !a.sinCotizacion },
        puntoPresupuesto(a.presupuesto),
      ],
    },
    {
      hechos: n - a.sinAprobar, total: n, destino: 'auditor',
      puntos: [
        { texto: `Aprobados: ${de(n - a.sinAprobar)}`, ok: n > 0 && !a.sinAprobar },
        ...(a.enAprobacion ? [{ texto: `Esperando respuesta: ${a.enAprobacion}`, ok: null }] : []),
        ...(a.rechazados ? [{ texto: `Rechazados: ${a.rechazados}${a.motivoRechazo ? ` · ${a.motivoRechazo}` : ''}`, ok: false }] : []),
        ...(a.aviso ? [{ texto: a.aviso, ok: false }] : []),
      ],
    },
    {
      hechos: a.anexos.filter(x => x.listo).length, total: a.anexos.length, destino: 'anexos',
      puntos: a.anexos.length ? a.anexos.map(x => ({ texto: x.observado ? `${x.titulo} (observado: hay que corregirlo)` : x.archivo ? `${x.titulo} · en Documentos: ${x.archivo}` : x.titulo, ok: x.listo })) : [{ texto: 'La lista de anexos aún no se arma', ok: null }],
    },
    { ...contar(puntosPostular(a, dias)), destino: 'postulacion' },
  ];
}

/** Color de la barra del paso actual: rojo = cierra hoy o mañana (o ya cerró), ámbar = 2 o 3 días. Con todo listo no se alarma, salvo que ya haya cerrado. */
export function tonoBarra(dias: number | null, listo: boolean): 'normal' | 'ambar' | 'rojo' {
  if (dias === null || (listo && dias >= 0)) return 'normal';
  return dias <= 1 ? 'rojo' : dias <= 3 ? 'ambar' : 'normal';
}

// ── Revisiones antes de seguir ───────────────────────────────────────────────
// Lo que antes eran avisos sueltos (elegir líneas, confirmar un dato dudoso) pasa por la MISMA tarjeta guía, de a uno.
export interface DatoDudoso { clave: string; dato?: string; razon?: string }
export interface Revision { clave: string; tipo: 'lineas' | 'dato' | 'adjudicacion'; titulo: string; detalle: string }

export function revisionesPendientes(etapa: string, lineasPorElegir: number, dudosos: DatoDudoso[]): Revision[] {
  if (etapa !== 'ASIGNADO' && etapa !== 'EN_PROCESO') return [];
  const out: Revision[] = [];
  if (lineasPorElegir > 0) out.push({ clave: 'lineas', tipo: 'lineas', titulo: 'Elige a qué líneas vamos', detalle: `La licitación es por línea (${lineasPorElegir}). Lo que marques manda en el costeo y en el Auditor.` });
  for (const d of dudosos) {
    const dato = String(d.dato || 'un dato');
    out.push({
      clave: d.clave, tipo: d.clave === 'adjudicacion' ? 'adjudicacion' : 'dato',
      titulo: `Confirma ${dato.charAt(0).toLowerCase()}${dato.slice(1)}`,
      detalle: `${String(d.razon || '').charAt(0).toUpperCase()}${String(d.razon || '').slice(1)}`.replace(/\.?$/, '.'),
    });
  }
  return out;
}
