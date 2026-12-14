// app/lib/banco-match-core.ts
// MATCH ENTRE PAGOS DEL BANCO Y ÓRDENES DE COMPRA (docs/memoria/bancos.md, 2026-12-11). Sin imports: lo usan el servidor y las pruebas.
// Cada transferencia se guarda como «TRANSFERENCIA A <banco> PARA <nombre> · RUT <rut> · Asunto: <texto>».
//  1.º Si el ASUNTO nombra la OC («ABONO 2 OC 4148»), es de esa OC y de ninguna otra.
//  2.º Si no, se cruza por proveedor (RUT; si falta, nombre) + MONTO + FECHA.
//  3.º Las COMPRAS CON DÉBITO («COMPRA CON DÉBITO EN <comercio>», sin RUT ni OC): nombre del comercio + monto, o solo el monto
//      si hay UNA compra y UNA orden con ese valor. Siempre «Revísalo».
// Solo PROPONE: nada se registra hasta que una persona confirma. Prefiere no proponer a proponer mal.

export const TOLERANCIA = 100; // misma diferencia que se perdona en compras-pagos-oc-core (redondeos)

export interface MovimientoBanco { id: number; fecha: string; descripcion: string; cargo: number; documento?: string | null; banco?: string }
export interface OcPorPagar {
  folio: string; proveedorNombre: string | null; proveedorRut?: string | null;
  /** Montos de pagos ya registrados a mano: la transferencia que corresponde a cada uno no se propone de nuevo. */
  montosRegistrados?: number[];
  /** Lo que hay que pagar en total (OC o facturas vigentes). */
  debido: number | null;
  /** Total de la OC: la factura registrada puede sumar menos (faltan facturas) y los pagos llegar hasta la orden. */
  total?: number | null;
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
  /** Qué datos coinciden entre la orden y las transferencias; el RUT primero. null = falta el dato en alguno de los dos. */
  coincide?: { rut: boolean | null; nombre: boolean; oc: boolean; monto: boolean };
}

const RELLENO = new Set(['SPA', 'LTDA', 'LIMITADA', 'SA', 'S', 'A', 'EIRL', 'E', 'I', 'R', 'L', 'CIA', 'Y', 'DE', 'DEL', 'LA', 'LAS', 'LOS', 'EL', 'EN', 'CHILE', 'SOCIEDAD', 'ANONIMA', 'COMERCIAL', 'COMERCIALIZADORA', 'SERVICIOS', 'INVERSIONES', 'IMPORTADORA', 'DISTRIBUIDORA', 'EMPRESA']);

/** Quita acentos, símbolos y términos legales; deja las palabras que identifican al proveedor. */
export function palabrasProveedor(nombre: string | null | undefined): string[] {
  const limpio = (nombre ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9 ]+/g, ' ');
  return [...new Set(limpio.split(/\s+/).filter(p => p.length >= 3 && !RELLENO.has(p)))];
}

export const soloRut = (r: string | null | undefined) => (r ?? '').toUpperCase().replace(/[^0-9K]/g, '').replace(/^0+/, '');

export const PREFIJO_DEBITO = 'COMPRA CON DÉBITO EN ';
const MARGEN_SOLO_MONTO = 5; // sin nombre que ayude, el monto tiene que ser prácticamente exacto
export const descripcionCompra = (comercio: string) => PREFIJO_DEBITO + comercio.replace(/·/g, '-');
export const comercioDe = (d: string) => d.startsWith(PREFIJO_DEBITO) ? d.slice(PREFIJO_DEBITO.length) : null;
/** A quién se le pagó: el destinatario de la transferencia o el comercio de la compra. */
const contraparte = (d: string) => comercioDe(d) ?? destinatario(d);

export function descripcionTransferencia(t: { banco: string; nombre: string; rut: string; asunto: string }): string {
  const limpio = (s: string) => s.replace(/·/g, '-');   // «·» separa los campos: un nombre no puede hacerse pasar por otro RUT u otra OC
  return `TRANSFERENCIA A ${limpio(t.banco)} PARA ${limpio(t.nombre)} · RUT ${soloRut(t.rut)} · Asunto: ${limpio(t.asunto)}`;
}

