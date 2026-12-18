'use client';
// «Contenido de las bases» tal como lo publica Mercado Público: secciones que la API no entrega
// (4 antecedentes, 5 requisitos, 8 garantías, 9 cláusulas). Texto oficial, sin IA. Una sola tarjeta
// con pestañas (skill licitank-ui). Los plazos (3) y los criterios (6) NO van aquí: tienen sus
// propias pestañas Fechas y Criterios en el Resumen (decisión del dueño, 28-oct-2026, para no repetir).
import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { IconFileDescription as FileDescription } from '@tabler/icons-react';
import type { FichaMP } from '@/app/lib/ficha-mp';
import { Pestanas } from '@/app/components/ui/kit/Pestanas';
import { Esqueleto } from '@/app/components/ui/kit/Estructura';
import { EASE_LK } from '@/app/components/ui/kit/movimiento';

const SIN_DATO = /^no hay informaci[oó]n/i;
const CAJA = 'bg-white border border-linea rounded-2xl shadow-tarjeta dark:bg-slate-900 dark:border-slate-800';

type Pestana = 'antecedentes' | 'requisitos' | 'garantias' | 'clausulas';

// Texto oficial tal cual (solo se quita el guion inicial). Lo largo muestra 2 líneas y se abre al tocarlo.
function Punto({ texto }: { texto: string }) {
  const [abierto, setAbierto] = useState(false);
  const t = texto.replace(/^\s*-\s*/, '');
  const largo = t.length > 160;
  return (
    <li className="py-1.5 first:pt-0 last:pb-0 text-[14px] leading-relaxed text-slate-700 dark:text-slate-300 break-words">
      <p className={largo && !abierto ? 'line-clamp-2' : 'whitespace-pre-line'}>{t}</p>
      {largo && <button type="button" onClick={() => setAbierto(a => !a)} aria-expanded={abierto} className="text-[13px] font-medium text-marca hover:text-marca-fuerte">{abierto ? 'Ver menos' : 'Ver completo'}</button>}
    </li>
  );
}

function Lista({ items }: { items: string[] }) {
  if (!items.length) return null;
  return <ul className="divide-y divide-slate-100 dark:divide-slate-800">{items.map((t, i) => <Punto key={i} texto={t} />)}</ul>;
}

