// app/lib/tenant.ts
// Multi-cliente: de qué empresa es la petición y qué módulos tiene contratados. Solo runtime nodejs (usa pool).
//
// Regla de oro: el cliente NUNCA se lee de un parámetro, body o header que mande el navegador. Sale de la sesión
// verificada (usuarios.cliente_id vía estadoVigente): ver `getClienteId` en api-auth.ts. Aquí solo vive la ficha comercial.
import pool from '@/app/lib/db';
import { modulosEfectivos, modulosDeCliente, normalizarPlan, type Modulo, type Plan } from '@/app/lib/modulos';

export const CLIENTE_ICA = 1;

export interface FichaCliente { id: number; nombre: string; plan: Plan | 'INTERNO'; estado: string; venceAt: string | null; modulos: Modulo[]; vigente: boolean; maxUsuarios: number | null }

const TTL_MS = 5_000; // corto a propósito: proxy.ts y las rutas tienen cada una su copia de esta caché, y activar/suspender debe regir en segundos
const cache = new Map<number, { ficha: FichaCliente; hasta: number }>();

/** Ficha comercial del cliente (módulos, estado, vencimiento), con caché de 30 s. Cliente 1 = todo, siempre vigente. */
export async function fichaCliente(clienteId: number): Promise<FichaCliente> {
  const c = cache.get(clienteId);
  if (c && c.hasta > Date.now()) return c.ficha;
  let ficha: FichaCliente;
  if (clienteId === CLIENTE_ICA) {
    ficha = { id: 1, nombre: 'LICITANK', plan: 'INTERNO', estado: 'ACTIVO', venceAt: null, modulos: modulosEfectivos(null), vigente: true, maxUsuarios: null };
  } else {
    try {
      const [rows] = await pool.query(
        `SELECT id, nombre, plan, estado, DATE_FORMAT(vence_at, '%Y-%m-%d') AS vence_at, modulos, max_usuarios, activo FROM clientes WHERE id = ? LIMIT 1`, [clienteId]);
      const f = (rows as any[])[0];
      if (!f) {
        ficha = { id: clienteId, nombre: '', plan: 'BASICO', estado: 'BAJA', venceAt: null, modulos: [], vigente: false, maxUsuarios: 0 };
      } else {
        const hoy = new Date().toISOString().slice(0, 10);
        const vencido = !!f.vence_at && f.vence_at < hoy;
        ficha = {
          id: f.id, nombre: f.nombre, plan: normalizarPlan(f.plan), estado: f.estado, venceAt: f.vence_at ?? null,
          // plan + adicionales; aunque la base diga otra cosa, un cliente solo usa módulos ya separados por empresa (ver MODULOS_ACTIVABLES)
          modulos: modulosDeCliente(f.plan, f.modulos),
          vigente: !!f.activo && f.estado === 'ACTIVO' && !vencido,
          maxUsuarios: f.max_usuarios ?? null,
        };
      }
    } catch {
      // Falla cerrado para clientes: sin saber qué contrataron, no se les abre nada.
      ficha = { id: clienteId, nombre: '', plan: 'BASICO', estado: 'ERROR', venceAt: null, modulos: [], vigente: false, maxUsuarios: 0 };
    }
  }
  cache.set(clienteId, { ficha, hasta: Date.now() + TTL_MS });
  return ficha;
}

/** Fuerza a releer la ficha (lo llama el panel del superusuario tras activar/desactivar un módulo). */
export function olvidarFichaCliente(clienteId?: number) {
  if (clienteId == null) cache.clear(); else cache.delete(clienteId);
}

/** ¿Usa la viabilidad / prefiltro de Grupo ICA (motor v4, sus datos)? Solo ICA. Una empresa-cliente con el módulo Viabilidad usa la suya (cliente_viabilidad). */
export async function usaViabilidadDeICA(clienteId: number): Promise<boolean> {
  return clienteId === CLIENTE_ICA;
}

/** ¿Tiene el cliente este módulo activo (y la cuenta vigente)? */
export async function clienteTieneModulo(clienteId: number, modulo: Modulo): Promise<boolean> {
  const f = await fichaCliente(clienteId);
  return f.vigente && f.modulos.includes(modulo);
}

