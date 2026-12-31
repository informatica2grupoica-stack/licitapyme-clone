'use client';

// «Pagos por hacer»: la lista de licitaciones, la pantalla de cada una (por subir, en proceso, pagado, sin mandar) y la ventana de cada pago, con los datos para copiar al banco y las tres acciones.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { createPortal } from 'react-dom';
import { IconCheck as Check, IconChevronRight as Chevron, IconCopy as Copy, IconLoader2 as Loader2, IconPaperclip as Paperclip, IconSearch as Search, IconX as X } from '@tabler/icons-react';
import { Modal } from '@/app/components/ui/Modal';
import { Banner } from '@/app/components/ui/Banner';
import { useToast } from '@/app/components/ui/toast';
import { useAlerta } from '@/app/components/ui/alerta';
import { Boton } from '@/app/components/ui/kit/Boton';
import { Select } from '@/app/components/ui/Select';
import { Pestanas } from '@/app/components/ui/kit/Pestanas';
import { Esqueleto, Vacio } from '@/app/components/ui/kit/Estructura';
import { Dato, Estado, Tarjeta } from '@/app/components/ui/kit/Tarjeta';
import { CabeceraLicitacion, TarjetaLicitacion, ListaOrdenes, PagosHechos, VentanaOrden, type Problema } from '@/app/compras/pagos/AvanceLicitacion';
import { CamposCuenta, ResumenCuenta, CuentaRevisada, cuentaVacia, FALTA_COMPARAR, OrigenCuenta } from '@/app/compras/pagos/CamposCuenta';
import { avisoPrimera, BANCOS_PAGO, bancoPago, completarDatos, correoValido, tramosDe, tramosEnBanco, validarCuenta, type BancoPago, type CuentaProveedor } from '@/app/lib/compras-solicitud-pago-core';
import { coincideOrden, coincidePago } from '@/app/lib/buscar-pagos-core';
import { cuadroInicial, cuadrosDePago, cuantosEn, type Cuadro } from '@/app/lib/cuadros-pago-core';
import type { OrdenConAvance } from '@/app/lib/avance-pagos-core';
import { cuentaPlana, NOMBRE_BANCO_PAGO } from '@/app/lib/validar-cuenta-core';
import { avisoParecidas, textoReserva, textoSinAparecer } from '@/app/lib/pago-en-banco-core';
import { deMasEnCerrado, dudaAbierta, pasaDelTotal, PASOS_LECTURA, previas, sinPrevias, textoEstado, textoFila, type EnBanco, type FilaAparte, type FilaEnBanco } from '@/app/lib/compras-robot-security-core';
import { etapasDelPago, type FilaEtapa } from '@/app/lib/etapas-pago-core';
import type { PagoPorHacer } from '@/app/lib/compras-pagos-por-hacer';
import { COMENTARIO_MINIMO, motivosPropios } from '@/app/lib/pauta-pago-core';
import type { CuentaPropuesta } from '@/app/lib/cuenta-cotizacion-core';
import { soloMiraPagos, subeSoloLosSuyos, useSession } from '@/app/lib/session-context';
import { ResultadoRiesgo } from '@/app/compras/proveedores/RevisarRutModal';

const leido = (p: PagoPorHacer) => !!p.lectura && p.lectura.vence > Date.now();
const dudaDe = (p: PagoPorHacer) => dudaAbierta(p.enBanco, p.dudaRevisada);
/** Hay que leer el banco, o aclarar lo que mostró, antes de mostrar lo que se copia en él (o todavía no se elige cuál). Si lo está llenando otra persona, el servidor lo manda sin leer. */
const faltaLeer = (p: PagoPorHacer) => p.estado === 'POR_REVISAR' && (!leido(p) || !!dudaDe(p));
/** El robot puede leer el banco de este pago. */
const leeSecurity = (p: PagoPorHacer) => (p.estado === 'POR_REVISAR' || p.estado === 'SUBIDO') && p.banco === 'security' && p.hayRobot && !p.proveedor?.extranjero;
/** Cómo va la lectura de Security: en qué paso, o por qué no se pudo. */
interface Lectura { leyendo: boolean; paso: number; error: string | null }
/** Otra persona lo está llenando con la extensión en este momento. */
const loCargaOtro = (p: PagoPorHacer) => p.reserva?.paraOtros === 'cargando' && !p.reserva.mia;
const sinPagarEn = (p: PagoPorHacer) => p.sinAparecer && textoSinAparecer(p.sinAparecer, !!p.enBanco?.filas.some(f => f.estado === 'PENDIENTE'));
/** Perfil de solo lectura (`compras_pagos_ver`): ve todo y no se le ofrece ninguna acción. El servidor las rechaza igual. */
const useSoloVer = () => soloMiraPagos(useSession().usuario);
/** El pago como se muestra: `enBanco` trae solo lo suyo, y `previas` las transferencias que la orden ya tenía sin pagar y nadie ha dicho de qué pago son. */
type PagoVisto = PagoPorHacer & { previas: FilaEnBanco[] };
type Accion = { tipo: 'subir' | 'devolver' | 'pagado'; pagos: PagoPorHacer[] };

