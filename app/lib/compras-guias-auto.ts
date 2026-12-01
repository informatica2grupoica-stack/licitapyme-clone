// app/lib/compras-guias-auto.ts
// Carga automática de las guías de despacho hechas en Obuma (dueño, 1-dic-2026: «que caigan a su licitación»). La llama el scheduler cada
// hora en horario laboral. Cada guía se reconoce con las mismas reglas del botón «Actualizar desde Obuma». La que calza con UN negocio queda
// guardada en él; la que no calza con ninguno, o calza con varios, queda en la bandeja «Guías sin licitación» para asignarla a mano.
// No enlaza nada a la entrega ni cierra tareas: eso sigue siendo de una persona.
import pool from '@/app/lib/db';
import { ahoraChileSQL } from '@/app/lib/tz';
import { guiasRecientesObuma, referenciasGuiasObuma, centrosDeCostoCompleto, proyectosParaCruce, olvidarCacheGuias } from '@/app/lib/obuma';
import { guiasPropiasDelNegocio, sumarGuiasAlNegocio, leerAjustesGuias, RUTS_CON_GUIAS_OBUMA, CLIENTE_CON_OBUMA } from '@/app/lib/compras-guia-despacho-obuma';

/** La bandeja mira las guías de los últimos 90 días: las más antiguas son de licitaciones sin módulo de Compras. */
const DIAS_BANDEJA = 90;
/** Guías con PDF/estado consultados por pasada (2 llamadas cada una); lo que no alcanza entra en la siguiente. */
const CUPO_POR_PASADA = 60;

export interface GuiaSinLicitacion {
  folio: string; fecha: string; neto: number; centroNombre: string | null; observacion: string; referencias: string[];
  /** Vacío = no se reconoció; con 2 o más = calza con varios negocios. */
  candidatos: { negocioId: number; codigo: string }[];
}
export interface NegocioParaGuia { negocioId: number; codigo: string; nombre: string }

/** Negocios con Compras abierta de las empresas que emiten guías en Obuma. */
export async function negociosQueRecibenGuias(): Promise<NegocioParaGuia[]> {
  const [rows] = await pool.query(
    `SELECT n.id, n.licitacion_codigo, n.licitacion_nombre, e.rut FROM compras_asignacion a
       JOIN negocios n ON n.id = a.negocio_id JOIN empresas e ON e.id = n.empresa_id
      WHERE COALESCE(n.cliente_id, 1) = ? AND COALESCE(n.licitacion_codigo, '') <> '' ORDER BY n.id DESC`, [CLIENTE_CON_OBUMA]) as any;
  return (rows as any[])
    .filter(r => RUTS_CON_GUIAS_OBUMA.includes(String(r.rut || '').replace(/[^0-9kK]/g, '').toUpperCase()))
    .map(r => ({ negocioId: Number(r.id), codigo: String(r.licitacion_codigo), nombre: String(r.licitacion_nombre || '') }));
}

export interface ResultadoBarrido {
  simulado: boolean; negocios: number; negociosConGuias: number; actualizados: { negocioId: number; codigo: string; guias: string[] }[];
  sinLicitacion: GuiaSinLicitacion[]; negociosPendientes: number; errores: number;
}