/** Nombre del destinatario dentro de la descripción: lo que va después de « PARA » (sin el RUT ni el asunto). */
export function destinatario(descripcion: string): string | null {
  const m = /\bPARA\s+(.+?)(?:\s+·\s+RUT\b.*)?$/i.exec(descripcion.trim());
  return m ? m[1].trim() : null;
}

/** Folios de OC escritos en el asunto: «OC 4148», «OC N° 4138», «MP-2026-0001». */
export function foliosDelAsunto(descripcion: string): string[] {
  const asunto = /· Asunto:\s*(.*)$/.exec(descripcion)?.[1] ?? '';
  const propias = asunto.match(/\bMP-\d{4}-\d+\b/gi) ?? [];
  const obuma = [...asunto.matchAll(/(?<![A-Za-z])OC\s*(?:N\s*[°º.]*\s*)?[:#]?\s*(\d{3,7})(?![-\d])/gi)].map(x => x[1]);
  return [...new Set([...propias.map(x => x.toUpperCase()), ...obuma])];
}

/** 0..1: ¿el destinatario es el proveedor? Con los dos RUT manda el RUT; si falta alguno, el nombre. */
function esProveedor(m: MovimientoBanco, oc: OcPorPagar): number {
  const a = /· RUT (\w+)/.exec(m.descripcion)?.[1] ?? '', b = soloRut(oc.proveedorRut);
  if (a && b) return a === b ? 1 : 0;
  return parecido(destinatario(m.descripcion), oc.proveedorNombre);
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
  let cargos = movimientos.filter(m => m.cargo > 0 && comercioDe(m.descripcion) == null);
  let debitos = movimientos.filter(m => m.cargo > 0 && comercioDe(m.descripcion) != null);
  for (const monto of ocs.flatMap(o => o.montosRegistrados ?? [])) {
    const i = debitos.findIndex(m => Math.abs(m.cargo - monto) <= MARGEN_SOLO_MONTO);
    if (i >= 0) debitos = debitos.filter((_, j) => j !== i);
  }
  for (const oc of ocs) {
    for (const monto of oc.montosRegistrados ?? []) {
      const i = cargos.findIndex(m => Math.abs(m.cargo - monto) <= TOLERANCIA && (foliosDelAsunto(m.descripcion).includes(oc.folio)
        || (!foliosDelAsunto(m.descripcion).length && esProveedor(m, oc) >= umbralNombre)));
      if (i >= 0) cargos = cargos.filter((_, j) => j !== i);
    }
  }

  // Primera pasada — el asunto nombra la OC: es lo más certero (no importa la fecha ni cómo venga el nombre).
  const porAsunto: Propuesta[] = [];
  const conOc = new Set<string>();
  for (const oc of ocs) {
    if (oc.debido == null || oc.debido <= 0) continue;
    const falta = oc.debido - oc.pagado;
    if (falta <= TOLERANCIA) continue;
    const suyos = cargos.filter(m => foliosDelAsunto(m.descripcion).includes(oc.folio.toUpperCase())).sort((a, b) => a.fecha.localeCompare(b.fecha) || a.id - b.id);
    // Si el asunto nombra la OC, salen TODAS (lo pidió el dueño): si se pasan de lo que falta, se avisa; no se esconde ninguna.
    const elegidos = suyos;
    if (!elegidos.length) continue;
    const suma = elegidos.reduce((s, m) => s + m.cargo, 0);
    const pesos = (n: number) => `$${Math.round(n).toLocaleString('es-CL')}`;
    const sobreOrden = suma > Math.max(oc.total ?? 0, oc.debido) - oc.pagado + TOLERANCIA;
    const sobreFactura = !sobreOrden && suma > falta + TOLERANCIA;
    const completa = suma >= falta - TOLERANCIA;
    const coincide = elegidos.every(m => esProveedor(m, oc) >= umbralNombre);
    conOc.add(oc.folio);
    porAsunto.push({
      ocFolio: oc.folio, proveedorNombre: oc.proveedorNombre, movimientos: elegidos, monto: suma,
      confianza: coincide && !sobreOrden ? 'alta' : 'media',
      tipos: elegidos.map((_, i) => !completa || i < elegidos.length - 1 ? 'ANTICIPO' : (oc.pagado > 0 || elegidos.length > 1 ? 'SALDO' : 'PAGO_TOTAL')),
      motivo: `El asunto de la transferencia dice OC ${oc.folio}.${coincide ? '' : ' Ojo: el destinatario no es el proveedor de la OC.'}${completa ? '' : ` Queda por pagar ${pesos(falta - suma)}.`}${sobreOrden ? ` Ojo: suman ${pesos(suma)} y faltaban ${pesos(falta)}; revisa que ninguna esté repetida.` : ''}${sobreFactura ? ` Ojo: la factura registrada suma ${pesos(oc.debido)}, menos que la orden (${pesos(oc.total ?? 0)}).` : ''}`,
    });
  }
  // Una transferencia que nombra alguna OC (de este negocio o de otro) no se adivina para otra.
  cargos = cargos.filter(m => !foliosDelAsunto(m.descripcion).length);

  const candidatas: Array<Propuesta & { orden: number }> = [];
  for (const oc of ocs) {
    if (oc.debido == null || oc.debido <= 0 || conOc.has(oc.folio)) continue;
    const falta = oc.debido - oc.pagado;
    if (falta <= TOLERANCIA) continue; // ya está pagada
    const delProveedor = cargos
      .map(m => ({ m, p: esProveedor(m, oc) }))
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
  const usados = new Set<number>(), vistas = new Set<string>(conOc), res: Propuesta[] = [...porAsunto];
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
      .map(m => ({ m, p: esProveedor(m, oc) }))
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
  // Tercera pasada — compras con débito para las órdenes que siguen sin propuesta.
  const pendientes = () => ocs.filter(o => o.debido != null && o.debido > 0 && !vistas.has(o.folio) && o.debido - o.pagado > TOLERANCIA);
  for (const porNombre of [true, false]) {
    for (const oc of pendientes()) {
      const falta = oc.debido! - oc.pagado;
      const libres = debitos.filter(m => !usados.has(m.id) && (!oc.desde || m.fecha >= oc.desde));
      let elegidos: MovimientoBanco[] | undefined;
      if (porNombre) {
        elegidos = sumas(libres.filter(m => parecido(comercioDe(m.descripcion), oc.proveedorNombre) >= umbralNombre), falta)[0];
      } else {
        const mismos = libres.filter(m => Math.abs(m.cargo - falta) <= MARGEN_SOLO_MONTO);
        const otras = pendientes().filter(o => Math.abs(o.debido! - o.pagado - falta) <= MARGEN_SOLO_MONTO);
        if (mismos.length === 1 && otras.length === 1) elegidos = mismos;
      }
      if (!elegidos) continue;
      elegidos = [...elegidos].sort((a, b) => a.fecha.localeCompare(b.fecha) || a.id - b.id);
      elegidos.forEach(m => usados.add(m.id));
      vistas.add(oc.folio);
      res.push({
        ocFolio: oc.folio, proveedorNombre: oc.proveedorNombre, movimientos: elegidos, monto: elegidos.reduce((s, m) => s + m.cargo, 0),
        confianza: 'media',
        tipos: elegidos.map((_, i): Propuesta['tipos'][number] => i < elegidos!.length - 1 ? 'ANTICIPO' : (oc.pagado > 0 || elegidos!.length > 1 ? 'SALDO' : 'PAGO_TOTAL')),
        motivo: porNombre ? 'Compra con débito en un comercio con el nombre del proveedor y el monto que faltaba.'
          : 'Compra con débito por el monto exacto que faltaba. El nombre del comercio no coincide: revísalo.',
      });
    }
  }
  return res.map(p => {
    const oc = ocs.find(o => o.folio === p.ocFolio)!;
    const rutOc = soloRut(oc.proveedorRut), ruts = p.movimientos.map(m => /· RUT (\w+)/.exec(m.descripcion)?.[1] ?? '');
    return {
      ...p,
      coincide: {
        rut: rutOc && ruts.every(Boolean) ? ruts.every(r => r === rutOc) : null,
        nombre: p.movimientos.every(m => parecido(contraparte(m.descripcion), oc.proveedorNombre) >= umbralNombre),
        oc: p.movimientos.every(m => foliosDelAsunto(m.descripcion).includes(oc.folio.toUpperCase())),
        monto: Math.abs(p.monto - ((oc.debido ?? 0) - oc.pagado)) <= TOLERANCIA || Math.abs(p.monto - ((oc.total ?? 0) - oc.pagado)) <= TOLERANCIA,
      },
    };
  });
}
