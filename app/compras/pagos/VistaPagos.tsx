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
import { AvanceLicitacion } from '@/app/compras/pagos/AvanceLicitacion';
import { CamposCuenta, ResumenCuenta, CuentaRevisada, cuentaVacia, FALTA_COMPARAR, OrigenCuenta } from '@/app/compras/pagos/CamposCuenta';
import { avisoPrimera, BANCOS_PAGO, bancoPago, completarDatos, correoValido, tramosDe, tramosEnBanco, validarCuenta, type BancoPago, type CuentaProveedor } from '@/app/lib/compras-solicitud-pago-core';
import { coincidePago } from '@/app/lib/buscar-pagos-core';
import { cuentaPlana, NOMBRE_BANCO_PAGO } from '@/app/lib/validar-cuenta-core';
import { avisoParecidas, textoReserva, textoSinAparecer } from '@/app/lib/pago-en-banco-core';
import { deMasEnCerrado, dudaAbierta, type EnBanco } from '@/app/lib/compras-robot-security-core';
import { etapasDelPago, type FilaEtapa } from '@/app/lib/etapas-pago-core';
import type { PagoPorHacer } from '@/app/lib/compras-pagos-por-hacer';
import { COMENTARIO_MINIMO, motivosPropios } from '@/app/lib/pauta-pago-core';
import type { CuentaPropuesta } from '@/app/lib/cuenta-cotizacion-core';
import { soloMiraPagos, subeSoloLosSuyos, useSession } from '@/app/lib/session-context';
import { ResultadoRiesgo } from '@/app/compras/proveedores/RevisarRutModal';

export type Vista = 'POR_REVISAR' | 'SUBIDO' | 'CERRADOS';
const leido = (p: PagoPorHacer) => !!p.lectura && p.lectura.vence > Date.now();
const dudaDe = (p: PagoPorHacer) => dudaAbierta(p.enBanco, p.dudaRevisada);
/** Hay que leer el banco, o aclarar lo que mostró, antes de mostrar lo que se copia en él (o todavía no se elige cuál). Si lo está llenando otra persona, el servidor lo manda sin leer. */
const faltaLeer = (p: PagoPorHacer) => p.estado === 'POR_REVISAR' && (!leido(p) || !!dudaDe(p));
/** Otra persona lo está llenando con la extensión en este momento. */
const loCargaOtro = (p: PagoPorHacer) => p.reserva?.paraOtros === 'cargando' && !p.reserva.mia;
const sinPagarEn = (p: PagoPorHacer) => p.sinAparecer && textoSinAparecer(p.sinAparecer, !!p.enBanco?.filas.some(f => f.estado === 'PENDIENTE'));
/** Perfil de solo lectura (`compras_pagos_ver`): ve todo y no se le ofrece ninguna acción. El servidor las rechaza igual. */
const useSoloVer = () => soloMiraPagos(useSession().usuario);
type Accion = { tipo: 'subir' | 'devolver' | 'pagado'; pagos: PagoPorHacer[] };

const clp = (n: number | null | undefined) => n == null ? '—' : `$${Math.round(n).toLocaleString('es-CL')}`;
const fecha = (s: string | null) => s ? s.slice(0, 10).split('-').reverse().join('-') : '';
const falta = (p: PagoPorHacer) => p.monto - p.pagado;
const suma = (l: PagoPorHacer[]) => l.reduce((s, p) => s + falta(p), 0);
const cuantos = (n: number) => `${n} ${n === 1 ? 'pago' : 'pagos'}`;
const CAMPO = 'mt-1 block w-full rounded-lg border border-linea bg-white px-3 text-sm text-tinta outline-none focus:ring-2 focus:ring-marca/60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100';
const ENLACE = 'font-medium text-teal-700 hover:text-teal-900 dark:text-teal-400 dark:hover:text-teal-300';

/** Semáforo (dueño, 30-dic-2026): rojo = no pasa · amarillo = le falta algo · verde = todo comprobado. */
const VERDE = '#059669', AMBAR = '#d97706', ROJO = '#dc2626', TEAL = '#0f766e';
const LETRA: Record<string, string> = { [VERDE]: 'text-emerald-700 dark:text-emerald-400', [AMBAR]: 'text-amber-700 dark:text-amber-400', [ROJO]: 'text-red-700 dark:text-red-400', [TEAL]: 'text-teal-700 dark:text-teal-400' };
type Grupo = 'listos' | 'falta' | 'autorizar' | 'cuenta' | 'detenidos' | 'mirar' | 'esperan' | 'cerrados';
/** Los pagos se ordenan por lo que falta hacer: primero lo que ya se puede subir. */
const GRUPOS: { id: Grupo; titulo: string; color?: string }[] = [
  { id: 'listos', titulo: 'Listos para subir', color: VERDE }, { id: 'falta', titulo: 'Les falta algo', color: AMBAR }, { id: 'autorizar', titulo: 'En revisión: falta que un administrador autorice', color: ROJO },
  { id: 'cuenta', titulo: 'Falta la cuenta bancaria', color: AMBAR }, { id: 'detenidos', titulo: 'No se pueden subir', color: ROJO },
  { id: 'mirar', titulo: 'Revisar en el banco' }, { id: 'esperan', titulo: 'Esperan que el jefe los realice' }, { id: 'cerrados', titulo: '' },
];
/** En qué va el pago, en una frase: es lo que se lee sin abrirlo, así que aquí tiene que salir cualquier problema. */
function situacion(p: PagoPorHacer): Situacion {
  const s = enQueVa(p);
  return s.grupo === 'listos' && (s.color === AMBAR || s.color === ROJO) ? { ...s, grupo: 'falta' } : s;   // «Listos» es solo lo verde
}
type Situacion = { grupo: Grupo; color: string; texto: string };
function enQueVa(p: PagoPorHacer): Situacion {
  const banco = bancoPago(p.banco)?.banco, b = p.enBanco;
  const { esperando, salio } = deMasEnCerrado(b);
  if (p.estado === 'PAGADO' && salio) return { grupo: 'cerrados', color: ROJO, texto: `Pagado de más: salieron ${clp(salio)} que no correspondían` };
  if (p.estado === 'PAGADO' && esperando) return { grupo: 'cerrados', color: ROJO, texto: `Pagado, pero quedan ${clp(esperando)} esperando firma en el banco` };
  if (p.estado === 'PAGADO') return p.visto?.estado === 'VISTO' ? { grupo: 'cerrados', color: VERDE, texto: 'Pagado y visto en el banco' }
    : { grupo: 'cerrados', color: AMBAR, texto: p.visto?.estado === 'PARTE' ? 'Pagado, visto solo en parte en el banco' : 'Pagado, sin ver en el banco' };
  if (p.estado === 'DEVUELTO') return { grupo: 'cerrados', color: ROJO, texto: `Rechazado: ${p.motivo ?? 'sin motivo'}` };
  const subido = p.estado === 'SUBIDO';
  if (p.problema) return { grupo: subido ? 'mirar' : 'detenidos', color: ROJO, texto: p.problema };
  if (p.visto?.porRegistrar.length) return { grupo: 'mirar', color: ROJO, texto: `Ya salieron ${clp(p.visto.porRegistrar.reduce((s, t) => s + t.monto, 0))} del banco: falta registrarlo` };
  // Una cuenta nueva sin corroborar va con «Les falta algo»: es algo que hace la misma persona.
  const paso = p.pauta?.paso === 'corroborar' ? null : p.pauta?.paso, grupo: Grupo = subido ? 'mirar' : paso === 'corregir' ? 'detenidos' : paso ?? 'listos';
  if (p.robotSituacion === 'en_curso') return { grupo: subido ? 'esperan' : grupo, color: TEAL, texto: 'El robot lo está subiendo' };
  if (b?.sobra) return { grupo, color: ROJO, texto: `Hay ${clp(b.sobra)} de más en el banco` };
  if (b && dudaDe(p)) return { grupo, color: AMBAR, texto: dudaDe(p)! };
  if (p.robotSituacion === 'dudoso') return { grupo, color: ROJO, texto: 'El robot se cortó: revisar en el banco' };
  if (p.reserva && (p.reserva.paraOtros === 'cargando' || p.reserva.partes.length)) return { grupo, color: p.reserva.paraOtros === 'cargando' ? TEAL : AMBAR, texto: textoReserva(p.reserva) };
  if (b?.filas.length && porCargar(p) > 0) return { grupo, color: AMBAR, texto: `Falta cargar ${clp(porCargar(p))}` };
  if (!subido && b?.filas.length) return { grupo, color: AMBAR, texto: `Ya está cargado en ${b.banco === 'bancoestado' ? 'BancoEstado' : 'Security'}` };
  if (p.robot?.error && !b?.filas.length) return { grupo, color: AMBAR, texto: 'El robot no pudo subirlo' };
  if (subido && paso === 'corregir') return { grupo, color: ROJO, texto: 'El proveedor o su cuenta no pasa las pruebas' };
  if (subido && p.sinAparecer) return { grupo: 'mirar', color: AMBAR, texto: sinPagarEn(p)! };
  if (subido) return { grupo: 'esperan', color: TEAL, texto: `Subido a ${banco ?? 'el banco'}` };
  if (paso === 'corregir') return { grupo, color: ROJO, texto: 'No pasa las pruebas' };
  if (paso === 'autorizar') return { grupo, color: ROJO, texto: 'En revisión: empresa de menos de 1 año' };
  if (paso) return { grupo, color: AMBAR, texto: 'Falta la cuenta' };
  const faltan = [p.pauta?.falta, sinDato(p) && `Falta ${sinDato(p)} del proveedor`, !!p.revision?.pendientes.length && `Falta revisar: ${p.revision.pendientes.map(a => a.corto).join(', ')}`, !banco && 'Falta elegir el banco'].filter(Boolean);
  return faltan.length ? { grupo, color: AMBAR, texto: faltan.join(' · ') } : { grupo, color: VERDE, texto: `Listo para ${banco}` };
}

