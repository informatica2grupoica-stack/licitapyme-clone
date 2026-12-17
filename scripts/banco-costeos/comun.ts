// Banco de pruebas de cantidades e ítems del lector de bases. Ver correr.mts.
import fs from 'fs';
import mysql from 'mysql2/promise';
import { parsearPlanillaCosteo } from '../../app/lib/planilla-costeo-parser';

export const DIR = 'scripts/banco-costeos';
export interface Item { nombre: string; cantidad: number | null; unidad: string }
export interface Caso { codigo: string; revisado: 'a_mano' | 'sin_revisar'; items: Item[] }
export interface Doc { nombre: string; categoria: string | null; texto: string; metodo: string | null }

export const leer = (docs: Doc[]): Item[] =>
  (parsearPlanillaCosteo(docs as any)?.items ?? []).map(i => ({ nombre: i.descripcion, cantidad: i.cantidad ?? null, unidad: i.unidad ?? '' }));

export async function conectar() {
  const env: Record<string, string> = Object.fromEntries(fs.readFileSync('.env.local', 'utf8').split(/\r?\n/).filter(l => /^DB_/.test(l))
    .map(l => { const i = l.indexOf('='); return [l.slice(0, i), l.slice(i + 1).replace(/\s+#.*$/, '').trim().replace(/^["']|["']$/g, '')]; }));
  const c = await mysql.createConnection({ host: env.DB_HOST, port: Number(env.DB_PORT), user: env.DB_USER, password: env.DB_PASSWORD, database: env.DB_NAME });
  await c.query('SET SESSION TRANSACTION READ ONLY');
  return c;
}

export async function documentos(c: mysql.Connection, codigo: string): Promise<Doc[]> {
  const [rows] = await c.query(
    `SELECT documento_nombre nombre, categoria, texto_extraido texto, metodo_extraccion metodo FROM documentos_cache
      WHERE licitacion_codigo = ? AND texto_extraido IS NOT NULL AND COALESCE(categoria, '') <> 'DOCUMENTOS_PROPIOS' ORDER BY id`, [codigo]);
  return (rows as Doc[]).filter(d => !/costeo/i.test(`${d.nombre} ${d.categoria ?? ''}`));
}
