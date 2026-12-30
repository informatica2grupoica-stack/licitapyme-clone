'use client';

// Lista de «Pagos por hacer»: tres vistas (por revisar, subidos al banco, cerrados), datos para copiar al banco y las tres acciones.
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { createPortal } from 'react-dom';
import { IconCheck as Check, IconChevronDown as Chevron, IconCopy as Copy, IconLoader2 as Loader2, IconPaperclip as Paperclip, IconSearch as Search, IconX as X } from '@tabler/icons-react';
import { Modal } from '@/app/components/ui/Modal';
import { Banner } from '@/app/components/ui/Banner';
import { useToast } from '@/app/components/ui/toast';
import { Boton } from '@/app/components/ui/kit/Boton';
import { Select } from '@/app/components/ui/Select';
import { Pestanas } from '@/app/components/ui/kit/Pestanas';
import { Esqueleto, Vacio } from '@/app/components/ui/kit/Estructura';
import { Dato, Estado, Tarjeta } from '@/app/components/ui/kit/Tarjeta';
import { CamposCuenta, ResumenCuenta, CuentaRevisada, cuentaVacia, FALTA_COMPARAR, OrigenCuenta } from '@/app/compras/pagos/CamposCuenta';
import { avisoPrimera, BANCOS_PAGO, bancoPago, completarDatos, correoValido, tramosDe, tramosEnBanco, validarCuenta, type BancoPago, type CuentaProveedor } from '@/app/lib/compras-solicitud-pago-core';
import { coincidePago } from '@/app/lib/buscar-pagos-core';
import { cuentaPlana, NOMBRE_BANCO_PAGO } from '@/app/lib/validar-cuenta-core';
import { avisoParecidas, textoSinAparecer, type TransferenciaVista } from '@/app/lib/pago-en-banco-core';
import type { PagoPorHacer } from '@/app/lib/compras-pagos-por-hacer';
import type { CuentaPropuesta } from '@/app/lib/cuenta-cotizacion-core';
import { useSession } from '@/app/lib/session-context';
import { ResultadoRiesgo } from '@/app/compras/proveedores/RevisarRutModal';

export type Vista = 'POR_REVISAR' | 'SUBIDO' | 'CERRADOS';
/** Hay que leer el banco antes de mostrar lo que se copia en él (o todavía no se elige cuál). */
const faltaLeer = (p: PagoPorHacer) => p.estado === 'POR_REVISAR' && !(p.lectura && p.lectura.vence > Date.now());
const sinPagarEn = (p: PagoPorHacer) => p.sinAparecer && textoSinAparecer(p.sinAparecer, !!p.enBanco?.filas.some(f => f.estado === 'PENDIENTE'));
type Accion = { tipo: 'subir' | 'devolver' | 'pagado'; pagos: PagoPorHacer[] };

const clp = (n: number | null | undefined) => n == null ? '—' : `$${Math.round(n).toLocaleString('es-CL')}`;
const fecha = (s: string | null) => s ? s.slice(0, 10).split('-').reverse().join('-') : '';
const falta = (p: PagoPorHacer) => p.monto - p.pagado;
const suma = (l: PagoPorHacer[]) => l.reduce((s, p) => s + falta(p), 0);
const cuantos = (n: number) => `${n} ${n === 1 ? 'pago' : 'pagos'}`;
const CAMPO = 'mt-1 block w-full rounded-lg border border-linea bg-white px-3 text-sm text-tinta outline-none focus:ring-2 focus:ring-marca/60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100';
const ENLACE = 'font-medium text-teal-700 hover:text-teal-900 dark:text-teal-400 dark:hover:text-teal-300';

const VERDE = '#059669', AMBAR = '#d97706', ROJO = '#dc2626', TEAL = '#0f766e';
type Grupo = 'listos' | 'autorizar' | 'cuenta' | 'detenidos' | 'mirar' | 'esperan' | 'cerrados';
/** Los pagos se ordenan por lo que falta hacer: primero lo que ya se puede subir. */
const GRUPOS: { id: Grupo; titulo: string }[] = [
  { id: 'listos', titulo: 'Listos para subir' }, { id: 'autorizar', titulo: 'Falta que un administrador autorice' },
  { id: 'cuenta', titulo: 'Falta la cuenta bancaria' }, { id: 'detenidos', titulo: 'No se pueden subir' },
  { id: 'mirar', titulo: 'Revisar en el banco' }, { id: 'esperan', titulo: 'Esperan que el jefe los realice' }, { id: 'cerrados', titulo: '' },
];
/** En qué va el pago, en una frase: es lo que se lee sin abrirlo, así que aquí tiene que salir cualquier problema. */
function situacion(p: PagoPorHacer): { grupo: Grupo; color: string; texto: string } {
  const banco = bancoPago(p.banco)?.banco, b = p.enBanco;
  if (p.estado === 'PAGADO') return p.visto?.estado === 'VISTO' ? { grupo: 'cerrados', color: VERDE, texto: 'Pagado y visto en el banco' }
    : { grupo: 'cerrados', color: AMBAR, texto: p.visto?.estado === 'PARTE' ? 'Pagado, visto solo en parte en el banco' : 'Pagado, sin ver en el banco' };
  if (p.estado === 'DEVUELTO') return { grupo: 'cerrados', color: ROJO, texto: `Devuelto: ${p.motivo ?? 'sin motivo'}` };
  const subido = p.estado === 'SUBIDO';
  if (p.problema) return { grupo: subido ? 'mirar' : 'detenidos', color: ROJO, texto: p.problema };
  if (p.visto?.porRegistrar.length) return { grupo: 'mirar', color: ROJO, texto: `Ya salieron ${clp(p.visto.porRegistrar.reduce((s, t) => s + t.monto, 0))} del banco: falta registrarlo` };
  const paso = p.pauta?.paso, grupo: Grupo = subido ? 'mirar' : paso === 'corregir' ? 'detenidos' : paso ?? 'listos';
  if (p.robotSituacion === 'en_curso') return { grupo: subido ? 'esperan' : grupo, color: TEAL, texto: 'El robot lo está subiendo' };
  if (b?.sobra) return { grupo, color: ROJO, texto: `Hay ${clp(b.sobra)} de más en el banco` };
  if (b?.duda) return { grupo, color: AMBAR, texto: b.duda };
  if (p.robotSituacion === 'dudoso') return { grupo, color: ROJO, texto: 'El robot se cortó: revisar en el banco' };
  if (b?.filas.length && porCargar(p) > 0) return { grupo, color: AMBAR, texto: `Falta cargar ${clp(porCargar(p))}` };
  if (!subido && b?.filas.length) return { grupo, color: AMBAR, texto: `Ya está cargado en ${b.banco === 'bancoestado' ? 'BancoEstado' : 'Security'}` };
  if (p.robot?.error && !b?.filas.length) return { grupo, color: AMBAR, texto: 'El robot no pudo subirlo' };
  if (subido && paso === 'corregir') return { grupo, color: ROJO, texto: 'El proveedor o su cuenta no pasa las pruebas' };
  if (subido && p.sinAparecer) return { grupo: 'mirar', color: AMBAR, texto: sinPagarEn(p)! };
  if (subido) return { grupo: 'esperan', color: TEAL, texto: `Subido a ${banco ?? 'el banco'}` };
  if (paso === 'corregir') return { grupo, color: ROJO, texto: 'No pasa las pruebas' };
  if (paso) return { grupo, color: AMBAR, texto: paso === 'cuenta' ? 'Falta la cuenta' : 'Falta autorizar' };
  const listo = banco ? `Listo para ${banco}` : 'Listo, elige el banco';
  return p.pauta?.porComprobar ? { grupo, color: AMBAR, texto: `${listo}. Queda algo por comprobar` } : { grupo, color: VERDE, texto: listo };
}

const faltaDato = (p: PagoPorHacer) => { const b = p.proveedor?.banco; return !!b && !p.proveedor!.extranjero && (!b.banco || !b.tipo || !b.correo); };
/** Los estados por los que se filtra. Se ofrecen solo los que tienen algún pago. */
const ESTADOS: { value: string; label: string; si: (p: PagoPorHacer) => boolean }[] = [
  ...GRUPOS.filter(g => g.titulo).map(g => ({ value: g.id as string, label: g.titulo, si: (p: PagoPorHacer) => situacion(p).grupo === g.id })),
  { value: 'comprobar', label: 'Queda algo por comprobar', si: p => p.estado === 'POR_REVISAR' && !!p.pauta?.porComprobar },
  { value: 'datos', label: 'Faltan datos de la cuenta', si: faltaDato },
  { value: 'factura', label: 'Todavía sin factura', si: p => !!p.oc && !p.oc.facturas.length },
  { value: 'pagados', label: 'Pagados', si: p => p.estado === 'PAGADO' }, { value: 'devueltos', label: 'Devueltos', si: p => p.estado === 'DEVUELTO' },
];
const ORDENES = [{ value: 'antiguos', label: 'Más antiguos' }, { value: 'recientes', label: 'Más nuevos' }, { value: 'monto', label: 'Mayor monto' }, { value: 'proveedor', label: 'Proveedor A-Z' }];
const ordenar = (l: PagoPorHacer[], orden: string) => [...l].sort((a, b) => orden === 'recientes' ? b.id - a.id : orden === 'monto' ? falta(b) - falta(a) || b.monto - a.monto
  : orden === 'proveedor' ? (a.proveedorNombre ?? '').localeCompare(b.proveedorNombre ?? '', 'es') || a.id - b.id : a.id - b.id);
const VISTAS: { valor: Vista; etiqueta: string }[] = [{ valor: 'POR_REVISAR', etiqueta: 'Por revisar' }, { valor: 'SUBIDO', etiqueta: 'En el banco' }, { valor: 'CERRADOS', etiqueta: 'Cerrados' }];

