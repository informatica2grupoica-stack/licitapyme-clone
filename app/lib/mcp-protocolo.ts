// app/lib/mcp-protocolo.ts
// Lo mínimo del protocolo MCP sobre «Streamable HTTP» sin estado: cada POST trae un mensaje JSON-RPC y se responde con JSON.
// Sin red ni base de datos, para poder probarlo.

export interface Herramienta {
  name: string;
  title: string;
  description: string;
  inputSchema: { type: 'object'; properties: Record<string, unknown>; required?: string[] };
  annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean };
  ejecutar: (args: Record<string, unknown>) => Promise<string>;
}

/** Error cuyo mensaje se le puede mostrar a Claude tal cual. */
export class AvisoMcp extends Error {}

const VERSIONES = ['2025-11-25', '2025-06-18', '2025-03-26'];

type Mensaje = { jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, unknown> };

/** Devuelve el cuerpo de la respuesta, o null si el mensaje era una notificación (se responde 202 vacío). */
export async function atenderMcp(mensaje: unknown, herramientas: Herramienta[], instrucciones: string): Promise<object | null> {
  const m = (mensaje && typeof mensaje === 'object' && !Array.isArray(mensaje) ? mensaje : {}) as Mensaje;
  const error = (code: number, message: string) => ({ jsonrpc: '2.0', id: m.id ?? null, error: { code, message } });
  if (m.jsonrpc !== '2.0' || typeof m.method !== 'string') return error(-32600, 'Mensaje no válido');
  if (m.id === undefined) return null;
  const ok = (result: object) => ({ jsonrpc: '2.0', id: m.id, result });

  if (m.method === 'initialize') {
    const pedida = String(m.params?.protocolVersion ?? '');
    return ok({
      protocolVersion: VERSIONES.includes(pedida) ? pedida : VERSIONES[0],
      capabilities: { tools: {} },
      serverInfo: { name: 'licitank', title: 'LICITANK', version: '1.0.0' },
      instructions: instrucciones,
    });
  }
  if (m.method === 'ping') return ok({});
  if (m.method === 'tools/list') {
    return ok({ tools: herramientas.map(h => ({ name: h.name, title: h.title, description: h.description, inputSchema: h.inputSchema, annotations: h.annotations })) });
  }
  if (m.method === 'tools/call') {
    const h = herramientas.find(x => x.name === m.params?.name);
    if (!h) return error(-32602, 'Herramienta desconocida');
    try {
      return ok({ content: [{ type: 'text', text: await h.ejecutar((m.params?.arguments ?? {}) as Record<string, unknown>) }] });
    } catch (e) {
      if (!(e instanceof AvisoMcp)) console.error('[mcp]', h.name, String(e));
      const texto = e instanceof AvisoMcp ? e.message : 'No se pudo completar la acción en LICITANK.';
      return ok({ content: [{ type: 'text', text: texto }], isError: true });
    }
  }
  return error(-32601, 'Método no disponible');
}
