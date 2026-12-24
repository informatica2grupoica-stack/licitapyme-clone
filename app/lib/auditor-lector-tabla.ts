// app/lib/auditor-lector-tabla.ts
// CÓDIGO + IA EN UNA COTIZACIÓN (funciones puras, 23-dic-2026). Cuando la tabla se comprueba sola (cotizacion-cuentas.ts), los números los
// pone el código y la IA solo NOMBRA cada fila (marca, modelo, código) y lee el encabezado. Lo que devuelve se revisa contra el documento:
// si no calza, se descarta y se hace la lectura completa de siempre. La IA nunca puede cambiar un precio, una cantidad ni el IVA probados.
import type { SalidaLector, ProductoLector } from '@/app/lib/auditor-lector';
import { cuentasDe, leerTablaCotizacion, valoresPosibles, type Cuentas, type FilaCotizacion, type LecturaTabla } from '@/app/lib/cotizacion-cuentas';
import { preciosAusentes } from '@/app/lib/lectura-verificar';

const norm = (s: unknown) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const pegado = (s: unknown) => norm(s).replace(/[^a-z0-9]+/g, '');
const palabras = (s: unknown) => [...new Set(norm(s).split(/[^a-z0-9]+/).filter(t => t.length >= 3 || /\d/.test(t)))];
const redondo = (n: number) => Math.round(n * 10_000) / 10_000;
const pesos = (n: number) => `$${n.toLocaleString('es-CL', { maximumFractionDigits: 2 })}`;

/** Con dólares, euros o UF de por medio la moneda la tiene que decir la lectura completa. */
const OTRA_MONEDA = /US\s?\$|\bUSD\b|\bd[oó]lar|€|\bEUR|\bUF\b/i;
export const sirveSoloConRotulos = (t: LecturaTabla, texto: string) => t.probada && !OTRA_MONEDA.test(texto);

/** Precio que de verdad cobra el documento por unidad (con el descuento de su fila). Un flete vale por el total de la fila. */
function numerosDeFila(f: FilaCotizacion, cargo: boolean): NonNullable<ProductoLector['probado']> {
  return cargo ? { cantidad: 1, precio: redondo(f.total), cargo } : { cantidad: f.cantidad, precio: f.dcto ? redondo(f.total / f.cantidad) : f.precio, ...(f.dcto ? { lista: f.precio, descuento: f.dcto } : {}) };
}
/** Deja en el producto los números probados por el código; de la IA quedan los nombres y las condiciones. */
function conNumeros(p: ProductoLector, f: FilaCotizacion, t: LecturaTabla, cargo: boolean): ProductoLector {
  const n = numerosDeFila(f, cargo), c = p.comercial ?? {};
  const condiciones = (c.condiciones_generales ?? []).filter(x => !/cantidad\s*cotizada/i.test(x.texto ?? ''));
  return {
    ...p, probado: n,
    comercial: {
      ...c, precios: n.precio > 0 ? [{ valor: String(n.precio), condicion: 'actual', seleccionada: true, cita: t.lineas[f.linea]?.trim().slice(0, 120) }] : [],
      ...(t.precios ? { iva: t.precios, iva_texto_literal: t.precios === 'neto' ? `Precio neto: ${t.motivo}${t.neto ? ` (${pesos(t.neto)})` : ''}` : `IVA incluido: ${t.motivo}${t.total ? ` (${pesos(t.total)})` : ''}` } : {}),
      condiciones_generales: [...condiciones, { texto: `cantidad cotizada: ${n.cantidad}` }, ...(n.descuento ? [{ texto: `Precio de lista ${pesos(n.lista!)} con ${n.descuento}% de descuento en su fila` }] : [])],
    },
  };
}

