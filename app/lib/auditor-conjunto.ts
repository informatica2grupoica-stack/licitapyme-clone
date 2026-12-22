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
No inventes. Responde SOLO un JSON: {"productos":[{"id":1,"tipo":"equipo"}]}.`;

/** Solo hay conjunto si queda exactamente UN equipo: con dos, alguien tiene que elegir y las piezas no se asignan solas. */
export function interpretarConjunto(raw: unknown, ids: number[]): { principalId: number; piezas: number[] } | null {
  const lista: any[] = Array.isArray((raw as any)?.productos) ? (raw as any).productos : [];
  const tipo = new Map(lista.map(x => [Number(x?.id), String(x?.tipo)]));
  const equipos = ids.filter(id => tipo.get(id) === 'equipo');
  const piezas = ids.filter(id => tipo.get(id) === 'pieza');
  return equipos.length === 1 && piezas.length ? { principalId: equipos[0], piezas } : null;
}

export async function clasificarConjunto(detalleItem: string, opciones: OpcionDeItem[]) {
  const usuario = `ÍTEM: ${detalleItem.replace(/\s+/g, ' ').slice(0, 1_200)}\n\nPRODUCTOS:\n${opciones.map(o => `id=${o.id}: ${o.nombre} | proveedor ${o.proveedor || '?'} | precio neto unit. ~$${Math.round(o.precioNeto)}`).join('\n')}`;
  const completion: any = await crearChatIA({
    messages: [{ role: 'system', content: SISTEMA }, { role: 'user', content: usuario }],
    temperature: 0, stream: false, max_tokens: 4_000, response_format: { type: 'json_object' },
  }, { timeoutMs: 120_000, proveedorPreferido: 'kimi' });
  return interpretarConjunto(parseJsonIA(String(completion.choices?.[0]?.message?.content ?? '')), opciones.map(o => o.id));
}