export function VistaPagos({ pagos, inicial, onCambio }: { pagos: PagoPorHacer[]; inicial: Vista; onCambio: (p: PagoPorHacer[]) => void }) {
  const [vista, setVista] = useState<Vista>(inicial);
  const [marcados, setMarcados] = useState<number[]>([]);
  const [accion, setAccion] = useState<Accion | null>(null);
  const [cuentaDe, setCuentaDe] = useState<PagoPorHacer | null>(null);
  const [filtro, setFiltro] = useState<'todos' | 'sin' | BancoPago>('todos');
  const [cambiando, setCambiando] = useState(false), [abiertos, setAbiertos] = useState<number[]>([]);
  const [busca, setBusca] = useState(''), [estado, setEstado] = useState('todos'), [orden, setOrden] = useState(inicial === 'CERRADOS' ? 'recientes' : 'antiguos');
  const toast = useToast();
  // La búsqueda vale para las tres pestañas (sus números dicen dónde está lo que se busca); banco y estado, solo para la que se mira.
  const encontrados = pagos.filter(p => coincidePago(p, busca)), en = (l: PagoPorHacer[], v: Vista) => l.filter(p => v === 'CERRADOS' ? p.estado === 'PAGADO' || p.estado === 'DEVUELTO' : p.estado === v);
  const de = (v: Vista) => en(encontrados, v);
  const deVista = de(vista), total = en(pagos, vista).length, delBanco = (f: typeof filtro) => f === 'todos' ? deVista : deVista.filter(p => f === 'sin' ? !p.banco : p.banco === f);
  const estados = ESTADOS.map(e => ({ value: e.value, label: e.label, count: delBanco(filtro).filter(e.si).length })).filter(e => e.count || e.value === estado);
  const siEstado = ESTADOS.find(e => e.value === estado)?.si, filtrando = !!busca.trim() || filtro !== 'todos' || estado !== 'todos';
  const quitarFiltros = () => { setBusca(''); setFiltro('todos'); setEstado('todos'); };
  const verVista = (v: Vista) => { if (v === vista) return; setVista(v); setFiltro('todos'); setEstado('todos'); setOrden(v === 'CERRADOS' ? 'recientes' : 'antiguos'); setMarcados([]); };
  const lista = ordenar(siEstado ? delBanco(filtro).filter(siEstado) : delBanco(filtro), orden), elegidos = vista === 'POR_REVISAR' ? lista.filter(p => marcados.includes(p.id)) : [];
  const todosAbiertos = lista.length > 0 && lista.every(p => abiertos.includes(p.id));
  const listosParaSubir = elegidos.length > 0 && elegidos.every(p => !p.pauta?.paso && !p.visto?.porRegistrar.length && p.banco && p.banco === elegidos[0].banco);

  const mandar = async (campos: Record<string, string>, falla: string) => {
    setCambiando(true);
    try {
      const fd = new FormData();
      for (const [k, v] of Object.entries(campos)) fd.set(k, v);
      const r = await fetch('/api/compras/pagos-por-hacer', { method: 'POST', body: fd }), d = await r.json().catch(() => ({}));
      if (!r.ok || !d.success) throw new Error(d.error || 'Intenta de nuevo.');
      onCambio(d.pagos);
      return true;
    } catch (e: any) { toast.error(falla, e.message); return false; } finally { setCambiando(false); }
  };
  // El robot trabaja en el servidor: mientras carga un pago, la lista se actualiza sola.
  const cargando = pagos.some(p => p.robotSituacion === 'en_curso');
  useEffect(() => {
    if (!cargando) return;
    const t = setInterval(() => fetch('/api/compras/pagos-por-hacer', { cache: 'no-store' }).then(r => r.json()).then(d => { if (d.success) onCambio(d.pagos); }).catch(() => {}), 5000);
    return () => clearInterval(t);
  }, [cargando, onCambio]);
  // «Revisar Security»: el robot entra, mira lo cargado y lo pagado, y lo anota en cada pago.
  const [mirando, setMirando] = useState(false);
  useEffect(() => {
    if (!mirando) return;
    const t = setInterval(() => fetch('/api/compras/pagos-por-hacer', { cache: 'no-store' }).then(r => r.json()).then(d => {
      if (!d.success || d.revision?.estado === 'EN_CURSO') return;
      setMirando(false); onCambio(d.pagos);
      if (d.revision?.estado === 'LISTA') toast.success('Security revisado', d.revision.texto);
      else toast.error('No se pudo revisar Security', d.revision?.texto ?? 'Intenta de nuevo.');
    }).catch(() => {}), 4000);
    return () => clearInterval(t);
  }, [mirando, onCambio, toast]);
  const revisarBanco = async () => { if (await mandar({ accion: 'revisarBanco' }, 'No se pudo revisar Security')) setMirando(true); };
  const elegirBanco = (ids: number[], banco: BancoPago) => mandar({ accion: 'banco', ids: ids.join(','), banco }, 'No se pudo elegir el banco');

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <Pestanas<Vista> id="pagos-por-hacer" valor={vista} onCambio={verVista} opciones={VISTAS.map(v => ({ ...v, contador: de(v.valor).length }))} />
        <div className="flex items-center gap-2">
        {lista.length > 1 && <Boton variante="fantasma" tamano="sm" onClick={() => setAbiertos(todosAbiertos ? [] : lista.map(p => p.id))} data-testid="abrir-todos">{todosAbiertos ? 'Cerrar todos' : 'Abrir todos'}</Boton>}
        {vista !== 'CERRADOS' && pagos.some(p => p.hayRobot) && (
          <Boton variante="secundario" tamano="sm" disabled={mirando || cambiando || cargando} onClick={revisarBanco} data-testid="revisar-security">{mirando ? <><Loader2 size={16} className="animate-spin" />Mirando Security…</> : 'Revisar Security'}</Boton>
        )}
        </div>
      </div>
      <div className="mb-4 flex flex-wrap items-center gap-3" role="search">
        <div className="relative min-w-0 flex-1 basis-full @3xl:basis-60">
          <Search size={16} stroke={1.75} aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input value={busca} onChange={e => setBusca(e.target.value)} onKeyDown={e => { if (e.key === 'Escape') setBusca(''); }} placeholder="Buscar proveedor, OC, monto" aria-label="Buscar en los pagos" autoComplete="off" data-testid="buscar-pagos" className={`${CAMPO} !mt-0 h-9 pl-9 pr-9`} />
          {busca && <button type="button" onClick={() => setBusca('')} aria-label="Borrar la búsqueda" className="absolute right-1 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-md text-slate-400 hover:text-tinta focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-marca/60 dark:hover:text-slate-100"><X size={16} stroke={1.75} /></button>}
        </div>
        {(deVista.length > 0 || filtro !== 'todos') && (
          <div className="max-w-full overflow-x-auto [&_button]:whitespace-nowrap @max-3xl:[&_button]:px-2"><Pestanas<typeof filtro> id="filtro-banco" valor={filtro} onCambio={v => { setFiltro(v); setEstado('todos'); setMarcados([]); }} opciones={[
            { valor: 'todos', etiqueta: 'Todos', contador: deVista.length },
            ...BANCOS_PAGO.map(b => ({ valor: b.id, etiqueta: b.banco, contador: delBanco(b.id).length })),
            ...(delBanco('sin').length || filtro === 'sin' ? [{ valor: 'sin' as const, etiqueta: 'Sin banco', contador: delBanco('sin').length }] : [])]} /></div>
        )}
        <Select value={estado} onChange={v => { setEstado(v); setMarcados([]); }} options={[{ value: 'todos', label: 'Todos los estados' }, ...estados]} minWidth={260} className="min-w-0 flex-1 basis-40 @3xl:w-48 @3xl:flex-none" buttonClassName="h-9 w-full" />
        <Select value={orden} onChange={setOrden} options={ORDENES} minWidth={180} className="min-w-0 flex-1 basis-32 @3xl:w-40 @3xl:flex-none" buttonClassName="h-9 w-full" />
      </div>

      {filtrando && (
        <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-tinta-2 dark:text-slate-400" role="status" data-testid="resultado-filtro">
          <span>Se {lista.length === 1 ? 'muestra' : 'muestran'} <b className="font-semibold tabular-nums text-tinta dark:text-slate-100">{lista.length} de {total}</b></span>
          {busca.trim() && VISTAS.filter(v => v.valor !== vista && de(v.valor).length).map(v => <button key={v.valor} type="button" onClick={() => verVista(v.valor)} className={ENLACE}>{de(v.valor).length} en «{v.etiqueta}»</button>)}
          <button type="button" onClick={quitarFiltros} className={ENLACE} data-testid="quitar-filtros">Quitar filtros</button>
        </div>
      )}
      {vista === 'SUBIDO' && lista.length > 0 && (
        <p className="mb-4 text-sm text-tinta dark:text-slate-100" data-testid="resumen-subidos">
          <b className="font-semibold tabular-nums">{cuantos(lista.length)} por {clp(suma(lista))}</b> {lista.length === 1 ? 'espera' : 'esperan'} en {filtro === 'todos' ? BANCOS_PAGO.filter(b => lista.some(p => p.banco === b.id)).map(b => `${b.banco} (${clp(suma(lista.filter(p => p.banco === b.id)))})`).join(' y ') : bancoPago(filtro)?.banco}. Compara proveedor y monto antes de realizarlos.
        </p>
      )}
      {lista.length === 0 && total > 0 && <Vacio titulo="Ningún pago calza con lo que buscas" texto={busca.trim() ? 'Revisa cómo está escrito, o búscalo en las otras pestañas.' : 'Prueba con otro banco u otro estado.'} accion={<Boton variante="secundario" tamano="sm" onClick={quitarFiltros}>Quitar filtros</Boton>} />}
      {total === 0 && <Vacio titulo={vista === 'POR_REVISAR' ? 'No hay pagos por revisar' : vista === 'SUBIDO' ? 'No hay pagos esperando en el banco' : 'Sin pagos cerrados en el último mes'}
        texto={vista === 'POR_REVISAR' ? 'Aquí llega lo que los asistentes mandan con «Mandar a pago» desde cada orden de compra.' : vista === 'SUBIDO' ? 'Cuando marques un pago como subido, queda aquí hasta que el jefe lo realice.' : 'Los pagos realizados y los devueltos quedan aquí por 30 días.'} />}

      <div className="space-y-2 pb-24">
        {GRUPOS.map(g => ({ ...g, pagos: lista.filter(p => situacion(p).grupo === g.id) })).filter(g => g.pagos.length).flatMap(g => [
          ...(g.titulo ? [<h2 key={g.id} className="flex items-baseline justify-between gap-4 px-1 pt-4 text-[15px] font-semibold tracking-tight text-tinta first:pt-0 dark:text-slate-50" data-testid={`grupo-${g.id}`}>
            <span>{g.titulo} <span className="ml-1 text-xs tabular-nums text-tinta-2 dark:text-slate-400">{g.pagos.length}</span></span>
            <span className="text-[13px] tabular-nums text-tinta-2 dark:text-slate-400">{clp(suma(g.pagos))}</span></h2>] : []),
          ...g.pagos.map(p => (
          <TarjetaPago key={p.id} p={p} abierto={abiertos.includes(p.id)} onAbrir={() => setAbiertos(l => l.includes(p.id) ? l.filter(x => x !== p.id) : [...l, p.id])} ocupado={cambiando || p.robotSituacion === 'en_curso'} onRobot={(monto, correo) => mandar({ accion: 'robot', ids: String(p.id), monto, correo }, 'El robot no partió')} onBanco={b => elegirBanco([p.id], b)} onAnotar={(accion, texto) => mandar({ accion, ids: String(p.id), texto, visto: p.proveedor?.banco?.numero ?? '' }, 'No se pudo guardar')} onElegirCuenta={numero => mandar({ accion: 'elegirCuenta', ids: String(p.id), numero }, 'No se pudo cambiar la cuenta')} elegible={vista === 'POR_REVISAR' && lista.length > 1 && !p.problema} elegido={marcados.includes(p.id)}
            onElegir={v => setMarcados(m => v ? [...m, p.id] : m.filter(x => x !== p.id))} onAccion={tipo => setAccion({ tipo, pagos: [p] })} onCuenta={() => setCuentaDe(p)} onRegistrar={() => mandar({ accion: 'registrar', ids: String(p.id) }, 'No se pudo registrar el pago')} onLeer={accion => mandar({ accion, ids: String(p.id) }, accion === 'leerBanco' ? 'No se pudo leer Security' : 'No se guardó')} />
          ))])}
      </div>

      {elegidos.length > 0 && !accion && createPortal(
        <div className="fixed bottom-36 left-1/2 z-40 flex w-[min(calc(100vw-2rem),38rem)] -translate-x-1/2 flex-wrap items-center gap-3 rounded-xl border border-linea bg-white px-4 py-3 shadow-flotante sm:bottom-4 dark:border-slate-700 dark:bg-slate-900" data-testid="barra-pagos">
          <p className="mr-auto text-sm text-tinta dark:text-slate-100"><b className="font-semibold">{cuantos(elegidos.length)}</b> · <span className="tabular-nums">{clp(suma(elegidos))}</span></p>
          <Boton variante="fantasma" tamano="sm" onClick={() => setAccion({ tipo: 'devolver', pagos: elegidos })}>Devolver</Boton>
          {listosParaSubir ? <Boton variante="primario" tamano="sm" onClick={() => setAccion({ tipo: 'subir', pagos: elegidos })}>Marcar subidos a {bancoPago(elegidos[0].banco)?.banco}</Boton>
            : BANCOS_PAGO.map(b => <Boton key={b.id} variante="secundario" tamano="sm" disabled={cambiando} onClick={() => elegirBanco(elegidos.map(p => p.id), b.id)}>Pagar desde {b.banco}</Boton>)}
        </div>, document.body)}
      {cuentaDe && !cuentaDe.proveedor?.banco && <CuentaModal p={cuentaDe} onCerrar={() => setCuentaDe(null)} onListo={l => { onCambio(l); setCuentaDe(null); }} />}
      {cuentaDe?.proveedor?.banco && <CompletarModal p={cuentaDe} onCerrar={() => setCuentaDe(null)} onListo={l => { onCambio(l); setCuentaDe(null); }} />}
      {accion && <AccionModal {...accion} onCerrar={() => setAccion(null)} onListo={l => { onCambio(l); setAccion(null); setMarcados([]); }} />}
    </>
  );
}

