'use client';

// REVISAR LAS OC ANTES DE EMITIRLAS (pedido del dueño, 4-dic): cada orden llega armada desde la compra aprobada, muestra lo que la
// frena y solo se emiten las que la persona marca y confirma. Se crean de a una. Enviarlas al proveedor sigue siendo aparte.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Modal } from '@/app/components/ui/Modal';
import { Boton } from '@/app/components/ui/kit/Boton';
import { Estado } from '@/app/components/ui/kit/Tarjeta';
import { useToast } from '@/app/components/ui/toast';
import { useConfirm } from '@/app/components/ui/confirm';
import { fetchJsonReintento } from '@/app/lib/fetch-reintento';
import { verificarProveedores, olvidarProveedores } from '@/app/lib/compras-estado-proveedor';
import { parsearMontoCL } from '@/app/lib/numeros';
import { METODOS_DESPACHO_OBUMA } from '@/app/lib/obuma-despacho';
import { separarPorCotizacion, motivoNoEmitirPorCotizacion, type CotizacionDeItem, type MargenProyecto } from '@/app/lib/compras-oc-cotizacion-core';
import { idsPorDefecto, repiteOcDeObuma, frenosOc, formaPagoPorNombre, type ItemRevision, type DatosOrden, type EstadoProveedor } from '@/app/lib/compras-oc-revision-core';
import type { SugerenciaOc } from '@/app/lib/compras-oc-sugerencias';
import { CrearProveedorObumaModal, type FormProveedor } from './CrearProveedorObumaModal';
import { useAgrupar } from './AgruparCompra';
import { ElegirExtranjero, type Extranjero } from './ElegirExtranjero';
import { esRutGenericoExtranjero } from '@/app/lib/rut-generico';
import { IconLoader2 as Loader2 } from '@tabler/icons-react';

interface Item extends ItemRevision { cantidad: number; precioUnitario: number; subtotal: number; cotizacion?: CotizacionDeItem | null }
export interface ProveedorRevision {
  clave?: string; cotizacion?: CotizacionDeItem | null;
  proveedorNombre: string; proveedorId: number | null; proveedorRut: string | null; proveedorObumaId?: string | null;
  proveedorDireccion: string | null; proveedorComuna: string | null; proveedorEmail: string | null; proveedorTelefono: string | null;
  proveedorGiro: string | null; proveedorContacto: string | null;
  items: Item[]; subtotal: number; fleteSugerido?: number | null; monedaCotizacion?: string | null; tipoCambioCotizacion?: number | null;
  yaCreada: unknown; ocRealObuma?: { folios: string[]; totalNeto: number } | null;
  posibleDuplicadoObuma: { folio: string | null; referencia: string; fecha: string; total: number } | null;
}
interface Datos {
  proveedores: ProveedorRevision[]; sugeridos: Record<string, SugerenciaOc>; formas: Array<{ id: string; nombre: string }>;
  centros: Array<{ id: string; nombre: string }>; centro: string; monedas: Array<{ id: string; codigo: string }>; cambios: Record<string, number>;
  compraAprobada: boolean; margenEstado: string | null; margen: MargenProyecto | null; proyectoOk: boolean;
}
/** Solo lo que la persona cambió en una orden; lo demás sale de la cotización, la ficha y la última OC. */
interface Cambios { ids?: number[]; formaPagoId?: string; fechaEntrega?: string; metodoDespacho?: string; incluirFlete?: boolean; flete?: string; internacional?: boolean; monedaId?: string; tipoCambio?: string; observacion?: string; confirmaDuplicado?: boolean }

const clp = (n: number) => `$${Math.round(n).toLocaleString('es-CL')}`;
const campo = 'h-9 w-full min-w-0 rounded-lg border border-linea bg-white px-2 text-[13px] text-tinta outline-none focus:ring-2 focus:ring-marca/60 disabled:opacity-60 dark:bg-slate-900 dark:text-slate-100 dark:border-slate-700';
const rotulo = 'block text-[11px] text-tinta-2 dark:text-slate-400 mb-0.5';
const aprobado = (e: string | null | undefined) => e === 'APROBADA' || e === 'APROBADA_CON_MODIFICACION';
const claveDe = (p: ProveedorRevision) => p.clave ?? p.proveedorNombre;
const nombreCorto = (d: string) => d.split(' - ')[0];

