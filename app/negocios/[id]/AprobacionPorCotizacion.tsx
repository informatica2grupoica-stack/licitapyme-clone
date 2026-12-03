'use client';

// APROBACIÓN POR COTIZACIÓN (dueño, 3-dic): cada cotización de la compra elegida es un bloque. El encargado la manda a aprobar, el jefe de
// ventas aprueba o rechaza sus productos mirando el margen proyectado del proyecto, y con aprobación + SKU sale su propia orden de compra.
import { useCallback, useEffect, useState } from 'react';
import { useToast } from '@/app/components/ui/toast';
import { Boton } from '@/app/components/ui/kit/Boton';
import { Esqueleto, Vacio } from '@/app/components/ui/kit/Estructura';
import { Estado } from '@/app/components/ui/kit/Tarjeta';
import { irAFase } from '@/app/compras/[negocioId]/comprasNavegacion';
import { motivoNoEmitirPorCotizacion } from '@/app/lib/compras-oc-cotizacion-core';
import type { PanelPorCotizacion } from '@/app/lib/compras-oc-cotizacion';

type Tarjeta = PanelPorCotizacion['tarjetas'][number];
type Item = Tarjeta['items'][number];

const clp = (n: number) => new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP', maximumFractionDigits: 0 }).format(n);
const pct = (n: number) => `${String(n).replace('.', ',')} %`;
const VERDE = '#059669', AMBAR = '#d97706', ROJO = '#dc2626', GRIS = '#94a3b8', TEAL = '#0f766e';
const tieneSku = (i: Item) => !!(i.obumaProductoId || i.obumaCodigoComercial);
const enlace = 'text-xs font-medium text-marca underline underline-offset-2 hover:text-marca-fuerte disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-marca/60 rounded';