/** Qué dato le falta a la cuenta del proveedor; vacío = ninguno. */
const sinDato = (p: PagoPorHacer) => { const b = p.proveedor?.banco; return !b || p.proveedor!.extranjero ? '' : [!b.banco && 'el banco', !b.tipo && 'el tipo de cuenta', !b.correo && 'el correo'].filter(Boolean).join(' y '); };
/** Ya se dice en lo que falta revisar. */
const esSinFactura = (t: string) => t.startsWith('Todavía sin factura');
/** Los estados por los que se filtra. Se ofrecen solo los que tienen algún pago. */
const ESTADOS: { value: string; label: string; si: (p: PagoPorHacer) => boolean }[] = [
  ...GRUPOS.filter(g => g.titulo).map(g => ({ value: g.id as string, label: g.titulo, si: (p: PagoPorHacer) => situacion(p).grupo === g.id })),
  { value: 'comprobar', label: 'Falta confirmar', si: p => p.estado === 'POR_REVISAR' && !!p.pauta?.porComprobar },
  { value: 'revisar', label: 'Falta revisar la factura', si: p => !!p.revision?.pendientes.length },
  { value: 'datos', label: 'Faltan datos de la cuenta', si: p => !!sinDato(p) },
  { value: 'factura', label: 'Todavía sin factura', si: p => !!p.oc && !p.oc.facturas.length },
  { value: 'pagados', label: 'Pagados', si: p => p.estado === 'PAGADO' }, { value: 'devueltos', label: 'Rechazados', si: p => p.estado === 'DEVUELTO' },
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
  const toast = useToast(), propios = subeSoloLosSuyos(useSession().usuario), soloVer = useSoloVer();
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
        {!soloVer && vista !== 'CERRADOS' && pagos.some(p => p.hayRobot) && (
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
        texto={vista === 'POR_REVISAR' ? propios ? 'Aquí quedan los que mandas con «Pagar» desde cada orden de compra, hasta que los subes al banco.' : 'Aquí llega lo que los asistentes mandan con «Mandar a pago» desde cada orden de compra.' : vista === 'SUBIDO' ? 'Cuando marques un pago como subido, queda aquí hasta que el jefe lo realice.' : 'Los pagos realizados y los rechazados quedan aquí por 30 días.'} />}

      {/* Una licitación (con su proyecto) por sección, en el orden elegido; dentro, sus pagos por lo que falta hacer. */}
      <div className="space-y-10 pb-24">{[...new Map(lista.map(p => [p.negocioId, p])).values()].map(l => (
      <section key={l.negocioId} aria-label={`Licitación ${l.codigo}`}>
        <AvanceLicitacion p={l} />
        <div className="mt-4 space-y-2">
        {GRUPOS.map(g => ({ ...g, pagos: lista.filter(p => p.negocioId === l.negocioId && situacion(p).grupo === g.id) })).filter(g => g.pagos.length).flatMap(g => [
          ...(g.titulo ? [<h3 key={g.id} className="flex items-baseline justify-between gap-4 px-1 pt-4 text-[15px] font-semibold tracking-tight text-tinta first:pt-0 dark:text-slate-50" data-testid={`grupo-${g.id}`}>
            <span>{g.color && <span aria-hidden style={{ backgroundColor: g.color }} className="mr-2 inline-block h-2.5 w-2.5 rounded-full" />}{g.titulo} <span className="ml-1 text-xs tabular-nums text-tinta-2 dark:text-slate-400">{g.pagos.length}</span></span>
            <span className="text-[13px] tabular-nums text-tinta-2 dark:text-slate-400">{clp(suma(g.pagos))}</span></h3>] : []),
          ...g.pagos.map(p => (
          <TarjetaPago key={p.id} p={p} abierto={abiertos.includes(p.id)} onAbrir={() => setAbiertos(l => l.includes(p.id) ? l.filter(x => x !== p.id) : [...l, p.id])} ocupado={cambiando || p.robotSituacion === 'en_curso'} onRobot={(monto, correo) => mandar({ accion: 'robot', ids: String(p.id), monto, correo }, 'El robot no partió')} onBanco={b => elegirBanco([p.id], b)} onAnotar={(accion, texto) => mandar({ accion, ids: String(p.id), texto, visto: p.proveedor?.banco?.numero ?? '' }, 'No se pudo guardar')} onVerificar={() => mandar({ accion: 'verificar', ids: String(p.id), avisos: (p.revision?.pendientes ?? []).map(a => a.id).join(',') }, 'No se pudo guardar')} onElegirCuenta={numero => mandar({ accion: 'elegirCuenta', ids: String(p.id), numero }, 'No se pudo cambiar la cuenta')} elegible={!soloVer && vista === 'POR_REVISAR' && lista.length > 1 && !p.problema} elegido={marcados.includes(p.id)}
            onElegir={v => setMarcados(m => v ? [...m, p.id] : m.filter(x => x !== p.id))} onAccion={tipo => setAccion({ tipo, pagos: [p] })} onCuenta={() => setCuentaDe(p)} onRegistrar={() => mandar({ accion: 'registrar', ids: String(p.id) }, 'No se pudo registrar el pago')} mirando={mirando} onLeer={accion => accion === 'leerBanco' ? revisarBanco() : mandar({ accion, ids: String(p.id), ...(accion === 'duda' ? { visto: dudaDe(p) ?? '' } : {}) }, 'No se guardó')} />
          ))])}
        </div>
      </section>))}
      </div>

      {elegidos.length > 0 && !accion && createPortal(
        <div className="fixed bottom-36 left-1/2 z-40 flex w-[min(calc(100vw-2rem),38rem)] -translate-x-1/2 flex-wrap items-center gap-3 rounded-xl border border-linea bg-white px-4 py-3 shadow-flotante sm:bottom-4 dark:border-slate-700 dark:bg-slate-900" data-testid="barra-pagos">
          <p className="mr-auto text-sm text-tinta dark:text-slate-100"><b className="font-semibold">{cuantos(elegidos.length)}</b> · <span className="tabular-nums">{clp(suma(elegidos))}</span></p>
          {!propios && <Boton variante="fantasma" tamano="sm" onClick={() => setAccion({ tipo: 'devolver', pagos: elegidos })}>Rechazar</Boton>}
          {listosParaSubir ? <Boton variante="primario" tamano="sm" onClick={() => setAccion({ tipo: 'subir', pagos: elegidos })}>Marcar subidos a {bancoPago(elegidos[0].banco)?.banco}</Boton>
            : BANCOS_PAGO.map(b => <Boton key={b.id} variante="secundario" tamano="sm" disabled={cambiando} onClick={() => elegirBanco(elegidos.map(p => p.id), b.id)}>Pagar desde {b.banco}</Boton>)}
        </div>, document.body)}
      {cuentaDe && !cuentaDe.proveedor?.banco && <CuentaModal p={cuentaDe} onCerrar={() => setCuentaDe(null)} onListo={l => { onCambio(l); setCuentaDe(null); }} />}
      {cuentaDe?.proveedor?.banco && <CompletarModal p={cuentaDe} onCerrar={() => setCuentaDe(null)} onListo={l => { onCambio(l); setCuentaDe(null); }} />}
      {accion && <AccionModal {...accion} onCerrar={() => setAccion(null)} onListo={l => { onCambio(l); setAccion(null); setMarcados([]); }} />}
    </>
  );
}

