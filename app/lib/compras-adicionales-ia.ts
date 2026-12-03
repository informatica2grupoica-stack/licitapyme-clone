// app/lib/compras-adicionales-ia.ts
// UNIR LAS LÍNEAS DE UNA COTIZACIÓN A NUESTROS PRODUCTOS GANADOS — funciones PURAS, con pruebas.
//
// Pedido del usuario (07-oct-2026): una cotización real trae varias líneas (horno SIN quemador + quemador aparte, carro
// sin bandejas + 18 bandejas aparte, sobadora…) pero los productos ganados son solo 3, y las bases exigen que el horno
// venga con quemador y el carro con sus bandejas. Esas líneas no son productos nuestros: son COMPONENTES de uno. Se unen
// al producto como adicionales (suman al precio efectivo) y, si la bases exigen algo que la cotización no trae, se avisa.
import type { AdicionalEntrada } from '@/app/lib/compras-adicionales';
import { aCentavos } from '@/app/lib/compras-precio-vs-costeo';

const MAX_POR_PRODUCTO = 20;
/** "P2" → 2 (la IA responde con el código del producto; también se acepta el número solo). */
const codigo = (v: unknown): number => Number(String(v ?? '').replace(/\D/g, ''));

const norm = (x: string) => x.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9ñ]+/g, ' ').trim();

/** Regla de oro del módulo (igual que en compras-auditoria-cotizacion): una afirmación de la IA sobre el documento solo vale si trae una
 *  cita LITERAL que el CÓDIGO encuentra en el texto real (≥ 2 palabras y ≥ 8 caracteres). Sin cita verificada no hay aviso ni "incluido":
 *  la IA tendía a decir "falta el quemador" cuando el documento simplemente no hablaba del tema. */
export function citaVerificada(cita: unknown, textoDocumento: string | null | undefined): boolean {
  if (typeof cita !== 'string' || !textoDocumento) return false;
  const c = norm(cita);
  return c.length >= 8 && c.split(' ').length >= 2 && norm(textoDocumento).includes(c);
}

/** Línea de accesorio que la IA leyó, tal como aparece en el documento (cantidad de la LÍNEA, no por unidad del producto). */
export interface AdicionalLeido { concepto: string; cantidadLinea: number; precioUnitario: number }

// «marcaje»/«grabado» se cobran por pieza: su cantidad es el número de piezas, no el de sets (3489-29 #560: 5 piezas de 1 set + marcaje 5).
const ES_SERVICIO = /flete|transport|despacho|env[ií]o|instala|capacita|mano de obra|armado|montaje|puesta en marcha|marcaje|grabado/i;
const ES_SET = /^\W*(set|kit|juego)\b/i;

/** ¿La cotización es de UNA unidad del producto (un set, un kit) y no del lote completo?
 *  Caso 3789-30-LE26: 30 sets de podología, la cotización trae 14 instrumentos con 1 a 5 piezas cada uno = el contenido de UN set
 *  ($171.671). Dividir esas cantidades por 30 daba 0,1 caja por set y un precio 11 veces más bajo.
 *  Si hay ≥ 4 líneas de piezas (no servicios) y NINGUNA llega a la cantidad del producto, no pueden ser del lote: son por unidad. */
export function cotizacionEsPorUnidad(raw: unknown, cantidadProducto: number | null): boolean {
  if (!Array.isArray(raw) || cantidadProducto == null || !Number.isFinite(cantidadProducto) || cantidadProducto <= 1) return false;
  const piezas = raw
    .filter(a => typeof a?.concepto === 'string' && a.concepto.trim() && Number(a?.precioUnitario) > 0 && !ES_SERVICIO.test(a.concepto))
    .map(a => Number(a?.cantidadLinea ?? a?.cantidad ?? 1))
    .filter(n => Number.isFinite(n) && n > 0);
  return piezas.length >= 4 && piezas.every(n => n < cantidadProducto);
}

/** El producto del que se habla y la cantidad de la línea que dio el precio base (null = no hay: el precio es la suma de las piezas). */
export interface DatoSet { producto: string; cantidadLineaBase: number | null }

