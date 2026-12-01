'use client';

// Guía de despacho en Obuma (solo Inversiones Claro, la única empresa con Obuma). Se elige una OC de Obuma del negocio y se arma un
// BORRADOR: productos, SKU y cantidades de la OC con el precio de VENTA del costeo, el cliente (comprador de la OC de Mercado Público),
// la bodega y el transporte, más el JSON exacto que iría a Obuma. Crear emite un documento tributario real (Obuma lo manda al SII):
// lo confirma una persona marcando la casilla. Si se edita algo, hay que actualizar el borrador antes de crear.
// En la ficha queda solo el resumen; crear se hace en un modal (dueño, 30-nov-2026: «como todo lo demás, con nuestros estilos»).
import { useEffect, useState } from 'react';
import { useToast } from '@/app/components/ui/toast';
import { Modal } from '@/app/components/ui/Modal';
import { Select } from '@/app/components/ui/Select';
import { Boton } from '@/app/components/ui/kit/Boton';
import { IconLoader2 as Loader2, IconTruckDelivery as Truck } from '@tabler/icons-react';

interface Oc { folio: string; proveedor: string; total: number; lineas: number }
interface Linea { clave: string; cantidadOc?: number; productoIdObuma: string; sku: string | null; nombre: string; cantidad: number; precioCompraNeto: number; precioNeto: number | null; origenPrecio: 'costeo' | 'manual' | null; subtotalNeto: number }
interface Guia { folioOc: string; lineas: Linea[]; quitadas: Linea[]; totalNeto: number; faltanPrecios: number }
interface Datos {
  clienteRut: string; clienteRazonSocial: string; clienteGiro: string; clienteDireccion: string; clienteComuna: string; clienteRegion: string;
  clienteEmail: string; clienteTelefono: string; clienteContacto: string; direccionDespacho: string; bodegaCodigo: string;
  tipoTraslado: number; tipoDespacho: number; choferRut: string; choferNombre: string; patente: string; rebajarStock: boolean; observacion: string;
  ocMpCodigo: string; ocMpFecha: string;
}
interface Control { bloqueos: string[]; existentes: { folio: string; fecha: string; neto: number }[]; netoYaDespachado: number; netoPendiente: number | null }
interface Respuesta { control: Control | null; guia: Guia; datos: Datos; bodegas: { codigo: string; nombre: string }[]; avisos: string[]; doc: Record<string, unknown>; faltan: string[]; clienteEnObuma: boolean }

const clp = (n: number) => '$' + Math.round(n).toLocaleString('es-CL');
const TRASLADOS: [number, string][] = [[1, 'Operación constituye venta'], [2, 'Ventas por efectuar'], [3, 'Consignaciones'], [4, 'Entrega gratuita'], [5, 'Traslado interno'], [6, 'Otros traslados no venta'], [7, 'Guía de devolución']];
const DESPACHOS: [number, string][] = [[1, 'Por cuenta del cliente'], [2, 'Nosotros a instalaciones del cliente'], [3, 'Nosotros a otras instalaciones']];

const ENTRADA = 'h-9 w-full rounded-lg border bg-white px-3 text-sm text-tinta outline-none focus:ring-2 focus:ring-marca/60 dark:bg-slate-900 dark:text-slate-100';
const BORDE = 'border-linea dark:border-slate-700';
const ROTULO = 'block mb-1 text-[13px] font-medium text-tinta dark:text-slate-200';
const SECCION = 'border-t border-linea dark:border-slate-800 pt-4 space-y-3';
const TITULO = 'text-[13px] font-semibold text-tinta dark:text-slate-100';
const SUAVE = 'text-tinta-2 dark:text-slate-400';

function Campo({ label, value, onChange, ancho = '', opcional = false, tipo = 'text' }: { label: string; value: string; onChange: (v: string) => void; ancho?: string; opcional?: boolean; tipo?: string }) {
  return (
    <label className={`block min-w-0 ${ancho}`}>
      <span className={ROTULO}>{label}{opcional && <span className={`font-normal ${SUAVE}`}> (opcional)</span>}</span>
      <input type={tipo} value={value} onChange={e => onChange(e.target.value)} className={`${ENTRADA} ${value.trim() || opcional ? BORDE : 'border-amber-400'}`} />
    </label>
  );
}