type OnLeer = (accion: 'leerBanco' | 'revisado' | 'duda') => Promise<unknown>;
const COLOR_BANCO: Record<BancoPago, string> = { security: '#6a2e92', bancoestado: '#ff6b00' };
/** El color del semáforo, más vivo que el de la letra para que se note de lejos (dueño, 30-dic-2026). */
const FONDO: Record<string, string> = { [VERDE]: '#10b981', [AMBAR]: '#f97316', [ROJO]: '#ef4444', [TEAL]: '#14b8a6' };
/** El estado va difuminado a la derecha. El banco elegido, difuminado al fondo y a la izquierda del renglón: su color y su logo. Al cambiar de banco, uno se funde con el otro.
 *  El logo va en su propio espacio, sin texto encima; en pantallas angostas queda solo el color. */
function FondoBanco({ banco, color, casilla, abierto }: { banco: BancoPago | null; color: string; casilla: boolean; abierto: boolean }) {
  return (
    <span aria-hidden className={`pointer-events-none absolute -inset-x-4 -top-3.5 -z-10 overflow-hidden ${abierto ? '-bottom-3 rounded-t-xl' : '-bottom-3.5 rounded-xl'}`}>
      {BANCOS_PAGO.map(b => (
        <span key={b.id} className={`absolute inset-0 transition-opacity duration-300 motion-reduce:transition-none ${b.id === banco ? 'opacity-100' : 'opacity-0'}`}>
          <span className="absolute inset-y-0 left-0 w-64 opacity-20 [mask-image:linear-gradient(to_right,black,transparent)] dark:opacity-40" style={{ backgroundColor: COLOR_BANCO[b.id] }} />
          <img src={`/bancos/${b.id}.svg`} alt="" className={`absolute top-5 hidden w-32 opacity-70 @4xl:block dark:opacity-90 ${b.id === 'bancoestado' ? 'dark:rounded dark:bg-white/80 dark:px-1' : ''} ${casilla ? 'left-11' : 'left-4'}`} />
        </span>
      ))}
      <span className="absolute inset-y-0 right-0 w-1/2 opacity-50 [mask-image:linear-gradient(to_left,black,transparent)] @2xl:w-[26rem]" style={{ backgroundColor: FONDO[color] ?? color }} data-testid="fondo-estado" />
    </span>
  );
}