export function RevisionOcModal({ negocioId, puedeOperar, oculta, pasos, onCerrar, onEmitida, onProveedores }: {
  negocioId: number; puedeOperar: boolean; pasos?: React.ReactNode; onProveedores?: () => void;
  /** Proveedores que no se emiten por Obuma (OC propia del grupo). */
  oculta?: (p: ProveedorRevision) => boolean; onCerrar: () => void; onEmitida: () => void;
}) {
  const toast = useToast();
  const confirmar = useConfirm();
  const [agrupar] = useAgrupar(negocioId);
  const [datos, setDatos] = useState<Datos | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [estados, setEstados] = useState<Record<string, EstadoProveedor>>({});
  const [cambios, setCambios] = useState<Record<string, Cambios>>({});
  const [fechaTodas, setFechaTodas] = useState('');
  const [despachoTodas, setDespachoTodas] = useState('');
  const [centro, setCentro] = useState<string | null>(null);
  const [marcadas, setMarcadas] = useState<string[]>([]);
  const [abierta, setAbierta] = useState<string | null>(null);
  const [emitiendo, setEmitiendo] = useState<{ hechas: number; total: number } | null>(null);
  const [resultados, setResultados] = useState<Array<{ clave: string; proveedor: string; ok: boolean; texto: string }>>([]);
  const [rutEscrito, setRutEscrito] = useState<Record<string, string>>({});
  const [guardandoRut, setGuardandoRut] = useState<string | null>(null);
  const [crearProv, setCrearProv] = useState<Partial<FormProveedor> | null>(null);
  const [creandoPara, setCreandoPara] = useState('');
  const ocupado = useRef(false);   // confirmando o emitiendo: Escape no cierra la revisión

  const cargar = useCallback(async () => {
    try {
      const [oc, apr, rep, fp]: any[] = await Promise.all([
        fetchJsonReintento(`/api/compras/${negocioId}/orden-compra-obuma?revision=1`), fetchJsonReintento(`/api/compras/${negocioId}/aprobaciones`),
        fetchJsonReintento(`/api/compras/${negocioId}/reparto`), fetchJsonReintento('/api/compras/obuma-formas-pago'),
      ]);
      const fallo = [oc, apr, rep, fp].find(d => !d.success);
      if (fallo) throw new Error(fallo.error || 'No se pudo leer la información de las órdenes.');
      setDatos({
        proveedores: oc.proveedores || [], sugeridos: oc.sugeridos || {}, formas: fp.formas || [], centros: oc.centrosCosto || [], centro: oc.centroCosto?.id ?? '',
        monedas: oc.monedas || [], cambios: oc.tiposCambioHoy || {}, compraAprobada: aprobado(apr.compra?.estado), margenEstado: apr.margen?.estado ?? null,
        margen: apr.margenActual ?? null, proyectoOk: !!rep.reparto?.carpetaProyectoCreadaAt,
      });
      setError(null);
      void verificarProveedores(negocioId, (oc.proveedores || []).filter((p: ProveedorRevision) => !p.yaCreada), (n, e) => setEstados(x => ({ ...x, [n]: e })));
    } catch (e: any) { setError(e.message); }
  }, [negocioId]);
  useEffect(() => { void cargar(); }, [cargar]);

  const compuertasOk = !!datos && datos.compraAprobada && aprobado(datos.margenEstado);
  // Sin las dos aprobaciones solo se puede emitir por cotización (lo aprobado producto a producto).
  const porCot = !compuertasOk || agrupar === 'cotizacion';
  const todas = (datos?.proveedores ?? []).filter(p => !oculta?.(p));
  const separadas: ProveedorRevision[] = porCot ? separarPorCotizacion<Item, ProveedorRevision>(todas) : todas;
  const pendientes = separadas.filter(p => !p.yaCreada && (!p.ocRealObuma || p.items.some(i => i.enOcObuma === false)));

  const ordenDe = (p: ProveedorRevision) => {
    const k = claveDe(p), c = cambios[k] ?? {}, s = datos!.sugeridos[p.proveedorNombre];
    const deCotizacion = porCot && !!p.cotizacion && !p.ocRealObuma;
    const ids = c.ids ?? idsPorDefecto(p, { compuertasOk, deCotizacion });
    const monedaCot = p.monedaCotizacion ? datos!.monedas.find(m => m.codigo === p.monedaCotizacion) : undefined;
    const internacional = c.internacional ?? !!monedaCot;
    const monedaId = c.monedaId ?? monedaCot?.id ?? '';
    const tcSugerido = p.tipoCambioCotizacion ?? datos!.cambios[datos!.monedas.find(m => m.id === monedaId)?.codigo ?? ''];
    const tipoCambio = c.tipoCambio ?? (tcSugerido ? String(tcSugerido) : '');
    const incluirFlete = c.incluirFlete ?? !!p.fleteSugerido;
    const fleteTexto = c.flete ?? (p.fleteSugerido ? String(Math.round(p.fleteSugerido)) : '');
    const d: DatosOrden = {
      formaPagoId: c.formaPagoId ?? formaPagoPorNombre(datos!.formas, s?.formaPago),
      fechaEntrega: c.fechaEntrega ?? fechaTodas, metodoDespacho: c.metodoDespacho ?? (despachoTodas || s?.metodoDespacho || ''),
      incluirFlete, flete: incluirFlete ? parsearMontoCL(fleteTexto) : null, internacional, monedaId, tipoCambio: Number(tipoCambio.replace(',', '.')),
      confirmaDuplicado: !!c.confirmaDuplicado,
    };
    const marcados = p.items.filter(i => ids.includes(i.productoId));
    const frenos = frenosOc(p, ids, d, {
      proyectoOk: datos!.proyectoOk, compuertasOk, deCotizacion, proveedor: estados[p.proveedorNombre] ?? 'cargando',
      motivoCotizacion: deCotizacion ? motivoNoEmitirPorCotizacion(marcados, { compraAprobada: datos!.compraAprobada, margenEstado: datos!.margenEstado, margen: datos!.margen, minimo: 20 }) : null,
    });
    return { k, c, s, d, ids, marcados, frenos, deCotizacion, fleteTexto, tipoCambio, neto: marcados.reduce((x, i) => x + i.subtotal, 0) + (d.flete ?? 0) };
  };
  const ordenes = datos ? pendientes.map(p => ({ p, ...ordenDe(p) })) : [];
  const listas = ordenes.filter(o => !o.frenos.length);
  const elegidas = listas.filter(o => marcadas.includes(o.k));
  const total = elegidas.reduce((s, o) => s + o.neto, 0);
  const editar = (k: string, x: Cambios) => setCambios(c => ({ ...c, [k]: { ...c[k], ...x } }));

  const guardarRut = async (p: ProveedorRevision, extranjero?: Extranjero) => {
    const rut = extranjero ? '55.555.555-5' : (rutEscrito[p.proveedorNombre] ?? '').trim();
    if (!rut) return;
    if (extranjero) {
      ocupado.current = true;
      const ok = await confirmar({ titulo: `¿Usar «${extranjero.nombre}»?`, mensaje: `Es el proveedor extranjero que ya está en Obuma. La cotización de «${p.proveedorNombre}» quedará con ese nombre y el RUT 55.555.555-5.`, confirmarLabel: 'Usar este' });
      ocupado.current = false;
      if (!ok) return;
    }
    setGuardandoRut(p.proveedorNombre);
    try {
      const r = await fetch(`/api/compras/${negocioId}/orden-compra-obuma/proveedor`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ proveedorNombre: p.proveedorNombre, rut, obumaId: extranjero?.obumaId }) });
      const d = await r.json();
      if (!r.ok || !d.success) throw new Error(d.error || 'No se pudo guardar el RUT');
      toast.success(d.existe ? 'Proveedor encontrado en Obuma' : 'RUT guardado: falta crear el proveedor en Obuma', d.existe ? `Se llama «${d.nombre}».` : '');
      olvidarProveedores(); await cargar();
    } catch (e: any) { toast.error('No se pudo guardar el RUT', e.message); } finally { setGuardandoRut(null); }
  };

  const emitir = async () => {
    const lote = elegidas;
    if (!lote.length) return;
    ocupado.current = true;
    const ok = await confirmar({
      titulo: lote.length === 1 ? '¿Emitir 1 orden de compra en Obuma?' : `¿Emitir ${lote.length} órdenes de compra en Obuma?`,
      mensaje: `Total ${clp(total)} neto. Se crean de verdad en Obuma, de a una. No se envían al proveedor.`,
      lista: lote.map(o => `${o.p.proveedorNombre} · ${o.marcados.length} producto(s) · ${clp(o.neto)}`),
      confirmarLabel: 'Emitir en Obuma',
    });
    if (!ok) { ocupado.current = false; return; }
    setResultados([]);
    setEmitiendo({ hechas: 0, total: lote.length });
    for (const [i, o] of lote.entries()) {
      let res: { ok: boolean; texto: string };
      try {
        const r = await fetch(`/api/compras/${negocioId}/orden-compra-obuma`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            proveedorNombre: o.p.proveedorNombre, proveedorRut: o.p.proveedorRut, porCotizacion: o.deCotizacion || undefined, productoIds: o.ids,
            formaPagoId: o.d.formaPagoId, fechaEntrega: o.d.fechaEntrega, metodoDespacho: o.d.metodoDespacho, centroCostoId: (centro ?? datos!.centro) || undefined,
            incluirFlete: o.d.incluirFlete, fleteMonto: o.d.incluirFlete ? o.fleteTexto : null, observacion: o.c.observacion?.trim() || undefined,
            internacional: o.d.internacional, monedaId: o.d.internacional ? o.d.monedaId : undefined, tipoCambio: o.d.internacional ? o.tipoCambio : undefined,
            confirmarPeseADuplicado: o.d.confirmaDuplicado || undefined,
          }),
        });
        const d = await r.json().catch(() => ({}));
        if (!r.ok || !d.success) throw new Error(d.error || 'No se pudo crear. Antes de reintentar, mira en Obuma si quedó creada.');
        res = { ok: true, texto: `OC ${d.folio ?? d.obumaCompraOcId} creada · ${clp(d.total)} con IVA${d.advertencia ? ` · ${d.advertencia}` : ''}` };
      } catch (e: any) { res = { ok: false, texto: e.message }; }
      setResultados(x => [...x, { clave: o.k, proveedor: o.p.proveedorNombre, ...res }]);
      setEmitiendo({ hechas: i + 1, total: lote.length });
    }
    setMarcadas([]);
    await cargar();
    setEmitiendo(null);
    ocupado.current = false;
    onEmitida();
  };

  const conOrden = separadas.length - pendientes.length;
  const sinProveedor = new Set(ordenes.filter(o => ['sin_rut', 'no_existe'].includes(estados[o.p.proveedorNombre])).map(o => o.p.proveedorNombre)).size;
  return (
    <>
      <Modal open onClose={() => { if (!ocupado.current && !crearProv) onCerrar(); }} sinCerrar={!!emitiendo} size="xl" title="Revisar las órdenes de compra"
        subtitle="Cada orden viene armada con lo aprobado. Revisa, marca las correctas y emítelas. Nada se emite solo."
        footer={<>
          <span className="mr-auto text-xs text-tinta-2 dark:text-slate-400 tabular-nums">{datos ? `${listas.length} de ${ordenes.length} listas · ${elegidas.length} ${elegidas.length === 1 ? 'marcada' : 'marcadas'}${elegidas.length ? ` · ${clp(total)} neto` : ''}` : ''}</span>
          <Boton variante="fantasma" onClick={onCerrar} disabled={!!emitiendo}>Cerrar</Boton>
          <Boton variante="primario" onClick={() => void emitir()} disabled={!puedeOperar || !elegidas.length || !!emitiendo}
            icono={emitiendo ? <Loader2 size={16} className="animate-spin" /> : undefined}>
            {emitiendo ? `Emitiendo ${emitiendo.hechas} de ${emitiendo.total}…` : `Emitir las marcadas (${elegidas.length})`}
          </Boton>
        </>}>
        <div className="@container space-y-3" data-testid="revision-oc">
          {pasos && <fieldset disabled={!!emitiendo} className="min-w-0">{pasos}</fieldset>}
          {onProveedores && sinProveedor > 0 && !emitiendo && <p className="text-[13px] text-alerta">{sinProveedor === 1 ? '1 proveedor todavía no está en Obuma.' : `${sinProveedor} proveedores todavía no están en Obuma.`} <button type="button" className="font-medium text-marca" onClick={onProveedores}>Crearlos con la ficha leída de su cotización</button></p>}
          {error && <p className="text-[13px] text-urgente">{error} <button type="button" onClick={() => void cargar()} className="font-medium text-marca underline">Reintentar</button></p>}
          {!datos && !error && <p className="flex items-center justify-center gap-2 py-10 text-[13px] text-tinta-2"><Loader2 size={16} className="animate-spin" /> Armando las órdenes y leyendo Obuma…</p>}
          {resultados.length > 0 && (
            <ul className="rounded-xl border border-linea dark:border-slate-700 px-4 py-3 space-y-1 text-[13px]" role="status" data-testid="revision-oc-resultados">
              {resultados.map(r => <li key={r.clave}><Estado color={r.ok ? '#059669' : '#dc2626'}><b className="font-medium text-tinta dark:text-slate-100">{r.proveedor}</b></Estado> <span className={r.ok ? 'text-tinta-2 dark:text-slate-300' : 'text-urgente'}>{r.texto}</span></li>)}
            </ul>
          )}
          {datos && (<>
            {!datos.proyectoOk && <p className="text-[13px] text-alerta">Primero vincula el proyecto de Obuma de esta licitación (arriba de «Órdenes de compra»). Sin él no se puede emitir ninguna.</p>}
            <div className="grid gap-3 @2xl:grid-cols-3">
              <label><span className={rotulo}>Fecha de entrega (para todas)</span>
                <input type="date" className={campo} value={fechaTodas} min={new Date().toLocaleDateString('sv-SE')} onChange={e => setFechaTodas(e.target.value)} data-testid="revision-oc-fecha" /></label>
              <label><span className={rotulo}>Despacho (para todas)</span>
                <select className={campo} value={despachoTodas} onChange={e => setDespachoTodas(e.target.value)}>
                  <option value="">El último usado con cada proveedor</option>
                  {METODOS_DESPACHO_OBUMA.map(m => <option key={m} value={m}>{m}</option>)}
                </select></label>
              <label><span className={rotulo}>Centro de costo</span>
                <select className={campo} value={centro ?? datos.centro} onChange={e => setCentro(e.target.value)}>
                  <option value="">Sin centro de costo</option>
                  {datos.centros.map(c => <option key={c.id} value={c.id}>{c.nombre}{c.id === datos.centro ? ' (el de esta licitación)' : ''}</option>)}
                </select>
                <span className="block mt-0.5 text-[11px] text-alerta">La API de Obuma hasta ahora no lo guarda: si la orden queda «Ninguno», elígelo en Obuma.</span></label>
            </div>
            <div className="flex items-center gap-3 flex-wrap text-xs text-tinta-2 dark:text-slate-400">
              <Boton tamano="sm" onClick={() => setMarcadas(listas.map(o => o.k))} disabled={!listas.length || !!emitiendo}>Marcar las {listas.length} listas</Boton>
              {marcadas.length > 0 && <button type="button" className="font-medium text-marca" onClick={() => setMarcadas([])}>Desmarcar</button>}
              {conOrden > 0 && <span>{conOrden === 1 ? '1 ya tiene orden y no se repite aquí.' : `${conOrden} ya tienen orden y no se repiten aquí.`}</span>}
            </div>
            {!ordenes.length && <p className="py-8 text-center text-[13px] text-tinta-2">{separadas.length ? 'Todas las compras ya tienen su orden.' : 'Todavía no hay una compra elegida: las órdenes salen de ella.'}</p>}
            {ordenes.map(({ p, k, c, s, d, ids, marcados, frenos, fleteTexto, tipoCambio, neto }) => {
              const lista = !frenos.length;
              const estado = estados[p.proveedorNombre];
              const repetida = p.posibleDuplicadoObuma || repiteOcDeObuma(p, ids);
              const bloqueada = !!emitiendo;
              return (
                <section key={k} className="rounded-xl border border-linea bg-white shadow-tarjeta px-4 py-3.5 space-y-2.5 dark:bg-slate-900 dark:border-slate-800" data-testid="revision-oc-orden">
                  <div className="flex items-start gap-3 flex-wrap">
                    <input type="checkbox" className="mt-1 h-4 w-4 accent-teal-700 disabled:opacity-40" checked={lista && marcadas.includes(k)} disabled={!lista || bloqueada}
                      onChange={e => setMarcadas(m => e.target.checked ? [...m, k] : m.filter(x => x !== k))} aria-label={`Marcar la orden de ${p.proveedorNombre}`} />
                    <div className="flex-1 min-w-[220px]">
                      <p className="text-[14px] font-semibold text-tinta dark:text-slate-50">{p.proveedorNombre}</p>
                      <p className="text-xs text-tinta-2 dark:text-slate-400">{p.proveedorRut ? `RUT ${p.proveedorRut}` : 'Sin RUT'}{porCot && p.cotizacion ? ` · Cotización ${p.cotizacion.numero}` : ''}{' · '}
                        <button type="button" className="font-medium text-marca" aria-expanded={abierta === k} onClick={() => setAbierta(abierta === k ? null : k)}>
                          {marcados.length === p.items.length ? `${p.items.length} producto(s)` : `${marcados.length} de ${p.items.length} productos`} · {abierta === k ? 'ocultar' : 'ver'}
                        </button></p>
                    </div>
                    <div className="text-right">
                      <p className="text-[15px] font-semibold tabular-nums text-tinta dark:text-slate-50">{clp(neto)}</p>
                      <p className="text-[11px] text-tinta-3">{d.internacional ? 'en pesos; sale en moneda extranjera' : 'neto + IVA'}</p>
                    </div>
                  </div>
                  <p className="text-xs text-tinta-2 dark:text-slate-300">
                    <Estado color={lista ? '#059669' : estado === 'cargando' ? '#94a3b8' : '#d97706'}>{lista ? 'Lista para emitir' : 'Antes de emitir:'}</Estado>
                    {!lista && <span className="text-alerta"> {frenos.join(' · ')}</span>}
                  </p>
                  {estado === 'sin_rut' && (
                    <div className="flex items-center gap-2 flex-wrap">
                      <input className={`${campo} !w-52`} placeholder="Ej. 76.123.456-7" aria-label={`RUT de ${p.proveedorNombre}`} value={rutEscrito[p.proveedorNombre] ?? ''}
                        onChange={e => setRutEscrito(r => ({ ...r, [p.proveedorNombre]: e.target.value }))} onKeyDown={e => { if (e.key === 'Enter') void guardarRut(p); }} />
                      <Boton tamano="sm" disabled={!puedeOperar || guardandoRut === p.proveedorNombre || !(rutEscrito[p.proveedorNombre] ?? '').trim()} onClick={() => void guardarRut(p)}>
                        {guardandoRut === p.proveedorNombre ? 'Buscando…' : 'Guardar RUT y buscar en Obuma'}
                      </Boton>
                    </div>
                  )}
                  {(estado === 'sin_rut' ? esRutGenericoExtranjero(rutEscrito[p.proveedorNombre]) : estado === 'no_existe' && esRutGenericoExtranjero(p.proveedorRut)) && (
                    <ElegirExtranjero nombre={p.proveedorNombre} disabled={!puedeOperar || guardandoRut === p.proveedorNombre} onElegir={x => void guardarRut(p, x)} />
                  )}
                  {estado === 'error' && (
                    <Boton tamano="sm" onClick={() => void verificarProveedores(negocioId, [p], (n, e) => setEstados(x => ({ ...x, [n]: e })))}>Consultar de nuevo</Boton>
                  )}
                  {estado === 'no_existe' && puedeOperar && (
                    <Boton tamano="sm" onClick={() => (setCreandoPara(p.proveedorNombre), setCrearProv({ rut: p.proveedorRut || '', razonSocial: p.proveedorNombre, giro: p.proveedorGiro || '', contacto: p.proveedorContacto || '', direccion: p.proveedorDireccion || '', comuna: p.proveedorComuna || '', telefono: p.proveedorTelefono || '', email: p.proveedorEmail || '', ...(esRutGenericoExtranjero(p.proveedorRut) ? { pais: '' } : {}) }))}>
                      Crear proveedor en Obuma
                    </Boton>
                  )}
                  {abierta === k && (
                    <ul className="border-t border-linea dark:border-slate-800 divide-y divide-linea dark:divide-slate-800">
                      {p.items.map(i => (
                        <li key={i.productoId} className="flex items-start gap-2 py-1.5 text-xs">
                          <input type="checkbox" className="mt-0.5 accent-teal-700" checked={ids.includes(i.productoId)} disabled={bloqueada || i.estadoLinea === 'RECHAZADA'}
                            onChange={e => editar(k, { ids: e.target.checked ? [...ids, i.productoId] : ids.filter(x => x !== i.productoId), confirmaDuplicado: false })} aria-label={`Incluir ${nombreCorto(i.descripcion)}`} />
                          <span className="flex-1 min-w-0 text-tinta dark:text-slate-200">{nombreCorto(i.descripcion)}
                            <span className="block text-[11px] text-tinta-2 dark:text-slate-400">{i.obumaCodigoComercial || i.obumaProductoId ? `SKU ${i.obumaCodigoComercial || i.obumaProductoId}` : <span className="text-alerta">sin SKU</span>}
                              {i.estadoLinea === 'RECHAZADA' ? ' · rechazado' : i.aprobado === false ? ' · sin aprobar' : ''}{i.avisoCantidad ? <span className="text-alerta"> · {i.avisoCantidad}</span> : ''}</span></span>
                          <span className="tabular-nums text-tinta-2 dark:text-slate-300 text-right whitespace-nowrap">{i.cantidad} × {clp(i.precioUnitario)}<span className="block font-medium text-tinta dark:text-slate-100">{clp(i.subtotal)}</span></span>
                        </li>
                      ))}
                    </ul>
                  )}
                  <div className="grid gap-2 @xl:grid-cols-2 @4xl:grid-cols-[1fr_150px_1.2fr_1.2fr]">
                    <label><span className={rotulo}>Forma de pago{s?.formaPagoDe && d.formaPagoId && c.formaPagoId === undefined ? s.formaPagoDe === 'ficha' ? ' (de la ficha)' : ' (de la última OC)' : ''}</span>
                      <select className={campo} value={d.formaPagoId} disabled={bloqueada} onChange={e => editar(k, { formaPagoId: e.target.value })}>
                        <option value="">Elegir…</option>
                        {datos.formas.map(f => <option key={f.id} value={f.id}>{f.nombre}</option>)}
                      </select></label>
                    <label><span className={rotulo}>Entrega</span>
                      <input type="date" className={campo} value={d.fechaEntrega} disabled={bloqueada} onChange={e => editar(k, { fechaEntrega: e.target.value || undefined })} /></label>
                    <label><span className={rotulo}>Despacho{!despachoTodas && c.metodoDespacho === undefined && s?.metodoDespacho ? ' (el de la última OC)' : ''}</span>
                      <select className={campo} value={d.metodoDespacho} disabled={bloqueada} onChange={e => editar(k, { metodoDespacho: e.target.value })}>
                        <option value="">Elegir…</option>
                        {METODOS_DESPACHO_OBUMA.map(m => <option key={m} value={m}>{m}</option>)}
                      </select></label>
                    <label><span className={rotulo}>Observación (opcional)</span>
                      <input className={campo} value={c.observacion ?? ''} maxLength={500} disabled={bloqueada} placeholder="Ej. Cotización N° 205734" onChange={e => editar(k, { observacion: e.target.value })} /></label>
                  </div>
                  <div className="flex items-center gap-x-4 gap-y-2 flex-wrap text-xs text-tinta dark:text-slate-200">
                    <label className="flex items-center gap-1.5"><input type="checkbox" className="accent-teal-700" checked={d.incluirFlete} disabled={bloqueada} onChange={e => editar(k, { incluirFlete: e.target.checked })} /> Flete aparte</label>
                    {d.incluirFlete && <input className={`${campo} !w-32`} inputMode="numeric" value={fleteTexto} disabled={bloqueada} placeholder="Monto neto" aria-label="Monto del flete" onChange={e => editar(k, { flete: e.target.value })} />}
                    <label className="flex items-center gap-1.5"><input type="checkbox" className="accent-teal-700" checked={d.internacional} disabled={bloqueada} onChange={e => editar(k, { internacional: e.target.checked })} /> Orden internacional</label>
                    {d.internacional && (<>
                      <select className={`${campo} !w-28`} value={d.monedaId} disabled={bloqueada} aria-label="Moneda" onChange={e => editar(k, { monedaId: e.target.value })}>
                        <option value="">Moneda…</option>{datos.monedas.map(m => <option key={m.id} value={m.id}>{m.codigo}</option>)}
                      </select>
                      <input className={`${campo} !w-32`} inputMode="decimal" value={tipoCambio} disabled={bloqueada} placeholder="Tipo de cambio" aria-label="Tipo de cambio" onChange={e => editar(k, { tipoCambio: e.target.value })} />
                    </>)}
                  </div>
                  {!!repetida && marcados.length > 0 && (
                    <label className="flex items-start gap-1.5 text-xs text-urgente">
                      <input type="checkbox" className="mt-0.5 accent-red-600" checked={d.confirmaDuplicado} disabled={bloqueada} onChange={e => editar(k, { confirmaDuplicado: e.target.checked })} />
                      <span>{p.posibleDuplicadoObuma
                        ? `Hay una OC en Obuma parecida: folio ${p.posibleDuplicadoObuma.folio ?? '—'}, ${clp(p.posibleDuplicadoObuma.total)}, «${p.posibleDuplicadoObuma.referencia}».`
                        : `Este proveedor ya tiene la OC ${p.ocRealObuma!.folios.join(', ')} en Obuma (${clp(p.ocRealObuma!.totalNeto)} neto).`} La revisé: es otra compra y quiero crearla.</span>
                    </label>
                  )}
                </section>
              );
            })}
          </>)}
        </div>
      </Modal>
      {crearProv && <CrearProveedorObumaModal negocioId={negocioId} inicial={crearProv} onCerrar={() => setCrearProv(null)} onCreado={async nuevo => {
        setCrearProv(null);
        // Extranjero creado con otro nombre: se enlaza, porque por RUT no se puede encontrar.
        if (esRutGenericoExtranjero(nuevo.rut)) await fetch(`/api/compras/${negocioId}/orden-compra-obuma/proveedor`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ proveedorNombre: creandoPara, rut: nuevo.rut, nombreObuma: nuevo.razonSocial }) }).catch(() => {});
        olvidarProveedores(); void cargar();
      }} />}
    </>
  );
}
