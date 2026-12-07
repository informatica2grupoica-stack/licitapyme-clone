'use client';

// COMPRA ASISTIDA (pedido del dueño, 4-dic): después de la aprobación, los pasos en orden — proyecto de Obuma, SKU, proveedores y órdenes—
// con lo que falta en cada uno. No obliga a terminar un paso: cada orden se libera cuando tiene sus SKU y su proveedor.
import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchJsonReintento } from '@/app/lib/fetch-reintento';
import { irAFase } from '@/app/compras/[negocioId]/comprasNavegacion';
import { verificarProveedores } from '@/app/lib/compras-estado-proveedor';
import type { EstadoProveedor } from '@/app/lib/compras-oc-revision-core';
import { RevisionSkuModal } from './RevisionSkuModal';
import { RevisionProveedoresModal } from './RevisionProveedoresModal';
import { RevisionOcModal, type ProveedorRevision } from './RevisionOcModal';

export type PasoCompra = 'sku' | 'proveedores' | 'oc';

export function CompraAsistida({ negocioId, puedeOperar, inicial, soloAprobados, oculta, onCerrar, onCambio, onIrACompra }: {
  negocioId: number; puedeOperar: boolean; inicial: PasoCompra; soloAprobados?: boolean;
  oculta?: (p: ProveedorRevision) => boolean; onCerrar: () => void; onCambio: () => void;
  /** Desde «Aprobación y SKU»: proveedores y órdenes se revisan en la pestaña Compra (ahí se sabe cuáles van por OC propia). */
  onIrACompra?: (paso: 'proveedores' | 'oc') => void;
}) {
  const [paso, setPaso] = useState<PasoCompra>(inicial);
  const [proyectoOk, setProyectoOk] = useState<boolean | null>(null);
  const [proveedores, setProveedores] = useState<ProveedorRevision[] | null>(null);
  const [estados, setEstados] = useState<Record<string, EstadoProveedor>>({});
  const ocultaRef = useRef(oculta);
  useEffect(() => { ocultaRef.current = oculta; }, [oculta]);

  const contar = useCallback(async () => {
    try {
      const [oc, rep]: any[] = await Promise.all([fetchJsonReintento(`/api/compras/${negocioId}/orden-compra-obuma`), fetchJsonReintento(`/api/compras/${negocioId}/reparto`)]);
      if (rep.success) setProyectoOk(!!rep.reparto?.carpetaProyectoCreadaAt);
      if (!oc.success) return;
      const lista = (oc.proveedores as ProveedorRevision[]).filter(p => !p.yaCreada && !p.ocRealObuma && !ocultaRef.current?.(p));
      setProveedores(lista);
      await verificarProveedores(negocioId, lista, (n, e) => setEstados(x => ({ ...x, [n]: e })));
    } catch { /* sin conteos: cada paso carga lo suyo y muestra su error */ }
  }, [negocioId]);
  useEffect(() => { void contar(); }, [contar]);
  const cambio = () => { onCambio(); void contar(); };

  const sinSku = proveedores?.flatMap(p => p.items).filter(i => i.aprobado !== false && i.estadoLinea !== 'RECHAZADA' && !i.obumaProductoId && !i.obumaCodigoComercial).length;
  const verificando = Object.values(estados).includes('cargando');
  const porCrear = proveedores && !verificando ? proveedores.filter(p => ['sin_rut', 'no_existe'].includes(estados[p.proveedorNombre])).length : undefined;
  const sinConsultar = proveedores?.filter(p => estados[p.proveedorNombre] === 'error').length ?? 0;
  const lista: Array<[PasoCompra, string, number | undefined, string]> = [
    ['sku', 'SKU', sinSku, 'sin crear'], ['proveedores', 'Proveedores', porCrear, 'por crear'], ['oc', 'Órdenes', proveedores?.length, 'proveedores por comprar'],
  ];
  const pasos = (
    <nav aria-label="Pasos de la compra" className="flex items-stretch gap-1.5 flex-wrap border-b border-linea dark:border-slate-800 pb-3" data-testid="pasos-compra">
      <button type="button" disabled={proyectoOk !== false} onClick={() => { onCerrar(); irAFase('compra'); }}
        className="rounded-lg px-3 py-1.5 text-left enabled:hover:bg-slate-100 dark:enabled:hover:bg-slate-800 focus-visible:ring-2 focus-visible:ring-marca/60">
        <span className="block text-[13px] font-medium text-tinta dark:text-slate-100">1. Proyecto</span>
        <span className={`block text-[11px] ${proyectoOk === false ? 'text-alerta' : 'text-tinta-2 dark:text-slate-400'}`}>{proyectoOk == null ? 'revisando…' : proyectoOk ? 'vinculado' : 'sin vincular · ir a vincularlo'}</span>
      </button>
      {lista.map(([k, titulo, n, que], i) => (
        <button key={k} type="button" onClick={() => (onIrACompra && k !== 'sku' ? onIrACompra(k) : setPaso(k))} aria-current={paso === k ? 'step' : undefined}
          className={`rounded-lg px-3 py-1.5 text-left focus-visible:ring-2 focus-visible:ring-marca/60 ${paso === k ? 'bg-marca-suave dark:bg-slate-800' : 'hover:bg-slate-100 dark:hover:bg-slate-800'}`}>
          <span className={`block text-[13px] font-medium ${paso === k ? 'text-marca' : 'text-tinta dark:text-slate-100'}`}>{i + 2}. {titulo}</span>
          <span className="block text-[11px] tabular-nums text-tinta-2 dark:text-slate-400">{n === undefined ? 'revisando…' : k === 'proveedores' && n === 0 && sinConsultar ? `${sinConsultar} sin consultar` : n === 0 ? 'al día' : `${n} ${que}`}</span>
        </button>
      ))}
    </nav>
  );

  if (paso === 'sku') return <RevisionSkuModal negocioId={negocioId} puedeOperar={puedeOperar} soloAprobados={soloAprobados} pasos={pasos} onCerrar={onCerrar} onCreado={cambio} />;
  if (paso === 'proveedores') return <RevisionProveedoresModal negocioId={negocioId} puedeOperar={puedeOperar} oculta={oculta} pasos={pasos} onCerrar={onCerrar} onCambio={cambio} onSeguir={() => setPaso('oc')} />;
  return <RevisionOcModal negocioId={negocioId} puedeOperar={puedeOperar} oculta={oculta} pasos={pasos} onCerrar={onCerrar} onEmitida={cambio} onProveedores={() => setPaso('proveedores')} />;
}
