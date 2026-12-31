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
import { useAlerta } from '@/app/components/ui/alerta';
import { textoEstado } from '@/app/lib/compras-robot-security-core';
import { useConfirm } from '@/app/components/ui/confirm';
import { soloMiraPagos, subeSoloLosSuyos, useSession } from '@/app/lib/session-context';
import { parsearMontoCL } from '@/app/lib/numeros';
import { completarDatos, excedePrimerPago, leerNota, PRIMER_PAGO, TOPES_PRIMERA, validarCuenta, validarSolicitud, type CuentaProveedor, type Disponible, type TipoSolicitud } from '@/app/lib/compras-solicitud-pago-core';
import { CamposCuenta, ResumenCuenta, CuentaRevisada, cuentaVacia, FALTA_COMPARAR, OrigenCuenta, titularDistinto } from '@/app/compras/pagos/CamposCuenta';
import type { OcParaMandar, SolicitudPago } from '@/app/lib/compras-solicitud-pago';
import { NOMBRE_BANCO_PAGO } from '@/app/lib/validar-cuenta-core';
import { ResultadoRiesgo } from '@/app/compras/proveedores/RevisarRutModal';

type SaldoOc = Disponible & { folio: string };
interface Fila { tipo: TipoSolicitud; monto: string; archivos: File[]; confirmado: boolean; cuenta: CuentaProveedor; cuentaRevisada: boolean }

