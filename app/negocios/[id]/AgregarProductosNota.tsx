'use client';

// Agregar productos al borrador de nota de venta (empresas con Obuma): desde las notas ya hechas, desde las compras del proyecto o desde el
// catálogo, con un contador contra lo que falta de la orden de compra. No calcula pendientes solo: las cantidades las pone una persona.
import { useEffect, useMemo, useState } from 'react';
import { Boton } from '@/app/components/ui/kit/Boton';
import { Pestanas } from '@/app/components/ui/kit/Pestanas';
import type { ProductoSugerido } from '@/app/lib/compras-nota-venta-core';

type Origen = 'nota' | 'compra' | 'catalogo';
interface Fuentes { disponible: boolean; productos?: ProductoSugerido[]; saldo?: { totalOc: number; enNotas: number; falta: number; ordenes: string[] } | null; avisos?: string[]; error?: string }
interface Item { sku: string; nombre: string; precio: number; detalle: string }

const clp = (n: number) => '$' + Math.round(n).toLocaleString('es-CL');
const num = (n: number) => n.toLocaleString('es-CL', { maximumFractionDigits: 3 });
const SUAVE = 'text-tinta-2 dark:text-slate-400';
const ENTRADA = 'h-9 rounded-lg border border-linea bg-white px-3 text-sm text-tinta outline-none focus:ring-2 focus:ring-marca/60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100';
const plano = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const MAX_VISIBLES = 40;

