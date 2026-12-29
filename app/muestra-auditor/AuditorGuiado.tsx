'use client';

// Maqueta del Auditor guiado (ver [id]/page.tsx). Todo vive en memoria: al recargar vuelve a empezar.
import { useMemo, useState } from 'react';
import { IconArrowRight, IconBuilding, IconCheck, IconChevronDown, IconFiles, IconRefresh } from '@tabler/icons-react';
import { AppLayout } from '@/app/components/AppLayout';
import { Boton } from '@/app/components/ui/kit/Boton';
import { Estado } from '@/app/components/ui/kit/Tarjeta';
import { Pestanas } from '@/app/components/ui/kit/Pestanas';
import { Vacio } from '@/app/components/ui/kit/Estructura';

interface Oferta { a: string; prov: string; precio: number; detalle: string; archivo?: string }
interface Ficha { a: string; modelo: string; r: string; m: string }
interface Producto {
  k: string; linea?: number; nombre: string; cantidad: number; unidad: string; a: string | null; prov: string | null; precio: number | null;
  seguro: boolean; motivo: string; grupo: string | null; ofertas: Oferta[]; fichas: Ficha[]; alt: { prov: string; precio: number } | null;
}
interface Archivo { a: string; nombre: string; tipo: string; prov: string; vigente: boolean; productos: number }
interface PreguntaGrupo { id: string; titulo: string; ayuda: string; si: string; no: string }
interface LineaOferta { n: number; nombre: string; ofertamos: boolean }
export interface DatosMuestra {
  codigo: string; nombre: string; productos: Producto[]; archivos: Archivo[]; preguntas: PreguntaGrupo[]; lineas: LineaOferta[]; avisos: string[];
  empresa: { sugerida: string; porque: string; cita: string; ojo?: string };
}

type Paso = 'empresa' | 'dudas' | 'productos' | 'aprobar';
type Respuesta = 'si' | 'no';
type Situacion = 'listo' | 'duda' | 'pendiente';
interface Eleccion { prov: string; precio: number }
interface Fila { p: Producto; grupo: string | null; situacion: Situacion; eleccion: Eleccion | null }

const clp = (n: number) => '$' + new Intl.NumberFormat('es-CL', { maximumFractionDigits: 0 }).format(n);
const SITUACION: Record<Situacion, { texto: string; color: string }> = {
  listo: { texto: 'Listo', color: '#15803d' },
  duda: { texto: 'Con duda', color: '#b45309' },
  pendiente: { texto: 'Falta cotizar o ficha', color: '#dc2626' },
};
const TARJETA = 'rounded-xl border border-linea bg-white shadow-tarjeta dark:border-slate-800 dark:bg-slate-900';
const FOCO = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-marca/60';

