// app/lib/banco-match-core.ts
// MATCH ENTRE PAGOS DEL BANCO Y ÓRDENES DE COMPRA (docs/memoria/bancos.md, 2026-12-11). Sin imports: lo usan el servidor y las pruebas.
// La descripción del banco no trae N.º de OC ni RUT («TRANSFERENCIA A Santander PARA Comercial Artículos de Seguridad…»),
// así que se cruza por MONTO (uno o varios movimientos que sumen lo que falta pagar) + NOMBRE del proveedor + FECHA.
// Solo PROPONE: nada se registra hasta que una persona confirma. Prefiere no proponer a proponer mal.

export const TOLERANCIA = 100; // misma diferencia que se perdona en compras-pagos-oc-core (redondeos)

export interface MovimientoBanco { id: number; fecha: string; descripcion: string; cargo: number }
export interface OcPorPagar {
  folio: string; proveedorNombre: string | null;
  /** Lo que hay que pagar en total (OC o facturas vigentes). */
  debido: number | null;
  /** Lo ya registrado como pago. */
  pagado: number;
  /** Fecha desde la que el pago es creíble (fecha de la OC); null = sin filtro. */
  desde?: string | null;
}
export interface Propuesta {
  ocFolio: string; proveedorNombre: string | null;
  movimientos: MovimientoBanco[];
  monto: number;
  confianza: 'alta' | 'media';
  /** Tipo que se registraría para cada movimiento, en el mismo orden. */
  tipos: Array<'ANTICIPO' | 'PAGO_TOTAL' | 'SALDO'>;
  motivo: string;
}

const RELLENO = new Set(['SPA', 'LTDA', 'LIMITADA', 'SA', 'S', 'A', 'EIRL', 'E', 'I', 'R', 'L', 'CIA', 'Y', 'DE', 'DEL', 'LA', 'LAS', 'LOS', 'EL', 'EN', 'CHILE', 'SOCIEDAD', 'ANONIMA', 'COMERCIAL', 'COMERCIALIZADORA', 'SERVICIOS', 'INVERSIONES', 'IMPORTADORA', 'DISTRIBUIDORA', 'EMPRESA']);

/** Quita acentos, símbolos y términos legales; deja las palabras que identifican al proveedor. */
export function palabrasProveedor(nombre: string | null | undefined): string[] {
  const limpio = (nombre ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9 ]+/g, ' ');
  return [...new Set(limpio.split(/\s+/).filter(p => p.length >= 3 && !RELLENO.has(p)))];
}

/** Nombre del destinatario dentro de la descripción del banco: lo que va después de « PARA ». */
export function destinatario(descripcion: string): string | null {
  const m = /\bPARA\s+(.+)$/i.exec(descripcion.trim());
  return m ? m[1].trim() : null;
}

/** 0..1: qué parte de las palabras del nombre más corto aparece en el otro. */
export function parecido(a: string | null | undefined, b: string | null | undefined): number {
  const pa = palabrasProveedor(a), pb = palabrasProveedor(b);
  if (!pa.length || !pb.length) return 0;
  const [corto, largo] = pa.length <= pb.length ? [pa, pb] : [pb, pa];
  const comunes = corto.filter(p => largo.some(q => q === p || (p.length >= 5 && q.length >= 5 && (q.startsWith(p) || p.startsWith(q))))).length;
  return comunes / corto.length;
}

/** Subconjuntos de hasta `max` movimientos cuya suma da `objetivo` (±tolerancia), de los más chicos a los más grandes. */
function sumas(movs: MovimientoBanco[], objetivo: number, max = 4): MovimientoBanco[][] {
  const out: MovimientoBanco[][] = [];
  const rec = (desde: number, acum: MovimientoBanco[], suma: number) => {
    if (acum.length && Math.abs(suma - objetivo) <= TOLERANCIA) out.push([...acum]);
    if (acum.length >= max || suma > objetivo + TOLERANCIA) return;
    for (let i = desde; i < movs.length; i++) rec(i + 1, [...acum, movs[i]], suma + movs[i].cargo);
  };
  rec(0, [], 0);
  return out.sort((x, y) => x.length - y.length);
}

/**
 * Propone, por OC con plata por pagar, qué movimientos del banco la pagaron.
 * Cada movimiento se usa en una sola propuesta. Orden de prioridad: confianza alta antes que media, un movimiento antes que varios.
 */
