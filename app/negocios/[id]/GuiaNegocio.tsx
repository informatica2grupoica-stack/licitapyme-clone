'use client';

// Franja «Siguiente paso» del negocio (antes de postular): en qué paso va, cuánto lleva (barra), qué falta y UN botón que lleva a hacerlo.
// La decisión vive en app/lib/negocio-siguiente-paso.ts.
import { useEffect, useState } from 'react';
import { IconArrowRight, IconCheck, IconCircle, IconLoader2, IconMinus } from '@tabler/icons-react';
import { Boton } from '@/app/components/ui/kit/Boton';
import { diasCalendarioChile } from '@/app/lib/tz';
import { DATOS_NUEVOS } from '@/app/lib/pedir-json';
import { useSession } from '@/app/lib/session-context';
import { PREGUNTAR_AL_ASISTENTE } from '@/app/components/ChatFlotante';
import { PASOS_NEGOCIO, barrasNegocio, cierreEnDias, tonoBarra, type BarraPaso, siguientePasoNegocio, revisionesPendientes, type AvanceNegocio, type DatoDudoso, type DestinoPaso } from '@/app/lib/negocio-siguiente-paso';

export function GuiaNegocio({ negocioId, etapa, viabilidadVista, refresco, puedeIr, onIr, codigo, dudosos, puedeElegirLineas, lineasVersion, onElegirLineas, onVerBases, onRevisarAnalisis, onConfirmado, porVer, onSeguirViabilidad, onDecidir, cierre }: {
  /** Cierre de la licitación en Mercado Público. */
  cierre: string | null;
  /** Pestañas de la viabilidad que faltan por ver; sin definir = no hay pestañas que contar. */
  porVer?: string[];
  onSeguirViabilidad: () => void;
  onDecidir: (estado: 'EN_PROCESO' | 'DESCARTADA' | 'POSTULADA') => void;
  codigo: string;
  dudosos: DatoDudoso[];
  puedeElegirLineas: boolean;
  /** Cambia cuando se guardan las líneas. */
  lineasVersion: number;
  onElegirLineas: () => void; onVerBases: () => void; onRevisarAnalisis: () => void;
  onConfirmado: (score: any, adjudicacion: any) => void;
  negocioId: number; etapa: string; viabilidadVista: boolean;
  /** Cambia cuando hay que volver a contar (p. ej. al cambiar de sección). */
  refresco: string;
  puedeIr: (d: DestinoPaso) => boolean; onIr: (d: DestinoPaso) => void;
}) {
  const [avance, setAvance] = useState<AvanceNegocio | null>(null);
  useEffect(() => {
    if (etapa === 'ASIGNADO') return;
    let vivo = true;
    const contar = () => fetch(`/api/negocios/${negocioId}/avance`).then(r => (r.ok ? r.json() : null)).then(d => { if (vivo && d?.avance) setAvance(d.avance); }).catch(() => { /* sin conteo, la franja no se muestra */ });
    contar();
    window.addEventListener('focus', contar);   // al volver de la ventana del costeo
    window.addEventListener(DATOS_NUEVOS, contar);   // tras aprobar, cotizar o cargar un anexo en esta misma pantalla
    return () => { vivo = false; window.removeEventListener('focus', contar); window.removeEventListener(DATOS_NUEVOS, contar); };
  }, [negocioId, etapa, refresco]);

  const [lineasPorElegir, setLineasPorElegir] = useState<number | null>(null);
  useEffect(() => {
    if (!puedeElegirLineas) return;
    let vivo = true;
    fetch(`/api/negocios/${negocioId}/lineas-oferta`).then(r => (r.ok ? r.json() : null))
      .then(d => { if (vivo) setLineasPorElegir(d?.success && d.esPorLinea && !d.decidido ? (d.lineas?.length || 0) : 0); })
      .catch(() => { if (vivo) setLineasPorElegir(0); });   // sin líneas, no se pide elegirlas
    return () => { vivo = false; };
  }, [negocioId, puedeElegirLineas, lineasVersion]);

  // «Saltar paso» solo oculta la sugerencia en esta sesión del navegador: no marca nada como revisado.
  const llave = `guia_saltados_${negocioId}`;
  const [saltados, setSaltados] = useState<string[]>(() => { try { return JSON.parse(sessionStorage.getItem(llave) || '[]'); } catch { return []; } });
  const saltar = (c: string) => setSaltados(v => { const n = [...v, c]; try { sessionStorage.setItem(llave, JSON.stringify(n)); } catch { /* sin storage */ } return n; });

  const [confirmando, setConfirmando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const confirmar = async (clave: string) => {
    setConfirmando(true); setError(null);
    try {
      const r = await fetch(`/api/licitacion-viabilidad-ia/${encodeURIComponent(codigo)}/nivel`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ accion: 'confirmar', clave }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { setError(j.error || 'No se pudo confirmar.'); return; }
      onConfirmado(j.score, j.adjudicacion);
    } catch { setError('No se pudo confirmar.'); }
    finally { setConfirmando(false); }
  };

  const puedePreguntar = !!useSession().usuario?.permisos?.chat_licitacion;
  const [pregunta, setPregunta] = useState('');
  const preguntar = () => {
    if (!pregunta.trim()) return;
    window.dispatchEvent(new CustomEvent(PREGUNTAR_AL_ASISTENTE, { detail: pregunta.trim() }));
    setPregunta('');
  };

  const [ahora] = useState(() => Date.now());
  const [abierto, setAbierto] = useState<number | null>(null);   // paso cuyo detalle se está mirando
  const cierreMs = cierre ? new Date(cierre).getTime() : NaN;
  const dias = Number.isNaN(cierreMs) ? null : cierreMs < ahora ? -1 : diasCalendarioChile(cierreMs, ahora);
  const pendientes = revisionesPendientes(etapa, lineasPorElegir ?? 0, dudosos);
  // Primero se lee la viabilidad completa; recién ahí se piden las confirmaciones y se decide.
  const leyendo = etapa === 'ASIGNADO' && !viabilidadVista;
  const revision = leyendo ? undefined : pendientes.find(r => !saltados.includes(r.clave));
  const paso = siguientePasoNegocio(etapa, viabilidadVista, avance, porVer, dias) ?? (revision ? { n: 1, titulo: '', detalle: '', destino: 'viabilidad' as DestinoPaso, boton: '' } : null);
  // Hasta saber si faltan las líneas no se muestra nada: si no, la tarjeta cambia sola bajo el cursor.
  if (!paso || (puedeElegirLineas && lineasPorElegir === null)) return null;
  const barras = barrasNegocio(etapa, avance, porVer, dias);
  const tono = avance?.presupuesto === 'pasa' && paso.n === 2 ? 'rojo' : tonoBarra(dias, paso.destino === 'postular');
  return (
    <section id="guia-negocio" aria-label="Siguiente paso" className="@container mb-4 rounded-xl border border-linea bg-white px-4 py-3.5 shadow-tarjeta dark:border-slate-800 dark:bg-slate-900">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <div className="min-w-[14rem] flex-1">
          <p className="text-xs font-semibold text-marca dark:text-teal-300">{revision ? `Antes de seguir · paso ${paso.n} de ${PASOS_NEGOCIO.length}` : `Vamos en el paso ${paso.n} de ${PASOS_NEGOCIO.length}: ${PASOS_NEGOCIO[paso.n - 1]}`}
            {dias !== null && dias <= 3 && <span className={dias <= 1 ? 'text-urgente' : 'text-alerta'}> · {cierreEnDias(dias)}</span>}</p>
          <p className="mt-0.5 text-[15px] font-semibold tracking-tight text-tinta dark:text-slate-50">{revision?.titulo ?? paso.titulo}</p>
          <p className="mt-0.5 text-[13px] text-tinta-2 dark:text-slate-400">{revision?.detalle ?? paso.detalle}</p>
          {pendientes.length > 0 && (
            <p className="mt-1 text-xs font-medium tabular-nums text-alerta">{pendientes.length === 1 ? '1 revisión pendiente' : `${pendientes.length} revisiones pendientes`}</p>
          )}
          {error && <p className="mt-1 text-xs text-urgente">{error}</p>}
        </div>
        {revision ? (
          <div className="flex flex-wrap items-center gap-2">
            {revision.tipo === 'lineas' && <Boton variante="primario" onClick={onElegirLineas}>Seleccionar líneas<IconArrowRight size={16} stroke={1.75} /></Boton>}
            {revision.tipo === 'adjudicacion' && <Boton variante="primario" onClick={onRevisarAnalisis}>Resolver en el análisis<IconArrowRight size={16} stroke={1.75} /></Boton>}
            {revision.tipo === 'dato' && <>
              <Boton variante="secundario" onClick={onVerBases}>Ver las bases</Boton>
              <Boton variante="primario" disabled={confirmando} onClick={() => confirmar(revision.clave)}>
                {confirmando ? <IconLoader2 size={16} className="animate-spin" /> : <IconCheck size={16} />}Lo revisé, está bien
              </Boton>
            </>}
            <Boton variante="fantasma" onClick={() => saltar(revision.clave)}>Saltar paso</Boton>
          </div>
        ) : paso.destino === 'gestion'
          ? <div className="flex flex-wrap items-center gap-2">
              <Boton variante="peligro" onClick={() => onDecidir('DESCARTADA')}>Descartar</Boton>
              <Boton variante="primario" onClick={() => onDecidir('EN_PROCESO')}>Seguir: pasar a «En proceso»<IconArrowRight size={16} stroke={1.75} /></Boton>
            </div>
          : paso.destino === 'postular'
          ? <div className="flex flex-wrap items-center gap-2">
              {puedeIr('postulacion') && <Boton variante="secundario" onClick={() => onIr('postulacion')}>Revisar la oferta</Boton>}
              <Boton variante="primario" onClick={() => onDecidir('POSTULADA')}>{paso.boton}<IconArrowRight size={16} stroke={1.75} /></Boton>
            </div>
          : paso.otro && puedeIr(paso.otro.destino)
          ? <div className="flex flex-wrap items-center gap-2">
              <Boton variante={puedeIr(paso.destino) ? 'secundario' : 'primario'} onClick={() => onIr(paso.otro!.destino)}>{paso.otro.boton}</Boton>
              {puedeIr(paso.destino) && <Boton variante="primario" onClick={() => onIr(paso.destino)}>{paso.boton}<IconArrowRight size={16} stroke={1.75} /></Boton>}
            </div>
          : puedeIr(paso.destino)
          ? <Boton variante="primario" onClick={() => (porVer?.length ? onSeguirViabilidad() : onIr(paso.destino))}>{paso.boton}<IconArrowRight size={16} stroke={1.75} /></Boton>
          : <p className="text-[13px] text-tinta-2 dark:text-slate-400">Lo hace otra persona de tu equipo: tu usuario no tiene ese permiso.</p>}
      </div>
      {puedePreguntar && (
        <form onSubmit={e => { e.preventDefault(); preguntar(); }} className="mt-3 flex items-center gap-2 border-t border-linea pt-3 dark:border-slate-800">
          <input value={pregunta} onChange={e => setPregunta(e.target.value)} aria-label="Pregúntale al asistente"
            placeholder="Pregúntale al asistente: ¿qué me falta?, ¿qué piden de experiencia?"
            className="h-9 min-w-0 flex-1 rounded-lg border border-linea bg-white px-3 text-sm text-tinta outline-none placeholder:text-tinta-3 focus:ring-2 focus:ring-marca/60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100" />
          <Boton variante="secundario" type="submit" disabled={!pregunta.trim()}>Preguntar</Boton>
        </form>
      )}
      <ol className="mt-3 hidden gap-2 border-t border-linea pt-3 @xl:flex dark:border-slate-800">
        {PASOS_NEGOCIO.map((nombre, i) => (
          <PasoBarra key={nombre} n={i + 1} nombre={nombre} barra={barras[i]} estado={i + 1 < paso.n ? 'hecho' : i + 1 === paso.n ? 'actual' : 'pendiente'}
            tono={tono} abierto={abierto === i} onClick={() => setAbierto(a => (a === i ? null : i))} />
        ))}
      </ol>
      {abierto !== null && (
        <div id="guia-detalle" className="mt-3 hidden @xl:block">
          <div className="flex items-center justify-between gap-3">
            <p className="text-[13px] font-semibold text-tinta dark:text-slate-100">Qué lleva «{PASOS_NEGOCIO[abierto]}»</p>
            {barras[abierto].destino && barras[abierto].puntos.some(x => x.ok === false) && puedeIr(barras[abierto].destino)
              && <Boton variante="fantasma" tamano="sm" onClick={() => (abierto === 0 && porVer?.length ? onSeguirViabilidad() : onIr(barras[abierto].destino!))}>Ir a completarlo<IconArrowRight size={16} stroke={1.75} /></Boton>}
          </div>
          <ul className="mt-1.5 grid gap-x-6 gap-y-1.5 @3xl:grid-cols-2">
            {barras[abierto].puntos.map((x, k) => (
              <li key={k} className="flex items-start gap-2 text-[13px] text-tinta-2 dark:text-slate-300">
                {x.ok ? <IconCheck size={16} stroke={2.5} role="img" aria-label="Listo" className="mt-px shrink-0 text-marca dark:text-teal-300" />
                  : x.ok === false ? <IconCircle size={16} stroke={1.75} role="img" aria-label="Falta" className="mt-px shrink-0 text-alerta" />
                  : <IconMinus size={16} stroke={1.75} aria-hidden className="mt-px shrink-0 text-slate-400" />}
                <span className="min-w-0 break-words">{x.texto}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

const TONOS = {
  normal: { base: 'bg-teal-100 text-marca-fuerte dark:bg-teal-950 dark:text-teal-200', lleno: 'bg-marca' },
  ambar: { base: 'bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200', lleno: 'bg-amber-700' },
  rojo: { base: 'bg-red-100 text-red-900 dark:bg-red-950 dark:text-red-200', lleno: 'bg-red-700' },
};

// El paso actual se llena como una barra de carga. El texto va en dos capas (oscuro y blanco recortado) para leerse sobre las dos mitades.
function PasoBarra({ n, nombre, barra: { hechos, total }, estado, tono, abierto, onClick }: {
  n: number; nombre: string; barra: BarraPaso; estado: 'hecho' | 'actual' | 'pendiente'; tono: keyof typeof TONOS; abierto: boolean; onClick: () => void;
}) {
  const actual = estado === 'actual', completo = total > 0 && hechos === total && tono === 'normal';
  const capa = 'flex h-full w-full items-center justify-center gap-2 whitespace-nowrap px-2 py-2';
  const texto = <>{estado === 'hecho' || (actual && completo) ? <IconCheck size={16} stroke={2.5} /> : <span className="tabular-nums">{n}</span>}{nombre}{actual && total > 0 && <span className="font-medium tabular-nums">· {hechos} de {total}</span>}</>;
  const color = actual ? `font-semibold ${TONOS[tono].base}`
    : estado === 'hecho' ? 'bg-marca-suave font-medium text-marca dark:bg-teal-950/40 dark:text-teal-300' : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300';
  return (
    <li aria-current={actual ? 'step' : undefined} className={actual ? 'flex-[2]' : 'flex-1'}>
      <button type="button" onClick={onClick} aria-expanded={abierto} aria-controls={abierto ? 'guia-detalle' : undefined} title={`Ver qué lleva «${nombre}»`}
        className={`relative w-full overflow-hidden rounded-lg text-[13px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-marca/60 focus-visible:ring-offset-1 ${color} ${abierto ? 'ring-1 ring-inset ring-marca/50' : ''}`}>
        <span className={capa}>{texto}</span>
        {actual && <span aria-hidden className={`${capa} absolute inset-0 text-white transition-[clip-path] duration-500 ease-lk motion-reduce:transition-none ${TONOS[tono].lleno}`}
          style={{ clipPath: `inset(0 ${total ? 100 - (hechos / total) * 100 : 100}% 0 0)` }}>{texto}</span>}
      </button>
    </li>
  );
}