/** Las transferencias de este pago que se vieron en Security, cargadas por el robot o a mano. */
function EnSecurity({ e, id }: { e: NonNullable<PagoPorHacer['enBanco']>; id: number }) {
  return (
    <div className="mt-3 border-t border-linea pt-3 text-[13px] dark:border-slate-800" data-testid={`en-security-${id}`}>
      <p className="font-medium text-tinta dark:text-slate-100">En {e.banco === 'bancoestado' ? 'BancoEstado' : 'Security'} <span className="font-normal text-xs text-tinta-2 dark:text-slate-400">visto el {fecha(e.at)} a las {e.at.slice(11, 16)}</span></p>
      <ul className="mt-1.5 space-y-1.5">
        {e.filas.map((f, i) => (
          <li key={f.numero || i} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
            <b className="w-24 font-semibold tabular-nums text-tinta dark:text-slate-50">{clp(f.monto)}</b>
            <Estado color={f.estado === 'PAGADA' ? '#059669' : '#d97706'}>{f.estado === 'PAGADA' ? 'Pagada' : e.banco === 'bancoestado' ? 'Espera aprobación' : 'Espera que la paguen'}</Estado>
            <span className="text-xs text-tinta-2 dark:text-slate-400">{f.numero && `N° ${f.numero} · `}{fecha(f.fecha)} {f.fecha.slice(11, 16)}{f.creadaPor && ` · ${f.creadaPor}`}</span>
          </li>
        ))}
      </ul>
      {e.sobra > 0 && <p className="mt-2 font-medium text-urgente" role="alert">Hay {clp(e.sobra)} de más en el banco para esta OC. Revisen cuál eliminar antes de pagar.</p>}
      {e.duda && <p className="mt-2 text-alerta">{e.duda}</p>}
      {!e.sobra && <p className="mt-2 text-tinta-2 dark:text-slate-400">{e.falta > 0 ? <>Falta cargar <b className="font-semibold tabular-nums text-tinta dark:text-slate-100">{clp(e.falta)}</b>.</> : 'No falta cargar nada.'}</p>}
    </div>
  );
}

type OnLeer = (accion: 'leerBanco' | 'revisado') => Promise<boolean>;
const COLOR_BANCO: Record<BancoPago, string> = { security: '#6a2e92', bancoestado: '#ff6b00' };
/** El banco elegido, difuminado al fondo y a la izquierda del renglón: su color y su logo. Al cambiar de banco, uno se funde con el otro.
 *  El logo va en su propio espacio, sin texto encima; en pantallas angostas queda solo el color. */
function FondoBanco({ banco, casilla, abierto }: { banco: BancoPago | null; casilla: boolean; abierto: boolean }) {
  return (
    <span aria-hidden className={`pointer-events-none absolute -inset-x-4 -top-3.5 -z-10 overflow-hidden ${abierto ? '-bottom-3 rounded-t-xl' : '-bottom-3.5 rounded-xl'}`}>
      {BANCOS_PAGO.map(b => (
        <span key={b.id} className={`absolute inset-0 transition-opacity duration-300 motion-reduce:transition-none ${b.id === banco ? 'opacity-100' : 'opacity-0'}`}>
          <span className="absolute inset-y-0 left-0 w-64 opacity-20 [mask-image:linear-gradient(to_right,black,transparent)] dark:opacity-40" style={{ backgroundColor: COLOR_BANCO[b.id] }} />
          <img src={`/bancos/${b.id}.svg`} alt="" className={`absolute top-5 hidden w-32 opacity-70 @4xl:block dark:opacity-90 ${b.id === 'bancoestado' ? 'dark:rounded dark:bg-white/80 dark:px-1' : ''} ${casilla ? 'left-11' : 'left-4'}`} />
        </span>
      ))}
    </span>
  );
}