export function proponerPagos(movimientos: MovimientoBanco[], ocs: OcPorPagar[], umbralNombre = 0.5): Propuesta[] {
  const cargos = movimientos.filter(m => m.cargo > 0);
  const candidatas: Array<Propuesta & { orden: number }> = [];
  for (const oc of ocs) {
    if (oc.debido == null || oc.debido <= 0) continue;
    const falta = oc.debido - oc.pagado;
    if (falta <= TOLERANCIA) continue; // ya está pagada
    const delProveedor = cargos
      .map(m => ({ m, p: parecido(destinatario(m.descripcion), oc.proveedorNombre) }))
      .filter(x => x.p >= umbralNombre && (!oc.desde || x.m.fecha >= oc.desde));
    if (!delProveedor.length) continue;
    const mejor = Math.max(...delProveedor.map(x => x.p));
    // Con pagos previos solo se busca el saldo; sin pagos previos puede ser el total o el total en partes.
    for (const set of sumas(delProveedor.map(x => x.m), falta).slice(0, 3)) {
      const ordenado = [...set].sort((a, b) => a.fecha.localeCompare(b.fecha) || a.id - b.id);
      const hayPrevios = oc.pagado > 0;
      const tipos = ordenado.map((_, i): Propuesta['tipos'][number] =>
        ordenado.length === 1 ? (hayPrevios ? 'SALDO' : 'PAGO_TOTAL') : (i === ordenado.length - 1 ? 'SALDO' : 'ANTICIPO'));
      candidatas.push({
        ocFolio: oc.folio, proveedorNombre: oc.proveedorNombre, movimientos: ordenado,
        monto: ordenado.reduce((s, m) => s + m.cargo, 0),
        confianza: mejor >= 0.8 ? 'alta' : 'media', tipos,
        motivo: ordenado.length === 1 ? 'Un pago del banco por el monto que faltaba, al mismo proveedor.' : `${ordenado.length} pagos del banco al mismo proveedor que suman lo que faltaba.`,
        orden: (mejor >= 0.8 ? 0 : 100) + ordenado.length,
      });
      break; // una sola propuesta por OC: la de menos movimientos
    }
  }
  candidatas.sort((a, b) => a.orden - b.orden);
  const usados = new Set<number>(), vistas = new Set<string>(), res: Propuesta[] = [];
  for (const c of candidatas) {
    if (vistas.has(c.ocFolio) || c.movimientos.some(m => usados.has(m.id))) continue;
    c.movimientos.forEach(m => usados.add(m.id));
    vistas.add(c.ocFolio);
    const { orden: _o, ...p } = c;
    res.push(p);
  }
  // Segunda pasada — ABONOS: una OC que se paga en partes no cuadra todavía con un monto exacto. Los pagos al mismo proveedor
  // que quedan libres y no completan lo que falta se proponen como anticipo/abono (en orden de fecha, mientras no pasen de lo que falta).
  for (const oc of ocs) {
    if (oc.debido == null || oc.debido <= 0 || vistas.has(oc.folio)) continue;
    const falta = oc.debido - oc.pagado;
    if (falta <= TOLERANCIA) continue;
    const libres = cargos
      .filter(m => !usados.has(m.id) && (!oc.desde || m.fecha >= oc.desde))
      .map(m => ({ m, p: parecido(destinatario(m.descripcion), oc.proveedorNombre) }))
      .filter(x => x.p >= umbralNombre)
      .sort((x, y) => x.m.fecha.localeCompare(y.m.fecha) || x.m.id - y.m.id);
    const elegidos: MovimientoBanco[] = [];
    let suma = 0;
    for (const x of libres) {
      if (suma + x.m.cargo > falta - TOLERANCIA) continue; // pasaría de lo que falta: no es un abono de esta OC
      elegidos.push(x.m); suma += x.m.cargo;
    }
    if (!elegidos.length) continue;
    elegidos.forEach(m => usados.add(m.id));
    vistas.add(oc.folio);
    res.push({
      ocFolio: oc.folio, proveedorNombre: oc.proveedorNombre, movimientos: elegidos, monto: suma,
      confianza: 'media', tipos: elegidos.map(() => 'ANTICIPO' as const),
      motivo: `Abono parcial: queda por pagar $${Math.round(falta - suma).toLocaleString('es-CL')}.`,
    });
  }
  return res;
}
