'use client';

// VISTA v4.0 + NIVEL DE ATRACTIVO v4.1 (02-oct-2026) — informes con `_schema: 'v4'`.
//
// Encabezado: NIVEL (MUY ALTO…EXCLUIDO), la ACCIÓN del asistente (Sigue / Consulta a CA / Suelta /
// Revisa la salida / Confirma el dato) y una línea con el porqué en lenguaje comercial. Sin
// número 0-100 ni GANABLE/NO VAMOS: el nivel lo calcula el código (score-viabilidad.ts). Si un dato
// clave quedó dudoso, el asistente lo confirma acá y el nivel se recalcula (sin IA).
//
// Pestañas (especificación 1, §6.4): Cómo ganar · Admisibilidad (antes "Riesgos": solo lo que deja
// fuera, contador del código, firma en 4 estados, causales sin analizar en ámbar) · Plazos y multa
// (hitos en su unidad original + total, inicio del plazo de entrega, multa en $/día) · Productos
// (lista única, "N de N", selector de líneas con su presupuesto y nivel) · Preparación (3 grupos).
// Cada dato con su cita: el ojo abre la página que calculó el código y resalta la FRASE exacta; si
// la frase no se encontró en las bases, la cita se ve en ámbar "no verificada".

import { useEffect, useMemo, useRef, useState } from 'react';
import { IconEye as Eye, IconLoader2 as Loader2, IconCheck as Check } from '@tabler/icons-react';
import { useSession } from '@/app/lib/session-context';
import { motion } from 'framer-motion';
import { PanelValidador, HintOjo } from './viabilidad-ui-comun';
import { AdmisibilidadV4, CriteriosEvaluacionV4, GanarV4, PlazosV4, PreparacionV4, ProductosV4 } from './viabilidad-v4-bloques';
import { AvisosNivel, HeroPro, PresupuestoLineas } from './VistaViabilidadPro';
import { TabsV2, useUxV2 } from '@/app/negocios/[id]/uxV2';

// ─── Confirmación de datos dudosos (recalcula el nivel en el servidor, sin IA) ───────────────
function DatosDudosos({ codigo, score, adjudicacion, onCambio }: { codigo: string; score: any; adjudicacion: any; onCambio: (score: any, adj: any) => void }) {
  const [enviando, setEnviando] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const dudosos: any[] = Array.isArray(score?.datos_dudosos) ? score.datos_dudosos : [];
  if (!dudosos.length) return null;
  const confirmar = async (clave: string, valor?: string) => {
    setEnviando(clave + (valor || '')); setError(null);
    try {
      const r = await fetch(`/api/licitacion-viabilidad-ia/${encodeURIComponent(codigo)}/nivel`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accion: 'confirmar', clave, valor }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { setError(j.error || 'No se pudo confirmar.'); return; }
      onCambio(j.score, j.adjudicacion);
    } catch (e: any) { setError(String(e?.message || e)); }
    finally { setEnviando(null); }
  };
  return (
    <div className="rounded-2xl border border-slate-200/75 bg-white shadow-xs dark:border-slate-800 dark:bg-slate-900 p-5 space-y-2.5">
      <p className="text-[12.5px] font-semibold text-tinta dark:text-slate-100 flex items-center gap-1.5"><Eye size={14} /> Antes de decidir, confirma en el visor:</p>
      {dudosos.map((d: any) => (
        <div key={d.clave} className="border-t border-slate-100 pt-3 dark:border-slate-800">
          <p className="text-[12.5px] text-slate-700"><strong>{String(d.dato || '').charAt(0).toUpperCase() + String(d.dato || '').slice(1)}</strong> — {d.razon}.</p>
          {d.clave === 'adjudicacion' && adjudicacion?.pregunta_foro && (
            <p className="text-[11.5px] text-slate-500 mt-0.5">Si las bases no lo aclaran, pregunta en el foro: <em>“{adjudicacion.pregunta_foro}”</em></p>
          )}
          <div className="flex flex-wrap gap-1.5 mt-1.5">
            {d.clave === 'adjudicacion' ? (<>
              <button disabled={!!enviando} onClick={() => confirmar('adjudicacion', 'GLOBAL')} className="h-8 inline-flex items-center gap-1.5 text-[13px] font-medium px-3 rounded-lg border border-linea bg-white shadow-tarjeta hover:bg-slate-50 hover:border-slate-300 disabled:opacity-50 dark:bg-slate-900 dark:border-slate-700">
                {enviando === 'adjudicacionGLOBAL' ? <Loader2 size={12} className="inline animate-spin" /> : null} Es global (todo a un proveedor)
              </button>
              <button disabled={!!enviando} onClick={() => confirmar('adjudicacion', 'POR_LINEAS')} className="h-8 inline-flex items-center gap-1.5 text-[13px] font-medium px-3 rounded-lg border border-linea bg-white shadow-tarjeta hover:bg-slate-50 hover:border-slate-300 disabled:opacity-50 dark:bg-slate-900 dark:border-slate-700">
                {enviando === 'adjudicacionPOR_LINEAS' ? <Loader2 size={12} className="inline animate-spin" /> : null} Es por línea (se puede repartir)
              </button>
            </>) : (
              <button disabled={!!enviando} onClick={() => confirmar(d.clave)} className="h-8 inline-flex items-center gap-1.5 text-[13px] font-medium px-3 rounded-lg border border-linea bg-white shadow-tarjeta hover:bg-slate-50 hover:border-slate-300 disabled:opacity-50 dark:bg-slate-900 dark:border-slate-700">
                {enviando === d.clave ? <Loader2 size={12} className="inline animate-spin" /> : <Check size={12} className="inline" />} Lo revisé en las bases: está bien
              </button>
            )}
          </div>
        </div>
      ))}
      <p className="text-[11px] text-tinta-2">Si no logras confirmarlo, consulta al jefe de ventas.</p>
      {error && <p className="text-[11.5px] text-red-600">{error}</p>}
    </div>
  );
}