function TarjetaPago({ p, abierto, onAbrir, ocupado, onRobot, onBanco, onAnotar, onElegirCuenta, elegible, elegido, onElegir, onAccion, onCuenta, onRegistrar, onLeer }: {
  p: PagoPorHacer; onRegistrar: () => void; onLeer: OnLeer; abierto: boolean; onAbrir: () => void; ocupado: boolean; onRobot: (monto: string, correo: string) => Promise<boolean>; onBanco: (b: BancoPago) => void; onAnotar: (accion: 'confirmada' | 'autorizar', texto: string) => void; onElegirCuenta: (numero: string) => void; elegible: boolean; elegido: boolean; onElegir: (v: boolean) => void; onAccion: (t: Accion['tipo']) => void; onCuenta: () => void;
}) {
  const prov = p.proveedor, abierta = p.estado === 'POR_REVISAR' || p.estado === 'SUBIDO', toast = useToast();
  const salio = !!p.visto?.porRegistrar.length, listo = !p.pauta?.paso, s = situacion(p);
  const incompleta = !!prov?.banco && !prov.extranjero && [!prov.banco.banco && 'el banco', !prov.banco.tipo && 'el tipo de cuenta', !prov.banco.correo && 'el correo'].filter(Boolean).join(' y ');
  const detalle = !abierta ? [] : [...(incompleta ? [`Falta ${incompleta} del proveedor`] : []), ...(p.pauta?.paso || p.pauta?.porComprobar ? p.pauta.motivos : []), ...(p.avisoCuenta ? [p.avisoCuenta] : []), ...[avisoParecidas(p.visto?.parecidas ?? [])].filter(x => x != null), ...(p.oc?.avisos ?? [])].map(t => t.replace(/\.$/, ''));
  const llenable = p.estado === 'POR_REVISAR' && p.banco === 'security' && !!prov?.banco && listo && !p.problema && !salio;
  const [subiendo, setSubiendo] = useState(false), resto = p.estado === 'SUBIDO' && !p.enBanco?.sobra && porCargar(p) > 0 && !!p.enBanco?.filas.length,
    conRobot = !salio && (llenable || (resto && p.banco === 'security' && !!prov?.banco && listo && !p.problema)) && p.hayRobot && !prov?.extranjero, enCurso = p.robotSituacion === 'en_curso', dudoso = p.robotSituacion === 'dudoso';
  // La extensión abre Security con la sesión de la persona y llena el formulario; nunca lo envía.
  const llenarEnSecurity = () => {
    if (!document.documentElement.dataset.extensionBancos) return toast.error('Falta la extensión', 'Instala o actualiza la extensión de bancos de LICITANK en este Chrome y recarga la página.');
    window.postMessage({ licitankLlenarSecurity: p.id }, window.location.origin);
    toast.info('Abriendo Security', 'Ingresa con tu clave si te la pide. Si no avanza solo, entra a «Transferir en línea a terceros».');
  };
  const deLaOc = !abierta ? [] : [...(p.oc?.facturas.length ? [{ color: '#059669', texto: `Factura N° ${p.oc.facturas.join(', ')}` }] : []), ...(p.oc?.avisos ?? []).map(texto => ({ color: '#d97706', texto }))];
  const revision: { color: string; texto: string }[] = !prov || !abierta ? [] : [
    ...(prov.bloqueo ? [] : [{ color: '#059669', texto: prov.extranjero ? 'Proveedor extranjero' : 'RUT válido' }]),
    ...(prov.enObuma ? [{ color: '#059669', texto: 'Existe en Obuma' }] : []),
    ...(prov.compras.cantidad ? [{ color: '#059669', texto: `${prov.compras.cantidad} ${prov.compras.cantidad === 1 ? 'compra anterior' : 'compras anteriores'} por ${clp(prov.compras.monto)}, la última el ${fecha(prov.compras.ultima)}` }] : []),
    ...(p.pagosHechos.cantidad ? [{ color: '#059669', texto: `Ya le hicimos ${p.pagosHechos.cantidad} ${p.pagosHechos.cantidad === 1 ? 'pago' : 'pagos'} por ${clp(p.pagosHechos.monto)}` }] : []),
    ...[...prov.porConfirmar, ...prov.avisos.filter(a => !p.pagosHechos.cantidad || !a.startsWith('Primera compra')), ...(p.cuentaEscritaPor ? [`La cuenta la escribió ${p.cuentaEscritaPor} al mandar este pago.`] : [])].map(texto => ({ color: '#d97706', texto })),
  ];
  return (
    <Tarjeta>
      {subiendo && <SubirSecurityModal p={p} onCerrar={() => setSubiendo(false)} onSubir={onRobot} />}
      <div data-testid={`pago-${p.id}`}>
        {/* Todo el renglón abre y cierra el pago; la casilla y el enlace quedan por encima. */}
        <div className="relative isolate flex items-start gap-3">
          <FondoBanco banco={bancoPago(p.banco)?.id ?? null} casilla={elegible} abierto={abierto} />
          {elegible && <input type="checkbox" checked={elegido} onChange={e => onElegir(e.target.checked)} aria-label={`Elegir el pago de la OC ${p.ocFolio}`} data-testid={`elegir-${p.id}`} className="relative z-10 mt-1 h-4 w-4 flex-shrink-0 accent-teal-700" />}
          <span className="hidden w-32 flex-shrink-0 pt-0.5 text-[13px] text-tinta-2 @4xl:block dark:text-slate-400">{!p.banco && 'Sin banco'}</span>
          <div className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto] gap-x-6 gap-y-1.5 @2xl:grid-cols-[minmax(0,1fr)_minmax(0,16rem)_9.5rem] @6xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1fr)_9.5rem]">
            <div className="min-w-0">
              <h3 className="text-[15px] font-semibold text-tinta dark:text-slate-50">
                <button type="button" onClick={onAbrir} aria-expanded={abierto} data-testid={`abrir-${p.id}`} className="break-words text-left after:absolute after:-inset-x-4 after:-inset-y-3.5 after:rounded-xl focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-marca/60">{p.proveedorNombre || 'Proveedor sin nombre'}</button>
              </h3>
              <p className="mt-0.5 text-xs text-tinta-2 dark:text-slate-400">OC {p.ocFolio} · <Link href={`/compras/${p.negocioId}?fase=compra`} className={`relative z-10 ${ENLACE}`}>{p.codigo}</Link>{!!p.oc?.facturas.length && ` · Factura ${p.oc.facturas.join(', ')}`}</p>
            </div>
            <p className="hidden min-w-0 text-[13px] text-tinta @6xl:block dark:text-slate-100"><span className="line-clamp-2 break-words">{p.razon}</span><span className="mt-0.5 block text-xs text-tinta-2 dark:text-slate-400">{p.creadoPorNombre ?? 'Alguien'}, {fecha(p.createdAt)}</span></p>
            <div className="order-last col-span-2 min-w-0 text-[13px] text-tinta @2xl:order-none @2xl:col-span-1 dark:text-slate-100" data-testid={`situacion-${p.id}`}>
              <span className="font-medium [&_span]:whitespace-normal"><Estado color={s.color}>{s.texto}</Estado></span>
              {!abierto && detalle.length > 0 && <p className="mt-0.5 break-words text-xs text-tinta-2 dark:text-slate-400">{detalle.join(' · ')}</p>}
            </div>
            <div className="text-right">
              <p className="text-lg font-semibold leading-6 tabular-nums text-tinta dark:text-slate-50">{clp(abierta ? falta(p) : p.monto)}</p>
              <p className="text-xs text-tinta-2 dark:text-slate-400">{p.tipo === 'ABONO' ? 'Abono' : 'Pago completo'}</p>
            </div>
          </div>
          <Chevron size={16} stroke={1.75} aria-hidden className={`mt-1 flex-shrink-0 text-slate-400 transition-transform duration-150 motion-reduce:transition-none ${abierto ? 'rotate-180' : ''}`} />
        </div>

        {/* En monitores anchos, dos columnas: a la izquierda qué se paga y a quién; a la derecha, lo que va al banco. */}
        {abierto && <>
        <div className="mt-3 border-t border-linea pt-3 @6xl:flex @6xl:gap-8 dark:border-slate-800">
        <div className="@container min-w-0 flex-1">
        <p className="text-xs text-tinta-2 dark:text-slate-400">{p.licitacion}{p.oc?.total != null && <span className="block tabular-nums">Total de la OC {clp(p.oc.total)}{!!p.oc.pagado && `, ya pagado ${clp(p.oc.pagado)}`}</span>}</p>
        <p className="mt-2 text-[13px] text-tinta dark:text-slate-200"><span className="text-tinta-2 dark:text-slate-400">{p.creadoPorNombre ?? 'Alguien'}, {fecha(p.createdAt)}:</span> {p.razon} <Adjuntos lista={p.adjuntos} /></p>

        {p.problema && <div className="mt-3"><Banner variante="error">{p.problema}</Banner></div>}
        {deLaOc.length > 0 && <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5 text-[13px] [&_span]:whitespace-normal">{deLaOc.map(r => <li key={r.texto}><Estado color={r.color}>{r.texto}</Estado></li>)}</ul>}

        {abierta && !p.problema && p.pauta && <PautaDelPago p={p} extra={revision} ocupado={ocupado} onAnotar={onAnotar} onElegirCuenta={onElegirCuenta} onCuenta={onCuenta} />}
        </div>
        <div className="@container min-w-0 flex-1 empty:hidden @6xl:border-l @6xl:border-linea @6xl:pl-8 @6xl/pagina:[&>*:first-child]:mt-0 @6xl/pagina:[&>*:first-child]:border-t-0 @6xl/pagina:[&>*:first-child]:pt-0 dark:@6xl:border-slate-800">
        {p.estado === 'POR_REVISAR' && !p.problema && listo && (
          <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-linea pt-3 text-[13px] text-tinta dark:border-slate-800 dark:text-slate-200" role="group" aria-label={`Banco para pagar la OC ${p.ocFolio}`}>
            Pagar desde
            <Pestanas<string> id={`banco-${p.id}`} valor={p.banco ?? ''} onCambio={v => { if (!ocupado && v !== p.banco) onBanco(v as BancoPago); }} opciones={BANCOS_PAGO.map(b => ({ valor: b.id, etiqueta: b.banco }))} />
            <span className="text-xs text-tinta-2 dark:text-slate-400">{!p.banco ? 'Elige desde qué banco se paga.' : p.banco === 'bancoestado' ? 'También aparece en el cuadro de la extensión, dentro de BancoEstado.' : ''}</span>
          </div>
        )}

        {abierta && !p.problema && !((salio || (p.enBanco?.filas.length && !porCargar(p))) && p.estado === 'POR_REVISAR') && (listo || (p.estado === 'SUBIDO' && prov?.banco)) && <DatosBanco p={p} tope={bancoPago(p.banco)?.tope ?? Infinity} onCompletar={enCurso || prov?.extranjero ? null : onCuenta} ocupado={ocupado} conRobot={conRobot} onLeer={onLeer} />}

        {p.subidoAt && p.estado !== 'DEVUELTO' && (
          <p className="mt-3 text-[13px] text-tinta dark:text-slate-200"><Estado color={p.estado === 'PAGADO' ? '#059669' : '#0f766e'}>{p.estado === 'PAGADO' ? 'Pagado' : `Subido a ${bancoPago(p.banco)?.banco ?? 'el banco'}${salio ? '' : ', falta que el jefe lo realice'}`}</Estado>
            <span className="ml-2 text-tinta-2 dark:text-slate-400">Subido el {fecha(p.subidoAt)} por {p.subidoPorNombre ?? '—'}{p.subidoTexto && `: ${p.subidoTexto}`}</span> <Adjuntos lista={p.subidoAdjuntos} />
            {p.estado === 'SUBIDO' && p.pagado > 0 && <span className="ml-2 tabular-nums">Ya realizado {clp(p.pagado)} de {clp(p.monto)}.</span>}
          </p>
        )}
        {!p.subidoAt && p.estado === 'PAGADO' && <div className="mt-3 text-[13px]"><Estado color="#059669">Pagado</Estado></div>}
        {p.estado === 'DEVUELTO' && <div className="mt-3 text-[13px]"><Estado color="#dc2626">Devuelto: {p.motivo}</Estado></div>}

        {(p.estado === 'POR_REVISAR' || enCurso || resto) && abierta && p.robot && (enCurso || p.robot.error || dudoso) && (
          <div className="mt-3 text-[13px]" role="status" data-testid={`robot-${p.id}`}>
            {enCurso ? <span className="inline-flex items-center gap-2 text-tinta dark:text-slate-100"><Loader2 size={16} className="animate-spin text-slate-400" />{p.robot.paso}… Lo pidió {p.robot.por ?? 'alguien'}.</span>
              : <p className={dudoso ? 'text-urgente' : 'text-alerta'}>{p.robot.error ?? 'El robot se cortó a medio enviar. Al reintentar, primero mira en el banco si se cargó.'}</p>}
            {!p.enBanco && p.robot.partes.some(x => x.estado === 'ENVIADA') && <p className="mt-1 text-xs text-tinta-2 dark:text-slate-400">Ya en el banco: {p.robot.partes.filter(x => x.estado === 'ENVIADA').map(x => clp(x.monto)).join(' · ')}.</p>}
          </div>
        )}

        {p.visto && (p.estado !== 'POR_REVISAR' || p.visto.filas.length > 0 || salio || p.visto.parecidas.length > 0) && <VistoBanco p={p} />}

        {abierta && p.enBanco && (p.enBanco.filas.length > 0 || p.enBanco.duda) && <EnSecurity e={p.enBanco} id={p.id} />}
        </div>
        </div>

        {abierta && !enCurso && (
          <div className="mt-3 flex flex-wrap items-center justify-end gap-2 border-t border-linea pt-3 dark:border-slate-800">
            {p.estado === 'SUBIDO' && <Link href={`/compras/${p.negocioId}?fase=compra`} className={`mr-auto text-[13px] ${ENLACE}`}>Buscar pagos en la licitación</Link>}
            {p.pagado === 0 && <Boton variante="fantasma" tamano="sm" onClick={() => onAccion('devolver')} data-testid={`devolver-${p.id}`}>Devolver</Boton>}
            {p.estado === 'POR_REVISAR'
              ? listo && !salio && <><Boton variante={llenable || faltaLeer(p) ? 'secundario' : 'primario'} tamano="sm" disabled={!!p.problema || !p.banco} onClick={() => onAccion('subir')} data-testid={`subir-${p.id}`}>Marcar subido al banco</Boton>
                {llenable && !faltaLeer(p) && (!conRobot || p.robot?.error) && !dudoso && !p.robot?.partes.some(x => x.estado === 'ENVIADA') && !p.enBanco?.filas.length && <Boton variante={conRobot ? 'secundario' : 'primario'} tamano="sm" onClick={llenarEnSecurity} data-testid={`llenar-${p.id}`}>Llenar en Security</Boton>}
                </>
              : !salio && <Boton variante="secundario" tamano="sm" disabled={!!p.problema} onClick={() => onAccion('pagado')} data-testid={`pagado-${p.id}`}>Marcar pagado</Boton>}
            {salio && p.visto?.registrable && <Boton variante="primario" tamano="sm" disabled={ocupado || !!p.problema} onClick={onRegistrar} data-testid={`registrar-${p.id}`}>Registrar pago</Boton>}
            {conRobot && <Boton variante="primario" tamano="sm" disabled={ocupado} onClick={() => setSubiendo(true)} data-testid={`robot-subir-${p.id}`}>{p.robot?.error || dudoso ? 'Reintentar en Security' : p.enBanco?.filas.length && p.enBanco.falta ? 'Subir el resto' : 'Subir a Security'}</Boton>}
          </div>
        )}
        </>}
      </div>
    </Tarjeta>
  );
}

