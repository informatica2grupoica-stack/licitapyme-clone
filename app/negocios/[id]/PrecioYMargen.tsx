'use client';

// Precio a un lado, margen al otro, y un solo botón para las dos: un clic envía, otro aprueba (dueño, 17-dic-2026).
// En la base siguen siendo dos compuertas; el botón alcanza a las que correspondan (si una ya está aprobada, solo va la otra).
import { useState } from 'react';
import { IconAlertTriangle as AlertTriangle, IconCircleCheck as CheckCircle2 } from '@tabler/icons-react';
import { Boton } from '@/app/components/ui/kit/Boton';
import { Estado } from '@/app/components/ui/kit/Tarjeta';
import { DetalleCompuerta } from './DetalleCompuerta';

export type TipoCompuerta = 'COMPRA' | 'MARGEN';
type Decision = 'APROBAR' | 'APROBAR_CON_MODIFICACION' | 'RECHAZAR';
interface Compuerta {
  estado: string; detalle: any; // eslint-disable-line @typescript-eslint/no-explicit-any
  motivo: string | null; propuestoPorNombre: string | null; propuestoAt: string | null;
  resueltoPorNombre: string | null; resueltoAt: string | null; comentarioResolucion: string | null;
}

const clp = (n: number | null | undefined) => n == null ? '—' : new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP', maximumFractionDigits: 0 }).format(n);
const pct = (n: number) => `${n.toLocaleString('es-CL')} %`;
const cuando = (s: string | null) => s ? ` · ${s.slice(0, 16).replace('T', ' ')}` : '';
const nombrar = (t: TipoCompuerta[]) => t.length === 2 ? 'precio y margen' : t[0] === 'COMPRA' ? 'el precio' : 'el margen';

function estadoDe(a: Compuerta | null): [string, string] {
  if (!a) return ['#94a3b8', 'Sin enviar'];
  if (a.estado === 'PENDIENTE') return ['#d97706', 'Esperando aprobación'];
  if (a.estado === 'RECHAZADA') return ['#dc2626', 'Rechazado'];
  return ['#059669', a.estado === 'APROBADA' ? 'Aprobado' : 'Aprobado con cambios'];
}

function Lado({ tipo, rotulo, valor, urgente, aprobacion, negocioId, puedeDeshacer, onDeshacer, children }: {
  tipo: TipoCompuerta; rotulo: string; valor: string; urgente?: boolean; aprobacion: Compuerta | null; negocioId: number;
  puedeDeshacer: boolean; onDeshacer: (tipo: TipoCompuerta) => void; children: React.ReactNode;
}) {
  const [abierto, setAbierto] = useState(false);
  const [confirmando, setConfirmando] = useState(false);
  const [color, texto] = estadoDe(aprobacion);
  return (
    <div className="p-5 min-w-0" data-testid={`lado-${tipo}`}>
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="text-tinta-2">{rotulo}</span>
        <Estado color={color}>{texto}</Estado>
      </div>
      <p className={`mt-1 text-[28px] font-semibold tracking-tight tabular-nums ${urgente ? 'text-urgente' : 'text-tinta dark:text-slate-50'}`}>{valor}</p>
      <div className="text-xs text-tinta-2 space-y-0.5">{children}</div>
      {aprobacion?.propuestoPorNombre && <p className="mt-2 text-xs text-tinta-2">Enviado por {aprobacion.propuestoPorNombre}{cuando(aprobacion.propuestoAt)}</p>}
      {aprobacion?.resueltoPorNombre && aprobacion.estado !== 'PENDIENTE' && (
        <p className="text-xs text-tinta-2">{aprobacion.estado === 'RECHAZADA' ? 'Rechazado' : 'Aprobado'} por {aprobacion.resueltoPorNombre}{cuando(aprobacion.resueltoAt)}</p>
      )}
      {aprobacion?.comentarioResolucion && <p className="mt-1 text-xs font-semibold text-tinta">«{aprobacion.comentarioResolucion}»</p>}
      <div className="mt-2 flex items-center gap-3 flex-wrap text-xs font-semibold">
        <button type="button" onClick={() => setAbierto(a => !a)} aria-expanded={abierto} className="text-marca hover:text-marca-fuerte">{abierto ? 'Ocultar detalle' : 'Ver detalle'}</button>
        {puedeDeshacer && aprobacion && aprobacion.estado !== 'PENDIENTE' && (confirmando
          ? <span className="flex items-center gap-2">
              <span className="font-normal text-tinta-2">¿Volver a pendiente?</span>
              <button type="button" onClick={() => { setConfirmando(false); onDeshacer(tipo); }} className="text-urgente">Sí, deshacer</button>
              <button type="button" onClick={() => setConfirmando(false)} className="text-tinta-2">No</button>
            </span>
          : <button type="button" onClick={() => setConfirmando(true)} className="text-urgente">Deshacer</button>)}
      </div>
      {abierto && <div className="mt-3 border-t border-linea dark:border-slate-800 pt-3"><DetalleCompuerta negocioId={negocioId} tipo={tipo} refresco={`${aprobacion?.estado}|${aprobacion?.propuestoAt}`} /></div>}
    </div>
  );
}

