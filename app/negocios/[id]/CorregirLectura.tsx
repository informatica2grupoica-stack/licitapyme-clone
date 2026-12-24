'use client';

// AUDITOR · ¿la cotización quedó bien leída? El código compara lo leído con las sumas del documento (cotizacion-cuentas.ts) y aquí se
// muestra. Si no calza: un clic pone los números del documento (cuando se comprueban solos) o la persona corrige la tabla a mano.
import { useState } from 'react';
import { IconPlus, IconTrash } from '@tabler/icons-react';
import type { DocumentoCotizacionDTO } from '@/app/lib/auditor-opciones';
import { enMoneda } from '@/app/lib/moneda-texto';
import { Boton } from '@/app/components/ui/kit/Boton';
import { Estado } from '@/app/components/ui/kit/Tarjeta';

const pesos = (n: number) => `$${n.toLocaleString('es-CL', { maximumFractionDigits: 2 })}`;
/** Las cuentas se hacen en la moneda del documento: si toda la cotización viene en una moneda extranjera, sus montos llevan esa moneda. */
const enSuMoneda = (d: DocumentoCotizacionDTO) => { const m = d.moneda; return m?.monedas.length === 1 && m.productos === d.productos.filter(p => p.precioDocumento != null).length ? (n: number) => enMoneda(m.monedas[0], n) : pesos; };
const ESTADOS = {
  calzan: { color: '#059669', corto: 'Cuentas comprobadas' },
  no_calzan: { color: '#dc2626', corto: 'No calza con el documento' },
  sin_total: { color: '#d97706', corto: 'Sin total: revisa los precios' },
} as const;

/** Para la lista de cotizaciones: una línea que dice si hay que mirarla. */
export function EstadoCuentas({ d }: { d: DocumentoCotizacionDTO }) {
  if (!d.leido || !d.cuentas || !d.productos.length) return null;
  const e = ESTADOS[d.cuentas.estado];
  return <span className="text-xs text-slate-700 dark:text-slate-300"><Estado color={e.color}>{e.corto}</Estado></span>;
}

type CuerpoCorreccion = { filas?: Array<{ origen: number | null; tipo: string; marca: string; modelo: string; cantidad: number; precio: number; cargo: boolean }>; iva?: 'neto' | 'incluido' | null };

/** En la ventana de la cotización: qué dice la cuenta y cómo arreglarla. */
export function ResumenCuentas({ d, ocupado, onCorregir, onEditar }: { d: DocumentoCotizacionDTO; ocupado: boolean; onCorregir: (c: CuerpoCorreccion) => void; onEditar: () => void }) {
  const c = d.cuentas;
  if (!c) return null;
  const e = ESTADOS[c.estado], pesos = enSuMoneda(d);
  const documento = [c.neto != null ? `neto ${pesos(c.neto)}` : '', c.total != null ? `total ${pesos(c.total)}` : ''].filter(Boolean).join(' · ');
  return (
    <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-linea px-4 py-3 dark:border-slate-800">
      <div className="min-w-0 flex-1 basis-64 text-[13px] text-tinta dark:text-slate-100">
        <p className="font-semibold"><Estado color={e.color}>{e.corto}</Estado></p>
        <p className="mt-0.5 text-tinta-2 dark:text-slate-300">
          {c.estado === 'calzan' ? <>Los productos leídos calzan con lo que dice el documento{documento && <> ({documento})</>}.</>
            : c.estado === 'sin_total' ? <>El documento no trae un total para comparar. Revisa cada precio con el archivo.</>
              : <>Lo leído suma {pesos(c.suma)}{documento ? <> y el documento dice {documento}</> : ''}. {c.corregible && `${c.motivo[0].toUpperCase()}${c.motivo.slice(1)}.`}</>}
          {c.dctoGlobal ? <> Trae un descuento general de {pesos(c.dctoGlobal)}.</> : null}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        {c.corregible && <Boton variante="primario" tamano="sm" disabled={ocupado} onClick={() => onCorregir({})} title="Pone las cantidades, los precios y el IVA de la tabla del documento, ya comprobada. No usa IA.">Usar los números del documento</Boton>}
        <Boton tamano="sm" disabled={ocupado} onClick={onEditar}>Corregir a mano</Boton>
      </div>
    </div>
  );
}

