// COMPLEMENTOS DE UNA OPCIÓN (26-oct-2026) — núcleo puro (sin BD: lo usan el servidor y las pruebas).
// Caso real 1414396-26-LP26, línea 7: la cotización del horno Unox trae además la osmosis inversa, un enchufe trifásico, 4 bandejas, la
// instalación de cada uno y el envío. El Auditor creaba una OPCIÓN por cada producto (compitiendo con el horno) y el equipo las descartó.
// Un complemento NO compite: se SUMA al costo por unidad de la opción. Todo sale de la MISMA cotización que sostiene el costo del producto
// principal; los montos los calcula el servidor desde la extracción (nunca los manda la pantalla), salvo un cargo manual con su motivo.
import { parsearMonto, normalizarExtraccion, precioDelDocumento, type ProductoNormalizado } from '@/app/lib/auditor-opciones-core';
import { nombreMoneda } from '@/app/lib/moneda-texto';
import type { SalidaLector } from '@/app/lib/auditor-lector';
import { cuentasDe } from '@/app/lib/cotizacion-cuentas';
import { descuentoPctDelTexto, descuentoMontoDelTexto, pctDeMonto, numeroApareceEnTexto } from '@/app/lib/compras-cotizacion-lineas';

export type TipoComplemento = 'producto' | 'instalacion' | 'envio' | 'manual';
export interface SugerenciaComplemento {
  clave: string;               // p:<idx> producto · i:<idx> instalación del producto principal · e:envio · m:<marca de tiempo> manual
  tipo: TipoComplemento;
  nombre: string;
  montoDoc: number;            // lo que dice el documento (total de esa fila: precio × cantidad, con su instalación si es un producto)
  cantidadDoc: number | null;  // cantidad cotizada de ese producto (null en cargos)
  porUnidad: number;           // lo que suma al costo de UNA unidad de la opción (se reparte entre las unidades cotizadas del principal)
  detalle: string;             // cómo se calculó, para mostrarlo
}
export interface ComplementoGuardado extends SugerenciaComplemento { por: string; at: string }

const r0 = (n: number) => Math.round(n);

/** Descuento GLOBAL que trae la cotización y que los precios por ítem NO tienen aplicado. No se aplica solo: lo decide quien cotiza (regla del dueño, 18-dic-2026).
 *  `confirmado` = los totales del documento lo prueban (la suma de los ítems menos el descuento está escrita). */
export function descuentoGlobalDe(data: { salida: SalidaLector; texto: string; metodoTexto?: string }): { pct: number; confirmado: boolean } | null {
  const texto = data.texto || '';
  // Si los productos leídos ya suman lo que cobra el documento, el único descuento pendiente es el que dejó esa cuenta: el «15 %» de cada fila
  // ya está en el precio y ofrecerlo de nuevo lo descontaría dos veces.
  if ((data.salida.productos || []).some(p => p.probado)) {
    const ps = normalizarExtraccion(data as any).filter(p => data.salida.productos![p.idx].probado);
    const c = cuentasDe(ps.map(p => ({ precio: precioDelDocumento(p), cantidad: p.cantidadCotizada })), texto);
    if (c.dctoGlobal) return { pct: pctDeMonto(c.dctoGlobal, c.suma), confirmado: true };
    if (c.estado === 'calzan' || ps.some(p => data.salida.productos![p.idx].probado!.descuento)) return null;
  }
  const suma = normalizarExtraccion(data as any).reduce((s, p) => s + (p.esCargo ? 0 : (precioDelDocumento(p) ?? 0) * (p.cantidadCotizada || 1)), 0);
  const escrito = (n: number) => suma > 0 && numeroApareceEnTexto(r0(n), texto);
  const pct = descuentoPctDelTexto(texto);
  if (pct != null) return { pct, confirmado: escrito(suma * pct / 100) || escrito(suma * (1 - pct / 100)) };
  const monto = descuentoMontoDelTexto(texto);   // solo como monto: sin prueba no se ofrece (podría ser el de un ítem)
  if (monto && monto < suma && escrito(suma - monto)) return { pct: pctDeMonto(monto, suma), confirmado: true };
  return null;
}
const fmt = (n: number) => `$${r0(n).toLocaleString('es-CL')}`;

/** Instalación cotizada de un producto: el Lector la deja como otro precio con «instalación» en su condición (caso Unox: $91.142). */
export function instalacionDe(salida: SalidaLector, idx: number): number | null {
  const precios = salida.productos?.[idx]?.comercial?.precios || [];
  const p = precios.find(x => /instalaci[oó]n|montaje|puesta en marcha/i.test(`${x.detalle_condicion || ''} ${x.condicion || ''}`) && !/total/i.test(x.detalle_condicion || ''));
  const n = p ? parsearMonto(p.valor) : null;
  return n != null && n > 0 ? n : null;
}
/** Lo mismo en pesos: el Lector la deja en la moneda del documento. */
const instalacionEnPesos = (salida: SalidaLector, p: ProductoNormalizado) => { const n = instalacionDe(salida, p.idx); return n != null && p.conversion ? r0(n * p.conversion.tipoCambio) : n; };

