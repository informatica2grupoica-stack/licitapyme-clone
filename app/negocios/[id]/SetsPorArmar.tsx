'use client';
// «¿Armar el set?» — la cotización cobra por set y el producto se pide por unidad. Muestra las cuentas y las opciones; nada se convierte solo.
import { useState } from 'react';
import { Boton } from '@/app/components/ui/kit/Boton';
import { useToast } from '@/app/components/ui/toast';
import { calcularSet, preguntasDeSet, type CotizacionParaSet, type ProductoParaSet, type ModoSet, type PreguntaSet } from '@/app/lib/compras-sets-core';

const clp = (n: number) => '$' + n.toLocaleString('es-CL', { maximumFractionDigits: 2 });

interface Props {
  negocioId: number; productos: ProductoParaSet[]; cotizaciones: CotizacionParaSet[]; onCambio: () => Promise<void> | void;
}

export function SetsPorArmar({ negocioId, productos, cotizaciones, onCambio }: Props) {
  const toast = useToast();
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [manual, setManual] = useState({ clave: '', unidades: '' });
  const preguntas = preguntasDeSet(productos, cotizaciones);
  const nombre = new Map(productos.map(p => [p.id, p]));
  const respondidos = cotizaciones.flatMap(c => c.items.filter(i => i.set).map(i => ({ c, i, s: i.set!, p: nombre.get(i.productoId) })));
  // Para armar a mano cuando la lectura no reconoció el set: cualquier precio con producto que no tenga respuesta.
  const sinRespuesta = cotizaciones.flatMap(c => c.items.filter(i => !i.set && Number(i.precioBase) > 0).map(i => ({ clave: `${c.id}:${i.productoId}`, c, i, p: nombre.get(i.productoId) })));

  async function enviar(method: 'PUT' | 'DELETE', cotizacionId: number, productoId: number, cuerpo: { unidadesPorSet?: number; modo?: ModoSet } = {}) {
    setOcupado(`${cotizacionId}:${productoId}`);
    try {
      const r = await fetch(`/api/compras/${negocioId}/cotizaciones/${cotizacionId}/set`, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ productoId, ...cuerpo }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.success) throw new Error(d.error || 'No se pudo guardar.');
      setManual({ clave: '', unidades: '' });
      await onCambio();
    } catch (e: any) { toast.error('No se pudo guardar el set', e.message); }
    finally { setOcupado(null); }
  }

  const opciones = (q: Pick<PreguntaSet, 'cotizacionId' | 'productoId' | 'precioSet' | 'unidadesPorSet' | 'cantidadPedida'>) => {
    const k = calcularSet(q.precioSet, q.unidadesPorSet, q.cantidadPedida);
    const bloqueado = ocupado != null;
    const responder = (modo: ModoSet) => enviar('PUT', q.cotizacionId, q.productoId, { unidadesPorSet: q.unidadesPorSet, modo });
    return (
      <div className="mt-2">
        <p className="text-xs text-tinta-2">
          Al proveedor: <b className="text-tinta">{k.sets} sets</b> de {q.unidadesPorSet} = {k.piezas} piezas ({clp(q.precioSet * k.sets)} al precio del set).
          {k.sobran > 0 && ` Sobran ${k.sobran}.`}
        </p>
        <div className="mt-2 flex flex-wrap gap-2">
          <Boton tamano="sm" disabled={bloqueado} onClick={() => responder('sobrante')}>Armar con sobrante: {clp(k.conSobrante)} c/u</Boton>
          {k.sobran > 0 && <Boton tamano="sm" variante="secundario" disabled={bloqueado} onClick={() => responder('pieza')}>Armar por pieza: {clp(k.porPieza)} c/u</Boton>}
          <Boton tamano="sm" variante="fantasma" disabled={bloqueado} onClick={() => responder('no')}>No es set, dejar {clp(q.precioSet)}</Boton>
        </div>
      </div>
    );
  };

  if (!preguntas.length && !respondidos.length && !sinRespuesta.length) return null;
  const elegido = sinRespuesta.find(x => x.clave === manual.clave);
  const unidadesManual = Number(manual.unidades);
  const campo = 'rounded-lg border border-linea bg-white px-2 py-1.5 text-xs text-tinta dark:bg-slate-900 dark:border-slate-800';

  return (
    <section className="mb-3 rounded-xl border border-linea bg-white px-4 py-3.5 shadow-tarjeta dark:bg-slate-900 dark:border-slate-800">
      <h3 className="text-[15px] font-semibold tracking-tight text-tinta">
        Precios por set {preguntas.length > 0 && <span className="text-xs font-semibold tabular-nums text-alerta">{preguntas.length} por responder</span>}
      </h3>

      {preguntas.map(q => (
        <div key={`${q.cotizacionId}:${q.productoId}`} className="mt-3 border-t border-linea pt-3 dark:border-slate-800">
          <p className="text-sm text-tinta">¿Armar el set de {q.unidadesPorSet} en <b>{q.producto}</b>? Piden {q.cantidadPedida}.</p>
          <p className="text-xs text-tinta-3">{q.proveedor} · «{q.lineaDescripcion}» a {clp(q.precioSet)}</p>
          {q.mismaLineaEn.length > 0 && <p className="mt-1 text-xs text-urgente">Este mismo precio está también en «{q.mismaLineaEn.join('», «')}». Revisa que la línea sea la de este producto antes de armar.</p>}
          {q.soloEmbalaje && <p className="mt-1 text-xs text-alerta">«Unidades por caja» puede ser solo el embalaje. Si el precio ya es por unidad, elige «No es set».</p>}
          {q.setsCotizados != null && q.setsCotizados * q.unidadesPorSet < q.cantidadPedida && (
            <p className="mt-1 text-xs text-urgente">Cotizan {q.setsCotizados} sets = {q.setsCotizados * q.unidadesPorSet} piezas y piden {q.cantidadPedida}: faltan {calcularSet(q.precioSet, q.unidadesPorSet, q.cantidadPedida).sets - q.setsCotizados} sets.</p>
          )}
          {opciones(q)}
        </div>
      ))}

      {respondidos.map(({ c, i, s, p }) => {
        const k = calcularSet(s.precioSet, s.unidadesPorSet, Number(p?.cantidad) || 1);
        const cambioCantidad = s.modo === 'sobrante' && Math.abs(Number(i.precioBase) - k.conSobrante) > 0.01;
        return (
          <div key={`${c.id}:${i.productoId}`} className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-linea pt-3 dark:border-slate-800">
            <p className="text-xs text-tinta-2">
              <b className="text-tinta">{p?.descripcion}</b> · {c.proveedorNombre} · {s.modo === 'no'
                ? `no es set (${clp(s.precioSet)})`
                : `set de ${s.unidadesPorSet} a ${clp(s.precioSet)} → ${clp(Number(i.precioBase))} c/u ${s.modo === 'pieza' ? '(por pieza)' : '(con sobrante)'} · pedir ${k.sets} sets`}
              {cambioCantidad && <span className="text-urgente"> · cambió la cantidad pedida: deshaz y vuelve a armar</span>}
            </p>
            <Boton tamano="sm" variante="fantasma" disabled={ocupado != null} onClick={() => enviar('DELETE', c.id, i.productoId)}>Deshacer</Boton>
          </div>
        );
      })}

      {sinRespuesta.length > 0 && (
        <details className="mt-3 border-t border-linea pt-3 dark:border-slate-800">
          <summary className="cursor-pointer text-xs text-tinta-2">Armar un set a mano (si no te lo pregunté)</summary>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <select aria-label="Precio que viene por set" className={`${campo} max-w-full`} value={manual.clave} onChange={e => setManual(m => ({ ...m, clave: e.target.value }))}>
              <option value="">Elige producto y cotización…</option>
              {sinRespuesta.map(x => <option key={x.clave} value={x.clave}>{x.p?.descripcion} · {x.c.proveedorNombre} · {clp(Number(x.i.precioBase))}</option>)}
            </select>
            <input aria-label="Piezas que trae cada set" className={`${campo} w-32`} inputMode="numeric" placeholder="Piezas por set" value={manual.unidades} onChange={e => setManual(m => ({ ...m, unidades: e.target.value.replace(/\D/g, '') }))} />
          </div>
          {elegido && unidadesManual >= 2 && opciones({ cotizacionId: elegido.c.id, productoId: elegido.i.productoId, precioSet: Number(elegido.i.precioBase), unidadesPorSet: unidadesManual, cantidadPedida: Number(elegido.p?.cantidad) || 1 })}
        </details>
      )}
    </section>
  );
}
