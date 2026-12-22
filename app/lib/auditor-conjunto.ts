// CONJUNTO AUTOMÁTICO (dueño, 21-dic-2026, 1274565-23-LE26): todo lo que se sube para un ítem es UNA oferta. El equipo que pide el ítem
// es la opción principal y sus piezas (cables, adaptadores, herrajes) se le suman solas. Ante la duda no se junta nada: sumar de más infla el costo.
import { crearChatIA as crearChatIABase } from '@/app/lib/gemini';
import { conModuloIA } from '@/app/lib/ia-uso';
import { parseJsonIA } from '@/app/lib/json-ia';
const crearChatIA = conModuloIA('auditor', crearChatIABase, 'conjunto');

export interface OpcionDeItem { id: number; nombre: string; precioNeto: number; proveedor: string }

const SISTEMA = `Te doy lo que pide un ítem de una licitación y los productos cotizados para ese ítem. Clasifica cada producto:
- "equipo": es la cosa que pide el ítem (o compite por serlo: otro modelo o el mismo de otro proveedor).
- "pieza": accesorio o componente que acompaña al equipo y se compra ADEMÁS de él (cable, adaptador, soporte, herraje).
- "duda": no estás seguro, o es la misma pieza que otro producto de la lista cotizada por otro proveedor.
- "duda" también si el nombre del equipo dice que ya lo trae («+ 4 cartuchos», «incluye soporte», «con cable»): comprarlo aparte sería pagarlo dos veces.
No inventes. Responde SOLO un JSON: {"productos":[{"id":1,"tipo":"equipo"}]}.`;

const raiz = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().match(/[a-z]{4,}/g)?.map(w => w.replace(/(es|s|e)$/, '')) ?? [];

/** El nombre del equipo dice que ya trae ese accesorio («+ 4 cartuchos», «incluye soporte»): sumarlo infla el costo (1274285-66-L126, +68 %). */
export function yaIncluido(equipo: string, pieza: string): boolean {
  const incluidos = [...equipo.matchAll(/(?:\+|\binclu\w*|\bcon\b)\s*(?:\d+\s*)?([^+,;()]+)/gi)].flatMap(m => m[1].split(/\by\b/i).flatMap(t => raiz(t).slice(0, 1)));
  const de = new Set(raiz(pieza));
  return incluidos.some(w => de.has(w));
}

/** Solo hay conjunto si queda exactamente UN equipo: con dos, alguien tiene que elegir y las piezas no se asignan solas. */
export function interpretarConjunto(raw: unknown, ids: number[]): { principalId: number; piezas: number[] } | null {
  const lista: any[] = Array.isArray((raw as any)?.productos) ? (raw as any).productos : [];
  const tipo = new Map(lista.map(x => [Number(x?.id), String(x?.tipo)]));
  const equipos = ids.filter(id => tipo.get(id) === 'equipo');
  const piezas = ids.filter(id => tipo.get(id) === 'pieza');
  return equipos.length === 1 && piezas.length ? { principalId: equipos[0], piezas } : null;
}

/** Con UN solo equipo, los productos de otra cotización que ese equipo ya trae: no son una alternativa (el cartucho suelto «ganaba» por precio a la
 *  cocinilla completa y bajaba el total del proveedor, 1274285-66-L126). */
export function piezasYaIncluidas(raw: unknown, opciones: OpcionDeItem[]): { principalId: number; incluidas: number[] } | null {
  const lista: any[] = Array.isArray((raw as any)?.productos) ? (raw as any).productos : [];
  const equipos = opciones.filter(o => lista.some(x => Number(x?.id) === o.id && x?.tipo === 'equipo'));
  if (equipos.length !== 1) return null;
  const incluidas = opciones.filter(o => o.id !== equipos[0].id && o.precioNeto < equipos[0].precioNeto && yaIncluido(equipos[0].nombre, o.nombre)
    && !yaIncluido(o.nombre, equipos[0].nombre)).map(o => o.id);
  return incluidas.length ? { principalId: equipos[0].id, incluidas } : null;
}

// Lo ya clasificado no se vuelve a preguntar: al leer 8 cotizaciones se consultaba la IA por todos los ítems después de CADA una.
const yaClasificado = new Map<string, any>();

export async function clasificarConjunto(detalleItem: string, opciones: OpcionDeItem[]) {
  const usuario = `ÍTEM: ${detalleItem.replace(/\s+/g, ' ').slice(0, 1_200)}\n\nPRODUCTOS:\n${opciones.map(o => `id=${o.id}: ${o.nombre} | proveedor ${o.proveedor || '?'} | precio neto unit. ~$${Math.round(o.precioNeto)}`).join('\n')}`;
  let raw = yaClasificado.get(usuario);
  if (!raw) {
    const completion: any = await crearChatIA({
      messages: [{ role: 'system', content: SISTEMA }, { role: 'user', content: usuario }],
      temperature: 0, stream: false, max_tokens: 4_000, response_format: { type: 'json_object' },
    }, { timeoutMs: 120_000, proveedorPreferido: 'kimi' });
    raw = parseJsonIA(String(completion.choices?.[0]?.message?.content ?? ''));
    if (yaClasificado.size > 2_000) yaClasificado.clear();
    if (raw) yaClasificado.set(usuario, raw);
  }
  const sobran = piezasYaIncluidas(raw, opciones);
  const conjunto = interpretarConjunto(raw, opciones.map(o => o.id));
  if (!conjunto) return sobran && { principalId: sobran.principalId, piezas: [], incluidas: sobran.incluidas };
  const nombre = (id: number) => opciones.find(o => o.id === id)?.nombre ?? '';
  const piezas = conjunto.piezas.filter(id => !yaIncluido(nombre(conjunto.principalId), nombre(id)));
  const incluidas = sobran?.incluidas ?? [];
  return piezas.length || incluidas.length ? { ...conjunto, piezas, incluidas } : null;
}