export function AprobacionPorCotizacion({ negocioId, refresco, puedeOperar, onCambio, onCrearSku }: {
  negocioId: number; refresco: string; puedeOperar: boolean;
  /** Se llama después de decidir, para que la lista de SKU se ponga al día. */
  onCambio: () => unknown; onCrearSku: (productoId: number) => void;
}) {
  const toast = useToast();
  const [panel, setPanel] = useState<(PanelPorCotizacion & { esJefeDeVentas: boolean }) | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState<string | null>(null);
  const [rechazo, setRechazo] = useState<{ clave: string; ids: number[] } | null>(null);
  const [motivo, setMotivo] = useState('');

  const cargar = useCallback(async () => {
    try {
      const d = await fetch(`/api/compras/${negocioId}/aprobaciones/cotizaciones`).then(r => r.json());
      if (!d.success) throw new Error(d.error || 'No se pudo cargar');
      setPanel(d); setError(null);
    } catch (e: any) { setError(e.message || 'No se pudo cargar'); }
  }, [negocioId]);
  useEffect(() => { void cargar(); }, [cargar, refresco]);

  const llamar = async (marca: string, url: string, metodo: string, cuerpo: unknown, ok: string) => {
    setGuardando(marca);
    try {
      const d = await fetch(url, { method: metodo, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo) }).then(r => r.json());
      if (!d.success) throw new Error(d.error || 'No se pudo guardar');
      toast.success(ok); setRechazo(null); setMotivo('');
      await cargar(); await onCambio();
    } catch (e: any) { toast.error('No se pudo guardar', e.message); }
    finally { setGuardando(null); }
  };
  const decidir = (marca: string, productoIds: number[], decision: 'APROBAR' | 'RECHAZAR' | 'QUITAR', comentario: string | null = null) =>
    llamar(marca, `/api/compras/${negocioId}/aprobaciones/linea`, 'PATCH', { productoIds, decision, comentario },
      decision === 'APROBAR' ? 'Aprobado' : decision === 'RECHAZAR' ? 'Rechazado: avisamos al encargado' : 'Decisión deshecha');

  if (error) return <p className="text-xs text-urgente bg-rose-50 border border-rose-200 rounded-xl px-3 py-2">No se pudo cargar la aprobación por cotización: {error} <button type="button" onClick={() => void cargar()} className={enlace}>Reintentar</button></p>;
  if (!panel) return <div className="space-y-2" role="status" aria-label="Cargando las cotizaciones">{[0, 1, 2].map(i => <Esqueleto key={i} className="h-24 rounded-xl" />)}</div>;
  if (panel.tarjetas.length === 0) return (
    <Vacio titulo="Todavía no hay una compra elegida" texto="Las cotizaciones por aprobar salen de la compra elegida en «Costeo y auditoría»."
      accion={<Boton onClick={() => irAFase('costeo')}>Ir a elegir la compra</Boton>} />
  );

  const compraAprobada = ['APROBADA', 'APROBADA_CON_MODIFICACION'].includes(panel.compraEstado ?? '');
  const margenAprobado = ['APROBADA', 'APROBADA_CON_MODIFICACION'].includes(panel.margenEstado ?? '');
  const m = panel.margen.margenPct;
  const cumple = m != null && m >= panel.minimo;
  const linea = new Map(panel.lineas.map(l => [l.productoId, l]));
  const aprobado = (i: Item) => i.compraRapida ? i.estadoLinea === 'APROBADA' : i.estadoLinea === 'APROBADA' || (compraAprobada && i.estadoLinea !== 'RECHAZADA');

  return (
    <div className="@container space-y-3" data-testid="aprobacion-por-cotizacion">
      <div className="rounded-xl border border-linea dark:border-slate-800 bg-white dark:bg-slate-900 shadow-tarjeta px-5 py-4 flex items-center gap-x-6 gap-y-2 flex-wrap" data-testid="margen-proyectado">
        <div>
          <p className="text-[11px] text-tinta-2 dark:text-slate-400">Margen proyectado del proyecto</p>
          <p className="text-[26px] font-semibold tracking-tight tabular-nums text-tinta dark:text-slate-50">{m == null ? '—' : pct(m)}</p>
        </div>
        <div className="flex-1 min-w-[240px] text-xs text-tinta-2 dark:text-slate-300 space-y-1">
          <p><Estado color={m == null ? GRIS : cumple ? VERDE : margenAprobado ? AMBAR : ROJO}>{m == null ? 'Sin datos para calcularlo' : cumple ? `Cumple el mínimo de ${panel.minimo} %` : margenAprobado ? `Bajo el mínimo de ${panel.minimo} %, aprobado aparte` : `Bajo el mínimo de ${panel.minimo} %: hay que aprobar el margen abajo, con motivo`}</Estado></p>
          <p>Lo elegido va a su precio de cotización y lo que falta por cotizar, a lo costeado.{panel.margen.fueraDelEscenario?.some(f => f.costo == null) ? ' Hay productos sin costo conocido.' : ''}</p>
        </div>
      </div>

      {panel.tarjetas.map(t => {
        const cot = t.cotizacion;
        const pendientes = t.items.filter(i => !i.compraRapida && !aprobado(i) && i.estadoLinea !== 'RECHAZADA').map(i => i.productoId);
        const rechazables = t.items.filter(i => !i.compraRapida && i.estadoLinea !== 'RECHAZADA').map(i => i.productoId);
        const rechazados = t.items.filter(i => i.estadoLinea === 'RECHAZADA').length;
        const sinSku = t.items.filter(i => !tieneSku(i)).length;
        const soloRapidas = t.items.every(i => i.compraRapida);
        const motivoNo = motivoNoEmitirPorCotizacion(t.items, { compraAprobada, margenEstado: panel.margenEstado, margen: panel.margen, minimo: panel.minimo });
        const envio = cot ? panel.envios.find(e => e.cotizacionId === cot.id) : undefined;
        const envioVigente = !!envio && Math.abs(envio.total - t.subtotal) <= 1 && envio.productos.length === t.items.length;
        const folio = t.yaCreada?.folio ?? t.yaCreada?.obumaCompraOcId ?? t.ocRealObuma?.folios.join(', ');
        const estado: [string, string] = folio ? [VERDE, `OC ${folio} emitida`]
          : rechazados ? [ROJO, `${rechazados} rechazado${rechazados === 1 ? '' : 's'}`]
          : pendientes.length ? (envioVigente ? [AMBAR, 'Esperando al jefe de ventas'] : [GRIS, envio ? 'Cambió desde que se envió' : 'Sin enviar a aprobación'])
          : t.items.some(i => !aprobado(i)) ? [AMBAR, 'Compra rápida sin aprobar']
          : sinSku ? [AMBAR, `Aprobada · falta${sinSku === 1 ? '' : 'n'} ${sinSku} SKU`]
          : motivoNo && cot ? [AMBAR, 'Aprobada · falta el margen'] : [TEAL, 'Lista para crear la orden'];
        return (
          <section key={`${t.clave}#${t.yaCreada?.obumaCompraOcId ?? ''}`} className="rounded-xl border border-linea dark:border-slate-800 bg-white dark:bg-slate-900 shadow-tarjeta overflow-hidden" data-testid={`cotizacion-bloque-${cot?.id ?? t.clave}`}>
            <header className="px-4 py-3.5 flex items-start gap-x-4 gap-y-2 flex-wrap">
              <div className="flex-1 min-w-[220px]">
                <h3 className="text-[15px] font-semibold tracking-tight text-tinta dark:text-slate-50">{cot ? `Cotización ${cot.numero} · ` : soloRapidas ? 'Compra rápida · ' : ''}{t.proveedorNombre}</h3>
                <p className="mt-0.5 text-xs text-tinta-2 dark:text-slate-400">
                  {t.items.length} producto{t.items.length === 1 ? '' : 's'} · <b className="font-semibold tabular-nums text-tinta dark:text-slate-100">{clp(t.subtotal)}</b> neto
                  {cot?.flete ? ` · flete aparte ${clp(cot.flete)}` : ''}{cot?.moneda ? ` · cotizada en ${cot.moneda}` : ''}
                  {envioVigente && !folio ? ` · enviada por ${envio!.porNombre ?? 'el encargado'} el ${envio!.at.slice(8, 10)}-${envio!.at.slice(5, 7)} ${envio!.at.slice(11)}` : ''}
                </p>
              </div>
              <span className="text-xs font-medium text-tinta dark:text-slate-200"><Estado color={estado[0]}>{estado[1]}</Estado></span>
            </header>
            <div className="overflow-x-auto border-t border-linea dark:border-slate-800">
              <table className="w-full text-xs min-w-[640px]">
                <thead>
                  <tr className="text-left text-[11px] text-tinta-2 dark:text-slate-400 border-b border-linea dark:border-slate-800">
                    <th className="px-4 py-2 font-medium">Producto</th>
                    <th className="px-2 py-2 font-medium text-right">Cant.</th>
                    <th className="px-2 py-2 font-medium text-right">Precio neto c/u</th>
                    <th className="px-2 py-2 font-medium text-right">Subtotal</th>
                    <th className="px-2 py-2 font-medium">Aprobación</th>
                    <th className="px-4 py-2 font-medium">SKU</th>
                  </tr>
                </thead>
                <tbody>
                  {t.items.map(i => {
                    const d = linea.get(i.productoId);
                    return (
                      <tr key={i.productoId} className="border-b border-linea dark:border-slate-800 last:border-0 align-top">
                        <td className="px-4 py-2.5 text-tinta dark:text-slate-100 max-w-[260px]">
                          <span className="font-medium" title={i.descripcion}>{i.descripcion.split(' - ')[0]}</span>
                          {i.estadoLinea === 'RECHAZADA' && d?.comentario && <span className="block mt-0.5 text-urgente">Rechazado: {d.comentario}</span>}
                          {d?.estado === 'CORREGIDA' && <span className="block mt-0.5 text-alerta">Corregido por {d.corregidoPorNombre ?? 'el encargado'}: {d.notaCorreccion}</span>}
                        </td>
                        <td className="px-2 py-2.5 text-right tabular-nums">{i.cantidad.toLocaleString('es-CL')}</td>
                        <td className="px-2 py-2.5 text-right tabular-nums">{clp(i.precioUnitario)}</td>
                        <td className="px-2 py-2.5 text-right tabular-nums font-semibold">{clp(i.subtotal)}</td>
                        <td className="px-2 py-2.5">
                          <span className="text-tinta dark:text-slate-200">
                            <Estado color={i.estadoLinea === 'RECHAZADA' ? ROJO : aprobado(i) ? VERDE : AMBAR}>{i.estadoLinea === 'RECHAZADA' ? 'Rechazado' : aprobado(i) ? (i.compraRapida ? 'Compra rápida' : 'Aprobado') : d?.estado === 'CORREGIDA' ? 'Por revisar' : 'Sin aprobar'}</Estado>
                          </span>
                          {panel.esJefeDeVentas && !folio && !i.compraRapida && panel.tablaOk && (
                            <span className="mt-1 flex gap-3">
                              {!aprobado(i) && <button type="button" className={enlace} disabled={!!guardando} onClick={() => void decidir(t.clave, [i.productoId], 'APROBAR')}>Aprobar</button>}
                              {i.estadoLinea !== 'RECHAZADA' && <button type="button" className={enlace} disabled={!!guardando} onClick={() => { setRechazo({ clave: t.clave, ids: [i.productoId] }); setMotivo(''); }}>Rechazar</button>}
                              {d && d.estado !== 'CORREGIDA' && <button type="button" className={enlace} disabled={!!guardando} onClick={() => void decidir(t.clave, [i.productoId], 'QUITAR')}>Deshacer</button>}
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-2.5 whitespace-nowrap">
                          {tieneSku(i) ? <span className="tabular-nums text-tinta dark:text-slate-200">{i.obumaCodigoComercial ?? i.obumaProductoId}</span>
                            : aprobado(i) && puedeOperar ? <button type="button" className={enlace} onClick={() => onCrearSku(i.productoId)}>Crear SKU</button>
                            : <span className="text-tinta-3">—</span>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {!folio && (
              <footer className="px-4 py-3 border-t border-linea dark:border-slate-800">
                {rechazo?.clave === t.clave ? (
                  <div className="space-y-2">
                    <label className="block text-[13px] font-medium text-tinta dark:text-slate-100" htmlFor={`motivo-${t.clave}`}>Motivo del rechazo ({rechazo.ids.length} producto{rechazo.ids.length === 1 ? '' : 's'})</label>
                    <input id={`motivo-${t.clave}`} value={motivo} onChange={e => setMotivo(e.target.value)} autoFocus
                      className="w-full h-9 rounded-lg border border-linea bg-white dark:bg-slate-900 dark:border-slate-700 px-3 text-sm outline-none focus:ring-2 focus:ring-marca/60" />
                    <div className="flex justify-end gap-2">
                      <Boton tamano="sm" variante="fantasma" onClick={() => setRechazo(null)}>Cancelar</Boton>
                      <Boton tamano="sm" variante="peligro" disabled={!motivo.trim() || !!guardando} onClick={() => void decidir(t.clave, rechazo.ids, 'RECHAZAR', motivo)}>Rechazar</Boton>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-center gap-x-4 gap-y-2 flex-wrap">
                    <p className="flex-1 min-w-[220px] text-xs text-tinta-2 dark:text-slate-400">
                      {soloRapidas ? 'Las compras rápidas se aprueban agrupando por proveedor.'
                        : motivoNo ?? (sinSku ? `Crea el SKU que falta (${sinSku}) y ya puedes emitir su orden.` : 'Todo listo: crea su orden de compra.')}
                      {rechazados > 0 && puedeOperar ? ' Para avisar que lo corregiste, agrupa por proveedor.' : ''}
                    </p>
                    <div className="flex justify-end gap-2 flex-wrap">
                      {puedeOperar && cot && pendientes.length > 0 && (
                        <Boton tamano="sm" variante={panel.esJefeDeVentas ? 'secundario' : 'primario'} disabled={!!guardando}
                          onClick={() => void llamar(t.clave, `/api/compras/${negocioId}/aprobaciones/cotizaciones`, 'POST', { cotizacionId: cot.id }, 'Enviada al jefe de ventas')}>
                          {envio ? 'Volver a mandar a aprobar' : 'Mandar a aprobar'}
                        </Boton>
                      )}
                      {panel.esJefeDeVentas && cot && rechazables.length > 0 && <Boton tamano="sm" variante="fantasma" disabled={!!guardando || !panel.tablaOk} onClick={() => { setRechazo({ clave: t.clave, ids: rechazables }); setMotivo(''); }}>Rechazar la cotización</Boton>}
                      {panel.esJefeDeVentas && cot && pendientes.length > 0 && <Boton tamano="sm" variante="primario" disabled={!!guardando || !panel.tablaOk} onClick={() => void decidir(t.clave, pendientes, 'APROBAR')}>Aprobar {pendientes.length === 1 ? 'el producto' : `los ${pendientes.length} productos`}</Boton>}
                      {puedeOperar && cot && !motivoNo && !sinSku && <Boton tamano="sm" variante="primario" onClick={() => irAFase('compra')}>Ir a crear la orden</Boton>}
                    </div>
                  </div>
                )}
              </footer>
            )}
          </section>
        );
      })}
    </div>
  );
}