/** Envío cobrado aparte: lo que el Lector dejó en «observaciones» (no es un producto), solo si la frase trae el monto; como la redacta distinto en cada
 *  lectura, si no calza se busca en la cotización la fila que parte con «Flete…» («Flete Santiago - Coquimbo | 1 | 90000 | 90000»). */
export function envioDe(salida: SalidaLector, texto = ''): number | null {
  for (const t of salida.observaciones || []) {
    // Con «$», o un monto de 4+ cifras tras dos puntos, «por», «1 x»… («Flete … cobrada aparte por 90000»); un plazo o una distancia
    // («despacho: 10 días», «flete por 1200 km») no calza.
    const m = String(t).match(/(env[ií]o|despacho|flete)[^$\d]{0,80}(?:\$\s?|(?::\s*|\b(?:por|valor|monto|total|neto)\s*:?\s*|\b\d{1,2}\s*[x×]\s*\$?\s*)(?=\d[\d.]{3}))([\d.,]+)(?!\d|\s*(?:d[ií]as?|horas?|km|kg|kilos?|kil[oó]metros?)\b)/i);
    const n = m ? parsearMonto(m[2]) : null;
    if (n != null && n > 0) return n;
  }
  for (const l of texto.split('\n')) {
    const celdas = l.split(/[|‖]/).map(x => x.trim()).filter(Boolean);
    if (!/^(?:env[ií]o|despacho|flete)\b/i.test((/^\d{1,3}$/.test(celdas[0] ?? '') ? celdas[1] : celdas[0]) ?? '')) continue;
    const montos = celdas.slice(1).filter(x => /^\$?\s*\d[\d.,]*$/.test(x)).map(x => parsearMonto(x) ?? 0);
    const [neto, iva, total] = montos.slice(-3);
    // «neto | IVA | total»: vale el neto, que es como vienen los productos de esa cotización.
    const n = total && Math.abs(neto * 0.19 - iva) <= 2 && Math.abs(neto + iva - total) <= 2 ? neto : montos[montos.length - 1];
    if (n >= 1000) return n;
  }
  return null;
}

/** Lo que se puede sumar a la opción cuyo producto principal es `principalIdx` de esa cotización. `ya` = claves ya sumadas (no se ofrecen). */
export function sugerenciasDeComplementos(data: { salida: SalidaLector; texto: string; metodoTexto?: string }, principalIdx: number, ya: Set<string> = new Set()): SugerenciaComplemento[] {
  const salida = data.salida;
  const productos: ProductoNormalizado[] = normalizarExtraccion(data as any);
  const principal = productos[principalIdx];
  if (!principal || principal.otraMoneda) return [];   // sin pasar a pesos no se suma nada
  // Unidades del principal en ESTA cotización: lo cotizado para N unidades se reparte entre N (bandejas 4 para 1 horno = 4 por horno).
  const unidades = principal.cantidadCotizada && principal.cantidadCotizada > 0 ? principal.cantidadCotizada : 1;
  const out: SugerenciaComplemento[] = [];
  const instP = instalacionEnPesos(salida, principal);
  if (instP != null) out.push({ clave: `i:${principalIdx}`, tipo: 'instalacion', nombre: `Instalación de ${principal.nombre}`, montoDoc: instP * unidades, cantidadDoc: unidades, porUnidad: instP, detalle: `${fmt(instP)} por unidad` });
  for (const p of productos) {
    if (p.idx === principalIdx || p.precio == null) continue;
    if (p.esCargo) {
      out.push({ clave: `p:${p.idx}`, tipo: 'envio', nombre: p.nombre, montoDoc: p.precio, cantidadDoc: null, porUnidad: p.precio / unidades, detalle: unidades > 1 ? `${fmt(p.precio)} repartido en ${unidades} unidades` : fmt(p.precio) });
      continue;
    }
    const cant = p.cantidadCotizada && p.cantidadCotizada > 0 ? p.cantidadCotizada : 1;
    const inst = instalacionEnPesos(salida, p);
    const total = (p.precio + (inst ?? 0)) * cant;
    out.push({
      clave: `p:${p.idx}`, tipo: 'producto', nombre: p.nombre, montoDoc: total, cantidadDoc: cant, porUnidad: total / unidades,
      detalle: `${cant > 1 ? `${cant} × ` : ''}${fmt(p.precio)}${inst ? ` + instalación ${fmt(inst)}${cant > 1 ? ' c/u' : ''}` : ''}${unidades > 1 ? `, repartido en ${unidades} unidades` : ''}`,
    });
  }
  // En una cotización que mezcla monedas no se sabe en cuál está el envío: no se ofrece, se agrega a mano.
  const cambios = new Set(productos.filter(p => p.precio != null || p.otraMoneda).map(p => p.otraMoneda ? 0 : p.conversion?.tipoCambio ?? 1));
  const envioDoc = cambios.size > 1 ? null : envioDe(salida, data.texto), envio = envioDoc != null ? envioDoc * (principal.conversion?.tipoCambio ?? 1) : null;
  if (envio != null && !productos.some(p => p.esCargo && /env[ií]o|despacho|flete/i.test(p.nombre)))
    out.push({ clave: 'e:envio', tipo: 'envio', nombre: 'Envío', montoDoc: envio, cantidadDoc: null, porUnidad: envio / unidades, detalle: unidades > 1 ? `${fmt(envio)} repartido en ${unidades} unidades` : fmt(envio) });
  return out.filter(s => !ya.has(s.clave)).map(s => ({ ...s, porUnidad: r0(s.porUnidad) }));
}

