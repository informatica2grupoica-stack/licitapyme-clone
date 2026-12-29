'use client';

// Paso «Cotizar» del asistente (dueño, 29-dic-2026): confirmar a qué ítem va lo dudoso y pasar al costeo, de una vez, los precios ya cotizados.
// Nada se guarda sin que la persona lo confirme. Usa las rutas de siempre del Auditor y del costeo: permisos, versión e historial no cambian.
import { useState } from 'react';
import { IconChevronDown, IconLoader2 } from '@tabler/icons-react';
import { Boton } from '@/app/components/ui/kit/Boton';
import { useConfirm } from '@/app/components/ui/confirm';
import { useToast } from '@/app/components/ui/toast';
import { AUDITOR_CAMBIO, pedir, plata } from '@/app/components/CotizacionesAsistente';
import { conPreciosDeCotizaciones } from '@/app/lib/costeo-editor-fusion';
import { marcadaAlPartir, plano, type CostoCruzado, type Cotizar, type Duda, type ItemCosto } from '@/app/lib/asistente-licitacion-core';

const TITULO = 'text-[13px] font-semibold text-tinta dark:text-slate-50';
const TEXTO = 'text-xs leading-relaxed text-tinta-2 dark:text-slate-300';
const clave = (d: Duda) => `${d.extraccionId}:${d.idx}`;
/** Con el costo en la clave: si el costo cambia, se vuelve a mirar. */
const claveCruce = (c: CostoCruzado) => `${c.filaId}:${Math.round(c.costo)}`;
const leerVistos = (negocioId: string): string[] => { try { const v = JSON.parse(localStorage.getItem(`costos-vistos:${negocioId}`) ?? '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };

export function CotizarAsistente({ negocioId, cotizar, onCambio }: { negocioId: string; cotizar: Cotizar; onCambio: () => void }) {
  const [resueltas, setResueltas] = useState<Set<string>>(new Set());
  const [vistos, setVistos] = useState<string[]>(() => leerVistos(negocioId));
  const estaBien = (c: CostoCruzado) => { const v = [...vistos, claveCruce(c)]; setVistos(v); try { localStorage.setItem(`costos-vistos:${negocioId}`, JSON.stringify(v)); } catch { /* sin guardar, vuelve a preguntar la próxima vez */ } };
  const dudas = cotizar.dudas.filter(d => !resueltas.has(clave(d)));
  const cruces = (cotizar.cruces ?? []).filter(c => !vistos.includes(claveCruce(c)));
  if (!dudas.length && !cotizar.costos.length && !cruces.length) return null;
  return (
    <div className="max-h-[46vh] shrink-0 overflow-y-auto border-b border-linea dark:border-slate-800">
      {cruces.length > 0 && (
        <Bloque titulo="¿Este costo es de otro producto?" cuenta={`${cruces.length} por revisar`}>
          <ul className="divide-y divide-linea dark:divide-slate-800">
            {cruces.map(c => (
              <li key={claveCruce(c)} className="py-2.5">
                <p className={`${TITULO} break-words`}>Ítem {c.item} · {c.producto}</p>
                <p className="mt-0.5 break-words text-[13px] leading-relaxed text-tinta dark:text-slate-100">
                  En el costeo cuesta <span className="font-semibold tabular-nums">{plata(c.costo)} neto</span>. Es el mismo precio que cotizó {c.proveedor} para el <span className="font-semibold">ítem {c.deItem}</span>, {c.deProducto}.
                </p>
                <p className={`mt-0.5 ${TEXTO}`}>Si se puso ahí por error, corrígelo en el costeo.</p>
                <Boton tamano="sm" className="mt-2" onClick={() => estaBien(c)}>Está bien así</Boton>
              </li>
            ))}
          </ul>
        </Bloque>
      )}
      {dudas.length > 0 && <Dudas negocioId={negocioId} dudas={dudas} destinos={cotizar.destinos} onLista={d => { setResueltas(r => new Set(r).add(clave(d))); onCambio(); }} />}
      {cotizar.costos.length > 0 && <Precios negocioId={negocioId} costos={cotizar.costos} onCambio={onCambio} />}
    </div>
  );
}

function Bloque({ titulo, cuenta, children }: { titulo: string; cuenta: string; children: React.ReactNode }) {
  const [abierto, setAbierto] = useState(true);
  return (
    <section className="border-t border-linea first:border-t-0 dark:border-slate-800" aria-label={titulo}>
      <button type="button" onClick={() => setAbierto(a => !a)} aria-expanded={abierto}
        className={`flex w-full items-center gap-2 px-5 py-3 text-left ${TITULO} focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-marca/60`}>
        <span className="flex-1">{titulo} <span className="font-normal text-tinta-2 dark:text-slate-300">· {cuenta}</span></span>
        <IconChevronDown size={16} stroke={1.75} className={`text-slate-400 transition-transform duration-150 ${abierto ? 'rotate-180' : ''}`} />
      </button>
      {abierto && <div className="px-5 pb-3">{children}</div>}
    </section>
  );
}

function Dudas({ negocioId, dudas, destinos, onLista }: { negocioId: string; dudas: Duda[]; destinos: Cotizar['destinos']; onLista: (d: Duda) => void }) {
  const toast = useToast();
  const [ocupada, setOcupada] = useState<string | null>(null);
  const [cambiando, setCambiando] = useState<string | null>(null);
  const [buscado, setBuscado] = useState('');

  const guardar = async (d: Duda, cuerpo: Record<string, unknown>, listo: string) => {
    setOcupada(clave(d));
    try {
      await pedir(`/api/negocios/${negocioId}/auditor`, 'POST', { extraccionId: d.extraccionId, productoIdx: d.idx, ...cuerpo });
      window.dispatchEvent(new Event(AUDITOR_CAMBIO));
      toast.success(listo, 'Si te equivocaste, se cambia en el Auditor.');
      setCambiando(null); onLista(d);
    } catch (e) { toast.error('No se pudo guardar', e instanceof Error ? e.message : undefined); }
    finally { setOcupada(null); }
  };
  const asignar = (d: Duda, i: Cotizar['destinos'][number]) => guardar(d, { accion: 'asignar_producto', filaId: i.filaId }, `Quedó en el ítem ${i.item}`);
  const palabras = plano(buscado).split(/\s+/).filter(Boolean);
  const encontrados = destinos.filter(i => palabras.every(p => plano(`${i.item} ${i.producto}`).includes(p)));

  return (
    <Bloque titulo="¿Van en este ítem?" cuenta={dudas.length === 1 ? '1 por confirmar' : `${dudas.length} por confirmar`}>
      <ul className="divide-y divide-linea dark:divide-slate-800">
        {dudas.map(d => {
          const k = clave(d), propuesto = destinos.find(i => i.filaId === d.filaId), eligiendo = cambiando === k;
          return (
            <li key={k} className="py-2.5">
              <p className={`${TITULO} break-words`}>{d.producto}</p>
              <p className={TEXTO}>{d.proveedor}{d.neto != null && <> · <span className="tabular-nums">{plata(d.neto)} neto</span></>}</p>
              <p className="mt-1.5 break-words text-[13px] leading-relaxed text-tinta dark:text-slate-100">
                {propuesto ? <>¿Va en el <span className="font-semibold">ítem {propuesto.item}</span>, {propuesto.producto}?</> : 'No sé a qué ítem va. Elígelo tú.'}
              </p>
              {d.motivo && propuesto && <p className={`mt-0.5 ${TEXTO}`}>{d.motivo}</p>}
              <div className="mt-2 flex flex-wrap items-center gap-2">
                {ocupada === k ? <IconLoader2 size={16} className="animate-spin text-slate-400" /> : <>
                  {propuesto && <Boton tamano="sm" variante="primario" disabled={ocupada != null} onClick={() => asignar(d, propuesto)}>Sí</Boton>}
                  <Boton tamano="sm" disabled={ocupada != null} aria-expanded={eligiendo} onClick={() => { setBuscado(''); setCambiando(eligiendo ? null : k); }}>{propuesto ? 'Cambiar' : 'Elegir ítem'}</Boton>
                  <Boton tamano="sm" variante="fantasma" disabled={ocupada != null} onClick={() => guardar(d, { accion: 'ignorar_producto', ignorado: true }, 'Quedó fuera de los ítems')}>No va en ninguno</Boton>
                </>}
              </div>
              {eligiendo && (
                <div className="mt-2">
                  <input autoFocus value={buscado} onChange={e => setBuscado(e.target.value)} placeholder="Busca por número o nombre" aria-label="Buscar el ítem"
                    className="h-9 w-full rounded-lg border border-linea bg-white px-3 text-sm text-tinta outline-none placeholder:text-tinta-3 focus:ring-2 focus:ring-marca/60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100" />
                  <ul className="mt-1 max-h-44 overflow-y-auto">
                    {encontrados.map(i => (
                      <li key={i.filaId}>
                        <button type="button" disabled={ocupada != null} onClick={() => asignar(d, i)}
                          className="w-full rounded-lg px-2 py-1.5 text-left text-[13px] text-tinta transition-colors hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-marca/60 disabled:opacity-60 dark:text-slate-100 dark:hover:bg-slate-800">
                          <span className="font-semibold tabular-nums">{i.item}</span> · {i.producto}
                        </button>
                      </li>
                    ))}
                    {!encontrados.length && <li className={`px-2 py-1.5 ${TEXTO}`}>Ningún ítem calza con eso.</li>}
                  </ul>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </Bloque>
  );
}

function Precios({ negocioId, costos, onCambio }: { negocioId: string; costos: ItemCosto[]; onCambio: () => void }) {
  const confirmar = useConfirm();
  const toast = useToast();
  const [guardando, setGuardando] = useState(false);
  /** Solo lo que la persona tocó: lo demás sigue la marca de partida, aunque la lista se vuelva a pedir. */
  const [tocadas, setTocadas] = useState<Record<string, number | null>>({});
  const conPrecio = costos.filter(i => i.opciones.some(o => o.neto != null)), sinPrecio = costos.filter(i => !conPrecio.includes(i));
  const marcada = (i: ItemCosto) => { const id = i.filaId in tocadas ? tocadas[i.filaId] : marcadaAlPartir(i); return i.opciones.find(o => o.id === id && o.neto != null); };
  const van = conPrecio.flatMap(i => { const o = marcada(i); return o ? [{ i, o, neto: o.neto! }] : []; });
  const marcar = (i: ItemCosto, id: number | null) => setTocadas(t => ({ ...t, [i.filaId]: id }));

  const pasar = async () => {
    const quedan = costos.length - van.length;
    const ok = await confirmar({
      titulo: van.length === 1 ? '¿Pasar 1 precio al costeo?' : `¿Pasar ${van.length} precios al costeo?`, confirmarLabel: 'Pasar al costeo',
      mensaje: `Se guarda una versión nueva del costeo. Costo neto de estos productos, por sus cantidades: ${plata(van.reduce((s, v) => s + v.neto * (v.i.cantidad ?? 0), 0))}.${quedan ? ` ${quedan === 1 ? 'Queda 1 producto' : `Quedan ${quedan} productos`} de la lista sin pasar.` : ''}`,
      lista: van.map(v => `Ítem ${v.i.item} · ${v.i.producto.slice(0, 70)}: ${plata(v.neto)} neto, ${v.o.proveedor}`),
    });
    if (!ok) return;
    setGuardando(true);
    try {
      const url = `/api/negocios/${negocioId}/comercial/costeo-editor`;
      const d = await pedir(url);
      if (!d.estado || d.congelado) throw new Error(d.congelado ? 'Tu usuario no puede cambiar este costeo, o el negocio ya se postuló.' : 'Este negocio todavía no tiene costeo.');
      const r = conPreciosDeCotizaciones(d.estado, van.map(v => ({ filaId: v.i.filaId, neto: v.neto, respaldo: `Cotización de ${v.o.proveedor}`.slice(0, 200) })));
      const cuales = (ids: string[]) => van.filter(v => ids.includes(v.i.filaId)).map(v => v.i.item).join(', ');
      const aviso = [r.conCosto.length && `Alguien ya le puso costo al ítem ${cuales(r.conCosto)}: no se tocó.`, r.noEstan.length && `Ya no está en el costeo el ítem ${cuales(r.noEstan)}.`].filter(Boolean).join(' ');
      if (!r.puestos.length) throw new Error(aviso);
      await pedir(url, 'PUT', { ...r.estado, base: d.estado, baseActualizadoAt: d.actualizadoAt });
      window.dispatchEvent(new CustomEvent('costeo-guardado', { detail: { negocioId: Number(negocioId) } }));
      window.dispatchEvent(new Event(AUDITOR_CAMBIO));
      toast.success(r.puestos.length === 1 ? '1 precio en el costeo' : `${r.puestos.length} precios en el costeo`, aviso || undefined);
      onCambio();
    } catch (e) { toast.error('No se pasaron los precios', e instanceof Error ? e.message : undefined); }
    finally { setGuardando(false); }
  };

  return (
    <Bloque titulo="Precios para el costeo" cuenta={`${van.length} de ${costos.length} marcados`}>
      <ul className="divide-y divide-linea dark:divide-slate-800">
        {conPrecio.map(i => {
          const o = marcada(i), varias = i.opciones.length > 1, unica = i.opciones.find(x => x.neto != null)!;
          return (
            <li key={i.filaId} className="py-2.5">
              {varias ? (
                <fieldset disabled={guardando}>
                  <legend className={`${TITULO} break-words`}>Ítem {i.item} · {i.producto}</legend>
                  <p className={TEXTO}>{o ? 'Hay más de una cotización.' : 'Hay más de una cotización: ¿cuál usamos?'}</p>
                  {i.opciones.map(x => (
                    <label key={x.id} className={`mt-1 flex items-start gap-2.5 py-1 ${x.neto != null ? 'cursor-pointer' : ''}`}>
                      <input type="radio" name={`costo-${i.filaId}`} className="mt-0.5 h-4 w-4 shrink-0 accent-teal-700" checked={o?.id === x.id} disabled={x.neto == null} onChange={() => marcar(i, x.id)} />
                      <Detalle opcion={x} />
                    </label>
                  ))}
                  {o && <Boton tamano="sm" variante="fantasma" onClick={() => marcar(i, null)}>No pasar este</Boton>}
                </fieldset>
              ) : (
                <label className="flex cursor-pointer items-start gap-2.5">
                  <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-teal-700" checked={!!o} disabled={guardando} onChange={e => marcar(i, e.target.checked ? unica.id : null)} />
                  <span className="min-w-0 flex-1">
                    <span className={`block break-words ${TITULO}`}>Ítem {i.item} · {i.producto}</span>
                    <Detalle opcion={unica} />
                  </span>
                </label>
              )}
            </li>
          );
        })}
        {sinPrecio.map(i => (
          <li key={i.filaId} className="py-2.5">
            <p className={`${TITULO} break-words`}>Ítem {i.item} · {i.producto}</p>
            {i.opciones.map(x => <Detalle key={x.id} opcion={x} />)}
          </li>
        ))}
      </ul>
      {conPrecio.length > 0 && (
        <div className="sticky bottom-0 -mx-5 -mb-3 border-t border-linea bg-white px-5 py-3 dark:border-slate-800 dark:bg-slate-900">
          <Boton variante="primario" className="w-full justify-center" disabled={!van.length || guardando} onClick={pasar}>
            {guardando && <IconLoader2 size={16} className="animate-spin" />}
            {guardando ? 'Guardando…' : !van.length ? 'Marca los que van' : van.length === 1 ? 'Pasar 1 precio al costeo' : `Pasar ${van.length} precios al costeo`}
          </Boton>
        </div>
      )}
    </Bloque>
  );
}

function Detalle({ opcion: o }: { opcion: ItemCosto['opciones'][number] }) {
  return (
    <span className="block min-w-0 flex-1">
      <span className="flex items-baseline gap-3 text-[13px] text-tinta-2 dark:text-slate-300">
        <span className="min-w-0 flex-1 break-words">{o.proveedor}</span>
        <span className="shrink-0 tabular-nums">{o.neto != null ? <><span className="font-semibold text-tinta dark:text-slate-50">{plata(o.neto)}</span> neto</> : 'Sin precio que sirva'}</span>
      </span>
      {o.avisos.map(a => <span key={a.texto} className={`mt-0.5 block break-words text-xs leading-relaxed ${a.frena ? 'text-alerta dark:text-amber-400' : 'text-tinta-2 dark:text-slate-300'}`}>{a.texto}</span>)}
    </span>
  );
}