function TarjetaPago({ p, abierto, onAbrir, ocupado, onRobot, onBanco, onAnotar, onVerificar, onElegirCuenta, elegible, elegido, onElegir, onAccion, onCuenta, onRegistrar, mirando, onLeer }: {
  p: PagoPorHacer; /** El robot está leyendo Security. */ mirando: boolean; onVerificar: () => void; onRegistrar: () => void; onLeer: OnLeer; abierto: boolean; onAbrir: () => void; ocupado: boolean; onRobot: (monto: string, correo: string) => Promise<boolean>; onBanco: (b: BancoPago) => void; onAnotar: (accion: 'confirmada' | 'autorizar', texto: string) => void; onElegirCuenta: (numero: string) => void; elegible: boolean; elegido: boolean; onElegir: (v: boolean) => void; onAccion: (t: Accion['tipo']) => void; onCuenta: () => void;
}) {
  const prov = p.proveedor, abierta = p.estado === 'POR_REVISAR' || p.estado === 'SUBIDO', toast = useToast(), propios = subeSoloLosSuyos(useSession().usuario), soloVer = useSoloVer();
  const salio = !!p.visto?.porRegistrar.length, listo = !p.pauta?.paso, s = situacion(p);
  const incompleta = sinDato(p);
  const detalle = !abierta ? [] : [...(incompleta && !s.texto.includes(incompleta) ? [`Falta ${incompleta} del proveedor`] : []), ...(p.pauta?.paso && p.pauta.paso !== 'corroborar' ? p.pauta.motivos : p.pauta?.falta ? motivosPropios(p.pauta.motivos) : []), ...(p.avisoCuenta ? [p.avisoCuenta] : []), ...[avisoParecidas(p.visto?.parecidas ?? [])].filter(x => x != null), ...(p.oc?.avisos ?? []).filter(t => !esSinFactura(t) || !p.revision?.pendientes.length)].map(t => t.replace(/\.$/, ''));
  const llenable = p.estado === 'POR_REVISAR' && p.banco === 'security' && !!prov?.banco && listo && !p.problema && !salio;
  const [subiendo, setSubiendo] = useState(false), resto = p.estado === 'SUBIDO' && !p.enBanco?.sobra && porCargar(p) > 0 && !!p.enBanco?.filas.length,
    conRobot = !salio && (llenable || (resto && p.banco === 'security' && !!prov?.banco && listo && !p.problema)) && p.hayRobot && !prov?.extranjero && !loCargaOtro(p), enCurso = p.robotSituacion === 'en_curso', dudoso = p.robotSituacion === 'dudoso';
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
          <FondoBanco banco={bancoPago(p.banco)?.id ?? null} color={s.color} casilla={elegible} abierto={abierto} />
          {elegible && <input type="checkbox" checked={elegido} onChange={e => onElegir(e.target.checked)} aria-label={`Elegir el pago de la OC ${p.ocFolio}`} data-testid={`elegir-${p.id}`} className="relative z-10 mt-1 h-4 w-4 flex-shrink-0 accent-teal-700" />}
          <span className="hidden w-32 flex-shrink-0 pt-0.5 text-[13px] text-tinta-2 @4xl:block dark:text-slate-400">{!p.banco && 'Sin banco'}</span>
          <div className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto] gap-x-6 gap-y-1.5 @2xl:grid-cols-[minmax(0,1fr)_minmax(0,16rem)_9.5rem] @6xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1fr)_9.5rem]">
            <div className="min-w-0">
              <h4 className="text-[15px] font-semibold text-tinta dark:text-slate-50">
                <button type="button" onClick={onAbrir} aria-expanded={abierto} data-testid={`abrir-${p.id}`} className="break-words text-left after:absolute after:-inset-x-4 after:-inset-y-3.5 after:rounded-xl focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-marca/60">{p.proveedorNombre || 'Proveedor sin nombre'}</button>
              </h4>
              <p className="mt-0.5 text-xs text-tinta-2 dark:text-slate-400">OC {p.ocFolio}{!!p.oc?.facturas.length && ` · Factura ${p.oc.facturas.join(', ')}`}</p>
            </div>
            <p className="hidden min-w-0 text-[13px] text-tinta @6xl:block dark:text-slate-100"><span className="line-clamp-2 break-words">{p.razon}</span><span className="mt-0.5 block text-xs text-tinta-2 dark:text-slate-400">{p.creadoPorNombre ?? 'Alguien'}, {fecha(p.createdAt)}</span></p>
            <div className="order-last col-span-2 min-w-0 text-[13px] text-tinta @2xl:order-none @2xl:col-span-1 dark:text-slate-100" data-testid={`situacion-${p.id}`}>
              <span className={`font-semibold [&_span]:whitespace-normal [&_span[aria-hidden]]:h-2.5 [&_span[aria-hidden]]:w-2.5 ${LETRA[s.color] ?? ''}`}><Estado color={s.color}>{s.texto}</Estado></span>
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
        {abierta && !p.problema && p.revision && <RevisarFactura p={p} r={p.revision} ocupado={ocupado} onVerificar={onVerificar} />}
        </div>
        <div className="@container min-w-0 flex-1 empty:hidden @6xl:border-l @6xl:border-linea @6xl:pl-8 @6xl/pagina:[&>*:first-child]:mt-0 @6xl/pagina:[&>*:first-child]:border-t-0 @6xl/pagina:[&>*:first-child]:pt-0 dark:@6xl:border-slate-800">
        {soloVer && p.estado === 'POR_REVISAR' && !p.problema && listo && <p className="mt-3 border-t border-linea pt-3 text-[13px] text-tinta dark:border-slate-800 dark:text-slate-200">{p.banco ? `Se paga desde ${bancoPago(p.banco)?.banco}.` : 'Todavía no se elige desde qué banco se paga.'}</p>}
        {!soloVer && p.estado === 'POR_REVISAR' && !p.problema && listo && (
          <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-linea pt-3 text-[13px] text-tinta dark:border-slate-800 dark:text-slate-200" role="group" aria-label={`Banco para pagar la OC ${p.ocFolio}`}>
            Pagar desde
            <Pestanas<string> id={`banco-${p.id}`} valor={p.banco ?? ''} onCambio={v => { if (!ocupado && v !== p.banco) onBanco(v as BancoPago); }} opciones={BANCOS_PAGO.map(b => ({ valor: b.id, etiqueta: b.banco }))} />
            <span className="text-xs text-tinta-2 dark:text-slate-400">{!p.banco ? 'Elige desde qué banco se paga.' : p.banco === 'bancoestado' ? 'También aparece en el cuadro de la extensión, dentro de BancoEstado.' : ''}</span>
          </div>
        )}

        {abierta && !p.problema && !((salio || (p.enBanco?.filas.length && !porCargar(p))) && p.estado === 'POR_REVISAR') && (listo || (p.estado === 'SUBIDO' && prov?.banco)) && <DatosBanco p={p} tope={bancoPago(p.banco)?.tope ?? Infinity} onCompletar={soloVer || enCurso || prov?.extranjero ? null : onCuenta} ocupado={ocupado} conRobot={conRobot} mirando={mirando} onLeer={onLeer} />}

        {(p.subidoAt || !abierta || !!p.visto?.filas.length || salio || !!p.visto?.parecidas.length || !!p.enBanco?.filas.length || !!p.enBanco?.duda) && <Etapas p={p} />}

        {(p.estado === 'POR_REVISAR' || enCurso || resto) && abierta && p.robot && (enCurso || p.robot.error || dudoso) && (
          <div className="mt-3 text-[13px]" role="status" data-testid={`robot-${p.id}`}>
            {enCurso ? <span className="inline-flex items-center gap-2 text-tinta dark:text-slate-100"><Loader2 size={16} className="animate-spin text-slate-400" />{p.robot.paso}… Lo pidió {p.robot.por ?? 'alguien'}.</span>
              : <p className={dudoso ? 'text-urgente' : 'text-alerta'}>{p.robot.error ?? 'El robot se cortó a medio enviar. Al reintentar, primero mira en el banco si se cargó.'}</p>}
            {!p.enBanco && p.robot.partes.some(x => x.estado === 'ENVIADA') && <p className="mt-1 text-xs text-tinta-2 dark:text-slate-400">Ya en el banco: {p.robot.partes.filter(x => x.estado === 'ENVIADA').map(x => clp(x.monto)).join(' · ')}.</p>}
          </div>
        )}
        </div>
        </div>

        {abierta && !enCurso && !soloVer && (
          <div className="mt-3 flex flex-wrap items-center justify-end gap-2 border-t border-linea pt-3 dark:border-slate-800">
            {(p.estado === 'SUBIDO' || propios) && <Link href={`/compras/${p.negocioId}?fase=compra`} className={`mr-auto text-[13px] ${ENLACE}`}>{p.estado === 'SUBIDO' ? 'Buscar pagos en la licitación' : 'Retirarlo desde la orden'}</Link>}
            {p.pagado === 0 && !propios && <Boton variante="fantasma" tamano="sm" onClick={() => onAccion('devolver')} data-testid={`devolver-${p.id}`}>Rechazar</Boton>}
            {p.estado === 'POR_REVISAR'
              ? listo && !salio && <><Boton variante={llenable || faltaLeer(p) ? 'secundario' : 'primario'} tamano="sm" disabled={!!p.problema || !p.banco} onClick={() => onAccion('subir')} data-testid={`subir-${p.id}`}>Marcar subido al banco</Boton>
                {llenable && !faltaLeer(p) && (!conRobot || p.robot?.error) && !dudoso && !p.robot?.partes.some(x => x.estado === 'ENVIADA') && !p.enBanco?.filas.length && <Boton variante={conRobot ? 'secundario' : 'primario'} tamano="sm" onClick={llenarEnSecurity} data-testid={`llenar-${p.id}`}>Llenar en Security</Boton>}
                </>
              : !salio && !propios && <Boton variante="secundario" tamano="sm" disabled={!!p.problema} onClick={() => onAccion('pagado')} data-testid={`pagado-${p.id}`}>Marcar pagado</Boton>}
            {salio && p.visto?.registrable && <Boton variante="primario" tamano="sm" disabled={ocupado || !!p.problema} onClick={onRegistrar} data-testid={`registrar-${p.id}`}>Registrar pago</Boton>}
            {conRobot && <Boton variante="primario" tamano="sm" disabled={ocupado} onClick={() => setSubiendo(true)} data-testid={`robot-subir-${p.id}`}>{p.robot?.error || dudoso ? 'Reintentar en Security' : p.enBanco?.filas.length && p.enBanco.falta ? 'Subir el resto' : 'Subir a Security'}</Boton>}
          </div>
        )}
        </>}
      </div>
    </Tarjeta>
  );
}