/** Un producto de OTRA cotización del mismo ítem (accesorios que se compran a otro proveedor) como complemento de la opción principal.
 *  Clave `x:<extracción>:<idx>`. El monto sale de esa extracción (nunca de la pantalla) y se pasa a la base de IVA de la principal, que es en la
 *  que se guardan todos los complementos. `unidades` = unidades de la principal en SU cotización (lo cotizado se reparte entre ellas, igual que
 *  en los complementos de la misma cotización). Devuelve `error` si no se puede calcular con seguridad (sin IVA declarado, precio ambiguo…). */
export function sugerenciaDeOtraCotizacion(
  data: { salida: SalidaLector; texto: string; metodoTexto?: string }, extraccionId: number, idx: number,
  ivaPrincipal: 'incluido' | 'neto' | string | null | undefined, unidades: number, proveedor?: string | null,
): SugerenciaComplemento | { error: string } {
  const p = normalizarExtraccion(data as any).find(x => x.idx === idx);
  if (!p) return { error: 'Ese producto no está en la cotización.' };
  if (p.otraMoneda) return { error: `«${p.nombre}» está en ${nombreMoneda(p.otraMoneda.moneda)}: pasa esa cotización a pesos antes de sumarlo.` };
  if (p.precio == null || p.precioAmbiguo) return { error: `«${p.nombre}» no tiene un precio claro: corrígelo antes de sumarlo.` };
  if (ivaPrincipal !== 'incluido' && ivaPrincipal !== 'neto') return { error: 'La opción principal no tiene el IVA declarado: confírmalo con «Corregir precio o IVA» antes de sumarle productos de otra cotización.' };
  if (p.iva !== 'incluido' && p.iva !== 'neto') return { error: `«${p.nombre}» no dice si su precio incluye IVA: confírmalo con el proveedor (no se suma a ciegas).` };
  const u = unidades > 0 ? unidades : 1;
  const cant = p.esCargo ? 1 : (p.cantidadCotizada && p.cantidadCotizada > 0 ? p.cantidadCotizada : 1);
  const inst = p.esCargo ? null : instalacionEnPesos(data.salida, p);
  const total = (p.precio + (inst ?? 0)) * cant;
  const enBasePrincipal = p.iva === ivaPrincipal ? total : p.iva === 'incluido' ? total / 1.19 : total * 1.19;
  const conIva = p.iva === 'incluido' ? 'con IVA' : '+ IVA';
  return {
    clave: `x:${extraccionId}:${idx}`, tipo: p.esCargo ? 'envio' : 'producto', nombre: p.nombre, montoDoc: Math.round(total), cantidadDoc: p.esCargo ? null : cant,
    porUnidad: r0(enBasePrincipal / u),
    detalle: `Otra cotización${proveedor ? ` (${proveedor})` : ''}: ${cant > 1 ? `${cant} × ` : ''}${fmt(p.precio)} ${conIva}${inst ? ` + instalación ${fmt(inst)}${cant > 1 ? ' c/u' : ''}` : ''}${u > 1 ? `, repartido en ${u} unidades` : ''}`,
  };
}

/** Pliega los eventos `complemento` de una opción (en orden): «poner» agrega o reemplaza por clave, «quitar» la saca. */
export function plegarComplementos(eventos: Array<{ accion: string; clave: string; [k: string]: unknown }>): ComplementoGuardado[] {
  const m = new Map<string, ComplementoGuardado>();
  for (const e of eventos) {
    if (e.accion === 'quitar') m.delete(e.clave);
    else if (e.accion === 'poner') m.set(e.clave, e as unknown as ComplementoGuardado);
  }
  return [...m.values()];
}

