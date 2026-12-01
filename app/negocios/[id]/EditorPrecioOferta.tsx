'use client';
// EDITAR PRECIO Y AGREGADOS de una oferta (dueño, 1-dic-2026): el asistente de compra agrega, cambia y quita lo que quiera (flete, piezas,
// instalación, descuentos) hasta calzar con la cotización. Se guarda la lista completa; el servidor recalcula el precio por unidad.
import { useState } from 'react';
import { IconPlus as Plus, IconTrash as Trash } from '@tabler/icons-react';
import { Modal } from '@/app/components/ui/Modal';
import { Boton } from '@/app/components/ui/kit/Boton';
import { precioEfectivo, aCentavos, CONCEPTO_DESPACHO, type AdicionalCotizacion } from '@/app/lib/compras-precio-vs-costeo';

const clp = (n: number) => '$' + n.toLocaleString('es-CL', { maximumFractionDigits: 2 });
const texto = (n: number) => String(aCentavos(n)).replace('.', ',');
/** «5.181,30» → 5181.3 · «-96899» → -96899 · vacío o ilegible → NaN. */
const numero = (s: string) => (s.trim() ? Number(s.replace(/[$\s.]/g, '').replace(',', '.')) : NaN);

interface Fila { concepto: string; cantidad: string; precio: string }

export function EditorPrecioOferta({ titulo, subtitulo, cantidad, unidad, base, adicionales, descuentoPct, onGuardar, onCerrar }: {
  titulo: string; subtitulo: string; cantidad: number; unidad: string;
  base: number; adicionales: AdicionalCotizacion[];
  /** % del documento que el sistema descuenta solo sobre el total (null = los precios ya vienen descontados). */
  descuentoPct: number | null;
  onGuardar: (adicionales: AdicionalCotizacion[], precioBase: number) => Promise<boolean | void>;
  onCerrar: () => void;
}) {
  const [precioBase, setPrecioBase] = useState(texto(base));
  const [filas, setFilas] = useState<Fila[]>(() => adicionales.map(a => ({ concepto: a.concepto, cantidad: texto(a.cantidad), precio: texto(a.precioUnitario) })));
  const [guardando, setGuardando] = useState(false);

  const lista: AdicionalCotizacion[] = filas.map(f => ({ concepto: f.concepto.trim(), cantidad: numero(f.cantidad), precioUnitario: numero(f.precio) }));
  const nBase = numero(precioBase);
  const filaMala = lista.some(a => !a.concepto || !(a.cantidad > 0) || !Number.isFinite(a.precioUnitario));
  const total = Number.isFinite(nBase) && nBase >= 0 && !filaMala ? precioEfectivo(nBase, lista, descuentoPct) : null;
  const error = !(nBase >= 0) ? 'Escribe el precio del producto.'
    : filaMala ? 'Cada línea necesita nombre, cantidad mayor que 0 y precio.'
    : total != null && total < 0 ? 'El total no puede quedar bajo cero.' : null;

  const cambiar = (i: number, parte: Partial<Fila>) => setFilas(fs => fs.map((f, j) => (j === i ? { ...f, ...parte } : f)));
  const agregar = (concepto: string) => setFilas(fs => [...fs, { concepto, cantidad: '1', precio: '' }]);

  const guardar = async () => {
    if (error) return;
    setGuardando(true);
    try { if (await onGuardar(lista, nBase) !== false) onCerrar(); }
    finally { setGuardando(false); }
  };

  const campo = 'h-9 w-full rounded-lg border border-linea bg-white px-2.5 text-sm text-tinta outline-none focus:border-marca focus:ring-2 focus:ring-marca/20 dark:bg-slate-900 dark:border-slate-700 dark:text-slate-100';

  return (
    <Modal open onClose={onCerrar} title={titulo} subtitle={subtitulo} size="md"
      footer={<>
        <Boton variante="fantasma" onClick={onCerrar} disabled={guardando}>Cancelar</Boton>
        <Boton variante="primario" onClick={guardar} disabled={guardando || !!error}>{guardando ? 'Guardando…' : 'Guardar precio'}</Boton>
      </>}>
      <label className="block text-[11px] text-tinta-2">Precio del producto, por unidad{descuentoPct ? ` (de lista, antes del ${String(descuentoPct).replace('.', ',')} %)` : ''}
        <input className={`${campo} mt-1 block max-w-48 text-right tabular-nums`} inputMode="decimal" value={precioBase} onChange={e => setPrecioBase(e.target.value)} />
      </label>

      <div className="mt-4 border-t border-linea pt-3 dark:border-slate-800">
        <p className="text-[13px] font-semibold text-tinta">Agregados, por unidad</p>
        <p className="text-xs text-tinta-3">Para restar (un descuento), escribe el precio con signo menos.</p>
        {filas.length === 0 && <p className="mt-2 text-xs text-tinta-3">Esta oferta no tiene agregados.</p>}
        {filas.length > 0 && (
          <div className="mt-2 grid grid-cols-[minmax(0,1fr)_72px_112px_32px] items-center gap-2">
            <span className="text-[11px] text-tinta-2">Qué es</span><span className="text-[11px] text-tinta-2">Cantidad</span><span className="text-[11px] text-tinta-2">Precio</span><span />
            {filas.map((f, i) => (
              <div key={i} className="contents">
                <input aria-label={`Nombre del agregado ${i + 1}`} className={campo} maxLength={160} value={f.concepto} onChange={e => cambiar(i, { concepto: e.target.value })} />
                <input aria-label={`Cantidad del agregado ${i + 1}`} className={`${campo} text-right tabular-nums`} inputMode="decimal" value={f.cantidad} onChange={e => cambiar(i, { cantidad: e.target.value })} />
                <input aria-label={`Precio del agregado ${i + 1}`} className={`${campo} text-right tabular-nums`} inputMode="text" value={f.precio} onChange={e => cambiar(i, { precio: e.target.value })} />
                <button type="button" aria-label={`Quitar ${f.concepto || `el agregado ${i + 1}`}`} title="Quitar" onClick={() => setFilas(fs => fs.filter((_, j) => j !== i))}
                  className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-red-50 hover:text-urgente"><Trash size={16} stroke={1.75} /></button>
              </div>
            ))}
          </div>
        )}
        <div className="mt-2 flex flex-wrap gap-2">
          <Boton tamano="sm" icono={<Plus size={16} stroke={1.75} />} onClick={() => agregar('')}>Agregar línea</Boton>
          {!filas.some(f => f.concepto === CONCEPTO_DESPACHO) && <Boton tamano="sm" variante="fantasma" onClick={() => agregar(CONCEPTO_DESPACHO)}>Agregar flete</Boton>}
        </div>
      </div>

      <div className="mt-4 border-t border-linea pt-3 dark:border-slate-800" aria-live="polite">
        {error
          ? <p className="text-xs text-urgente">{error}</p>
          : <p className="text-sm text-tinta">Queda en <b className="font-semibold tabular-nums">{clp(total!)}</b> por unidad × {cantidad} {unidad} = <b className="font-semibold tabular-nums">{clp(aCentavos(total! * cantidad))}</b> neto</p>}
      </div>
    </Modal>
  );
}
