'use client';

// POSTULACIÓN › Paquete para Mercado Público: lo que la extensión de Chrome de LICITANK escribe en el formulario «Realizar Oferta»
// (nombre, precio neto por línea, archivos por caja) y lo que todavía falta. SOLO LECTURA: no postula, no firma ni envía nada.
import { useState } from 'react';
import { IconLoader2 as Loader2, IconPackageExport as Paquete, IconExternalLink } from '@tabler/icons-react';

interface PaqueteDTO {
  codigo: string; empresa_que_postula: string | null; listo_para_llenar: boolean; falta: string[]; avisos: string[];
  paso_1_nombre_de_la_oferta: { nombre: string };
  paso_2_oferta_economica: {
    lineas: Array<{ linea_mercado_publico: number | null; hoja: string; precio_total_neto: number | null }>;
    lineas_que_se_marcan_no_oferto: Array<{ linea_mercado_publico: number | null; hoja: string }>;
  };
  paso_3_documentacion_anexa: { archivos: Array<{ nombre_para_mercado_publico: string; categoria_sugerida: string | null; problemas: string[] }> };
}

const CAJA: Record<string, string> = { administrativo: 'Administrativos', tecnico: 'Técnicos', economico: 'Económicos' };
const pesos = (n: number) => '$' + Math.round(n).toLocaleString('es-CL');

export function PaqueteMercadoPublicoCard({ codigo }: { codigo: string }) {
  const [paquete, setPaquete] = useState<PaqueteDTO | null>(null);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function revisar() {
    setCargando(true); setError(null);
    try {
      const r = await fetch(`/api/postulacion/${encodeURIComponent(codigo)}/paquete`, { cache: 'no-store' });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.paquete) throw new Error(j.error || 'No se pudo armar el paquete.');
      setPaquete(j.paquete);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setCargando(false); }
  }

  const bloque = 'bg-white dark:bg-slate-900 rounded-2xl border border-linea shadow-tarjeta overflow-hidden';
  return (
    <div className={bloque}>
      <div className="px-5 py-3 border-b border-zinc-100 flex items-center gap-2 flex-wrap">
        <span className="w-7 h-7 rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-500"><Paquete size={15} /></span>
        <h3 className="text-[13.5px] font-semibold text-zinc-900">Paquete para Mercado Público</h3>
        <div className="ml-auto flex items-center gap-2">
          <button onClick={revisar} disabled={cargando} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-zinc-200 text-[12px] font-semibold text-zinc-700 hover:bg-zinc-50 disabled:opacity-60">
            {cargando && <Loader2 size={13} className="animate-spin" />}{paquete ? 'Actualizar' : 'Revisar paquete'}
          </button>
          <a href={`https://www.mercadopublico.cl/Procurement/Modules/RFB/DetailsAcquisition.aspx?idlicitacion=${encodeURIComponent(codigo)}`} target="_blank" rel="noreferrer"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-marca hover:bg-marca-fuerte text-[12px] font-semibold text-white">
            Abrir en Mercado Público <IconExternalLink size={13} stroke={1.75} />
          </a>
        </div>
      </div>
      <div className="px-5 py-3 text-[12.5px] text-zinc-600 space-y-3">
        {!paquete && !error && <p>Muestra lo que la extensión de LICITANK escribirá en el formulario de Mercado Público y qué falta. No postula ni envía nada. Para postular: «Abrir en Mercado Público» → <b className="text-zinc-800">Ofertar</b> → Ingresar nueva oferta, y usa el panel de LICITANK de la extensión.</p>}
        {error && <p className="text-rose-600">{error}</p>}
        {paquete && (
          <>
            <p className={paquete.listo_para_llenar ? 'text-emerald-700 font-semibold' : 'text-amber-700 font-semibold'}>
              {paquete.listo_para_llenar ? 'Listo para llenar' : 'Todavía no está listo'} · postula {paquete.empresa_que_postula ?? 'sin empresa elegida'}
            </p>
            <p><b className="text-zinc-800">Paso 1 · Nombre:</b> {paquete.paso_1_nombre_de_la_oferta.nombre}</p>
            <div>
              <p className="font-semibold text-zinc-800">Paso 2 · Precios netos por línea</p>
              <ul className="mt-1 space-y-0.5">
                {paquete.paso_2_oferta_economica.lineas.map(l => (
                  <li key={l.hoja} className="tabular-nums">Línea {l.linea_mercado_publico ?? l.hoja}: {l.precio_total_neto != null ? `${pesos(l.precio_total_neto)} (total de la línea)` : <span className="text-amber-700">sin precio</span>}</li>
                ))}
                {paquete.paso_2_oferta_economica.lineas_que_se_marcan_no_oferto.map(l => (
                  <li key={l.hoja} className="text-zinc-500">Línea {l.linea_mercado_publico ?? l.hoja}: No oferto</li>
                ))}
              </ul>
            </div>
            <div>
              <p className="font-semibold text-zinc-800">Paso 3 · Anexos por caja</p>
              {paquete.paso_3_documentacion_anexa.archivos.length === 0 ? <p className="text-amber-700">No hay archivos listos.</p> : (
                <ul className="mt-1 space-y-0.5">
                  {paquete.paso_3_documentacion_anexa.archivos.map(a => (
                    <li key={a.nombre_para_mercado_publico} className="truncate" title={a.nombre_para_mercado_publico}>
                      <span className="text-zinc-400">{a.categoria_sugerida ? CAJA[a.categoria_sugerida] : 'Sin caja'} ·</span> {a.nombre_para_mercado_publico}
                      {a.problemas.length > 0 && <span className="text-amber-700"> — {a.problemas[0]}</span>}
                    </li>
                  ))}
                </ul>
              )}
            </div>
            {paquete.falta.length > 0 && (
              <div className="rounded-lg bg-amber-50 border border-amber-100 px-3 py-2 text-amber-900">
                <p className="font-semibold">Falta</p>
                <ul className="list-disc pl-4 space-y-0.5">{paquete.falta.map(f => <li key={f}>{f}</li>)}</ul>
              </div>
            )}
            <p className="text-[11.5px] text-zinc-400">La declaración jurada y «Confirmar e ingresar» los hace el representante legal en Mercado Público. LICITANK no los firma ni los envía.</p>
          </>
        )}
      </div>
    </div>
  );
}