const clp = (n: number | null | undefined) => n == null ? '—' : `$${Math.round(n).toLocaleString('es-CL')}`;
const fecha = (s: string | null) => s ? s.slice(0, 10).split('-').reverse().join('-') : '';
const sumaFilas = (l: { monto: number }[]) => l.reduce((s, f) => s + f.monto, 0);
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
  { id: 'mirar', titulo: 'Revisar en el banco' }, { id: 'esperan', titulo: 'Esperan que el administrador los pague' }, { id: 'cerrados', titulo: '' },
];
/** En qué va el pago, en una frase: es lo que se lee sin abrirlo, así que aquí tiene que salir cualquier problema. */
function situacion(p: PagoVisto): Situacion {
  const s = enQueVa(p);
  return s.grupo === 'listos' && (s.color === AMBAR || s.color === ROJO) ? { ...s, grupo: 'falta' } : s;   // «Listos» es solo lo verde
}
type Situacion = { grupo: Grupo; color: string; texto: string };
function enQueVa(p: PagoVisto): Situacion {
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
  if (p.previas.length) return { grupo, color: AMBAR, texto: `Falta subirlo. Ojo: la orden ya tiene ${clp(sumaFilas(p.previas))} sin pagar en Security` };
  if (b?.sobra) return { grupo, color: ROJO, texto: `En el banco hay ${clp(b.sobra)} más que este pago` };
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
const ESTADOS: { value: string; label: string; si: (p: PagoVisto) => boolean }[] = [
  ...GRUPOS.filter(g => g.titulo).map(g => ({ value: g.id as string, label: g.titulo, si: (p: PagoVisto) => situacion(p).grupo === g.id })),
  { value: 'comprobar', label: 'Falta confirmar', si: p => p.estado === 'POR_REVISAR' && !!p.pauta?.porComprobar },
  { value: 'revisar', label: 'Falta revisar la factura', si: p => !!p.revision?.pendientes.length },
  { value: 'datos', label: 'Faltan datos de la cuenta', si: p => !!sinDato(p) },
  { value: 'factura', label: 'Todavía sin factura', si: p => !!p.oc && !p.oc.facturas.length },
];
const ORDENES = [{ value: 'antiguos', label: 'Más antiguos' }, { value: 'recientes', label: 'Más nuevos' }, { value: 'monto', label: 'Mayor monto' }, { value: 'proveedor', label: 'Proveedor A-Z' }];
const ordenar = (l: PagoVisto[], orden: string) => [...l].sort((a, b) => orden === 'recientes' ? b.id - a.id : orden === 'monto' ? falta(b) - falta(a) || b.monto - a.monto
  : orden === 'proveedor' ? (a.proveedorNombre ?? '').localeCompare(b.proveedorNombre ?? '', 'es') || a.id - b.id : a.id - b.id);
/** Lo que está mal y no puede esperar a que alguien abra el pago: sale en la lista de licitaciones y en su pantalla. Un pago rechazado no es un problema: vuelve a «Sin mandar a pago». */
const problemasDe = (l: PagoVisto[]): Problema[] => l.filter(p => p.estado !== 'DEVUELTO').map(p => ({ folio: p.ocFolio, s: situacion(p) })).filter(x => x.s.color === ROJO).map(x => ({ folio: x.folio, texto: x.s.texto }));
const MOVER = (id: number, cuadro: Cuadro) => window.history.replaceState(null, '', `/compras/pagos?licitacion=${id}&ver=${cuadro}`);

export function VistaPagos({ pagos: crudos, licitacion, ver, onCambio }: { pagos: PagoPorHacer[]; /** El negocio abierto; null = la lista. */ licitacion: number | null; ver: Cuadro | null; onCambio: (p: PagoPorHacer[]) => void }) {
  const pagos = useMemo<PagoVisto[]>(() => crudos.map(p => ({ ...p, previas: previas(p), enBanco: sinPrevias(p) })), [crudos]);
  const [marcados, setMarcados] = useState<number[]>([]);
  const [accion, setAccion] = useState<Accion | null>(null);
  const [cuentaDe, setCuentaDe] = useState<PagoPorHacer | null>(null);
  const [filtro, setFiltro] = useState<'todos' | 'sin' | BancoPago>('todos');
  const [cambiando, setCambiando] = useState(false);
  /** La ventana abierta: un pago mandado o una orden. */
  const [ventana, setVentana] = useState<{ pago: number } | { orden: string } | null>(null);
  const [busca, setBusca] = useState(''), [estado, setEstado] = useState('todos'), [orden, setOrden] = useState('antiguos');
  const avisar = useAlerta(), propios = subeSoloLosSuyos(useSession().usuario), soloVer = useSoloVer();
  const limpiar = () => { setFiltro('todos'); setEstado('todos'); setMarcados([]); setVentana(null); };
  // Al pasar a otra licitación (también con «atrás» del navegador) no queda nada elegido ni abierto de la anterior. La búsqueda sí sigue.
  const [antes, setAntes] = useState(licitacion);
  if (antes !== licitacion) { setAntes(licitacion); limpiar(); }

  const suyos = pagos.filter(p => p.negocioId === licitacion), l = suyos[0] ?? null, todos = l && cuadrosDePago(l.avance, suyos);
  const cuadro = ver ?? (todos ? cuadroInicial(cuantosEn(todos)) : 'subir');
  const verCuadro = (c: Cuadro) => { if (!l || c === cuadro) return; limpiar(); MOVER(l.negocioId, c); };
  // Lo que calza con la búsqueda, en los cuatro cuadros (sus números dicen dónde está lo que se busca). Banco y estado, solo para los pagos que se miran.
  const siOrden = (o: OrdenConAvance) => !l || !busca.trim() || coincideOrden(o, l, busca) || suyos.some(p => p.ocFolio === o.folio && coincidePago(p, busca)), siPago = (p: PagoVisto) => coincidePago(p, busca);
  const c = todos && { subir: todos.subir.filter(siPago), proceso: todos.proceso.filter(siPago), subirAjenas: todos.subirAjenas.filter(siOrden), procesoAjenas: todos.procesoAjenas.filter(siOrden), completas: todos.completas.filter(siOrden), enParte: todos.enParte.filter(siOrden), sin: todos.sin.filter(siOrden) };
  const deVista = c && (cuadro === 'subir' || cuadro === 'proceso') ? c[cuadro] : [], delBanco = (f: typeof filtro) => f === 'todos' ? deVista : deVista.filter(p => f === 'sin' ? !p.banco : p.banco === f);
  const estados = ESTADOS.map(e => ({ value: e.value, label: e.label, count: delBanco(filtro).filter(e.si).length })).filter(e => e.count || e.value === estado);
  const siEstado = ESTADOS.find(e => e.value === estado)?.si, filtrando = !!busca.trim() || filtro !== 'todos' || estado !== 'todos';
  const quitarFiltros = () => { setBusca(''); setFiltro('todos'); setEstado('todos'); };
  const lista = ordenar(siEstado ? delBanco(filtro).filter(siEstado) : delBanco(filtro), orden), elegidos = cuadro === 'subir' ? lista.filter(p => marcados.includes(p.id)) : [];
  // Las órdenes no tienen banco ni estado: con esos filtros puestos solo se ven los pagos.
  const ordenes = !c || filtro !== 'todos' || estado !== 'todos' ? [] : cuadro === 'subir' ? c.subirAjenas : cuadro === 'proceso' ? c.procesoAjenas : cuadro === 'sin' ? c.sin : [...c.completas, ...c.enParte];
  const total = todos ? cuantosEn(todos)[cuadro] : 0, seVen = lista.length + ordenes.length;
  const listosParaSubir = elegidos.length > 0 && elegidos.every(p => !p.pauta?.paso && !p.visto?.porRegistrar.length && p.banco && p.banco === elegidos[0].banco);
  const abierto = ventana && 'pago' in ventana ? suyos.find(p => p.id === ventana.pago) : null, abierta = ventana && 'orden' in ventana ? l?.avance.ordenes.find(o => o.folio === ventana.orden) : null;
  // Con otra ventana encima, Escape cierra solo la de encima.
  const cerrar = useCallback(() => { if (document.querySelectorAll('[role="dialog"][aria-modal="true"]').length < 2) setVentana(null); }, []);
  /** Los pagos ya cerrados de una orden, del más nuevo al más antiguo. */
  const cerradosDe = (folio: string) => suyos.filter(p => p.ocFolio === folio && (p.estado === 'PAGADO' || p.estado === 'DEVUELTO')).sort((a, b) => b.id - a.id);
  /** En «Pagado», cómo se vio cada pago en el banco; en «Sin mandar a pago», por qué se rechazó el último. */
  const nota = (o: OrdenConAvance) => {
    const l = cerradosDe(o.folio), ver = cuadro === 'pagado' ? l.filter(p => p.estado === 'PAGADO') : l[0]?.estado === 'DEVUELTO' ? [l[0]] : [];
    return ver.map(p => { const s = situacion(p); return <span key={p.id} className={LETRA[s.color] ?? ''}><Estado color={s.color}>{s.texto}</Estado></span>; });
  };

  const mandar = async (campos: Record<string, string>, falla: string): Promise<PagoPorHacer[] | null> => {
    setCambiando(true);
    try {
      const fd = new FormData();
      for (const [k, v] of Object.entries(campos)) fd.set(k, v);
      const r = await fetch('/api/compras/pagos-por-hacer', { method: 'POST', body: fd }), d = await r.json().catch(() => ({}));
      if (!r.ok || !d.success) throw new Error(d.error || 'Intenta de nuevo.');
      onCambio(d.pagos);
      return d.pagos;
    } catch (e: any) { void avisar({ tono: 'error', titulo: falla, mensaje: e.message }); return null; } finally { setCambiando(false); }
  };
  /** De la misma orden ya se subió algo que aún no se paga: se avisa cuándo y cuánto, y con una confirmación se sube igual. También deja usar lo que ya está. No frena (dueño, 31-dic-2026). */
  const [subirId, setSubirId] = useState<number | null>(null), aSubir = pagos.find(p => p.id === subirId);
  const yaSubidos = (p: PagoPorHacer) => crudos.filter(x => x.id !== p.id && x.negocioId === p.negocioId && x.ocFolio === p.ocFolio && x.estado === 'SUBIDO' && falta(x) > 0);
  const preguntar = async (p: PagoVisto, comprobado = false): Promise<void> => {
    const l = p.previas, otros = yaSubidos(p), total = sumaFilas(l) + otros.reduce((s, x) => s + falta(x), 0), visto = l.map(f => f.numero).join(','), n = l.length + otros.length, una = n === 1;
    const dia = fecha(l[0]?.fecha ?? otros[0]?.subidoAt), pasa = pasaDelTotal(p.oc, [...(p.aparte?.filas ?? []), ...l]), iguales = !p.enBanco && p.banco === 'security' ? l.filter(f => f.monto === falta(p)) : [];
    const r = await avisar({
      tono: 'atencion', titulo: una ? `Ojo: el ${dia} ya se subió un pago de ${clp(total)}` : `Ojo: ya se subieron ${n} pagos, por ${clp(total)}`,
      mensaje: `${una ? 'Es' : 'Son'} de esta misma OC ${p.ocFolio} y aún no ${una ? 'está pagado' : 'están pagados'}.`,
      lista: [...l.map(textoFila), ...otros.map(x => `${clp(falta(x))} del ${fecha(x.subidoAt)}, ${bancoPago(x.banco)?.banco ?? 'banco'}, lo subió ${x.subidoPorNombre ?? 'alguien'}, sin pagar`)],
      ayuda: `Usa ${una ? 'ese o elimínalo' : 'uno de esos o elimínalos'} en el banco. Si lo${una ? '' : 's'} dejas, puedes subir este igual: quedarían ${clp(total + falta(p))} esperando al administrador.${pasa > 0 ? ` Eso pasa en ${clp(pasa)} el total de la orden.` : ''}`,
      acciones: [{ id: 'otros', label: `Dejarlo${una ? '' : 's'} y subir ${clp(falta(p))} igual` },
        ...iguales.slice(0, 3).map(f => ({ id: `usar-${f.numero}`, label: l.length === 1 ? 'Usar ese: no subir otro' : `Usar el N° ${f.numero}: no subir otro` })),
        ...(l.length > 1 && sumaFilas(l) === falta(p) && !p.enBanco && p.banco === 'security' ? [{ id: 'mismo', label: 'Usar esos: no subir otro' }] : []),
        ...(!comprobado && l.length && p.hayRobot ? [{ id: 'comprobar', label: 'Comprobar en Security si se pagó' }] : [])], cerrar: 'No subir por ahora',
    }), usar = r?.startsWith('usar-') ? r.slice(5) : '';
    if (r === 'comprobar') { comprobando.current = p.id; await revisarBanco(); }
    if (r === 'mismo' || usar) { if (await mandar({ accion: 'previas', ids: String(p.id), son: 'mismo', visto, usar }, 'No se guardó')) void avisar({ tono: 'exito', titulo: 'Marcado como subido', mensaje: `OC ${p.ocFolio}: se usa lo que ya estaba en Security. No se cargó nada nuevo y falta que el administrador lo pague.` }); }
    if (r === 'otros' && (!l.length || await mandar({ accion: 'previas', ids: String(p.id), son: 'otros', visto }, 'No se puede subir otro pago')) && p.hayRobot && p.banco === 'security') setSubirId(p.id);
  };
  const comprobando = useRef<number | null>(null);
  /** Los pagos que esta persona mandó al robot, con la hora de su última vuelta anterior: al terminar, se le dice cómo quedó. */
  const lanzados = useRef(new Map<number, string | null>());
  useEffect(() => {
    for (const [id, antes] of lanzados.current) {
      const p = pagos.find(x => x.id === id), r = p?.robot;
      if (!p || !r || p.robotSituacion === 'en_curso' || r.at === antes) continue;
      lanzados.current.delete(id);
      if (r.estado === 'LISTO') {
        const nuevas = r.partes.filter(x => x.estado === 'ENVIADA'), resto = p.estado === 'POR_REVISAR' || p.enBanco?.falta ? porCargar(p) : 0;
        void avisar({ tono: 'exito', titulo: nuevas.length ? 'Pago subido a Security' : 'Ya estaba en Security', mensaje: `OC ${p.ocFolio} de ${p.proveedorNombre ?? 'proveedor'}. ${nuevas.length ? 'Quedó cargado' : 'No se cargó de nuevo'} y falta que el administrador lo pague: todavía no está pagado.`,
          lista: nuevas.map(x => `${clp(x.monto)}${x.operacion ? `, N° ${x.operacion}` : ''}`), ayuda: resto > 0 ? `Quedan ${clp(resto)} por subir.` : undefined });
      } else if (p.previas.length) void preguntarRef.current(p);
      else void avisar({ tono: 'error', titulo: 'No se subió el pago', mensaje: r.error ?? 'El robot se cortó. Al reintentar, primero mira en el banco si se cargó.', ayuda: `OC ${p.ocFolio}, ${clp(falta(p))}.` });
    }
  }, [pagos, avisar]);
  const preguntarRef = useRef(preguntar);
  useEffect(() => { preguntarRef.current = preguntar; });
  // El robot trabaja en el servidor: mientras carga un pago, la lista se actualiza sola.
  const cargando = pagos.some(p => p.robotSituacion === 'en_curso');
  useEffect(() => {
    if (!cargando) return;
    const t = setInterval(() => fetch('/api/compras/pagos-por-hacer', { cache: 'no-store' }).then(r => r.json()).then(d => { if (d.success) onCambio(d.pagos); }).catch(() => {}), 5000);
    return () => clearInterval(t);
  }, [cargando, onCambio]);
  // «Revisar Security»: el robot entra, mira lo cargado y lo pagado, y lo anota en cada pago.
  const [mirando, setMirando] = useState(false), [paso, setPaso] = useState(0), [errorLectura, setErrorLectura] = useState<string | null>(null);
  /** Se está leyendo por el pago abierto: el resultado sale en su ventana, no en una alerta. */
  const [enVentana, setEnVentana] = useState(false), [entrando, setEntrando] = useState(false);
  useEffect(() => {
    if (!mirando) return;
    const t = setInterval(() => fetch('/api/compras/pagos-por-hacer', { cache: 'no-store' }).then(r => r.json()).then(d => {
      if (!d.success) return;
      if (d.revision?.estado === 'EN_CURSO') return setPaso(d.revision.paso ?? 0);
      setMirando(false); onCambio(d.pagos);
      const id = comprobando.current; comprobando.current = null;
      if (enVentana && !id) return setErrorLectura(d.revision?.estado === 'LISTA' ? null : d.revision?.texto ?? 'No se pudo leer Security.');
      if (d.revision?.estado !== 'LISTA') return void avisar({ tono: 'error', titulo: 'No se pudo revisar Security', mensaje: d.revision?.texto ?? 'Intenta de nuevo.' });
      // Se pidió comprobar un pago: se responde por sus transferencias, no por la lectura entera.
      const filas = (d.revision.previas as { id: number; filas: FilaAparte[] }[] | undefined)?.find(x => x.id === id)?.filas, p = (d.pagos as PagoPorHacer[]).find(x => x.id === id);
      if (!filas || !p) return void avisar({ tono: 'exito', titulo: 'Security revisado', mensaje: d.revision.texto });
      if (previas(p).length && filas.every(f => f.estado === 'PENDIENTE')) return void preguntarRef.current({ ...p, previas: previas(p), enBanco: sinPrevias(p) }, true);
      const pagadas = filas.filter(f => f.estado === 'PAGADA').length;
      void avisar({ tono: 'atencion', titulo: pagadas === filas.length ? (pagadas === 1 ? 'Ya se pagó' : 'Ya se pagaron') : pagadas ? 'Una parte ya se pagó' : 'Ya no están todas en el banco', mensaje: `Esto dice Security de las transferencias anteriores de la OC ${p.ocFolio}:`, lista: filas.map(textoFila),
        ayuda: pagadas ? 'Antes de subir otro, mira si lo pagado era este mismo pago.' : previas(p).length ? 'Las que siguen sin pagar se preguntan de nuevo al subir.' : 'Ya puedes subir este pago.' });
    }).catch(() => {}), 4000);
    return () => clearInterval(t);
  }, [mirando, enVentana, onCambio, avisar]);
  const revisarBanco = async (ventana = false) => {
    setEnVentana(ventana);
    if (await mandar({ accion: 'revisarBanco' }, 'No se pudo revisar Security')) { setPaso(0); setErrorLectura(null); setMirando(true); }
  };
  const lectura: Lectura = { leyendo: mirando || entrando, paso, error: errorLectura };
  /** Al abrir un pago de Security, o al elegir Security, el banco se lee solo si no se leyó en la última hora (dueño, 31-dic-2026). Una vez por apertura: si falla, sigue la persona. */
  const leerSolo = async (p: PagoPorHacer) => {
    setEnVentana(true);
    if (lectura.leyendo) return;
    setErrorLectura(null);
    if (soloVer || !leeSecurity(p) || leido(p) || p.robotSituacion === 'en_curso' || loCargaOtro(p)) return;
    setEntrando(true); setPaso(0);
    try {
      const fd = new FormData(); fd.set('accion', 'leerAlAbrir');
      const r = await fetch('/api/compras/pagos-por-hacer', { method: 'POST', body: fd }), d = await r.json().catch(() => ({}));
      if (r.ok && d.success) setMirando(true); else setErrorLectura(d.error || 'No se pudo leer Security.');
    } catch { setErrorLectura('No se pudo leer Security. Revisa tu conexión.'); } finally { setEntrando(false); }
  };
  const elegirBanco = (ids: number[], banco: BancoPago) => mandar({ accion: 'banco', ids: ids.join(','), banco }, 'No se pudo elegir el banco');

  const botonSecurity = !soloVer && pagos.some(p => p.hayRobot) && (
    <Boton variante="secundario" tamano="sm" disabled={lectura.leyendo || cambiando || cargando} onClick={() => revisarBanco()} data-testid="revisar-security">{lectura.leyendo ? <><Loader2 size={16} className="animate-spin" />Mirando Security…</> : 'Revisar Security'}</Boton>
  );
  const buscador = (
    <div className="relative min-w-0 flex-1 basis-full @3xl:basis-60">
      <Search size={16} stroke={1.75} aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
      <input value={busca} onChange={e => setBusca(e.target.value)} onKeyDown={e => { if (e.key === 'Escape') setBusca(''); }} placeholder={l ? 'Buscar proveedor, OC, monto' : 'Buscar licitación, proveedor, OC, monto'} aria-label="Buscar en los pagos" autoComplete="off" data-testid="buscar-pagos" className={`${CAMPO} !mt-0 h-9 pl-9 pr-9`} />
      {busca && <button type="button" onClick={() => setBusca('')} aria-label="Borrar la búsqueda" className="absolute right-1 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-md text-slate-400 hover:text-tinta focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-marca/60 dark:hover:text-slate-100"><X size={16} stroke={1.75} /></button>}
    </div>
  );

  if (licitacion == null) {
    const licitaciones = [...new Set(pagos.map(p => p.negocioId))].map(id => { const suyos = pagos.filter(p => p.negocioId === id); return { p: suyos[0], suyos, cuadros: cuadrosDePago(suyos[0].avance, suyos) }; });
    const peso = (x: typeof licitaciones[number]) => cuantosEn(x.cuadros).subir ? 0 : cuantosEn(x.cuadros).proceso ? 1 : 2;
    const seMuestran = licitaciones.filter(x => !busca.trim() || x.suyos.some(siPago) || x.p.avance.ordenes.some(o => coincideOrden(o, x.p, busca))).sort((a, b) => peso(a) - peso(b));   // primero las que tienen algo por subir
    if (!pagos.length) return <Vacio titulo="No hay pagos por hacer" texto={propios ? 'Aquí quedan los que mandas con «Pagar» desde cada orden de compra, hasta que se pagan.' : 'Aquí llega cada licitación cuando los asistentes mandan una orden de compra con «Mandar a pago».'} />;
    return (
      <>
        <div className="mb-4 flex flex-wrap items-center gap-3" role="search">{buscador}{botonSecurity}</div>
        {seMuestran.length ? <ul className="grid grid-cols-1 gap-4 pb-24 @xl:grid-cols-2 @3xl:grid-cols-3 @5xl:grid-cols-4" data-testid="licitaciones">
          {seMuestran.map(x => <TarjetaLicitacion key={x.p.negocioId} p={x.p} cuadros={x.cuadros} problemas={problemasDe(x.suyos)} />)}
        </ul> : <Vacio titulo="Ninguna licitación calza con lo que buscas" texto="Revisa cómo está escrito." accion={<Boton variante="secundario" tamano="sm" onClick={() => setBusca('')}>Quitar la búsqueda</Boton>} />}
      </>
    );
  }
  if (!l || !c) return <Vacio titulo="Esta licitación no tiene pagos por hacer" texto="Nadie ha mandado a pago una de sus órdenes, o ya se cerraron hace más de un mes." accion={<Link href="/compras/pagos" className={`text-[13px] ${ENLACE}`}>Ver todas las licitaciones</Link>} />;

  const cuentas = cuantosEn(c), problemas = problemasDe(suyos), abrirOrden = (orden: string) => setVentana({ orden });
  const grupos = GRUPOS.map(g => ({ ...g, pagos: lista.filter(p => situacion(p).grupo === g.id) })).filter(g => g.pagos.length);
  const deTarjeta = (p: PagoVisto) => ({
    p, ocupado: cambiando || p.robotSituacion === 'en_curso', lectura, elegible: !soloVer && cuadro === 'subir' && lista.length > 1 && !p.problema, elegido: marcados.includes(p.id),
    onAbrir: () => { setVentana({ pago: p.id }); void leerSolo(p); }, onCerrar: cerrar, onElegir: (v: boolean) => setMarcados(m => v ? [...m, p.id] : m.filter(x => x !== p.id)),
    onPrevias: () => { void preguntar(p, leido(p)); }, onSubir: () => { if (p.estado === 'POR_REVISAR' && yaSubidos(p).length) void preguntar(p, leido(p)); else setSubirId(p.id); },
    onRobot: async (monto: string, correo: string) => {
      lanzados.current.set(p.id, p.robot?.at ?? null);
      const ok = await mandar({ accion: 'robot', ids: String(p.id), monto, correo }, 'No se subió el pago');
      if (!ok) lanzados.current.delete(p.id);
      return !!ok;
    }, onBanco: async (b: BancoPago) => { const q = (await elegirBanco([p.id], b))?.find(x => x.id === p.id); if (q) void leerSolo(q); },
    onAnotar: (accion: 'confirmada' | 'autorizar', texto: string) => { void mandar({ accion, ids: String(p.id), texto, visto: p.proveedor?.banco?.numero ?? '' }, 'No se pudo guardar'); },
    onVerificar: () => { void mandar({ accion: 'verificar', ids: String(p.id), avisos: (p.revision?.pendientes ?? []).map(a => a.id).join(',') }, 'No se pudo guardar'); },
    onElegirCuenta: (numero: string) => { void mandar({ accion: 'elegirCuenta', ids: String(p.id), numero }, 'No se pudo cambiar la cuenta'); },
    onAccion: (tipo: Accion['tipo']) => setAccion({ tipo, pagos: [p] }), onCuenta: () => setCuentaDe(p), onRegistrar: async () => { if (await mandar({ accion: 'registrar', ids: String(p.id) }, 'No se pudo registrar el pago')) void avisar({ tono: 'exito', titulo: 'Pago registrado', mensaje: `OC ${p.ocFolio} de ${p.proveedorNombre ?? 'proveedor'}, con lo que salió del banco.` }); },
    onLiberar: async () => {
      if (!(await mandar({ accion: 'liberar', ids: String(p.id) }, 'No se liberó el pago'))) return false;
      void avisar({ tono: 'exito', titulo: 'Pago liberado', mensaje: `OC ${p.ocFolio}: elige desde qué banco se paga.` }); MOVER(p.negocioId, 'subir');   // la ventana sigue abierta, para elegir el banco
      return true;
    },
    onLeer: (accion: Parameters<OnLeer>[0]) => accion === 'leerBanco' ? revisarBanco(true) : mandar({ accion, ids: String(p.id), ...(accion === 'duda' ? { visto: dudaDe(p) ?? '' } : {}) }, 'No se guardó'),
  });

  return (
    <>
      <CabeceraLicitacion p={l} cuadro={cuadro} cuentas={cuentas} acciones={botonSecurity} onCuadro={verCuadro} />
      {problemas.length > 0 && <ul className="mt-3 space-y-0.5 text-[13px] font-medium text-urgente" role="alert">{problemas.map(x => <li key={x.folio + x.texto}>OC {x.folio}: {x.texto}</li>)}</ul>}
      <div className="mb-4 mt-5 flex flex-wrap items-center gap-3" role="search">
        {buscador}
        {(deVista.length > 1 || filtro !== 'todos' || estado !== 'todos') && <>
          <div className="max-w-full overflow-x-auto [&_button]:whitespace-nowrap @max-3xl:[&_button]:px-2"><Pestanas<typeof filtro> id="filtro-banco" valor={filtro} onCambio={v => { setFiltro(v); setEstado('todos'); setMarcados([]); }} opciones={[
            { valor: 'todos', etiqueta: 'Todos', contador: deVista.length },
            ...BANCOS_PAGO.map(b => ({ valor: b.id, etiqueta: b.banco, contador: delBanco(b.id).length })),
            ...(delBanco('sin').length || filtro === 'sin' ? [{ valor: 'sin' as const, etiqueta: 'Sin banco', contador: delBanco('sin').length }] : [])]} /></div>
          <Select value={estado} onChange={v => { setEstado(v); setMarcados([]); }} options={[{ value: 'todos', label: 'Todos los estados' }, ...estados]} minWidth={260} className="min-w-0 flex-1 basis-40 @3xl:w-48 @3xl:flex-none" buttonClassName="h-9 w-full" />
          <Select value={orden} onChange={setOrden} options={ORDENES} minWidth={180} className="min-w-0 flex-1 basis-32 @3xl:w-40 @3xl:flex-none" buttonClassName="h-9 w-full" />
        </>}
      </div>
      {filtrando && (
        <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-tinta-2 dark:text-slate-400" role="status" data-testid="resultado-filtro">
          <span>Se {seVen === 1 ? 'muestra' : 'muestran'} <b className="font-semibold tabular-nums text-tinta dark:text-slate-100">{seVen} de {total}</b></span>
          <button type="button" onClick={quitarFiltros} className={ENLACE} data-testid="quitar-filtros">Quitar filtros</button>
        </div>
      )}
      {seVen === 0 && (total > 0 ? <Vacio titulo="Nada calza con lo que buscas" texto={busca.trim() ? 'Revisa cómo está escrito, o mira los números de los otros cuadros.' : 'Prueba con otro banco u otro estado.'} accion={<Boton variante="secundario" tamano="sm" onClick={quitarFiltros}>Quitar filtros</Boton>} />
        : <Vacio titulo={{ subir: 'No hay pagos por subir', proceso: 'No hay pagos en proceso', pagado: 'Todavía no se paga ninguna orden', sin: 'No queda ninguna orden sin mandar a pago' }[cuadro]}
          texto={{ subir: propios ? 'Aquí quedan los que mandas con «Pagar» desde cada orden de compra, hasta que los subes al banco.' : 'Aquí llega lo que los asistentes mandan con «Mandar a pago» desde cada orden de compra.', proceso: 'Cuando marques un pago como subido, queda aquí hasta que el administrador lo pague.', pagado: 'Aparecen aquí cuando su pago se ve en el banco o se registra con respaldo.', sin: 'Todas sus órdenes ya se mandaron o se pagaron.' }[cuadro]} />)}

      <div className="space-y-6 pb-24">
        {grupos.length > 0 && <div className="space-y-2">{grupos.flatMap(g => [
          ...(grupos.length > 1 ? [<h2 key={g.id} className="flex items-baseline justify-between gap-4 px-1 pt-4 text-[15px] font-semibold tracking-tight text-tinta first:pt-0 dark:text-slate-50" data-testid={`grupo-${g.id}`}>
            <span>{g.color && <span aria-hidden style={{ backgroundColor: g.color }} className="mr-2 inline-block h-2.5 w-2.5 rounded-full" />}{g.titulo} <span className="ml-1 text-xs tabular-nums text-tinta-2 dark:text-slate-400">{g.pagos.length}</span></span>
            <span className="text-[13px] tabular-nums text-tinta-2 dark:text-slate-400">{clp(suma(g.pagos))}</span></h2>] : []),
          ...g.pagos.map(p => <TarjetaPago key={p.id} {...deTarjeta(p)} abierto={false} />)])}
        </div>}
        {cuadro === 'pagado' ? <><ListaOrdenes titulo="Pagadas completas" ordenes={c.completas} cuadro={cuadro} nota={nota} onAbrir={abrirOrden} /><ListaOrdenes titulo="Pagadas en parte" ordenes={c.enParte} cuadro={cuadro} nota={nota} onAbrir={abrirOrden} /></>
          : <ListaOrdenes ordenes={ordenes} cuadro={cuadro} nota={nota} onAbrir={abrirOrden} />}
      </div>

      {abierto && <TarjetaPago key={`ventana-${abierto.id}`} {...deTarjeta(abierto)} abierto />}
      {aSubir && <SubirSecurityModal p={aSubir} onCerrar={() => setSubirId(null)} onSubir={deTarjeta(aSubir).onRobot} />}
      {abierta && <VentanaOrden l={l} o={abierta} onCerrar={cerrar}>{cerradosDe(abierta.folio).map(p => (
        <div key={p.id} className="mt-4 border-t border-linea pt-3 dark:border-slate-800">
          <p><span className="text-tinta-2 dark:text-slate-400">{p.creadoPorNombre ?? 'Alguien'} lo mandó a pago el {fecha(p.createdAt)}</span> <Adjuntos lista={p.adjuntos} /></p>
          <Etapas p={p} />
        </div>))}</VentanaOrden>}
      {elegidos.length > 0 && !accion && createPortal(
        <div className="fixed bottom-36 left-1/2 z-40 flex w-[min(calc(100vw-2rem),38rem)] -translate-x-1/2 flex-wrap items-center gap-3 rounded-xl border border-linea bg-white px-4 py-3 shadow-flotante sm:bottom-4 dark:border-slate-700 dark:bg-slate-900" data-testid="barra-pagos">
          <p className="mr-auto text-sm text-tinta dark:text-slate-100"><b className="font-semibold">{cuantos(elegidos.length)}</b> · <span className="tabular-nums">{clp(suma(elegidos))}</span></p>
          {!propios && <Boton variante="fantasma" tamano="sm" onClick={() => setAccion({ tipo: 'devolver', pagos: elegidos })}>Rechazar</Boton>}
          {listosParaSubir ? <Boton variante="primario" tamano="sm" onClick={() => setAccion({ tipo: 'subir', pagos: elegidos })}>Marcar subidos a {bancoPago(elegidos[0].banco)?.banco}</Boton>
            : BANCOS_PAGO.map(b => <Boton key={b.id} variante="secundario" tamano="sm" disabled={cambiando} onClick={() => elegirBanco(elegidos.map(p => p.id), b.id)}>Pagar desde {b.banco}</Boton>)}
        </div>, document.body)}
      {cuentaDe && !cuentaDe.proveedor?.banco && <CuentaModal p={cuentaDe} onCerrar={() => setCuentaDe(null)} onListo={l => { onCambio(l); setCuentaDe(null); }} />}
      {cuentaDe?.proveedor?.banco && <CompletarModal p={cuentaDe} onCerrar={() => setCuentaDe(null)} onListo={l => { onCambio(l); setCuentaDe(null); }} />}
      {accion && <AccionModal {...accion} onCerrar={() => setAccion(null)} onListo={nuevos => {
        onCambio(nuevos); setAccion(null); setMarcados([]); setVentana(null);
        // Subido el último, se sigue en «En proceso de pago», que es donde quedó.
        if (accion.tipo === 'subir' && !nuevos.some(p => p.negocioId === l.negocioId && p.estado === 'POR_REVISAR')) MOVER(l.negocioId, 'proceso');
      }} />}
    </>
  );
}

type OnLeer = (accion: 'leerBanco' | 'revisado' | 'duda') => Promise<unknown>;
const COLOR_BANCO: Record<BancoPago, string> = { security: '#6a2e92', bancoestado: '#ff6b00' };
/** El color del semáforo, más vivo que el de la letra para que se note de lejos (dueño, 30-dic-2026). */
const FONDO: Record<string, string> = { [VERDE]: '#10b981', [AMBAR]: '#f97316', [ROJO]: '#ef4444', [TEAL]: '#14b8a6' };
/** El estado va difuminado a la derecha. El banco elegido, difuminado al fondo y a la izquierda del renglón: su color y su logo. Al cambiar de banco, uno se funde con el otro.
 *  El logo va en su propio espacio, sin texto encima; en pantallas angostas queda solo el color. */
function FondoBanco({ banco, color, casilla }: { banco: BancoPago | null; color: string; casilla: boolean }) {
  return (
    <span aria-hidden className="pointer-events-none absolute -inset-x-4 -inset-y-3.5 -z-10 overflow-hidden rounded-xl">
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

/** Un pago mandado. En la lista es un renglón; con `abierto`, la ventana con todo lo suyo. */
function TarjetaPago({ p, abierto, onAbrir, onCerrar, ocupado, onPrevias, onSubir, onBanco, onAnotar, onVerificar, onElegirCuenta, elegible, elegido, onElegir, onAccion, onCuenta, onRegistrar, onLiberar, lectura, onLeer }: {
  p: PagoVisto; /** Pregunta qué son las transferencias anteriores. */ onPrevias: () => void; /** Abre la ventana para subirlo con el robot. */ onSubir: () => void; lectura: Lectura; onVerificar: () => void; onRegistrar: () => void; onLiberar: () => Promise<boolean>; onLeer: OnLeer; abierto: boolean; onAbrir: () => void; onCerrar: () => void; ocupado: boolean; onBanco: (b: BancoPago) => void; onAnotar: (accion: 'confirmada' | 'autorizar', texto: string) => void; onElegirCuenta: (numero: string) => void; elegible: boolean; elegido: boolean; onElegir: (v: boolean) => void; onAccion: (t: Accion['tipo']) => void; onCuenta: () => void;
}) {
  const mirando = lectura.leyendo, orden = p.avance.ordenes.find(o => o.folio === p.ocFolio);
  const prov = p.proveedor, abierta = p.estado === 'POR_REVISAR' || p.estado === 'SUBIDO', toast = useToast(), propios = subeSoloLosSuyos(useSession().usuario), soloVer = useSoloVer();
  const salio = !!p.visto?.porRegistrar.length, listo = !p.pauta?.paso, s = situacion(p);
  const incompleta = sinDato(p);
  const detalle = !abierta ? [] : [...(incompleta && !s.texto.includes(incompleta) ? [`Falta ${incompleta} del proveedor`] : []), ...(p.pauta?.paso && p.pauta.paso !== 'corroborar' ? p.pauta.motivos : p.pauta?.falta ? motivosPropios(p.pauta.motivos) : []), ...(p.avisoCuenta ? [p.avisoCuenta] : []), ...[avisoParecidas(p.visto?.parecidas ?? [])].filter(x => x != null), ...(p.oc?.avisos ?? []).filter(t => !esSinFactura(t) || !p.revision?.pendientes.length)].map(t => t.replace(/\.$/, ''));
  const llenable = p.estado === 'POR_REVISAR' && p.banco === 'security' && !!prov?.banco && listo && !p.problema && !salio;
  const [liberando, setLiberando] = useState(false), resto = p.estado === 'SUBIDO' && !p.enBanco?.sobra && porCargar(p) > 0 && !!p.enBanco?.filas.length,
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
  if (!abierto) return (
    <Tarjeta>
      <div data-testid={`pago-${p.id}`}>
        {/* Todo el renglón abre la ventana del pago; la casilla queda por encima. */}
        <div className="relative isolate flex items-start gap-3">
          <FondoBanco banco={bancoPago(p.banco)?.id ?? null} color={s.color} casilla={elegible} />
          {elegible && <input type="checkbox" checked={elegido} onChange={e => onElegir(e.target.checked)} aria-label={`Elegir el pago de la OC ${p.ocFolio}`} data-testid={`elegir-${p.id}`} className="relative z-10 mt-1 h-4 w-4 flex-shrink-0 accent-teal-700" />}
          <span className="hidden w-32 flex-shrink-0 pt-0.5 text-[13px] text-tinta-2 @4xl:block dark:text-slate-400">{!p.banco && 'Sin banco'}</span>
          <div className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto] gap-x-6 gap-y-1.5 @2xl:grid-cols-[minmax(0,1fr)_minmax(0,16rem)_9.5rem] @6xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1fr)_9.5rem]">
            <div className="min-w-0">
              <h3 className="text-[15px] font-semibold text-tinta dark:text-slate-50">
                <button type="button" onClick={onAbrir} aria-haspopup="dialog" data-testid={`abrir-${p.id}`} className="break-words text-left after:absolute after:-inset-x-4 after:-inset-y-3.5 after:rounded-xl focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-marca/60">{p.proveedorNombre || 'Proveedor sin nombre'}</button>
              </h3>
              <p className="mt-0.5 text-xs text-tinta-2 dark:text-slate-400">OC {p.ocFolio}{!!p.oc?.facturas.length && ` · Factura ${p.oc.facturas.join(', ')}`}</p>
            </div>
            <p className="hidden min-w-0 text-[13px] text-tinta @6xl:block dark:text-slate-100">Lo mandó {p.creadoPorNombre ?? 'alguien'}<span className="mt-0.5 block text-xs text-tinta-2 dark:text-slate-400">{fecha(p.createdAt)}</span></p>
            <div className="order-last col-span-2 min-w-0 text-[13px] text-tinta @2xl:order-none @2xl:col-span-1 dark:text-slate-100" data-testid={`situacion-${p.id}`}>
              <span className={`font-semibold [&_span]:whitespace-normal [&_span[aria-hidden]]:h-2.5 [&_span[aria-hidden]]:w-2.5 ${LETRA[s.color] ?? ''}`}><Estado color={s.color}>{s.texto}</Estado></span>
              {detalle.length > 0 && <p className="mt-0.5 break-words text-xs text-tinta-2 dark:text-slate-400">{detalle.join(' · ')}</p>}
            </div>
            <div className="text-right">
              <p className="text-lg font-semibold leading-6 tabular-nums text-tinta dark:text-slate-50">{clp(abierta ? falta(p) : p.monto)}</p>
              <p className="text-xs text-tinta-2 dark:text-slate-400">{p.tipo === 'ABONO' ? 'Abono' : 'Pago completo'}</p>
            </div>
          </div>
          <Chevron size={16} stroke={1.75} aria-hidden className="mt-1 flex-shrink-0 text-slate-400" />
        </div>
      </div>
    </Tarjeta>
  );
  const acciones = abierta && !enCurso && !soloVer && (
      <div className="flex w-full flex-wrap items-center justify-end gap-2">
        {(p.estado === 'SUBIDO' || propios) && <Link href={`/compras/${p.negocioId}?fase=compra`} className={`mr-auto text-[13px] ${ENLACE}`}>{p.estado === 'SUBIDO' ? 'Buscar pagos en la licitación' : 'Retirarlo desde la orden'}</Link>}
        {p.pagado === 0 && !propios && <Boton variante="fantasma" tamano="sm" onClick={() => onAccion('devolver')} data-testid={`devolver-${p.id}`}>Rechazar</Boton>}
        {p.liberar && !salio && <Boton variante="fantasma" tamano="sm" onClick={() => setLiberando(true)} data-testid={`liberar-${p.id}`}>Se eliminó en el banco</Boton>}
        {p.estado === 'POR_REVISAR'
          ? listo && !salio && !p.previas.length && <><Boton variante={llenable || faltaLeer(p) ? 'secundario' : 'primario'} tamano="sm" disabled={!!p.problema || !p.banco} onClick={() => onAccion('subir')} data-testid={`subir-${p.id}`}>Marcar subido al banco</Boton>
            {llenable && !faltaLeer(p) && (!conRobot || p.robot?.error) && !dudoso && !p.robot?.partes.some(x => x.estado === 'ENVIADA') && !p.enBanco?.filas.length && <Boton variante={conRobot ? 'secundario' : 'primario'} tamano="sm" onClick={llenarEnSecurity} data-testid={`llenar-${p.id}`}>Llenar en Security</Boton>}
            </>
          : !salio && !propios && <Boton variante="secundario" tamano="sm" disabled={!!p.problema} onClick={() => onAccion('pagado')} data-testid={`pagado-${p.id}`}>Marcar pagado</Boton>}
        {salio && p.visto?.registrable && <Boton variante="primario" tamano="sm" disabled={ocupado || !!p.problema} onClick={onRegistrar} data-testid={`registrar-${p.id}`}>Registrar pago</Boton>}
        {conRobot && <Boton variante="primario" tamano="sm" disabled={ocupado || mirando} onClick={p.previas.length ? onPrevias : onSubir} data-testid={`robot-subir-${p.id}`}>{p.previas.length ? 'Subir a Security' : p.robot?.error || dudoso ? 'Reintentar en Security' : p.enBanco?.filas.length && p.enBanco.falta ? 'Subir el resto' : 'Subir a Security'}</Boton>}
      </div>
  );
  return (
    <>
    <Modal open onClose={onCerrar} size="xl" title={`OC ${p.ocFolio} · ${p.proveedorNombre || 'Proveedor sin nombre'}`} subtitle={[p.codigo, p.proyecto && `Proyecto ${p.proyecto}`, p.oc?.facturas.length && `Factura ${p.oc.facturas.join(', ')}`].filter(Boolean).join(' · ')} footer={acciones}>
      <div className="@container/pagina" data-testid={`ventana-pago-${p.id}`}>
        <div className="flex items-start justify-between gap-6">
          <p className={`min-w-0 text-[13px] font-semibold [&_span]:whitespace-normal [&_span[aria-hidden]]:h-2.5 [&_span[aria-hidden]]:w-2.5 ${LETRA[s.color] ?? ''}`}><Estado color={s.color}>{s.texto}</Estado></p>
          <p className="flex-shrink-0 text-right text-lg font-semibold leading-6 tabular-nums text-tinta dark:text-slate-50">{clp(abierta ? falta(p) : p.monto)}<span className="block text-xs font-normal leading-5 text-tinta-2 dark:text-slate-400">{p.tipo === 'ABONO' ? 'Abono' : 'Pago completo'}</span></p>
        </div>
        {/* En monitores anchos, dos columnas: a la izquierda qué se paga y a quién; a la derecha, lo que va al banco. */}
        <div className="mt-3 border-t border-linea pt-3 @6xl:flex @6xl:gap-8 dark:border-slate-800">
        <div className="@container min-w-0 flex-1">
        {orden && <section className="mb-3 border-b border-linea pb-3 text-[13px] text-tinta dark:border-slate-800 dark:text-slate-200" data-testid={`orden-del-pago-${p.id}`}>
          <h4 className="text-[15px] font-semibold text-tinta dark:text-slate-50">Pagos hechos de la OC {p.ocFolio}</h4>
          <PagosHechos o={orden} />
          {orden.debido != null && <dl className="mt-3 grid grid-cols-3 gap-x-4"><Dato rotulo="Total de la orden">{clp(orden.debido)}</Dato><Dato rotulo="Pagado">{clp(orden.pagado)}</Dato><Dato rotulo="Falta pagar">{clp(orden.falta)}</Dato></dl>}
        </section>}
        <p className="text-xs text-tinta-2 dark:text-slate-400">{p.licitacion}</p>
        <p className="mt-2 text-[13px] text-tinta dark:text-slate-200"><span className="text-tinta-2 dark:text-slate-400">Lo mandó {p.creadoPorNombre ?? 'alguien'} el {fecha(p.createdAt)}</span> <Adjuntos lista={p.adjuntos} /></p>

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

        {leeSecurity(p) && !enCurso && <LecturaSecurity p={p} l={lectura} ocupado={ocupado} onLeer={onLeer} />}
        {p.previas.length > 0 && <Previas p={p} ocupado={ocupado} mirando={mirando} conRobot={!!conRobot} onDecidir={onPrevias} />}
        {(!p.previas.length || !!p.enBanco || salio || !!p.visto?.parecidas.length || !!p.aparte) && <Etapas p={p} />}
        {abierta && !p.problema && !p.previas.length && !((salio || (p.enBanco?.filas.length && !porCargar(p))) && p.estado === 'POR_REVISAR') && (listo || (p.estado === 'SUBIDO' && prov?.banco)) && <DatosBanco p={p} tope={bancoPago(p.banco)?.tope ?? Infinity} onCompletar={soloVer || enCurso || prov?.extranjero ? null : onCuenta} ocupado={ocupado} conRobot={conRobot} mirando={mirando} onLeer={onLeer} />}

        {(p.estado === 'POR_REVISAR' || enCurso || resto) && abierta && p.robot && (enCurso || (p.robot.error && !p.previas.length) || dudoso) && (
          <div className="mt-3 text-[13px]" role="status" data-testid={`robot-${p.id}`}>
            {enCurso ? <span className="inline-flex items-center gap-2 text-tinta dark:text-slate-100"><Loader2 size={16} className="animate-spin text-slate-400" />{p.robot.paso}… Lo pidió {p.robot.por ?? 'alguien'}.</span>
              : <p className={dudoso ? 'text-urgente' : 'text-alerta'}>{p.robot.error ?? 'El robot se cortó a medio enviar. Al reintentar, primero mira en el banco si se cargó.'}</p>}
            {!p.enBanco && p.robot.partes.some(x => x.estado === 'ENVIADA') && <p className="mt-1 text-xs text-tinta-2 dark:text-slate-400">Ya en el banco: {p.robot.partes.filter(x => x.estado === 'ENVIADA').map(x => clp(x.monto)).join(' · ')}.</p>}
          </div>
        )}
        </div>
        </div>

      </div>
    </Modal>
    {liberando && p.liberar && <LiberarModal p={p} ocupado={ocupado} mirando={mirando} onLeer={onLeer} onCerrar={() => setLiberando(false)} onLiberar={onLiberar} />}
    </>
  );
}

