'use client';

// COMPLETAR DATOS DE PROVEEDORES — propone lo que LICITANK ya sabe (transferencias hechas, cotizaciones leídas y su última factura) y la persona acepta.
// Solo llena vacíos o relleno («xxxxxx»): el servidor vuelve a armar la propuesta y no pisa nada (completar-proveedores.ts).
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { IconArrowLeft as ArrowLeft, IconLoader2 as Loader2, IconSearch as Search } from '@tabler/icons-react';
import { AppLayout } from '@/app/components/AppLayout';
import { useSession } from '@/app/lib/session-context';
import { useToast } from '@/app/components/ui/toast';
import { Banner } from '@/app/components/ui/Banner';
import { Select } from '@/app/components/ui/Select';
import { Boton } from '@/app/components/ui/kit/Boton';
import { Encabezado, Esqueleto, Vacio } from '@/app/components/ui/kit/Estructura';
import { Pestanas } from '@/app/components/ui/kit/Pestanas';
import { Estado } from '@/app/components/ui/kit/Tarjeta';
import { FacturaVisor } from '@/app/negocios/[id]/FacturaVisor';
import { BANCOS_CHILE, bancoPago, TIPOS_CUENTA } from '@/app/lib/compras-solicitud-pago-core';
import { CAMPOS_CONTACTO, type Aceptado, type CampoContacto, type OpcionCuenta, type Propuesta } from '@/app/lib/completar-proveedores-core';

type Vista = 'pagadas' | 'cotizacion' | 'contacto' | 'pedir';
/** Lo elegido en una fila. Contacto: '' = no guardar ese dato. */
interface Eleccion { numero?: string; banco?: string; tipo?: string; contacto?: Partial<Record<CampoContacto, string>> }

const QUE_ES: Record<Vista, string> = {
  pagadas: 'Cuentas a las que ya les transferimos desde Security o BancoEstado. Marca las que quieras guardar en la ficha.',
  cotizacion: 'Nunca les hemos transferido: la cuenta sale de su cotización. Ábrela, compara el número y guarda de a una.',
  contacto: 'Datos que vienen en su cotización o en su última factura. Desmarca lo que no sirva.',
  pedir: 'No tienen cuenta y no la encontramos en transferencias ni en cotizaciones. Hay que pedírsela; primero van aquellos a los que les compramos hace menos.',
};
const ENLACE = 'font-medium text-teal-700 hover:text-teal-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-marca/60 rounded dark:text-teal-400';
const CASILLA = 'h-4 w-4 flex-shrink-0 accent-teal-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-marca/60';
const fecha = (f: string | null) => f ? new Date(`${f}T12:00:00`).toLocaleDateString('es-CL', { day: 'numeric', month: 'short', year: 'numeric' }) : 'sin compras';
const plano = (s: string | null) => (s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[.\-]/g, '');
const de = (v: Vista) => (p: Propuesta) => v === 'pagadas' ? !!p.cuentas[0]?.delBanco : v === 'cotizacion' ? p.cuentas.length > 0 && !p.cuentas[0].delBanco : v === 'contacto' ? Object.keys(p.contacto).length > 0 : p.porPedir;
const contactoInicial = (p: Propuesta) => Object.fromEntries(CAMPOS_CONTACTO.flatMap(({ campo }) => { const o = p.contacto[campo]?.find(x => !x.dudoso); return o ? [[campo, o.valor]] : []; }));

