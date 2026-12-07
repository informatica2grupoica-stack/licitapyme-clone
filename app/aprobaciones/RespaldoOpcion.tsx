'use client';

// Respaldo desplegado de una opción en aprobación: lo que se revisa antes de aprobar, sin salir de la bandeja.
import { useState } from 'react';
import { pideRevision, type RespaldoOpcionEM, type RequisitoRespaldoEM } from '@/app/lib/auditor-bandeja-em-core';

const clp = (n: number | null) => n == null ? '—' : `$${Math.round(n).toLocaleString('es-CL')}`;
const dia = (iso: string | null) => {
  const d = iso ? new Date(iso.replace(' ', 'T')) : null;
  return d && !Number.isNaN(d.getTime()) ? d.toLocaleDateString('es-CL') : '';
};
const IVA: Record<string, string> = { incluido: 'con IVA', neto: 'neto' };
const enlace = 'text-teal-700 hover:underline dark:text-teal-400';

function Fila({ q }: { q: RequisitoRespaldoEM }) {
  const color = !q.cumple ? 'bg-red-600' : q.confirmadoPor ? 'bg-amber-500' : 'bg-emerald-600';
  return (
    <li className="grid gap-x-4 gap-y-1 border-t border-linea py-2 @xl:grid-cols-[1.2fr_1fr_1fr] dark:border-slate-800">
      <p className="text-tinta dark:text-slate-100">{q.requisito}{q.puedeDejarnosFuera && <span className="text-xs text-red-600"> · puede dejarnos fuera</span>}</p>
      <p className="text-slate-700 dark:text-slate-300">{q.ofrecemos || '—'}</p>
      <div className="text-slate-600 dark:text-slate-400">
        <p><span aria-hidden className={`mr-1.5 inline-block h-1.5 w-1.5 rounded-full ${color}`} />{q.cumple ? q.origen : 'No acreditado'}{q.confirmadoPor ? ` · ${q.confirmadoPor}` : ''}</p>
        {q.motivo && <p className="text-xs italic">«{q.motivo}»</p>}
        {!q.confirmadoPor && q.cita && <p className="text-xs italic">«{q.cita}»</p>}
        {q.complementos.map(c => (
          <p key={c.url} className="text-xs">
            {c.url.startsWith('nota:') ? `Nota de ${c.por}` : <a href={c.url} target="_blank" rel="noopener noreferrer" className={enlace}>{c.nombre}</a>}
            {c.nota ? `: «${c.nota}»` : ''}
          </p>
        ))}
      </div>
    </li>
  );
}

export function RespaldoOpcion({ negocioId, r }: { negocioId: number; r: RespaldoOpcionEM }) {
  const [todos, setTodos] = useState(false);
  const revisar = r.requisitos.filter(pideRevision), resto = r.requisitos.filter(q => !pideRevision(q));
  const titulo = 'mb-1 text-[13px] font-medium text-tinta dark:text-slate-100';
  return (
    <div className="@container mt-3 space-y-3 border-t border-linea pt-3 text-[13px] dark:border-slate-800">
      {r.alertas.length > 0 && (
        <div className="rounded-lg bg-amber-50 px-3 py-2 text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
          <p className="font-medium">Revisa antes de aprobar</p>
          <ul>{r.alertas.map((a, i) => <li key={i}>{a}</li>)}</ul>
        </div>
      )}

      <div className="grid gap-3 @xl:grid-cols-2">
        <div>
          <p className={titulo}>Precio</p>
          {r.precio ? (
            <>
              <p className="text-slate-700 dark:text-slate-300">{r.precio.nombre} · <span className="tabular-nums">{clp(r.precio.monto)}</span> {IVA[r.precio.iva] ?? ''}{r.precio.fecha ? ` · ${dia(r.precio.fecha)}` : ''}</p>
              <p className="flex gap-3">
                {r.precio.capturaId != null && <a href={`/api/negocios/${negocioId}/auditor/captura/${r.precio.capturaId}`} target="_blank" rel="noopener noreferrer" className={enlace}>Ver captura</a>}
                {r.precio.url && <a href={r.precio.url} target="_blank" rel="noopener noreferrer" className={enlace}>{r.precio.tipo === 'link' ? 'Abrir página' : 'Ver cotización'}</a>}
              </p>
              {r.sumados.map((s, i) => <p key={i} className="text-slate-600 dark:text-slate-400">Incluye {s.nombre}: {clp(s.monto)} por unidad</p>)}
            </>
          ) : <p className="text-red-600">Sin respaldo de precio.</p>}
        </div>
        <div>
          <p className={titulo}>Ficha técnica</p>
          {r.fichas.length
            ? r.fichas.map(f => <p key={f.url}><a href={f.url} target="_blank" rel="noopener noreferrer" className={enlace}>{f.nombre}</a></p>)
            : <p className="text-slate-500">Sin ficha adjunta.</p>}
        </div>
      </div>

      <div>
        <p className={titulo}>Requisitos de las bases</p>
        {r.requisitos.length === 0 && <p className="text-slate-500">Esta opción no tiene requisitos comparados.</p>}
        <ul>{[...revisar, ...(todos ? resto : [])].map(q => <Fila key={q.n} q={q} />)}</ul>
        {resto.length > 0 && (
          <button onClick={() => setTodos(v => !v)} className={`font-medium ${enlace}`}>
            {todos ? 'Ocultar los que cumplen con documento' : `Ver ${resto.length} que ${resto.length === 1 ? 'cumple' : 'cumplen'} con documento`}
          </button>
        )}
      </div>
    </div>
  );
}