/** Sin una lectura reciente no se muestran los datos para copiar: alguien pudo pagarlo hace poco. */
function LeerPrimero({ p, ocupado, conRobot, onLeer }: { p: PagoPorHacer; ocupado: boolean; conRobot: boolean; onLeer: OnLeer }) {
  const banco = bancoPago(p.banco)?.banco, security = p.banco === 'security' && p.hayRobot, leido = p.visto?.leido;
  const [leyendo, setLeyendo] = useState(false), [seguro, setSeguro] = useState(false);
  const correr = async (a: 'leerBanco' | 'revisado') => { setLeyendo(true); await onLeer(a); setLeyendo(false); };
  return (
    <div className="text-[13px] text-tinta dark:text-slate-200" data-testid={`leer-primero-${p.id}`}>
      <p className="font-medium">Antes de subirlo a mano, lee {banco}</p>
      <p className="mt-1 text-tinta-2 dark:text-slate-400">Así se comprueba que nadie lo haya pagado ya. {leido ? `Se leyó por última vez el ${fecha(leido)} a las ${leido.slice(11)}.` : 'Todavía no se ha leído.'} La lectura vale 1 hora.{conRobot && ' Con «Subir a Security» no hace falta: el robot mira el banco en el momento.'}</p>
      {!security && p.banco === 'bancoestado' && <p className="mt-1 text-tinta-2 dark:text-slate-400">Entra a BancoEstado con la extensión: los pagos se leen solos, en cerca de un minuto. Después vuelve aquí y recarga la página.</p>}
      <div className="mt-2 flex flex-wrap items-center gap-3">
        {security && <Boton variante="secundario" tamano="sm" disabled={ocupado || leyendo} onClick={() => correr('leerBanco')} data-testid={`leer-${p.id}`}>{leyendo ? <><Loader2 size={16} className="animate-spin" />Leyendo Security…</> : 'Leer Security'}</Boton>}
        {p.lectura?.aMano && <>
          <label className="flex items-center gap-2"><input type="checkbox" checked={seguro} onChange={e => setSeguro(e.target.checked)} data-testid={`seguro-${p.id}`} className="h-4 w-4 flex-shrink-0 accent-teal-700" />No puedo leerlo. Miré en el banco y este pago no está hecho</label>
          {seguro && <Boton variante="secundario" tamano="sm" disabled={ocupado || leyendo} onClick={() => correr('revisado')} data-testid={`revisado-${p.id}`}>Seguir con mi nombre</Boton>}
        </>}
      </div>
    </div>
  );
}