/** Un SET con pocas líneas donde TODAS traen la misma cantidad k, menor que lo pedido: el documento cotiza k sets (3489-29 #566: 1 de cada
 *  espéculo para 10 sets; #564: 2 de cada pinza para 12). Con 4 o más piezas decide `cotizacionEsPorUnidad`. null = no es ese caso. */
function setsQueCotiza(raw: unknown[], cantidadProducto: number, set: DatoSet): number | null {
  if (!ES_SET.test(set.producto)) return null;
  const cantidades = (raw as any[])
    .filter(a => typeof a?.concepto === 'string' && a.concepto.trim() && Number(a?.precioUnitario) > 0 && !ES_SERVICIO.test(a.concepto))
    .map(a => Number(a?.cantidadLinea ?? a?.cantidad ?? 1));
  if (set.cantidadLineaBase != null) cantidades.push(set.cantidadLineaBase);
  const k = cantidades[0];
  return cantidades.length >= 2 && cantidades.length <= 4 && k > 0 && k < cantidadProducto && cantidades.every(n => n === k) ? k : null;
}

/** En una cotización de un KIT el precio de cabecera es el de UNA pieza (la primera: 9.900 del alicate) y esa pieza ya está entre los
 *  componentes: no puede contar dos veces. El kit queda con base $0 y TODAS sus piezas como componentes (así se lee «qué trae el set»,
 *  sin una pieza disfrazada de «producto solo»; 3789-30-LE26, pedido del dueño 16-nov-2026). Sin pieza de igual precio, no cambia nada. */
export function baseDeCotizacionPorUnidad(adicionales: AdicionalEntrada[], precioBase: number | null, preciosDeLineas: number[] = []): { base: number | null; adicionales: AdicionalEntrada[] } {
  if (precioBase == null) return { base: precioBase, adicionales };
  return adicionales.some(a => Math.abs(a.precioUnitario - precioBase) <= 1) || baseRepartidaTambien(adicionales, precioBase, preciosDeLineas)
    ? { base: 0, adicionales } : { base: precioBase, adicionales };
}

/** La línea del precio base está ADEMÁS entre los adicionales, repartida («1 × $231.341 repartido en 3 u»): su precio por unidad ya no
 *  es el de la línea y la comparación simple no la veía (3489-29-LP26 #560: Killian cobrado dos veces, $537.746 en vez de $306.405).
 *  Si el documento tiene más líneas con ese precio que las repartidas, la del precio base es otra pieza y no se toca. */
export function baseRepartidaTambien(adicionales: Array<{ concepto: string }>, precioBase: number, preciosDeLineas: number[]): boolean {
  if (!(precioBase > 0)) return false;
  const igual = (n: number) => Math.abs(n - precioBase) <= 1;
  const repartidas = adicionales.filter(a => { const m = /× \$([\d.]+) repartido en/.exec(a.concepto); return m != null && igual(numeroEsCl(m[1])); }).length;
  return repartidas > 0 && preciosDeLineas.filter(igual).length <= repartidas;
}

/** Limpia lo que devolvió la IA y lo deja como adicionales por unidad del producto, con el precio en NETO.
 *  · cantidad por unidad = cantidad de la línea ÷ cantidad del producto (18 bandejas para 1 carro → 18; para 2 carros → 9);
 *  · si la cotización es de UNA unidad (`cotizacionEsPorUnidad`), la cantidad de la línea ya es por unidad: no se divide;
 *  · un SET con pocas líneas, todas con la misma cantidad k menor que lo pedido, cotiza k sets: se divide por k (`setsQueCotiza`);
 *  · precio ≤ 0, sin nombre o sin cantidad: se descarta (nunca se inventa un adicional). */