// ── La llamada corta: la IA solo nombra ───────────────────────────────────────────────────────────
export interface RotulosIA {
  documento?: SalidaLector['documento']; proveedor?: SalidaLector['proveedor']; comunes?: ProductoLector['comercial'];
  filas?: Array<{ n?: number; cargo?: boolean; tipo?: string; marca?: string; modelo?: string; version?: string; sku_fabricante?: string; sku_proveedor?: string; contenido_empaque?: string; unidades_por_empaque?: string; unidad_precio?: string; stock?: string; plazo_entrega?: string; garantia?: string }>;
  otros_productos?: ProductoLector[]; observaciones?: string[];
}
export const INSTRUCCION_ROTULOS = `MODO: NOMBRAR FILAS. El sistema YA leyó la tabla de esta cotización y comprobó cantidades, precios e IVA con las sumas del documento. NO los repitas ni los calcules. Tu trabajo:
1. "documento" y "proveedor": bloques A y B, con la misma forma del formato completo.
2. "filas": UN elemento por CADA fila numerada de la lista, con su mismo "n" y en el mismo orden, sin saltarte ni juntar ninguna aunque se repita. Copia del documento, tal como está escrito: "tipo" (qué producto es, con sus medidas), "marca", "modelo", "version", "sku_fabricante", "sku_proveedor". El nombre puede seguir en los renglones de arriba o de abajo de su fila: usa los que le corresponden a ESA fila. Si la marca o el modelo no están escritos, omítelos. Solo si el documento lo dice para esa fila, agrega "contenido_empaque", "unidades_por_empaque", "unidad_precio", "stock", "plazo_entrega" o "garantia". Si la fila es un flete, despacho, instalación u otro cobro que no es un producto, pon "cargo": true.
3. "comunes": lo que vale para toda la cotización: "plazo_entrega", "tipo_dias", "despacho", "garantia", "stock", "moq", y "iva" con su "iva_texto_literal".
4. "otros_productos": SOLO productos con precio escrito que no están en la lista de filas (un opcional, un precio en una nota), con la forma completa de "productos". Si no hay, [].
5. "observaciones": lo que deba saber quien cotiza.`;
export const FORMATO_ROTULOS = '{"documento":{},"proveedor":{},"comunes":{},"filas":[{"n":1,"tipo":"","marca":"","modelo":"","sku_proveedor":""}],"otros_productos":[],"observaciones":[]}';
export const listaDeFilas = (t: LecturaTabla) => t.filas.map((f, i) => `n=${i + 1} · ${(t.lineas[f.linea] ?? f.descripcion).replace(/\s+/g, ' ').trim().slice(0, 220)}`).join('\n');

/** Renglones donde puede estar el nombre de cada fila: desde la fila anterior hasta la siguiente. */
const zonaDe = (t: LecturaTabla, i: number) => {
  const l = t.filas[i].linea, antes = i ? t.filas[i - 1].linea : -1, despues = i + 1 < t.filas.length ? t.filas[i + 1].linea : t.lineas.length;
  return t.lineas.slice(Math.max(antes + 1, l - 15), Math.min(despues, l + 15)).join('\n');
};

/** Junta los números del código con los nombres de la IA. Devuelve el motivo si la respuesta no es confiable (entonces se lee completo). */
export function armarDesdeRotulos(t: LecturaTabla, r: RotulosIA, texto: string): { salida: SalidaLector } | { error: string } {
  const filas = r.filas ?? [];
  if (filas.length !== t.filas.length || filas.some((f, i) => Number(f.n) !== i + 1)) return { error: `nombró ${filas.length} de ${t.filas.length} filas` };
  const doc = pegado(texto), zonas = t.filas.map((_, i) => pegado(zonaDe(t, i)));
  const productos: ProductoLector[] = [];
  for (const [i, f] of filas.entries()) {
    const w = palabras([f.tipo, f.marca, f.modelo, f.sku_proveedor, f.sku_fabricante].filter(Boolean).join(' '));
    if (!w.length) return { error: `la fila ${i + 1} quedó sin nombre` };
    const calza = (z: string) => w.filter(x => z.includes(x)).length / w.length;
    const suya = calza(zonas[i]);
    if (suya < 0.5) return { error: `el nombre de la fila ${i + 1} no está en su renglón` };
    // «Tubería PE100 110 mm» en la fila de la de 63 mm: calza mejor con otra fila que con la suya.
    if (suya < 1 && zonas.some((z, k) => k !== i && calza(z) > suya + 0.1)) return { error: `el nombre de la fila ${i + 1} calza mejor con otra` };
    // El código escrito en la fila de otro producto delata un nombre corrido de lugar.
    for (const c of [f.sku_proveedor, f.sku_fabricante, f.modelo].map(pegado)) if (c.length >= 4 && /\d/.test(c) && !zonas[i].includes(c) && zonas.some(z => z.includes(c))) return { error: `el código de la fila ${i + 1} es de otra fila` };
    const escrito = (v?: string) => (v && doc.includes(pegado(v)) ? v : undefined);
    const { n: _n, cargo, tipo, marca, modelo, version, sku_fabricante, sku_proveedor, ...propio } = f;
    const esCargo = cargo === true || t.filas[i].cargo;
    productos.push(conNumeros({
      comercial: { ...r.comunes, ...propio, precios: [] },
      producto: { tipo, marca: escrito(marca), modelo: esCargo ? undefined : escrito(modelo), version, sku_fabricante: escrito(sku_fabricante), sku_proveedor: escrito(sku_proveedor) }, caracteristicas: [],
    }, t.filas[i], t, esCargo));
  }
  const otros = r.otros_productos ?? [];
  const inventados = preciosAusentes(otros.flatMap(p => (p.comercial?.precios ?? []).map(x => x.valor)), texto);
  if (inventados.length) return { error: `agregó precios que no están escritos (${inventados.join(', ')})` };
  return { salida: { modo: 'comercial', documento: r.documento ?? {}, proveedor: r.proveedor ?? {}, productos: [...productos, ...otros], observaciones: r.observaciones ?? [] } };
}