interface GuiaEmitida {
  folio: string; fecha: string; neto: number; total: number; anulada: boolean; facturada: boolean;
  pdf: string | null; xml: string | null; pdfPideSesion: boolean; entregadoSii: boolean; aceptadoSii: boolean; enviadoReceptor: boolean; aceptadoReceptor: boolean;
}

function estadoSii(g: GuiaEmitida): { texto: string; punto: string } {
  if (g.anulada) return { texto: 'Anulada', punto: 'bg-slate-400' };
  if (g.aceptadoSii) return { texto: 'Aceptada por el SII', punto: 'bg-exito' };
  if (g.entregadoSii) return { texto: 'En revisión en el SII', punto: 'bg-alerta' };
  return { texto: 'Aún no llega al SII', punto: 'bg-alerta' };
}

/** Guías de despacho ya emitidas en Obuma para este negocio (desde aquí o a mano), con su PDF y estado ante el SII. */
function GuiasEmitidas({ url, recargar }: { url: string; recargar: number }) {
  const [guias, setGuias] = useState<GuiaEmitida[] | null>(null);
  const [error, setError] = useState(false);
  const [sinExtraer, setSinExtraer] = useState(false);
  const [pedidas, setPedidas] = useState(0);   // clics en «Traer guías desde Obuma»
  const [cargando, setCargando] = useState(true);
  const [traidas, setTraidas] = useState<string | null>(null);   // «aaaa-mm-dd hh:mm» de la última vez que se trajeron
  useEffect(() => {
    setCargando(true); setError(false);
    fetch(`${url}?guias=1${recargar || pedidas ? '&actualizar=1' : ''}`).then(x => x.json())
      .then(d => {
        if (!d?.success) { setError(true); return; }
        setSinExtraer(!!d.sinExtraer); setGuias(d.sinExtraer ? null : d.guias); setTraidas(d.consultadoAt ?? null);
      })
      .catch(() => setError(true))
      .finally(() => setCargando(false));
  }, [url, recargar, pedidas]);

  const aviso = cargando ? null
    : error ? 'No se pudieron consultar las guías en Obuma. Vuelve a intentarlo.'
    : sinExtraer ? 'Aún no se traen las guías de esta licitación. Si hiciste una en Obuma, tráela con el botón.'
    : guias?.length === 0 ? 'No se encontraron guías de esta licitación en Obuma.' : null;
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <p className="text-[12.5px] font-semibold text-tinta dark:text-slate-100">Guías emitidas en Obuma
          {traidas && <span className={`font-normal text-xs ${SUAVE}`}> · traídas el {traidas.slice(0, 10).split('-').reverse().join('-')} a las {traidas.slice(11, 16)}</span>}
        </p>
        <Boton tamano="sm" onClick={() => setPedidas(n => n + 1)} disabled={cargando} data-testid="traer-guias"
          icono={cargando ? <Loader2 size={14} className="animate-spin" /> : undefined}>
          {cargando ? 'Buscando…' : 'Traer guías desde Obuma'}
        </Boton>
      </div>
      {aviso && <p className={`text-xs ${SUAVE}`}>{aviso}</p>}
      {!!guias?.length && <div className="overflow-x-auto rounded-lg border border-zinc-200">
        <table className="w-full text-[12.5px]">
          <thead className="bg-zinc-50 text-zinc-500 text-left"><tr>
            <th className="px-3 py-2">Folio</th><th className="px-3 py-2">Fecha</th><th className="px-3 py-2 text-right">Neto</th>
            <th className="px-3 py-2 text-right">Total</th><th className="px-3 py-2">Estado</th><th className="px-3 py-2" />
          </tr></thead>
          <tbody>{guias.map(g => {
            const e = estadoSii(g);
            return (
              <tr key={g.folio} className="border-t border-zinc-100">
                <td className="px-3 py-1.5 font-semibold tabular-nums">{g.folio}</td>
                <td className="px-3 py-1.5 tabular-nums">{g.fecha.split('-').reverse().join('-')}</td>
                <td className="px-3 py-1.5 text-right tabular-nums">{clp(g.neto)}</td>
                <td className="px-3 py-1.5 text-right tabular-nums">{clp(g.total)}</td>
                <td className="px-3 py-1.5">
                  <span className="inline-flex items-center gap-1.5"><span aria-hidden className={`w-1.5 h-1.5 rounded-full ${e.punto}`} />{e.texto}{g.facturada ? ' · Facturada' : ''}</span>
                </td>
                <td className="px-3 py-1.5 text-right whitespace-nowrap">
                  {/* PDF propio desde el XML: abre sin sesión de Obuma (copia de consulta, sin timbre). El oficial queda como enlace a Obuma. */}
                  {g.xml && <a href={`${url}?pdf=${encodeURIComponent(g.folio)}`} target="_blank" rel="noreferrer" className="font-semibold text-teal-700 hover:underline"
                    title="Copia de consulta armada desde el XML de la guía. No lleva el timbre del SII.">Ver PDF</a>}
                  {g.pdf && <a href={g.pdf} target="_blank" rel="noreferrer" className={`${g.xml ? 'ml-3 text-zinc-500' : 'font-semibold text-teal-700'} hover:underline`}
                    title={g.pdfPideSesion ? 'Se abre en Obuma: necesitas tener la sesión de Obuma iniciada en este navegador.' : undefined}>
                    {g.pdfPideSesion ? 'Oficial en Obuma' : 'PDF oficial'}</a>}
                  {!g.pdf && !g.xml && <span className="text-zinc-400">sin PDF</span>}
                  {g.xml && <a href={g.xml} target="_blank" rel="noreferrer" className="ml-3 text-zinc-500 hover:underline">XML</a>}
                </td>
              </tr>
            );
          })}</tbody>
        </table>
      </div>}
    </div>
  );
}

