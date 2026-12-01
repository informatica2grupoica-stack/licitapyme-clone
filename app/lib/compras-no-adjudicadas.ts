// app/lib/compras-no-adjudicadas.ts
// LÍNEAS OFERTADAS PERO NO GANADAS (6-oct-2026) — decisión PURA, para poder probarla sin base de datos.
//
// CASO REAL 1173418-1-LE26 (negocio 457): se ofertaron 4 líneas y el acta de MP adjudicó 3 a
// nosotros; la cuarta (mesón) se la llevó otro proveedor. Compras igual mostraba las 4 como trabajo
// por hacer: la perdida inflaba "sin cotización", impedía la cobertura total (nunca llegaba a
// ENTREGADO) y se podía cotizar/comprar algo que nadie nos va a pagar.
//
// "NO_ADJUDICADA" NO es una renuncia (§14.5): renunciar es dejar una línea GANADA y requiere
// propuesta + aprobación del jefe de ventas. Esto es un hecho del acta, no una decisión de Compras,
// así que se aplica solo y no pide aprobación. La fila no se borra: queda atenuada como referencia.
//
// SOLO LICITACIONES POR LÍNEA CON ADJUDICACIÓN PARCIAL. Una adjudicación global (sin líneas
// separadas en el acta, o con una sola) no entra por acá y no se toca.
//
// PRINCIPIO: ante la duda, NO marcar. Marcar de más esconde una línea que sí hay que comprar (plata
// perdida); marcar de menos solo deja una línea de referencia visible. Por eso cada marca exige
// evidencia positiva (el acta nombra OTRO proveedor para ese correlativo) y que la numeración del
// costeo calce con la del acta (en 1114-12-LE26 no calzaba: mismo motivo por el que el poblado no
// filtra por acta).

/** Subestados que salen del cómputo de cobertura, KPIs y listas de trabajo. */
export const SUBESTADOS_FUERA_DE_COBERTURA = ['RENUNCIADO', 'NO_ADJUDICADA'] as const;

export const esSubestadoFuera = (s: string | null | undefined): boolean =>
  (SUBESTADOS_FUERA_DE_COBERTURA as readonly string[]).includes(String(s));

export interface ProductoParaDecidir { id: number; correlativo: number | null; subestado: string }
export interface LineaActaParaDecidir {
  correlativo?: number | null;
  rutProveedor: string | null;
  proveedor: string | null;
  montoUnitario: number | null;
  esNuestra?: boolean;
}

export interface DecisionNoAdjudicadas {
  /** Productos que pasan a NO_ADJUDICADA. */
  marcar: number[];
  /** Productos NO_ADJUDICADA que el acta ahora dice que SÍ son nuestros (RUT agregado, acta corregida). */
  restaurar: number[];
  /** Línea perdida pero con la compra ya avanzada: NO se toca, hay que mirarla a mano. */
  conflictos: Array<{ productoId: number; correlativo: number; subestado: string }>;
  /** Por qué no se evaluó nada (null = se evaluó). */
  omitido: string | null;
  /** Aviso REAL para la pantalla: el acta separa líneas y hay más productos activos que líneas ganadas,
   *  pero no se pudo cruzar por número. Solo se emite con esa evidencia; nunca por simple sospecha. */
  revisarAMano: string | null;
}

const vacia = (omitido: string | null): DecisionNoAdjudicadas => ({ marcar: [], restaurar: [], conflictos: [], omitido, revisarAMano: null });

function sinCruce(motivo: string, activos: number, ganadas: number): DecisionNoAdjudicadas {
  const d = vacia(motivo);
  if (ganadas > 0 && activos > ganadas) {
    d.revisarAMano = `El acta de MP nos adjudicó ${ganadas} línea(s) pero Compras tiene ${activos} producto(s) activos, y no se pudo cruzar por número de línea (${motivo.replace(/: no se toca nada\.?$/, '').toLowerCase()}). Revisa en el acta cuáles se ganaron y renuncia a mano las que no.`;
  }
  return d;
}

/** Solo estos estados admiten pasar a NO_ADJUDICADA solos: todavía no se compró nada. */
const ESTADOS_SIN_COMPRA = ['PENDIENTE', 'COTIZANDO'];