export default function CompletarProveedoresPage() {
  const { usuario, cargando: cargandoSesion } = useSession();
  const router = useRouter();
  const toast = useToast();
  const [propuestas, setPropuestas] = useState<Propuesta[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [vista, setVista] = useState<Vista>('pagadas');
  const [sinLeer, setSinLeer] = useState(0);
  const [viendo, setViendo] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [marcados, setMarcados] = useState<Set<number>>(new Set());
  const [eleccion, setEleccion] = useState<Record<number, Eleccion>>({});
  const [guardando, setGuardando] = useState<number | 'varios' | null>(null);
  const [problemas, setProblemas] = useState<{ id: number; nombre: string; motivo: string }[]>([]);

  const cargar = useCallback(async () => {
    try {
      const res = await fetch('/api/compras/proveedores/completar');
      const d = await res.json();
      if (!res.ok || !d.success) throw new Error(d.error || 'No se pudo cargar.');
      setPropuestas(d.propuestas); setSinLeer(d.facturasSinLeer); setError(null);
    } catch (e) { setError(e instanceof Error ? e.message : 'No se pudo cargar.'); }
  }, []);
  useEffect(() => { if (usuario) void (async () => { await cargar(); })(); }, [usuario, cargar]);

  const cuantos = useMemo(() => Object.fromEntries((['pagadas', 'cotizacion', 'contacto', 'pedir'] as Vista[]).map(v => [v, (propuestas ?? []).filter(de(v)).length])) as Record<Vista, number>, [propuestas]);
  const lista = useMemo(() => {
    const t = plano(q.trim());
    return (propuestas ?? []).filter(de(vista)).filter(p => !t || plano(p.nombre).includes(t) || plano(p.rut).includes(t));
  }, [propuestas, vista, q]);

  const elegir = (id: number, x: Eleccion) => setEleccion(m => ({ ...m, [id]: { ...m[id], ...x } }));
  const cuentaElegida = (p: Propuesta): OpcionCuenta | undefined => p.cuentas.length === 1 ? p.cuentas[0] : p.cuentas.find(c => c.cuenta.numero === eleccion[p.id]?.numero);
  const contactoElegido = (p: Propuesta) => Object.fromEntries(Object.entries({ ...contactoInicial(p), ...eleccion[p.id]?.contacto }).filter(([, v]) => v));
  /** Se puede marcar: hay una cuenta elegida, o al menos un dato de contacto. */
  const sePuede = (p: Propuesta) => vista === 'contacto' ? Object.keys(contactoElegido(p)).length > 0 : !!cuentaElegida(p);
  // «Marcar todas» deja afuera las que tienen algo que mirar.
  const paraTodas = lista.filter(p => sePuede(p) && (vista !== 'pagadas' || !p.avisos.length));
  const elegidos = lista.filter(p => marcados.has(p.id) && sePuede(p));
  const todas = paraTodas.length > 0 && paraTodas.every(p => marcados.has(p.id));
  const marcar = (ids: number[], si: boolean) => setMarcados(m => { const n = new Set(m); for (const id of ids) if (si) n.add(id); else n.delete(id); return n; });

  const guardar = async (filas: Propuesta[], cual: number | 'varios') => {
    const aceptados = filas.map((p): Aceptado => {
      const e = eleccion[p.id], c = cuentaElegida(p);
      return vista === 'contacto' ? { id: p.id, contacto: contactoElegido(p) } : { id: p.id, numero: c?.cuenta.numero, banco: e?.banco, tipo: e?.tipo };
    });
    setGuardando(cual); setProblemas([]);
    try {
      const res = await fetch('/api/compras/proveedores/completar', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ aceptados }) });
      const d = await res.json();
      if (!res.ok || !d.success) throw new Error(d.error || 'No se pudo guardar.');
      setPropuestas(d.propuestas); setSinLeer(d.facturasSinLeer); setProblemas(d.problemas); marcar(filas.map(p => p.id), false);
      const n = vista === 'contacto' ? d.contactos : d.cuentas;
      if (n) toast.success(vista === 'contacto' ? `${n} ${n === 1 ? 'contacto guardado' : 'contactos guardados'}` : `${n} ${n === 1 ? 'cuenta guardada' : 'cuentas guardadas'}`, 'Quedó en la ficha y en el historial.');
    } catch (e) { toast.error('No se pudo guardar', e instanceof Error ? e.message : 'Inténtalo de nuevo.'); }
    finally { setGuardando(null); }
  };

  if (!cargandoSesion && usuario?.rol === 'externo') return null;
  const ocupado = guardando !== null;

  return (
    <AppLayout breadcrumb={[{ label: 'Proveedores', href: '/compras/proveedores' }, { label: 'Completar datos' }]}>
      <div className="@container w-full p-4 sm:p-6">
        <Encabezado titulo="Completar datos de proveedores" descripcion="Solo se llenan los espacios vacíos y nada se guarda sin que lo aceptes. Queda en LICITANK: Obuma no recibe cuentas bancarias."
          acciones={<Boton onClick={() => router.push('/compras/proveedores')} icono={<ArrowLeft size={16} stroke={1.75} />}>Volver</Boton>} />

        {error ? <Banner variante="error" accion={{ label: 'Reintentar', onClick: () => void cargar() }}>{error}</Banner>
          : !propuestas ? <div className="space-y-3"><Esqueleto className="h-9 w-full max-w-xl" />{[1, 2, 3, 4, 5].map(i => <Esqueleto key={i} className="h-16 rounded-xl" />)}</div>
          : <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="max-w-full overflow-x-auto [&_button]:whitespace-nowrap">
                <Pestanas id="completar" valor={vista} onCambio={v => { setVista(v); setMarcados(new Set()); setProblemas([]); }} opciones={[
                  { valor: 'pagadas', etiqueta: 'Ya les pagamos', contador: cuantos.pagadas }, { valor: 'cotizacion', etiqueta: 'En su cotización', contador: cuantos.cotizacion },
                  { valor: 'contacto', etiqueta: 'Contacto', contador: cuantos.contacto }, { valor: 'pedir', etiqueta: 'Por pedir', contador: cuantos.pedir }]} />
              </div>
              <div className="relative w-full @xl:w-60">
                <Search size={16} stroke={1.75} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input value={q} onChange={e => setQ(e.target.value)} placeholder="Buscar nombre o RUT…" aria-label="Buscar proveedor"
                  className="h-9 w-full rounded-lg border border-linea bg-white pl-9 pr-3 text-[13px] text-tinta outline-none placeholder:text-tinta-3 focus-visible:ring-2 focus-visible:ring-marca/60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100" />
              </div>
            </div>
            <p className="text-[13px] text-tinta-2 dark:text-slate-400">{QUE_ES[vista]}</p>

            {problemas.length > 0 && <Banner variante="warning"><p className="font-medium">No se guardó todo:</p><ul>{problemas.map((x, i) => <li key={i}>{x.nombre}: {x.motivo}</li>)}</ul></Banner>}

            {vista === 'contacto' && sinLeer > 0 && <Banner variante="info" accion={{ label: 'Reintentar', onClick: () => void cargar() }}>{sinLeer === 1 ? 'Faltó leer 1 factura.' : `Faltó leer ${sinLeer} facturas.`}</Banner>}

            {lista.length === 0 ? <Vacio titulo={q ? 'Ningún proveedor calza con la búsqueda' : 'No queda nada por revisar aquí'} accion={q ? <Boton onClick={() => setQ('')}>Quitar la búsqueda</Boton> : undefined} />
              : <div className="rounded-xl border border-linea bg-white shadow-tarjeta dark:border-slate-800 dark:bg-slate-900">
                {(vista === 'pagadas' || vista === 'contacto') && (
                  <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-3 rounded-t-xl border-b border-linea bg-white px-4 py-3 dark:border-slate-800 dark:bg-slate-900">
                    <label className="flex items-center gap-3 text-[13px] text-tinta dark:text-slate-100">
                      <input type="checkbox" className={CASILLA} checked={todas} disabled={!paraTodas.length || ocupado} onChange={e => marcar(paraTodas.map(p => p.id), e.target.checked)} data-testid="marcar-todas" />
                      Marcar {paraTodas.length === lista.length ? 'todos' : `los ${paraTodas.length} listos`}
                    </label>
                    <Boton variante="primario" disabled={!elegidos.length || ocupado} onClick={() => void guardar(elegidos, 'varios')} data-testid="guardar-marcados"
                      icono={guardando === 'varios' ? <Loader2 size={16} className="animate-spin" /> : undefined}>
                      {guardando === 'varios' ? 'Guardando…' : elegidos.length ? `Guardar ${elegidos.length}` : 'Guardar'}
                    </Boton>
                  </div>
                )}
                <ul className="divide-y divide-linea dark:divide-slate-800">
                  {lista.map(p => (
                    <li key={p.id} className="flex items-start gap-3 px-4 py-3" data-testid={`fila-${p.id}`}>
                      {(vista === 'pagadas' || vista === 'contacto') && (
                        <input type="checkbox" className={`mt-0.5 ${CASILLA}`} aria-label={`Marcar ${p.nombre}`} checked={marcados.has(p.id) && sePuede(p)} disabled={!sePuede(p) || ocupado} onChange={e => marcar([p.id], e.target.checked)} />
                      )}
                      <div className="grid min-w-0 flex-1 gap-x-6 gap-y-2 @3xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
                        <div className="min-w-0">
                          <p className="break-words text-[13px] font-medium text-tinta dark:text-slate-100">{p.nombre}</p>
                          <p className="text-xs tabular-nums text-tinta-2 dark:text-slate-400">{p.rut ?? 'Sin RUT'} · {p.compras ? `última compra ${fecha(p.ultimaCompra)}` : 'sin compras en Obuma'}</p>
                        </div>
                        {vista === 'pedir' ? <DatosParaPedir p={p} />
                          : vista === 'contacto' ? <FilaContacto p={p} onVerFactura={setViendo} elegido={{ ...contactoInicial(p), ...eleccion[p.id]?.contacto }} ocupado={ocupado} onCambio={(c, v) => elegir(p.id, { contacto: { ...eleccion[p.id]?.contacto, [c]: v } })} />
                          : <FilaCuenta p={p} elegida={cuentaElegida(p)} e={eleccion[p.id]} ocupado={ocupado} guardando={guardando === p.id} onCambio={x => { elegir(p.id, x); if (x.numero) marcar([p.id], true); }}
                            onGuardar={vista === 'cotizacion' ? () => void guardar([p], p.id) : undefined} />}
                      </div>
                    </li>
                  ))}
                </ul>
              </div>}
          </div>}
      </div>
      {viendo && <FacturaVisor negocioId={0} urlDatos={`/api/compras/facturas-recibidas/visor?id=${encodeURIComponent(viendo)}`} onCerrar={() => setViendo(null)} />}
    </AppLayout>
  );
}

