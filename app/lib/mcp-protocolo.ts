// app/lib/mcp-protocolo.ts
// Tipos comunes de las herramientas de anexos con Claude (el conector MCP se quitó el 2026-12-24).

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