const clp = (n: number | null) => n == null ? '—' : `$${Math.round(n).toLocaleString('es-CL')}`;
const fecha = (s: string | null) => s ? s.slice(0, 10).split('-').reverse().join('-') : '';
const Punto = ({ color, children }: { color: string; children: React.ReactNode }) => (
  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-200">
    <span aria-hidden style={{ backgroundColor: color }} className="h-1.5 w-1.5 flex-shrink-0 rounded-full" />{children}
  </span>
);
const ESTADO: Partial<Record<SolicitudPago['estado'], { color: string; texto: string }>> = {
  POR_REVISAR: { color: '#d97706', texto: 'Mandada a pago, por revisar' },
  SUBIDO: { color: '#0f766e', texto: 'Subida al banco, falta que el administrador la pague' },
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
            {s.motivo && <span className="min-w-0 break-words text-slate-500 dark:text-slate-400">Motivo: {s.motivo}</span>}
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

/** El monto que se está pidiendo ya se mandó, espera en el banco o se pagó. Va junto al monto, donde se está escribiendo. */
function mismoMonto(h: NonNullable<OcParaMandar['historial']>, monto: number | null): string | null {
  if (!monto) return null;
  const m = h.mandadas.find(x => x.monto === monto), e = h.esperan?.find(x => x.monto === monto), p = h.oc.find(x => x.monto === monto);
  return m ? `Ojo: ya se mandó a pago este mismo monto (${clp(monto)}) el ${fecha(m.fecha)} y sigue sin pagarse. Revisa que no sea el mismo.`
    : e ? `Ojo: ya hay una transferencia por este mismo monto (${clp(monto)}) esperando en el banco. Revisa que no sea este pago.`
    : p ? `Ojo: ya se pagó este mismo monto (${clp(monto)}) el ${fecha(p.fecha)}. Revisa que no sea el mismo.` : null;
}

const TITULO = 'text-sm font-semibold text-tinta dark:text-slate-50', GRIS = 'text-xs text-tinta-2 dark:text-slate-400';
/** Pagos en columnas: fecha, de dónde salió y monto a la derecha. */
const ListaPagos = ({ filas }: { filas: { fecha: string; detalle: (string | null | undefined | false)[]; monto: number }[] }) => (
  <ul className="mt-1.5 divide-y divide-linea dark:divide-slate-800">{filas.map((x, i) => (
    <li key={i} className="grid grid-cols-[5.5rem_minmax(0,1fr)_auto] items-baseline gap-x-3 py-1.5 text-[13px] text-tinta dark:text-slate-100">
      <span className="tabular-nums">{fecha(x.fecha)}</span><span className={`break-words ${GRIS}`}>{x.detalle.filter(Boolean).join(' · ')}</span><b className="text-right font-semibold tabular-nums">{clp(x.monto)}</b>
    </li>))}</ul>
);

/** La plata de la orden: total, pagado y lo que falta, con cada pago hecho y lo que está en camino, para no pedir dos veces lo mismo. Avisa, no frena: al subirlo se pregunta de nuevo con el banco al día. */
function PlataDeLaOrden({ o }: { o: OcParaMandar }) {
  const h = o.historial, esperan = [...(h?.esperan ?? [])].sort((a, b) => Number(b.deEstaOc) - Number(a.deEstaOc)), deEsta = esperan.filter(x => x.deEstaOc), visto = esperan[0]?.visto;
  // Una transferencia que ya sale como pago de esta orden no se repite abajo; de ella se toma el banco.
  const otras = [...(h?.proveedor ?? [])];
  const pagos = (h?.oc ?? []).map(x => { const i = otras.findIndex(t => t.fecha === x.fecha && t.monto === x.monto); return { ...x, ...leerNota(x.nota, o.folio), banco: i < 0 ? null : otras.splice(i, 1)[0].banco }; });
  const cifra = (rotulo: string, n: number, color = '') => <div><dt className={GRIS}>{rotulo}</dt><dd className={`mt-0.5 text-lg font-semibold leading-6 tabular-nums ${color || 'text-tinta dark:text-slate-50'}`}>{clp(n)}</dd></div>;
  return (
    <div className="space-y-4 border-t border-linea pt-4 dark:border-slate-800" data-testid={`mandar-pago-historial-${o.folio}`}>
      <div>
        <dl className="flex flex-wrap gap-x-10 gap-y-3">
          {o.debido != null && cifra('Total de la orden', o.debido)}
          {cifra('Ya pagado', o.pagado, o.pagado > 0 ? 'text-exito dark:text-emerald-400' : '')}
          {o.pedido > 0 && cifra('Mandado, sin pagar', o.pedido, 'text-alerta dark:text-amber-400')}
          {o.disponible != null && cifra(o.pedido > 0 ? 'Queda por mandar' : 'Falta pagar', o.disponible)}
        </dl>
        {o.debido == null && <p className={`mt-2 ${GRIS}`}>Obuma no trae el total de esta orden.</p>}
        {!!o.debido && o.pagado > 0 && <div aria-hidden className="mt-3 flex h-1.5 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800"><span className="bg-emerald-600" style={{ width: `${Math.min(100, o.pagado / o.debido * 100)}%` }} /><span className="bg-amber-500" style={{ width: `${o.pedido / o.debido * 100}%` }} /></div>}
      </div>
      {esperan.length > 0 && <div role="alert">
        <h4 className="text-sm font-semibold text-urgente">{deEsta.length ? `Ojo: la OC ${o.folio} ya tiene ${clp(deEsta.reduce((s, x) => s + x.monto, 0))} sin pagar en el banco` : 'Ojo: este proveedor tiene transferencias sin pagar en el banco'}</h4>
        <ListaPagos filas={esperan.map(x => ({ fecha: x.fecha, monto: x.monto, detalle: [NOMBRE_BANCO_PAGO[x.banco] ?? x.banco, `N° ${x.numero}`, textoEstado({ estado: 'PENDIENTE', espera: x.espera }), !x.deEstaOc && (x.referencia || 'sin decir de qué orden es')] }))} />
        {visto && <p className={GRIS}>Visto en el banco el {fecha(visto)} a las {visto.slice(11, 16)}.</p>}
      </div>}
      {!!h?.mandadas.length && <div><h4 className="text-sm font-semibold text-alerta dark:text-amber-400">Ya mandado a pago, todavía sin pagar</h4>
        <ListaPagos filas={h.mandadas.map(x => ({ fecha: x.fecha, monto: x.monto, detalle: [x.porNombre, x.subida ? 'en el banco, falta que el administrador lo pague' : 'falta subirlo al banco'] }))} /></div>}
      {pagos.length > 0 ? <div><h4 className={TITULO}>{pagos.length === 1 ? 'Pago hecho' : `${pagos.length} pagos hechos`} de esta orden</h4>
        <ListaPagos filas={pagos.map(x => ({ fecha: x.fecha, monto: x.monto, detalle: [x.banco && (NOMBRE_BANCO_PAGO[x.banco] ?? x.banco), x.transaccion && `Transacción ${x.transaccion}`, x.texto] }))} /></div>
        : <p className="text-[13px] text-tinta dark:text-slate-100">De esta orden no se ha pagado nada.</p>}
      {otras.length > 0 && <div><h4 className={TITULO}>Últimas transferencias a este proveedor por otros pagos</h4>
        <ListaPagos filas={otras.map(x => ({ fecha: x.fecha, monto: x.monto, detalle: [NOMBRE_BANCO_PAGO[x.banco] ?? x.banco, x.asunto] }))} /></div>}
      {h && !h.esperan && !o.proveedor.extranjero && <p className={GRIS}>Si hay transferencias esperando firma en el banco, se avisa al subir el pago.</p>}
    </div>
  );
}

function MandarAPagoModal({ url, propios, folios, onCerrar, onListo }: { url: string; propios: boolean; folios: string[]; onCerrar: () => void; onListo: (d: { solicitudes?: SolicitudPago[]; ocs?: SaldoOc[] }) => void }) {
  const avisar = useAlerta();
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
        setFilas(Object.fromEntries((d.ocs as OcParaMandar[]).map(o => [o.folio, { tipo: o.disponible == null || topeDe(o) != null ? 'ABONO' : 'COMPLETO', monto: topeDe(o)?.toLocaleString('es-CL') ?? '', archivos: [], confirmado: false, cuenta: guardadaDe(o) ?? o.cuentaPropuesta?.cuenta ?? cuentaVacia(o.proveedor.nombre, o.proveedor.rut ?? ''), cuentaRevisada: false } satisfies Fila])));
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
    const f = filas[o.folio], v = validarSolicitud({ tipo: f.tipo, monto: parsearMontoCL(f.monto) }, o);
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
      fd.set('pedidos', JSON.stringify(ocs.map(o => ({ ocFolio: o.folio, tipo: filas[o.folio].tipo, monto: filas[o.folio].monto, proveedorConfirmado: filas[o.folio].confirmado, cuenta: pideCuenta(o) || revisaCuenta(o) ? filas[o.folio].cuenta : null }))));
      for (const o of ocs) for (const f of filas[o.folio].archivos) fd.append(`archivo:${o.folio}`, f);
      const r = await fetch(url, { method: 'POST', body: fd }), d = await r.json();
      if (!r.ok || !d.success) throw new Error(d.error || 'Intenta de nuevo.');
      window.dispatchEvent(new Event('pagos-por-hacer'));   // el número del menú
      onListo(d);
      void avisar({ tono: 'exito', titulo: propios ? 'Listo, ahora súbelo al banco' : 'Mandado a pago', mensaje: `${ocs.length === 1 ? `OC ${ocs[0].folio}` : `${ocs.length} órdenes`}, ${clp(total)}. ${propios ? 'Todavía no está en el banco: falta que lo subas.' : 'Ya está en «Pagos por hacer». Falta subirlo al banco y que el administrador lo apruebe.'}` });
    } catch (e: any) { void avisar({ tono: 'error', titulo: 'No se pudo mandar a pago', mensaje: e.message }); } finally { setEnviando(false); }
  };

  return (
    <Modal open onClose={() => { if (!enviando) onCerrar(); }} title={folios.length === 1 ? `${propios ? 'Pagar' : 'Mandar a pago'} la OC ${folios[0]}` : propios ? `Pagar ${folios.length} órdenes` : `Mandar ${folios.length} órdenes a pago`}
      subtitle={`${folios.length === 1 ? 'Llegará' : 'Llegarán'} a «Pagos por hacer»${propios ? ' y ahí lo subes al banco' : ''}. Montos con IVA.`}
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
          const f = filas[o.folio], r = revisar(o), p = o.proveedor, repetido = o.historial ? mismoMonto(o.historial, f.tipo === 'COMPLETO' ? o.disponible : parsearMontoCL(f.monto)) : null;
          const malo = o.riesgo?.color === 'rojo' || o.riesgo?.color === 'amarillo', avisos = [...(o.conocido?.nuevo ? ['Proveedor nuevo: primera compra'] : []), ...p.avisos.filter(a => !o.conocido || !a.startsWith('Primera compra')), ...o.avisosOc];
          const riesgo = o.riesgo && !p.extranjero && !p.bloqueo && (
            <div className="border-t border-linea pt-4 dark:border-slate-800" data-testid={`mandar-pago-riesgo-${o.folio}`}>
              <ResultadoRiesgo riesgo={o.riesgo} confirmar={false} />
              {o.riesgo.graves.some(g => !g.nueva) ? <p className="mt-2 text-[13px] text-urgente">Así no se va a poder subir al banco. Háblalo con un administrador antes de mandarlo.</p>
                : o.riesgo.graves.length > 0 && <p className="mt-2 text-[13px] text-alerta">Un administrador tendrá que autorizar este pago.</p>}
            </div>
          );
          const k = o.conocido, veces = k?.enBancos && k.enBancos.cantidad > (o.historial?.oc.length ?? 0) ? k.enBancos : null; // si son las de esta orden, ya se ven arriba
          return (
            <section key={o.folio} className="space-y-3 py-5 first:pt-0 last:pb-0" data-testid={`mandar-pago-${o.folio}`}>
              <div>
                <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                  <h3 className="text-[15px] font-semibold text-tinta dark:text-slate-50">{p.nombre || 'Proveedor sin nombre'}</h3>
                  <p className={GRIS}>{[ocs.length > 1 && `OC ${o.folio}`, p.rut && `RUT ${p.rut}`].filter(Boolean).join(' · ')}</p>
                </div>
                {/* Lo que hay que mirar va arriba; lo que está bien, al final. */}
                {(p.bloqueo || avisos.length > 0) && <ul className="mt-2 space-y-1">
                  {p.bloqueo && <li><Punto color="#dc2626">{p.bloqueo}</Punto></li>}
                  {avisos.map(a => <li key={a}><Punto color="#d97706">{a}</Punto></li>)}
                </ul>}
              </div>
              {malo && riesgo}
              <PlataDeLaOrden o={o} />
              {o.motivo ? <Punto color="#dc2626">{o.motivo}</Punto> : !p.bloqueo && <>
                <h4 className={`border-t border-linea pt-4 dark:border-slate-800 ${TITULO}`}>Cuánto mandar a pago</h4>
                <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
                  <Pestanas<TipoSolicitud> id={`pago-${o.folio}`} valor={f.tipo} onCambio={tipo => cambiar(o.folio, { tipo })}
                    opciones={[...(o.disponible == null || topeDe(o) != null ? [] : [{ valor: 'COMPLETO' as const, etiqueta: 'Pago completo' }]), { valor: 'ABONO' as const, etiqueta: 'Abono' }]} />
                  {f.tipo === 'COMPLETO'
                    ? <p className="text-lg font-semibold tabular-nums text-tinta dark:text-slate-50">{clp(o.disponible)}</p>
                    : <label className="w-48 text-[13px] font-medium text-tinta dark:text-slate-100">Monto del abono
                      <input value={f.monto} inputMode="numeric" placeholder="Ej: 500.000" data-testid={`mandar-pago-monto-${o.folio}`}
                        onChange={e => { const n = e.target.value.replace(/\D/g, ''); cambiar(o.folio, { monto: n ? Number(n).toLocaleString('es-CL') : '' }); }} className={`${CAMPO} h-9 tabular-nums`} />
                    </label>}
                </div>
                {repetido && <p className="text-[13px] font-medium text-alerta" role="status" data-testid={`mandar-pago-igual-${o.folio}`}>{repetido}</p>}
                {topeDe(o) != null && <p className="text-[13px] text-alerta" data-testid={`mandar-pago-primera-${o.folio}`}>{r.primero ?? `Primera compra: el primer pago va hasta ${TOPES_PRIMERA}, según el banco que elija quien lo sube. El resto se manda cuando ese pago esté hecho.`}</p>}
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
              {!malo && riesgo}
              {!p.bloqueo && <ul className={`space-y-1.5 ${riesgo && !malo ? '' : 'border-t border-linea pt-4 dark:border-slate-800'}`}>
                <li><Punto color="#059669">{p.extranjero ? 'Proveedor extranjero' : 'RUT válido'}{p.enObuma && ', registrado en Obuma'}</Punto></li>
                {p.banco && !conCuenta(o) && <li><Punto color="#059669">{[p.banco.banco, p.banco.tipo, `N° ${p.banco.numero}`].filter(Boolean).join(' · ')}</Punto></li>}
                {p.compras.cantidad > 0 && <li><Punto color="#059669">{p.compras.cantidad} {p.compras.cantidad === 1 ? 'compra anterior' : 'compras anteriores'} por {clp(p.compras.monto)}, la última el {fecha(p.compras.ultima)}</Punto></li>}
                {veces && <li><Punto color="#059669">{veces.cantidad} {veces.cantidad === 1 ? 'transferencia' : 'transferencias'} por {veces.bancos.map(b => NOMBRE_BANCO_PAGO[b] ?? b).join(' y ')}, la última el {fecha(veces.ultima)}</Punto></li>}
                {k?.pagadoAntes && <li><Punto color="#059669">Última transferencia por {NOMBRE_BANCO_PAGO[k.pagadoAntes.banco] ?? k.pagadoAntes.banco}, el {fecha(k.pagadoAntes.fecha)}</Punto></li>}
                {k && !k.nuevo && !p.compras.cantidad && !k.enBancos && !k.pagadoAntes && <li><Punto color="#059669">Ya le hemos pagado antes</Punto></li>}
              </ul>}
            </section>
          );
        })}
      </div>
    </Modal>
  );
}
