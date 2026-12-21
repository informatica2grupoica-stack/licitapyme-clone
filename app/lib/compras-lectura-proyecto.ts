// app/lib/compras-lectura-proyecto.ts
// «Leer todo el proyecto»: lee en el SERVIDOR (no en el navegador) todos los documentos del proyecto y las cotizaciones del negocio que
// todavía no pasaron por Fichas técnicas, los asigna a su producto y compara contra las bases los productos que quedaron con ficha sin comparar.
// El avance vive en memoria del proceso (un solo servidor): si se reinicia, se vuelve a pulsar y retoma lo que falta (lo ya leído no se relee).
import pool from '@/app/lib/db';
import type { Actor } from '@/app/lib/auditor-opciones';
import { procesarFicha, compararProducto, panelFichas } from '@/app/lib/compras-fichas';
import { fichasDesdeCotizacion } from '@/app/lib/compras-cotizacion-specs';

export interface EstadoLecturaProyecto {
  fase: 'inactiva' | 'leyendo' | 'comparando' | 'lista';
  total: number; hechos: number; actual: string | null;
  asignadas: number; porAsignar: number; soloPrecio: number; yaLeidas: number;
  comparar: { total: number; hechos: number };
  errores: Array<{ nombre: string; error: string }>;
  iniciadoAt: number | null; terminadoAt: number | null; por: string | null;
}

const vacio = (): EstadoLecturaProyecto => ({ fase: 'inactiva', total: 0, hechos: 0, actual: null, asignadas: 0, porAsignar: 0, soloPrecio: 0, yaLeidas: 0, comparar: { total: 0, hechos: 0 }, errores: [], iniciadoAt: null, terminadoAt: null, por: null });
const g = globalThis as unknown as { __lecturaProyecto?: Map<number, EstadoLecturaProyecto> };
const trabajos = (g.__lecturaProyecto ??= new Map());

export const estadoLecturaProyecto = (negocioId: number): EstadoLecturaProyecto => trabajos.get(negocioId) ?? vacio();

// Documentos que no son fichas ni cotizaciones (bases, anexos, garantías…): leerlos solo gasta IA.
const NO_LEER = /anexo|\bbases\b|comprobante|factura|boleta|garant[ií]a|resoluci[oó]n|\bacta\b|contrato|declaraci[oó]n|orden.de.compra|\boc\b|certificado|formulario|merged/i;
const LEIBLE = /\.(pdf|png|jpe?g|webp|docx?|xlsx?|txt)$/i;
const MAX_DOCUMENTOS = 400;
const EN_PARALELO = 2;
const MAX_A_COMPARAR = 80;

type Tarea = { nombre: string; correr: () => Promise<{ asignadas: number; porAsignar: number; soloPrecio: number } | { error: string }> };

function contar(r: { productos: Array<{ resultado: string }>; error: string | null }) {
  if (r.error) return { error: r.error };
  const n = (x: string) => r.productos.filter(p => p.resultado === x).length;
  return { asignadas: n('asignada'), porAsignar: n('por_confirmar') + n('sin_producto') + n('sin_identificar'), soloPrecio: n('no_es_ficha') };
}

