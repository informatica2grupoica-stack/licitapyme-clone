// CONTROL CONTRA GUÍAS DUPLICADAS (30-nov-2026, pedido del dueño). Pura, sin base de datos ni red, para poder probarla.
// Una licitación puede tener varias guías (2827-72-LP26: 20 + 20 + 45 tinetas), así que no se bloquea «una por licitación»: se bloquea lo que
// pase de lo vendido (monto de la OC del cliente) o de lo comprado de cada producto (OC de compra en Obuma, mismo código).

const TOLERANCIA = 0.005;   // redondeos de precio unitario

export interface LineaGuiaControl { codigo: string | null; nombre: string; cantidad: number }
export interface GuiaExistente { folio: string; fecha: string; neto: number; /** Líneas leídas de su XML; null = no se pudo leer. */ lineas: LineaGuiaControl[] | null }

export interface EntradaControlGuia {
  /** Guías vigentes de venta del negocio, recién consultadas en Obuma (sin anuladas). */
  existentes: GuiaExistente[];
  nueva: { neto: number; esVenta: boolean; lineas: LineaGuiaControl[] };
  /** Neto de la OC del cliente; null = no está registrada. */
  ocClienteNeto: number | null;
  /** Unidades compradas por código de producto (OC de compra vigentes en Obuma). */
  compradoPorCodigo: Record<string, number>;
}

export interface ControlGuia {
  /** Motivos que impiden crear la guía. Vacío = se puede. */
  bloqueos: string[];
  existentes: Array<{ folio: string; fecha: string; neto: number }>;
  netoYaDespachado: number;
  /** Lo que falta por despachar según la OC del cliente; null = sin OC. */
  netoPendiente: number | null;
}

const clp = (n: number) => '$' + Math.round(n).toLocaleString('es-CL');
const unidades = (ls: LineaGuiaControl[], codigo: string) => ls.filter(l => l.codigo === codigo).reduce((s, l) => s + l.cantidad, 0);
const folios = (g: GuiaExistente[]) => g.map(x => x.folio).join(', ');

export function controlarGuia(e: EntradaControlGuia): ControlGuia {
  const bloqueos: string[] = [];
  const yaDespachado = e.existentes.reduce((s, g) => s + g.neto, 0);
  const oc = e.ocClienteNeto != null && e.ocClienteNeto > 0 ? e.ocClienteNeto : null;

  if (e.nueva.esVenta && e.existentes.length) {
    if (oc == null) {
      bloqueos.push(`Ya hay guía(s) de esta licitación (${folios(e.existentes)}) y no está registrada la OC del cliente: no se puede saber cuánto falta. Hazla en Obuma.`);
    } else if (yaDespachado + e.nueva.neto > oc * (1 + TOLERANCIA)) {
      bloqueos.push(`Se pasaría de lo vendido: las guías ${folios(e.existentes)} ya suman ${clp(yaDespachado)} neto, esta es de ${clp(e.nueva.neto)} y la OC del cliente es de ${clp(oc)}.`);
    }
    const sinDetalle = e.existentes.filter(g => g.lineas == null);
    if (sinDetalle.length) bloqueos.push(`No se pudo leer el detalle de la(s) guía(s) ${folios(sinDetalle)}: sin eso no se pueden comparar las cantidades. Reintenta o revisa en Obuma.`);
  } else if (e.nueva.esVenta && oc != null && e.nueva.neto > oc * (1 + TOLERANCIA)) {
    bloqueos.push(`La guía (${clp(e.nueva.neto)} neto) es mayor que la OC del cliente (${clp(oc)}).`);
  }

  if (e.nueva.esVenta) {
    for (const codigo of new Set(e.nueva.lineas.map(l => l.codigo).filter((c): c is string => !!c))) {
      const comprado = e.compradoPorCodigo[codigo];
      const antes = e.existentes.reduce((s, g) => s + unidades(g.lineas ?? [], codigo), 0);
      const ahora = unidades(e.nueva.lineas, codigo);
      if (comprado != null && antes > 0 && antes + ahora > comprado) {
        const nombre = e.nueva.lineas.find(l => l.codigo === codigo)!.nombre.slice(0, 60);
        bloqueos.push(`«${nombre}»: ya se despacharon ${antes} y esta guía lleva ${ahora}; en las OC de compra hay ${comprado}.`);
      }
    }
  }

  return {
    bloqueos,
    existentes: e.existentes.map(g => ({ folio: g.folio, fecha: g.fecha, neto: g.neto })),
    netoYaDespachado: yaDespachado,
    netoPendiente: oc == null ? null : Math.max(0, oc - yaDespachado),
  };
}

/** Guía PARCIAL: la persona cambia cantidades o quita líneas del borrador (que parte con la OC de compra completa). `cambios` va por línea:
 *  sin dato = la cantidad de la OC; 0 = línea quitada. No se puede poner más que lo de la OC ni un número que no se entienda: queda como error. */
export function aplicarCantidades<T extends { clave: string; nombre: string; cantidad: number }>(lineas: T[], cambios: Record<string, unknown>) {
  const incluidas: Array<T & { cantidadOc: number }> = [], quitadas: Array<T & { cantidadOc: number }> = [], errores: string[] = [];
  for (const l of lineas) {
    const pedida = cambios[l.clave];
    const base = { ...l, cantidadOc: l.cantidad };
    if (pedida === undefined || pedida === null) { incluidas.push(base); continue; }
    const n = typeof pedida === 'number' ? pedida : String(pedida).trim() === '' ? NaN : Number(String(pedida).trim().replace(',', '.'));
    if (n === 0) { quitadas.push(base); continue; }
    if (!Number.isFinite(n) || n < 0) { errores.push(`la cantidad de «${l.nombre.slice(0, 50)}»`); incluidas.push(base); continue; }
    if (n > l.cantidad) errores.push(`«${l.nombre.slice(0, 50)}»: pusiste ${n} y la OC trae ${l.cantidad}`);
    incluidas.push({ ...base, cantidad: n });
  }
  if (!incluidas.length) errores.push('al menos una línea en la guía');
  return { incluidas, quitadas, errores };
}

/** Identificador del despacho que se manda como `venta_external_id`: el mismo intento siempre da el mismo valor, así Obuma puede rechazar la copia.
 *  `emitidas` = todas las guías del negocio que ya hay en Obuma, anuladas incluidas. */
export const idExternoGuia = (negocioId: number, folioOc: string, emitidas: number) => `LK-GD-${negocioId}-${folioOc}-${emitidas + 1}`;

/** La persona confirmó el borrador viendo ciertas guías: si al enviar hay otra (alguien la hizo a mano), no se manda. */
export const guiasNuevasDesdeElBorrador = (vistas: string[], actuales: string[]) => actuales.filter(f => !vistas.includes(f));
