// Sugerir la LÍNEA de cada producto de una cotización que el emparejador por palabras no pudo ubicar.
// Un producto de nombre críptico («TSG-200», «Relacart EZ MI2+») no comparte palabras con el detalle de la línea: aquí la IA lo lee
// como lo leería una persona (¿qué ES este producto? ¿a qué línea corresponde?) y responde con la línea y el porqué, o «ninguna».
// Solo se asigna sola cuando la confianza es ALTA y trae motivo; lo demás queda como sugerencia de un clic o como «no corresponde».
import { crearChatIA as crearChatIABase } from '@/app/lib/gemini';
import { conModuloIA } from '@/app/lib/ia-uso';
const crearChatIA = conModuloIA('auditor', crearChatIABase, 'sugerir-linea');
import { parseJsonIA } from '@/app/lib/json-ia';
import { lectorClaudeActivo, leerConClaude as leerConClaudeBase } from '@/app/lib/lector-claude';
import { memoriaDelNegocio } from '@/app/lib/memoria-equipo';
import { memoriaParaIA, mismoOfrecido } from '@/app/lib/memoria-equipo-core';
const leerConClaude = conModuloIA('auditor', leerConClaudeBase, 'sugerir-linea');

export interface ProductoParaSugerir { idx: number; nombre: string; precioNeto: number | null; cantidad: number | null; proveedor: string }
export interface LineaParaSugerir { item: number; filaId: string; detalle: string; cantidad: number | null; costoNeto: number | null }
export interface SugerenciaLinea { idx: number; filaId: string | null; item: number | null; confianza: 'alta' | 'media' | 'baja'; motivo: string }

/** ¿Se asigna sin preguntar? Con un solo producto en la licitación basta que la IA diga que es ese: no hay otro con que confundirlo
 *  (si no calza en medidas, lo dice la comparación con las bases). Con varios, solo con confianza alta. */
export const seAsignaSola = (s: Pick<SugerenciaLinea, 'filaId' | 'confianza'>, lineas: number) => !!s.filaId && (s.confianza === 'alta' || (lineas === 1 && s.confianza === 'media'));

const MODELO = 'kimi';   // Kimi en todo el Auditor (26-oct-2026); si falla, cae a la cadena normal (GLM)

export const SISTEMA_SUGERIR = `Eres un asistente de compras públicas en Chile. Te doy (A) las LÍNEAS de una licitación (lo que el organismo pide comprar) y (B) productos que un proveedor cotizó. Para cada producto decide a qué línea corresponde.
REGLAS:
- Un producto corresponde a una línea SOLO si es esa misma clase de cosa (un proyector va a la línea de proyectores; un parlante amplificado o un set con mezclador va a «SET AMPLIFICACIÓN»). Compartir una palabra suelta (p. ej. «cámara») no basta: una webcam no es la cámara fotográfica.
- Si el producto es un accesorio, repuesto, otro tamaño/capacidad distinto del pedido, o algo que ninguna línea pide, responde linea = null (ninguna).
- Usa la cantidad y el precio solo como pista secundaria.
- confianza «alta» = es claramente esa línea y puedes decir por qué en una frase concreta; «media» = probable; «baja» = dudoso (en ese caso mejor linea = null).
- No inventes características: razona con lo que dice el nombre del producto y el detalle de la línea.
Responde SOLO un JSON: {"productos":[{"idx":0,"linea":5,"confianza":"alta","motivo":"frase corta"}]} con un elemento por producto (idx = el número que te di; linea = el número de la línea o null).`;

export function construirUsuarioSugerir(productos: ProductoParaSugerir[], lineas: LineaParaSugerir[]): string {
  const l = lineas.map(x => `LÍNEA ${x.item}: ${x.detalle.replace(/\s+/g, ' ').slice(0, 520)} | cantidad ${x.cantidad ?? '?'}${x.costoNeto ? ` | costeo neto unit. ~$${Math.round(x.costoNeto)}` : ''}`).join('\n');
  const p = productos.map(x => `PRODUCTO idx=${x.idx}: ${x.nombre} | proveedor ${x.proveedor || '?'} | cantidad cotizada ${x.cantidad ?? '?'}${x.precioNeto ? ` | precio neto unit. ~$${Math.round(x.precioNeto)}` : ''}`).join('\n');
  return `(A) LÍNEAS DE LA LICITACIÓN\n${l}\n\n(B) PRODUCTOS COTIZADOS SIN LÍNEA\n${p}`;
}

