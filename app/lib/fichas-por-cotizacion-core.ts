// app/lib/fichas-por-cotizacion-core.ts
// ¿A QUÉ PRODUCTOS VA UNA FICHA, SEGÚN LO QUE COTIZARON LOS PROVEEDORES? Núcleo PURO (sin BD ni IA).
// La ficha dice «TACTIX 335009» y las bases piden «Llave Stilson Truper 18"»: comparando esos dos textos nadie los une. La cotización sí: el proveedor
// ofreció ESE modelo para ESE producto y el pareo ya lo asignó. Una ficha sirve para todos los productos donde se cotizó su modelo (ítems repetidos).
// Asignar no es aprobar: después la ficha se compara con las bases y una persona aprueba.
import { conflictosMedibles, palabrasClave } from '@/app/lib/compras-cotizacion-emparejar';
import { choqueDeMaterial, loCubreElRango } from '@/app/lib/respuesta-corta-core';

export interface FichaPorUbicar { marca: string; modelo: string; sku?: string; nombre: string; /** nombre del archivo: suele decir el producto («SILLA BACINICA COIGUE.pdf») */ archivo?: string }
export interface OfertaCotizada { productoId: number; pedido: string; linea: string; proveedor: string | null }
export interface DestinoFicha { productoId: number; proveedor: string | null; clave: string }

