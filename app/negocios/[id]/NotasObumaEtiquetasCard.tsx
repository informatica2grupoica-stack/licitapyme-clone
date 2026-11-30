'use client';

// Notas de venta que el equipo ya hizo en Obuma para este negocio (solo lectura) y sus etiquetas de despacho en PDF.
// Solo Inversiones Claro y Comercial MP: si el negocio no es de una empresa con Obuma la tarjeta no se muestra.
import { useCallback, useEffect, useState } from 'react';
import { Boton } from '@/app/components/ui/kit/Boton';
import { Vacio } from '@/app/components/ui/kit/Estructura';
import { MiniaturaDoc } from './MiniaturaDoc';
import { IconTags as Etiquetas, IconRefresh as Refrescar } from '@tabler/icons-react';
import { ArmadoBultosModal } from './ArmadoBultosModal';

interface NotaObuma { id: string; folio: string; fecha: string; estado: string; neto: number; total: number; anulada: boolean }

const clp = (n: number) => '$' + Math.round(n).toLocaleString('es-CL');
const SUAVE = 'text-tinta-2 dark:text-slate-400';
const fecha = (iso: string) => { const [a, m, d] = iso.split('-'); return a && m && d ? `${d}-${m}-${a}` : iso; };
const PUNTO: Record<string, string> = { EMITIDA: 'bg-alerta', FACTURADA: 'bg-exito', ANULADA: 'bg-slate-400' };
const TEXTO: Record<string, string> = { EMITIDA: 'Emitida', FACTURADA: 'Facturada', ANULADA: 'Anulada' };

export function NotasObumaEtiquetasCard({ negocioId, puedeOperar }: { negocioId: number; puedeOperar: boolean }) {
  const [notas, setNotas] = useState<NotaObuma[] | null>(null);
  const [aviso, setAviso] = useState('');
  const [oculta, setOculta] = useState(false);
  const [cargando, setCargando] = useState(false);
  const [nota, setNota] = useState<NotaObuma | null>(null);
  const base = `/api/compras/${negocioId}/nota-venta-obuma`;

  const cargar = useCallback(async (actualizar = false) => {
    setCargando(true);
    try {
      const r = await fetch(`${base}${actualizar ? '?actualizar=1' : ''}`, { cache: 'no-store' });
      if (r.status === 403 || r.status === 404) { setOculta(true); return; }   // negocio sin Obuma o sin acceso: la tarjeta no aplica
      const d: { notas?: NotaObuma[]; aviso?: string; error?: string } = await r.json();
      if (!r.ok) throw new Error(d.error || 'No se pudieron cargar las notas de Obuma.');
      setNotas(d.notas ?? []); setAviso(d.aviso ?? '');
    } catch (e) { setAviso(e instanceof Error ? e.message : 'Error desconocido'); setNotas([]); }
    finally { setCargando(false); }
  }, [base]);
  useEffect(() => { cargar(); }, [cargar]);

  if (oculta) return null;
  return (
    <section className="rounded-xl border border-linea bg-white p-4 space-y-3 shadow-tarjeta dark:bg-slate-900 dark:border-slate-800">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div className="min-w-0">
          <h3 className="flex items-center gap-2 text-[15px] font-semibold text-tinta dark:text-slate-100"><Etiquetas size={18} stroke={1.75} className="text-slate-400" />Notas de venta en Obuma · etiquetas</h3>
          <p className={`mt-1 text-xs ${SUAVE}`}>Son las notas que ya se hicieron en Obuma para esta licitación. Elige una para imprimir sus etiquetas de despacho; si se entregó en partes, verás una nota por cada parte.</p>
        </div>
        <Boton tamano="sm" onClick={() => cargar(true)} disabled={cargando} icono={<Refrescar size={16} stroke={1.75} className={cargando ? 'animate-spin' : ''} />}>Actualizar</Boton>
      </div>

      {aviso && <p className="text-xs text-alerta">{aviso}</p>}
      {!notas && <div className="h-12 rounded-lg bg-slate-100 dark:bg-slate-800" />}
      {notas && notas.length === 0 && !aviso && <Vacio titulo="Esta licitación aún no tiene notas de venta en Obuma" texto="Cuando el equipo la cree en Obuma aparecerá aquí (pulsa «Actualizar»)." />}
      {notas && notas.length > 0 && (
        <ul className="flex flex-wrap gap-4">
          {notas.map(n => {
            const doc = `${base}?notaId=${n.id}&documento=1`;
            return (
              <li key={n.id} className="flex w-[142px] flex-col gap-1">
                <MiniaturaDoc src={doc} ancho={140} titulo={`Nota de venta ${n.folio}`} detalle={fecha(n.fecha)} onAbrir={() => window.open(doc, '_blank', 'noopener')} />
                <span className="text-xs font-semibold tabular-nums text-tinta dark:text-slate-100">{clp(n.total)}</span>
                <span className={`flex items-center gap-1.5 text-xs ${SUAVE}`}><span className={`h-1.5 w-1.5 rounded-full ${PUNTO[n.estado] ?? 'bg-slate-400'}`} />{TEXTO[n.estado] ?? n.estado}</span>
                <Boton tamano="sm" variante="primario" onClick={() => setNota(n)} disabled={n.anulada}>Etiquetas</Boton>
              </li>
            );
          })}
        </ul>
      )}

      {nota && <ArmadoBultosModal key={nota.id} url={base} nota={nota} puedeOperar={puedeOperar} onCerrar={() => setNota(null)} />}
    </section>
  );
}
