'use client';

// Franja «Siguiente paso» del negocio (antes de postular): en qué paso va de los 6, qué falta y UN botón que lleva a hacerlo.
// La decisión vive en app/lib/negocio-siguiente-paso.ts.
import { useEffect, useState } from 'react';
import { IconArrowRight, IconCheck, IconLoader2 } from '@tabler/icons-react';
import { Boton } from '@/app/components/ui/kit/Boton';
import { PASOS_NEGOCIO, siguientePasoNegocio, revisionesPendientes, type AvanceNegocio, type DatoDudoso, type DestinoPaso } from '@/app/lib/negocio-siguiente-paso';

export function GuiaNegocio({ negocioId, etapa, viabilidadVista, refresco, puedeIr, onIr, codigo, dudosos, puedeElegirLineas, lineasVersion, onElegirLineas, onVerBases, onRevisarAnalisis, onConfirmado }: {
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
    return () => { vivo = false; window.removeEventListener('focus', contar); };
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

  const pendientes = revisionesPendientes(etapa, lineasPorElegir ?? 0, dudosos);
  const revision = pendientes.find(r => !saltados.includes(r.clave));
  const paso = siguientePasoNegocio(etapa, viabilidadVista, avance) ?? (revision ? { n: 1, titulo: '', detalle: '', destino: 'viabilidad' as DestinoPaso, boton: '' } : null);
  // Hasta saber si faltan las líneas no se muestra nada: si no, la tarjeta cambia sola bajo el cursor.
  if (!paso || (puedeElegirLineas && lineasPorElegir === null)) return null;
  return (
    <section aria-label="Siguiente paso" className="@container mb-4 rounded-xl border border-linea bg-white px-4 py-3.5 shadow-tarjeta dark:border-slate-800 dark:bg-slate-900">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <div className="min-w-[14rem] flex-1">
          <p className="text-xs font-semibold text-marca dark:text-teal-300">{revision ? `Antes de seguir · paso ${paso.n} de ${PASOS_NEGOCIO.length}` : `Vamos en el paso ${paso.n} de ${PASOS_NEGOCIO.length}: ${PASOS_NEGOCIO[paso.n - 1]}`}</p>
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
          ? <p className="text-[13px] font-medium text-tinta dark:text-slate-100">Decídelo arriba, con «En proceso» o «Descartar».</p>
          : puedeIr(paso.destino)
          ? <Boton variante="primario" onClick={() => onIr(paso.destino)}>{paso.boton}<IconArrowRight size={16} stroke={1.75} /></Boton>
          : <p className="text-[13px] text-tinta-2 dark:text-slate-400">Lo hace otra persona de tu equipo: tu usuario no tiene ese permiso.</p>}
      </div>
      <ol className="mt-3 hidden gap-2 border-t border-linea pt-3 @xl:flex dark:border-slate-800">
        {PASOS_NEGOCIO.map((nombre, i) => {
          const hecho = i + 1 < paso.n, actual = i + 1 === paso.n;
          return (
            <li key={nombre} aria-current={actual ? 'step' : undefined}
              className={`flex flex-1 items-center justify-center gap-2 rounded-lg px-2 py-2 text-[13px] ${actual ? 'bg-marca font-semibold text-white' : hecho ? 'bg-marca-suave font-medium text-marca dark:bg-teal-950/40 dark:text-teal-300' : 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400'}`}>
              {hecho ? <IconCheck size={16} stroke={2.5} /> : <span className="tabular-nums">{i + 1}</span>}{nombre}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
