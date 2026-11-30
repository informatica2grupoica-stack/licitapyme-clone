'use client';

// Notas de venta que el equipo ya hizo en Obuma para este negocio (solo lectura) y sus etiquetas de despacho en PDF.
// Solo Inversiones Claro y Comercial MP: si el negocio no es de una empresa con Obuma la tarjeta no se muestra.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Modal } from '@/app/components/ui/Modal';
import { Boton } from '@/app/components/ui/kit/Boton';
import { Pestanas } from '@/app/components/ui/kit/Pestanas';
import { Vacio } from '@/app/components/ui/kit/Estructura';
import { IconTags as Etiquetas, IconRefresh as Refrescar, IconDownload as Descargar } from '@tabler/icons-react';
import { FORMATOS, type FormatoEtiqueta, type OpcionesEtiqueta } from '@/app/lib/compras-etiqueta-core';

interface NotaObuma { id: string; folio: string; fecha: string; estado: string; neto: number; total: number; anulada: boolean }

const clp = (n: number) => '$' + Math.round(n).toLocaleString('es-CL');
const SUAVE = 'text-tinta-2 dark:text-slate-400';
const fecha = (iso: string) => { const [a, m, d] = iso.split('-'); return a && m && d ? `${d}-${m}-${a}` : iso; };
const PUNTO: Record<string, string> = { EMITIDA: 'bg-alerta', FACTURADA: 'bg-exito', ANULADA: 'bg-slate-400' };
const TEXTO: Record<string, string> = { EMITIDA: 'Emitida', FACTURADA: 'Facturada', ANULADA: 'Anulada' };

const CONTENIDO: { clave: keyof OpcionesEtiqueta; etiqueta: string; grupo: 'datos' | 'items' }[] = [
  { clave: 'logo', etiqueta: 'Logo de la empresa', grupo: 'datos' }, { clave: 'nroNota', etiqueta: 'N° de nota de venta', grupo: 'datos' },
  { clave: 'cliente', etiqueta: 'Cliente', grupo: 'datos' }, { clave: 'direccion', etiqueta: 'Dirección de despacho', grupo: 'datos' },
  { clave: 'licitacion', etiqueta: 'Código de la licitación', grupo: 'datos' },
  { clave: 'items', etiqueta: 'Lista de ítems', grupo: 'items' }, { clave: 'sku', etiqueta: 'SKU', grupo: 'items' },
  { clave: 'nombre', etiqueta: 'Nombre', grupo: 'items' }, { clave: 'cantidad', etiqueta: 'Cantidad', grupo: 'items' },
];

const INICIAL: OpcionesEtiqueta = {
  formato: 'carta', bultos: 1, logo: true, items: true, sku: true, cantidad: true, nombre: true, nroNota: true, cliente: true, direccion: false, licitacion: false,
};