/** Arma la lista de lo que falta leer. */
async function tareasPendientes(negocioId: number, codigo: string, actor: Actor): Promise<{ tareas: Tarea[]; yaLeidas: number }> {
  const [docs] = await pool.query(
    `SELECT documento_nombre AS nombre, documento_url_local AS url FROM documentos_cache
      WHERE licitacion_codigo = ? AND categoria = 'DOCUMENTOS_PROPIOS' AND documento_url_local IS NOT NULL ORDER BY id DESC LIMIT ?`, [codigo, MAX_DOCUMENTOS]) as any;
  const [cots] = await pool.query(`SELECT id, archivo_url, archivo_nombre FROM compras_cotizacion WHERE negocio_id = ? AND archivo_url IS NOT NULL ORDER BY id`, [negocioId]) as any;
  const [leidas] = await pool.query(`SELECT DISTINCT documento_url FROM auditor_extraccion WHERE negocio_id = ? AND modo = 'completo' AND error IS NULL AND documento_url IS NOT NULL`, [negocioId]) as any;
  const [marcadas] = await pool.query(`SELECT detalle FROM auditor_evento WHERE negocio_id = ? AND tipo = 'ficha_compras'`, [negocioId]) as any;
  const idsMarcados = (marcadas as any[]).map(m => Number(m.detalle)).filter(n => Number.isFinite(n) && n > 0);
  const [enPanel] = idsMarcados.length ? await pool.query(`SELECT DISTINCT documento_url FROM auditor_extraccion WHERE id IN (?)`, [idsMarcados]) as any : [[]] as any;
  const yaEnPanel = new Set((enPanel as any[]).map(r => r.documento_url));
  const leidasSet = new Set((leidas as any[]).map(r => r.documento_url));

  const tareas: Tarea[] = [];
  let yaLeidas = 0;
  const vistas = new Set<string>();
  // 1) Cotizaciones del negocio: se revisan SIN el filtro barato por texto (el Lector decide qué productos traen especificaciones).
  for (const c of cots as any[]) {
    if (vistas.has(c.archivo_url)) continue; vistas.add(c.archivo_url);
    if (yaEnPanel.has(c.archivo_url)) { yaLeidas++; continue; }
    tareas.push({ nombre: c.archivo_nombre || 'cotización', correr: async () => {
      const r = await fichasDesdeCotizacion({ negocioId, cotizacionId: Number(c.id), actor, forzar: true });
      return r.ruteo ? contar(r.ruteo) : (r.hecho ? { asignadas: 0, porAsignar: 0, soloPrecio: 0 } : { error: r.motivo });
    } });
  }
  // 2) Documentos del proyecto: fichas, catálogos, manuales, Word, Excel… (todo menos bases, anexos y comprobantes).
  for (const d of docs as any[]) {
    const nombre = String(d.nombre || '');
    if (!LEIBLE.test(nombre) || NO_LEER.test(nombre) || vistas.has(d.url)) continue; vistas.add(d.url);
    if (yaEnPanel.has(d.url) || leidasSet.has(d.url)) { yaLeidas++; continue; }
    tareas.push({ nombre, correr: async () => contar(await procesarFicha({ negocioId, url: d.url, nombre, actor })) });
  }
  return { tareas, yaLeidas };
}

async function correr(negocioId: number, codigo: string, actor: Actor, st: EstadoLecturaProyecto) {
  try {
    const { tareas, yaLeidas } = await tareasPendientes(negocioId, codigo, actor);
    st.total = tareas.length; st.yaLeidas = yaLeidas;
    const cola = [...tareas];
    const trabajador = async () => {
      for (let t = cola.shift(); t; t = cola.shift()) {
        st.actual = t.nombre;
        try {
          const r = await t.correr();
          if ('error' in r) st.errores.push({ nombre: t.nombre, error: String(r.error).slice(0, 160) });
          else { st.asignadas += r.asignadas; st.porAsignar += r.porAsignar; st.soloPrecio += r.soloPrecio; }
        } catch (e: any) { st.errores.push({ nombre: t.nombre, error: String(e?.message || e).slice(0, 160) }); }
        st.hechos++;
      }
    };
    await Promise.all(Array.from({ length: EN_PARALELO }, trabajador));

    // Comparar contra las bases lo que quedó con ficha y sin comparar.
    st.fase = 'comparando'; st.actual = null;
    const panel = await panelFichas(negocioId, codigo);
    const aComparar = panel.productos.filter(p => !p.opciones.some(o => o.tecnico.estado !== 'NO_CORRIDO') && p.opciones.some(o => o.fichas.length > 0)).slice(0, MAX_A_COMPARAR);
    st.comparar.total = aComparar.length;
    const colaC = [...aComparar];
    const comparador = async () => {
      for (let p = colaC.shift(); p; p = colaC.shift()) {
        st.actual = p.descripcion;
        try { await compararProducto({ negocioId, licitacionCodigo: codigo, productoCompraId: p.productoId, actor }); }
        catch (e: any) { st.errores.push({ nombre: p.descripcion, error: String(e?.message || e).slice(0, 160) }); }
        st.comparar.hechos++;
      }
    };
    await Promise.all(Array.from({ length: EN_PARALELO }, comparador));
  } catch (e: any) {
    st.errores.push({ nombre: 'Lectura del proyecto', error: String(e?.message || e).slice(0, 160) });
  } finally {
    st.fase = 'lista'; st.actual = null; st.terminadoAt = Date.now();
  }
}

/** Arranca la lectura en segundo plano (si ya hay una en curso, devuelve su avance). */
export function iniciarLecturaProyecto(negocioId: number, codigo: string, actor: Actor): EstadoLecturaProyecto {
  const previo = trabajos.get(negocioId);
  if (previo && (previo.fase === 'leyendo' || previo.fase === 'comparando')) return previo;
  const st: EstadoLecturaProyecto = { ...vacio(), fase: 'leyendo', iniciadoAt: Date.now(), por: actor.nombre };
  trabajos.set(negocioId, st);
  void correr(negocioId, codigo, actor, st);
  return st;
}