function FilaCuenta({ p, elegida, e, ocupado, guardando, onCambio, onGuardar }: {
  p: Propuesta; elegida?: OpcionCuenta; e?: Eleccion; ocupado: boolean; guardando: boolean; onCambio: (x: Eleccion) => void;
  /** Solo en las de cotización: se guardan de a una. */
  onGuardar?: () => void;
}) {
  const falta = onGuardar && elegida && ((!elegida.cuenta.banco && !e?.banco) || (!elegida.cuenta.tipo && !e?.tipo));
  return (
    <div className="min-w-0 space-y-2">
      {p.cuentas.length > 1 && <p className="text-xs text-alerta">Le hemos pagado a {p.cuentas.length} cuentas: elige cuál va en la ficha.</p>}
      {p.cuentas.map(o => (
        <label key={o.cuenta.numero} className="flex items-start gap-2">
          {p.cuentas.length > 1 && <input type="radio" name={`cuenta-${p.id}`} className={`mt-0.5 ${CASILLA}`} checked={elegida === o} disabled={ocupado} onChange={() => onCambio({ numero: o.cuenta.numero, banco: undefined, tipo: undefined })} />}
          <span className="min-w-0">
            <span className="block break-words text-[13px] text-tinta dark:text-slate-100"><span className="font-semibold tabular-nums">{o.cuenta.numero}</span> · {[o.cuenta.banco || 'banco sin reconocer', o.cuenta.tipo || 'sin tipo de cuenta'].join(' · ')}</span>
            <span className="block break-words text-xs text-tinta-2 dark:text-slate-400">
              {o.delBanco ? `Última transferencia desde ${bancoPago(o.delBanco)?.banco ?? o.delBanco}: ${fecha(o.fecha)}`
                : <>A nombre de {o.cuenta.titular}, RUT {o.cuenta.rutTitular} · {o.url ? <a href={o.url} target="_blank" rel="noopener noreferrer" className={ENLACE}>Ver cotización</a> : o.documento}</>}
            </span>
          </span>
        </label>
      ))}
      {p.avisos.map(a => <p key={a} className="text-xs text-alerta"><Estado color="#d97706"><span className="whitespace-normal">{a}</span></Estado></p>)}
      {elegida && (!elegida.cuenta.banco || !elegida.cuenta.tipo) && (
        <div className="flex flex-wrap gap-2">
          {!elegida.cuenta.banco && <Select value={e?.banco} onChange={banco => onCambio({ banco })} placeholder="Elige el banco" disabled={ocupado} options={BANCOS_CHILE.map(b => ({ value: b, label: b }))} />}
          {!elegida.cuenta.tipo && <Select value={e?.tipo} onChange={tipo => onCambio({ tipo })} placeholder={onGuardar ? 'Elige el tipo' : 'Tipo (opcional)'} disabled={ocupado} options={TIPOS_CUENTA.map(t => ({ value: t, label: t }))} />}
        </div>
      )}
      {onGuardar && <Boton tamano="sm" onClick={onGuardar} disabled={ocupado || !!falta} icono={guardando ? <Loader2 size={16} className="animate-spin" /> : undefined}>{guardando ? 'Guardando…' : 'La comparé, guardar'}</Boton>}
    </div>
  );
}