/** Sin una lectura reciente no se muestran los datos para copiar: alguien pudo cargarlo o pagarlo hace poco. Tampoco si lo está llenando otra persona o el banco mostró algo que hay que aclarar. */
function LeerPrimero({ p, ocupado, conRobot, mirando, onLeer }: { p: PagoPorHacer; ocupado: boolean; conRobot: boolean; mirando: boolean; onLeer: OnLeer }) {
  const banco = bancoPago(p.banco)?.banco, security = p.banco === 'security' && p.hayRobot, ultima = p.lectura?.ultima, duda = dudaDe(p);
  const [leyendo, setLeyendo] = useState(false), [seguro, setSeguro] = useState(false);
  const correr = async (a: 'revisado' | 'duda') => { setLeyendo(true); await onLeer(a); setLeyendo(false); setSeguro(false); };
  if (loCargaOtro(p)) return (
    <div className="text-[13px] text-tinta dark:text-slate-200" data-testid={`cargando-otro-${p.id}`}>
      <p className="font-medium">{textoReserva(p.reserva!)}</p>
      <p className="mt-1 text-tinta-2 dark:text-slate-400">Mientras tanto nadie más lo puede cargar, para no pagarlo dos veces.</p>
    </div>
  );
  if (leido(p)) return (
    <div className="text-[13px] text-tinta dark:text-slate-200" data-testid={`duda-${p.id}`}>
      <p className="font-medium">Antes de subirlo a mano, mira esto en {p.enBanco?.banco === 'bancoestado' ? 'BancoEstado' : 'Security'}</p>
      <p className="mt-1 text-alerta">{duda}</p>
      <div className="mt-2 flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2"><input type="checkbox" checked={seguro} onChange={e => setSeguro(e.target.checked)} data-testid={`seguro-duda-${p.id}`} className="h-4 w-4 flex-shrink-0 accent-teal-700" />Lo miré en el banco y no es de este pago</label>
        {seguro && <Boton variante="secundario" tamano="sm" disabled={ocupado || leyendo} onClick={() => correr('duda')} data-testid={`aclarar-${p.id}`}>Seguir con mi nombre</Boton>}
      </div>
    </div>
  );
  return (
    <div className="text-[13px] text-tinta dark:text-slate-200" data-testid={`leer-primero-${p.id}`}>
      <p className="font-medium">Antes de subirlo a mano, lee {banco}</p>
      {p.reserva && !p.reserva.mia && <p className="mt-1 text-alerta">{textoReserva(p.reserva)}</p>}
      <p className="mt-1 text-tinta-2 dark:text-slate-400">Así se comprueba que nadie lo haya pagado ya ni esté esperando aprobación. {ultima ? `Se leyó completo por última vez el ${fecha(ultima)} a las ${ultima.slice(11)}.` : 'Todavía no se ha leído completo.'} La lectura vale 1 hora.{conRobot && ' Con «Subir a Security» no hace falta: el robot mira el banco en el momento.'}</p>
      {!security && p.banco === 'bancoestado' && <p className="mt-1 text-tinta-2 dark:text-slate-400">Entra a BancoEstado con la extensión: los pagos se leen solos, en cerca de un minuto, y esta lista se pone al día sola.</p>}
      <div className="mt-2 flex flex-wrap items-center gap-3">
        {security && <Boton variante="secundario" tamano="sm" disabled={ocupado || mirando} onClick={() => onLeer('leerBanco')} data-testid={`leer-${p.id}`}>{mirando ? <><Loader2 size={16} className="animate-spin" />Leyendo Security…</> : 'Leer Security'}</Boton>}
        {p.lectura?.aMano && <>
          <label className="flex items-center gap-2"><input type="checkbox" checked={seguro} onChange={e => setSeguro(e.target.checked)} data-testid={`seguro-${p.id}`} className="h-4 w-4 flex-shrink-0 accent-teal-700" />No puedo leerlo. Miré en el banco y este pago no está hecho ni esperando aprobación</label>
          {seguro && <Boton variante="secundario" tamano="sm" disabled={ocupado || leyendo} onClick={() => correr('revisado')} data-testid={`revisado-${p.id}`}>Seguir con mi nombre</Boton>}
        </>}
      </div>
    </div>
  );
}

/** Una OC ya pagada con otra transferencia en el banco: si la firman, se paga dos veces. */
function DeMasEnCerrado({ b }: { b: EnBanco }) {
  const { esperando, salio, filas } = deMasEnCerrado(b), banco = b.banco === 'bancoestado' ? 'BancoEstado' : 'Security';
  if (!esperando && !salio) return null;
  return (
    <div className="mt-3 text-urgente" role="alert">
      {salio > 0 && <p className="font-medium">Salieron {clp(salio)} de más por esta OC desde {banco}. Hay que pedirle la devolución al proveedor.</p>}
      {esperando > 0 && <p className="font-medium">Esta OC ya está pagada y en {banco} quedan {clp(esperando)} esperando firma. {filas.reduce((s, f) => s + f.monto, 0) > esperando ? 'No firmen nada más: revisen en el banco cuál hay que eliminar.' : filas.length > 1 ? 'No las firmen: hay que eliminarlas en el banco.' : 'No la firmen: hay que eliminarla en el banco.'}</p>}
      {esperando > 0 && <ul className="mt-1 text-xs leading-5">{filas.map(f => <li key={f.numero}>{[clp(f.monto), `N°\u00a0${f.numero}`, f.creadaPor && `la creó ${f.creadaPor} el ${fecha(f.fecha)}`].filter(Boolean).join(' · ')}</li>)}</ul>}
      <p className="mt-1 text-xs text-tinta-2 dark:text-slate-400">Visto el {fecha(b.at)} a las {b.at.slice(11, 16)}. {b.banco ? 'Se actualiza al leer BancoEstado con la extensión.' : 'Se actualiza con «Revisar Security».'}</p>
    </div>
  );
}

