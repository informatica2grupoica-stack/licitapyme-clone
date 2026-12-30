'use client';

// «MANDAR A PAGO» en cada OC (docs/plan-mandar-a-pago.md, paso 1): botón, casilla para mandar varias, estado de lo mandado y formulario con la
// revisión del proveedor. Solo PIDE el pago; el pago hecho se registra con «Registrar pago». Qué OC se puede mandar y cuánto lo decide el servidor.
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { createPortal } from 'react-dom';
import { IconLoader2 as Loader2, IconPaperclip as Paperclip, IconSend as Send } from '@tabler/icons-react';
import { Modal } from '@/app/components/ui/Modal';
import { Boton } from '@/app/components/ui/kit/Boton';
import { Pestanas } from '@/app/components/ui/kit/Pestanas';
import { Banner } from '@/app/components/ui/Banner';
import { Esqueleto } from '@/app/components/ui/kit/Estructura';
import { useToast } from '@/app/components/ui/toast';
import { useConfirm } from '@/app/components/ui/confirm';
import { soloMiraPagos, subeSoloLosSuyos, useSession } from '@/app/lib/session-context';
import { parsearMontoCL } from '@/app/lib/numeros';
import { completarDatos, excedePrimerPago, PRIMER_PAGO, TOPES_PRIMERA, validarCuenta, validarSolicitud, type CuentaProveedor, type Disponible, type TipoSolicitud } from '@/app/lib/compras-solicitud-pago-core';
import { CamposCuenta, ResumenCuenta, CuentaRevisada, cuentaVacia, FALTA_COMPARAR, OrigenCuenta, titularDistinto } from '@/app/compras/pagos/CamposCuenta';
import type { OcParaMandar, SolicitudPago } from '@/app/lib/compras-solicitud-pago';
import { NOMBRE_BANCO_PAGO } from '@/app/lib/validar-cuenta-core';
import { ResultadoRiesgo } from '@/app/compras/proveedores/RevisarRutModal';

type SaldoOc = Disponible & { folio: string };
interface Fila { tipo: TipoSolicitud; monto: string; razon: string; archivos: File[]; confirmado: boolean; cuenta: CuentaProveedor; cuentaRevisada: boolean }

const clp = (n: number | null) => n == null ? '—' : `$${Math.round(n).toLocaleString('es-CL')}`;
const fecha = (s: string | null) => s ? s.slice(0, 10).split('-').reverse().join('-') : '';
const Punto = ({ color, children }: { color: string; children: React.ReactNode }) => (
  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-200">
    <span aria-hidden style={{ backgroundColor: color }} className="h-1.5 w-1.5 flex-shrink-0 rounded-full" />{children}
  </span>
);
const ESTADO: Partial<Record<SolicitudPago['estado'], { color: string; texto: string }>> = {
  POR_REVISAR: { color: '#d97706', texto: 'Mandada a pago, por revisar' },
  SUBIDO: { color: '#0f766e', texto: 'Subida al banco, falta que el jefe la realice' },
  DEVUELTO: { color: '#dc2626', texto: 'Rechazada, hay que mandarla de nuevo' },
};
/** La cuenta que ya tiene el proveedor, lista para completarla en el formulario. */
const guardadaDe = ({ proveedor: { banco: b } }: OcParaMandar): CuentaProveedor | null =>
  b && { banco: b.banco ?? '', tipo: b.tipo ?? '', numero: b.numero, titular: b.titular ?? '', rutTitular: b.rutTitular ?? '', correo: b.correo ?? '' };
/** Lo más que puede ir ahora a un proveedor nuevo; null = no tiene tope, o la orden cabe entera. */
const topeDe = (o: OcParaMandar) => {
  const queda = o.conocido?.primerPago ? Math.max(0, PRIMER_PAGO - o.conocido.primerPago.pedido) : null;
  return queda != null && (o.disponible == null || o.disponible > queda) ? queda : null;
};
const CAMPO = 'mt-1 block w-full rounded-lg border border-linea bg-white px-3 text-sm text-tinta outline-none focus:ring-2 focus:ring-marca/60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100';

