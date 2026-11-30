'use client';

// «¿Qué líneas ganamos?»: arriba del resumen de «Factura y cierre». Si los montos cuadran solos, es una línea que lo dice (y deja cambiarlo);
// si no cuadran, pregunta con el costeo, el acta y la OC a la vista. La respuesta queda guardada y manda sobre lo automático.
import { useState } from 'react';
import { useToast } from '@/app/components/ui/toast';
import { Boton } from '@/app/components/ui/kit/Boton';
import type { DecisionGanadas } from '@/app/lib/compras-lineas-ganadas-core';

const clp = (n: number | null) => n == null ? '—' : '$' + Math.round(n).toLocaleString('es-CL');
const lista = (ls: number[]) => ls.length === 1 ? `la línea ${ls[0]}` : `las líneas ${ls.slice(0, -1).join(', ')} y ${ls[ls.length - 1]}`;

export function LineasGanadasAviso({ negocioId, decision, onGuardado }: { negocioId: number; decision: DecisionGanadas; onGuardado: () => void }) {
  const toast = useToast();
  const revisar = decision.modo === 'revisar';
  const [abierto, setAbierto] = useState(false);
  const [marcadas, setMarcadas] = useState<number[] | null>(null);
  const [guardando, setGuardando] = useState(false);
  // De partida: lo que ya se descartó; si hay que preguntar, lo que el acta marca como nuestro.
  const sugeridas = revisar ? decision.opciones.filter(o => o.segunActa === 'nuestra').map(o => o.linea) : decision.ganadas;
  const elegidas = marcadas ?? sugeridas;
  const sumaElegidas = decision.opciones.filter(o => elegidas.includes(o.linea)).reduce((s, o) => s + o.venta, 0);

  // Licitación de una sola línea o ganada completa y sin nada que avisar: no se muestra nada.
  if (decision.modo === 'completo' && decision.avisos.length === 0) return null;
  const puedeElegir = decision.opciones.length > 1;

  const guardar = async (lineas: number[] | null) => {
    setGuardando(true);
    try {
      const r = await fetch(`/api/compras/${negocioId}/lineas-ganadas`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ lineas }) });
      const d = await r.json();
      if (!r.ok || !d.success) throw new Error(d.error || 'No se pudo guardar');
      toast.success(lineas ? 'Líneas ganadas guardadas' : 'Se volvió al cálculo automático');
      setAbierto(false); setMarcadas(null); onGuardado();
    } catch (e: any) { toast.error('No se pudieron guardar las líneas', e.message); }
    finally { setGuardando(false); }
  };

  const titulo = revisar ? '¿Qué líneas ganamos?'
    : decision.modo === 'acta' ? `Solo ${decision.ganadas.length === 1 ? 'cuenta' : 'cuentan'} ${lista(decision.ganadas)}, según el acta de adjudicación.`
    : decision.modo === 'manual' ? `Solo cuenta ${lista(decision.ganadas)}, según lo confirmado por el equipo.`
    : decision.modo === 'ninguna' ? 'El acta no nos adjudica líneas de este costeo'
    : 'Revisa la venta de este proyecto';

  return (
    <section className={`rounded-2xl border px-5 py-3.5 ${revisar || decision.avisos.length ? 'border-amber-300 bg-amber-50/60 dark:border-amber-900 dark:bg-amber-950/30' : 'border-linea bg-white dark:border-slate-800 dark:bg-slate-900'}`} data-testid="lineas-ganadas">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <p className="text-[13px] font-medium text-tinta dark:text-slate-100">{titulo}</p>
        {puedeElegir && !revisar && (
          <button type="button" onClick={() => setAbierto(a => !a)} aria-expanded={abierto} className="text-xs font-medium text-marca hover:text-marca-fuerte">{abierto ? 'Cerrar' : 'Cambiar líneas'}</button>
        )}
      </div>
      {decision.avisos.map(a => <p key={a} className="mt-1 text-xs text-tinta-2 dark:text-slate-300">{a}</p>)}
      {puedeElegir && (revisar || abierto) && (
        <div className="mt-3 border-t border-linea/80 dark:border-slate-800 pt-3 space-y-2">
          {decision.opciones.map(o => (
            <label key={o.linea} className="flex items-center gap-3 text-[12.5px] text-tinta-2 dark:text-slate-300">
              <input type="checkbox" checked={elegidas.includes(o.linea)}
                onChange={e => setMarcadas(e.target.checked ? [...elegidas, o.linea].sort((a, b) => a - b) : elegidas.filter(n => n !== o.linea))} />
              <span className="font-medium text-tinta dark:text-slate-100 min-w-[64px]">Línea {o.linea}</span>
              <span className="tabular-nums min-w-[150px]">{clp(o.venta)} en el costeo</span>
              <span>{o.segunActa === 'nuestra' ? 'El acta la marca nuestra' : o.segunActa === 'otro' ? 'El acta la dio a otro proveedor' : 'El acta no la identifica'}{o.lineaActa != null && o.lineaActa !== o.linea ? ` (en el acta es la línea ${o.lineaActa})` : ''}</span>
            </label>
          ))}
          <p className="text-xs text-tinta-2 dark:text-slate-400 tabular-nums">
            Marcadas: {clp(sumaElegidas)} · OC del cliente: {clp(decision.ocNeto)} · Acta (nuestro): {clp(decision.actaNeto)} (netos)
          </p>
          <div className="flex items-center gap-2 justify-end">
            {decision.modo === 'manual' && <Boton variante="fantasma" tamano="sm" onClick={() => guardar(null)} disabled={guardando}>Volver a lo automático</Boton>}
            <Boton variante="primario" tamano="sm" onClick={() => guardar(elegidas)} disabled={guardando || elegidas.length === 0}>{guardando ? 'Guardando…' : 'Guardar líneas ganadas'}</Boton>
          </div>
        </div>
      )}
    </section>
  );
}