/** Empresa-cliente leída del header `x-cliente-id` que inyecta proxy.ts desde la sesión verificada (el navegador no puede
 *  fijarlo: proxy lo pisa en cada petición). Para rutas que ya leen `x-user-id`. Sin header → null (la ruta debe negar).
 *  Las rutas sensibles usan `getClienteId(req)` de api-auth.ts, que vuelve a verificar el JWT. */
export function clienteDeHeader(req: Request): number | null {
  const n = parseInt(req.headers.get('x-cliente-id') ?? '', 10);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** Anti-IDOR: ¿este negocio (por id) es de la empresa de quien consulta? Las rutas `/api/negocios/[id]/...` la llaman ANTES de leer o
 *  modificar nada: un id de otra empresa responde "no encontrado", igual que uno que no existe. */
export async function negocioEsDeMiEmpresa(req: Request, negocioId: string | number): Promise<boolean> {
  const clienteId = clienteDeHeader(req);
  const id = Number(negocioId);
  if (!clienteId || !Number.isFinite(id)) return false;
  try {
    const [rows] = await pool.query('SELECT 1 FROM negocios WHERE id = ? AND cliente_id = ? LIMIT 1', [id, clienteId]);
    return (rows as unknown[]).length > 0;
  } catch {
    return false; // falla cerrado
  }
}

/** ¿Este negocio es de la empresa que consulta? Grupo ICA (1) pasa siempre, como siempre; para las demás, solo si negocios.cliente_id coincide. Falla cerrado.
 *  Lo usa proxy.ts para que ninguna ruta de Compras (/compras/<id>, /api/compras/<id>/…) entregue un negocio de otra empresa. */
export async function negocioEsDeCliente(negocioId: number, clienteId: number): Promise<boolean> {
  if (clienteId === CLIENTE_ICA) return true;
  if (!Number.isFinite(negocioId) || negocioId <= 0) return false;
  try {
    const [rows] = await pool.query(`SELECT 1 FROM negocios WHERE id = ? AND cliente_id = ? LIMIT 1`, [negocioId, clienteId]);
    return (rows as unknown[]).length > 0;
  } catch {
    return false;
  }
}

/** A quién está asignado un negocio de ESA empresa. null = sin asignar, de otra empresa o error de lectura (quien pregunta falla cerrado). */
export async function asignadoDeNegocio(negocioId: number, clienteId: number): Promise<number | null> {
  try {
    const [rows] = await pool.query(`SELECT asignado_a FROM negocios WHERE id = ? AND cliente_id = ? LIMIT 1`, [negocioId, clienteId]);
    const v = (rows as Array<{ asignado_a: number | null }>)[0]?.asignado_a;
    return v == null ? null : Number(v);
  } catch {
    return null;
  }
}

/** Anti-IDOR para ids que llegan en el cuerpo de una petición (a quién reasignar, con qué empresa postular, qué etiquetas poner):
 *  true solo si TODOS pertenecen a la empresa de quien consulta. Lista blanca de tablas (todas tienen cliente_id). */
export async function registroEsDeMiEmpresa(
  req: Request, tabla: 'usuarios' | 'empresas' | 'etiquetas', ids: number | string | Array<number | string>,
): Promise<boolean> {
  const clienteId = clienteDeHeader(req);
  const lista = (Array.isArray(ids) ? ids : [ids]).map(Number);
  if (!clienteId || lista.some(n => !Number.isFinite(n) || n <= 0)) return false;
  if (lista.length === 0) return true;
  try {
    const [rows] = await pool.query(`SELECT COUNT(*) AS n FROM ${tabla} WHERE cliente_id = ? AND id IN (?)`, [clienteId, lista]);
    return Number((rows as Array<{ n: number }>)[0]?.n) === new Set(lista).size;
  } catch {
    return false; // falla cerrado
  }
}

// ── Documentos (documentos_cache) ────────────────────────────────────────────────────────────────────────────
// Los documentos OFICIALES de Mercado Público son compartidos (cliente_id 0). Lo que sube o genera una empresa-cliente es PRIVADO de ella:
// se guarda bajo un código con prefijo `c<N>:<codigo>` (en la tabla y en la ruta de R2). Así, ningún flujo de Grupo ICA (viabilidad, auditor,
// compras…), que busca por el código a secas, puede toparse con archivos de un cliente, y dos empresas con el mismo nombre de archivo no
// se pisan. Grupo ICA (cliente 1) sigue guardando con el código a secas, exactamente como siempre.

/** Código bajo el que una empresa guarda SUS documentos de una licitación (ICA = el código a secas). */
export function codigoAlmacenDocs(clienteId: number, codigo: string): string {
  return clienteId === CLIENTE_ICA ? codigo : `c${clienteId}:${codigo}`;
}

/** Deja un código tal como lo guarda `documentos_cache` («c4:123-45-LE26») en el código de la licitación («123-45-LE26»). Puro. */
export function codigoDeAlmacen(clienteId: number, almacen: string): string {
  const pref = `c${clienteId}:`;
  return clienteId !== CLIENTE_ICA && almacen.startsWith(pref) ? almacen.slice(pref.length) : almacen;
}

/** De estas licitaciones, ¿cuáles tienen documentos que la empresa PUEDE ver? (los oficiales compartidos + los suyos; los de otra empresa no cuentan).
 *  Consulta solo los códigos pedidos, no toda la tabla: el costo no crece con el total de la plataforma. */
export async function codigosConDocumentos(clienteId: number, codigos: Array<string | null | undefined>): Promise<Set<string>> {
  const unicos = [...new Set(codigos.filter((c): c is string => !!c))];
  const salida = new Set<string>();
  for (let i = 0; i < unicos.length; i += 2000) {
    const trozo = unicos.slice(i, i + 2000);
    const [rows] = clienteId === CLIENTE_ICA
      ? await pool.query(`SELECT DISTINCT licitacion_codigo FROM documentos_cache WHERE licitacion_codigo IN (?)`, [trozo])
      : await pool.query(
          `SELECT DISTINCT licitacion_codigo FROM documentos_cache WHERE (licitacion_codigo IN (?) AND cliente_id = 0) OR licitacion_codigo IN (?)`,
          [trozo, trozo.map(c => codigoAlmacenDocs(clienteId, c))]);
    for (const r of rows as Array<{ licitacion_codigo: string }>) salida.add(codigoDeAlmacen(clienteId, r.licitacion_codigo));
  }
  return salida;
}

/** Fragmento WHERE para los documentos que VE una empresa de una licitación: los oficiales compartidos + los suyos.
 *  Para Grupo ICA queda igual que antes (todo lo que está bajo el código a secas). */
export function filtroDocsVisibles(clienteId: number, codigo: string, alias = ''): { sql: string; params: string[] } {
  const a = alias ? `${alias}.` : '';
  if (clienteId === CLIENTE_ICA) return { sql: `${a}licitacion_codigo = ?`, params: [codigo] };
  return {
    sql: `((${a}licitacion_codigo = ? AND ${a}cliente_id = 0) OR ${a}licitacion_codigo = ?)`,
    params: [codigo, codigoAlmacenDocs(clienteId, codigo)],
  };
}

// ── Cliente de un negocio (para librerías que reciben un negocioId y no el request) ─────────────────────────────────────────────────
const clientePorNegocio = new Map<number, number>();

/** Empresa dueña de un negocio. Un negocio no cambia de empresa, así que se recuerda. Si no existe → 0 (falla cerrado: solo ve lo oficial/compartido). */
export async function clienteDeNegocio(negocioId: number): Promise<number> {
  const c = clientePorNegocio.get(negocioId);
  if (c !== undefined) return c;
  try {
    const [rows] = await pool.query('SELECT COALESCE(cliente_id, 1) AS c FROM negocios WHERE id = ? LIMIT 1', [negocioId]);
    const f = (rows as any[])[0];
    if (!f) return 0;               // no se guarda: el negocio podría crearse después
    clientePorNegocio.set(negocioId, Number(f.c));
    return Number(f.c);
  } catch { return 0; }
}

/** Código bajo el que el dueño de un negocio guarda SUS documentos (cotizaciones, fichas, respaldos…): ICA = el código a secas; otra empresa = c<N>:<código>. */
export async function codigoDocsDeNegocio(negocioId: number, codigo: string): Promise<string> {
  return codigoAlmacenDocs(await clienteDeNegocio(negocioId), codigo);
}

/** Fragmento WHERE de los documentos que VE el dueño de un negocio de una licitación (oficiales compartidos + los suyos). */
export async function docsVisiblesDeNegocio(negocioId: number, codigo: string, alias = ''): Promise<{ sql: string; params: string[] }> {
  return filtroDocsVisibles(await clienteDeNegocio(negocioId), codigo, alias);
}