function Grupo({ titulo, cantidad, children }: { titulo: string; cantidad?: number; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-1 gap-2 py-4 first:pt-0 last:pb-0 @xl:grid-cols-[150px_1fr] @xl:gap-6">
      <p className="text-[13px] font-semibold text-tinta dark:text-slate-100">{titulo}{cantidad !== undefined && <span className="ml-1.5 font-medium tabular-nums text-tinta-3">{cantidad}</span>}</p>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

// Mercado Público repite casi todo para persona natural y jurídica: lo común se muestra una sola vez.
function separar(natural: string[], juridica: string[]) {
  const clave = (t: string) => t.replace(/^\s*-\s*/, '').trim().toLowerCase();
  const n = new Set(natural.map(clave)), j = new Set(juridica.map(clave));
  return { ambas: natural.filter(t => j.has(clave(t))), natural: natural.filter(t => !j.has(clave(t))), juridica: juridica.filter(t => !n.has(clave(t))) };
}

export function FichaMPBases({ codigo }: { codigo: string }) {
  const [ficha, setFicha] = useState<FichaMP | null>(null);
  const [estado, setEstado] = useState<'cargando' | 'ok' | 'error'>('cargando');
  const [pestana, setPestana] = useState<Pestana | null>(null);

  useEffect(() => {
    let vivo = true;
    setEstado('cargando');
    fetch(`/api/ficha-mp/${encodeURIComponent(codigo)}`)
      .then(r => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then(j => { if (vivo) { setFicha(j.ficha); setEstado('ok'); } })
      .catch(() => { if (vivo) setEstado('error'); });
    return () => { vivo = false; };
  }, [codigo]);

  if (estado === 'cargando') {
    return (
      <div className={`${CAJA} p-5 space-y-3`} aria-label="Leyendo las bases publicadas en Mercado Público">
        <Esqueleto className="h-5 w-48" /><Esqueleto className="h-8 w-full max-w-lg" /><Esqueleto className="h-16 w-full" />
      </div>
    );
  }
  if (estado === 'error' || !ficha) return null; // si MP no responde, el resto del Resumen sigue igual

  const { antecedentes: ant, requisitosAdjudicado: req } = ficha;
  const conDato = (a: string[]) => a.filter(x => !SIN_DATO.test(x));
  const nAnt = ant.administrativos.length + ant.tecnicos.length + ant.economicos.length;
  const hayReq = req.personaNatural.length + req.personaJuridica.length + req.documentosNatural.length + req.documentosJuridica.length > 0;

  const opciones = ([
    nAnt > 0 && { valor: 'antecedentes', etiqueta: 'Antecedentes', contador: nAnt },
    hayReq && { valor: 'requisitos', etiqueta: 'Requisitos' },
    ficha.garantias && { valor: 'garantias', etiqueta: 'Garantías' },
    ficha.requerimientos.length > 0 && { valor: 'clausulas', etiqueta: 'Cláusulas', contador: ficha.requerimientos.length },
  ].filter(Boolean)) as { valor: Pestana; etiqueta: string; contador?: number }[];

  if (!opciones.length) return null;
  const inhab = separar(conDato(req.personaNatural), conDato(req.personaJuridica));
  const docs = separar(req.documentosNatural, req.documentosJuridica);
  const activa = pestana && opciones.some(o => o.valor === pestana) ? pestana : opciones[0].valor;

  return (
    <section className={`${CAJA} @container p-5`}>
      <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
        <div className="flex items-center gap-2.5">
          <span className="w-7 h-7 rounded-lg bg-slate-100 text-slate-500 flex items-center justify-center dark:bg-slate-800 dark:text-slate-400"><FileDescription size={16} /></span>
          <div>
            <h3 className="text-[15px] font-semibold text-tinta dark:text-slate-100 leading-tight">Bases de la licitación</h3>
            <p className="text-xs text-tinta-2 dark:text-slate-400">Texto oficial de la ficha de Mercado Público</p>
          </div>
        </div>
        <div className="max-w-full overflow-x-auto">
          <Pestanas id="bases-mp" valor={activa} onCambio={setPestana} opciones={opciones} />
        </div>
      </div>

      <AnimatePresence mode="wait" initial={false}>
        <motion.div key={activa} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }}
          transition={{ duration: 0.18, ease: EASE_LK }}>
          {activa === 'antecedentes' && (
            <div className="divide-y divide-linea dark:divide-slate-800">
              {([['Administrativos', ant.administrativos], ['Técnicos', ant.tecnicos], ['Económicos', ant.economicos]] as Array<[string, string[]]>)
                .filter(([, l]) => l.length > 0).map(([t, l]) => <Grupo key={t} titulo={t} cantidad={l.length}><Lista items={l} /></Grupo>)}
            </div>
          )}

          {activa === 'requisitos' && (
            <div className="divide-y divide-linea dark:divide-slate-800">
              {([['No pueden ofertar quienes…', inhab.ambas], ['Solo persona natural', inhab.natural], ['Solo persona jurídica', inhab.juridica],
                ['Documentos que piden', docs.ambas], ['Documentos: persona natural', docs.natural], ['Documentos: persona jurídica', docs.juridica]] as Array<[string, string[]]>)
                .filter(([, l]) => l.length > 0).map(([t, l]) => <Grupo key={t} titulo={t} cantidad={l.length}><Lista items={l} /></Grupo>)}
            </div>
          )}

          {activa === 'garantias' && (
            <p className={`text-[13px] leading-relaxed whitespace-pre-line max-w-prose ${SIN_DATO.test(ficha.garantias) ? 'text-slate-400' : 'text-tinta-2 dark:text-slate-300'}`}>{ficha.garantias}</p>
          )}

          {activa === 'clausulas' && (
            <div className="grid md:grid-cols-2 gap-x-6 gap-y-4">
              {ficha.requerimientos.map(r => (
                <div key={r.titulo} className="min-w-0">
                  <p className="text-[13px] font-semibold text-tinta dark:text-slate-100">{r.titulo}</p>
                  <p className="mt-0.5 text-xs text-tinta-2 dark:text-slate-400 leading-relaxed whitespace-pre-line">{r.descripcion}</p>
                </div>
              ))}
            </div>
          )}
        </motion.div>
      </AnimatePresence>
    </section>
  );
}