export function MuestraAuditor({ datos }: { datos: DatosMuestra }) {
  const [paso, setPaso] = useState<Paso>('empresa');
  const [empresa, setEmpresa] = useState<string | null>(null);
  const [respuestas, setRespuestas] = useState<Record<string, Respuesta>>({}); // por producto
  const [manual, setManual] = useState<Record<string, Oferta>>({});
  const [enCosteo, setEnCosteo] = useState<string[]>([]);
  const [enviado, setEnviado] = useState(false);
  const [lineas, setLineas] = useState<number[]>(() => datos.lineas.filter(l => l.ofertamos).map(l => l.n));


  const filas = useMemo<Fila[]>(() => datos.productos.filter(p => !p.linea || lineas.includes(p.linea)).map(p => {
    const { grupo } = p;
    const r = respuestas[p.k];
    let eleccion: Eleccion | null = p.prov && p.precio ? { prov: p.prov, precio: p.precio } : null;
    let situacion: Situacion = grupo ? 'duda' : eleccion ? 'listo' : 'pendiente';
    if (grupo && r === 'si') {
      eleccion ??= p.alt;
      situacion = eleccion ? 'listo' : 'pendiente';
    } else if (grupo === 'caro' && r === 'no') {
      eleccion = p.ofertas[0];
      situacion = 'listo';
    } else if (r === 'no') situacion = 'pendiente';
    if (manual[p.k]) { eleccion = manual[p.k]; situacion = 'listo'; }
    return { p, grupo, situacion, eleccion };
  }), [datos.productos, lineas, respuestas, manual]);

  const listos = filas.filter(f => f.situacion === 'listo');
  const conDuda = filas.filter(f => f.situacion === 'duda');
  const pendientes = filas.filter(f => f.situacion === 'pendiente');
  const total = (l: Fila[]) => l.reduce((s, f) => s + (f.eleccion ? f.eleccion.precio * f.p.cantidad : 0), 0);
  const costeo = filas.filter(f => enCosteo.includes(f.p.k));
  const porPasar = listos.filter(f => !enCosteo.includes(f.p.k));

  // Un cambio después de pasar al costeo saca el producto de ahí: hay que volver a pasarlo.
  const sacar = (ks: string[]) => { setEnCosteo(a => a.filter(k => !ks.includes(k))); setEnviado(false); };
  const responder = (ks: string[], r: Respuesta | null) => {
    setRespuestas(a => { const n = { ...a }; for (const k of ks) { if (r) n[k] = r; else delete n[k]; } return n; });
    setManual(a => { const n = { ...a }; for (const k of ks) delete n[k]; return n; });
    sacar(ks);
  };

  const PASOS: { id: Paso; nombre: string; detalle: string; hecho: boolean }[] = [
    { id: 'empresa', nombre: 'Empresa', detalle: empresa ?? 'Por confirmar', hecho: !!empresa },
    { id: 'dudas', nombre: 'Dudas', detalle: conDuda.length ? `${conDuda.length} productos` : 'Todas respondidas', hecho: !conDuda.length },
    { id: 'productos', nombre: 'Costeo', detalle: enCosteo.length ? `${enCosteo.length} en el costeo` : `${listos.length} listos`, hecho: enCosteo.length > 0 && !porPasar.length },
    { id: 'aprobar', nombre: 'Aprobación', detalle: enviado ? 'Enviada' : 'Sin enviar', hecho: enviado },
  ];

  const reiniciar = () => { setPaso('empresa'); setEmpresa(null); setRespuestas({}); setManual({}); setEnCosteo([]); setEnviado(false); setLineas(datos.lineas.filter(l => l.ofertamos).map(l => l.n)); };

  return (
    <AppLayout>
      <div className="@container mx-auto max-w-5xl px-4 py-5">
        <header className="rounded-xl bg-teal-800 px-5 py-4 text-white">
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-[13px] text-teal-50">
            <span className="font-mono">{datos.codigo}</span>
            <span>Muestra: nada de lo que toques se guarda</span>
          </div>
          <h1 className="mt-1 text-[22px] font-semibold leading-tight tracking-tight">{datos.nombre}</h1>
          <p className="mt-1.5 text-sm text-teal-50">
            {datos.archivos.length} archivos leídos. {filas.length} productos por ofertar{datos.lineas.length > 0 && ` en ${lineas.length} ${lineas.length === 1 ? 'línea' : 'líneas'}`}. {listos.length} {listos.length === 1 ? 'está listo' : 'están listos'} para el costeo.
          </p>
        </header>

        <nav aria-label="Pasos" className={`mt-3 grid grid-cols-2 overflow-hidden @2xl:grid-cols-4 ${TARJETA}`}>
          {PASOS.map((x, i) => (
            <button key={x.id} type="button" onClick={() => setPaso(x.id)} aria-current={paso === x.id ? 'step' : undefined}
              className={`flex items-center gap-2.5 px-4 py-3 text-left transition-colors ${FOCO} focus-visible:ring-inset ${paso === x.id ? 'bg-marca-suave dark:bg-slate-800' : 'hover:bg-slate-50 dark:hover:bg-slate-800/60'}`}>
              <span className={`w-4 shrink-0 text-sm font-semibold tabular-nums ${x.hecho ? 'text-exito' : paso === x.id ? 'text-marca' : 'text-tinta-2 dark:text-slate-400'}`}>
                {x.hecho ? <IconCheck size={16} stroke={2.25} aria-label="Hecho" /> : i + 1}
              </span>
              <span className="min-w-0">
                <span className="block text-sm font-semibold text-tinta dark:text-slate-100">{x.nombre}</span>
                <span className="block truncate text-xs text-tinta-2 dark:text-slate-400">{x.detalle}</span>
              </span>
            </button>
          ))}
        </nav>

        <div className="mt-6">
          {paso === 'empresa' && <PasoEmpresa empresa={empresa} onElegir={e => { setEmpresa(e); setPaso('dudas'); }} datos={datos} lineas={lineas}
            onLinea={n => { setLineas(a => a.includes(n) ? a.filter(x => x !== n) : [...a, n]); setEnviado(false); }} />}

          {paso === 'dudas' && (
            <section>
              <Titulo titulo={conDuda.length ? 'Responde solo lo que tiene duda' : 'No quedan dudas'}
                texto="Las dudas iguales vienen juntas. Una respuesta vale para todo el grupo, y puedes cambiar un producto por separado." />
              <div className="space-y-3">
                {datos.preguntas.filter(q => filas.some(f => f.grupo === q.id)).map(q => (
                  <GrupoDuda key={q.id} q={q} filas={filas.filter(f => f.grupo === q.id)} respuestas={respuestas} onResponder={responder} />
                ))}
              </div>
              <Pie texto={conDuda.length ? `Puedes seguir y dejar ${conDuda.length} productos para después.` : 'Todo respondido.'}>
                <Boton variante="primario" onClick={() => setPaso('productos')}>Ver el costeo <IconArrowRight size={16} stroke={1.75} /></Boton>
              </Pie>
            </section>
          )}

          {paso === 'productos' && (
            <section>
              <Titulo titulo="Productos y precios" texto="Todos los precios son netos. Toca un producto para ver las otras ofertas y sus fichas." />
              <Tabla filas={filas} enCosteo={enCosteo} onElegir={(k, o) => { setManual(a => ({ ...a, [k]: o })); sacar([k]); }} />
              <Pie texto={!empresa ? 'Primero confirma la empresa.'
                : porPasar.length ? `${porPasar.length} listos por ${clp(total(porPasar))} neto. Los que tienen duda se quedan aquí.`
                  : `${enCosteo.length} productos en el costeo por ${clp(total(costeo))} neto.`}>
                {!empresa ? <Boton variante="primario" onClick={() => setPaso('empresa')}>Confirmar empresa</Boton>
                  : porPasar.length ? <Boton variante="primario" onClick={() => { setEnCosteo(listos.map(f => f.p.k)); setEnviado(false); }}>Pasar {porPasar.length} al costeo</Boton>
                    : <Boton variante="primario" onClick={() => setPaso('aprobar')}>Ir a aprobación <IconArrowRight size={16} stroke={1.75} /></Boton>}
              </Pie>
            </section>
          )}

          {paso === 'aprobar' && (
            <section>
              <Titulo titulo={enviado ? 'Enviada a aprobación' : 'Revisa y envía'} texto="Quien aprueba ve este mismo resumen y decide con un clic." />
              {!costeo.length ? (
                <Vacio titulo="Todavía no hay productos en el costeo" texto="Pasa los que están listos y vuelve aquí."
                  accion={<Boton onClick={() => setPaso('productos')}>Ir al costeo</Boton>} />
              ) : (
                <>
                  <dl className={`divide-y divide-linea dark:divide-slate-800 ${TARJETA}`}>
                    <Linea rotulo="Empresa que postula">{empresa}</Linea>
                    <Linea rotulo="Productos en el costeo">{costeo.length} de {filas.length}</Linea>
                    <Linea rotulo="Costo neto de los productos">{clp(total(costeo))}</Linea>
                    <Linea rotulo="Aceptados por una persona">{costeo.filter(f => f.grupo || manual[f.p.k]).length} productos</Linea>
                    <Linea rotulo="Quedan fuera">
                      {conDuda.length + pendientes.length + porPasar.length === 0 ? 'Ninguno'
                        : [conDuda.length && `${conDuda.length} con duda`, pendientes.length && `${pendientes.length} por cotizar o con ficha pendiente`, porPasar.length && `${porPasar.length} listos sin pasar`].filter(Boolean).join(' · ')}
                    </Linea>
                  </dl>
                  <p className="mt-2 text-[13px] text-tinta-2 dark:text-slate-400">El flete no está sumado: se cotiza aparte.</p>
                  <Pie texto={enviado ? 'En la muestra no se avisó a nadie.' : costeo.length < filas.length ? 'Faltan productos: quien aprueba lo verá.' : 'Está completa.'}>
                    {enviado ? <Boton icono={<IconRefresh size={16} stroke={1.75} />} onClick={reiniciar}>Empezar de nuevo</Boton>
                      : <Boton variante="primario" onClick={() => setEnviado(true)}>Enviar a aprobación</Boton>}
                  </Pie>
                </>
              )}
            </section>
          )}
        </div>
      </div>
    </AppLayout>
  );
}