export function adicionalesDesdeIA(raw: unknown, cantidadProducto: number | null, aNeto: (n: number) => number, set?: DatoSet): AdicionalEntrada[] {
  if (!Array.isArray(raw)) return [];
  const hayCantidad = cantidadProducto != null && Number.isFinite(cantidadProducto) && cantidadProducto > 0;
  const divisor = !hayCantidad || cotizacionEsPorUnidad(raw, cantidadProducto) ? 1 : (set && setsQueCotiza(raw, cantidadProducto, set)) || cantidadProducto;
  const out: AdicionalEntrada[] = [];
  for (const a of raw) {
    const concepto = typeof a?.concepto === 'string' ? a.concepto.trim().slice(0, 160) : '';
    const cant = Number(a?.cantidadLinea ?? a?.cantidad ?? 1);
    const precio = Number(a?.precioUnitario);
    if (!concepto || !Number.isFinite(cant) || cant <= 0 || !Number.isFinite(precio) || precio <= 0) continue;
    const porUnidad = cant / divisor;
    // La cantidad se guarda con 2 decimales: 1 instalación para 200 basureros (0,005) quedaba en 0,01 y cobraba el doble
    // (1202333-67-LE26: $400.000 → $800.000). Si no cabe exacta, se reparte el MONTO: 1 × ($400.000 ÷ 200) por unidad.
    if (Math.abs(Math.round(porUnidad * 100) / 100 - porUnidad) > 1e-9) {
      out.push({ concepto: `${concepto} (${cant} × $${Math.round(aNeto(precio)).toLocaleString('es-CL')} repartido en ${divisor} u)`.slice(0, 160), cantidad: 1, precioUnitario: aCentavos(aNeto(precio) * porUnidad) });
    } else out.push({ concepto, cantidad: porUnidad, precioUnitario: aCentavos(aNeto(precio)) });   // EXACTO, con centavos ($5.181,30): lo que dice la cotización, sin redondear (dueño, 16-11)
    if (out.length >= MAX_POR_PRODUCTO) break;
  }
  return out;
}

/** «Volver a leer» un producto cuyas piezas puso una persona: las piezas se conservan, así que la base también. La lectura nueva ponía otra
 *  base debajo y la pieza se contaba dos veces (3489-29 #564: $84.953 + las dos pinzas cargadas a mano = $263.527 en vez de $178.574). */
export function baseAlReleer(leida: number | null, previa: number | null | undefined, piezasDePersona: boolean): number | null {
  return piezasDePersona && previa != null ? previa : leida;
}

/** El mismo artículo sin sus números (código, talla, medida): «…1445 BOTIN CAFÉ 45» y «…1437 BOTIN CAFÉ 37» son el mismo. */
const sinNumeros = (x: string) => norm(x).replace(/\S*\d\S*/g, ' ').replace(/\s+/g, ' ').trim();

/** La línea que se suma NO es un accesorio sino PARTE de las unidades pedidas, a otro precio (1191688-50-LE26: 150 botines = 145 a
 *  $46.490 + 5 talla 45 a $50.988). Sumarla entera cobraba esos 5 dos veces ($7.228.440 en vez de $6.995.990): solo se suma la
 *  DIFERENCIA de precio de esas unidades, repartida en el total. Se exige que las líneas del mismo artículo sumen justo lo pedido y que
 *  otra de ellas tenga el precio base del producto. null = no es ese caso (se suma como accesorio, igual que antes). */
export function adicionalPorTramo(
  linea: { descripcion: string; cantidad: number | null; precioUnitario: number | null },
  lineas: Array<{ descripcion: string; cantidad: number | null; precioUnitario: number | null }>,
  precioBase: number | null, cantidadProducto: number | null,
): AdicionalEntrada | null {
  const { cantidad, precioUnitario } = linea;
  const nombre = sinNumeros(linea.descripcion);
  if (!nombre || cantidad == null || precioUnitario == null || precioBase == null || !cantidadProducto || cantidad >= cantidadProducto) return null;
  const grupo = lineas.filter(l => sinNumeros(l.descripcion) === nombre);
  if (Math.abs(grupo.reduce((s, l) => s + (l.cantidad ?? 0), 0) - cantidadProducto) > 1e-9) return null;
  if (Math.abs(precioUnitario - precioBase) <= 1 || !grupo.some(l => l.precioUnitario != null && Math.abs(l.precioUnitario - precioBase) <= 1)) return null;
  const pesos = (n: number) => `$${n.toLocaleString('es-CL')}`;
  return {
    concepto: `${linea.descripcion.slice(0, 90)} (solo ${cantidad} de ${cantidadProducto} a ${pesos(precioUnitario)}: diferencia con ${pesos(precioBase)})`.slice(0, 160),
    cantidad: 1,
    precioUnitario: aCentavos(((precioUnitario - precioBase) * cantidad) / cantidadProducto),
  };
}