const pegado = (s: string): string => String(s ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');

/** Medidas, tensiones y normas que parecen código y no lo son: «220V», «PN16», «DN100», «PE100», «18V», «IP68», «ISO4427». */
const NO_ES_CODIGO = /^(?:\d+(?:v|w|kw|hp|mm|cm|m|mt|mts|lts?|l|kg|hz|ah|bar|kva|rpm|pulg|un)|(?:pn|dn|pe|ip|iso|din|en|sch|clase|serie|r)\d+)$/;

/** Los códigos con que se reconoce el modelo: «PQWT-L30» → pqwtl30, «SS 609» → ss609, «TE- AP 750 E» → teap750e. */
export function codigosDeFicha(f: FichaPorUbicar): string[] {
  const out = new Set<string>();
  const poner = (t: string) => { const k = pegado(t); if (/\d/.test(k) && (/[a-z]/.test(k) ? k.length >= 4 : k.length >= 6) && k.length <= 24 && !NO_ES_CODIGO.test(k)) out.add(k); };
  for (const campo of [f.modelo, f.sku ?? '']) {
    for (const trozo of String(campo ?? '').split(/[;,/()|]|\s-\s/)) {
      const palabras = trozo.split(/\s+/).filter(Boolean);
      // «TUBO PE100 75mm PN10» es una descripción, no un modelo: junta no vale; de a una palabra solo quedan las que sí son código.
      if (palabras.some(w => NO_ES_CODIGO.test(pegado(w)))) palabras.forEach(poner); else poner(trozo);
    }
  }
  return [...out];
}
/** Modelos con nombre y sin número («ELEKTRA LIGHT»): valen solo si la línea también dice la marca o si son dos palabras. */
function nombreDeModelo(f: FichaPorUbicar): string | null {
  const k = pegado(f.modelo);
  return /^[a-z]{8,24}$/.test(k) && pegado(f.marca).length >= 4 ? k : null;
}

/** El código aparece entero en la línea: no puede seguir con otro dígito («GSB13» no es «GSB130») ni venir pegado a otro número por delante. */
export function lineaNombra(linea: string, codigo: string): boolean {
  const t = pegado(linea);
  for (let i = t.indexOf(codigo); i >= 0; i = t.indexOf(codigo, i + 1)) {
    const antes = t[i - 1] ?? '', despues = t[i + codigo.length] ?? '';
    if (/\d/.test(codigo[0]) && /\d/.test(antes)) continue;
    if (/\d/.test(codigo[codigo.length - 1]) && /\d/.test(despues)) continue;
    return true;
  }
  return false;
}

/** Palabras del archivo que no dicen qué producto es. */
const DE_ARCHIVO = new Set(['ficha', 'ficho', 'tecnica', 'tecnico', 'catalogo', 'cotizacion', 'pdf', 'png', 'jpg', 'jpeg', 'webp', 'docx', 'doc', 'txt', 'copia', 'item', 'manual', 'spec', 'spa', 'ltda', 'comercial', 'completada', 'mano', 'captura', 'pantalla', 'propuesta', 'producto', 'datasheet']);
const palabras = (t: string): Set<string> => new Set([...palabrasClave(t)].filter(p => !DE_ARCHIVO.has(p)));
/** Cuánto se parecen dos nombres (0 a 1): palabras en común sobre el promedio de las dos. */
function parecido(a: Set<string>, b: Set<string>): number {
  const comunes = [...a].filter(p => b.has(p)).length;
  return comunes < 2 ? 0 : (2 * comunes) / (a.size + b.size);
}
/** Más flojo: solo vale si además la IA propuso ese mismo producto (dos señales independientes que coinciden). */
export const PARECIDO_CON_IA = { minimo: 0.5, ventaja: 0.05 };
/** Nombre casi igual al de UNA línea cotizada y lejos de las demás. Medido con lo que asignó el equipo en 23 licitaciones (24-dic-2026). */
export const PARECIDO = { minimo: 0.85, ventaja: 0.15 };

const seContradicen = (pedido: string, nombre: string): boolean =>
  !!choqueDeMaterial(pedido, nombre) || conflictosMedibles(pedido, nombre).some(c => c.grave && !loCubreElRango(pedido, nombre, c.clase));

/** Productos donde un proveedor cotizó lo que muestra la ficha y nada los contradice (medida menor, material): por el modelo y, si no hay, por el nombre. */
export function destinosPorCotizacion(f: FichaPorUbicar, ofertas: OfertaCotizada[], umbral = PARECIDO): DestinoFicha[] {
  const nombre = [f.marca, f.modelo, f.nombre].filter(Boolean).join(' ');
  const codigos = codigosDeFicha(f), conNombre = nombreDeModelo(f), marca = pegado(f.marca), suyas = palabras(nombre);
  const out = new Map<string, DestinoFicha>();
  const poner = (o: OfertaCotizada, clave: string) => { if (!seContradicen(o.pedido, nombre)) out.set(`${o.productoId}:${o.proveedor ?? ''}`, { productoId: o.productoId, proveedor: o.proveedor, clave }); };
  // Con dos códigos («BB 080» y VALRED0BB080) manda, dentro de cada proveedor, la línea que nombra más: «BB 080» solo también lo dice el medidor.
  const cuantos = (o: OfertaCotizada) => codigos.filter(c => lineaNombra(o.linea, c)).length;
  const tope = new Map<string | null, number>();
  for (const o of ofertas) tope.set(o.proveedor, Math.max(tope.get(o.proveedor) ?? 0, cuantos(o)));
  for (const o of ofertas) {
    if (cuantos(o) < tope.get(o.proveedor)!) continue;
    // Un código corto («7E-G1») se repite en otros rubros: además tiene que compartir una palabra del producto.
    const clave = codigos.find(c => lineaNombra(o.linea, c) && (c.length >= 5 || [...palabras(o.linea)].some(p => suyas.has(p))))
      ?? (conNombre && pegado(o.linea).includes(conNombre) && pegado(o.linea).includes(marca) ? conNombre : null);
    if (clave) poner(o, clave);
  }
  if (out.size) return [...out.values()];

  const textos = [suyas, palabras(f.archivo ?? '')].filter(t => t.size >= 2);
  const puntos = new Map<string, number>();
  for (const o of ofertas) if (!puntos.has(o.linea)) {
    // Los dos traen modelo y no es el mismo (PQ128C ↔ PQ125C, SVM 200 ↔ SVM 150), o la medida es otra: no es ese producto aunque se llame igual.
    const otro = conflictosMedibles(o.linea, nombre).some(c => c.clase === 'modelo' || c.grave || c.superior) && !loCubreElRango(o.linea, nombre, 'mm');
    puntos.set(o.linea, otro ? 0 : Math.max(0, ...textos.map(t => parecido(t, palabras(o.linea)))));
  }
  const mejor = Math.max(0, ...puntos.values());
  if (mejor < umbral.minimo) return [];
  const ganan = ofertas.filter(o => puntos.get(o.linea)! >= mejor - 1e-9 && !conflictosMedibles(o.pedido, nombre).some(c => c.superior));
  const suyos = new Set(ganan.map(o => o.productoId));
  // «Tubería HDPE» sin medida calza con todas: si las líneas empatadas son de productos distintos, no se sabe cuál es.
  const textosDe = (que: (o: OfertaCotizada) => string) => new Set(ganan.map(o => pegado(que(o)))).size;
  if (textosDe(o => o.pedido) > 1 && textosDe(o => o.linea) > 1) return [];
  if (mejor - Math.max(0, ...ofertas.filter(o => !suyos.has(o.productoId)).map(o => puntos.get(o.linea)!)) < umbral.ventaja) return [];
  for (const o of ganan) poner(o, 'nombre');
  return [...out.values()];
}
