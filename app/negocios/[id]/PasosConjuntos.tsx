'use client';

// Compra y margen se envían y se deciden JUNTOS (dueño, 17-dic-2026). En la base siguen siendo dos compuertas: acá solo hay un
// envío y una decisión que alcanzan a las que correspondan (si una ya está aprobada, solo va la otra).
import { useState } from 'react';
import { IconAlertTriangle as AlertTriangle, IconCircleCheck as CheckCircle2, IconCircleX as XCircle, IconEdit as Edit3 } from '@tabler/icons-react';

export type TipoCompuerta = 'COMPRA' | 'MARGEN';
type Estado = { estado: string } | null;

const nombrar = (t: TipoCompuerta[]) => t.length === 2 ? 'compra y margen' : t[0] === 'COMPRA' ? 'la compra' : 'el margen';

export function PasosConjuntos({ compra, margen, esJefeDeVentas, puedeOperar, hayEscenario, compraDesactualizada, motivosCompra, motivoMargen, onProponer, onRetirar, onResolver }: {
  compra: Estado; margen: Estado; esJefeDeVentas: boolean; puedeOperar: boolean; hayEscenario: boolean; compraDesactualizada: boolean;
  /** Por qué la compra / el margen exigen motivo al enviarlos (null = no exigen). */
  motivosCompra: string | null; motivoMargen: string | null;
  onProponer: (tipos: TipoCompuerta[], motivo: string | null) => Promise<void>;
  onRetirar: (tipos: TipoCompuerta[]) => Promise<void>;
  onResolver: (tipos: TipoCompuerta[], decision: 'APROBAR' | 'APROBAR_CON_MODIFICACION' | 'RECHAZAR', comentario: string | null) => Promise<void>;
}) {
  const [motivo, setMotivo] = useState('');
  const [comentario, setComentario] = useState('');
  const [reviso, setReviso] = useState(false);
  const [reenviando, setReenviando] = useState(false);
  const [confirmandoRetiro, setConfirmandoRetiro] = useState(false);
  const [ocupado, setOcupado] = useState(false);

  const todas: [TipoCompuerta, Estado][] = [['COMPRA', compra], ['MARGEN', margen]];
  const pendientes = todas.filter(([, a]) => a?.estado === 'PENDIENTE').map(([t]) => t);
  const rechazada = todas.some(([, a]) => a?.estado === 'RECHAZADA');
  const porEnviar = todas.filter(([t, a]) => !a || a.estado === 'RECHAZADA'
    || (a.estado === 'PENDIENTE' && (reenviando || (t === 'COMPRA' && compraDesactualizada)))).map(([t]) => t);

  const motivos = [porEnviar.includes('COMPRA') ? motivosCompra : null, porEnviar.includes('MARGEN') ? motivoMargen : null].filter(Boolean);
  const sinEscenario = porEnviar.includes('COMPRA') && !hayEscenario;
  const puedeEnviar = !sinEscenario && (!motivos.length || motivo.trim().length > 0);

  const correr = async (accion: () => Promise<void>) => {
    setOcupado(true);
    try { await accion(); } finally { setOcupado(false); setReviso(false); setReenviando(false); setConfirmandoRetiro(false); }
  };
  const decidir = (d: 'APROBAR' | 'APROBAR_CON_MODIFICACION' | 'RECHAZAR') => correr(async () => { await onResolver(pendientes, d, comentario.trim() || null); setComentario(''); });

  const verEnvio = puedeOperar && (porEnviar.length > 0 || pendientes.length > 0);
  const verDecision = esJefeDeVentas && pendientes.length > 0;
  if (!verEnvio && !verDecision) return null;

  return (
    <div className="space-y-2.5" data-testid="pasos-conjuntos">
      {verEnvio && (porEnviar.length === 0 ? (
        <p className="bg-white rounded-xl border border-zinc-200 px-3.5 py-3 text-[12px] text-zinc-500 flex items-center gap-2 flex-wrap" data-testid="paso-a-enviada">
          <span className="font-semibold text-emerald-700">✔ Paso A hecho: {nombrar(pendientes)} ya en manos del jefe de ventas.</span>
          <button type="button" onClick={() => setReenviando(true)} className="font-semibold text-teal-700 hover:text-teal-900 underline decoration-dotted">Reenviar con datos nuevos</button>
          {confirmandoRetiro
            ? <span className="inline-flex items-center gap-2">
                <span className="text-zinc-600">¿Retirar {nombrar(pendientes)}? Vuelve a «sin enviar» y el jefe ya no lo verá.</span>
                <button type="button" onClick={() => correr(() => onRetirar(pendientes))} disabled={ocupado} data-testid="confirmar-retirar" className="font-semibold text-white bg-rose-600 hover:bg-rose-700 disabled:opacity-50 px-2 py-1 rounded-lg">Sí, retirar</button>
                <button type="button" onClick={() => setConfirmandoRetiro(false)} className="font-semibold text-zinc-500">No</button>
              </span>
            : <button type="button" onClick={() => setConfirmandoRetiro(true)} data-testid="retirar-envio" className="font-semibold text-rose-700 hover:text-rose-900 underline decoration-dotted">Retirar lo enviado</button>}
        </p>
      ) : (
        <div className="bg-white rounded-xl border border-zinc-200 px-3.5 py-3 space-y-1.5">
          <p className="text-[11px] font-semibold text-zinc-500">Paso A · El encargado envía {nombrar(porEnviar)} al jefe de ventas</p>
          {sinEscenario && <p className="text-[12px] text-zinc-600">Primero elige un escenario en el Auditor de Compras.</p>}
          {motivos.length > 0 && !sinEscenario && (
            <div className="bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-2">
              <p className="text-[11.5px] font-semibold text-amber-700 flex items-center gap-1"><AlertTriangle size={12} /> Escribe el motivo (es obligatorio para poder enviar)</p>
              <ul className="text-[11.5px] text-amber-800 mt-0.5">{motivos.map(m => <li key={m}>• {m}</li>)}</ul>
              <input value={motivo} onChange={e => setMotivo(e.target.value)} placeholder="Motivo…" aria-label="Motivo del envío"
                className="mt-1 w-full text-[11.5px] border border-amber-300 rounded-lg px-2 py-1.5 outline-none focus:ring-1 focus:ring-amber-500 bg-white" />
            </div>
          )}
          <button type="button" disabled={!puedeEnviar || ocupado} onClick={() => correr(() => onProponer(porEnviar, motivos.length ? motivo.trim() : null))} data-testid="enviar-juntas"
            className="text-[12px] font-semibold px-3 py-1.5 rounded-lg border border-teal-600 bg-teal-600 text-white hover:bg-teal-700 disabled:opacity-40 disabled:cursor-not-allowed transition-colors">
            {rechazada ? 'Corregir y volver a enviar' : `Enviar ${nombrar(porEnviar)} al jefe de ventas`}
          </button>
        </div>
      ))}

      {verDecision && (
        <div className="space-y-1.5 rounded-xl border border-teal-200 bg-teal-50/30 px-3.5 py-3">
          <p className="text-[11px] font-semibold text-teal-700">Paso B · El jefe de ventas decide {nombrar(pendientes)} de una vez</p>
          <label className="flex items-start gap-2 text-[12px] font-semibold text-zinc-800 cursor-pointer">
            <input type="checkbox" checked={reviso} onChange={e => setReviso(e.target.checked)} className="mt-0.5" data-testid="confirmar-revision" />
            Revisé el detalle de arriba y sé lo que estoy aprobando.
          </label>
          <p className="text-[12px] text-zinc-600">Si apruebas con cambios o rechazas, escribe abajo el porqué: el encargado lo recibe por campana, en pantalla y por correo.</p>
          <input value={comentario} onChange={e => setComentario(e.target.value)} placeholder="Comentario (obligatorio si apruebas con cambios o rechazas)…" aria-label="Comentario de la decisión"
            className="w-full text-[11.5px] border border-zinc-200 rounded-lg px-2 py-1.5 outline-none focus:ring-1 focus:ring-teal-500 bg-white" />
          <div className="flex items-center gap-1.5 flex-wrap">
            <button type="button" onClick={() => decidir('APROBAR')} disabled={ocupado || !reviso || (compraDesactualizada && pendientes.includes('COMPRA'))} data-testid="aprobar-juntas"
              className="flex items-center gap-1 text-[12px] font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 px-3 py-1.5 rounded-lg">
              <CheckCircle2 size={13} /> Aprobar {nombrar(pendientes)}
            </button>
            <button type="button" onClick={() => decidir('APROBAR_CON_MODIFICACION')} disabled={ocupado || !reviso || !comentario.trim() || (compraDesactualizada && pendientes.includes('COMPRA'))}
              className="flex items-center gap-1 text-[12px] font-semibold text-teal-700 border border-teal-300 bg-white hover:bg-teal-50 disabled:opacity-50 px-3 py-1.5 rounded-lg">
              <Edit3 size={13} /> Aprobar con cambios
            </button>
            <button type="button" onClick={() => decidir('RECHAZAR')} disabled={ocupado || !comentario.trim()}
              className="flex items-center gap-1 text-[12px] font-semibold text-rose-700 border border-rose-300 bg-white hover:bg-rose-50 disabled:opacity-50 px-3 py-1.5 rounded-lg">
              <XCircle size={13} /> Rechazar
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