export function decidirNoAdjudicadas(
  productos: ProductoParaDecidir[],
  lineasActa: LineaActaParaDecidir[],
  actaAdjudicada: boolean,
  /** La decisión que ya usa la venta (compras-lineas-ganadas), solo si el costeo es por línea. */
  venta?: { modo: string; ganadas: number[]; excluir: number[] } | null,
): DecisionNoAdjudicadas {
  if (!actaAdjudicada) return vacia('El acta de MP todavía no confirma la adjudicación.');

  // El acta de MP solo lista lo adjudicado: una línea desierta o a la que no se postuló NO aparece (1191688-50-LE26, negocio 296:
  // el acta traía solo la línea 1 y se tomaba como «global»). Si la venta ya descartó líneas (montos que cuadran o respuesta de
  // una persona), los productos siguen esa misma decisión. Sin ningún producto en lo ganado no hay prueba de que la numeración calce.
  const enLinea = (p: ProductoParaDecidir, lineas: number[]) => p.correlativo != null && lineas.includes(Number(p.correlativo));
  if (venta && (venta.modo === 'acta' || venta.modo === 'manual') && venta.excluir.length && productos.some(p => enLinea(p, venta.ganadas))) {
    const d = vacia(null);
    for (const p of productos) {
      if (enLinea(p, venta.ganadas)) { if (p.subestado === 'NO_ADJUDICADA') d.restaurar.push(p.id); continue; }
      if (!enLinea(p, venta.excluir) || esSubestadoFuera(p.subestado)) continue;
      if (ESTADOS_SIN_COMPRA.includes(p.subestado)) d.marcar.push(p.id);
      else d.conflictos.push({ productoId: p.id, correlativo: Number(p.correlativo), subestado: p.subestado });
    }
    return d;
  }

  const lineas = lineasActa.filter(l => Number.isFinite(Number(l?.correlativo)));
  // Adjudicación global: sin desglose por línea (0) o con una sola → no es el caso de este módulo.
  if (lineas.length < 2) return vacia('Adjudicación global (el acta no separa líneas): no aplica.');

  const porCorrelativo = new Map<number, LineaActaParaDecidir>();
  for (const l of lineas) {
    const c = Number(l.correlativo);
    if (porCorrelativo.has(c)) return vacia('El acta repite correlativos: no se puede cruzar con seguridad.');
    porCorrelativo.set(c, l);
  }
  if (!lineas.some(l => l.esNuestra)) return vacia('El acta no marca ninguna línea como nuestra: no se toca nada.');

  const conCorrelativo = productos.filter(p => p.correlativo != null);
  const activos = productos.filter(p => !esSubestadoFuera(p.subestado)).length;
  const ganadas = lineas.filter(l => l.esNuestra).length;
  const vistos = new Set<number>();
  let hayRepetidos = false;
  for (const p of conCorrelativo) {
    const c = Number(p.correlativo);
    if (vistos.has(c)) hayRepetidos = true;
    vistos.add(c);
    if (!porCorrelativo.has(c)) return sinCruce('La numeración del costeo no calza con la del acta: no se toca nada.', activos, ganadas);
  }
  // Varios productos bajo el mismo número de línea (caso 2827-72-LP26: 18 productos en las líneas 1 a 4 del acta) solo se
  // aceptan si los números del costeo son EXACTAMENTE los del acta: el costeo está agrupado por línea del llamado. Con
  // cualquier hueco (un número del acta sin productos) sigue sin haber cruce seguro y no se toca nada.
  // Caso 2378-117-LP26: se postuló a las líneas 1 y 5 de 5 (las 2 a 4 no tienen productos) y se ganó la 5. Si hay productos
  // agrupados por línea (una numeración ordinal no se repite) y al menos una línea GANADA tiene productos, los números son
  // los de la licitación aunque falten líneas: se pueden marcar las ajenas. Sin ninguna ganada con productos, no hay prueba.
  const hayGanadaConProductos = conCorrelativo.some(p => porCorrelativo.get(Number(p.correlativo))?.esNuestra);
  if (hayRepetidos && vistos.size !== porCorrelativo.size && !hayGanadaConProductos) {
    return sinCruce('Hay productos con el mismo correlativo: no se puede cruzar con seguridad.', activos, ganadas);
  }

  const d = vacia(null);
  for (const p of conCorrelativo) {
    const linea = porCorrelativo.get(Number(p.correlativo))!;
    if (linea.esNuestra) {
      if (p.subestado === 'NO_ADJUDICADA') d.restaurar.push(p.id);
      continue;
    }
    // Evidencia positiva: el acta nombra a OTRO adjudicatario. Sin RUT es "dato desconocido", no "perdida".
    if (!String(linea.rutProveedor || '').trim()) continue;
    if (esSubestadoFuera(p.subestado)) continue;
    if (ESTADOS_SIN_COMPRA.includes(p.subestado)) d.marcar.push(p.id);
    else d.conflictos.push({ productoId: p.id, correlativo: Number(p.correlativo), subestado: p.subestado });
  }
  return d;
}