/** En qué etapa está la plata de este pago: falta subir → subido, pendiente → realizado (o rechazado). Cada transferencia sale una sola vez. */
function Etapas({ p }: { p: PagoPorHacer }) {
  const e = etapasDelPago(p), v = p.visto, b = p.enBanco, abierta = p.estado === 'POR_REVISAR' || p.estado === 'SUBIDO', aviso = avisoParecidas(v?.parecidas ?? []), salio = !!v?.porRegistrar.length, soloVer = useSoloVer();
  const nombre = bancoPago(p.banco)?.banco ?? 'el banco', filas = (l: FilaEtapa[]) => l.map((f, i) => (
    <li key={i} className="flex flex-wrap items-baseline gap-x-2">
      {l.length > 1 && <b className="font-semibold tabular-nums text-tinta dark:text-slate-50">{clp(f.monto)}</b>}
      {f.sinRegistrar && <Estado color={ROJO}>Sin registrar</Estado>}
      <span>{[`${fecha(f.fecha)} ${f.fecha.slice(11, 16)}`.trim(), NOMBRE_BANCO_PAGO[f.banco] ?? f.banco, f.persona, f.numero && `N°\u00a0${f.numero}`, f.cartola && `en movimientos N°\u00a0${f.cartola}`].filter(Boolean).join(' · ')}</span>
      {f.otroRut && <span className="text-urgente">Fue a otro RUT</span>}
    </li>));
  const porVer = e.realizado.filas.some(f => !f.enMovimientos) && e.realizado.monto > p.pagado;
  const etapas: { id: string; titulo: string; monto: number; color: string; nada: string; detalle: React.ReactNode }[] = p.estado === 'DEVUELTO'
    ? [{ id: 'rechazado', titulo: 'Rechazado', monto: p.monto, color: ROJO, nada: '', detalle: <><li>Motivo: {p.motivo ?? 'sin motivo'}</li><li>Se le avisó a {p.creadoPorNombre ?? 'quien lo mandó'} para que lo corrija y lo mande de nuevo.</li></> }]
    : [
      { id: 'por-subir', titulo: 'Falta subir', monto: e.porSubir, color: AMBAR, nada: 'Está todo subido', detalle: null },
      { id: 'pendiente', titulo: 'Subido, pendiente', monto: e.pendiente.monto, color: p.sinAparecer ? AMBAR : TEAL, nada: 'Nada espera al jefe', detalle: <>
        <li>{p.sinAparecer ? <span className="text-alerta" data-testid={`sin-aparecer-${p.id}`}>{sinPagarEn(p)}. Revisa si falta cargarlo o si el jefe todavía no lo realiza.</span> : `Falta que el jefe lo realice en ${nombre}.`}</li>{filas(e.pendiente.filas)}</> },
      { id: 'realizado', titulo: 'Realizado', monto: e.realizado.monto, color: VERDE, nada: 'Todavía nada', detalle: <>
        {filas(e.realizado.filas)}
        {e.realizado.sinVer > 0 && <li className="text-alerta">{e.realizado.sinVer < e.realizado.monto ? `${clp(e.realizado.sinVer)} anotados` : 'Anotado'} a mano, sin ver en el banco.</li>}
        {porVer && !salio && <li>Falta que aparezca en los movimientos del banco para registrarlo.</li>}</> },
    ].filter(x => abierta || x.monto > 0);
  const leidos = [v && v.estado !== 'VISTO' && (v.leido ? `Movimientos de ${p.banco ? nombre : 'los bancos'} leídos hasta el ${fecha(v.leido)} a las ${v.leido.slice(11, 16)}.` : 'Todavía no se leen los movimientos de ese banco.'),
    abierta && b && `Transferencias de ${b.banco === 'bancoestado' ? 'BancoEstado' : 'Security'} vistas el ${fecha(b.at)} a las ${b.at.slice(11, 16)}.`].filter(Boolean);
  return (
    <section className="mt-3 border-t border-linea pt-3 text-[13px] text-tinta dark:border-slate-800 dark:text-slate-200" data-testid={`etapas-${p.id}`}>
      <h4 className="font-medium">En qué va el pago de <span className="tabular-nums">{clp(p.monto)}</span></h4>
      <ol className="mt-2.5">
        {etapas.map((x, i) => {
          const hay = x.monto > 0;
          return (
            <li key={x.id} data-testid={`etapa-${x.id}-${p.id}`} className="relative grid grid-cols-[1rem_minmax(0,1fr)_auto] gap-x-2.5 pb-3.5 last:pb-0 @xl:grid-cols-[1rem_8.5rem_6rem_minmax(0,1fr)]">
              {i < etapas.length - 1 && <span aria-hidden className="absolute bottom-0 left-[7px] top-5 w-0.5 rounded-full bg-slate-200 dark:bg-slate-700" />}
              <span aria-hidden className={`mt-0.5 flex h-4 w-4 items-center justify-center rounded-full ${hay ? 'text-white' : 'border-2 border-slate-300 dark:border-slate-600'}`} style={hay ? { backgroundColor: x.color } : undefined}>{hay && x.id === 'realizado' && <Check size={11} stroke={3} />}{hay && x.id === 'rechazado' && <X size={11} stroke={3} />}</span>
              <span className={hay ? `font-semibold ${LETRA[x.color]}` : 'text-tinta-2 dark:text-slate-400'}>{x.titulo}</span>
              <span className={`text-right tabular-nums ${hay ? 'font-semibold text-tinta dark:text-slate-50' : 'text-tinta-2 dark:text-slate-400'}`}>{clp(x.monto)}</span>
              <ul className="col-span-2 col-start-2 mt-0.5 min-w-0 space-y-1 break-words text-xs leading-5 text-tinta-2 empty:hidden @xl:col-span-1 @xl:col-start-4 @xl:mt-0 @xl:pl-3 dark:text-slate-400">{hay ? x.detalle : <li>{x.nada}</li>}</ul>
            </li>);
        })}
      </ol>
      {salio && <p className="mt-3 text-tinta-2 dark:text-slate-400">{soloVer ? 'Ya salió del banco y falta registrarlo.' : v!.registrable ? 'Ya salió del banco: regístralo aquí. Hasta entonces no se puede subir ni anotar a mano, para no pagarlo dos veces.'
        : <>Ya salió del banco, pero no calza con lo que falta de esta orden, o es de varias. Revísalo en <Link href={`/compras/${p.negocioId}?fase=compra`} className={ENLACE}>la licitación</Link>, en «Buscar pagos». Hasta entonces no se puede subir ni anotar a mano.</>}</p>}
      {abierta && b && b.sobra > 0 && <p className="mt-3 font-medium text-urgente" role="alert">Hay {clp(b.sobra)} de más en el banco para esta OC. Revisen cuál eliminar antes de pagar.</p>}
      {p.estado === 'PAGADO' && b && <DeMasEnCerrado b={b} />}
      {abierta && b?.duda && (dudaDe(p) ? <p className="mt-3 text-alerta">{b.duda}</p> : <p className="mt-3 text-tinta-2 dark:text-slate-400">{b.duda} {p.dudaRevisada!.porNombre ?? 'Alguien'} lo miró el {fecha(p.dudaRevisada!.at)} y no es de este pago.</p>)}
      {aviso && <p className="mt-3 text-alerta">{aviso}</p>}
      {p.subidoAt && p.estado !== 'DEVUELTO' && <p className="mt-3 break-words text-xs text-tinta-2 dark:text-slate-400">Lo subió {p.subidoPorNombre ?? '—'} el {fecha(p.subidoAt)}{e.comentario && `: ${e.comentario}`} <Adjuntos lista={p.subidoAdjuntos} /></p>}
      {leidos.length > 0 && <p className="mt-2.5 text-xs text-tinta-2 dark:text-slate-400">{leidos.join(' ')}</p>}
    </section>
  );
}