/** Lo que dicen los movimientos leídos del banco sobre este pago. Nunca lo que escribió una persona. */
function VistoBanco({ p }: { p: PagoPorHacer }) {
  const v = p.visto!, aviso = avisoParecidas(v.parecidas);
  const t = v.estado === 'VISTO' ? { color: VERDE, texto: 'Visto en el banco' } : v.estado === 'PARTE' ? { color: AMBAR, texto: `Vistos en el banco ${clp(v.monto)} de ${clp(p.monto)}` }
    : v.porRegistrar.length ? { color: ROJO, texto: 'Ya salió del banco y falta registrarlo' } : { color: AMBAR, texto: 'Sin ver en el banco' };
  const fila = (x: TransferenciaVista, nueva: boolean) => (
    <li key={x.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
      <b className="w-24 font-semibold tabular-nums text-tinta dark:text-slate-50">{clp(x.monto)}</b>
      {nueva && v.estado !== 'SIN_VER' && <Estado color={ROJO}>Sin registrar</Estado>}
      <span className="text-xs text-tinta-2 dark:text-slate-400">{NOMBRE_BANCO_PAGO[x.banco] ?? x.banco}, {fecha(x.fecha)}{x.numero && ` · N° ${x.numero}`}</span>
      {x.otroRut && <span className="text-xs text-urgente">Fue a otro RUT</span>}
    </li>);
  return (
    <div className="mt-3 border-t border-linea pt-3 text-[13px] text-tinta dark:border-slate-800 dark:text-slate-200" data-testid={`visto-${p.id}`}>
      <span className="font-medium"><Estado color={t.color}>{t.texto}</Estado></span>
      {(v.filas.length > 0 || v.porRegistrar.length > 0) && <ul className="mt-1.5 space-y-1.5">{v.filas.map(x => fila(x, false))}{v.porRegistrar.map(x => fila(x, true))}</ul>}
      {v.porRegistrar.length > 0 && <p className="mt-2 text-tinta-2 dark:text-slate-400">{v.registrable ? 'Regístralo aquí. Hasta entonces no se puede subir ni anotar a mano, para no pagarlo dos veces.'
        : <>No calza con lo que falta de esta orden, o es de varias. Revísalo en <Link href={`/compras/${p.negocioId}?fase=compra`} className={ENLACE}>la licitación</Link>, en «Buscar pagos». Hasta entonces no se puede subir ni anotar a mano.</>}</p>}
      {aviso && <p className="mt-2 text-alerta">{aviso}</p>}
      {p.sinAparecer && !v.porRegistrar.length && <p className="mt-2 text-alerta" data-testid={`sin-aparecer-${p.id}`}>{sinPagarEn(p)}. Revisa si falta cargarlo o si el jefe todavía no lo realiza.</p>}
      {v.estado !== 'VISTO' && <p className="mt-1.5 text-xs text-tinta-2 dark:text-slate-400">{v.leido ? `${bancoPago(p.banco)?.banco ?? 'Los bancos'}: movimientos leídos hasta el ${fecha(v.leido)} a las ${v.leido.slice(11)}.` : 'Todavía no se leen los movimientos de ese banco.'}</p>}
    </div>
  );
}

const TITULO_PAUTA = {
  negro: { color: '#0f172a', texto: 'No pasa las pruebas' },
  amarillo: { color: '#d97706', texto: 'Se puede subir, pero queda algo por comprobar' },
  verde: { color: '#059669', texto: 'Pasa las pruebas' },
};
/** El resultado del proveedor y su cuenta, y lo que falta para subir el pago. De dónde sale cada dato llega solo a los administradores (`p.riesgo`). */
function PautaDelPago({ p, extra, ocupado, onAnotar, onElegirCuenta, onCuenta }: {
  p: PagoPorHacer; extra: { color: string; texto: string }[]; ocupado: boolean; onAnotar: (accion: 'confirmada' | 'autorizar', texto: string) => void; onElegirCuenta: (numero: string) => void; onCuenta: () => void;
}) {
  const a = p.pauta!, b = p.proveedor?.banco, admin = useSession().usuario?.rol === 'admin', [texto, setTexto] = useState('');
  const t = a.color === 'amarillo' && a.confirmada ? { color: '#059669', texto: 'Proveedor confirmado' } : a.autorizada ? { color: '#d97706', texto: 'Autorizado por un administrador' } : TITULO_PAUTA[a.color];
  const anotar = a.porComprobar ? { accion: 'confirmada' as const, rotulo: 'Con quién hablaste', ejemplo: 'Ej: Marcela, de cobranzas', boton: 'Confirmó la cuenta', minimo: 3 }
    : a.paso === 'autorizar' && admin ? { accion: 'autorizar' as const, rotulo: 'Por qué lo autorizas', ejemplo: 'Ej: conocemos al dueño, ya entregó', boton: 'Autorizar el pago', minimo: 5 } : null;
  return (
    <div className="mt-3 border-t border-linea pt-3 text-[13px] text-tinta dark:border-slate-800 dark:text-slate-200" data-testid={`pauta-${p.id}`}>
      <p className="text-[15px] font-semibold text-tinta dark:text-slate-50"><span aria-hidden style={{ backgroundColor: t.color }} className="mr-2 inline-block h-2 w-2 rounded-full align-middle dark:ring-1 dark:ring-slate-400" />{t.texto}</p>
      {a.motivos.length > 0 && <p className="mt-1" data-testid={`motivos-${p.id}`}>{a.motivos.join(' · ')}</p>}
      {a.paso === 'corregir' && <p className="mt-2 text-tinta-2 dark:text-slate-400">No se puede subir. Si el problema es la cuenta, pregúntale al proveedor cuál es la correcta y corrígela en <Link href="/compras/proveedores" className={ENLACE}>Proveedores</Link>. Si es el proveedor, devuelve el pago.</p>}
      {a.paso === 'autorizar' && !admin && <p className="mt-2 text-tinta-2 dark:text-slate-400">Falta que un administrador lo autorice.</p>}
      {a.paso === 'cuenta' && <Boton variante="secundario" tamano="sm" className="mt-2" onClick={onCuenta} data-testid={`cuenta-${p.id}`}>Ingresar cuenta</Boton>}
      {p.enBancos && <p className="mt-2" data-testid={`en-bancos-${p.id}`}>Ya le hemos transferido {p.enBancos.cantidad} {p.enBancos.cantidad === 1 ? 'vez' : 'veces'} por {p.enBancos.bancos.map(x => NOMBRE_BANCO_PAGO[x] ?? x).join(' y ')}. La última, el {fecha(p.enBancos.ultima)}.</p>}
      {p.pagadoAntes && <p className="mt-2" data-testid={`pagado-antes-${p.id}`}>Ya le hemos transferido por {NOMBRE_BANCO_PAGO[p.pagadoAntes.banco] ?? p.pagadoAntes.banco}. La última, el {fecha(p.pagadoAntes.fecha)}.</p>}
      {p.cuentas.length > 0 && <ElegirCuenta p={p} ocupado={ocupado} onElegir={onElegirCuenta} />}
      {a.porComprobar && <>
        <p className="mt-2 text-tinta-2 dark:text-slate-400">{a.telefono || a.correo ? 'Puedes subirlo así. Si logras hablar con el proveedor, anótalo aquí y no se vuelve a avisar.' : 'Puedes subirlo así. Si logras hablar con el proveedor, anótalo aquí. Busca su teléfono en su sitio web, no en el mensaje donde llegó la cuenta.'}</p>
        <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3 [&_dd]:whitespace-normal [&_dd]:break-words @2xl:grid-cols-4">
          {a.telefono && <Dato rotulo="Teléfono"><Copiar valor={a.telefono} /></Dato>}
          {a.correo && <Dato rotulo="E-mail"><Copiar valor={a.correo} /></Dato>}
          <Dato rotulo="N° de cuenta">{faltaLeer(p) ? b?.numero : <Copiar valor={b?.numero ?? ''} />}</Dato>
          <Dato rotulo="Banco">{[b?.banco, b?.tipo].filter(Boolean).join(', ')}</Dato>
        </dl></>}
      {anotar && (
        <form className="mt-3 flex flex-wrap items-end gap-2" onSubmit={e => { e.preventDefault(); onAnotar(anotar.accion, texto); }}>
          <label className="min-w-0 flex-1 basis-56 font-medium">{anotar.rotulo}
            <input value={texto} maxLength={anotar.accion === 'autorizar' ? 500 : 120} placeholder={anotar.ejemplo} onChange={e => setTexto(e.target.value)} data-testid={`anotar-texto-${p.id}`} className={`${CAMPO} h-9`} /></label>
          <Boton variante={anotar.accion === 'autorizar' ? 'primario' : 'secundario'} type="submit" disabled={ocupado || texto.trim().length < anotar.minimo} data-testid={`anotar-${p.id}`}>{anotar.boton}</Boton>
        </form>
      )}
      {a.autorizada && <p className="mt-2 break-words text-xs text-tinta-2 dark:text-slate-400">Lo autorizó {a.autorizada.porNombre ?? '—'} el {fecha(a.autorizada.at)}: {a.autorizada.motivo}</p>}
      {a.color !== 'verde' && a.confirmada && <p className="mt-2 break-words text-xs text-tinta-2 dark:text-slate-400">{a.confirmada.porNombre ?? '—'} confirmó la cuenta el {fecha(a.confirmada.at)}. Habló con {a.confirmada.con}.</p>}
      {p.riesgo && (
        <details className="mt-3" data-testid={`fuentes-${p.id}`}>
          <summary className={`cursor-pointer rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-marca/60 ${ENLACE}`}>De dónde sale</summary>
          <div className="mt-3 space-y-3">
            <ul className="flex flex-wrap gap-x-5 gap-y-1.5 [&_span]:whitespace-normal">{extra.map(r => <li key={r.texto}><Estado color={r.color}>{r.texto}</Estado></li>)}</ul>
            <ResultadoRiesgo riesgo={p.riesgo} confirmar={false} />
            {p.proveedor?.rut && !p.proveedor.extranjero && <p className="flex flex-wrap items-center gap-x-4 gap-y-2"><Copiar valor={p.proveedor.rut} /><a href="https://oficinajudicialvirtual.pjud.cl/" target="_blank" rel="noopener noreferrer" className={ENLACE}>Ver juicios</a></p>}
            {p.validacion && <ValidarCuenta v={p.validacion} id={p.id} />}
          </div>
        </details>
      )}
    </div>
  );
}

/** El proveedor tiene más de una cuenta usada: a cuál va este pago. No cambia su ficha. */
function ElegirCuenta({ p, ocupado, onElegir }: { p: PagoPorHacer; ocupado: boolean; onElegir: (numero: string) => void }) {
  const actual = cuentaPlana(p.proveedor?.banco?.numero ?? ''), fija = p.estado !== 'POR_REVISAR' || !!p.enBanco?.filas.length || !!p.robot?.partes.some(x => x.estado !== 'PENDIENTE');
  return (
    <fieldset className="mt-3" disabled={ocupado || fija} data-testid={`cuentas-${p.id}`}>
      <legend className="font-medium">A qué cuenta se paga</legend>
      <div className="mt-1.5 space-y-1.5">{p.cuentas.map(c => (
        <label key={c.numero} className="flex items-start gap-2">
          <input type="radio" name={`cuenta-${p.id}`} checked={cuentaPlana(c.numero) === actual} onChange={() => onElegir(c.numero)} data-testid={`cuenta-${p.id}-${c.numero.slice(-4)}`} className="mt-0.5 h-4 w-4 flex-shrink-0 accent-teal-700" />
          <span className="min-w-0 break-words">{c.banco || 'Banco sin identificar'}, terminada en <b className="font-semibold tabular-nums">{c.numero.slice(-4)}</b>
            <span className="text-tinta-2 dark:text-slate-400"> · {c.pagada ? `última transferencia el ${fecha(c.pagada.fecha)}` : 'sin transferencias vistas'}{c.deFicha && ' · la de su ficha'}</span></span>
        </label>
      ))}</div>
      {p.avisoCuenta && <p className="mt-2 text-alerta" data-testid={`aviso-cuenta-${p.id}`}>{p.avisoCuenta}</p>}
      <p className="mt-1.5 text-xs text-tinta-2 dark:text-slate-400">{fija ? 'Ya está en el banco: para usar otra cuenta, devuelve el pago.' : 'Vale solo para este pago. La ficha del proveedor no cambia.'}{p.cuentaElegida && ` La eligió ${p.cuentaElegida.porNombre ?? '—'} el ${fecha(p.cuentaElegida.at)}.`}</p>
    </fieldset>
  );
}

/** Lo que hay que escribir en el banco, cada dato con su botón de copiar y en el orden en que lo pide Security (Transferir en línea a terceros). */
function DatosBanco({ p, tope, onCompletar, ocupado, conRobot, onLeer }: { p: PagoPorHacer; tope: number; onCompletar: (() => void) | null; ocupado: boolean; conRobot: boolean; onLeer: OnLeer }) {
  const leer = faltaLeer(p);
  const b = p.proveedor?.banco, nueva = !!p.banco && p.nuevaEn.includes(p.banco), tramos = p.banco ? tramosEnBanco(falta(p), p.banco, nueva) : tramosDe(falta(p), tope);
  const primera = p.banco && avisoPrimera(falta(p), p.banco, nueva);
  const rut = b?.rutTitular || p.proveedor?.rut || p.proveedorRut;
  return (
    <div className="mt-3 border-t border-linea pt-3 dark:border-slate-800">
      {primera && <p className="mb-3 text-[13px] text-alerta" data-testid={`primera-${p.id}`}>{primera}</p>}
      {leer ? p.banco && <LeerPrimero p={p} ocupado={ocupado} conRobot={conRobot} onLeer={onLeer} /> : <dl className="grid grid-cols-2 gap-x-4 gap-y-3 @2xl:grid-cols-4">
        <div className={tramos.length > 1 ? 'col-span-2 @2xl:col-span-4' : ''}><Dato rotulo="Monto">
          <Copiar valor={String(falta(p))} texto={clp(falta(p))} />
          {tramos.length > 1 && <span className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-[13px] font-normal"><span className="text-tinta-2 dark:text-slate-400">{primera ? `En ${tramos.length} transferencias:` : `Si el banco no lo acepta junto, en ${tramos.length}:`}</span>{tramos.map((t, i) => <Copiar key={i} valor={String(t)} texto={clp(t)} />)}</span>}
        </Dato></div>
        {b && <>
          <Dato rotulo="Nombre"><Copiar valor={b.titular || p.proveedorNombre || ''} /></Dato>
          <Dato rotulo="RUT"><Copiar valor={rut ?? ''} /></Dato>
          <Dato rotulo="N° de cuenta"><Copiar valor={b.numero.replace(/[\s.-]/g, '')} /></Dato>
          <Dato rotulo="Banco"><span className="whitespace-normal">{b.banco || <Estado color="#d97706">Falta</Estado>}</span></Dato>
          <Dato rotulo="Tipo de cuenta">{b.tipo || <Estado color="#d97706">Falta</Estado>}</Dato>
          {(b.correo || onCompletar) && <Dato rotulo="E-mail">{b.correo ? <Copiar valor={b.correo} /> : <Estado color="#d97706">Falta</Estado>}</Dato>}
        </>}
        <Dato rotulo="Comentario o asunto"><Copiar valor={p.asunto} /></Dato>
      </dl>}
      {!leer && p.lectura?.revisadoPor && <p className="mt-2 text-xs text-tinta-2 dark:text-slate-400">{p.lectura.revisadoPor} declaró que lo revisó en el banco.</p>}
      {b && onCompletar && <Boton variante={b.banco && b.tipo && b.correo ? 'fantasma' : 'secundario'} tamano="sm" className="mt-2" onClick={onCompletar} data-testid={`completar-${p.id}`}>{b.banco && b.tipo && b.correo ? 'Cambiar correo' : 'Completar datos'}</Boton>}
    </div>
  );
}

const COLOR_CUENTA = { verde: '#059669', amarillo: '#d97706', rojo: '#dc2626' };
/** ¿La cuenta es de ese proveedor? El cruce con la OC, el SII, su factura, sus cotizaciones y lo ya pagado en Security. */
function ValidarCuenta({ v, id }: { v: NonNullable<PagoPorHacer['validacion']>; id: number }) {
  return (
    <div className="mt-3 border-t border-linea pt-3 text-[13px] text-tinta dark:border-slate-800 dark:text-slate-200 [&_span]:whitespace-normal" data-testid={`validacion-${id}`}>
      <p className="text-sm font-semibold"><Estado color={COLOR_CUENTA[v.color]}>{v.color === 'verde' ? 'Cuenta comprobada' : v.color === 'amarillo' ? 'Cuenta por confirmar' : 'La cuenta no calza: no se puede subir el pago'}</Estado></p>
      <ul className="mt-2 space-y-1.5">{v.puntos.map(x => (
        <li key={x.texto}><Estado color={COLOR_CUENTA[x.color]}>{x.texto}</Estado>{x.url && <> <a href={x.url} target="_blank" rel="noopener noreferrer" className={ENLACE}>Ver cotización</a></>}</li>
      ))}</ul>
      {v.contacto && <p className="mt-2 break-words text-tinta-2 dark:text-slate-400">{v.contacto}</p>}
      {v.color === 'rojo' && <p className="mt-2">Pregúntale al proveedor cuál es la correcta y corrígela en <Link href="/compras/proveedores" className={ENLACE}>Proveedores</Link>.{!v.pagada && ' Si ya le han pagado a esta por Security, aprieta «Revisar Security» para comprobarlo.'}</p>}
    </div>
  );
}

function Copiar({ valor, texto }: { valor: string; texto?: string }) {
  const [listo, setListo] = useState(false), toast = useToast();
  if (!valor) return <>—</>;
  const copiar = () => navigator.clipboard.writeText(valor).then(() => { setListo(true); setTimeout(() => setListo(false), 1500); }).catch(() => toast.error('No se pudo copiar', 'Selecciónalo y cópialo a mano.'));
  return (
    <button type="button" onClick={copiar} aria-label={`Copiar ${texto ?? valor}`} className="inline-flex max-w-full items-start gap-1.5 rounded text-left tabular-nums hover:text-teal-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-marca/60 dark:hover:text-teal-400">
      <span className="min-w-0 whitespace-normal break-words">{texto ?? valor}</span>
      {listo ? <Check size={14} stroke={1.75} className="mt-0.5 flex-shrink-0 text-emerald-600" /> : <Copy size={14} stroke={1.75} className="mt-0.5 flex-shrink-0 text-slate-400" />}
    </button>
  );
}

const Adjuntos = ({ lista }: { lista: { url: string; nombre: string | null }[] }) => <>{lista.map((a, i) => (
  <a key={i} href={a.url} target="_blank" rel="noopener noreferrer" className={`ml-1 inline-flex items-center gap-0.5 text-xs ${ENLACE}`}><Paperclip size={12} /> {a.nombre || 'adjunto'}</a>
))}</>;

const hoy = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

/** La cuenta que falta, escrita a mano. Queda en la ficha del proveedor para los pagos que vengan. */
function CuentaModal({ p, onCerrar, onListo }: { p: PagoPorHacer; onCerrar: () => void; onListo: (l: PagoPorHacer[]) => void }) {
  const toast = useToast(), extranjero = !!p.proveedor?.extranjero, rut = p.proveedor?.rut ?? p.proveedorRut ?? '';
  const [c, setC] = useState<CuentaProveedor>(cuentaVacia(p.proveedor?.nombre ?? p.proveedorNombre, extranjero ? '' : rut));
  const [guardando, setGuardando] = useState(false), [error, setError] = useState<string | null>(null);
  const [propuesta, setPropuesta] = useState<CuentaPropuesta | null>(null), [revisada, setRevisada] = useState(false), [buscando, setBuscando] = useState(!extranjero);
  // La cuenta que trae una cotización ya leída, para no escribirla. Si no hay o falla, se escribe a mano.
  useEffect(() => {
    if (extranjero) return;
    let vivo = true;
    fetch(`/api/compras/pagos-por-hacer?cuenta=${p.id}`, { cache: 'no-store' }).then(r => r.json()).then((d: { propuesta?: CuentaPropuesta | null }) => { if (vivo && d.propuesta) { setPropuesta(d.propuesta); setC(d.propuesta.cuenta); } })
      .catch(() => {}).finally(() => { if (vivo) setBuscando(false); });
    return () => { vivo = false; };
  }, [p.id, extranjero]);
  const guardar = async () => {
    const v = validarCuenta(c, extranjero);
    if (v.error !== undefined) return setError(v.error);
    if (propuesta && !revisada) return setError(FALTA_COMPARAR);
    setGuardando(true); setError(null);
    try {
      const fd = new FormData();
      fd.set('accion', 'cuenta'); fd.set('ids', String(p.id));
      for (const [k, valor] of Object.entries(v.cuenta)) fd.set(k, valor);
      const r = await fetch('/api/compras/pagos-por-hacer', { method: 'POST', body: fd }), d = await r.json().catch(() => ({}));
      if (!r.ok || !d.success) throw new Error(d.error || 'No se pudo guardar. Intenta de nuevo.');
      toast.success('Cuenta guardada', p.proveedorNombre ?? undefined);
      onListo(d.pagos);
    } catch (e) { setError(e instanceof Error ? e.message : 'No se pudo guardar.'); } finally { setGuardando(false); }
  };
  return (
    <Modal open onClose={() => { if (!guardando) onCerrar(); }} title="Cuenta bancaria del proveedor" subtitle={`${p.proveedorNombre ?? 'Proveedor'} · Queda guardada en su ficha para los próximos pagos.`} footer={<>
      <Boton variante="fantasma" onClick={onCerrar} disabled={guardando}>Cancelar</Boton>
      <Boton variante="primario" onClick={guardar} disabled={guardando || buscando} icono={guardando ? <Loader2 size={16} className="animate-spin" /> : undefined} data-testid="cuenta-guardar">{guardando ? 'Guardando…' : 'Guardar cuenta'}</Boton>
    </>}>
      <div className="space-y-4">
        {buscando ? <Esqueleto className="h-48 rounded-lg" /> : <>
          {propuesta && <OrigenCuenta p={propuesta} />}
          <CamposCuenta c={c} rut={rut} extranjero={extranjero} onCambio={v => { setC(v); setRevisada(false); setError(null); }} />
          {propuesta && <CuentaRevisada valor={revisada} onCambio={v => { setRevisada(v); setError(null); }} testid="cuenta-revisada" />}
        </>}
        {error && <p className="text-xs text-urgente" role="alert">{error}</p>}
      </div>
    </Modal>
  );
}

/** Lo que le falta a la cuenta que ya tiene, o cambiarle el correo. El N° de cuenta se corrige en Proveedores. */
function CompletarModal({ p, onCerrar, onListo }: { p: PagoPorHacer; onCerrar: () => void; onListo: (l: PagoPorHacer[]) => void }) {
  const toast = useToast(), b = p.proveedor!.banco!, ficha = p.cuentas.find(c => c.deFicha);
  // Con otra cuenta elegida para este pago solo se cambia el correo: el banco y el tipo que se guardan son los de la ficha.
  const guardada = ficha && cuentaPlana(ficha.numero) !== cuentaPlana(b.numero) ? { ...b, banco: b.banco || 'Sin banco', tipo: b.tipo || 'Sin tipo' } : b;
  const [c, setC] = useState<CuentaProveedor>({ banco: b.banco ?? '', tipo: b.tipo ?? '', numero: b.numero, titular: b.titular ?? '', rutTitular: b.rutTitular ?? '', correo: b.correo ?? '' });
  const [guardando, setGuardando] = useState(false), [error, setError] = useState<string | null>(null);
  const guardar = async () => {
    const v = completarDatos(guardada, c);
    if (v.error !== undefined) return setError(v.error);
    if (!v.guardar) return onCerrar();
    setGuardando(true); setError(null);
    try {
      const fd = new FormData();
      for (const [k, valor] of Object.entries({ accion: 'completar', ids: String(p.id), visto: b.numero, ...v.guardar })) fd.set(k, valor);
      const r = await fetch('/api/compras/pagos-por-hacer', { method: 'POST', body: fd }), d = await r.json().catch(() => ({}));
      if (!r.ok || !d.success) throw new Error(d.error || 'No se pudo guardar. Intenta de nuevo.');
      toast.success('Datos guardados', p.proveedorNombre ?? undefined);
      onListo(d.pagos);
    } catch (e) { setError(e instanceof Error ? e.message : 'No se pudo guardar.'); setGuardando(false); }
  };
  return (
    <Modal open onClose={() => { if (!guardando) onCerrar(); }} title="Datos para la transferencia" subtitle={`OC ${p.ocFolio} · ${p.proveedorNombre ?? 'Proveedor'}`} footer={<>
      <Boton variante="fantasma" onClick={onCerrar} disabled={guardando}>Cancelar</Boton>
      <Boton variante="primario" onClick={guardar} disabled={guardando} icono={guardando ? <Loader2 size={16} className="animate-spin" /> : undefined} data-testid="completar-guardar">{guardando ? 'Guardando…' : 'Guardar datos'}</Boton>
    </>}>
      <div className="[&>div]:border-t-0 [&>div]:pt-0">
        <ResumenCuenta guardada={guardada} nombre={p.proveedorNombre} rut={p.proveedor?.rut ?? p.proveedorRut} c={c} error={error} onCambio={v => { setC(v); setError(null); }} />
      </div>
    </Modal>
  );
}

/** Lo que falta cargar en el banco, según lo último que se vio ahí. */
const porCargar = (p: PagoPorHacer) => p.enBanco && !p.enBanco.sobra ? Math.min(p.enBanco.falta, falta(p)) : falta(p);

/** Cuánto carga el robot ahora. Todo, o una parte: el banco limita la primera transferencia a una cuenta nueva. */
function SubirSecurityModal({ p, onCerrar, onSubir }: { p: PagoPorHacer; onCerrar: () => void; onSubir: (monto: string, correo: string) => Promise<boolean> }) {
  const total = porCargar(p), b = p.proveedor?.banco, primera = bancoPago('security')!.primera;
  const nueva = p.nuevaEn.includes('security'), maximo = nueva ? Math.min(primera, total) : total, esperando = p.enBanco?.filas.some(f => f.estado === 'PENDIENTE');
  const [monto, setMonto] = useState(maximo), [mandando, setMandando] = useState(false);
  const [correo, setCorreo] = useState(b?.correo ?? ''), correoMalo = !correoValido(correo.trim());
  const partes = tramosDe(monto, bancoPago('security')!.tope), error = monto > maximo ? (monto > total ? `Es más de lo que falta (${clp(total)}).` : `La primera transferencia a una cuenta nueva puede ser de hasta ${clp(primera)}.`) : monto <= 0 ? 'Escribe cuánto cargar.' : null;
  const subir = async () => { setMandando(true); if (await onSubir(String(monto), correo.trim())) onCerrar(); else setMandando(false); };
  return (
    <Modal open onClose={() => { if (!mandando) onCerrar(); }} title="Subir a Security" subtitle={`OC ${p.ocFolio} · ${p.proveedorNombre ?? 'Proveedor'}`} footer={<>
      <Boton variante="fantasma" onClick={onCerrar} disabled={mandando}>Cancelar</Boton>
      <Boton variante="primario" onClick={subir} disabled={mandando || !!error || correoMalo} icono={mandando ? <Loader2 size={16} className="animate-spin" /> : undefined} data-testid="robot-confirmar">{mandando ? 'Partiendo…' : `Subir ${clp(monto)}`}</Boton>
    </>}>
      <div className="space-y-4 text-[13px] text-tinta dark:text-slate-100">
        <p>A {b?.titular || p.proveedorNombre}, {b?.banco}, cuenta <b className="font-semibold tabular-nums">{b?.numero}</b>.</p>
        <div>
          <label className="block w-52 font-medium">Cuánto cargar ahora
            <input value={monto ? monto.toLocaleString('es-CL') : ''} inputMode="numeric" data-testid="robot-monto" aria-invalid={!!error} onChange={e => setMonto(Number(e.target.value.replace(/\D/g, '').slice(0, 12)))} className={`${CAMPO} h-9 tabular-nums`} /></label>
          {error ? <p className="mt-1 text-xs text-urgente" role="alert">{error}</p>
            : <p className="mt-1 text-xs tabular-nums text-tinta-2 dark:text-slate-400">{partes.length > 1 && `En ${partes.length} transferencias: ${partes.map(clp).join(' · ')}. `}{monto < total ? `Quedan ${clp(total - monto)} por cargar después.` : 'Es todo lo que falta.'}</p>}
          {maximo > primera && <div className="mt-2 flex flex-wrap gap-2">
            <Boton variante="secundario" tamano="sm" onClick={() => setMonto(primera)}>{clp(primera)}</Boton>
            <Boton variante="secundario" tamano="sm" onClick={() => setMonto(maximo)}>Todo: {clp(maximo)}</Boton>
          </div>}
        </div>
        <label className="block font-medium">Correo del proveedor
          <input type="email" value={correo} maxLength={200} placeholder="pagos@proveedor.cl" data-testid="robot-correo" aria-invalid={!!correo && correoMalo} onChange={e => setCorreo(e.target.value)} className={`${CAMPO} h-9`} />
          <span className={`mt-1 block text-xs font-normal ${correo && correoMalo ? 'text-urgente' : 'text-tinta-2 dark:text-slate-400'}`}>{correo && correoMalo ? 'El correo no parece válido.' : 'Security lo exige y le avisa ahí la transferencia. Queda guardado para los próximos pagos.'}</span></label>
        {nueva && total > primera && <p className="text-alerta">{esperando ? 'Ya hay una transferencia esperando a esta cuenta nueva. El banco puede rechazar el resto hasta que esa se pague y pase su plazo.' : `Es una cuenta nueva: Security acepta hasta ${clp(primera)} en la primera transferencia. El resto se sube 24 horas después de esa.`}</p>}
        <p className="text-tinta-2 dark:text-slate-400">El robot mira primero qué hay en el banco y nunca carga más de lo que falta. Queda esperando aprobación: todavía no se paga.</p>
      </div>
    </Modal>
  );
}

function AccionModal({ tipo, pagos, onCerrar, onListo }: Accion & { onCerrar: () => void; onListo: (p: PagoPorHacer[]) => void }) {
  const toast = useToast(), uno = pagos.length === 1 ? pagos[0] : null;
  const [texto, setTexto] = useState(''), [archivos, setArchivos] = useState<File[]>([]);
  const [monto, setMonto] = useState(uno ? falta(uno).toLocaleString('es-CL') : ''), [dia, setDia] = useState(hoy());
  const [guardando, setGuardando] = useState(false), [error, setError] = useState<string | null>(null);
  const T = {
    subir: { titulo: `Marcar subido a ${bancoPago(pagos[0].banco)?.banco ?? 'el banco'}`, sub: 'El pago ya está cargado en el banco y falta que el jefe lo realice.', rotulo: 'N° de operación o comentario', ejemplo: 'Ej: nómina 4521', boton: 'Marcar subido', listo: 'Subido al banco' },
    devolver: { titulo: 'Devolver al asistente', sub: 'Le llega un aviso con el motivo para que lo corrija y lo mande de nuevo.', rotulo: 'Motivo', ejemplo: 'Ej: falta la cuenta bancaria del proveedor', boton: 'Devolver', listo: 'Pago devuelto' },
    pagado: { titulo: 'Marcar pagado', sub: 'Solo si el jefe ya lo realizó. Queda registrado como pago de la orden.', rotulo: 'N° de operación o comentario', ejemplo: 'Ej: transferencia 201079782', boton: 'Registrar pago', listo: 'Pago registrado' },
  }[tipo];

  const guardar = async () => {
    if (tipo === 'devolver' ? texto.trim().length < 5 : texto.trim().length < 3 && !archivos.length)
      return setError(tipo === 'devolver' ? 'Escribe el motivo, para que sepan qué corregir.' : 'Escribe el N° de operación o adjunta el respaldo.');
    setGuardando(true); setError(null);
    try {
      const fd = new FormData();
      fd.set('accion', tipo); fd.set('ids', pagos.map(p => p.id).join(',')); fd.set('texto', texto);
      if (tipo === 'pagado') { fd.set('monto', monto); fd.set('fecha', dia); }
      for (const a of archivos) fd.append('archivo', a);
      const r = await fetch('/api/compras/pagos-por-hacer', { method: 'POST', body: fd }), d = await r.json().catch(() => ({}));
      if (!r.ok || !d.success) throw new Error(d.error || 'No se pudo guardar. Intenta de nuevo.');
      toast.success(T.listo, uno ? `OC ${uno.ocFolio}` : cuantos(pagos.length));
      onListo(d.pagos);
    } catch (e: any) { setError(e.message); } finally { setGuardando(false); }
  };

  return (
    <Modal open onClose={() => { if (!guardando) onCerrar(); }} title={T.titulo} subtitle={T.sub} footer={<>
      <Boton variante="fantasma" onClick={onCerrar} disabled={guardando}>Cancelar</Boton>
      <Boton variante={tipo === 'devolver' ? 'peligro' : 'primario'} onClick={guardar} disabled={guardando} icono={guardando ? <Loader2 size={16} className="animate-spin" /> : undefined} data-testid="accion-guardar">{guardando ? 'Guardando…' : T.boton}</Boton>
    </>}>
      <div className="space-y-4">
        <ul className="divide-y divide-linea text-sm dark:divide-slate-800">{pagos.map(p => (
          <li key={p.id} className="flex items-baseline justify-between gap-4 py-1.5"><span className="min-w-0 break-words text-tinta dark:text-slate-100">OC {p.ocFolio} · {p.proveedorNombre}</span><b className="font-semibold tabular-nums text-tinta dark:text-slate-100">{clp(falta(p))}</b></li>
        ))}</ul>
        {tipo === 'pagado' && <div className="flex flex-wrap gap-4">
          <label className="w-44 text-[13px] font-medium text-tinta dark:text-slate-100">Monto pagado
            <input value={monto} inputMode="numeric" data-testid="accion-monto" onChange={e => { const n = e.target.value.replace(/\D/g, ''); setMonto(n ? Number(n).toLocaleString('es-CL') : ''); }} className={`${CAMPO} h-9 tabular-nums`} /></label>
          <label className="w-44 text-[13px] font-medium text-tinta dark:text-slate-100">Fecha del pago
            <input type="date" value={dia} max={hoy()} onChange={e => setDia(e.target.value)} className={`${CAMPO} h-9`} /></label>
        </div>}
        <label className="block text-[13px] font-medium text-tinta dark:text-slate-100">{T.rotulo}
          <textarea value={texto} onChange={e => setTexto(e.target.value)} rows={2} maxLength={tipo === 'pagado' ? 250 : 500} placeholder={T.ejemplo} data-testid="accion-texto" className={`${CAMPO} py-2`} /></label>
        {tipo !== 'devolver' && <div className="text-[13px]">
          <label className={`inline-flex cursor-pointer items-center gap-1.5 focus-within:ring-2 focus-within:ring-marca/60 ${ENLACE}`}><Paperclip size={16} stroke={1.75} /> Adjuntar respaldo <span className="font-normal text-tinta-2 dark:text-slate-400">(si no escribes el N°)</span>
            <input type="file" multiple accept="application/pdf,image/*" className="sr-only" onChange={e => { setArchivos(a => [...a, ...Array.from(e.target.files ?? [])]); e.target.value = ''; }} /></label>
          {archivos.map((a, i) => <p key={i} className="mt-1 flex items-center gap-2 text-xs"><span className="truncate">{a.name}</span><button type="button" onClick={() => setArchivos(l => l.filter((_, j) => j !== i))} className="text-slate-500 hover:text-red-600">Quitar</button></p>)}
        </div>}
        {error && <p className="text-xs text-urgente" role="alert">{error}</p>}
      </div>
    </Modal>
  );
}
