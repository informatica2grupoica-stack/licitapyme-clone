'use client';
// REPARTIR EN LÍNEAS (skill licitank-ui): varias líneas de una cotización → un producto, cada una con su cantidad y precio (tallas, dos precios,
// dos lotes). El precio del producto queda como el promedio ponderado y la orden de compra sale con una línea por precio (compras-vinculos-core.ts).
import { useState } from 'react';
import { IconPlus as Plus, IconTrash as Trash, IconSearch as Search } from '@tabler/icons-react';
import { Modal } from '@/app/components/ui/Modal';
import { Boton } from '@/app/components/ui/kit/Boton';
import { Estado } from '@/app/components/ui/kit/Tarjeta';
import { precioEfectivo, aCentavos, type AdicionalCotizacion } from '@/app/lib/compras-precio-vs-costeo';
import { esAdicionalDeTramo } from '@/app/lib/compras-adicionales-ia';
import { cantidadCubierta, precioPonderado, MAX_VINCULOS, type Vinculo } from '@/app/lib/compras-vinculos-core';
import type { LineaCotizacion } from '@/app/lib/compras-cotizacion-lineas';

const clp = (n: number) => '$' + n.toLocaleString('es-CL', { maximumFractionDigits: 2 });
const num = (n: number) => n.toLocaleString('es-CL', { maximumFractionDigits: 4 });
const texto = (n: number) => String(n).replace('.', ',');
/** «46.490» → 46490 · «5.181,30» → 5181.3 · vacío o ilegible → NaN. */
const numero = (s: string) => (s.trim() ? Number(s.replace(/[$\s.]/g, '').replace(',', '.')) : NaN);
const limpio = (s: string) => s.replace(/\s+/g, ' ').trim().slice(0, 255);

interface Fila { texto: string; cantidad: string; precio: string }

