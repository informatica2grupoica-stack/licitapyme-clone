'use client';

// Editar un SKU ya creado: lo de Obuma (nombre, categoría, precios, opciones) y lo propio de Licitank (marca, modelo, proveedor).
// Abre con lo que Obuma tiene en ese momento y manda solo lo que cambió.
import { useCallback, useEffect, useState } from 'react';
import { IconLoader2 as Loader2 } from '@tabler/icons-react';
import { Banner } from '@/app/components/ui/Banner';
import { Modal } from '@/app/components/ui/Modal';
import { Select } from '@/app/components/ui/Select';
import { Boton } from '@/app/components/ui/kit/Boton';
import { Esqueleto } from '@/app/components/ui/kit/Estructura';
import { useToast } from '@/app/components/ui/toast';
import type { DatosObumaSku, FichaSku } from '@/app/lib/compras-sku-editar';

const CAMPO = 'w-full h-9 rounded-lg border border-linea bg-white px-3 text-sm text-tinta outline-none focus:ring-2 focus:ring-marca/60 dark:bg-slate-900 dark:border-slate-700 dark:text-slate-100';
const ROTULO = 'block text-[13px] font-medium text-tinta mb-1 dark:text-slate-200';
const clp = (n: number) => `$${n.toLocaleString('es-CL')}`;
const OPCIONES = [['paraVenta', 'Se puede vender'], ['paraCompra', 'Se puede comprar'], ['inventariable', 'Se mantiene stock']] as const;
const LOCALES = [['marca', 'Marca', 150], ['modelo', 'Modelo', 150], ['proveedorNombre', 'Proveedor', 300], ['skuProveedor', 'SKU del proveedor', 80]] as const;

interface Lista { id: string; nombre: string; categoriaId?: string }
type Propios = Record<'skuPropio' | 'marca' | 'modelo' | 'proveedorNombre' | 'skuProveedor', string>;
type FormObuma = Omit<DatosObumaSku, 'costoNeto' | 'ventaNeta'> & { costoNeto: string; ventaNeta: string };

const propiosDe = (f: FichaSku): Propios => ({
  skuPropio: f.skuPropio, marca: f.marca ?? '', modelo: f.modelo ?? '', proveedorNombre: f.proveedorNombre ?? '', skuProveedor: f.skuProveedor ?? '',
});