/** Una pasada completa. Con `simular` solo lee: dice qué guía iría a qué negocio, sin guardar ni pedir PDF. */
export async function cargarGuiasAutomaticamente(simular = false): Promise<ResultadoBarrido> {
  olvidarCacheGuias();
  // Si Obuma no entrega alguna de estas listas se corta aquí: con listas a medias el reconocimiento saldría mal.
  const [guias, refs, centros] = await Promise.all([guiasRecientesObuma(), referenciasGuiasObuma(), centrosDeCostoCompleto(), proyectosParaCruce()]);
  const negocios = await negociosQueRecibenGuias();

  let errores = 0;
  const porNegocio = new Map<number, Awaited<ReturnType<typeof guiasPropiasDelNegocio>>>();
  const duenos = new Map<string, NegocioParaGuia[]>();
  for (const n of negocios) {
    try {
      const propias = await guiasPropiasDelNegocio(n.negocioId);
      if (!propias.length) continue;
      porNegocio.set(n.negocioId, propias);
      for (const g of propias) duenos.set(g.folio, [...(duenos.get(g.folio) ?? []), n]);
    } catch (e) { errores++; console.warn(`[guias-auto] negocio ${n.negocioId}:`, String(e).slice(0, 200)); }
  }
  const repetida = (folio: string) => (duenos.get(folio)?.length ?? 0) > 1;

  const ajustes = await leerAjustesGuias();
  const resueltas = new Set(ajustes.filter(a => a.tipo === 'ASIGNADA' || a.negocioId === 0).map(a => a.folio));
  const desde = new Date(Date.now() - DIAS_BANDEJA * 86_400_000).toISOString().slice(0, 10);
  const sinLicitacion: GuiaSinLicitacion[] = guias
    // Solo ventas vigentes: los traslados en $0 no pertenecen a una licitación.
    .filter(g => !g.anulada && g.neto > 0 && ['', '0', '1'].includes(g.tipoTraslado) && g.fecha >= desde)
    .filter(g => !resueltas.has(g.folio) && (!duenos.has(g.folio) || repetida(g.folio)))
    .map(g => {
      const marca = g.centroCosto.trim();
      const c = marca && marca !== '0' ? centros.find(x => [x.id, x.codigo, x.nombre].includes(marca)) : undefined;
      return {
        folio: g.folio, fecha: g.fecha, neto: g.neto, centroNombre: c?.nombre || (marca && marca !== '0' ? marca : null), observacion: g.observacion,
        referencias: refs.filter(r => r.folioGuia === g.folio && r.folioRef).map(r => [r.tipo === '801' ? 'OC' : r.tipo === '802' ? 'Nota de venta' : `Ref. ${r.tipo}`, r.folioRef, r.razon].filter(Boolean).join(' ')),
        candidatos: (duenos.get(g.folio) ?? []).map(n => ({ negocioId: n.negocioId, codigo: n.codigo })),
      };
    });

  const actualizados: ResultadoBarrido['actualizados'] = [];
  const cupo = { quedan: CUPO_POR_PASADA };
  let negociosPendientes = 0;
  for (const n of negocios) {
    const propias = porNegocio.get(n.negocioId)?.filter(g => !repetida(g.folio));
    if (!propias?.length) continue;
    if (simular) { actualizados.push({ negocioId: n.negocioId, codigo: n.codigo, guias: propias.map(g => g.folio) }); continue; }
    try {
      const r = await sumarGuiasAlNegocio(n.negocioId, propias, cupo);
      if (r.pendiente) negociosPendientes++;
      else if (r.nuevas.length) actualizados.push({ negocioId: n.negocioId, codigo: n.codigo, guias: r.nuevas });
    } catch (e) { errores++; console.warn(`[guias-auto] no se pudo guardar el negocio ${n.negocioId}:`, String(e).slice(0, 200)); }
  }

  if (!simular) {
    await asegurarTablaBandeja();
    await pool.query('REPLACE INTO compras_guia_obuma_bandeja (cliente_id, datos_json, revisado_at) VALUES (?,?,?)', [CLIENTE_CON_OBUMA, JSON.stringify(sinLicitacion), ahoraChileSQL()]);
  }
  return { simulado: simular, negocios: negocios.length, negociosConGuias: porNegocio.size, actualizados, sinLicitacion, negociosPendientes, errores };
}

async function asegurarTablaBandeja() {
  await pool.query(`CREATE TABLE IF NOT EXISTS compras_guia_obuma_bandeja (
    cliente_id INT NOT NULL PRIMARY KEY, datos_json LONGTEXT NOT NULL, revisado_at DATETIME NOT NULL) DEFAULT CHARSET=utf8mb4`);
}

/** Lo que dejó la última revisión, sin lo que ya se resolvió a mano. No consulta Obuma. `revisadoAt` null = todavía no corre. */
export async function bandejaDeGuias(): Promise<{ guias: GuiaSinLicitacion[]; revisadoAt: string | null }> {
  // Mirar no crea nada: sin la tabla (aún no corre la primera revisión) la bandeja está vacía.
  const [rows] = await pool.query(
    `SELECT datos_json, DATE_FORMAT(revisado_at, '%Y-%m-%d %H:%i') AS revisado FROM compras_guia_obuma_bandeja WHERE cliente_id = ?`, [CLIENTE_CON_OBUMA])
    .catch((e: any) => { if (e?.code === 'ER_NO_SUCH_TABLE') return [[]]; throw e; }) as any;
  const r = (rows as any[])[0];
  if (!r) return { guias: [], revisadoAt: null };
  const resueltas = new Set((await leerAjustesGuias()).filter(a => a.tipo === 'ASIGNADA' || a.negocioId === 0).map(a => a.folio));
  return { guias: (JSON.parse(r.datos_json) as GuiaSinLicitacion[]).filter(g => !resueltas.has(g.folio)), revisadoAt: r.revisado };
}