function Titulo({ titulo, texto }: { titulo: string; texto: string }) {
  return (
    <div className="mb-3">
      <h2 className="text-[15px] font-semibold text-tinta dark:text-slate-100">{titulo}</h2>
      <p className="mt-0.5 text-[13px] text-tinta-2 dark:text-slate-400">{texto}</p>
    </div>
  );
}

/** Barra fija con el único botón principal del paso. */
function Pie({ texto, children }: { texto: string; children: React.ReactNode }) {
  return (
    <div className="sticky bottom-3 z-10 mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-linea bg-white py-3 pl-4 pr-16 shadow-flotante lg:pr-4 dark:border-slate-700 dark:bg-slate-900">
      <p className="text-sm text-tinta dark:text-slate-100">{texto}</p>
      {children}
    </div>
  );
}

function Linea({ rotulo, children }: { rotulo: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-0.5 px-4 py-3">
      <dt className="text-[13px] text-tinta-2 dark:text-slate-400">{rotulo}</dt>
      <dd className="text-sm font-semibold tabular-nums text-tinta dark:text-slate-100">{children}</dd>
    </div>
  );
}

const EMPRESAS = ['Comercial MP', 'Inversiones Claro'];

function PasoEmpresa({ empresa, onElegir, datos, lineas, onLinea }: {
  empresa: string | null; onElegir: (e: string) => void; datos: DatosMuestra; lineas: number[]; onLinea: (n: number) => void;
}) {
  const [ver, setVer] = useState(false);
  const { archivos, empresa: sug } = datos;
  const otra = EMPRESAS.find(e => e !== sug.sugerida) ?? EMPRESAS[0];
  return (
    <section>
      <Titulo titulo="¿Con qué empresa postulamos?" texto="La sugerencia sale de los criterios de evaluación de las bases." />
      <div className={`p-5 ${TARJETA}`}>
        <div className="flex items-start gap-3">
          <IconBuilding size={18} stroke={1.75} className="mt-1 shrink-0 text-slate-400" />
          <div className="min-w-0">
            <p className="text-[13px] text-tinta-2 dark:text-slate-400">Sugerida</p>
            <p className="text-xl font-semibold tracking-tight text-tinta dark:text-slate-50">{sug.sugerida}</p>
            <p className="mt-2 text-sm text-tinta dark:text-slate-200">{sug.porque}</p>
            <p className="mt-1 text-xs text-tinta-2 dark:text-slate-400">Cita · {sug.cita}</p>
            {sug.ojo && (
              <p className="mt-3 text-sm text-tinta dark:text-slate-200">
                <Estado color="#b45309"><span className="font-semibold">Revisa esto antes</span></Estado>
                <span className="block">{sug.ojo}</span>
              </p>
            )}
          </div>
        </div>
        <div className="mt-5 flex flex-wrap justify-end gap-2 border-t border-linea pt-4 dark:border-slate-800">
          <Boton onClick={() => onElegir(otra)}>Usar {otra}</Boton>
          <Boton variante="primario" onClick={() => onElegir(sug.sugerida)}>Confirmar {sug.sugerida}</Boton>
        </div>
        {empresa && <p className="mt-3 text-right text-[13px] text-tinta-2 dark:text-slate-400">Elegiste {empresa}. Puedes cambiarla.</p>}
      </div>

      {datos.avisos.length > 0 && (
        <div className={`mt-4 px-5 py-4 ${TARJETA}`}>
          <h3 className="text-[15px] font-semibold text-tinta dark:text-slate-100">Revisa antes de ofertar</h3>
          <ul className="mt-2 space-y-2 text-sm text-tinta dark:text-slate-200">
            {datos.avisos.map(a => <li key={a} className="flex gap-2"><span aria-hidden className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-alerta" />{a}</li>)}
          </ul>
        </div>
      )}

      {datos.lineas.length > 0 && (
        <div className={`mt-4 ${TARJETA}`}>
          <div className="px-5 pb-3 pt-4">
            <h3 className="text-[15px] font-semibold text-tinta dark:text-slate-100">Líneas que se ofertan</h3>
            <p className="mt-0.5 text-[13px] text-tinta-2 dark:text-slate-400">Marcadas como las dejó el equipo. Aquí puedes probar otra combinación.</p>
          </div>
          <ul className="divide-y divide-linea border-t border-linea dark:divide-slate-800 dark:border-slate-800">
            {datos.lineas.map(l => (
              <li key={l.n}>
                <label className="flex cursor-pointer items-center gap-3 px-5 py-3 text-sm text-tinta dark:text-slate-100">
                  <input type="checkbox" checked={lineas.includes(l.n)} onChange={() => onLinea(l.n)} className={`h-4 w-4 shrink-0 accent-teal-700 ${FOCO}`} />
                  <span className="min-w-0"><span className="font-semibold">Línea {l.n}</span>
                    <span className="block text-[13px] text-tinta-2 dark:text-slate-400">{l.nombre} · {datos.productos.filter(p => p.linea === l.n).length} productos</span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className={`mt-4 ${TARJETA}`}>
        <button type="button" onClick={() => setVer(v => !v)} aria-expanded={ver} className={`flex w-full items-center gap-3 rounded-xl px-5 py-3.5 text-left ${FOCO}`}>
          <IconFiles size={18} stroke={1.75} className="shrink-0 text-slate-400" />
          <span className="min-w-0 flex-1 text-sm text-tinta dark:text-slate-100">
            <span className="font-semibold">{archivos.length} archivos leídos</span>
            <span className="block text-[13px] text-tinta-2 dark:text-slate-400">Se subieron juntos y sin elegir producto. {archivos.filter(a => !a.productos).length} no calzaron con ninguno.</span>
          </span>
          <Flecha abierta={ver} />
        </button>
        {ver && (
          <ul className="max-h-96 divide-y divide-linea overflow-y-auto border-t border-linea dark:divide-slate-800 dark:border-slate-800">
            {[...archivos].sort((a, b) => a.productos - b.productos).map(a => (
              <li key={a.a} className="flex items-baseline justify-between gap-4 px-5 py-2 text-[13px]">
                <span className="min-w-0 break-words text-tinta dark:text-slate-200">{a.nombre}
                  <span className="block text-xs text-tinta-2 dark:text-slate-400">{TIPO[a.tipo] ?? 'Archivo'}{a.prov && ` · ${a.prov}`}{!a.vigente && ' · hay una versión más nueva'}</span>
                </span>
                <span className="shrink-0 tabular-nums text-tinta-2 dark:text-slate-400">{a.productos ? `${a.productos} ${a.productos === 1 ? 'producto' : 'productos'}` : 'Sin producto'}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

const TIPO: Record<string, string> = { C: 'Cotización', F: 'Ficha técnica', CF: 'Cotización y ficha', W: 'Página web' };

function Flecha({ abierta }: { abierta: boolean }) {
  return <IconChevronDown size={16} stroke={1.75} aria-hidden className={`shrink-0 text-slate-400 transition-transform duration-150 ${abierta ? 'rotate-180' : ''}`} />;
}

function GrupoDuda({ q, filas, respuestas, onResponder }: {
  q: PreguntaGrupo; filas: Fila[]; respuestas: Record<string, Respuesta>; onResponder: (ks: string[], r: Respuesta | null) => void;
}) {
  const [abierto, setAbierto] = useState(false);
  const ks = filas.map(f => f.p.k);
  const faltan = filas.filter(f => f.situacion === 'duda').length;
  const si = ks.filter(k => respuestas[k] === 'si').length;
  const no = ks.filter(k => respuestas[k] === 'no').length;
  return (
    <article className={TARJETA}>
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3 px-5 py-4">
        <div className="min-w-0 flex-1 basis-72">
          <h3 className="text-[15px] font-semibold text-tinta dark:text-slate-100">{q.titulo}</h3>
          <p className="mt-0.5 text-[13px] text-tinta-2 dark:text-slate-400">{q.ayuda}</p>
          <button type="button" onClick={() => setAbierto(v => !v)} aria-expanded={abierto}
            className={`mt-2 inline-flex items-center gap-1 rounded text-[13px] font-medium text-marca hover:underline dark:text-teal-400 ${FOCO}`}>
            {abierto ? 'Ocultar productos' : `Ver ${filas.length} productos`} <Flecha abierta={abierto} />
          </button>
        </div>
        {faltan ? (
          <div className="flex flex-wrap gap-2">
            <Boton onClick={() => onResponder(ks, 'no')}>{q.no}</Boton>
            <Boton onClick={() => onResponder(ks, 'si')} className="border-marca text-marca dark:text-teal-400">{q.si}</Boton>
          </div>
        ) : (
          <div className="flex items-center gap-3 text-[13px] text-tinta dark:text-slate-200">
            <Estado color="#15803d">{no === 0 ? q.si : si === 0 ? q.no : `${q.si}: ${si} · ${q.no}: ${no}`}</Estado>
            <Boton tamano="sm" variante="fantasma" onClick={() => onResponder(ks, null)}>Cambiar</Boton>
          </div>
        )}
      </div>
      {abierto && (
        <ul className="divide-y divide-linea border-t border-linea dark:divide-slate-800 dark:border-slate-800">
          {filas.map(({ p, situacion }) => {
            const r = respuestas[p.k];
            const barata = q.id === 'caro' ? p.ofertas[0] : null;
            return (
              <li key={p.k} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 px-5 py-3">
                <div className="min-w-0 flex-1 basis-72 text-[13px]">
                  <p className="font-medium text-tinta dark:text-slate-100">{p.nombre}</p>
                  <p className="mt-0.5 tabular-nums text-tinta-2 dark:text-slate-400">
                    {barata && p.prov && p.precio ? `Con ficha: ${p.prov} ${clp(p.precio)}. Más barata: ${barata.prov} ${clp(barata.precio)}. Diferencia: ${clp((p.precio - barata.precio) * p.cantidad)} en total.`
                      : p.prov && p.precio ? `${p.motivo}. ${p.prov}, ${clp(p.precio)}`
                        : `${p.motivo}. ${p.alt ? `Alternativa: ${p.alt.prov}, ${clp(p.alt.precio)}` : 'No hay alternativa con precio'}`}
                  </p>
                </div>
                <div className="flex gap-1.5" role="group" aria-label={`Respuesta para ${p.nombre}`}>
                  {(['no', 'si'] as const).map(v => (
                    <button key={v} type="button" aria-pressed={r === v} onClick={() => onResponder([p.k], r === v ? null : v)}
                      className={`h-8 rounded-lg border px-3 text-[13px] font-medium ${FOCO} ${r === v && situacion !== 'duda' ? 'border-marca bg-marca-suave text-marca dark:bg-slate-800 dark:text-teal-400' : 'border-linea text-tinta-2 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'}`}>
                      {v === 'si' ? 'Sí' : 'No'}
                    </button>
                  ))}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </article>
  );
}

const FICHA: Record<string, { texto: string; color: string }> = {
  SI: { texto: 'Cumple', color: '#15803d' }, NO: { texto: 'No cumple', color: '#dc2626' }, DUDA: { texto: 'Con duda', color: '#b45309' },
};

function Tabla({ filas, enCosteo, onElegir }: { filas: Fila[]; enCosteo: string[]; onElegir: (k: string, o: Oferta) => void }) {
  const [filtro, setFiltro] = useState<'todos' | Situacion>('todos');
  const [abierto, setAbierto] = useState<string | null>(null);
  const cuenta = (s: Situacion) => filas.filter(f => f.situacion === s).length;
  const vis = filtro === 'todos' ? filas : filas.filter(f => f.situacion === filtro);
  return (
    <>
      <div className="mb-3 overflow-x-auto pb-0.5">
        <Pestanas id="muestra-productos" valor={filtro} onCambio={setFiltro} opciones={[
          { valor: 'todos', etiqueta: 'Todos', contador: filas.length }, { valor: 'listo', etiqueta: 'Listos', contador: cuenta('listo') },
          { valor: 'duda', etiqueta: 'Con duda', contador: cuenta('duda') }, { valor: 'pendiente', etiqueta: 'Pendientes', contador: cuenta('pendiente') },
        ]} />
      </div>
      {!vis.length ? <Vacio titulo="No hay productos aquí" accion={<Boton onClick={() => setFiltro('todos')}>Ver todos</Boton>} /> : (
        <ul className={`divide-y divide-linea dark:divide-slate-800 ${TARJETA}`}>
          {vis.map(({ p, situacion, eleccion }) => {
            const abre = abierto === p.k;
            const pasado = enCosteo.includes(p.k);
            return (
              <li key={p.k}>
                <button type="button" onClick={() => setAbierto(abre ? null : p.k)} aria-expanded={abre}
                  className={`flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-slate-50 dark:hover:bg-slate-800/60 ${FOCO} focus-visible:ring-inset`}>
                  <span className="grid min-w-0 flex-1 gap-x-4 gap-y-1 @2xl:grid-cols-[minmax(0,1fr)_10rem_7.5rem_9.5rem] @2xl:items-center">
                    <span className="min-w-0 text-[13px] font-medium text-tinta dark:text-slate-100">{p.nombre}
                      <span className="block text-xs font-normal tabular-nums text-tinta-2 dark:text-slate-400">{new Intl.NumberFormat('es-CL').format(p.cantidad)} {/^[\p{L}]/u.test(p.unidad) ? p.unidad : '(unidad sin leer)'}{p.linea && ` · Línea ${p.linea}`}</span>
                    </span>
                    <span className="flex flex-wrap items-baseline gap-x-3 @2xl:contents">
                    <span className="min-w-0 truncate text-[13px] text-tinta-2 dark:text-slate-300">{eleccion?.prov ?? 'Sin proveedor'}</span>
                    <span className="text-[13px] font-semibold tabular-nums text-tinta @2xl:text-right dark:text-slate-100">{eleccion ? clp(eleccion.precio) : '—'}</span>
                    <span className="text-[13px] text-tinta dark:text-slate-200"><Estado color={SITUACION[situacion].color}>{pasado ? 'En el costeo' : SITUACION[situacion].texto}</Estado></span>
                    </span>
                  </span>
                  <Flecha abierta={abre} />
                </button>
                {abre && (
                  <div className="grid gap-6 border-t border-linea px-4 py-4 text-[13px] @2xl:grid-cols-2 dark:border-slate-800">
                    <div>
                      <h4 className="text-[11px] text-tinta-2 dark:text-slate-400">Ofertas vigentes, precio neto por unidad</h4>
                      {!p.ofertas.length && <p className="mt-1.5 text-tinta-2 dark:text-slate-400">Nadie cotizó este producto exacto.</p>}
                      <ul className="mt-1.5 space-y-2">
                        {p.ofertas.map((o, i) => {
                          const elegida = eleccion?.prov === o.prov && Math.abs(eleccion.precio - o.precio) <= 1;
                          return (
                            <li key={o.a + i} className="flex items-start justify-between gap-3">
                              <span className="min-w-0 text-tinta dark:text-slate-200">{o.prov} <span className="font-semibold tabular-nums">{clp(o.precio)}</span>
                                <span className="block break-words text-xs text-tinta-2 dark:text-slate-400">{o.detalle}</span>
                              </span>
                              {elegida ? <span className="shrink-0 leading-8"><Estado color="#0f766e">Elegida</Estado></span>
                                : <Boton tamano="sm" onClick={() => onElegir(p.k, o)}>Elegir</Boton>}
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                    <div>
                      <h4 className="text-[11px] text-tinta-2 dark:text-slate-400">Fichas técnicas contra las bases</h4>
                      {!p.fichas.length && <p className="mt-1.5 text-tinta-2 dark:text-slate-400">No llegó ninguna ficha.</p>}
                      <ul className="mt-1.5 space-y-2">
                        {p.fichas.map((f, i) => (
                          <li key={f.a + i} className="text-tinta dark:text-slate-200">
                            <Estado color={FICHA[f.r]?.color ?? '#64748b'}>{FICHA[f.r]?.texto ?? f.r}</Estado>
                            <span className="block break-words text-tinta-2 dark:text-slate-400">{f.modelo}{f.m && `: ${f.m}`}</span>
                          </li>
                        ))}
                      </ul>
                      {p.motivo && <p className="mt-3 border-t border-linea pt-3 text-tinta dark:border-slate-800 dark:text-slate-200"><span className="font-semibold">Duda:</span> {p.motivo}</p>}
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