/** Interpreta la respuesta del modelo: descarta líneas que no existen y baja a «media» una «alta» sin motivo concreto. */
export function interpretarSugerencias(raw: unknown, productos: ProductoParaSugerir[], lineas: LineaParaSugerir[]): SugerenciaLinea[] {
  const lista: any[] = Array.isArray((raw as any)?.productos) ? (raw as any).productos : Array.isArray(raw) ? (raw as any[]) : [];
  const porItem = new Map(lineas.map(l => [l.item, l]));
  const out: SugerenciaLinea[] = [];
  for (const p of productos) {
    const r = lista.find(x => Number(x?.idx) === p.idx);
    const item = r?.linea == null || r.linea === '' ? null : Number(r.linea);
    const linea = item != null ? porItem.get(item) : undefined;
    const motivo = String(r?.motivo || '').replace(/\s+/g, ' ').trim().slice(0, 300);
    let confianza: SugerenciaLinea['confianza'] = ['alta', 'media', 'baja'].includes(String(r?.confianza)) ? r.confianza : 'baja';
    if (!linea) { out.push({ idx: p.idx, filaId: null, item: null, confianza: 'baja', motivo: motivo || 'No corresponde a ninguna línea de la licitación.' }); continue; }
    if (confianza === 'alta' && motivo.length < 12) confianza = 'media';
    if (confianza === 'baja') { out.push({ idx: p.idx, filaId: null, item: null, confianza: 'baja', motivo: motivo || 'No se pudo decidir.' }); continue; }
    out.push({ idx: p.idx, filaId: linea.filaId, item: linea.item, confianza, motivo });
  }
  return out;
}

/** Regla extra cuando se le pasan decisiones del equipo (solo con el lector de Claude encendido). */
const REGLA_MEMORIA = `
- (C) trae lo que esta empresa ya decidió con ese mismo producto. Es una PISTA: si algo parecido se aceptó, propón esa línea con confianza «media» aunque la marca o el modelo sean otros, y dilo en el motivo. Si se descartó, no lo propongas para algo igual. Nunca uses (C) para poner «alta».`;

/** `negocioId`: con el lector de Claude encendido, le pasa a la IA lo que el equipo ya decidió. */
export async function sugerirLineas(productos: ProductoParaSugerir[], lineas: LineaParaSugerir[], negocioId?: number): Promise<SugerenciaLinea[]> {
  if (!productos.length || !lineas.length) return [];
  // Con 2+ grupos (Línea 1, Línea 2…) el «item» se repite (1.3 y 2.3) y una respuesta «línea 3» caía en la última: al modelo se le da un número único por línea.
  const numeradas = lineas.map((l, i) => ({ ...l, item: i + 1 }));
  const real = (n: number | null) => n == null ? null : lineas[n - 1]?.item ?? null;
  const usuario = construirUsuarioSugerir(productos, numeradas);
  if (lectorClaudeActivo()) {
    try {
      const decisiones = negocioId ? await memoriaDelNegocio(negocioId) : [];
      const memoria = memoriaParaIA(productos.map(p => p.nombre), decisiones);
      const r = await leerConClaude([{ role: 'system', content: SISTEMA_SUGERIR + (memoria ? REGLA_MEMORIA : '') }, { role: 'user', content: memoria ? `${usuario}\n\n(C) LO QUE LA EMPRESA YA DECIDIÓ\n${memoria}` : usuario }], { esfuerzo: 'medium' });
      const leido = parseJsonIA<any>(r.choices[0].message.content);
      if (!leido) throw new Error('respuesta no interpretable');
      // Lo aprendido sugiere, nunca asigna: si había una decisión sobre ese producto, la confirma una persona.
      const conMemoria = new Set(productos.filter(p => decisiones.some(d => d.tipo !== 'CORRECCION' && mismoOfrecido(d.ofrecido, p.nombre))).map(p => p.idx));
      return interpretarSugerencias(leido, productos, numeradas).map(s => ({ ...s, item: real(s.item), confianza: s.confianza === 'alta' && conMemoria.has(s.idx) ? 'media' : s.confianza }));
    } catch (e) { console.warn('[sugerir-linea] Claude falló, se decide con Kimi:', String(e).slice(0, 200)); }
  }
  const completion: any = await crearChatIA({
    messages: [{ role: 'system', content: SISTEMA_SUGERIR }, { role: 'user', content: usuario }],
    temperature: 0, stream: false, max_tokens: 8_000, response_format: { type: 'json_object' },
  }, { timeoutMs: 150_000, proveedorPreferido: MODELO });
  const parsed = parseJsonIA<any>(String(completion.choices?.[0]?.message?.content ?? ''));
  if (!parsed) throw new Error('el modelo no devolvió una respuesta interpretable');
  return interpretarSugerencias(parsed, productos, numeradas).map(s => ({ ...s, item: real(s.item) }));
}