interface FilaEditada { clave: string; origen: number | null; tipo: string; marca: string; modelo: string; cantidad: string; precio: string; cargo: boolean }
const escribir = (n: number | null) => n == null ? '' : n.toLocaleString('es-CL', { maximumFractionDigits: 4 });
/** «1.234,5» → 1234.5. Vacío o mal escrito → NaN. */
const leer = (s: string) => { const t = s.replace(/[$\s]/g, '').replace(/\./g, '').replace(',', '.'); return t ? Number(t) : NaN; };
const CAMPO = 'h-9 w-full rounded-lg border border-linea bg-white px-2.5 text-[13px] text-tinta outline-none focus:ring-2 focus:ring-marca/60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100';
/** En pantallas angostas no hay encabezado: cada número lleva su rótulo. */
const Rotulo = ({ children }: { children: string }) => <span className="mb-0.5 block text-[11px] text-tinta-2 dark:text-slate-400 @3xl:hidden">{children}</span>;
const COLUMNAS = '@3xl:grid-cols-[minmax(0,2.4fr)_minmax(0,1fr)_minmax(0,1.2fr)_5.5rem_7.5rem_7rem_2rem]';

export function EditorLectura({ d, ocupado, onGuardar, onCancelar }: { d: DocumentoCotizacionDTO; ocupado: boolean; onGuardar: (c: CuerpoCorreccion) => void; onCancelar: () => void }) {
  const pesos = enSuMoneda(d);
  const [filas, setFilas] = useState<FilaEditada[]>(() => d.productos.map(p => ({
    clave: `p${p.idx}`, origen: p.idx, tipo: p.tipo || (p.marca || p.modelo ? '' : p.nombre), marca: p.marca, modelo: p.modelo, cantidad: escribir(p.cantidad ?? 1), precio: escribir(p.precioDocumento), cargo: p.esCargo,
  })));
  const ivas = new Set(d.productos.filter(p => p.precioDocumento != null).map(p => p.iva));
  const [iva, setIva] = useState<string>(ivas.size === 1 && !ivas.has('no_declarado') ? [...ivas][0] : '');
  const cambiar = (clave: string, x: Partial<FilaEditada>) => setFilas(fs => fs.map(f => f.clave === clave ? { ...f, ...x } : f));
  const total = (f: FilaEditada) => leer(f.cantidad) * leer(f.precio);
  const suma = filas.reduce((a, f) => a + (total(f) || 0), 0);
  const mala = (f: FilaEditada) => !(f.tipo.trim() || f.marca.trim() || f.modelo.trim()) || !(leer(f.cantidad) > 0) || !(leer(f.precio) >= 0);
  const malas = filas.filter(mala).length;
  const c = d.cuentas, meta = [c?.neto != null ? { que: 'neto', v: c.neto } : null, c?.neto != null && c.dctoGlobal ? { que: 'neto antes del descuento general', v: c.neto + c.dctoGlobal } : null, c?.total != null ? { que: 'total', v: c.total } : null]
    .filter((x): x is { que: string; v: number } => !!x);
  const tolerancia = Math.max(2, filas.length, suma * 0.00005), calza = meta.find(m => Math.abs(m.v - suma) <= tolerancia);
  return (
    <div className="@container">
      <p className="mb-3 text-[13px] text-tinta-2 dark:text-slate-300">Deja la tabla como está en el documento: el precio es por unidad y con su descuento ya aplicado{d.moneda && ', en la moneda del documento (no en pesos)'}. La lectura anterior queda en el historial.</p>
      <div className={`hidden gap-2 px-1 pb-1 text-[11px] text-tinta-2 dark:text-slate-400 @3xl:grid ${COLUMNAS}`}>
        <span>Producto</span><span>Marca</span><span>Modelo</span><span className="text-right">Cantidad</span><span className="text-right">Precio unitario</span><span className="text-right">Total</span><span />
      </div>
      <ul className="divide-y divide-linea dark:divide-slate-800">
        {filas.map((f, i) => (
          <li key={f.clave} className={`grid grid-cols-2 items-center gap-2 px-1 py-2 ${COLUMNAS}`}>
            <input aria-label={`Producto, fila ${i + 1}`} placeholder="Producto" value={f.tipo} onChange={e => cambiar(f.clave, { tipo: e.target.value })} className={`${CAMPO} col-span-2 @3xl:col-span-1`} />
            <input aria-label={`Marca, fila ${i + 1}`} placeholder="Marca" value={f.marca} onChange={e => cambiar(f.clave, { marca: e.target.value })} className={CAMPO} />
            <input aria-label={`Modelo, fila ${i + 1}`} placeholder="Modelo" value={f.modelo} onChange={e => cambiar(f.clave, { modelo: e.target.value })} className={CAMPO} />
            <label><Rotulo>Cantidad</Rotulo><input aria-label={`Cantidad, fila ${i + 1}`} placeholder="Cantidad" inputMode="decimal" value={f.cantidad} onChange={e => cambiar(f.clave, { cantidad: e.target.value })} className={`${CAMPO} text-right tabular-nums ${leer(f.cantidad) > 0 ? '' : 'border-urgente'}`} /></label>
            <label><Rotulo>Precio unitario</Rotulo><input aria-label={`Precio unitario, fila ${i + 1}`} placeholder="Precio" inputMode="decimal" value={f.precio} onChange={e => cambiar(f.clave, { precio: e.target.value })} className={`${CAMPO} text-right tabular-nums ${leer(f.precio) >= 0 ? '' : 'border-urgente'}`} /></label>
            <span className="text-[13px] tabular-nums text-tinta dark:text-slate-100 @3xl:text-right"><Rotulo>Total</Rotulo>{Number.isFinite(total(f)) ? pesos(total(f)) : '—'}</span>
            <button type="button" aria-label={`Quitar la fila ${i + 1}`} title="Quitar esta fila" onClick={() => setFilas(fs => fs.filter(x => x.clave !== f.clave))}
              className="ml-auto flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-urgente focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-marca/60 dark:hover:bg-slate-800"><IconTrash size={16} stroke={1.75} /></button>
          </li>
        ))}
      </ul>
      <Boton variante="fantasma" tamano="sm" icono={<IconPlus size={16} stroke={1.75} />} className="mt-1"
        onClick={() => setFilas(fs => [...fs, { clave: `n${Date.now()}`, origen: null, tipo: '', marca: '', modelo: '', cantidad: '1', precio: '', cargo: false }])}>Agregar fila</Boton>
      <div className="mt-3 flex flex-wrap items-end gap-x-6 gap-y-3 border-t border-linea pt-3 dark:border-slate-800">
        <label className="text-[13px] font-medium text-tinta dark:text-slate-100">Los precios vienen
          <select value={iva} onChange={e => setIva(e.target.value)} className={`${CAMPO} mt-1 block`}>
            <option value="">Sin indicar en el documento</option><option value="neto">Netos (+ IVA)</option><option value="incluido">Con IVA incluido</option>
          </select>
        </label>
        <div className="min-w-0 flex-1 basis-56 text-[13px] text-tinta-2 dark:text-slate-300" aria-live="polite">
          <p>Suma de la tabla: <b className="font-semibold tabular-nums text-tinta dark:text-slate-100">{pesos(suma)}</b></p>
          {malas > 0 ? <Estado color="#dc2626">{malas === 1 ? 'Hay 1 fila incompleta' : `Hay ${malas} filas incompletas`}</Estado>
            : calza ? <Estado color="#059669">Calza con el {calza.que} del documento</Estado>
              : meta.length ? <><Estado color="#d97706">Todavía no calza</Estado><p>El documento dice {meta.map(m => `${m.que} ${pesos(m.v)}`).join(' · ')}</p></>
                : <Estado color="#d97706">El documento no trae un total para comparar</Estado>}
        </div>
        <div className="ml-auto flex gap-2">
          <Boton onClick={onCancelar} disabled={ocupado}>Cancelar</Boton>
          <Boton variante="primario" disabled={ocupado || malas > 0 || !filas.length}
            onClick={() => onGuardar({ iva: iva === 'neto' || iva === 'incluido' ? iva : null, filas: filas.map(f => ({ origen: f.origen, tipo: f.tipo, marca: f.marca, modelo: f.modelo, cantidad: leer(f.cantidad), precio: leer(f.precio), cargo: f.cargo })) })}>
            {ocupado ? 'Guardando…' : 'Guardar corrección'}</Boton>
        </div>
      </div>
    </div>
  );
}
