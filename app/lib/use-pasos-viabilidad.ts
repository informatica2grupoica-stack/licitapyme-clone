'use client';

// Avance por las pestañas de la Viabilidad en el navegador: la vista marca, la guía del negocio lee. La verdad está en el servidor
// (historial, por persona); los eventos solo evitan esperar otra lectura para llenar la barra.
import { useEffect, useState } from 'react';
import { registrarVerSeccion } from '@/app/lib/actividad-cliente';
import { seccionDePaso, type PasoViabilidad } from '@/app/lib/viabilidad-pasos';

const VISTO = 'lk:viabilidad-visto', ABRIR = 'lk:viabilidad-abrir';
interface Detalle { codigo: string; paso: PasoViabilidad }

export function marcarPasoVisto(codigo: string, paso: PasoViabilidad): void {
  registrarVerSeccion(codigo, seccionDePaso(paso));
  window.dispatchEvent(new CustomEvent<Detalle>(VISTO, { detail: { codigo, paso } }));
}

/** Pasos que esta persona ya vio; null mientras no se sabe. */
export function usePasosVistos(codigo: string | null | undefined, activo: boolean): PasoViabilidad[] | null {
  const [estado, setEstado] = useState<{ codigo: string; vistos: PasoViabilidad[] } | null>(null);
  useEffect(() => {
    if (!codigo || !activo) return;
    let vivo = true;
    const sumar = (nuevos: PasoViabilidad[]) => setEstado(p => ({ codigo, vistos: [...new Set([...(p?.codigo === codigo ? p.vistos : []), ...nuevos])] }));
    const alVer = (e: Event) => { const d = (e as CustomEvent<Detalle>).detail; if (d.codigo === codigo) sumar([d.paso]); };
    window.addEventListener(VISTO, alVer);
    fetch(`/api/licitacion-viabilidad-ia/${encodeURIComponent(codigo)}/pasos`).then(r => (r.ok ? r.json() : null)).catch(() => null)
      .then(d => { if (vivo) sumar(d?.vistos ?? []); });
    return () => { vivo = false; window.removeEventListener(VISTO, alVer); };
  }, [codigo, activo]);
  return estado && estado.codigo === codigo ? estado.vistos : null;
}

// «Seguir: Cómo ganar» desde la guía: si la Viabilidad aún no está en pantalla, el pedido queda guardado hasta que se monte.
let porAbrir: Detalle | null = null;
export function abrirPasoViabilidad(codigo: string, paso: PasoViabilidad): void {
  porAbrir = { codigo, paso };
  window.dispatchEvent(new Event(ABRIR));
}
export const pasoPorAbrir = (codigo: string): PasoViabilidad | null => (porAbrir?.codigo === codigo ? porAbrir.paso : null);
/** Atiende el pedido pendiente al montarse y los que lleguen después. */
export function useAbrirPaso(codigo: string, abrir: (paso: PasoViabilidad) => void): void {
  useEffect(() => {
    const atender = () => { const p = pasoPorAbrir(codigo); if (p) { porAbrir = null; abrir(p); } };
    atender();
    window.addEventListener(ABRIR, atender);
    return () => window.removeEventListener(ABRIR, atender);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [codigo]);
}