export function NotasObumaEtiquetasCard({ negocioId }: { negocioId: number }) {
  const [notas, setNotas] = useState<NotaObuma[] | null>(null);
  const [aviso, setAviso] = useState('');
  const [oculta, setOculta] = useState(false);
  const [cargando, setCargando] = useState(false);
  const [nota, setNota] = useState<NotaObuma | null>(null);
  const [op, setOp] = useState<OpcionesEtiqueta>(INICIAL);
  const [vista, setVista] = useState('');
  const base = `/api/compras/${negocioId}/nota-venta-obuma`;

  const cargar = useCallback(async (actualizar = false) => {
    setCargando(true);
    try {
      const r = await fetch(`${base}${actualizar ? '?actualizar=1' : ''}`, { cache: 'no-store' });
      if (r.status === 403 || r.status === 404) { setOculta(true); return; }   // negocio sin Obuma o sin acceso: la tarjeta no aplica
      const d: { notas?: NotaObuma[]; aviso?: string; error?: string } = await r.json();
      if (!r.ok) throw new Error(d.error || 'No se pudieron cargar las notas de Obuma.');
      setNotas(d.notas ?? []); setAviso(d.aviso ?? '');
    } catch (e) { setAviso(e instanceof Error ? e.message : 'Error desconocido'); setNotas([]); }
    finally { setCargando(false); }
  }, [base]);
  useEffect(() => { cargar(); }, [cargar]);

  const query = useMemo(() => {
    const p = new URLSearchParams({ notaId: nota?.id ?? '', formato: op.formato, bultos: String(op.bultos) });
    for (const c of CONTENIDO) p.set(c.clave, op[c.clave] ? '1' : '0');
    return p.toString();
  }, [nota, op]);

  const abrir = (n: NotaObuma) => { setNota(n); setOp(INICIAL); setVista(''); };
  const cambiar = (c: Partial<OpcionesEtiqueta>) => { setOp(o => ({ ...o, ...c })); setVista(''); };

  if (oculta) return null;
  return (
    <section className="rounded-xl border border-linea bg-white p-4 space-y-3 shadow-tarjeta dark:bg-slate-900 dark:border-slate-800">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div className="min-w-0">
          <h3 className="flex items-center gap-2 text-[15px] font-semibold text-tinta dark:text-slate-100"><Etiquetas size={18} stroke={1.75} className="text-slate-400" />Notas de venta en Obuma · etiquetas</h3>
          <p className={`mt-1 text-xs ${SUAVE}`}>Son las notas que ya se hicieron en Obuma para esta licitación. Elige una para imprimir sus etiquetas de despacho; si se entregó en partes, verás una nota por cada parte.</p>
        </div>
        <Boton tamano="sm" onClick={() => cargar(true)} disabled={cargando} icono={<Refrescar size={16} stroke={1.75} className={cargando ? 'animate-spin' : ''} />}>Actualizar</Boton>
      </div>

      {aviso && <p className="text-xs text-alerta">{aviso}</p>}
      {!notas && <div className="h-12 rounded-lg bg-slate-100 dark:bg-slate-800" />}
      {notas && notas.length === 0 && !aviso && <Vacio titulo="Esta licitación aún no tiene notas de venta en Obuma" texto="Cuando el equipo la cree en Obuma aparecerá aquí (pulsa «Actualizar»)." />}
      {notas && notas.length > 0 && (
        <ul className="divide-y divide-linea dark:divide-slate-800">
          {notas.map(n => (
            <li key={n.id} className="flex items-center justify-between gap-3 py-2.5">
              <span className="min-w-0">
                <span className="block text-sm font-medium text-tinta dark:text-slate-100">Nota de venta N° {n.folio}</span>
                <span className={`flex items-center gap-1.5 text-xs ${SUAVE}`}><span className={`h-1.5 w-1.5 rounded-full ${PUNTO[n.estado] ?? 'bg-slate-400'}`} />{TEXTO[n.estado] ?? n.estado} · {fecha(n.fecha)}</span>
              </span>
              <span className="flex items-center gap-4 shrink-0">
                <span className="text-sm font-semibold tabular-nums text-tinta dark:text-slate-100">{clp(n.total)}</span>
                <Boton tamano="sm" variante="primario" onClick={() => abrir(n)} disabled={n.anulada}>Etiquetas</Boton>
              </span>
            </li>
          ))}
        </ul>
      )}

      <Modal open={!!nota} onClose={() => setNota(null)} size="lg" title={nota ? `Etiquetas · nota de venta N° ${nota.folio}` : 'Etiquetas'}
        subtitle="Una etiqueta por bulto. Si los ítems no caben, el bulto sigue en la hoja siguiente."
        footer={nota && (
          <div className="flex w-full items-center justify-end gap-2">
            <Boton onClick={() => setNota(null)}>Cerrar</Boton>
            <Boton onClick={() => setVista(`${base}?${query}`)}>Ver vista previa</Boton>
            <a href={`${base}?${query}&descargar=1`} className="inline-flex h-9 items-center justify-center gap-2 rounded-lg bg-marca px-3.5 text-sm font-medium text-white hover:bg-marca-fuerte focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-marca/60 focus-visible:ring-offset-1">
              <Descargar size={16} stroke={1.75} />Descargar PDF
            </a>
          </div>
        )}>
        {nota && (
          <div className="space-y-4">
            <div>
              <span className="block mb-1 text-[13px] font-medium text-tinta dark:text-slate-200">Tamaño del papel</span>
              <Pestanas id="formato-etiqueta" valor={op.formato} onCambio={(v: FormatoEtiqueta) => cambiar({ formato: v })}
                opciones={(Object.keys(FORMATOS) as FormatoEtiqueta[]).map(k => ({ valor: k, etiqueta: FORMATOS[k].nombre }))} />
            </div>
            <label className="block max-w-[10rem]">
              <span className="block mb-1 text-[13px] font-medium text-tinta dark:text-slate-200">Cantidad de bultos</span>
              <input type="number" min={1} max={200} value={op.bultos} onChange={e => cambiar({ bultos: Math.min(200, Math.max(1, Math.round(Number(e.target.value)) || 1)) })}
                className="h-9 w-full rounded-lg border border-linea bg-white px-3 text-sm text-tinta outline-none focus:ring-2 focus:ring-marca/60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100" />
            </label>
            {(['datos', 'items'] as const).map(g => (
              <fieldset key={g} className="border-t border-linea dark:border-slate-800 pt-3">
                <legend className="text-[13px] font-medium text-tinta dark:text-slate-200 mb-2">{g === 'datos' ? 'Datos de la etiqueta' : 'Ítems de la nota'}</legend>
                <div className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
                  {CONTENIDO.filter(c => c.grupo === g).map(c => (
                    <label key={c.clave} className={`flex items-center gap-2 text-[13px] ${g === 'items' && c.clave !== 'items' && !op.items ? 'opacity-50' : ''} text-tinta-2 dark:text-slate-300`}>
                      <input type="checkbox" checked={Boolean(op[c.clave])} disabled={g === 'items' && c.clave !== 'items' && !op.items}
                        onChange={e => cambiar({ [c.clave]: e.target.checked } as Partial<OpcionesEtiqueta>)} className="h-4 w-4 rounded border-linea accent-[var(--color-marca)]" />
                      {c.etiqueta}
                    </label>
                  ))}
                </div>
              </fieldset>
            ))}
            {/* Sin el panel de miniaturas y ajustada al ancho; al cargar se desplaza para que se vea. */}
            {vista && <iframe title="Vista previa de las etiquetas" src={`${vista}#navpanes=0&view=FitH`} onLoad={e => e.currentTarget.scrollIntoView({ block: 'nearest' })}
              className="h-[26rem] w-full rounded-lg border border-linea dark:border-slate-700" />}
          </div>
        )}
      </Modal>
    </section>
  );
}