// ─── Vista principal ───────────────────────────────────────────────────────────────────────
export function VistaV4({ informe, codigo, feedbackPanel, onInformeCambio }: { informe: any; codigo: string; feedbackPanel?: React.ReactNode; onInformeCambio?: (inf: any) => void }) {
  const { usuario } = useSession();
  const [tab, setTab] = useState<'resumen' | 'admisibilidad' | 'ganar' | 'productos' | 'plazos' | 'preparacion'>('resumen');

  const s = informe.score || {};
  const adj = informe.adjudicacion || {};
  const adm = informe.requisitos_admisibilidad || {};
  const prod = informe.productos || {};
  const items: any[] = useMemo(() => (Array.isArray(prod.items) ? prod.items : []), [prod.items]);
  const requisitos: any[] = Array.isArray(adm.requisitos) ? adm.requisitos : [];
  const causalesSin: any[] = Array.isArray(adm.posibles_causales_sin_analizar) ? adm.posibles_causales_sin_analizar : [];
  const esCA = usuario?.rol === 'admin';
  const nAdm = Number(adm.conteo ?? requisitos.length) || 0;

  // Recorrido en el orden en que se decide: conviene → se puede → cómo se gana → qué se cotiza → riesgos → preparar.
  const pasos = [
    { id: 'resumen', label: '¿Conviene?', titulo: '¿Nos conviene?', guia: 'El veredicto, dónde se decide y lo que falta confirmar.' },
    { id: 'admisibilidad', label: 'Requisitos', titulo: '¿Podemos participar?', guia: 'Marca cada requisito. Si uno no se cumple, la oferta queda fuera.' },
    { id: 'ganar', label: 'Cómo ganar', titulo: '¿Cómo ganamos?', guia: 'En qué se reparte el puntaje y qué conviene ofertar.' },
    { id: 'productos', label: 'Qué cotizar', titulo: '¿Qué hay que cotizar?', guia: 'Presupuesto y lista de productos.' },
    { id: 'plazos', label: 'Plazos y multa', titulo: '¿Cuándo entregamos y qué arriesgamos?', guia: 'Hitos, plazo de entrega y multas.' },
    { id: 'preparacion', label: 'Preparar', titulo: 'Preparar la oferta', guia: 'Lo que hay que juntar antes de postular.' },
  ] as const;
  const v2 = useUxV2();   // variante ?ux=v2: los pasos se ven como pestañas con borde (las mismas del resto de la pantalla)
  const actual = pasos.findIndex(p => p.id === tab);
  const paso = pasos[actual];
  const barra = useRef<HTMLDivElement>(null);
  const ir = (id: typeof tab) => { setTab(id); barra.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }); };

  const cambioNivel = (score: any, adjudicacion: any) => {
    onInformeCambio?.({ ...informe, score, ...(adjudicacion ? { adjudicacion } : {}) });
  };

  // La tarjeta guía del negocio confirma datos dudosos: el informe en pantalla se pone al día.
  useEffect(() => {
    const alDia = (e: Event) => { const { score, adjudicacion } = (e as CustomEvent).detail || {}; if (score) cambioNivel(score, adjudicacion); };
    window.addEventListener('lk:viabilidad', alDia);
    return () => window.removeEventListener('lk:viabilidad', alDia);
  });

  return (
    <div className="@container space-y-3">
      {/* Los pasos salen de la cabecera, justo bajo los 4 datos. */}
      {/* Con un dato por confirmar, la tarjeta guía ya dice qué hacer: aquí no se repite. */}
      <HeroPro informe={informe} onVer={ir} sinAccion={v2 && (s.datos_dudosos?.length ?? 0) > 0} pestanas={(
        v2 ? (
          <div ref={barra} className="border-t border-slate-200/75 px-4 pt-3 dark:border-slate-800">
            <TabsV2 aria="Pasos de la viabilidad" valor={tab as string} onCambio={k => ir(k as typeof tab)} items={pasos.map((p, k) => ({
              key: p.id as string, label: p.label,
              count: p.id === 'admisibilidad' ? (nAdm || null) : p.id === 'productos' ? (items.length || null) : null,
            }))} />
          </div>
        ) : <div ref={barra} role="tablist" className="flex overflow-x-auto border-t border-slate-200/75 px-3 dark:border-slate-800">
          {pasos.map((p, k) => {
            const on = tab === p.id;
            return (
              <button key={p.id} role="tab" aria-selected={on} onClick={() => ir(p.id)}
                className={`relative flex flex-1 shrink-0 items-center justify-center gap-2 px-3 py-3.5 text-sm whitespace-nowrap ${on ? 'font-semibold text-tinta dark:text-slate-50' : 'font-medium text-tinta-2 hover:text-tinta dark:text-slate-400'}`}>
                <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold tabular-nums ${on ? 'bg-marca text-white' : 'bg-slate-100 text-slate-500 dark:bg-slate-800'}`}>{k + 1}</span>
                {p.label}
                {p.id === 'admisibilidad' && nAdm > 0 && <span className="text-xs font-semibold tabular-nums text-urgente">{nAdm}{causalesSin.length ? ` +${causalesSin.length}` : ''}</span>}
                {p.id === 'productos' && items.length > 0 && <span className="text-xs font-semibold tabular-nums text-tinta-3">{items.length}</span>}
                {on && <motion.span layoutId="vista-v4-tab-top" className="absolute inset-x-1 bottom-0 h-0.5 rounded-full bg-marca" transition={{ duration: 0.25, ease: [0.22, 1, 0.36, 1] }} />}
              </button>
            );
          })}
        </div>
      )} />

      {/* Arriba y en cualquier pestaña: al final de «¿Conviene?» no se veía (solo admin). */}
      <PanelValidador validador={informe._validador} />

      <div className="px-1 pt-3">
        <h3 className="text-lg font-semibold tracking-tight text-tinta dark:text-slate-50">{paso.titulo}</h3>
        <p className="text-sm text-tinta-2 dark:text-slate-400">{paso.guia}</p>
      </div>

      {tab === 'resumen' && (<>
        {/* En el negocio, confirmar un dato lo pide la tarjeta guía; aquí queda lo que ella no resuelve (global o por línea). */}
        {(!v2 || (s.datos_dudosos || []).some((d: any) => d.clave === 'adjudicacion')) && (
          <DatosDudosos codigo={codigo} score={s} adjudicacion={adj} onCambio={cambioNivel} />
        )}
        <GanarV4 informe={informe} parte="conviene" />
        <AvisosNivel informe={informe} esCA={esCA} />
      </>)}

      {/* Se oculta en vez de desmontarse para no perder las marcas al cambiar de paso. */}
      <div className={tab === 'admisibilidad' ? 'space-y-3' : 'hidden'}>
        <AdmisibilidadV4 key={codigo} informe={informe} />
      </div>

      {tab === 'ganar' && (<>
        <HintOjo />
        <CriteriosEvaluacionV4 criterios={informe.criterios_evaluacion?.criterios || []} crit={informe.criterios_evaluacion || {}} />
        <GanarV4 informe={informe} parte="ganar" />
      </>)}
      {tab === 'productos' && (<>
        <PresupuestoLineas informe={informe} />
        <ProductosV4 informe={informe} codigo={codigo} />
      </>)}
      {tab === 'plazos' && <PlazosV4 informe={informe} />}
      {tab === 'preparacion' && (<>
        <PreparacionV4 informe={informe} />
        {feedbackPanel}
      </>)}

      <div className="flex items-center justify-between gap-3 border-t border-slate-200/75 pt-4 dark:border-slate-800">
        {actual > 0
          ? <button type="button" onClick={() => ir(pasos[actual - 1].id)} className="h-9 rounded-lg border border-linea bg-white px-4 text-sm font-medium text-tinta-2 hover:text-tinta dark:border-slate-700 dark:bg-slate-900">← {pasos[actual - 1].label}</button>
          : <span />}
        {actual < pasos.length - 1 && <button type="button" onClick={() => ir(pasos[actual + 1].id)} className="h-9 rounded-lg bg-marca px-4 text-sm font-medium text-white hover:bg-marca-fuerte">Siguiente: {pasos[actual + 1].label} →</button>}
      </div>

      <p className="text-xs text-slate-400 text-center pt-1 tabular-nums">
        {(informe.pendientes_fase3?.length ?? 0) > 0 && <>Pendiente Fase 3: {informe.pendientes_fase3.join(', ')} · </>}
        Leídos {informe.documentos_leidos?.length ?? 0} doc(s){informe._citas ? ` · ${informe._citas.verificadas}/${informe._citas.total} citas verificadas` : ''} · <span className="text-teal-600 font-semibold">v4.0</span>
      </p>
    </div>
  );
}