/** La transferencia se eliminó en el banco: el pago vuelve a «Por subir». Hasta que una lectura del banco lo confirme, no se puede. */
function LiberarModal({ p, ocupado, mirando, onLeer, onCerrar, onLiberar }: { p: PagoPorHacer; ocupado: boolean; mirando: boolean; onLeer: OnLeer; onCerrar: () => void; onLiberar: () => Promise<boolean> }) {
  const { leer, motivo } = p.liberar!, banco = bancoPago(p.banco)?.banco ?? 'el banco', duda = dudaDe(p), listo = !leer && !motivo;
  const [seguro, setSeguro] = useState(false);
  return (
    <Modal open onClose={() => { if (!ocupado) onCerrar(); }} title="Se eliminó en el banco" subtitle={`OC ${p.ocFolio} · ${p.proveedorNombre ?? 'Proveedor'}`} footer={<>
      <Boton variante="fantasma" onClick={onCerrar} disabled={ocupado}>Cancelar</Boton>
      <Boton variante="primario" disabled={ocupado || mirando || !listo} onClick={async () => { if (await onLiberar()) onCerrar(); }} data-testid="liberar-confirmar">Volver a «Por subir»</Boton>
    </>}>
      <div className="space-y-3 text-[13px] text-tinta dark:text-slate-100">
        <p>El pago vuelve a «Por subir» por {clp(falta(p))} y puedes elegir otro banco.{p.pagado > 0 && ` Los ${clp(p.pagado)} ya pagados no cambian.`}</p>
        {listo ? <p className="font-medium text-exito" data-testid="liberar-listo">Se leyó {banco} y la transferencia ya no está.</p>
          : leer ? <p>Primero hay que leer {banco}, para comprobar que ya no está y no pagarla dos veces.</p>
          : <p className="text-alerta" data-testid="liberar-motivo">{motivo}</p>}
        {!listo && (p.banco === 'security' && p.hayRobot
          ? <Boton variante="secundario" tamano="sm" disabled={ocupado || mirando} onClick={() => onLeer('leerBanco')} data-testid="liberar-leer">{mirando ? <><Loader2 size={16} className="animate-spin" />Leyendo Security…</> : 'Leer Security'}</Boton>
          : p.banco === 'bancoestado' && <p className="text-tinta-2 dark:text-slate-400">Entra a BancoEstado con la extensión: se lee solo, en cerca de un minuto, y esta ventana se pone al día.</p>)}
        {!leer && duda && motivo === duda && <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2"><input type="checkbox" checked={seguro} onChange={e => setSeguro(e.target.checked)} data-testid="liberar-seguro" className="h-4 w-4 flex-shrink-0 accent-teal-700" />Lo miré en el banco y no es de este pago</label>
          {seguro && <Boton variante="secundario" tamano="sm" disabled={ocupado} onClick={() => onLeer('duda')} data-testid="liberar-aclarar">Seguir con mi nombre</Boton>}
        </div>}
      </div>
    </Modal>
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
      {!security && <p className="font-medium">Antes de subirlo a mano, lee {banco}</p>}
      {p.reserva && !p.reserva.mia && <p className="mt-1 text-alerta">{textoReserva(p.reserva)}</p>}
      <p className="mt-1 text-tinta-2 dark:text-slate-400">{security ? `Los datos para copiar aparecen cuando se lee Security, para no pagarlo dos veces.${conRobot ? ' Con «Subir a Security» no los necesitas.' : ''}`
        : `Así se comprueba que nadie lo haya pagado ya ni esté esperando aprobación. ${ultima ? `Se leyó completo por última vez el ${fecha(ultima)} a las ${ultima.slice(11, 16)}.` : 'Todavía no se ha leído completo.'} La lectura vale 1 hora.`}</p>
      {!security && p.banco === 'bancoestado' && <p className="mt-1 text-tinta-2 dark:text-slate-400">Entra a BancoEstado con la extensión: los pagos se leen solos, en cerca de un minuto, y esta lista se pone al día sola.</p>}
      <div className="mt-2 flex flex-wrap items-center gap-3">
        {p.lectura?.aMano && !mirando && <>
          <label className="flex items-center gap-2"><input type="checkbox" checked={seguro} onChange={e => setSeguro(e.target.checked)} data-testid={`seguro-${p.id}`} className="h-4 w-4 flex-shrink-0 accent-teal-700" />No puedo leerlo. Miré en el banco y este pago no está hecho ni esperando aprobación</label>
          {seguro && <Boton variante="secundario" tamano="sm" disabled={ocupado || leyendo} onClick={() => correr('revisado')} data-testid={`revisado-${p.id}`}>Seguir con mi nombre</Boton>}
        </>}
      </div>
    </div>
  );
}

