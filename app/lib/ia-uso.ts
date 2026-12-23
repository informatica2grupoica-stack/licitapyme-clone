// app/lib/ia-uso.ts
// Gasto de IA por perfil y módulo (migration-139, tabla ia_uso). Cada llamada exitosa al modelo de
// texto (crearChatIA → logTelemetriaIA en gemini.ts) deja UNA fila: quién la disparó, en qué módulo,
// con qué modelo, tokens y costo en USD. Alimenta /admin/gasto-ia.
//
// Atribución:
//  · módulo: cada archivo que llama a crearChatIA lo declara con `conModuloIA('viabilidad', crearChatIABase)`.
//  · usuario: el que tiene la sesión en la petición que originó la llamada (cookie JWT). Las corridas
//    sin petición (cron, scheduler, scripts) quedan con usuario_id NULL → "Automático (sistema)".
//    `conUsuarioIA` lo fija a mano cuando la llamada corre desacoplada de la petición.
//  · licitación: 1) la fijada con `conUsuarioIA` (código o negocio), 2) la de la ruta de la API (/api/negocios/<id>/…,
//    /api/compras/<id>/…, /api/…/<código>), 3) la de la pantalla que hizo la petición (rutas que llevan el código en el cuerpo:
//    anexos, chat). Hasta el 2026-12-23 solo la viabilidad la anotaba: el Auditor y Compras de antes quedaron sin licitación.
import { AsyncLocalStorage } from 'node:async_hooks';

export type ModuloIA =
  | 'viabilidad' | 'consultas' | 'auditor' | 'anexos' | 'compras' | 'costeo' | 'prefiltro' | 'ocr' | 'otros';

export const MODULOS_IA: Record<ModuloIA, string> = {
  viabilidad: 'Viabilidad',
  consultas: 'Consultas / chat de documentos',
  auditor: 'Auditor (técnico, costo, mercado)',
  anexos: 'Anexos',
  compras: 'Compras',
  costeo: 'Costeo y precios',
  prefiltro: 'Prefiltro / clasificación',
  ocr: 'OCR (lectura de documentos escaneados)',
  otros: 'Otros',
};

interface ContextoIA { modulo?: ModuloIA; funcion?: string; licitacion?: string; negocioId?: number; usuarioId?: number | null; usuarioNombre?: string | null }
const als = new AsyncLocalStorage<ContextoIA>();

/** Envuelve `crearChatIA` de un archivo: toda llamada que haga queda atribuida a ese módulo. `funcion` (opcional) dice cuál
 *  parte del módulo la hizo y se guarda como «modulo.funcion» (p. ej. «auditor.lector»): el panel agrupa por lo de antes del
 *  punto. Gana el módulo de AFUERA (quien originó la llamada) y la función de ADENTRO (el archivo que de verdad llamó al modelo). */
export function conModuloIA<F extends (...a: any[]) => Promise<any>>(modulo: ModuloIA, fn: F, funcion?: string): F {
  return ((...args: any[]) => als.run({ ...als.getStore(), modulo: als.getStore()?.modulo ?? modulo, funcion: funcion ?? als.getStore()?.funcion }, () => fn(...args))) as F;
}

/** Corre `fn` atribuyendo el gasto a un usuario (y licitación, por código o por negocio) explícitos. */
export function conUsuarioIA<T>(ctx: { usuarioId?: number | null; usuarioNombre?: string | null; licitacion?: string; negocioId?: number }, fn: () => Promise<T>): Promise<T> {
  return als.run({ ...als.getStore(), ...ctx }, fn);
}

async function usuarioActual(): Promise<{ id: number | null; nombre: string | null }> {
  const c = als.getStore();
  if (c && c.usuarioId !== undefined) return { id: c.usuarioId ?? null, nombre: c.usuarioNombre ?? null };
  try {
    const { getSession } = await import('@/app/lib/auth'); // next/headers: solo existe dentro de una petición
    const s = await getSession();
    if (s) return { id: Number(s.id), nombre: s.nombre || s.email || null };
  } catch { /* fuera de una petición (cron, scripts) → automático */ }
  return { id: null, nombre: null };
}

/** Qué licitación nombra una ruta de LICITANK (de la API o de la pantalla). null si no nombra ninguna. */
export function licitacionDeRuta(ruta: string): { codigo: string } | { negocioId: number } | null {
  let r = ruta;
  try { r = decodeURIComponent(ruta); } catch { /* ruta mal codificada: se usa tal cual */ }
  const codigo = r.match(/\/(\d+-\d+-[A-Z]+\d+)(?=\/|$)/i)?.[1];
  if (codigo) return { codigo: codigo.toUpperCase() };
  const negocio = r.match(/^\/(?:api\/)?(?:negocios|compras)\/(\d+)(?=\/|$)/)?.[1];
  return negocio ? { negocioId: Number(negocio) } : null;
}