export function EditarSkuModal({ negocioId, skuId, producto, costoAprobado, ventaLicitacion, onClose, onGuardado }: {
  negocioId: number; skuId: number; producto: string; costoAprobado: number | null; ventaLicitacion: number | null; onClose: () => void; onGuardado: () => void;
}) {
  const toast = useToast();
  const [ficha, setFicha] = useState<FichaSku | null>(null);
  const [propios, setPropios] = useState<Propios | null>(null);
  const [obuma, setObuma] = useState<FormObuma | null>(null);
  const [categorias, setCategorias] = useState<Lista[]>([]);
  const [subcategorias, setSubcategorias] = useState<Lista[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [errorGuardar, setErrorGuardar] = useState<string | null>(null);
  const [confirmado, setConfirmado] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const url = `/api/compras/${negocioId}/sku/${skuId}`;

  const cargar = useCallback(async () => {
    try {
      const d = await fetch(url).then(r => r.json());
      if (!d.success) throw new Error(d.error || 'No se pudieron leer los datos del SKU.');
      const f: FichaSku = d.ficha;
      // Si llega una segunda respuesta (en desarrollo React carga dos veces), no pisa lo que ya se escribió.
      setFicha(x => x ?? f); setPropios(x => x ?? propiosDe(f));
      setObuma(x => x ?? (f.obuma && { ...f.obuma, costoNeto: String(f.obuma.costoNeto), ventaNeta: String(f.obuma.ventaNeta) }));
      if (f.obuma) {
        // Sin las listas igual se puede editar el resto.
        const c = await fetch('/api/compras/obuma-subcategorias').then(r => r.json()).catch(() => null);
        if (c?.success) { setCategorias(c.categorias || []); setSubcategorias(c.subcategorias || []); }
      }
    } catch (e: any) { setError(e.message); }
  }, [url]);
  useEffect(() => { void cargar(); }, [cargar]);

  // Qué cambió, para mostrarlo antes de guardar y mandar solo eso.
  const cambios: { rotulo: string; antes: string; ahora: string }[] = [];
  const cuerpo: Record<string, unknown> = {};
  const cuerpoObuma: Partial<DatosObumaSku> = {};
  if (ficha && propios) {
    const antes = propiosDe(ficha);
    for (const [k, rotulo] of [['skuPropio', 'SKU'], ...LOCALES] as [keyof Propios, string][]) {
      if (propios[k].trim() === antes[k]) continue;
      cuerpo[k] = propios[k].trim(); cambios.push({ rotulo, antes: antes[k], ahora: propios[k].trim() });
    }
  }
  if (ficha?.obuma && obuma) {
    const hoy = ficha.obuma;
    const poner = <K extends keyof DatosObumaSku>(k: K, valor: DatosObumaSku[K], rotulo: string, texto: (v: DatosObumaSku[K]) => string) => {
      if (valor === hoy[k]) return;
      cuerpoObuma[k] = valor; cambios.push({ rotulo, antes: texto(hoy[k]), ahora: texto(valor) });
    };
    const nombreDe = (xs: Lista[]) => (id: string) => xs.find(x => x.id === id)?.nombre ?? id;
    poner('nombre', obuma.nombre.trim(), 'Nombre', String);
    poner('descripcion', obuma.descripcion.trim(), 'Descripción', String);
    poner('categoriaId', obuma.categoriaId, 'Categoría', nombreDe(categorias));
    poner('subcategoriaId', obuma.subcategoriaId, 'Subcategoría', nombreDe(subcategorias));
    poner('costoNeto', Number(obuma.costoNeto), 'Costo neto', clp);
    poner('ventaNeta', Number(obuma.ventaNeta), 'Venta neta', clp);
    for (const [k, rotulo] of OPCIONES) poner(k, obuma[k], rotulo, v => (v ? 'sí' : 'no'));
  }
  const tocaObuma = Object.keys(cuerpoObuma).length > 0;
  const faltaConfirmar = tocaObuma && !!ficha?.avisoCompartido && !confirmado;
  const errores = {
    nombre: obuma && !obuma.nombre.trim() ? 'Escribe el nombre del producto.' : null,
    costo: cuerpoObuma.costoNeto === 0 ? 'El costo debe ser mayor que cero.' : null,
    subcategoria: obuma && !obuma.subcategoriaId ? 'Elige la subcategoría.' : null,
    sku: propios && !propios.skuPropio.trim() ? 'Escribe el SKU.' : null,
  };
  const puedeGuardar = cambios.length > 0 && !faltaConfirmar && !guardando && !Object.values(errores).some(Boolean);

  const guardar = async () => {
    setGuardando(true); setErrorGuardar(null);
    try {
      const d = await fetch(url, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...cuerpo, ...(tocaObuma ? { obuma: cuerpoObuma, confirmaCompartido: confirmado } : {}) }),
      }).then(r => r.json());
      if (!d.success) throw new Error(d.error || 'No se pudo guardar.');
      if (d.aviso) toast.error('SKU guardado, pero revisa Obuma', d.aviso);
      else toast.success('SKU actualizado', tocaObuma ? 'El cambio quedó guardado en Obuma.' : undefined);
      onGuardado();
    } catch (e: any) { setErrorGuardar(e.message); setGuardando(false); }
  };

  const monto = (k: 'costoNeto' | 'ventaNeta', rotulo: string, referencia: number | null, nombreReferencia: string, errorCampo: string | null) => obuma && (
    <div>
      <label htmlFor={`sku-${k}`} className={ROTULO}>{rotulo}</label>
      <input id={`sku-${k}`} inputMode="numeric" value={obuma[k] === '' ? '' : Number(obuma[k]).toLocaleString('es-CL')} className={`${CAMPO} text-right tabular-nums`}
        onChange={e => setObuma({ ...obuma, [k]: e.target.value.replace(/\D/g, '').slice(0, 12) })} />
      {errorCampo ? <p className="text-xs text-urgente mt-1">{errorCampo}</p>
        : referencia != null && Math.round(referencia) !== Number(obuma[k]) && (
          <p className="text-xs text-tinta-2 mt-1 dark:text-slate-400">{nombreReferencia}: {clp(Math.round(referencia))}{' '}
            <button type="button" onClick={() => setObuma({ ...obuma, [k]: String(Math.round(referencia)) })} className="font-medium text-marca hover:underline">Usar este</button>
          </p>
        )}
    </div>
  );

  return (
    <Modal open onClose={() => { if (!guardando) onClose(); }} title={`Editar SKU${ficha ? ` ${ficha.skuPropio}` : ''}`} subtitle={producto}
      footer={<>
        {faltaConfirmar && <p className="mr-auto min-w-0 text-xs text-alerta">Baja y confirma el aviso para poder guardar.</p>}
        <Boton onClick={onClose} disabled={guardando}>Cancelar</Boton>
        <Boton variante="primario" onClick={guardar} disabled={!puedeGuardar} icono={guardando ? <Loader2 size={16} className="animate-spin" /> : undefined}>{guardando ? 'Guardando…' : 'Guardar cambios'}</Boton>
      </>}>
      {error ? (
        <div className="space-y-3"><p className="text-sm text-urgente">{error}</p><Boton onClick={() => { setError(null); void cargar(); }}>Reintentar</Boton></div>
      ) : !ficha || !propios ? (
        <div className="space-y-3" aria-label="Leyendo los datos de Obuma"><Esqueleto className="h-9" /><Esqueleto className="h-20" /><Esqueleto className="h-9" /></div>
      ) : (
        <div className="space-y-4">
          {ficha.enlazado && !obuma && <Banner variante="warning">Este producto ya no existe en Obuma. Aquí solo puedes editar los datos de Licitank; usa «Verificar vínculo» para limpiarlo.</Banner>}
          {obuma && (
            <>
              {ficha.ordenes.length > 0 && <Banner variante="info">Ya está en la orden de compra {ficha.ordenes.join(', ')}. Este cambio no corrige las órdenes ya emitidas: para el nombre, usa «Usar el nombre del SKU en las líneas» en «Modificar OC».</Banner>}
              <div>
                <label htmlFor="sku-nombre" className={ROTULO}>Nombre en Obuma</label>
                <input id="sku-nombre" value={obuma.nombre} maxLength={200} onChange={e => setObuma({ ...obuma, nombre: e.target.value.toUpperCase() })} className={CAMPO} />
                {errores.nombre && <p className="text-xs text-urgente mt-1">{errores.nombre}</p>}
              </div>
              <div>
                <label htmlFor="sku-descripcion" className={ROTULO}>Descripción <span className="font-normal text-tinta-2 dark:text-slate-400">(opcional; sale en las órdenes de compra)</span></label>
                <textarea id="sku-descripcion" rows={2} maxLength={1000} value={obuma.descripcion} onChange={e => setObuma({ ...obuma, descripcion: e.target.value })} className={`${CAMPO} h-auto py-2 resize-y`} />
              </div>
              {categorias.length > 0 && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <p className={ROTULO}>Categoría</p>
                    <Select value={obuma.categoriaId} options={categorias.map(c => ({ value: c.id, label: c.nombre }))}
                      onChange={v => setObuma({ ...obuma, categoriaId: v, subcategoriaId: v === ficha.obuma!.categoriaId ? ficha.obuma!.subcategoriaId : '' })} />
                  </div>
                  <div>
                    <p className={ROTULO}>Subcategoría</p>
                    <Select value={obuma.subcategoriaId} options={subcategorias.filter(s => s.categoriaId === obuma.categoriaId).map(s => ({ value: s.id, label: s.nombre }))}
                      onChange={v => setObuma({ ...obuma, subcategoriaId: v })} />
                    {errores.subcategoria && <p className="text-xs text-urgente mt-1">{errores.subcategoria}</p>}
                  </div>
                </div>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {monto('costoNeto', 'Costo neto', costoAprobado, 'Costo de la compra', errores.costo)}
                {monto('ventaNeta', 'Venta neta', ventaLicitacion, 'Venta de la licitación', null)}
              </div>
              <div className="flex flex-wrap gap-x-5 gap-y-2">
                {OPCIONES.map(([k, rotulo]) => (
                  <label key={k} className="flex items-center gap-2 text-sm cursor-pointer">
                    <input type="checkbox" checked={obuma[k]} onChange={e => setObuma({ ...obuma, [k]: e.target.checked })} className="accent-teal-600" /> {rotulo}
                  </label>
                ))}
              </div>
            </>
          )}
          <div className={`grid grid-cols-1 sm:grid-cols-2 gap-3 ${obuma ? 'border-t border-linea pt-4 dark:border-slate-800' : ''}`}>
            {!ficha.enlazado && (
              <div className="sm:col-span-2">
                <label htmlFor="sku-codigo" className={ROTULO}>SKU</label>
                <input id="sku-codigo" value={propios.skuPropio} maxLength={80} onChange={e => setPropios({ ...propios, skuPropio: e.target.value })} className={CAMPO} />
                {errores.sku && <p className="text-xs text-urgente mt-1">{errores.sku}</p>}
              </div>
            )}
            {LOCALES.map(([k, rotulo, largo]) => (
              <div key={k}>
                <label htmlFor={`sku-${k}`} className={ROTULO}>{rotulo} <span className="font-normal text-tinta-2 dark:text-slate-400">(opcional)</span></label>
                <input id={`sku-${k}`} value={propios[k]} maxLength={largo} onChange={e => setPropios({ ...propios, [k]: e.target.value })} className={CAMPO} />
              </div>
            ))}
            {obuma && <p className="sm:col-span-2 text-xs text-tinta-2 dark:text-slate-400">Estos cuatro datos se guardan solo en Licitank. Si la marca o el modelo van en el nombre, corrígelos también arriba.</p>}
          </div>
          {cambios.length > 0 && (
            <div className="border-t border-linea pt-4 dark:border-slate-800" data-testid="sku-cambios">
              <p className="text-[13px] font-semibold text-tinta mb-1.5 dark:text-slate-100">Lo que va a cambiar</p>
              <ul className="space-y-1 text-[13px]">
                {cambios.map(c => <li key={c.rotulo} className="break-words"><span className="text-tinta-2 dark:text-slate-400">{c.rotulo}: </span><span className="line-through text-tinta-2 dark:text-slate-400">{c.antes || 'vacío'}</span> → <b className="font-semibold">{c.ahora || 'vacío'}</b></li>)}
              </ul>
            </div>
          )}
          {tocaObuma && ficha.avisoCompartido && (
            <label className="flex items-start gap-2 text-[13px] text-alerta cursor-pointer">
              <input type="checkbox" checked={confirmado} onChange={e => setConfirmado(e.target.checked)} className="accent-teal-600 mt-0.5" />
              <span>{ficha.avisoCompartido} Confirmo que quiero cambiarlo.</span>
            </label>
          )}
          {errorGuardar && <p role="alert" className="text-sm text-urgente">{errorGuardar}</p>}
        </div>
      )}
    </Modal>
  );
}