/** Qué está haciendo el robot en Security ahora, o cuándo se leyó. Parte sola al abrir el pago. */
function LecturaSecurity({ p, l, ocupado, onLeer }: { p: PagoPorHacer; l: Lectura; ocupado: boolean; onLeer: OnLeer }) {
  const soloVer = useSoloVer(), ultima = p.lectura?.ultima, fresca = leido(p) && !p.lectura?.revisadoPor;
  if (l.leyendo) return (
    <section className="mt-3 border-t border-linea pt-3 text-[13px] text-tinta dark:border-slate-800 dark:text-slate-200" role="status" data-testid={`leyendo-${p.id}`}>
      <h4 className="flex items-center gap-2 text-[15px] font-semibold text-tinta dark:text-slate-50"><Loader2 size={16} className="animate-spin text-teal-700 dark:text-teal-400" />Leyendo Security</h4>
      <ol className="mt-2 space-y-1">{PASOS_LECTURA.map((t, i) => (
        <li key={t} aria-current={i === l.paso ? 'step' : undefined} className={`flex items-center gap-2 ${i === l.paso ? 'font-medium' : 'text-tinta-2 dark:text-slate-400'}`}>
          <span aria-hidden className="flex h-4 w-4 flex-shrink-0 items-center justify-center">{i < l.paso ? <Check size={14} stroke={2.5} className="text-emerald-600" /> : <span className={`h-1.5 w-1.5 rounded-full ${i === l.paso ? 'bg-teal-700 dark:bg-teal-400' : 'bg-slate-300 dark:bg-slate-600'}`} />}</span>{t}
        </li>))}</ol>
      <p className="mt-2 text-xs text-tinta-2 dark:text-slate-400">Se comprueba qué está pagado y qué espera al administrador. Puedes cerrar la ventana: sigue igual.</p>
    </section>
  );
  return (
    <section className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-linea pt-3 text-[13px] text-tinta dark:border-slate-800 dark:text-slate-200" role="status" data-testid={`lectura-${p.id}`}>
      <div className="min-w-0 flex-1 basis-60">
        {l.error && <p className="break-words text-alerta">{l.error}</p>}
        <p className={fresca ? '' : 'text-tinta-2 dark:text-slate-400'}>{fresca && <Check size={14} stroke={2.5} aria-hidden className="mr-1.5 inline text-emerald-600" />}{ultima ? `${fresca ? 'Security leído' : 'Última lectura de Security:'} ${ultima.slice(0, 10) === hoy() ? 'hoy' : `el ${fecha(ultima)}`} a las ${ultima.slice(11, 16)}` : 'Security todavía no se ha leído completo'}</p>
      </div>
      {!soloVer && <Boton variante={fresca ? 'fantasma' : 'secundario'} tamano="sm" disabled={ocupado} onClick={() => onLeer('leerBanco')} data-testid={`leer-${p.id}`}>{fresca ? 'Leer de nuevo' : 'Leer Security'}</Boton>}
    </section>
  );
}