function FilaContacto({ p, elegido, ocupado, onCambio, onVerFactura }: { p: Propuesta; onVerFactura: (dteId: string) => void; elegido: Partial<Record<CampoContacto, string>>; ocupado: boolean; onCambio: (c: CampoContacto, v: string) => void }) {
  return (
    <div className="min-w-0 space-y-1.5">
      {CAMPOS_CONTACTO.map(({ campo, rotulo }) => p.contacto[campo]?.map(o => (
        <div key={campo + o.valor} className="flex flex-wrap items-start gap-x-2 text-[13px]">
          <label className="flex min-w-0 items-start gap-2 text-tinta dark:text-slate-100">
            <input type="checkbox" className={`mt-0.5 ${CASILLA}`} checked={elegido[campo] === o.valor} disabled={ocupado} onChange={e => onCambio(campo, e.target.checked ? o.valor : '')} />
            <span className="min-w-0 break-words"><span className="text-tinta-2 dark:text-slate-400">{rotulo}:</span> {o.valor}
              {(o.dudoso || p.relleno[campo]) && <span className="block text-xs text-tinta-2 dark:text-slate-400">{o.dudoso && <span className="text-alerta">Parece de su contador o de facturación. </span>}{p.relleno[campo] && `Hoy dice «${p.relleno[campo]}».`}</span>}</span>
          </label>
          {o.dteId && <button type="button" onClick={() => onVerFactura(o.dteId!)} className={`ml-6 flex-shrink-0 text-xs leading-5 @3xl:ml-0 ${ENLACE}`} aria-label={`Ver la factura de ${p.nombre} con su ${rotulo.toLowerCase()}`}>Factura, {fecha(o.fecha)}</button>}
          {o.url && <a href={o.url} target="_blank" rel="noopener noreferrer" className={`ml-6 flex-shrink-0 text-xs leading-5 @3xl:ml-0 ${ENLACE}`} aria-label={`Ver la cotización de ${p.nombre} con su ${rotulo.toLowerCase()}`}>Cotización, {fecha(o.fecha)}</a>}
        </div>
      )))}
    </div>
  );
}

function DatosParaPedir({ p }: { p: Propuesta }) {
  if (!p.correo && !p.telefono) return <p className="text-xs text-tinta-2 dark:text-slate-400">Sin correo ni teléfono en la ficha.</p>;
  return <p className="min-w-0 break-words text-[13px] text-tinta dark:text-slate-100">{[p.correo, p.telefono].filter(Boolean).join(' · ')}</p>;
}