const codigoDeNegocio = new Map<number, string>(); // el código de un negocio no cambia
async function buscarCodigo(negocioId: number): Promise<string | null> {
  if (!codigoDeNegocio.has(negocioId)) {
    const { default: pool } = await import('@/app/lib/db');
    const [[n]] = await pool.query('SELECT licitacion_codigo FROM negocios WHERE id = ?', [negocioId]) as any;
    if (!n?.licitacion_codigo) return null;
    codigoDeNegocio.set(negocioId, String(n.licitacion_codigo));
  }
  return codigoDeNegocio.get(negocioId)!;
}

async function licitacionActual(ctx: ContextoIA | undefined): Promise<string | null> {
  if (ctx?.licitacion) return ctx.licitacion;
  try {
    if (ctx?.negocioId) return await buscarCodigo(ctx.negocioId);
    const { headers } = await import('next/headers'); // solo existe dentro de una petición
    const h = await headers();
    const pantalla = h.get('referer');
    const de = licitacionDeRuta(h.get('x-ruta') ?? '') ?? (pantalla ? licitacionDeRuta(new URL(pantalla).pathname) : null);
    if (de) return 'codigo' in de ? de.codigo : await buscarCodigo(de.negocioId);
  } catch { /* fuera de una petición (cron, scripts) → sin licitación */ }
  return null;
}

function proveedorDe(modelo: string): string {
  const m = modelo.toLowerCase();
  if (m.includes('glm')) return 'zai';
  if (m.includes('deepseek')) return 'deepseek';
  if (m.includes('gemini')) return 'gemini';
  if (m.includes('kimi')) return 'kimi';
  if (m.includes('claude')) return 'anthropic';
  return 'otro';
}

let avisoTabla = false;
/** Guarda una llamada al modelo. Nunca lanza ni bloquea a quien la llama. */
export function registrarUsoIA(d: { modelo: string; respaldo: boolean; tokensIn: number; tokensOut: number; costoUSD: number; ms: number;
  /** Etiqueta «modulo.funcion» que manda sobre la del contexto (p. ej. 'ocr.glm'): el OCR no pasa por crearChatIA y no tiene módulo propio en el contexto. */
  etiqueta?: string }): void {
  const ctx = als.getStore();
  void (async () => {
    try {
      const [{ default: pool }, { ahoraChileSQL }, { clienteActual }, u, licitacion] = await Promise.all([import('@/app/lib/db'), import('@/app/lib/tz'), import('@/app/lib/medidor-cliente'), usuarioActual(), licitacionActual(ctx)]);
      const clienteId = await clienteActual(u.id); // multiempresa: de qué empresa-cliente es el gasto (medidor-cliente.ts)
      const resto = [u.id, u.nombre, (d.etiqueta ?? `${ctx?.modulo ?? 'otros'}${ctx?.funcion ? `.${ctx.funcion}` : ''}`).slice(0, 40), licitacion, proveedorDe(d.modelo), d.modelo, d.respaldo ? 1 : 0,
        Math.round(d.tokensIn), Math.round(d.tokensOut), d.costoUSD.toFixed(6), Math.round(d.ms)];
      const columnas = 'usuario_id, usuario_nombre, modulo, licitacion_codigo, proveedor, modelo, respaldo, tokens_in, tokens_out, costo_usd, duracion_ms';
      try {
        await pool.query(`INSERT INTO ia_uso (created_at, cliente_id, ${columnas}) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`, [ahoraChileSQL(), clienteId, ...resto]);
      } catch (e) {
        // migration-185 sin aplicar todavía: se guarda igual, sin la empresa (queda en 1 por defecto cuando se aplique).
        if ((e as { code?: string })?.code !== 'ER_BAD_FIELD_ERROR') throw e;
        await pool.query(`INSERT INTO ia_uso (created_at, ${columnas}) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`, [ahoraChileSQL(), ...resto]);
      }
    } catch (e) {
      if (!avisoTabla) { avisoTabla = true; console.warn('[ia-uso] no se pudo registrar el gasto de IA (¿falta aplicar migration-139?):', String((e as Error)?.message ?? e).slice(0, 120)); }
    }
  })();
}