export function RepartirLineas({ subtitulo, cantidad, unidad, guardadas, adicionales, esKit, descuentoPct, descuentoPorLinea, factor, lineasDoc, precioActual, onGuardar, onCerrar }: {
  subtitulo: string; cantidad: number; unidad: string;
  guardadas: Vinculo[]; adicionales: AdicionalCotizacion[];
  /** Precio base $0 con piezas: al repartir, el precio lo dan las líneas y las piezas no se mantienen solas. */
  esKit: boolean;
  /** % que el sistema descuenta sobre el total (las líneas van a precio de lista). */
  descuentoPct: number | null;
  /** % que los precios guardados ya traen aplicado: se aplica a lo que se toma del documento. */
  descuentoPorLinea: number | null;
  /** Multiplicador del precio impreso a CLP neto. */
  factor: number;
  lineasDoc: LineaCotizacion[]; precioActual: number | null;
  onGuardar: (lineas: Vinculo[], adicionales: AdicionalCotizacion[]) => Promise<boolean | void>;
  onCerrar: () => void;
}) {
  const [filas, setFilas] = useState<Fila[]>(() => guardadas.map(v => ({ texto: v.texto, cantidad: texto(v.cantidad), precio: texto(v.precioUnitario) })));
  const [mantener, setMantener] = useState<boolean[]>(() => adicionales.map(a => guardadas.length > 0 || (!esKit && !esAdicionalDeTramo(a.concepto))));
  const [busca, setBusca] = useState('');
  const [guardando, setGuardando] = useState(false);

  const precioDe = (l: LineaCotizacion): number | null => {
    const unit = l.total != null && l.cantidad ? l.total / l.cantidad : l.precioUnitario;
    return unit == null || !(unit > 0) ? null : aCentavos(unit * factor * (1 - (descuentoPorLinea ?? 0) / 100));
  };
  const usables = lineasDoc.map(l => ({ l, nombre: limpio(l.descripcion), precio: precioDe(l) })).filter(x => x.precio != null && (x.l.cantidad ?? 0) > 0);
  const visibles = usables.filter(x => !busca.trim() || x.nombre.toLowerCase().includes(busca.trim().toLowerCase()));
  const estaPuesta = (x: typeof usables[number]) => filas.some(f => f.texto === x.nombre && numero(f.cantidad) === x.l.cantidad && numero(f.precio) === x.precio);
  const filaDe = (x: typeof usables[number]): Fila => ({ texto: x.nombre, cantidad: texto(x.l.cantidad as number), precio: texto(x.precio as number) });
  const alternar = (x: typeof usables[number]) => setFilas(fs => estaPuesta(x)
    ? fs.filter(f => !(f.texto === x.nombre && numero(f.cantidad) === x.l.cantidad && numero(f.precio) === x.precio))
    : [...fs, filaDe(x)]);
  const marcarVisibles = () => setFilas(fs => [...fs, ...visibles.filter(x => !estaPuesta(x)).map(filaDe)]);

  const lista: Vinculo[] = filas.map(f => ({ texto: limpio(f.texto), cantidad: numero(f.cantidad), precioUnitario: numero(f.precio) }));
  const filaMala = lista.some(l => !l.texto || !(l.cantidad > 0) || !(l.precioUnitario > 0));
  const cubierta = filaMala ? null : cantidadCubierta(lista);
  const seQuedan = adicionales.filter((_, i) => mantener[i]);
  const total = filaMala || !lista.length ? null : lista.reduce((s, l) => s + l.cantidad * (precioEfectivo(l.precioUnitario, seQuedan, descuentoPct) as number), 0);
  const promedio = filaMala ? null : precioEfectivo(precioPonderado(lista), seQuedan, descuentoPct);
  const falta = cubierta == null ? 0 : aCentavos(cantidad - cubierta);
  const error = filaMala ? 'Cada línea necesita nombre, cantidad y precio mayores que 0.'
    : lista.length > MAX_VINCULOS ? `Máximo ${MAX_VINCULOS} líneas.`
    : falta < 0 ? `Las líneas suman ${num(cubierta!)} y se piden ${num(cantidad)}. Si vas a comprar más, cambia primero la cantidad a comprar.`
    : null;

  const cambiar = (i: number, parte: Partial<Fila>) => setFilas(fs => fs.map((f, j) => (j === i ? { ...f, ...parte } : f)));
  const guardar = async (lineas: Vinculo[]) => {
    setGuardando(true);
    try { if (await onGuardar(lineas, lineas.length ? seQuedan : adicionales) !== false) onCerrar(); }
    finally { setGuardando(false); }
  };

  const campo = 'h-9 w-full rounded-lg border border-linea bg-white px-2.5 text-sm text-tinta outline-none focus:border-marca focus:ring-2 focus:ring-marca/20 dark:bg-slate-900 dark:border-slate-700 dark:text-slate-100';

  return (
    <Modal open onClose={onCerrar} title="Repartir en líneas" subtitle={subtitulo} size="lg"
      footer={<>
        {guardadas.length > 0 && <Boton variante="peligro" className="mr-auto" onClick={() => guardar([])} disabled={guardando}>Quitar reparto</Boton>}
        <Boton variante="fantasma" onClick={onCerrar} disabled={guardando}>Cancelar</Boton>
        <Boton variante="primario" onClick={() => guardar(lista)} disabled={guardando || !!error || !lista.length}>{guardando ? 'Guardando…' : 'Guardar líneas'}</Boton>
      </>}>
      {usables.length > 0 && (
        <div>
          <div className="flex items-center justify-between gap-3">
            <p className="text-[13px] font-semibold text-tinta dark:text-slate-100">Líneas del documento</p>
            <button type="button" onClick={marcarVisibles} disabled={visibles.every(estaPuesta)} className="text-xs font-medium text-marca underline underline-offset-2 disabled:opacity-40">Marcar las {visibles.length} que se ven</button>
          </div>
          <label className="relative mt-1.5 block">
            <Search size={16} stroke={1.75} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
            <input className={`${campo} pl-8`} value={busca} onChange={e => setBusca(e.target.value)} placeholder="Buscar en las líneas" aria-label="Buscar en las líneas del documento" />
          </label>
          <ul className="mt-1.5 max-h-44 overflow-y-auto rounded-lg border border-linea dark:border-slate-700">
            {visibles.map((x, i) => (
              <li key={`${x.nombre}-${i}`} className="border-b border-linea last:border-0 dark:border-slate-800">
                <label className="flex items-center gap-2.5 px-2.5 py-1.5 text-xs cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800">
                  <input type="checkbox" checked={estaPuesta(x)} onChange={() => alternar(x)} className="accent-teal-700" />
                  <span className="min-w-0 flex-1 text-tinta dark:text-slate-200">{x.nombre}</span>
                  <span className="tabular-nums text-tinta-2 whitespace-nowrap">{num(x.l.cantidad as number)} × {clp(x.precio as number)}</span>
                </label>
              </li>
            ))}
            {visibles.length === 0 && <li className="px-2.5 py-2 text-xs text-tinta-2">Ninguna línea coincide con la búsqueda.</li>}
          </ul>
        </div>
      )}

      <div className="mt-4 border-t border-linea pt-3 dark:border-slate-800">
        <p className="text-[13px] font-semibold text-tinta dark:text-slate-100">Líneas de este producto</p>
        {filas.length === 0 && <p className="mt-1 text-xs text-tinta-2">Marca líneas del documento o agrégalas a mano.</p>}
        {filas.length > 0 && (
          <div className="mt-1.5 grid grid-cols-[minmax(0,1fr)_88px_112px_32px] items-center gap-1.5 text-[11px] text-tinta-2">
            <span>Línea o talla</span><span className="text-right">Cantidad</span><span className="text-right">Precio neto c/u</span><span />
            {filas.map((f, i) => (
              <div key={i} className="contents">
                <input className={campo} value={f.texto} onChange={e => cambiar(i, { texto: e.target.value })} aria-label={`Nombre de la línea ${i + 1}`} />
                <input className={`${campo} text-right tabular-nums`} inputMode="decimal" value={f.cantidad} onChange={e => cambiar(i, { cantidad: e.target.value })} aria-label={`Cantidad de la línea ${i + 1}`} />
                <input className={`${campo} text-right tabular-nums`} inputMode="decimal" value={f.precio} onChange={e => cambiar(i, { precio: e.target.value })} aria-label={`Precio de la línea ${i + 1}`} />
                <button type="button" onClick={() => setFilas(fs => fs.filter((_, j) => j !== i))} aria-label={`Quitar la línea ${i + 1}`} className="h-8 w-8 inline-flex items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-urgente dark:hover:bg-slate-800"><Trash size={16} stroke={1.75} /></button>
              </div>
            ))}
          </div>
        )}
        <Boton tamano="sm" className="mt-2" icono={<Plus size={16} stroke={1.75} />} onClick={() => setFilas(fs => [...fs, { texto: '', cantidad: falta > 0 && fs.length ? texto(falta) : '', precio: '' }])}>Agregar línea a mano</Boton>
      </div>

      {adicionales.length > 0 && (
        <div className="mt-4 border-t border-linea pt-3 dark:border-slate-800">
          <p className="text-[13px] font-semibold text-tinta dark:text-slate-100">Agregados que se mantienen, por unidad</p>
          <p className="text-xs text-tinta-2">Desmarca los que ya estén dentro de las líneas de arriba, para no contarlos dos veces.</p>
          {adicionales.map((a, i) => (
            <label key={i} className="mt-1 flex items-center gap-2.5 text-xs cursor-pointer">
              <input type="checkbox" checked={mantener[i]} onChange={() => setMantener(m => m.map((v, j) => (j === i ? !v : v)))} className="accent-teal-700" />
              <span className="min-w-0 flex-1 text-tinta dark:text-slate-200">{a.concepto}</span>
              <span className="tabular-nums text-tinta-2 whitespace-nowrap">{a.cantidad !== 1 ? `${num(a.cantidad)} × ` : ''}{clp(a.precioUnitario)}</span>
            </label>
          ))}
        </div>
      )}

      <div className="mt-4 border-t border-linea pt-3 dark:border-slate-800" aria-live="polite">
        {error ? <p className="text-xs font-medium text-urgente">{error}</p> : lista.length > 0 && (
          <>
            <p className={`text-[13px] font-medium ${falta > 0 ? 'text-alerta' : 'text-exito'}`}>
              <Estado color={falta > 0 ? '#d97706' : '#16a34a'}>{num(cubierta!)} de {num(cantidad)} {unidad} cubiertas{falta > 0 ? `: faltan ${num(falta)} sin precio. Así no se podrá emitir la orden de compra.` : ''}</Estado>
            </p>
            <p className="mt-1 text-xs text-tinta-2 tabular-nums">
              Total de las líneas {clp(Math.round(total!))} · promedio {clp(promedio!)} por unidad{precioActual != null ? ` (hoy ${clp(precioActual)})` : ''}
              {descuentoPct ? ` · líneas a precio de lista, el ${texto(descuentoPct)} % se descuenta aquí` : ''}
            </p>
          </>
        )}
      </div>
    </Modal>
  );
}