/** El resultado del proveedor y su cuenta, y lo que falta para subir el pago. De dónde sale cada dato llega solo a los administradores (`p.riesgo`). */
function PautaDelPago({ p, extra, ocupado, onAnotar, onElegirCuenta, onCuenta }: {
  p: PagoPorHacer; extra: { color: string; texto: string }[]; ocupado: boolean; onAnotar: (accion: 'confirmada' | 'autorizar', texto: string) => void; onElegirCuenta: (numero: string) => void; onCuenta: () => void;
}) {
  const a = p.pauta!, b = p.proveedor?.banco, admin = useSession().usuario?.rol === 'admin', soloVer = useSoloVer(), [texto, setTexto] = useState('');
  const t = a.paso === 'corregir' ? { color: ROJO, texto: 'No pasa las pruebas' } : a.paso === 'autorizar' ? { color: ROJO, texto: 'En revisión: falta que un administrador lo autorice' } : a.paso === 'cuenta' ? { color: AMBAR, texto: 'Falta la cuenta bancaria' }
    : a.falta ? { color: AMBAR, texto: a.falta } : { color: VERDE, texto: a.confirmada ? 'Cuenta confirmada' : p.revision?.pendientes.length ? 'Proveedor y cuenta comprobados' : 'Todo comprobado' };
  const nueva = a.paso === 'corroborar', motivos = admin || (a.paso && !nueva) ? a.motivos : a.falta ? motivosPropios(a.motivos) : [];
  const anotar = soloVer ? null : nueva ? { accion: 'confirmada' as const, rotulo: 'Cómo la corroboraste', ejemplo: 'Ej: llamé a Marcela, de cobranzas, y me confirmó el número', boton: 'Guardar respaldo', minimo: COMENTARIO_MINIMO }
    : a.porComprobar ? { accion: 'confirmada' as const, rotulo: 'Con quién hablaste', ejemplo: 'Ej: Marcela, de cobranzas', boton: 'Confirmó la cuenta', minimo: 3 }
    : a.paso === 'autorizar' && admin ? { accion: 'autorizar' as const, rotulo: 'Por qué lo autorizas', ejemplo: 'Ej: conocemos al dueño, ya entregó', boton: 'Autorizar el pago', minimo: 5 } : null;
  return (
    <div className="mt-3 border-t border-linea pt-3 text-[13px] text-tinta dark:border-slate-800 dark:text-slate-200" data-testid={`pauta-${p.id}`}>
      <p className={`text-[15px] font-semibold ${LETRA[t.color]}`}><span aria-hidden style={{ backgroundColor: t.color }} className="mr-2 inline-block h-2.5 w-2.5 rounded-full" />{t.texto}</p>
      {motivos.length > 0 && <p className="mt-1" data-testid={`motivos-${p.id}`}>{motivos.join(' · ')}</p>}
      {a.paso === 'corregir' && !soloVer && <p className="mt-2 text-tinta-2 dark:text-slate-400">No se puede subir. Si el problema es la cuenta, pregúntale al proveedor cuál es la correcta y corrígela en <Link href="/compras/proveedores" className={ENLACE}>Proveedores</Link>. Si es el proveedor, rechaza el pago.</p>}
      {a.paso === 'cuenta' && !soloVer && <Boton variante="secundario" tamano="sm" className="mt-2" onClick={onCuenta} data-testid={`cuenta-${p.id}`}>Ingresar cuenta</Boton>}
      {p.enBancos && <p className="mt-2" data-testid={`en-bancos-${p.id}`}>Ya le hemos transferido {p.enBancos.cantidad} {p.enBancos.cantidad === 1 ? 'vez' : 'veces'} por {p.enBancos.bancos.map(x => NOMBRE_BANCO_PAGO[x] ?? x).join(' y ')}. La última, el {fecha(p.enBancos.ultima)}.</p>}
      {p.pagadoAntes && <p className="mt-2" data-testid={`pagado-antes-${p.id}`}>Ya le hemos transferido por {NOMBRE_BANCO_PAGO[p.pagadoAntes.banco] ?? p.pagadoAntes.banco}. La última, el {fecha(p.pagadoAntes.fecha)}.</p>}
      {p.cuentas.length > 0 && <ElegirCuenta p={p} ocupado={ocupado || soloVer} onElegir={onElegirCuenta} />}
      {a.porComprobar && <>
        {soloVer ? nueva && <p className="mt-2 text-tinta-2 dark:text-slate-400">Nunca le hemos pagado a esta cuenta. Falta corroborarla con el proveedor.</p> : <p className="mt-2 text-tinta-2 dark:text-slate-400">{nueva ? 'No hemos visto pagos anteriores a esta cuenta. Corrobórala con el proveedor y deja un comentario: sin eso no se puede subir.' : 'Pregúntale al proveedor si esta cuenta es suya y anótalo aquí. Si no contesta, puedes subirlo igual.'}{!a.telefono && !a.correo && ' Busca su teléfono en su sitio web, no en el mensaje donde llegó la cuenta.'}</p>}
        <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3 [&_dd]:whitespace-normal [&_dd]:break-words @2xl:grid-cols-4">
          {a.telefono && <Dato rotulo="Teléfono"><Copiar valor={a.telefono} /></Dato>}
          {a.correo && <Dato rotulo="E-mail"><Copiar valor={a.correo} /></Dato>}
          <Dato rotulo="N° de cuenta">{faltaLeer(p) ? b?.numero : <Copiar valor={b?.numero ?? ''} />}</Dato>
          <Dato rotulo="Banco">{[b?.banco, b?.tipo].filter(Boolean).join(', ')}</Dato>
        </dl></>}
      {anotar && (
        <form className="mt-3 flex flex-wrap items-end gap-2" onSubmit={e => { e.preventDefault(); onAnotar(anotar.accion, texto); }}>
          <label className="min-w-0 flex-1 basis-56 font-medium">{anotar.rotulo}
            <input value={texto} maxLength={anotar.accion === 'autorizar' ? 500 : 300} placeholder={anotar.ejemplo} onChange={e => setTexto(e.target.value)} data-testid={`anotar-texto-${p.id}`} className={`${CAMPO} h-9`} /></label>
          <Boton variante={anotar.accion === 'autorizar' || nueva ? 'primario' : 'secundario'} type="submit" disabled={ocupado || texto.trim().length < anotar.minimo} data-testid={`anotar-${p.id}`}>{anotar.boton}</Boton>
        </form>
      )}
      {a.autorizada && <p className="mt-2 break-words text-xs text-tinta-2 dark:text-slate-400">Lo autorizó {a.autorizada.porNombre ?? '—'} el {fecha(a.autorizada.at)}: {a.autorizada.motivo}</p>}
      {a.color !== 'verde' && a.confirmada && <p className="mt-2 break-words text-xs text-tinta-2 dark:text-slate-400">{a.confirmada.porNombre ?? '—'} corroboró la cuenta el {fecha(a.confirmada.at)}: {a.confirmada.con}</p>}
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

/** Señales de la factura que una persona tiene que mirar. No frenan el pago: queda anotado quién las revisó. */
function RevisarFactura({ p, r, ocupado, onVerificar }: { p: PagoPorHacer; r: NonNullable<PagoPorHacer['revision']>; ocupado: boolean; onVerificar: () => void }) {
  const faltan = r.pendientes.length > 0, soloVer = useSoloVer();
  if (!r.avisos.length && !r.giro && !r.reclamarHasta) return null;
  return (
    <div className="mt-3 border-t border-linea pt-3 text-[13px] text-tinta dark:border-slate-800 dark:text-slate-200" data-testid={`revision-${p.id}`}>
      {r.avisos.length > 0 && <>
        <p className={`text-[15px] font-semibold ${LETRA[faltan ? AMBAR : VERDE]}`}><span aria-hidden style={{ backgroundColor: faltan ? AMBAR : VERDE }} className="mr-2 inline-block h-2.5 w-2.5 rounded-full" />{faltan ? 'Falta revisar' : 'Revisado'}</p>
        <ul className="mt-1.5 space-y-1.5">{(faltan ? r.pendientes : r.avisos).map(a => <li key={a.id} className="break-words">{a.texto}</li>)}</ul>
        {faltan && !soloVer && <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <Boton variante="secundario" tamano="sm" disabled={ocupado} onClick={onVerificar} data-testid={`verificar-${p.id}`}>Ya lo revisé</Boton>
          <span className="text-xs text-tinta-2 dark:text-slate-400">No frena el pago. Queda anotado con tu nombre.</span></div>}
        {!faltan && r.hecha && <p className="mt-1.5 text-xs text-tinta-2 dark:text-slate-400">Lo revisó {r.hecha.porNombre ?? '—'} el {fecha(r.hecha.at)}.</p>}
      </>}
      {(r.giro || r.reclamarHasta) && <dl className={`grid grid-cols-1 gap-x-4 gap-y-3 [&_dd]:whitespace-normal [&_dd]:break-words @2xl:grid-cols-2 ${r.avisos.length ? 'mt-3' : ''}`}>
        {r.giro && <Dato rotulo="Giro que dice su factura">{r.giro}</Dato>}
        {r.reclamarHasta && <Dato rotulo="Si algo no llegó bien, se reclama hasta el">{fecha(r.reclamarHasta)}</Dato>}
      </dl>}
    </div>
  );
}
/** Al subirlo, lo que quedó sin revisar. Solo recuerda. */
const SinRevisar = ({ pagos }: { pagos: PagoPorHacer[] }) => <>{pagos.filter(p => p.revision?.pendientes.length).map(p => (
  <p key={p.id} className="text-[13px] text-alerta" data-testid={`sin-revisar-${p.id}`}>OC {p.ocFolio}, falta revisar: {p.revision!.pendientes.map(a => a.corto).join(', ')}. Puedes subirlo igual.</p>
))}</>;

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
      <p className="mt-1.5 text-xs text-tinta-2 dark:text-slate-400">{fija ? 'Ya está en el banco: para usar otra cuenta, rechaza el pago.' : 'Vale solo para este pago. La ficha del proveedor no cambia.'}{p.cuentaElegida && ` La eligió ${p.cuentaElegida.porNombre ?? '—'} el ${fecha(p.cuentaElegida.at)}.`}</p>
    </fieldset>
  );
}