// ── Una lectura completa de la IA: el código manda en los números que logró probar ────────────────
/** Pasa los números probados a una lectura ya hecha y agrega las filas que la IA se saltó. `origen[i]` = producto viejo que quedó en el lugar i (null = nuevo).
 *  `conservarOrden`: la lectura ya se usa en opciones y complementos, que apuntan al producto por su lugar; lo nuevo va al final. */
export function aplicarTabla(salida: SalidaLector, t: LecturaTabla, conservarOrden = false): { salida: SalidaLector; origen: Array<number | null> } {
  const viejos = salida.productos ?? [];
  if (!t.probada) return { salida, origen: viejos.map((_, i) => i) };
  const libres = new Set(viejos.keys());
  const calza = (k: number, f: FilaCotizacion) => {
    const vs = (viejos[k].comercial?.precios ?? []).flatMap(x => valoresPosibles(String(x.valor ?? '')));
    return f.precio === 0 ? !vs.some(v => v > 0) : vs.some(v => Math.abs(v - f.precio) <= 1 || Math.abs(v - f.total / f.cantidad) <= 1 || (f.cargo && Math.abs(v - f.total) <= 1));
  };
  const nombra = (k: number, i: number) => { const w = palabras(Object.values(viejos[k].producto ?? {}).filter(v => typeof v === 'string').join(' ')), z = pegado(zonaDe(t, i)); return w.length ? w.filter(x => z.includes(x)).length / w.length : 0; };
  const elegido = t.filas.map((f, i) => {
    // Con el mismo precio en varias filas decide el nombre, y a igual nombre el orden del documento.
    const c = [...libres].filter(k => calza(k, f)).sort((a, b) => nombra(b, i) - nombra(a, i) || a - b)[0];
    if (c != null) libres.delete(c);
    return c ?? null;
  });
  // Un precio mal leído no calza con ninguna fila: si el nombre es el de una fila que quedó vacía, es ese producto.
  t.filas.forEach((_, i) => {
    if (elegido[i] != null) return;
    const c = [...libres].map(k => ({ k, p: nombra(k, i) })).sort((a, b) => b.p - a.p)[0];
    if (c && c.p >= 0.6) { elegido[i] = c.k; libres.delete(c.k); }
  });
  const productos = t.filas.map((f, i) => conNumeros(elegido[i] != null ? viejos[elegido[i]!] : { producto: { tipo: f.descripcion.slice(0, 200) } }, f, t, f.cargo));
  const resto = [...libres];   // opcionales y precios en notas: quedan, sin marca de comprobados
  const todos = [...productos.map((p, i) => ({ p, de: elegido[i] })), ...resto.map(k => ({ p: viejos[k], de: k as number | null }))];
  if (conservarOrden) todos.sort((a, b) => (a.de ?? Infinity) - (b.de ?? Infinity) || 0);
  return { salida: { ...salida, productos: todos.map(x => x.p) }, origen: todos.map(x => x.de) };
}