/** Una pieza que se puede sumar a la opción, para la lista con casillas. `unitario` = precio de UNA pieza en la base de IVA de la principal;
 *  `cantidad` = cuántas se proponen para TODO el ítem; `bloqueo` = por qué todavía no se puede sumar. */
export interface PiezaParaSumar { clave: string; nombre: string; origen: string; unitario: number; cantidad: number; bloqueo: string | null }

export const sumaPorUnidad = (cs: ComplementoGuardado[]) => cs.reduce((s, c) => s + (Number(c.porUnidad) || 0), 0);

// ── El proveedor anotado es la PROPIA empresa ─────────────────────────────────────────────────────
// Casos reales 26-oct-2026: la cotización GETAC y la del horno Unox decían «Señores / Razón Social: Comercial Mp Spa» (el CLIENTE, o sea
// nosotros) y el Lector lo anotó como proveedor. Se reconoce por RUT o por razón social contra las empresas de la cuenta.
const soloRut = (r: string | null | undefined) => String(r || '').replace(/[^0-9kK]/g, '').toUpperCase();
const soloNombre = (n: string | null | undefined) => String(n || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/\b(spa|s\.?p\.?a\.?|ltda\.?|limitada|s\.?a\.?|eirl|e\.?i\.?r\.?l\.?|y cia\.?)\b/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim();

export function esPropiaEmpresa(prov: { rut?: string | null; razon?: string | null }, propias: Array<{ rut: string | null; razon_social: string | null }>): boolean {
  const rut = soloRut(prov.rut), razon = soloNombre(prov.razon);
  return propias.some(e => (rut.length >= 7 && rut === soloRut(e.rut)) || (razon.length >= 4 && razon === soloNombre(e.razon_social)));
}

/** Proveedor para una opción que no lo tiene (o quedó con la propia empresa), sacado de una lectura nueva del mismo documento. null = no se toca: nunca se
 *  pisa un proveedor ya anotado ni se mezcla el RUT de uno con el nombre de otro. */
export function proveedorQueFalta(opcion: { rut?: string | null; razon?: string | null }, leido: { rut?: string | null; razon?: string | null },
  propias: Array<{ rut: string | null; razon_social: string | null }>): { razon: string; rut: string | null } | null {
  const razon = (leido.razon || '').trim(), rut = (leido.rut || '').trim();
  if (!razon || esPropiaEmpresa({ rut, razon }, propias)) return null;
  if (!esPropiaEmpresa(opcion, propias)) {
    if ((opcion.razon || '').trim()) return null;
    if (soloRut(opcion.rut) && soloRut(opcion.rut) !== soloRut(rut)) return null;
  }
  return { razon, rut: rut || null };
}

/** El Lector a veces entrega los datos del proveedor como texto suelto y no como { valor, cita } (Cot Prisa, 564953-95-LP26): se perdía el nombre. Muta `salida`. */
export function proveedorConForma<S extends SalidaLector | null | undefined>(salida: S): S {
  const p = salida?.proveedor as Record<string, unknown> | undefined;
  if (p && typeof p === 'object') for (const [k, v] of Object.entries(p)) if (typeof v === 'string') p[k] = { valor: v.trim(), cita: '' };
  return salida;
}

/** Cómo se llama quien cotiza según su documento: razón social, nombre de fantasía o su sitio web. null = el documento no lo dice. */
export const nombreDelProveedor = (p: SalidaLector['proveedor']): string | null =>
  [p?.razon_social, p?.nombre_fantasia, p?.website].map(d => (d?.valor || '').trim()).find(Boolean) || null;

/** Si el proveedor que leyó el Lector es la propia empresa, lo deja vacío, guarda a quién nombraba como «otra empresa» y lo anota en observaciones.
 *  Devuelve true si cambió algo. Muta `salida` (se llama justo después de leer, antes de guardar). */
export function limpiarProveedorPropio(salida: SalidaLector, propias: Array<{ rut: string | null; razon_social: string | null }>): boolean {
  const p: any = salida.proveedor;
  if (!p) return false;
  const razon = p.razon_social?.valor ?? null, rut = p.rut?.valor ?? null;
  if (!esPropiaEmpresa({ rut, razon }, propias)) return false;
  p.otra_empresa_en_documento = { rol: 'destinatario: nuestra propia empresa', razon_social: razon || rut || '', cita: p.razon_social?.cita || p.rut?.cita || '' };
  if (p.razon_social) p.razon_social = { valor: '', cita: '' };
  if (p.rut) p.rut = { valor: '', cita: '' };
  for (const k of ['direccion', 'comuna', 'telefono', 'email']) if (p[k]) p[k] = { valor: '', cita: '' };   // también eran nuestros datos
  salida.observaciones = [...(salida.observaciones || []), `El documento nombraba como «proveedor» a nuestra propia empresa (${razon || rut}): era el destinatario. Revisa quién cotiza.`];
  return true;
}
