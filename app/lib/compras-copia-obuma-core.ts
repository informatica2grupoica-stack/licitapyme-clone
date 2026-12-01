// app/lib/compras-copia-obuma-core.ts
// PROTECCIÓN DE LA COPIA DE PROYECTOS DE OBUMA: una lectura fallida nunca reemplaza una copia buena. El 1-dic-2026 falló
// «facturas/compras», se guardó igual y todos los proyectos quedaron con $0 (el comparativo del 210 acusaba 16 facturas y decía «Cuadra»).
// Sin imports: lo usan el servidor, la pantalla Proyectos y las pruebas.

/** Sin cualquiera de estas las cifras salen mal. «proveedores»: un documento sin nombre se toma como gasto propio. */
export const FUENTES_NECESARIAS = ['centros de costo', 'órdenes de compra', 'facturas/compras', 'proyectos (ext-proyectos)', 'proveedores', 'negocios (BD)'];

export interface MetaLectura {
  completo: boolean;
  fuentesConError: string[];
  generadoAt?: string;
  leidoDeObuma?: { oc: number; documentos: number; proyectos: number };
  /** El último intento de leer Obuma falló (no se guarda en la BD). */
  fallaUltimaLectura?: { fuentes: string[]; at: string };
  /** No hay una copia anterior completa: lo que se entrega está incompleto y no sirve para sacar conclusiones. */
  incompleta?: boolean;
}

export function fuentesFallidas(meta: MetaLectura): string[] {
  const f = new Set(meta.fuentesConError.filter(x => FUENTES_NECESARIAS.includes(x)));
  const leido = meta.leidoDeObuma;
  if (leido) {
    if (!leido.oc) f.add('órdenes de compra');
    if (!leido.documentos) f.add('facturas/compras');
    if (!leido.proyectos) f.add('proyectos (ext-proyectos)');
  }
  return [...f];
}

const hora = (iso: string) => new Date(iso).toLocaleString('es-CL', { timeZone: 'America/Santiago', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false });

/** Lo que se le dice al usuario cuando la última lectura falló; null si no hay nada que avisar. */
export function textoAvisoLectura(meta: MetaLectura): string | null {
  const falla = meta.fallaUltimaLectura;
  if (!falla) return null;
  const que = `No se pudo leer ${falla.fuentes.join(', ')} de Obuma (${hora(falla.at)}).`;
  return meta.incompleta
    ? `${que} No hay una copia anterior completa: las cifras de Obuma están incompletas.`
    : `${que} Se muestran los datos anteriores${meta.generadoAt ? `, de ${hora(meta.generadoAt)}` : ''}.`;
}

/** Tras una falla no se reintenta solo antes de esto: cada lectura completa gasta cupo de Obuma. */
export const PAUSA_TRAS_FALLA_MS = 5 * 60_000;

export interface Lectura<P, M extends MetaLectura> { proyectos: P[]; meta: M }

export function lectorConCopia<P, M extends MetaLectura>(d: {
  calcular(forzar: boolean): Promise<Lectura<P, M>>;
  /** La copia guardada, o null si no hay o es de otro formato. */
  leer(): Promise<(Lectura<P, M> & { generadoAt: Date }) | null>;
  guardar(r: Lectura<P, M>, generadoAt: Date): Promise<void>;
  /** Edad desde la cual la copia se renueva en segundo plano. */
  viejaMs: number;
  ahora?: () => number;
}) {
  const ahora = d.ahora ?? Date.now;
  let falla: { fuentes: string[]; at: number } | null = null;
  let incompleta: Lectura<P, M> | null = null;
  let refrescando: Promise<unknown> | null = null;
  const enPausa = () => !!falla && ahora() - falla.at < PAUSA_TRAS_FALLA_MS;

  /** Una copia guardada con fallas (como la del 1-dic) no cuenta como buena. */
  async function copiaBuena() {
    const c = await d.leer();
    return c && c.proyectos.length && !fuentesFallidas(c.meta).length ? c : null;
  }
  function conAviso(c: Lectura<P, M> & { generadoAt: Date }): Lectura<P, M> {
    // Si la copia es posterior a la falla, alguien ya leyó bien: no se avisa.
    const aviso = falla && c.generadoAt.getTime() < falla.at ? { fuentes: falla.fuentes, at: new Date(falla.at).toISOString() } : undefined;
    return { proyectos: c.proyectos, meta: aviso ? { ...c.meta, fallaUltimaLectura: aviso } : c.meta };
  }

  async function recalcularYGuardar(forzar: boolean): Promise<Lectura<P, M>> {
    const r = await d.calcular(forzar);
    const fuentes = fuentesFallidas(r.meta);
    if (!r.proyectos.length && !fuentes.length) fuentes.push('proyectos (ext-proyectos)');
    if (!fuentes.length) {
      falla = null; incompleta = null;
      const at = new Date(ahora());
      r.meta.generadoAt = at.toISOString();
      await d.guardar(r, at);
      return r;
    }
    falla = { fuentes, at: ahora() };
    const buena = await copiaBuena();
    if (buena) { incompleta = null; return conAviso(buena); }
    incompleta = { proyectos: r.proyectos, meta: { ...r.meta, completo: false, incompleta: true, fallaUltimaLectura: { fuentes, at: new Date(falla.at).toISOString() } } };
    return incompleta;
  }

  return async function listar(forzar = false): Promise<Lectura<P, M>> {
    if (forzar) return recalcularYGuardar(true);
    const buena = await copiaBuena();
    if (buena) {
      if (ahora() - buena.generadoAt.getTime() > d.viejaMs && !refrescando && !enPausa()) {
        refrescando = recalcularYGuardar(true)
          .catch(e => console.warn('[copia-obuma] refresco en segundo plano falló:', String(e).slice(0, 150)))
          .finally(() => { refrescando = null; });
      }
      return conAviso(buena);
    }
    if (incompleta && enPausa()) return incompleta;
    return recalcularYGuardar(false);
  };
}