// ── Corrección a mano: la persona deja la tabla como está en el documento ─────────────────────────
export interface FilaCorregida { origen: number | null; tipo: string; marca: string; modelo: string; cantidad: number; precio: number; cargo?: boolean }
export function corregirAMano(salida: SalidaLector, filas: FilaCorregida[], iva: 'neto' | 'incluido' | null, quien: string): { salida: SalidaLector; origen: Array<number | null> } {
  const viejos = salida.productos ?? [];
  if (!filas.length) throw new Error('La cotización tiene que quedar con al menos un producto.');
  for (const [i, f] of filas.entries()) {
    if (!f.tipo?.trim() && !f.marca?.trim() && !f.modelo?.trim()) throw new Error(`La fila ${i + 1} no tiene nombre.`);
    if (!Number.isFinite(f.cantidad) || f.cantidad <= 0) throw new Error(`La fila ${i + 1} no tiene una cantidad válida.`);
    if (!Number.isFinite(f.precio) || f.precio < 0) throw new Error(`La fila ${i + 1} no tiene un precio válido.`);
    if (f.origen != null && !viejos[f.origen]) throw new Error(`La fila ${i + 1} no corresponde a esta lectura.`);
  }
  // Una fila agregada a mano va en la moneda del documento, si todo lo demás viene en la misma.
  const monedas = new Set(viejos.map(v => v.comercial?.moneda)), moneda = monedas.size === 1 ? [...monedas][0] : undefined;
  const productos = filas.map((f): ProductoLector => {
    const v: ProductoLector = f.origen != null ? viejos[f.origen] : moneda ? { comercial: { moneda } } : {}, c = v.comercial ?? {};
    return {
      ...v, probado: { cantidad: f.cantidad, precio: f.precio, ...(f.cargo ? { cargo: true } : {}) },
      producto: { ...v.producto, tipo: f.tipo.trim(), marca: f.marca.trim(), modelo: f.modelo.trim(), version: '' },
      comercial: {
        ...c, precios: f.precio > 0 ? [{ valor: String(f.precio), condicion: 'actual', seleccionada: true, cita: `corregido por ${quien}` }] : [],
        ...(iva ? { iva, iva_texto_literal: `${iva === 'neto' ? 'Precio neto' : 'IVA incluido'}: lo indicó ${quien} al corregir la lectura` } : {}),
        condiciones_generales: [...(c.condiciones_generales ?? []).filter(x => !/cantidad\s*cotizada/i.test(x.texto ?? '')), { texto: `cantidad cotizada: ${f.cantidad}` }],
      },
    };
  });
  return { salida: { ...salida, productos }, origen: filas.map(f => f.origen) };
}

// ── Lo que se muestra a quien cotiza ──────────────────────────────────────────────────────────────
export interface CuentasLectura extends Cuentas {
  /** El documento se comprueba con código y lo guardado no calza: se puede corregir sin IA. */
  corregible: boolean;
}
export function cuentasDeLaLectura(productos: Array<{ precio: number | null; cantidad: number | null; cargo: boolean; opcional?: boolean }>, texto: string): CuentasLectura {
  const suyos = productos.filter(p => !p.opcional), t = leerTablaCotizacion(texto);
  if (t.probada) {
    // Contra la tabla ya comprobada, fila por fila: el precio impreso viene redondeado y su suma no siempre da el neto exacto.
    const libres = [...t.filas];
    const falta = suyos.filter(p => {
      const k = libres.findIndex(f => p.cargo || f.cargo ? Math.abs((p.precio ?? 0) * (p.cantidad ?? 1) - f.total) <= Math.max(2, f.total * 0.002)
        : (p.cantidad ?? 1) === f.cantidad && Math.abs((p.precio ?? 0) - (f.dcto ? f.total / f.cantidad : f.precio)) <= Math.max(1, f.precio * 0.002));
      if (k >= 0) libres.splice(k, 1);
      return k < 0;
    }).length;
    const suma = suyos.reduce((a, p) => a + (p.precio ?? 0) * (p.cantidad ?? 1), 0), faltan = libres.filter(f => f.total > 0 && !f.cargo).length, si = !falta && !faltan;
    return { estado: si ? 'calzan' : 'no_calzan', suma, neto: t.neto, total: t.total, precios: t.precios, dctoGlobal: t.dctoGlobal, motivo: si ? t.motivo : faltan ? `${faltan} de ${t.filas.length} filas del documento faltan o están distintas` : `${falta} de los productos leídos no están en la tabla del documento`, corregible: !si };
  }
  return { ...cuentasDe(suyos, texto), corregible: false };
}