const FilasPrevias = ({ filas }: { filas: FilaAparte[] }) => <ul className="mt-2 space-y-1.5 text-[13px]">{filas.map(f => (
  <li key={f.numero} className="flex flex-wrap items-baseline gap-x-2">
    <b className="font-semibold tabular-nums text-tinta dark:text-slate-50">{clp(f.monto)}</b>
    <Estado color={f.estado === 'PAGADA' ? VERDE : f.estado === 'NO_ESTA' ? '#64748b' : f.espera === 'pago' ? TEAL : AMBAR}>{textoEstado(f).replace(/^./, c => c.toUpperCase())}</Estado>
    <span className="text-xs text-tinta-2 dark:text-slate-400">{[`${fecha(f.fecha)} ${f.fecha.slice(11, 16)}`.trim(), `N°\u00a0${f.numero}`, f.creadaPor && `la creó ${f.creadaPor}`].filter(Boolean).join(' · ')}</span>
  </li>))}</ul>;
/** La orden ya tenía transferencias sin pagar cuando se mandó este pago. */
function Previas({ p, ocupado, mirando, conRobot, onDecidir }: { p: PagoVisto; /** Está el botón «Subir a Security», que pregunta lo mismo. */ conRobot: boolean; ocupado: boolean; mirando: boolean; onDecidir: () => void }) {
  const soloVer = useSoloVer(), una = p.previas.length === 1;
  return (
    <section className="mt-3 border-t border-linea pt-3 dark:border-slate-800" data-testid={`previas-${p.id}`}>
      <h4 className={`text-[15px] font-semibold ${LETRA[AMBAR]}`}>{una ? 'Hay una transferencia anterior sin pagar' : `Hay ${p.previas.length} transferencias anteriores sin pagar`}</h4>
      <p className="mt-1 text-[13px] text-tinta dark:text-slate-200">{una ? 'Quedó cargada' : 'Quedaron cargadas'} en Security para la OC {p.ocFolio} antes de este pago.</p>
      <FilasPrevias filas={p.previas} />
      <p className="mt-2 text-[13px] text-tinta-2 dark:text-slate-400">{conRobot ? 'Puedes subir este pago igual: aprieta «Subir a Security» y confirma. Ahí también puedes elegir usar lo que ya está.' : 'Puedes usar lo que ya está o subir este pago igual.'} {una ? 'Si no va, avísale al administrador que no la apruebe.' : 'Si no van, avísale al administrador que no las apruebe.'}</p>
      {!soloVer && !conRobot && <Boton variante="secundario" tamano="sm" className="mt-2" disabled={ocupado || mirando} onClick={onDecidir} data-testid={`decidir-${p.id}`}>{mirando ? <><Loader2 size={16} className="animate-spin" />Leyendo Security…</> : leido(p) ? 'Decidir qué hacer' : 'Comprobar o decidir'}</Boton>}
    </section>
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

/** En qué etapa está la plata de este pago: por subir → esperando al administrador → pagado (o rechazado). El título lo dice en una frase; cada transferencia sale una sola vez. */
function Etapas({ p }: { p: PagoPorHacer }) {
  const e = etapasDelPago(p), v = p.visto, b = p.enBanco, abierta = p.estado === 'POR_REVISAR' || p.estado === 'SUBIDO', aviso = avisoParecidas(v?.parecidas ?? []), salio = !!v?.porRegistrar.length, soloVer = useSoloVer();
  const nombre = bancoPago(p.banco)?.banco ?? 'el banco', filas = (l: FilaEtapa[]) => l.map((f, i) => (
    <li key={i} className="flex flex-wrap items-baseline gap-x-2">
      {l.length > 1 && <b className="font-semibold tabular-nums text-tinta dark:text-slate-50">{clp(f.monto)}</b>}
      {f.sinRegistrar && <Estado color={ROJO}>Sin registrar</Estado>}
      <span>{[`${fecha(f.fecha)} ${f.fecha.slice(11, 16)}`.trim(), NOMBRE_BANCO_PAGO[f.banco] ?? f.banco, f.persona, f.numero && `N°\u00a0${f.numero}`, f.cartola && `en movimientos N°\u00a0${f.cartola}`, f.espera && textoEstado({ estado: 'PENDIENTE', espera: f.espera })].filter(Boolean).join(' · ')}</span>
      {f.otroRut && <span className="text-urgente">Fue a otro RUT</span>}
    </li>));
  const porAprobar = e.pendiente.filas.some(f => f.espera === 'aprobacion') && p.banco === 'security', porPagar = e.pendiente.filas.length > 0 && e.pendiente.filas.every(f => f.espera === 'pago');
  const porVer = e.realizado.filas.some(f => !f.enMovimientos) && e.realizado.monto > p.pagado;
  const etapas: { id: string; titulo: string; /** Cuando todo el pago está ahí. */ frase: string; monto: number; color: string; detalle: React.ReactNode }[] = p.estado === 'DEVUELTO'
    ? [{ id: 'rechazado', titulo: 'Rechazado', frase: 'Rechazado', monto: p.monto, color: ROJO, detalle: <><li>Motivo: {p.motivo ?? 'sin motivo'}</li><li>Se le avisó a {p.creadoPorNombre ?? 'quien lo mandó'} para que lo corrija y lo mande de nuevo.</li></> }]
    : [
      { id: 'por-subir', titulo: 'Por subir', frase: 'Falta subirlo al banco', monto: e.porSubir, color: AMBAR, detalle: null },
      { id: 'pendiente', titulo: 'Esperando al administrador', frase: `Subido a ${nombre}, esperando al administrador`, monto: e.pendiente.monto, color: p.sinAparecer ? AMBAR : TEAL, detalle: <>
        <li>{p.sinAparecer ? <span className="text-alerta" data-testid={`sin-aparecer-${p.id}`}>{sinPagarEn(p)}. Revisa si falta cargarlo o si el administrador todavía no lo paga.</span> : porAprobar ? `Falta aprobarlo en ${nombre}, y después pagarlo.` : porPagar ? `Ya está aprobado en ${nombre}: falta que el administrador lo pague.` : `Falta que el administrador lo pague en ${nombre}.`}</li>{filas(e.pendiente.filas)}</> },
      { id: 'realizado', titulo: 'Pagado', frase: 'Pagado', monto: e.realizado.monto, color: VERDE, detalle: <>
        {filas(e.realizado.filas)}
        {e.realizado.sinVer > 0 && <li className="text-alerta">{e.realizado.sinVer < e.realizado.monto ? `${clp(e.realizado.sinVer)} anotados` : 'Anotado'} a mano, sin ver en el banco.</li>}
        {porVer && !salio && <li>Falta que aparezca en los movimientos del banco para registrarlo.</li>}</> },
    ].filter(x => abierta || x.monto > 0);
  const con = etapas.filter(x => x.monto > 0), ultimaCon = etapas.findLastIndex(x => x.monto > 0);
  const leidos = leeSecurity(p) ? [] : [v && v.estado !== 'VISTO' && (v.leido ? `Movimientos de ${p.banco ? nombre : 'los bancos'} leídos hasta el ${fecha(v.leido)} a las ${v.leido.slice(11, 16)}.` : 'Todavía no se leen los movimientos de ese banco.'),
    abierta && b && `Transferencias de ${b.banco === 'bancoestado' ? 'BancoEstado' : 'Security'} vistas el ${fecha(b.at)} a las ${b.at.slice(11, 16)}.`].filter(Boolean);
  return (
    <section className="mt-3 border-t border-linea pt-3 text-[13px] text-tinta dark:border-slate-800 dark:text-slate-200" data-testid={`etapas-${p.id}`}>
      <h4 className="text-[15px] font-semibold text-tinta dark:text-slate-50">{con.length === 1 ? con[0].frase : 'Este pago va por partes'}</h4>
      {etapas.length > 1 && <ol className="mt-3 grid grid-cols-3">
        {etapas.map((x, i) => {
          const hay = x.monto > 0, hecha = !hay && i < ultimaCon, lleno = hay || hecha;   // hecha = el pago ya pasó por aquí
          return (
            <li key={x.id} data-testid={`etapa-${x.id}-${p.id}`} className="relative min-w-0 pr-3">
              {i < etapas.length - 1 && <span aria-hidden className={`absolute left-5 right-1 top-[7px] h-0.5 rounded-full ${i < ultimaCon ? 'bg-emerald-600' : 'bg-slate-200 dark:bg-slate-700'}`} />}
              <span aria-hidden className={`flex h-4 w-4 items-center justify-center rounded-full ${lleno ? 'text-white' : 'border-2 border-slate-300 dark:border-slate-600'}`} style={lleno ? { backgroundColor: hecha ? VERDE : x.color } : undefined}>{(hecha || x.id === 'realizado') && lleno && <Check size={11} stroke={3} />}</span>
              <span className={`mt-1.5 block break-words ${hay ? `font-semibold ${LETRA[x.color]}` : 'text-tinta-2 dark:text-slate-400'}`}>{x.titulo}{hecha && <span className="sr-only">, listo</span>}</span>
              {hay && <span className="block font-semibold tabular-nums text-tinta dark:text-slate-50">{clp(x.monto)}</span>}
            </li>);
        })}
      </ol>}
      {con.filter(x => x.detalle).map(x => <ul key={x.id} className="mt-3 min-w-0 space-y-1 break-words text-[13px] leading-5 text-tinta-2 empty:hidden dark:text-slate-400">
        {con.length > 1 && <li className="font-medium text-tinta dark:text-slate-100">{x.titulo}: <span className="tabular-nums">{clp(x.monto)}</span></li>}{x.detalle}</ul>)}
      {salio && <p className="mt-3 text-tinta-2 dark:text-slate-400">{soloVer ? 'Ya salió del banco y falta registrarlo.' : v!.registrable ? 'Ya salió del banco: regístralo aquí. Hasta entonces no se puede subir ni anotar a mano, para no pagarlo dos veces.'
        : <>Ya salió del banco, pero no calza con lo que falta de esta orden, o es de varias. Revísalo en <Link href={`/compras/${p.negocioId}?fase=compra`} className={ENLACE}>la licitación</Link>, en «Buscar pagos». Hasta entonces no se puede subir ni anotar a mano.</>}</p>}
      {abierta && b && b.sobra > 0 && <p className="mt-3 font-medium text-urgente" role="alert">En el banco hay {clp(b.sobra)} más que este pago. Revisen cuál eliminar antes de firmar.</p>}
      {p.aparte && <div className="mt-3" data-testid={`aparte-${p.id}`}><p className="text-tinta-2 dark:text-slate-400">Otros pagos de esta orden en Security. {p.aparte.porNombre ?? 'Alguien'} confirmó el {fecha(p.aparte.at)} dejarlas y seguir con este:</p><FilasPrevias filas={p.aparte.filas} /></div>}
      {p.estado === 'PAGADO' && b && <DeMasEnCerrado b={b} />}
      {abierta && b?.duda && (dudaDe(p) ? <p className="mt-3 text-alerta">{b.duda}</p> : <p className="mt-3 text-tinta-2 dark:text-slate-400">{b.duda} {p.dudaRevisada!.porNombre ?? 'Alguien'} lo miró el {fecha(p.dudaRevisada!.at)} y no es de este pago.</p>)}
      {aviso && <p className="mt-3 text-alerta">{aviso}</p>}
      {p.subidoAt && p.estado !== 'DEVUELTO' && <p className="mt-3 break-words text-xs text-tinta-2 dark:text-slate-400">Lo subió {p.subidoPorNombre ?? '—'} el {fecha(p.subidoAt)}{e.comentario && `: ${e.comentario}`} <Adjuntos lista={p.subidoAdjuntos} /></p>}
      {p.liberado && <p className="mt-3 break-words text-xs text-tinta-2 dark:text-slate-400">{p.liberado.porNombre ?? 'Alguien'} lo liberó el {fecha(p.liberado.at)} a las {p.liberado.at.slice(11, 16)}: la transferencia ya no estaba en {bancoPago(p.liberado.banco)?.banco ?? 'el banco'}.{p.liberado.texto && ` Antes decía: ${p.liberado.texto}`} <Adjuntos lista={p.liberado.adjuntos} /></p>}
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
  // Con una parte ya cargada se copia solo lo que falta: el monto entero la pagaría dos veces.
  const queda = porCargar(p) || falta(p), cargado = p.estado === 'SUBIDO' && !(p.enBanco?.filas.length && porCargar(p) > 0);
  const b = p.proveedor?.banco, nueva = !!p.banco && p.nuevaEn.includes(p.banco), tramos = p.banco ? tramosEnBanco(queda, p.banco, nueva) : tramosDe(queda, tope);
  const primera = p.banco && avisoPrimera(queda, p.banco, nueva);
  const rut = b?.rutTitular || p.proveedor?.rut || p.proveedorRut;
  const datos = (
    <>
      {primera && <p className="mb-3 text-[13px] text-alerta" data-testid={`primera-${p.id}`}>{primera}</p>}
      {leer ? p.banco && <LeerPrimero p={p} ocupado={ocupado} conRobot={conRobot} mirando={mirando} onLeer={onLeer} /> : <dl className="grid grid-cols-2 gap-x-4 gap-y-3 @2xl:grid-cols-4">
        <div className={tramos.length > 1 ? 'col-span-2 @2xl:col-span-4' : ''}><Dato rotulo="Monto">
          <Copiar valor={String(queda)} texto={clp(queda)} />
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
    </>
  );
  const marco = 'mt-3 border-t border-linea pt-3 dark:border-slate-800';
  // Ya está todo en el banco: los datos quedan plegados, para que nadie lo cargue de nuevo.
  return cargado ? <details className={marco}><summary className={`cursor-pointer rounded text-[13px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-marca/60 ${ENLACE}`}>Datos de la transferencia</summary><div className="mt-3">{datos}</div></details> : <div className={marco}>{datos}</div>;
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
  const avisar = useAlerta(), uno = pagos.length === 1 ? pagos[0] : null;
  const [texto, setTexto] = useState(''), [archivos, setArchivos] = useState<File[]>([]);
  const [monto, setMonto] = useState(uno ? falta(uno).toLocaleString('es-CL') : ''), [dia, setDia] = useState(hoy());
  const [guardando, setGuardando] = useState(false), [error, setError] = useState<string | null>(null);
  const T = {
    subir: { titulo: `Marcar subido a ${bancoPago(pagos[0].banco)?.banco ?? 'el banco'}`, sub: 'El pago ya está cargado en el banco y falta que el administrador lo pague.', rotulo: 'N° de operación o comentario', ejemplo: 'Ej: nómina 4521', boton: 'Marcar subido', listo: 'Subido al banco' },
    devolver: { titulo: pagos.length === 1 ? 'Rechazar el pago' : `Rechazar ${pagos.length} pagos`, sub: 'Al asistente le llega un aviso con el motivo, para que lo corrija y lo mande de nuevo.', rotulo: 'Motivo', ejemplo: 'Ej: falta la cuenta bancaria del proveedor', boton: 'Rechazar', listo: pagos.length === 1 ? 'Pago rechazado' : 'Pagos rechazados' },
    pagado: { titulo: 'Marcar pagado', sub: 'Solo si el administrador ya lo pagó en el banco. Queda registrado como pago de la orden.', rotulo: 'N° de operación o comentario', ejemplo: 'Ej: transferencia 201079782', boton: 'Registrar pago', listo: 'Pago registrado' },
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
      onListo(d.pagos);
      void avisar({ tono: 'exito', titulo: T.listo, mensaje: `${uno ? `OC ${uno.ocFolio} de ${uno.proveedorNombre ?? 'proveedor'}` : cuantos(pagos.length)}, ${clp(tipo === 'pagado' ? Number(monto.replace(/\D/g, '')) : suma(pagos))}.${tipo === 'subir' ? ' Falta que el administrador lo pague: todavía no está pagado.' : ''}` });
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
