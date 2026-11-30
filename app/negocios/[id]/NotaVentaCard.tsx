'use client';

// Nota de venta de Logística (Compras y admin). Fase 1: se arma y se guarda en LICITANK; todavía NO se envía a Obuma.
// El borrador sale de los productos del negocio (lo adjudicado, con su SKU y precio de venta) y del comprador de la OC de Mercado Público.
// Se corrigen cantidades, se quitan líneas, se ajusta el despacho y los bultos; lo que falta se marca antes de poder enviarla.
import { useCallback, useEffect, useState } from 'react';
import { useToast } from '@/app/components/ui/toast';
import { useConfirm } from '@/app/components/ui/confirm';
import { Modal } from '@/app/components/ui/Modal';
import { Boton } from '@/app/components/ui/kit/Boton';
import { Vacio } from '@/app/components/ui/kit/Estructura';
import { MiniaturaDoc } from './MiniaturaDoc';
import { AgregarProductosNota } from './AgregarProductosNota';
import { IconLoader2 as Loader2, IconFileInvoice as IconoNota, IconX as Quitar } from '@tabler/icons-react';
import { totalesNota } from '@/app/lib/compras-nota-venta-core';

interface Linea { productoId: number | null; sku: string; nombre: string; cantidad: number; precioNeto: number }
interface Nota {
  id: number; estado: 'BORRADOR' | 'EMITIDA' | 'ANULADA'; clienteRut: string; clienteRazonSocial: string; clienteDireccion: string; direccionDespacho: string;
  observacion: string; bultos: number; obumaFolio: string | null; lineas: Linea[]; neto: number; iva: number; total: number; faltan: string[]; creadoPorNombre: string | null; creadaAt: string; actualizadaAt: string;
}

const mensaje = (e: unknown) => (e instanceof Error ? e.message : 'Error desconocido');
const clp = (n: number) => '$' + Math.round(n).toLocaleString('es-CL');
const ENTRADA = 'h-9 w-full rounded-lg border bg-white px-3 text-sm text-tinta outline-none focus:ring-2 focus:ring-marca/60 dark:bg-slate-900 dark:text-slate-100';
const ROTULO = 'block mb-1 text-[13px] font-medium text-tinta dark:text-slate-200';
const SUAVE = 'text-tinta-2 dark:text-slate-400';
const PUNTO: Record<Nota['estado'], { texto: string; punto: string }> = {
  BORRADOR: { texto: 'Borrador', punto: 'bg-alerta' }, EMITIDA: { texto: 'Emitida en Obuma', punto: 'bg-exito' }, ANULADA: { texto: 'Anulada', punto: 'bg-slate-400' },
};

function Campo({ label, value, onChange, ancho = '', opcional = false }: { label: string; value: string; onChange: (v: string) => void; ancho?: string; opcional?: boolean }) {
  return (
    <label className={`block min-w-0 ${ancho}`}>
      <span className={ROTULO}>{label}{opcional && <span className={`font-normal ${SUAVE}`}> (opcional)</span>}</span>
      <input value={value} onChange={e => onChange(e.target.value)} className={`${ENTRADA} ${value.trim() || opcional ? 'border-linea dark:border-slate-700' : 'border-amber-400'}`} />
    </label>
  );
}