/** Lo que hay que escribir en el banco, cada dato con su botón de copiar y en el orden en que lo pide Security (Transferir en línea a terceros). */
function DatosBanco({ p, tope, onCompletar, ocupado, conRobot, mirando, onLeer }: { p: PagoPorHacer; tope: number; onCompletar: (() => void) | null; ocupado: boolean; conRobot: boolean; mirando: boolean; onLeer: OnLeer }) {
  const soloVer = useSoloVer(), leer = !soloVer && faltaLeer(p);   // el candado es para quien paga; quien solo mira ve los datos, sin botón de copiar
  const b = p.proveedor?.banco, nueva = !!p.banco && p.nuevaEn.includes(p.banco), tramos = p.banco ? tramosEnBanco(falta(p), p.banco, nueva) : tramosDe(falta(p), tope);
  const primera = p.banco && avisoPrimera(falta(p), p.banco, nueva);
  const rut = b?.rutTitular || p.proveedor?.rut || p.proveedorRut;
  return (
    <div className="mt-3 border-t border-linea pt-3 dark:border-slate-800">
      {primera && <p className="mb-3 text-[13px] text-alerta" data-testid={`primera-${p.id}`}>{primera}</p>}
      {leer ? p.banco && <LeerPrimero p={p} ocupado={ocupado} conRobot={conRobot} mirando={mirando} onLeer={onLeer} /> : <dl className="grid grid-cols-2 gap-x-4 gap-y-3 @2xl:grid-cols-4">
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
  const [listo, setListo] = useState(false), toast = useToast(), soloVer = useSoloVer();
  if (!valor) return <>—</>;
  if (soloVer) return <span className="whitespace-normal break-words tabular-nums">{texto ?? valor}</span>;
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
        <SinRevisar pagos={[p]} />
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
    devolver: { titulo: pagos.length === 1 ? 'Rechazar el pago' : `Rechazar ${pagos.length} pagos`, sub: 'Al asistente le llega un aviso con el motivo, para que lo corrija y lo mande de nuevo.', rotulo: 'Motivo', ejemplo: 'Ej: falta la cuenta bancaria del proveedor', boton: 'Rechazar', listo: pagos.length === 1 ? 'Pago rechazado' : 'Pagos rechazados' },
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
        {tipo === 'subir' && <SinRevisar pagos={pagos} />}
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