const numeroEsCl = (s: string) => Number(s.replace(/\./g, '').replace(',', '.'));
const RE_TRAMO = /^(.*) \(solo ([\d.]+) de ([\d.]+) a \$([\d.,]+): diferencia con \$([\d.,]+)\)$/;

/** ¿Este adicional es la diferencia de precio de un tramo (lo arma `adicionalPorTramo`)? */
export const esAdicionalDeTramo = (concepto: string): boolean => RE_TRAMO.test(concepto);

/** Para la ORDEN DE COMPRA: un producto con tramos a otro precio (los que arma `adicionalPorTramo`) sale en las líneas reales de la
 *  cotización (145 × $46.490 + 5 × $50.988) y no a un promedio. Los demás adicionales siguen dentro del precio de ambas líneas.
 *  null = va en una sola línea: sin tramos, cambió la cantidad a comprar o alguien editó a mano el precio base o la diferencia. */
export function lineasPorTramo(
  item: { cantidad: number; precioUnitario: number }, precioBase: number | null,
  adicionales: Array<{ concepto: string; cantidad: number; precioUnitario: number }>,
): Array<{ cantidad: number; precioUnitario: number; tramo: string | null }> | null {
  const tramos: Array<{ nombre: string; cantidad: number; extra: number; porUnidad: number }> = [];
  for (const a of adicionales) {
    const m = RE_TRAMO.exec(a.concepto);
    if (!m) continue;
    const cantidad = Number(m[2]), total = Number(m[3]), precio = numeroEsCl(m[4]), base = numeroEsCl(m[5]);
    if (total !== item.cantidad || precioBase == null || Math.abs(base - precioBase) > 0.005 || a.cantidad !== 1) return null;
    if (Math.abs(aCentavos(((precio - base) * cantidad) / total) - a.precioUnitario) > 0.005) return null;
    tramos.push({ nombre: m[1], cantidad, extra: precio - base, porUnidad: a.precioUnitario });
  }
  const resto = item.cantidad - tramos.reduce((s, t) => s + t.cantidad, 0);
  if (!tramos.length || resto <= 0) return null;
  const normal = aCentavos(item.precioUnitario - tramos.reduce((s, t) => s + t.porUnidad, 0));
  return [{ cantidad: resto, precioUnitario: normal, tramo: null }, ...tramos.map(t => ({ cantidad: t.cantidad, precioUnitario: aCentavos(normal + t.extra), tramo: t.nombre }))];
}

/** Lo que las bases exigen y la cotización no trae ("con quemador" pero el documento dice "sin quemador"). */
export function faltantesDesdeIA(raw: unknown, textoDocumento?: string | null): Array<{ producto: number; concepto: string }> {
  if (!Array.isArray(raw)) return [];
  const out: Array<{ producto: number; concepto: string }> = [];
  for (const f of raw) {
    const producto = codigo(f?.producto); const concepto = typeof f?.concepto === 'string' ? f.concepto.trim().slice(0, 160) : '';
    if (Number.isInteger(producto) && producto > 0 && concepto && (textoDocumento === undefined || citaVerificada(f?.cita, textoDocumento))) out.push({ producto, concepto });
  }
  return out;
}

/** Producto nuestro que el documento NO precia aparte porque va dentro del precio de otro ("Incluye 1 carro 18x60x40").
 *  Devuelve [producto incluido, producto que lo contiene]. */
export function incluidosDesdeIA(items: unknown, textoDocumento?: string | null): Array<{ producto: number; en: number }> {
  if (!Array.isArray(items)) return [];
  const out: Array<{ producto: number; en: number }> = [];
  for (const it of items) {
    const producto = codigo(it?.producto); const en = codigo(it?.incluidoEn);
    if (Number.isInteger(producto) && producto > 0 && Number.isInteger(en) && en > 0 && en !== producto && (textoDocumento === undefined || citaVerificada(it?.citaIncluido, textoDocumento))) out.push({ producto, en });
  }
  return out;
}

export const CRITERIO_FALTANTE = 'Falta lo que exigen las bases';
