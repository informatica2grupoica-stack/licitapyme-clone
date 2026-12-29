'use client';

// «Tus cotizaciones» del asistente (dueño, 28-dic-2026): precio, ficha y veredicto de cada una, elegir con un clic y llevar su precio al costeo.
// Elegir no es aprobar. El costeo se guarda con su misma ruta de siempre: permisos, versión e historial no cambian.
import { useState } from 'react';
import { IconChevronDown, IconLoader2 } from '@tabler/icons-react';
import { Boton } from '@/app/components/ui/kit/Boton';
import { Estado } from '@/app/components/ui/kit/Tarjeta';
import { useConfirm } from '@/app/components/ui/confirm';
import { useToast } from '@/app/components/ui/toast';
import { conPrecioDeCotizacion } from '@/app/lib/costeo-editor-fusion';
import type { CotizacionPaso, ItemPaso } from '@/app/lib/asistente-licitacion-core';

/** Se eligió una cotización desde el asistente: el Auditor, si está abierto, vuelve a leer. */
export const AUDITOR_CAMBIO = 'lk:auditor-cambio';
/** % sobre la venta. El mismo piso que usa el Auditor (PARAMS.margenMinimo). */
const MARGEN_MINIMO = 20;

export const plata = (n: number) => `$${Math.round(n).toLocaleString('es-CL')}`;
const pct = (n: number) => `${n.toLocaleString('es-CL')} %`;

function veredicto(c: CotizacionPaso): [string, string] {
  if (c.plazo) return ['#dc2626', 'Pasa el plazo máximo'];
  const lista: [string, string] = c.sinPlazo ? ['#d97706', 'Falta confirmar el plazo'] : ['#059669', 'Cumple todo'];
  if (!c.ficha && c.total !== null && !c.noCumple && !c.falta) return lista;
  if (!c.ficha) return ['#d97706', 'Falta su ficha'];
  if (c.total === null) return ['#94a3b8', 'Sin comparar'];
  if (c.noCumple) return ['#dc2626', `No cumple ${c.noCumple}${c.falta ? ` · faltan ${c.falta} datos` : ''}`];
  return c.falta ? ['#d97706', c.falta === 1 ? 'Falta 1 dato' : `Faltan ${c.falta} datos`] : lista;
}