export function AgregarProductosNota({ url, enNota, netoNota, onAgregar }: {
  url: string; enNota: Map<string, number>; netoNota: number; onAgregar: (p: { sku: string; nombre: string; cantidad: number; precioNeto: number }) => void;
}) {
  const [fuentes, setFuentes] = useState<Fuentes | null>(null);
  const [error, setError] = useState('');
  const [origen, setOrigen] = useState<Origen>('nota');
  const [texto, setTexto] = useState('');
  const [catalogo, setCatalogo] = useState<{ para: string; items: Item[] }>({ para: '', items: [] });
  const [cantidades, setCantidades] = useState<Record<string, string>>({});

  useEffect(() => {
    let vivo = true;
    fetch(`${url}?fuentes=1`, { cache: 'no-store' })
      .then(async r => { const d: Fuentes = await r.json(); if (!r.ok) throw new Error(d.error || 'No se pudieron cargar los productos.'); if (vivo) { setFuentes(d); if (!d.productos?.some(p => p.origen === 'nota')) setOrigen(d.productos?.length ? 'compra' : 'catalogo'); } })
      .catch(e => { if (vivo) setError(e instanceof Error ? e.message : 'Error desconocido'); });
    return () => { vivo = false; };
  }, [url]);

  // Búsqueda en el catálogo: espera a que se deje de escribir.
  useEffect(() => {
    if (origen !== 'catalogo' || texto.trim().length < 3) return;
    let vivo = true;
    const t = setTimeout(() => {
      fetch(`${url}?buscar=${encodeURIComponent(texto.trim())}`, { cache: 'no-store' })
        .then(async r => { const d: { resultados?: { sku: string; nombre: string; precio: number }[]; error?: string } = await r.json(); if (!r.ok) throw new Error(d.error || 'No se pudo buscar.'); if (vivo) { setCatalogo({ para: texto, items: (d.resultados ?? []).map(p => ({ ...p, detalle: 'Precio de lista' })) }); setError(''); } })
        .catch(e => { if (vivo) setError(e instanceof Error ? e.message : 'Error desconocido'); });
    }, 400);
    return () => { vivo = false; clearTimeout(t); };
  }, [origen, texto, url]);

  const lista = useMemo((): Item[] => {
    if (origen === 'catalogo') return texto.trim().length >= 3 && catalogo.para === texto ? catalogo.items : [];
    const palabras = plano(texto).split(/\s+/).filter(Boolean);
    return (fuentes?.productos ?? []).filter(p => p.origen === origen && palabras.every(w => plano(`${p.nombre} ${p.sku}`).includes(w))).map(p => ({
      sku: p.sku, nombre: p.nombre, precio: p.precio,
      detalle: origen === 'nota' ? `En notas: ${num(p.anotado)}${p.comprado ? ` · comprado: ${num(p.comprado)}` : ''}` : `Comprado: ${num(p.comprado)} · ${p.precio > 0 ? 'precio de lista, revísalo' : 'escribe el precio después de agregarlo'}`,
    }));
  }, [origen, texto, catalogo, fuentes]);

  if (fuentes && !fuentes.disponible) return null;
  const cuenta = (o: 'nota' | 'compra') => fuentes?.productos?.filter(p => p.origen === o).length ?? 0;
  const saldo = fuentes?.saldo;
  const queda = saldo ? saldo.falta - netoNota : 0;
  const buscando = origen === 'catalogo' && texto.trim().length >= 3 && catalogo.para !== texto;

  const agregar = (p: Item) => {
    const cantidad = Number(cantidades[p.sku]);
    if (!(cantidad > 0)) return;
    onAgregar({ sku: p.sku, nombre: p.nombre, cantidad, precioNeto: p.precio });
    setCantidades(c => ({ ...c, [p.sku]: '' }));
  };

  return (
    <div className="space-y-3 border-t border-linea pt-3 dark:border-slate-800">
      <h4 className="text-[13px] font-semibold text-tinta dark:text-slate-100">Agregar productos</h4>

      {saldo && (
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-4" aria-live="polite">
          {([['Ganado (orden de compra, neto)', saldo.totalOc, ''], ['Ya en notas de Obuma', saldo.enNotas, ''], ['Esta nota', netoNota, ''],
            [queda < 0 ? 'Te pasas por' : queda === 0 ? 'Cuadra justo, falta' : 'Faltaría para lo ganado', Math.abs(queda), queda < 0 ? 'text-urgente' : queda === 0 ? 'text-exito' : 'text-alerta']] as const).map(([rotulo, valor, tono]) => (
            <div key={rotulo}><dt className={`text-[11px] ${SUAVE}`}>{rotulo}</dt><dd className={`font-semibold tabular-nums ${tono || 'text-tinta dark:text-slate-100'}`}>{clp(valor)}</dd></div>
          ))}
        </dl>
      )}
      {saldo && <p className={`text-xs ${queda < 0 ? 'text-urgente' : SUAVE}`}>{queda < 0 ? 'No se puede guardar: esta nota se pasa de lo ganado.' : 'Todas las notas de la licitación deben sumar justo lo ganado. Una entrega parcial puede quedar por debajo; la última lo completa.'}</p>}
      {fuentes?.avisos?.map(a => <p key={a} className="text-xs text-alerta">{a}</p>)}
      {error && <p className="text-xs text-urgente">{error}</p>}

      <Pestanas id="origen-productos" valor={origen} onCambio={(v: Origen) => { setOrigen(v); setTexto(''); setError(''); }}
        opciones={[{ valor: 'nota', etiqueta: `Notas anteriores (${cuenta('nota')})` }, { valor: 'compra', etiqueta: `Compras sin nota (${cuenta('compra')})` }, { valor: 'catalogo', etiqueta: 'Catálogo de Obuma' }]} />
      <input value={texto} onChange={e => setTexto(e.target.value)} aria-label="Buscar producto" placeholder={origen === 'catalogo' ? 'Escribe al menos 3 letras del nombre o el código' : 'Filtrar por nombre o código'} className={`${ENTRADA} w-full`} />

      {!fuentes && !error && <div className="h-12 rounded-lg bg-slate-100 dark:bg-slate-800" />}
      {buscando && !error && <p className={`text-xs ${SUAVE}`}>Buscando en el catálogo…</p>}
      {fuentes && !buscando && lista.length === 0 && <p className={`text-xs ${SUAVE}`}>{origen === 'catalogo' && texto.trim().length < 3 ? 'Busca un producto para agregarlo.' : 'No hay productos que mostrar aquí.'}</p>}
      {lista.length > 0 && (
        <ul className="divide-y divide-linea border-y border-linea dark:divide-slate-800 dark:border-slate-800">
          {lista.slice(0, MAX_VISIBLES).map(p => (
            <li key={p.sku} className="flex items-center gap-3 py-2">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm text-tinta dark:text-slate-100" title={p.nombre}>{p.nombre}</span>
                <span className={`block text-xs ${SUAVE}`}><span className="font-mono">{p.sku}</span> · {p.precio > 0 ? clp(p.precio) : 'sin precio'} · {p.detalle}
                  {enNota.has(p.sku) && <span className="text-exito"> · en esta nota: {num(enNota.get(p.sku)!)}</span>}</span>
              </span>
              <input type="number" min={0} step="any" placeholder="Cant." value={cantidades[p.sku] ?? ''} onChange={e => setCantidades(c => ({ ...c, [p.sku]: e.target.value }))}
                onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); agregar(p); } }} aria-label={`Cantidad de ${p.nombre}`} className={`${ENTRADA} w-24 text-right tabular-nums`} />
              <Boton tamano="sm" onClick={() => agregar(p)} disabled={!(Number(cantidades[p.sku]) > 0)}>Agregar</Boton>
            </li>
          ))}
        </ul>
      )}
      {lista.length > MAX_VISIBLES && <p className={`text-xs ${SUAVE}`}>Se muestran {MAX_VISIBLES} de {lista.length}: escribe para filtrar.</p>}
    </div>
  );
}