export function NotaVentaCard({ negocioId, puedeOperar }: { negocioId: number; puedeOperar: boolean }) {
  const toast = useToast();
  const confirmar = useConfirm();
  const [notas, setNotas] = useState<Nota[] | null>(null);
  const [error, setError] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const [edit, setEdit] = useState<Nota | null>(null);
  const url = `/api/compras/${negocioId}/nota-venta`;

  const cargar = useCallback(async () => {
    try {
      const r = await fetch(url, { cache: 'no-store' });
      const d: { notas?: Nota[]; error?: string } = await r.json();
      if (!r.ok) throw new Error(d.error || 'No se pudieron cargar las notas.');
      setNotas(d.notas ?? []); setError('');
    } catch (e) { setError(mensaje(e)); }
  }, [url]);
  useEffect(() => { cargar(); }, [cargar]);

  async function llamar(metodo: 'POST' | 'PUT' | 'DELETE', cuerpo?: unknown, query = ''): Promise<{ nota?: Nota; notas?: Nota[]; error?: string }> {
    const r = await fetch(url + query, { method: metodo, headers: { 'Content-Type': 'application/json' }, body: cuerpo ? JSON.stringify(cuerpo) : undefined });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || 'No se pudo completar la acción.');
    return d;
  }

  async function crear() {
    setOcupado(true);
    // Si ya hay un borrador, el servidor devuelve ese mismo (no se repiten).
    const yaHabia = !!notas?.some(n => n.estado === 'BORRADOR');
    try { const d = await llamar('POST'); await cargar(); setEdit(d.nota ?? null); toast.success(yaHabia ? 'Ya tenías un borrador' : 'Borrador creado', yaHabia ? 'Se abre ese mismo.' : 'Revisa las líneas y el despacho.'); }
    catch (e) { toast.error('No se pudo crear la nota de venta', mensaje(e)); }
    finally { setOcupado(false); }
  }

  async function guardar() {
    if (!edit) return;
    setOcupado(true);
    try {
      const d = await llamar('PUT', { notaId: edit.id, datos: { ...edit }, lineas: edit.lineas });
      setEdit(d.nota ?? null); await cargar(); toast.success('Cambios guardados');
    } catch (e) { toast.error('No se pudo guardar', mensaje(e)); }
    finally { setOcupado(false); }
  }

  async function eliminar(n: Nota) {
    if (!(await confirmar({ titulo: '¿Eliminar el borrador?', mensaje: 'Aún no existe en Obuma, así que se borra por completo.', confirmarLabel: 'Eliminar', peligro: true }))) return;
    setOcupado(true);
    try { await llamar('DELETE', undefined, `?notaId=${n.id}`); setEdit(null); await cargar(); toast.success('Borrador eliminado'); }
    catch (e) { toast.error('No se pudo eliminar', mensaje(e)); }
    finally { setOcupado(false); }
  }

  const cambiar = (c: Partial<Nota>) => setEdit(e => (e ? { ...e, ...c } : e));
  const cambiarLinea = (i: number, c: Partial<Linea>) => setEdit(e => (e ? { ...e, lineas: e.lineas.map((l, j) => (j === i ? { ...l, ...c } : l)) } : e));
  // Agregar desde el selector: si el SKU ya está en la nota se suma la cantidad.
  const agregarProducto = (p: { sku: string; nombre: string; cantidad: number; precioNeto: number }) => setEdit(e => {
    if (!e) return e;
    const i = e.lineas.findIndex(l => l.sku === p.sku);
    return { ...e, lineas: i < 0 ? [...e.lineas, { productoId: null, ...p }] : e.lineas.map((l, j) => (j === i ? { ...l, cantidad: Math.round((l.cantidad + p.cantidad) * 1000) / 1000 } : l)) };
  });
  const vacias = edit?.lineas.filter(l => !l.sku && !(l.precioNeto > 0)).length ?? 0;
  const girador = ocupado ?<Loader2 size={16} className="animate-spin" /> : undefined;
  const editable = edit?.estado === 'BORRADOR' && puedeOperar;
  const tot = edit ? totalesNota(edit.lineas) : null;

  return (
    <section className="rounded-xl border border-linea bg-white p-4 space-y-3 shadow-tarjeta dark:bg-slate-900 dark:border-slate-800">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div className="min-w-0">
          <h3 className="flex items-center gap-2 text-[15px] font-semibold text-tinta dark:text-slate-100"><IconoNota size={18} stroke={1.75} className="text-slate-400" />Nota de venta</h3>
          <p className={`mt-1 text-xs ${SUAVE}`}>Se arma con los productos del negocio y el precio de venta. Por ahora queda guardada en LICITANK: aún no se envía a Obuma.</p>
        </div>
        {puedeOperar && <Boton variante="primario" onClick={crear} disabled={ocupado} icono={girador} data-testid="crear-nota-venta">Crear nota de venta</Boton>}
      </div>

      {error && <p className="text-xs text-urgente">{error}</p>}
      {!notas && !error && <div className="h-12 rounded-lg bg-slate-100 dark:bg-slate-800" />}
      {notas && notas.length === 0 && <Vacio titulo="Aún no hay notas de venta" texto={puedeOperar ? 'Crea una para armar el despacho de este negocio.' : 'Quien opera Compras puede crearla.'} />}
      {notas && notas.length > 0 && (
        <ul className="divide-y divide-linea dark:divide-slate-800">
          {notas.map(n => (
            <li key={n.id} className="flex items-center gap-4 py-2">
              {/* actualizadaAt en la dirección: al guardar cambios la miniatura se vuelve a pedir. */}
              <MiniaturaDoc src={`${url}?pdf=${n.id}&v=${encodeURIComponent(n.actualizadaAt)}`} ancho={96} titulo={n.obumaFolio ? `Nota ${n.obumaFolio}` : PUNTO[n.estado].texto}
                onAbrir={() => window.open(`${url}?pdf=${n.id}`, '_blank', 'noopener')} />
              <button type="button" onClick={() => setEdit(n)} className="flex min-w-0 flex-1 items-center justify-between gap-3 py-2.5 text-left hover:bg-slate-50 dark:hover:bg-white/[0.04] rounded-lg px-2 -mx-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-marca/60">
                <span className="min-w-0">
                  <span className="block text-sm font-medium text-tinta dark:text-slate-100 truncate">{n.clienteRazonSocial || 'Cliente sin completar'}</span>
                  <span className={`block text-xs ${SUAVE}`}>{n.lineas.length} línea(s) · {n.bultos} bulto(s){n.obumaFolio ? ` · folio ${n.obumaFolio}` : ''}</span>
                </span>
                <span className="flex items-center gap-4 shrink-0">
                  <span className="flex items-center gap-1.5 text-xs text-tinta-2 dark:text-slate-300"><span className={`h-1.5 w-1.5 rounded-full ${PUNTO[n.estado].punto}`} />{PUNTO[n.estado].texto}</span>
                  <span className="text-sm font-semibold tabular-nums text-tinta dark:text-slate-100">{clp(n.total)}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}

      <Modal open={!!edit} onClose={() => !ocupado && setEdit(null)} sinCerrar={ocupado} size="lg" title="Nota de venta"
        subtitle={edit ? (edit.estado === 'BORRADOR' ? 'Borrador · aún no se envía a Obuma' : PUNTO[edit.estado].texto) : undefined}
        footer={edit && (
          <div className="flex w-full items-center justify-between gap-2">
            <div>{editable && <Boton variante="peligro" onClick={() => eliminar(edit)} disabled={ocupado}>Eliminar borrador</Boton>}</div>
            <div className="flex gap-2">
              <Boton onClick={() => setEdit(null)} disabled={ocupado}>Cerrar</Boton>
              {editable && <Boton variante="primario" onClick={guardar} disabled={ocupado} icono={girador}>{ocupado ? 'Guardando…' : 'Guardar cambios'}</Boton>}
            </div>
          </div>
        )}>
        {edit && tot && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Campo label="RUT del cliente" value={edit.clienteRut} onChange={v => cambiar({ clienteRut: v })} />
              <Campo label="Razón social" value={edit.clienteRazonSocial} onChange={v => cambiar({ clienteRazonSocial: v })} />
              <Campo label="Dirección del cliente" value={edit.clienteDireccion} onChange={v => cambiar({ clienteDireccion: v })} opcional />
              <Campo label="Dirección de despacho" value={edit.direccionDespacho} onChange={v => cambiar({ direccionDespacho: v })} />
              <label className="block min-w-0">
                <span className={ROTULO}>Bultos</span>
                <input type="number" min={1} max={500} value={edit.bultos} onChange={e => cambiar({ bultos: Math.round(Number(e.target.value)) || 1 })} className={`${ENTRADA} border-linea dark:border-slate-700`} />
              </label>
              <Campo label="Observación" value={edit.observacion} onChange={v => cambiar({ observacion: v })} opcional />
            </div>

            <div className="border-t border-linea dark:border-slate-800 pt-3">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead><tr className={`text-left text-[11px] ${SUAVE}`}>
                    <th className="py-1.5 pr-2 font-medium">SKU</th><th className="py-1.5 pr-2 font-medium">Producto</th>
                    <th className="py-1.5 pr-2 text-right font-medium">Cantidad</th><th className="py-1.5 pr-2 text-right font-medium">Precio neto</th>
                    <th className="py-1.5 text-right font-medium">Subtotal</th><th className="w-8" />
                  </tr></thead>
                  <tbody>
                    {edit.lineas.map((l, i) => (
                      <tr key={i} className="h-11 border-b border-linea dark:border-slate-800">
                        <td className="pr-2 font-mono text-xs">{l.sku || <span className="text-urgente">sin SKU</span>}</td>
                        <td className="pr-2 max-w-[18rem] truncate" title={l.nombre}>{l.nombre}</td>
                        <td className="pr-2 text-right">
                          {editable ? <input type="number" min={0} step="any" value={l.cantidad} onChange={e => cambiarLinea(i, { cantidad: Number(e.target.value) })} className={`${ENTRADA} h-8 w-20 text-right tabular-nums border-linea dark:border-slate-700`} aria-label={`Cantidad de ${l.nombre}`} /> : <span className="tabular-nums">{l.cantidad}</span>}
                        </td>
                        <td className="pr-2 text-right tabular-nums">
                          {editable ? <input type="number" min={0} step={1} value={l.precioNeto || ''} placeholder="falta" onChange={e => cambiarLinea(i, { precioNeto: Math.max(0, Math.round(Number(e.target.value)) || 0) })} className={`${ENTRADA} !h-8 !w-28 text-right tabular-nums ${l.precioNeto > 0 ? 'border-linea dark:border-slate-700' : 'border-amber-400'}`} aria-label={`Precio neto de ${l.nombre}`} />
                            : l.precioNeto > 0 ? clp(l.precioNeto) : <span className="text-urgente">falta</span>}
                        </td>
                        <td className="text-right tabular-nums">{clp(Math.round(l.cantidad * l.precioNeto))}</td>
                        <td className="text-right">{editable && <button type="button" aria-label={`Quitar ${l.nombre}`} onClick={() => cambiar({ lineas: edit.lineas.filter((_, j) => j !== i) })} className="h-8 w-8 inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-urgente focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-marca/60"><Quitar size={16} stroke={1.75} /></button>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {!edit.lineas.length && <p className={`py-3 text-sm ${SUAVE}`}>La nota está vacía: agrega los productos de esta entrega más abajo.</p>}
              {editable && vacias > 0 && <div className="mt-2"><Boton tamano="sm" onClick={() => cambiar({ lineas: edit.lineas.filter(l => l.sku || l.precioNeto > 0) })}>Quitar las {vacias} líneas sin SKU ni precio</Boton></div>}
              <dl className="mt-3 ml-auto w-full max-w-xs space-y-1 text-sm">
                <div className="flex justify-between"><dt className={SUAVE}>Neto</dt><dd className="tabular-nums">{clp(tot.neto)}</dd></div>
                <div className="flex justify-between"><dt className={SUAVE}>IVA 19 %</dt><dd className="tabular-nums">{clp(tot.iva)}</dd></div>
                <div className="flex justify-between font-semibold text-tinta dark:text-slate-100"><dt>Total</dt><dd className="tabular-nums">{clp(tot.total)}</dd></div>
              </dl>
            </div>

            {editable && <AgregarProductosNota url={url} netoNota={tot.neto} enNota={new Map(edit.lineas.filter(l => l.sku).map(l => [l.sku, l.cantidad]))} onAgregar={agregarProducto} />}

            {edit.estado === 'BORRADOR' && edit.faltan.length > 0 && (
              <p className="text-xs text-alerta">Para poder enviarla falta: {edit.faltan.join(', ')}. (Se actualiza al guardar.)</p>
            )}
          </div>
        )}
      </Modal>
    </section>
  );
}
