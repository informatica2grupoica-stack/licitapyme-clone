// Avance REAL del análisis de viabilidad en curso (qué documento se lee, qué parte de las bases se analiza),
// para mostrarlo en pantalla. Vive en memoria, igual que los turnos: el análisis corre en este mismo proceso y,
// si se reinicia, el análisis muere con él. Va separado por empresa (clienteId + código).
import type { AvanceViabilidad, EstadoPaso } from './viabilidad-avance-tipos';

const g = globalThis as unknown as { __viabAvance?: Map<string, AvanceViabilidad> };
const avances = (g.__viabAvance ??= new Map<string, AvanceViabilidad>());
const clave = (clienteId: number, codigo: string) => `${clienteId}:${codigo}`;

export function iniciarAvance(clienteId: number, codigo: string): void {
  avances.set(clave(clienteId, codigo), { documentos: [], partes: [] });
}
export function terminarAvance(clienteId: number, codigo: string): void {
  avances.delete(clave(clienteId, codigo));
}
export function leerAvance(clienteId: number, codigo: string): AvanceViabilidad | null {
  return avances.get(clave(clienteId, codigo)) ?? null;
}

// Las funciones de abajo no hacen nada si nadie inició el avance (p. ej. la pre-lectura al asignar).
export function avanceDocumentos(clienteId: number, codigo: string, nombres: string[]): void {
  const a = avances.get(clave(clienteId, codigo));
  if (a) a.documentos = nombres.map(nombre => ({ nombre, estado: 'pendiente' }));
}
export function avanceDocumento(clienteId: number, codigo: string, nombre: string, estado: EstadoPaso): void {
  const d = avances.get(clave(clienteId, codigo))?.documentos.find(x => x.nombre === nombre);
  if (d) d.estado = estado;
}
export function avanceParte(clienteId: number, codigo: string, nombre: string, estado: EstadoPaso): void {
  const a = avances.get(clave(clienteId, codigo));
  if (!a) return;
  const p = a.partes.find(x => x.nombre === nombre);
  if (p) p.estado = estado; else a.partes.push({ nombre, estado });
}