export function GuiaDespachoObumaCard({ negocioId }: { negocioId: number }) {
  const toast = useToast();
  const [ocs, setOcs] = useState<Oc[] | null>(null);
  const [simulando, setSimulando] = useState(false);
  const [abierto, setAbierto] = useState(false);
  const [folio, setFolio] = useState('');
  const [r, setR] = useState<Respuesta | null>(null);
  const [datos, setDatos] = useState<Datos | null>(null);
  const [manual, setManual] = useState<Record<string, string>>({});
  const [sucio, setSucio] = useState(false);
  const [cantidades, setCantidades] = useState<Record<string, string>>({});   // guía parcial: por línea; '0' = quitada
  const [confirmo, setConfirmo] = useState(false);
  const [creada, setCreada] = useState<{ folio: string | null; pdf: string | null; simulada: boolean } | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [sinConfirmar, setSinConfirmar] = useState(false);   // el envío anterior quedó sin respuesta
  const [revisado, setRevisado] = useState(false);
  const [recargarGuias, setRecargarGuias] = useState(0);
  const url = `/api/compras/${negocioId}/guia-despacho-obuma`;

  useEffect(() => {
    fetch(url).then(x => x.json()).then(d => {
      if (d?.success) { setOcs(d.ocs); setSimulando(!!d.simulando); } else setOcs([]);
    }).catch(() => setOcs([]));
  }, [url]);

  const preciosManual = () => Object.fromEntries(Object.entries(manual).map(([k, v]) => [k, Number(v.replace(/[^\d]/g, '')) || 0]).filter(([, v]) => (v as number) > 0));
  const set = <K extends keyof Datos>(k: K, v: Datos[K]) => { setDatos(d => (d ? { ...d, [k]: v } : d)); setSucio(true); setConfirmo(false); };

  const llamar = async (enviar: boolean) => {
    setOcupado(true);
    try {
      const res = await fetch(url, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ folioOc: folio, preciosManual: preciosManual(), cantidades, datos: datos ?? undefined, enviar, guiasVistas: r?.control?.existentes.map(g => g.folio) ?? [], revisadoEnObuma: revisado }),
      });
      const d = await res.json();
      if (res.status === 409) {
        // No se reintenta solo: se explica y hay que actualizar el borrador.
        if (d.sinConfirmar) { setSinConfirmar(true); setRevisado(false); }
        setConfirmo(false); setSucio(true);
      }
      if (!res.ok || !d.success) throw new Error(d.error || 'No se pudo.');
      setR(d); setDatos(d.datos); setSucio(false);
      if (!enviar) setConfirmo(false);
      if (enviar && d.envio) {
        setCreada({ folio: d.envio.folio, pdf: d.envio.pdf, simulada: d.envio.simulada });
        setConfirmo(false);
        if (!d.envio.simulada) setRecargarGuias(n => n + 1);
        toast.success(d.envio.simulada ? 'Guía simulada' : 'Guía creada en Obuma', `Folio ${d.envio.folio ?? '(sin folio en la respuesta)'}`);
      }
    } catch (e: any) { toast.error(enviar ? 'No se pudo crear la guía' : 'No se pudo armar el borrador', e.message); }
    finally { setOcupado(false); }
  };

  // Salir del borrador: descarta lo escrito. No llama a Obuma (nada se había creado).
  const descartar = () => { setFolio(''); setR(null); setDatos(null); setManual({}); setCantidades({}); setSucio(false); setConfirmo(false); setRevisado(false); setCreada(null); };

  if (ocs === null) return null;

  const guia = r?.guia;
  const precioDe = (l: Linea) => l.precioNeto ?? (Number((manual[l.productoIdObuma] || '').replace(/[^\d]/g, '')) || null);
  // La tabla muestra lo que se está editando; `sucio` obliga a actualizar el borrador antes de crear.
  const todas = guia ? [...guia.lineas, ...guia.quitadas] : [];
  const visibles = todas.filter(l => cantidades[l.clave] !== '0');
  const sacadas = todas.filter(l => cantidades[l.clave] === '0');
  const cantidadDe = (l: Linea) => { const t = cantidades[l.clave]; const n = t === undefined ? l.cantidad : Number(t.replace(',', '.')); return Number.isFinite(n) && n > 0 ? n : 0; };
  const cambiarCantidad = (clave: string, v: string | undefined) => {
    setCantidades(c => { const n = { ...c }; if (v === undefined) delete n[clave]; else n[clave] = v; return n; });
    setSucio(true); setConfirmo(false);
  };
  const neto = visibles.reduce((s, l) => s + Math.round((precioDe(l) ?? 0) * cantidadDe(l)), 0);
  const iva = Math.round(neto * 0.19);
  const faltan = r?.faltan ?? [];
  const control = r?.control ?? null;
  const puedeCrear = !!r && !sucio && faltan.length === 0 && !!control && control.bloqueos.length === 0 && (!sinConfirmar || revisado) && confirmo && !ocupado && !creada;

  const motivoCasilla = sucio ? 'actualiza el borrador' : faltan.length > 0 ? 'completa lo que falta' : !control || control.bloqueos.length > 0 ? 'revisa el aviso en rojo' : null;
  const abrir = () => { descartar(); if (ocs.length === 1) setFolio(ocs[0].folio); setAbierto(true); };
  // Cerrar = descartar. Mientras se envía no se puede cerrar: el envío sigue y hay que ver cómo termina.
  const cerrar = () => { if (ocupado) return; descartar(); setAbierto(false); };
  const girador = ocupado ? <Loader2 size={16} className="animate-spin" /> : undefined;
  const pie = creada ? <Boton variante="primario" onClick={cerrar}>Cerrar</Boton> : (
    <>
      {r && motivoCasilla && !ocupado && <p className={`mr-auto text-xs ${SUAVE}`}>Para crear, {motivoCasilla}.</p>}
      <Boton onClick={cerrar} disabled={ocupado} data-testid="cancelar-guia">Cancelar</Boton>
      {!r || sucio
        ? <Boton variante="primario" onClick={() => llamar(false)} disabled={!folio || ocupado} icono={girador}>{ocupado ? 'Revisando…' : r ? 'Actualizar borrador' : 'Ver borrador'}</Boton>
        : <Boton variante="primario" onClick={() => llamar(true)} disabled={!puedeCrear} icono={girador}>{ocupado ? 'Enviando…' : 'Crear guía en Obuma'}</Boton>}
    </>
  );

  return (
    <section className="rounded-xl border border-linea bg-white p-4 space-y-3 shadow-tarjeta dark:bg-slate-900 dark:border-slate-800">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div className="min-w-0">
          <h3 className="flex items-center gap-2 text-[15px] font-semibold text-tinta dark:text-slate-100"><Truck size={18} stroke={1.75} className="text-slate-400" />Guía de despacho en Obuma</h3>
          <p className={`mt-1 text-xs ${SUAVE}`}>{ocs.length === 0
            ? 'Este negocio aún no tiene una orden de compra de Obuma con folio. Cuando la tenga (créala en «Compra y logística» o anota su N°), aquí podrás armar la guía.'
            : 'Se arma con los productos de una orden de compra de Obuma, con el precio de venta del costeo.'}</p>
        </div>
        {ocs.length > 0 && <Boton variante="primario" onClick={abrir} data-testid="abrir-guia">Crear guía de despacho</Boton>}
      </div>
      <GuiasEmitidas url={url} recargar={recargarGuias} />

      <Modal open={abierto} onClose={cerrar} sinCerrar={ocupado} size="lg" title="Crear guía de despacho" footer={pie}
        subtitle={r && !creada ? `Borrador · aún no se envía a Obuma${simulando ? ' · modo simulación' : ''}` : 'Primero se arma un borrador: nada se envía hasta que lo confirmes.'}>
        <div className="space-y-4">
          <div>
            <span className={ROTULO}>Orden de compra de Obuma</span>
            <Select value={folio || null} placeholder="Elige la orden de compra" className="w-full" buttonClassName="w-full" disabled={ocupado || !!creada}
              onChange={x => { descartar(); setFolio(x); }}
              options={ocs.map(o => ({ value: o.folio, label: `OC ${o.folio} · ${o.proveedor}`, description: `${o.lineas} ${o.lineas === 1 ? 'línea' : 'líneas'}` }))} />
          </div>

          {r && guia && datos && (
            <>
              {r.avisos.map((a, n) => <p key={n} className="text-[13px] text-alerta">{a}</p>)}

              <div className={SECCION}>
                <p className={TITULO}>Productos de esta guía</p>
                <ul className="divide-y divide-linea dark:divide-slate-800">
                  {visibles.map(l => {
                    const p = precioDe(l);
                    const bien = cantidadDe(l) > 0 && cantidadDe(l) <= (l.cantidadOc ?? l.cantidad);
                    return (
                      <li key={l.clave} className="py-3 first:pt-0 space-y-2">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <p className="text-[13px] font-medium text-tinta dark:text-slate-100">{l.nombre}</p>
                            <p className={`text-xs ${SUAVE}`}>SKU {l.sku || '—'} · compra {clp(l.precioCompraNeto)} c/u</p>
                          </div>
                          <button type="button" onClick={() => cambiarCantidad(l.clave, '0')} disabled={!!creada} aria-label={`Quitar ${l.nombre}`}
                            className={`text-xs font-medium hover:text-urgente disabled:opacity-50 rounded focus-visible:ring-2 focus-visible:ring-marca/60 ${SUAVE}`}>Quitar</button>
                        </div>
                        <div className="grid grid-cols-3 gap-3 items-start">
                          <label className="block">
                            <span className={`block text-[11px] mb-1 ${SUAVE}`}>Cantidad en esta guía</span>
                            <input inputMode="decimal" aria-label={`Cantidad de ${l.nombre}`} value={cantidades[l.clave] ?? String(l.cantidad)} disabled={!!creada}
                              onChange={e => cambiarCantidad(l.clave, e.target.value === '0' ? '' : e.target.value)}
                              className={`${ENTRADA} text-right tabular-nums ${bien ? BORDE : 'border-urgente'}`} />
                            <span className={`block mt-1 text-[11px] ${bien ? SUAVE : 'text-urgente'}`}>{bien ? `de ${l.cantidadOc ?? l.cantidad} en la OC` : `Pon entre 1 y ${l.cantidadOc ?? l.cantidad}`}</span>
                          </label>
                          <div className="text-right">
                            <span className={`block text-[11px] mb-1 ${SUAVE}`}>Precio venta neto</span>
                            {l.origenPrecio === 'costeo' ? <p className="h-9 leading-9 text-sm tabular-nums text-tinta dark:text-slate-100">{clp(l.precioNeto!)}</p> : (
                              <input inputMode="numeric" aria-label={`Precio de venta de ${l.nombre}`} value={manual[l.productoIdObuma] ?? ''} placeholder="No está en el costeo" disabled={!!creada}
                                onChange={e => { setManual(m => ({ ...m, [l.productoIdObuma]: e.target.value })); setSucio(true); setConfirmo(false); }}
                                className={`${ENTRADA} text-right tabular-nums border-amber-400`} />
                            )}
                          </div>
                          <div className="text-right">
                            <span className={`block text-[11px] mb-1 ${SUAVE}`}>Subtotal</span>
                            <p className="h-9 leading-9 text-sm font-semibold tabular-nums text-tinta dark:text-slate-100">{p != null ? clp(Math.round(p * cantidadDe(l))) : '—'}</p>
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ul>
                {sacadas.map(l => (
                  <p key={l.clave} className={`text-xs ${SUAVE}`}>No va en la guía: {l.nombre} ·{' '}
                    <button type="button" onClick={() => cambiarCantidad(l.clave, undefined)} className="font-medium text-marca hover:text-marca-fuerte">Volver a agregar</button></p>
                ))}
                <dl className="ml-auto w-full max-w-[260px] text-[13px] tabular-nums">
                  <div className="flex justify-between"><dt className={SUAVE}>Neto</dt><dd className="text-tinta dark:text-slate-100">{clp(neto)}</dd></div>
                  <div className="flex justify-between"><dt className={SUAVE}>IVA 19 %</dt><dd className="text-tinta dark:text-slate-100">{clp(iva)}</dd></div>
                  <div className="flex justify-between font-semibold text-tinta dark:text-slate-50"><dt>Total</dt><dd>{clp(neto + iva)}</dd></div>
                </dl>
              </div>

              <div className={SECCION}>
                <p className={TITULO}>Cliente <span className={`ml-1 text-xs font-normal ${SUAVE}`}>{r.clienteEnObuma ? 'ya existe en Obuma: usa sus datos guardados' : 'no existe en Obuma: se crea con estos datos'}</span></p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <Campo label="RUT" value={datos.clienteRut} onChange={x => set('clienteRut', x)} />
                  <Campo label="Razón social" value={datos.clienteRazonSocial} onChange={x => set('clienteRazonSocial', x)} ancho="sm:col-span-2" />
                  <Campo label="Giro" value={datos.clienteGiro} onChange={x => set('clienteGiro', x)} />
                  <Campo label="Dirección" value={datos.clienteDireccion} onChange={x => set('clienteDireccion', x)} ancho="sm:col-span-2" />
                  <Campo label="Comuna" value={datos.clienteComuna} onChange={x => set('clienteComuna', x)} />
                  <Campo label="Región" value={datos.clienteRegion} onChange={x => set('clienteRegion', x)} />
                  <Campo label="Contacto" value={datos.clienteContacto} onChange={x => set('clienteContacto', x)} />
                  <Campo label="Correo" value={datos.clienteEmail} onChange={x => set('clienteEmail', x)} ancho="sm:col-span-2" />
                  <Campo label="Teléfono" value={datos.clienteTelefono} onChange={x => set('clienteTelefono', x)} />
                </div>
              </div>

              <div className={SECCION}>
                <p className={TITULO}>Despacho</p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div><span className={ROTULO}>Bodega de Obuma</span>
                    <Select value={datos.bodegaCodigo || null} placeholder="Elige" className="w-full" buttonClassName="w-full" onChange={x => set('bodegaCodigo', x)}
                      options={r.bodegas.map(b => ({ value: b.codigo, label: `${b.codigo} · ${b.nombre}` }))} /></div>
                  <div><span className={ROTULO}>Tipo de traslado</span>
                    <Select value={String(datos.tipoTraslado)} className="w-full" buttonClassName="w-full" onChange={x => set('tipoTraslado', Number(x))}
                      options={TRASLADOS.map(([n, t]) => ({ value: String(n), label: t }))} /></div>
                  <div><span className={ROTULO}>Quién despacha</span>
                    <Select value={String(datos.tipoDespacho)} className="w-full" buttonClassName="w-full" onChange={x => set('tipoDespacho', Number(x))}
                      options={DESPACHOS.map(([n, t]) => ({ value: String(n), label: t }))} /></div>
                  <Campo opcional label="RUT del chofer" value={datos.choferRut} onChange={x => set('choferRut', x)} />
                  <Campo opcional label="Nombre del chofer" value={datos.choferNombre} onChange={x => set('choferNombre', x)} />
                  <Campo opcional label="Patente" value={datos.patente} onChange={x => set('patente', x)} />
                  <Campo label="Dirección de despacho" value={datos.direccionDespacho} onChange={x => set('direccionDespacho', x)} ancho="sm:col-span-3" />
                  <label className="flex items-center gap-2 text-[13px] text-tinta dark:text-slate-200 sm:col-span-3">
                    <input type="checkbox" className="accent-teal-600" checked={datos.rebajarStock} onChange={e => set('rebajarStock', e.target.checked)} /> Rebajar stock en la bodega
                  </label>
                </div>
              </div>

              <div className={SECCION}>
                <p className={TITULO}>Referencia <span className={`ml-1 text-xs font-normal ${SUAVE}`}>orden de compra del cliente</span></p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <Campo label="OC de Mercado Público" value={datos.ocMpCodigo} onChange={x => set('ocMpCodigo', x)} />
                  <Campo tipo="date" label="Fecha de la OC (envío)" value={datos.ocMpFecha} onChange={x => set('ocMpFecha', x)} />
                </div>
              </div>

              <details className={`border-t border-linea dark:border-slate-800 pt-3 ${SUAVE}`}>
                <summary className="cursor-pointer text-[13px] font-medium">Ver exactamente lo que se manda a Obuma{sucio ? ' (desactualizado)' : ''}</summary>
                <pre className="mt-2 max-h-64 overflow-auto rounded-lg bg-slate-50 dark:bg-slate-800 px-3 py-2 text-[11px] leading-snug">{JSON.stringify(r.doc, null, 2)}</pre>
              </details>

              {sucio ? (
                <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2.5 text-[13px] text-amber-900 dark:bg-amber-950/30 dark:border-amber-900 dark:text-amber-200" data-testid="borrador-desactualizado">
                  <b>Cambiaste el borrador.</b> Pulsa «Actualizar borrador» para revisar las cantidades contra las guías que ya existen. Con eso no se crea ni se envía nada.
                </p>
              ) : (
                <div className={`rounded-lg border px-3 py-2.5 text-[13px] ${!control || control.bloqueos.length ? 'border-red-300 bg-red-50 text-red-800 dark:bg-red-950/30 dark:border-red-900 dark:text-red-200' : control.existentes.length ? 'border-amber-300 bg-amber-50 text-amber-900 dark:bg-amber-950/30 dark:border-amber-900 dark:text-amber-200' : `border-linea dark:border-slate-800 ${SUAVE}`}`} data-testid="control-duplicados">
                  {!control ? <p>No se pudo consultar en Obuma las guías de esta licitación: sin esa revisión no se puede crear. Actualiza el borrador.</p> : (
                    <>
                      <p className="font-semibold">{control.existentes.length === 0 ? 'No encontré guías de venta de esta licitación en Obuma.' : `Esta licitación ya tiene ${control.existentes.length === 1 ? 'una guía' : `${control.existentes.length} guías`} en Obuma:`}</p>
                      {control.existentes.map(g => <p key={g.folio} className="tabular-nums">Guía {g.folio} · {g.fecha.split('-').reverse().join('-')} · {clp(g.neto)} neto</p>)}
                      {control.existentes.length > 0 && control.netoPendiente != null && <p className="tabular-nums">Despachado {clp(control.netoYaDespachado)} · falta {clp(control.netoPendiente)} neto según la OC del cliente.</p>}
                      {control.bloqueos.map(b => <p key={b} className="mt-1 font-semibold">No se puede crear: {b}</p>)}
                    </>
                  )}
                </div>
              )}

              {sinConfirmar && (
                <label className="flex items-start gap-2 text-[13px] text-urgente">
                  <input type="checkbox" className="mt-0.5 accent-teal-600" checked={revisado} onChange={e => setRevisado(e.target.checked)} />
                  <span>El envío anterior quedó sin respuesta. Revisé en Obuma y esa guía <b>no</b> se creó.</span>
                </label>
              )}

              {!sucio && faltan.length > 0 && <p className="text-[13px] text-alerta"><b>Falta para crearla:</b> {faltan.join(', ')}.</p>}
              {creada ? (
                <p className="text-sm text-exito">
                  {creada.simulada ? 'Guía simulada (no se envió nada a Obuma)' : 'Guía creada en Obuma'} · folio <b>{creada.folio ?? 'sin folio en la respuesta'}</b>
                  {creada.pdf && <> · <a href={creada.pdf} target="_blank" rel="noreferrer" className="underline">ver PDF</a></>}
                </p>
              ) : (
                <label className="flex items-start gap-2 text-[13px] text-tinta dark:text-slate-200">
                  <input type="checkbox" className="mt-0.5 accent-teal-600" checked={confirmo} disabled={motivoCasilla != null} onChange={e => setConfirmo(e.target.checked)} />
                  <span>{simulando ? 'Revisé el borrador (modo simulación: no se envía nada a Obuma).' : `Revisé el borrador${control?.existentes.length ? ' y las guías que ya existen: este es otro despacho y nadie lo está haciendo a mano' : ' y nadie está haciendo esta guía a mano'}. Entiendo que Obuma emite una guía de despacho real y la manda al SII.`}</span>
                </label>
              )}
            </>
          )}
        </div>
      </Modal>
    </section>
  );
}