/** `activo`: solo quien puede operar la compra, y solo donde se ven las órdenes. */
export function useMandarAPago(negocioId: number, activo: boolean) {
  const toast = useToast(), confirmar = useConfirm(), { usuario } = useSession(), router = useRouter();
  /** Sube al banco los pagos que manda: el botón dice «Pagar» y lo lleva a «Pagos por hacer». */
  const propios = subeSoloLosSuyos(usuario), soloVer = soloMiraPagos(usuario), pedir = propios ? 'Pagar' : 'Mandar a pago';
  const [solicitudes, setSolicitudes] = useState<SolicitudPago[]>([]);
  const [ocs, setOcs] = useState<SaldoOc[]>([]);
  const [elegidas, setElegidas] = useState<string[]>([]);
  const [abiertas, setAbiertas] = useState<string[] | null>(null);
  const url = `/api/compras/${negocioId}/solicitudes-pago`;

  const poner = (d: { solicitudes?: SolicitudPago[]; ocs?: SaldoOc[] }) => { setSolicitudes(d.solicitudes ?? []); setOcs(d.ocs ?? []); };
  const cargar = useCallback(() => fetch(url, { cache: 'no-store' }).then(r => r.ok ? r.json() : null).then(d => { if (d?.success) poner(d); }).catch(() => {}), [url]);
  useEffect(() => {
    if (!activo) return;
    void cargar();
    window.addEventListener('compras-pagos-oc', cargar); // registrar o quitar un pago cambia el saldo
    return () => window.removeEventListener('compras-pagos-oc', cargar);
  }, [activo, cargar]);

  const seMandan = soloVer ? [] : ocs.filter(o => !o.motivo);
  const sePuede = (folio: string) => activo && seMandan.some(o => o.folio === folio);
  const marcadas = seMandan.filter(o => elegidas.includes(o.folio));

  const retirar = async (s: SolicitudPago) => {
    if (!(await confirmar({ titulo: '¿Retirar la solicitud de pago?', mensaje: `OC ${s.ocFolio} por ${clp(s.monto)}. Después puedes volver a mandarla.`, confirmarLabel: 'Retirar', peligro: true }))) return;
    try {
      const r = await fetch(`${url}?id=${s.id}`, { method: 'DELETE' }), d = await r.json();
      if (!r.ok || !d.success) throw new Error(d.error || 'Intenta de nuevo.');
      window.dispatchEvent(new Event('pagos-por-hacer'));
      poner(d); toast.success('Solicitud retirada', `OC ${s.ocFolio}`);
    } catch (e: any) { toast.error('No se pudo retirar', e.message); }
  };

  /** Casilla para mandar varias juntas; solo aparece si hay más de una por mandar. */
  const casilla = (folio: string) => sePuede(folio) && seMandan.length > 1 && (
    <input type="checkbox" checked={elegidas.includes(folio)} aria-label={`Elegir la OC ${folio} para mandarla a pago`} data-testid={`oc-elegir-pago-${folio}`}
      onChange={e => setElegidas(v => e.target.checked ? [...v, folio] : v.filter(x => x !== folio))} className="mr-1.5 h-3.5 w-3.5 align-[-2px] accent-teal-700" />
  );
  const boton = (folio: string) => sePuede(folio) && (
    <Boton variante="primario" tamano="sm" onClick={() => setAbiertas([folio])} data-testid={`oc-mandar-pago-${folio}`}>{solicitudes.filter(s => s.ocFolio === folio).at(-1)?.estado === 'DEVUELTO' ? 'Mandar de nuevo' : pedir}</Boton>
  );
  const estado = (folio: string) => {
    const suyas = solicitudes.filter(s => s.ocFolio === folio);
    // Una devuelta deja de importar cuando se volvió a mandar la OC.
    const visibles = suyas.filter((s, i) => ESTADO[s.estado] && (s.estado !== 'DEVUELTO' || i === suyas.length - 1));
    return activo && visibles.length > 0 && (
      <ul className="mt-2 space-y-1" data-testid={`oc-solicitudes-${folio}`}>
        {visibles.map(s => (
          <li key={s.id} className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-600 dark:text-slate-300">
            <Punto color={ESTADO[s.estado]!.color}>{s.estado === 'POR_REVISAR' && propios && s.creadoPor === usuario?.id ? 'Falta que lo subas al banco' : ESTADO[s.estado]!.texto}</Punto>
            <span>{s.tipo === 'ABONO' ? 'Abono' : 'Pago completo'}</span>
            <b className="tabular-nums text-slate-900 dark:text-slate-100">{clp(s.monto)}</b>
            {s.pagado > 0 && <span className="tabular-nums">realizado {clp(s.pagado)}, faltan {clp(s.monto - s.pagado)}</span>}
            <span>{fecha(s.createdAt)}{s.creadoPorNombre && ` · ${s.creadoPorNombre}`}</span>
            <span className="min-w-0 break-words text-slate-500 dark:text-slate-400">{s.motivo ? `Motivo: ${s.motivo}` : s.razon}</span>
            {s.adjuntos.map((a, i) => <a key={i} href={a.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-0.5 font-medium text-teal-700 hover:text-teal-900 dark:text-teal-400"><Paperclip size={11} /> {a.nombre || 'adjunto'}</a>)}
            {(puedePagar || soloVer || (propios && s.creadoPor === usuario?.id)) && (s.estado === 'POR_REVISAR' || s.estado === 'SUBIDO') &&
              <Link href={`/compras/pagos?licitacion=${negocioId}&ver=${s.estado === 'SUBIDO' ? 'proceso' : 'subir'}`} className="font-medium text-teal-700 hover:text-teal-900 dark:text-teal-400">{s.estado === 'SUBIDO' || soloVer ? 'Ver en Pagos por hacer' : propios ? 'Subir al banco' : 'Revisar el pago'}</Link>}
            {!soloVer && s.estado === 'POR_REVISAR' && (usuario?.rol === 'admin' || usuario?.id === s.creadoPor) &&
              <button type="button" onClick={() => retirar(s)} className="ml-auto text-xs text-slate-500 hover:text-red-600">Retirar</button>}
          </li>
        ))}
      </ul>
    );
  };
  // Fija abajo y al centro: la lista es larga y dentro de la tarjeta quedaba fuera de la vista.
  const barra = marcadas.length > 0 && !abiertas && createPortal(
    <div className="fixed bottom-36 sm:bottom-4 left-1/2 z-40 flex w-[min(calc(100vw-2rem),36rem)] -translate-x-1/2 flex-wrap items-center gap-3 rounded-xl border border-linea bg-white px-4 py-3 shadow-flotante dark:border-slate-700 dark:bg-slate-900" data-testid="barra-mandar-pago">
      <p className="mr-auto text-sm text-tinta dark:text-slate-100"><b className="font-semibold">{marcadas.length} {marcadas.length === 1 ? 'orden' : 'órdenes'}</b> · <span className="tabular-nums">{clp(marcadas.reduce((s, o) => s + (o.disponible ?? 0), 0))}</span> con IVA</p>
      <Boton variante="fantasma" tamano="sm" onClick={() => setElegidas([])}>Quitar selección</Boton>
      <Boton variante="primario" tamano="sm" icono={<Send size={16} stroke={1.75} />} onClick={() => setAbiertas(marcadas.map(o => o.folio))}>{pedir}</Boton>
    </div>, document.body,
  );
  const modal = abiertas && <MandarAPagoModal url={url} propios={propios} folios={abiertas} onCerrar={() => { setAbiertas(null); void cargar(); }}
    onListo={d => { poner(d); setAbiertas(null); setElegidas([]); if (propios) router.push(`/compras/pagos?licitacion=${negocioId}&ver=subir`); }} />;
  /** Registrar o quitar pagos a mano: solo administradores y quien sube los pagos al banco. */
  const puedePagar = activo && !!usuario?.permisos?.compras_pagar;
  return { casilla, boton, estado, barra, modal, puedePagar };
}

function MandarAPagoModal({ url, propios, folios, onCerrar, onListo }: { url: string; propios: boolean; folios: string[]; onCerrar: () => void; onListo: (d: { solicitudes?: SolicitudPago[]; ocs?: SaldoOc[] }) => void }) {
  const toast = useToast();
  const [ocs, setOcs] = useState<OcParaMandar[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filas, setFilas] = useState<Record<string, Fila>>({});
  const [enviando, setEnviando] = useState(false);
  const [intento, setIntento] = useState(false); // los errores de cada campo salen recién al apretar «Mandar a pago»
  const lista = folios.join(',');

  const leer = useCallback(() => {
    fetch(`${url}?revisar=${encodeURIComponent(lista)}`, { cache: 'no-store' }).then(async r => ({ ok: r.ok, d: await r.json().catch(() => ({})) }))
      .then(({ ok, d }) => {
        if (!ok || !d.success) throw new Error(d.error || 'No se pudo revisar.');
        setError(null); setOcs(d.ocs);
        setFilas(Object.fromEntries((d.ocs as OcParaMandar[]).map(o => [o.folio, { tipo: o.disponible == null || topeDe(o) != null ? 'ABONO' : 'COMPLETO', monto: topeDe(o)?.toLocaleString('es-CL') ?? '', razon: '', archivos: [], confirmado: false, cuenta: guardadaDe(o) ?? o.cuentaPropuesta?.cuenta ?? cuentaVacia(o.proveedor.nombre, o.proveedor.rut ?? ''), cuentaRevisada: false } satisfies Fila])));
      }).catch(e => setError(e.message || 'No se pudo revisar.'));
  }, [url, lista]);
  useEffect(() => { leer(); }, [leer]);

  const cambiar = (folio: string, c: Partial<Fila>) => setFilas(v => ({ ...v, [folio]: { ...v[folio], ...c } }));
  // Sin cuenta no se le puede transferir: se escribe aquí. Con dos órdenes del mismo proveedor, una sola vez. A los extranjeros no se les pide.
  const sinCuenta = (o: OcParaMandar) => !o.proveedor.banco && !o.proveedor.extranjero && !o.proveedor.bloqueo && !o.motivo;
  const primeraDe = (o: OcParaMandar) => (ocs ?? []).find(x => sinCuenta(x) && x.proveedor.rut === o.proveedor.rut) ?? o;
  const pideCuenta = (o: OcParaMandar) => sinCuenta(o) && primeraDe(o) === o;
  // Con cuenta guardada se revisa completa, con su correo; también una sola vez por proveedor.
  const conCuenta = (o: OcParaMandar) => !!o.proveedor.banco && !o.proveedor.extranjero && !o.proveedor.bloqueo && !o.motivo;
  const primeraConCuenta = (o: OcParaMandar) => (ocs ?? []).find(x => conCuenta(x) && x.proveedor.rut === o.proveedor.rut) ?? o;
  const revisaCuenta = (o: OcParaMandar) => conCuenta(o) && primeraConCuenta(o) === o;
  const otroTitular = (o: OcParaMandar) => pideCuenta(o) && titularDistinto(filas[o.folio].cuenta, o.proveedor.rut ?? '');
  const revisar = (o: OcParaMandar) => {
    const f = filas[o.folio], v = validarSolicitud({ tipo: f.tipo, monto: parsearMontoCL(f.monto), razon: f.razon }, o);
    // El tope del primer pago suma todas las órdenes de ese proveedor en este envío.
    const suma = (ocs ?? []).filter(x => x.proveedor.rut === o.proveedor.rut).reduce((s, x) => s + (filas[x.folio].tipo === 'COMPLETO' ? x.disponible ?? 0 : parsearMontoCL(filas[x.folio].monto) ?? 0), 0);
    const primero = o.conocido?.primerPago ? excedePrimerPago(suma, o.conocido.primerPago.pedido) : null;
    const sinConfirmar = (o.proveedor.porConfirmar.length > 0 || otroTitular(o)) && !f.confirmado;
    const errorCuenta = pideCuenta(o) ? validarCuenta(f.cuenta).error ?? (o.cuentaPropuesta && !f.cuentaRevisada ? FALTA_COMPARAR : null)
      : revisaCuenta(o) ? completarDatos(o.proveedor.banco!, f.cuenta).error ?? null : null;
    return { monto: v.monto ?? null, error: o.proveedor.bloqueo ? null : v.error ?? primero, primero, errorCuenta, sinConfirmar, ok: !v.error && !primero && !errorCuenta && !o.proveedor.bloqueo && !sinConfirmar };
  };
  const total = (ocs ?? []).reduce((s, o) => s + (filas[o.folio]?.tipo === 'COMPLETO' ? o.disponible ?? 0 : parsearMontoCL(filas[o.folio]?.monto) ?? 0), 0);
  const bloqueada = (ocs ?? []).some(o => o.proveedor.bloqueo || o.motivo);

  const enviar = async () => {
    if (!ocs) return;
    setIntento(true);
    if (!ocs.every(o => revisar(o).ok)) return;
    setEnviando(true);
    try {
      const fd = new FormData();
      fd.set('pedidos', JSON.stringify(ocs.map(o => ({ ocFolio: o.folio, tipo: filas[o.folio].tipo, monto: filas[o.folio].monto, razon: filas[o.folio].razon, proveedorConfirmado: filas[o.folio].confirmado, cuenta: pideCuenta(o) || revisaCuenta(o) ? filas[o.folio].cuenta : null }))));
      for (const o of ocs) for (const f of filas[o.folio].archivos) fd.append(`archivo:${o.folio}`, f);
      const r = await fetch(url, { method: 'POST', body: fd }), d = await r.json();
      if (!r.ok || !d.success) throw new Error(d.error || 'Intenta de nuevo.');
      toast.success(propios ? 'Listo, ahora súbelo al banco' : 'Mandado a pago', `${ocs.length === 1 ? `OC ${ocs[0].folio}` : `${ocs.length} órdenes`} · ${clp(total)}`);
      window.dispatchEvent(new Event('pagos-por-hacer'));   // el número del menú
      onListo(d);
    } catch (e: any) { toast.error('No se pudo mandar a pago', e.message); } finally { setEnviando(false); }
  };

  return (
    <Modal open onClose={() => { if (!enviando) onCerrar(); }} title={folios.length === 1 ? `${propios ? 'Pagar' : 'Mandar a pago'} la OC ${folios[0]}` : propios ? `Pagar ${folios.length} órdenes` : `Mandar ${folios.length} órdenes a pago`}
      subtitle={propios ? 'Después lo subes tú al banco, en «Pagos por hacer», y el jefe lo autoriza. Montos con IVA.' : 'Quien sube los pagos lo revisa y lo sube al banco. Montos con IVA.'}
      footer={<>
        {ocs && <span className="mr-auto text-sm text-tinta-2 dark:text-slate-300">Total <b className="tabular-nums text-tinta dark:text-slate-100">{clp(total)}</b></span>}
        <Boton variante="fantasma" onClick={onCerrar} disabled={enviando}>Cancelar</Boton>
        <Boton variante="primario" onClick={enviar} disabled={!ocs?.length || enviando || bloqueada} icono={enviando ? <Loader2 size={16} className="animate-spin" /> : undefined} data-testid="mandar-pago-enviar">{enviando ? 'Enviando…' : propios ? 'Seguir al banco' : 'Mandar a pago'}</Boton>
      </>}>
      {error && <Banner variante="error" accion={{ label: 'Reintentar', onClick: leer }}>{error}</Banner>}
      {!ocs && !error && <div className="space-y-3"><Esqueleto className="h-16 rounded-lg" /><Esqueleto className="h-28 rounded-lg" /></div>}
      {ocs?.length === 0 && <p className="text-sm">Estas órdenes ya no están disponibles en la licitación.</p>}
      <div className="divide-y divide-linea dark:divide-slate-800">
        {ocs?.map(o => {
          const f = filas[o.folio], r = revisar(o), p = o.proveedor;
          return (
            <section key={o.folio} className="space-y-3 py-5 first:pt-0 last:pb-0" data-testid={`mandar-pago-${o.folio}`}>
              <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                <h3 className="text-[15px] font-semibold text-tinta dark:text-slate-50">{p.nombre || 'Proveedor sin nombre'}</h3>
                <p className="text-xs text-tinta-2 dark:text-slate-400">OC {o.folio}{p.rut && ` · RUT ${p.rut}`}</p>
              </div>

              <ul className="grid gap-x-6 gap-y-1.5 sm:grid-cols-2">
                {p.bloqueo && <li className="sm:col-span-2"><Punto color="#dc2626">{p.bloqueo}</Punto></li>}
                {!p.bloqueo && <li><Punto color="#059669">{p.extranjero ? 'Proveedor extranjero' : 'RUT válido'}</Punto></li>}
                {p.enObuma && <li><Punto color="#059669">Existe en Obuma</Punto></li>}
                {p.compras.cantidad > 0 && <li><Punto color="#059669">{p.compras.cantidad} {p.compras.cantidad === 1 ? 'compra anterior' : 'compras anteriores'} por {clp(p.compras.monto)}, la última el {fecha(p.compras.ultima)}</Punto></li>}
                {p.banco && !conCuenta(o) && <li><Punto color="#059669">{[p.banco.banco, p.banco.tipo, `N° ${p.banco.numero}`].filter(Boolean).join(' · ')}</Punto></li>}
                {o.conocido && !o.conocido.nuevo && <li><Punto color="#059669">Ya le hemos comprado o pagado antes</Punto></li>}
                {o.conocido?.nuevo && <li><Punto color="#d97706">Proveedor nuevo: primera compra</Punto></li>}
                {o.conocido?.enBancos && <li><Punto color="#059669">{o.conocido.enBancos.cantidad} {o.conocido.enBancos.cantidad === 1 ? 'transferencia' : 'transferencias'} por {o.conocido.enBancos.bancos.map(b => NOMBRE_BANCO_PAGO[b] ?? b).join(' y ')}, la última el {fecha(o.conocido.enBancos.ultima)}</Punto></li>}
                {o.conocido?.pagadoAntes && <li><Punto color="#059669">Última transferencia por {NOMBRE_BANCO_PAGO[o.conocido.pagadoAntes.banco] ?? o.conocido.pagadoAntes.banco}, el {fecha(o.conocido.pagadoAntes.fecha)}</Punto></li>}
                {[...p.avisos.filter(a => !o.conocido || !a.startsWith('Primera compra')), ...o.avisosOc].map(a => <li key={a}><Punto color="#d97706">{a}</Punto></li>)}
              </ul>
              {o.riesgo && !p.extranjero && !p.bloqueo && (
                <div className="border-t border-linea pt-3 dark:border-slate-800" data-testid={`mandar-pago-riesgo-${o.folio}`}>
                  <ResultadoRiesgo riesgo={o.riesgo} confirmar={false} />
                  {o.riesgo.graves.some(g => !g.nueva) ? <p className="mt-2 text-[13px] text-urgente">Así no se va a poder subir al banco. Háblalo con un administrador antes de mandarlo.</p>
                    : o.riesgo.graves.length > 0 && <p className="mt-2 text-[13px] text-alerta">Un administrador tendrá que autorizar este pago.</p>}
                </div>
              )}
              {revisaCuenta(o) && <ResumenCuenta guardada={p.banco!} nombre={p.nombre} rut={p.rut} c={f.cuenta} error={intento ? r.errorCuenta : null} onCambio={cuenta => cambiar(o.folio, { cuenta })} />}
              {conCuenta(o) && !revisaCuenta(o) && <p className="text-xs text-tinta-2 dark:text-slate-400">Se paga a la misma cuenta que revisas en la OC {primeraConCuenta(o).folio}: es el mismo proveedor.</p>}
              {pideCuenta(o) && (
                <div className="border-t border-linea pt-3 dark:border-slate-800" data-testid={`mandar-pago-cuenta-${o.folio}`}>
                  <h4 className="text-[13px] font-semibold text-tinta dark:text-slate-100">Cuenta bancaria del proveedor</h4>
                  <div className="mb-3 mt-0.5">{o.cuentaPropuesta ? <OrigenCuenta p={o.cuentaPropuesta} />
                    : <p className="text-xs text-tinta-2 dark:text-slate-400">No tiene una guardada. Pídesela y escríbela aquí: queda en su ficha para los próximos pagos.</p>}</div>
                  <CamposCuenta c={f.cuenta} rut={p.rut ?? ''} onCambio={cuenta => cambiar(o.folio, { cuenta, cuentaRevisada: false })} />
                  {o.cuentaPropuesta && <CuentaRevisada valor={f.cuentaRevisada} onCambio={cuentaRevisada => cambiar(o.folio, { cuentaRevisada })} testid={`cuenta-revisada-${o.folio}`} />}
                  {intento && r.errorCuenta && <p className="mt-2 text-xs text-urgente" role="alert">{r.errorCuenta}</p>}
                </div>
              )}
              {sinCuenta(o) && !pideCuenta(o) && <p className="text-xs text-tinta-2 dark:text-slate-400">Se usa la cuenta que escribes en la OC {primeraDe(o).folio}: es el mismo proveedor.</p>}
              {!p.bloqueo && (p.porConfirmar.length > 0 || otroTitular(o)) && (
                <label className="flex items-start gap-2 text-[13px] text-tinta dark:text-slate-100">
                  <input type="checkbox" checked={f.confirmado} onChange={e => cambiar(o.folio, { confirmado: e.target.checked })} className="mt-0.5 h-4 w-4 accent-teal-700" />
                  <span>{[...p.porConfirmar, ...(otroTitular(o) ? ['El titular de la cuenta tiene otro RUT.'] : [])].join(' ')} <b className="font-medium">Revisé al proveedor y es correcto.</b>
                    {intento && r.sinConfirmar && <span className="block text-xs text-urgente">Marca la casilla para continuar.</span>}</span>
                </label>
              )}

              {o.motivo ? <Punto color="#dc2626">{o.motivo}</Punto> : !p.bloqueo && <>
                <div className="flex flex-wrap items-end gap-x-6 gap-y-3 border-t border-linea pt-4 dark:border-slate-800">
                  <Pestanas<TipoSolicitud> id={`pago-${o.folio}`} valor={f.tipo} onCambio={tipo => cambiar(o.folio, { tipo })}
                    opciones={[...(o.disponible == null || topeDe(o) != null ? [] : [{ valor: 'COMPLETO' as const, etiqueta: 'Pago completo' }]), { valor: 'ABONO' as const, etiqueta: 'Abono' }]} />
                  {f.tipo === 'COMPLETO'
                    ? <p className="text-lg font-semibold tabular-nums text-tinta dark:text-slate-50">{clp(o.disponible)}</p>
                    : <label className="w-48 text-[13px] font-medium text-tinta dark:text-slate-100">Monto del abono
                      <input value={f.monto} inputMode="numeric" placeholder="Ej: 500.000" data-testid={`mandar-pago-monto-${o.folio}`}
                        onChange={e => { const n = e.target.value.replace(/\D/g, ''); cambiar(o.folio, { monto: n ? Number(n).toLocaleString('es-CL') : '' }); }} className={`${CAMPO} h-9 tabular-nums`} />
                    </label>}
                  <p className="text-xs text-tinta-2 dark:text-slate-400">
                    {o.debido == null ? 'Obuma no trae el total de esta OC.' : <>Total {clp(o.debido)}{o.pagado > 0 && ` · pagado ${clp(o.pagado)}`}{o.pedido > 0 && ` · ya mandado ${clp(o.pedido)}`}{f.tipo === 'ABONO' && ` · falta ${clp(o.disponible)}`}</>}
                  </p>
                </div>
                {topeDe(o) != null && <p className="text-[13px] text-alerta" data-testid={`mandar-pago-primera-${o.folio}`}>{r.primero ?? `Primera compra: el primer pago va hasta ${TOPES_PRIMERA}, según el banco que elija quien lo sube. El resto se manda cuando ese pago esté hecho.`}</p>}
                <label className="block text-[13px] font-medium text-tinta dark:text-slate-100">Razón del pago
                  <textarea value={f.razon} onChange={e => cambiar(o.folio, { razon: e.target.value })} rows={2} maxLength={500} data-testid={`mandar-pago-razon-${o.folio}`}
                    placeholder="Ej: el proveedor pide el pago antes de despachar" className={`${CAMPO} py-2`} />
                </label>
                {intento && r.error && <p className="text-xs text-urgente" role="alert">{r.error}</p>}
                <div className="text-[13px]">
                  <label className="inline-flex cursor-pointer items-center gap-1.5 font-medium text-teal-700 hover:text-teal-900 focus-within:ring-2 focus-within:ring-marca/60 dark:text-teal-400">
                    <Paperclip size={16} stroke={1.75} /> Adjuntar archivo <span className="font-normal text-tinta-2 dark:text-slate-400">(opcional)</span>
                    <input type="file" multiple accept="application/pdf,image/*" className="sr-only" onChange={e => { cambiar(o.folio, { archivos: [...f.archivos, ...Array.from(e.target.files ?? [])] }); e.target.value = ''; }} />
                  </label>
                  {f.archivos.map((a, i) => (
                    <p key={i} className="mt-1 flex items-center gap-2 text-xs"><span className="truncate">{a.name}</span>
                      <button type="button" onClick={() => cambiar(o.folio, { archivos: f.archivos.filter((_, j) => j !== i) })} className="text-slate-500 hover:text-red-600">Quitar</button></p>
                  ))}
                </div>
              </>}
            </section>
          );
        })}
      </div>
    </Modal>
  );
}