export async function pedir(url: string, method = 'GET', cuerpo?: unknown) {
  const r = await fetch(url, cuerpo === undefined ? { method } : { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || d.success === false) throw new Error(d.error || 'No se pudo completar.');
  return d;
}

export function CotizacionesAsistente({ negocioId, items, conteo, onCambio }: { negocioId: string; items: ItemPaso[]; /** Hay más productos que los que se muestran. */ conteo?: string; onCambio: () => void }) {
  const confirmar = useConfirm();
  const toast = useToast();
  const [abierto, setAbierto] = useState(true);
  const [ocupado, setOcupado] = useState<number | null>(null);
  const total = items.reduce((s, i) => s + i.cotizaciones.length, 0);

  const hacer = async (id: number, tarea: () => Promise<void>) => {
    setOcupado(id);
    try { await tarea(); onCambio(); }
    catch (e) { toast.error('No se pudo completar', e instanceof Error ? e.message : undefined); }
    finally { setOcupado(null); }
  };
  const elegir = (c: CotizacionPaso) => hacer(c.id, async () => {
    await pedir(`/api/negocios/${negocioId}/auditor`, 'POST', { accion: 'elegir_opcion', opcionId: c.id, elegir: true });
    window.dispatchEvent(new Event(AUDITOR_CAMBIO));
    toast.success(`Vas con ${c.proveedor}`, 'Elegir no es aprobar: puedes cambiarla.');
  });
  const llevarAlCosteo = async (i: ItemPaso, c: CotizacionPaso) => {
    if (c.neto == null || !c.alCosteo) return;
    const ok = await confirmar({
      titulo: '¿Llevar este precio al costeo?', confirmarLabel: 'Llevar al costeo',
      mensaje: `${i.producto}. Se guarda una versión nueva del costeo con el precio de ${c.proveedor}.`,
      lista: [
        `Costo: ${i.costeo != null ? `de ${plata(i.costeo)} a ` : ''}${plata(c.neto)} neto`,
        `Precio de venta: ${plata(c.alCosteo.venta)} neto`,
        ...(c.alCosteo.margen != null ? [`Margen: ${pct(c.alCosteo.margen)}`] : []),
        ...(c.alCosteo.pasaPresupuesto ? ['Ojo: con este precio la oferta pasa el presupuesto'] : []),
      ],
    });
    if (!ok) return;
    await hacer(c.id, async () => {
      const url = `/api/negocios/${negocioId}/comercial/costeo-editor`;
      const d = await pedir(url);
      if (!d.estado || d.congelado) throw new Error(d.congelado ? 'Tu usuario no puede cambiar este costeo, o el negocio ya se postuló.' : 'Este negocio todavía no tiene costeo.');
      const nuevo = conPrecioDeCotizacion(d.estado, i.filaId, c.neto!, `Cotización de ${c.proveedor}`.slice(0, 200));
      if (!nuevo) throw new Error('Ese producto ya no está en el costeo.');
      await pedir(url, 'PUT', { ...nuevo, base: d.estado, baseActualizadoAt: d.actualizadoAt });
      window.dispatchEvent(new CustomEvent('costeo-guardado', { detail: { negocioId: Number(negocioId) } }));
      window.dispatchEvent(new Event(AUDITOR_CAMBIO));
      toast.success('Precio en el costeo', `${plata(c.neto!)} neto, de ${c.proveedor}.`);
    });
  };

  if (!total) return null;
  return (
    <section className="shrink-0 border-b border-linea dark:border-slate-800" aria-label="Tus cotizaciones">
      <button type="button" onClick={() => setAbierto(a => !a)} aria-expanded={abierto}
        className="flex w-full items-center gap-2 px-5 py-3 text-left text-[13px] font-semibold text-tinta focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-marca/60 dark:text-slate-50">
        <span className="flex-1">Tus cotizaciones <span className="font-normal text-tinta-2 dark:text-slate-300">· {items.reduce((s, i) => s + i.cotizaciones.filter(c => c.ficha).length, 0)} de {total} con ficha</span></span>
        <IconChevronDown size={16} stroke={1.75} className={`text-slate-400 transition-transform duration-150 ${abierto ? 'rotate-180' : ''}`} />
      </button>
      {abierto && (
        <div className="max-h-[34vh] overflow-y-auto px-5 pb-3">
          {conteo && <p className="pb-1 text-xs leading-relaxed text-tinta-2 dark:text-slate-300">{conteo} Aquí van los {items.length} primeros; el resto está en el Auditor.</p>}
          {items.map(i => (
            <div key={i.filaId} className="mb-1">
              {items.length > 1 && <p className="truncate pt-1 text-xs font-medium text-tinta-2 dark:text-slate-300" title={i.producto}>Ítem {i.item} · {i.producto}</p>}
              <ul className="divide-y divide-linea dark:divide-slate-800">
                {i.cotizaciones.map(c => {
                  const [color, texto] = veredicto(c);
                  const bajo = c.margen != null && c.margen < MARGEN_MINIMO;
                  return (
                    <li key={c.id} className="py-2.5">
                      <div className="flex items-center gap-3">
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-[13px] font-semibold text-tinta dark:text-slate-50" title={c.proveedor}>{c.proveedor}</p>
                          <p className="text-xs text-tinta-2 dark:text-slate-300" title={c.plazo ?? undefined}><Estado color={color}>{texto}</Estado></p>
                        </div>
                        <div className="text-right tabular-nums">
                          <p className="text-[13px] font-semibold text-tinta dark:text-slate-50">{c.neto != null ? <>{plata(c.neto)} <span className="font-normal">neto</span></> : 'Sin precio'}</p>
                          {c.margen != null && <p className={`text-xs ${bajo ? 'font-medium text-urgente' : 'text-tinta-2 dark:text-slate-300'}`}>margen {pct(c.margen)}</p>}
                        </div>
                        <div className="flex w-[84px] justify-end">
                          {ocupado === c.id ? <IconLoader2 size={16} className="animate-spin text-slate-400" />
                            : c.elegida ? <span className="text-[13px] font-semibold text-marca dark:text-teal-300">Elegida</span>
                            : <Boton tamano="sm" disabled={ocupado != null} onClick={() => elegir(c)}>Usar esta</Boton>}
                        </div>
                      </div>
                      {c.elegida && c.alCosteo && c.neto != null && (
                        <div className="mt-2">
                          <p className="text-[13px] leading-relaxed text-tinta-2 dark:text-slate-300">
                            El costeo tiene {i.costeo != null ? `${plata(i.costeo)} neto` : 'otro precio'}. Con esta cotización venderías a <span className="font-semibold text-tinta dark:text-slate-50">{plata(c.alCosteo.venta)} neto</span>
                            {c.alCosteo.margen != null && <> y el margen quedaría en <span className="font-semibold text-tinta dark:text-slate-50">{pct(c.alCosteo.margen)}</span></>}.
                            {c.alCosteo.pasaPresupuesto && <span className="font-medium text-urgente"> Ojo: así la oferta pasa el presupuesto.</span>}
                          </p>
                          <Boton tamano="sm" variante="primario" className="mt-2" disabled={ocupado != null} onClick={() => llevarAlCosteo(i, c)}>Llevar este precio al costeo</Boton>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