export function PrecioYMargen({ negocioId, compra, margen, escenario, margenActual, presupuesto, esJefeDeVentas, puedeOperar, puedeDeshacer, compraDesactualizada, motivosCompra, motivoMargen, onProponer, onRetirar, onResolver, onDeshacer }: {
  negocioId: number; compra: Compuerta | null; margen: Compuerta | null;
  escenario: { costoTotal: number; elegidoPorNombre?: string | null } | null;
  margenActual: { ventaNeta: number | null; costoNeto: number | null; margenPct: number | null } | null;
  presupuesto: { presupuestoOriginal: number | null; excedePct: number | null; excede: boolean } | null;
  esJefeDeVentas: boolean; puedeOperar: boolean; puedeDeshacer: boolean; compraDesactualizada: boolean;
  /** Por qué el precio / el margen exigen motivo al enviarlos (null = no exigen). */
  motivosCompra: string | null; motivoMargen: string | null;
  onProponer: (tipos: TipoCompuerta[], motivo: string | null) => Promise<void>;
  onRetirar: (tipos: TipoCompuerta[]) => Promise<void>;
  onResolver: (tipos: TipoCompuerta[], decision: Decision, comentario: string | null) => Promise<void>;
  onDeshacer: (tipo: TipoCompuerta) => void;
}) {
  const [motivo, setMotivo] = useState('');
  const [comentario, setComentario] = useState('');
  const [otra, setOtra] = useState(false);
  const [reenviando, setReenviando] = useState(false);
  const [confirmandoRetiro, setConfirmandoRetiro] = useState(false);
  const [ocupado, setOcupado] = useState(false);

  const todas: [TipoCompuerta, Compuerta | null][] = [['COMPRA', compra], ['MARGEN', margen]];
  const pendientes = todas.filter(([, a]) => a?.estado === 'PENDIENTE').map(([t]) => t);
  // Misma tolerancia que el servidor al aprobar (resolverAprobacion).
  const margenViejo = margen?.estado === 'PENDIENTE' && margen.detalle?.margenPct != null && margenActual?.margenPct != null
    && Math.abs(margenActual.margenPct - margen.detalle.margenPct) > 0.1;
  const porEnviar = todas.filter(([t, a]) => !a || a.estado === 'RECHAZADA'
    || (a.estado === 'PENDIENTE' && (reenviando || compraDesactualizada || (t === 'MARGEN' && margenViejo)))).map(([t]) => t);

  const motivos = [porEnviar.includes('COMPRA') ? motivosCompra : null, porEnviar.includes('MARGEN') ? motivoMargen : null].filter(Boolean);
  const sinEscenario = porEnviar.includes('COMPRA') && !escenario;
  const enviar = puedeOperar && porEnviar.length > 0;
  const decidir = esJefeDeVentas && pendientes.length > 0 && !reenviando;
  const compraVieja = compraDesactualizada && pendientes.includes('COMPRA');
  const viejo = compraVieja || margenViejo;

  const correr = async (accion: () => Promise<void>) => {
    setOcupado(true);
    try { await accion(); } finally { setOcupado(false); setReenviando(false); setConfirmandoRetiro(false); setOtra(false); }
  };
  const resolver = (d: Decision) => correr(async () => { await onResolver(pendientes, d, comentario.trim() || null); setComentario(''); });

  // Lo enviado manda; si aún no se envía (o quedó viejo), se muestra lo vigente.
  const precio = compra && !compraDesactualizada ? compra.detalle?.costoTotal : escenario?.costoTotal;
  const margenPct: number | null = margen?.estado !== 'RECHAZADA' && !margenViejo && margen?.detalle?.margenPct != null ? margen.detalle.margenPct : margenActual?.margenPct ?? null;
  const ganancia = margenActual?.ventaNeta != null && margenActual.costoNeto != null ? margenActual.ventaNeta - margenActual.costoNeto : null;
  const sinValidar: string[] = compra?.detalle?.validacionesPendientes ?? [];

  return (
    <div className="bg-white dark:bg-slate-900 border border-linea dark:border-slate-800 rounded-xl shadow-tarjeta @container" data-testid="precio-y-margen">
      <div className="grid grid-cols-1 @xl:grid-cols-2 divide-y @xl:divide-y-0 @xl:divide-x divide-linea dark:divide-slate-800">
        <Lado tipo="COMPRA" rotulo="Precio de compra" valor={clp(precio)} aprobacion={compra} negocioId={negocioId} puedeDeshacer={puedeDeshacer} onDeshacer={onDeshacer}>
          {presupuesto?.presupuestoOriginal != null && (
            <p className={presupuesto.excede ? 'text-urgente font-semibold' : ''}>Costeado {clp(presupuesto.presupuestoOriginal)}{presupuesto.excedePct != null && ` · ${pct(Math.abs(presupuesto.excedePct))} ${presupuesto.excede ? 'sobre' : 'bajo'} lo costeado`}</p>
          )}
          {escenario?.elegidoPorNombre && <p>Proveedor elegido por {escenario.elegidoPorNombre}</p>}
        </Lado>
        <Lado tipo="MARGEN" rotulo="Margen" valor={margenPct == null ? '—' : pct(margenPct)} urgente={margenPct != null && margenPct < 20} aprobacion={margen} negocioId={negocioId} puedeDeshacer={puedeDeshacer} onDeshacer={onDeshacer}>
          {ganancia != null && <p>Ganancia {clp(ganancia)} · el cliente paga {clp(margenActual!.ventaNeta)}</p>}
          <p>Mínimo exigido: 20 %</p>
        </Lado>
      </div>

      {(enviar || pendientes.length > 0) && (
        <div className="border-t border-linea dark:border-slate-800 px-5 py-4 space-y-2">
          {viejo && <p className="text-xs font-semibold text-urgente flex items-start gap-1"><AlertTriangle size={14} className="flex-shrink-0" /> {compraVieja ? 'La compra cambió después de enviarla: envíala' : 'El margen cambió después de enviarlo: envíalo'} de nuevo antes de aprobar.</p>}
          {decidir && sinValidar.length > 0 && (
            <p className="text-xs text-urgente">Se envió sin hacer: {sinValidar.join(', ')}.{compra?.detalle?.motivoExcesoPresupuesto && <> Motivo: «{compra.detalle.motivoExcesoPresupuesto}».</>}</p>
          )}
          {sinEscenario && <p className="text-xs text-tinta-2">Primero elige un escenario en el Auditor de Compras.</p>}
          {enviar && !sinEscenario && motivos.length > 0 && (
            <label className="block">
              <span className="text-xs font-semibold text-alerta">Motivo (obligatorio): {motivos.join(' ')}</span>
              <input value={motivo} onChange={e => setMotivo(e.target.value)} aria-label="Motivo del envío"
                className="mt-1 h-9 w-full rounded-lg border border-linea dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm outline-none focus:ring-2 focus:ring-marca/60" />
            </label>
          )}
          {decidir && otra && (
            <input value={comentario} onChange={e => setComentario(e.target.value)} placeholder="Qué hay que ajustar o por qué se rechaza" aria-label="Comentario de la decisión"
              className="h-9 w-full rounded-lg border border-linea dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm outline-none focus:ring-2 focus:ring-marca/60" />
          )}
          <div className="flex items-center gap-2 flex-wrap">
            {enviar && (
              <Boton disabled={ocupado || sinEscenario || (motivos.length > 0 && !motivo.trim())} data-testid="enviar-juntas"
                onClick={() => correr(() => onProponer(porEnviar, motivos.length ? motivo.trim() : null))}>
                Enviar {nombrar(porEnviar)} a aprobación
              </Boton>
            )}
            {decidir && !otra && (
              <>
                <Boton disabled={ocupado || viejo} onClick={() => resolver('APROBAR')} data-testid="aprobar-juntas"><CheckCircle2 size={16} /> Aprobar {nombrar(pendientes)}</Boton>
                <Boton variante="fantasma" onClick={() => setOtra(true)}>Con cambios o rechazar</Boton>
              </>
            )}
            {decidir && otra && (
              <>
                <Boton disabled={ocupado || viejo || !comentario.trim()} onClick={() => resolver('APROBAR_CON_MODIFICACION')}>Aprobar con cambios</Boton>
                <Boton variante="peligro" disabled={ocupado || !comentario.trim()} onClick={() => resolver('RECHAZAR')}>Rechazar</Boton>
                <Boton variante="fantasma" onClick={() => setOtra(false)}>Volver</Boton>
              </>
            )}
            {!decidir && !enviar && <span className="text-xs text-tinta-2">Enviado. Falta que apruebe el jefe de ventas.</span>}
            {puedeOperar && pendientes.length > 0 && !otra && (
              <span className="ml-auto flex items-center gap-3 text-xs font-semibold">
                {confirmandoRetiro ? (
                  <>
                    <span className="font-normal text-tinta-2">¿Retirar {nombrar(pendientes)}?</span>
                    <button type="button" disabled={ocupado} onClick={() => correr(() => onRetirar(pendientes))} data-testid="confirmar-retirar" className="text-urgente">Sí, retirar</button>
                    <button type="button" onClick={() => setConfirmandoRetiro(false)} className="text-tinta-2">No</button>
                  </>
                ) : (
                  <>
                    <button type="button" onClick={() => setReenviando(r => !r)} className="text-marca">{reenviando ? 'Cancelar reenvío' : 'Reenviar'}</button>
                    <button type="button" onClick={() => setConfirmandoRetiro(true)} data-testid="retirar-envio" className="text-urgente">Retirar</button>
                  </>
                )}
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
