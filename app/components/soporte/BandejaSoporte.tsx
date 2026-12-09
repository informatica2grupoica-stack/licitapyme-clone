'use client';

// Soporte técnico dentro de la app. Dos caras de la misma pantalla:
//   · modo «usuario» (/soporte): mis tickets, y —si soy admin de mi empresa— los de mi empresa; abrir uno nuevo; conversar.
//   · modo «equipo»  (/admin/soporte): todos los tickets de todas las empresas; responder, notas internas, estado, prioridad y asignación.
// Lo que cada cual puede ver y hacer lo decide el servidor (app/lib/soporte.ts); aquí solo se dibuja.
import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { IconLifebuoy as Lifebuoy, IconPlus as Plus } from '@tabler/icons-react';
import { useSession } from '@/app/lib/session-context';
import { useToast } from '@/app/components/ui/toast';
import { Boton } from '@/app/components/ui/kit/Boton';
import { Pestanas } from '@/app/components/ui/kit/Pestanas';
import { Estado } from '@/app/components/ui/kit/Tarjeta';
import { Esqueleto, Vacio } from '@/app/components/ui/kit/Estructura';
import { Conversacion, CAMPO, type MensajeTicket } from './Conversacion';

type Modo = 'usuario' | 'equipo';
interface Ticket {
  id: number; cliente_id: number; contacto_nombre: string | null; contacto_email: string; categoria: string; asunto: string; estado: string; prioridad: string;
  asignado_a: number | null; origen: string; ultimo_mensaje_de: string; creado_en: string; actualizado_en: string; empresa?: string | null;
}

export const CATEGORIAS: Record<string, string> = { acceso: 'No puedo entrar', error: 'Algo falla', duda: 'Una duda de uso', mejora: 'Una mejora', facturacion: 'Plan o facturación', otro: 'Otro' };
const ESTADOS: Record<string, { texto: string; color: string }> = {
  abierto: { texto: 'Recibido', color: '#dc2626' }, en_curso: { texto: 'En curso', color: '#d97706' }, esperando_cliente: { texto: 'Esperando respuesta del cliente', color: '#0d9488' },
  resuelto: { texto: 'Resuelto', color: '#16a34a' }, cerrado: { texto: 'Cerrado', color: '#64748b' },
};
const fecha = (s: string) => new Date(s).toLocaleString('es-CL', { dateStyle: 'short', timeStyle: 'short' });
const SUPERFICIE = 'rounded-xl border border-linea bg-white shadow-tarjeta dark:bg-slate-900 dark:border-slate-800';

export function BandejaSoporte({ modo }: { modo: Modo }) {
  const { usuario } = useSession();
  const toast = useToast();
  const params = useSearchParams();
  const equipo = modo === 'equipo';
  // La sesión se conoce solo en el navegador: sin esperar al montaje, el servidor y el navegador dibujarían pestañas distintas (error de hidratación).
  const [montado, setMontado] = useState(false);
  useEffect(() => setMontado(true), []);
  const esAdminEmpresa = montado && !equipo && usuario?.rol === 'admin';

  const [vista, setVista] = useState<'mios' | 'empresa'>('mios');
  const [filtro, setFiltro] = useState<'abiertos' | 'cerrados' | 'todos'>('abiertos');
  const [busqueda, setBusqueda] = useState('');
  const [tickets, setTickets] = useState<Ticket[] | null>(null);
  const [empresas, setEmpresas] = useState<Array<{ id: number; nombre: string; abiertos: number }>>([]);
  const [empresa, setEmpresa] = useState(0);
  const [sel, setSel] = useState<number | null>(Number(params.get('ticket')) || null);
  const [nuevo, setNuevo] = useState(false);

  const alcance = equipo ? 'todos' : vista;
  const cargar = useCallback(async () => {
    const q = new URLSearchParams({ alcance });
    if (filtro !== 'todos') q.set('estado', filtro);
    if (busqueda.trim()) q.set('q', busqueda.trim());
    if (equipo && empresa) q.set('cliente', String(empresa));
    try {
      const d = await fetch(`/api/soporte/tickets?${q}`).then(r => r.json());
      setTickets(d.success ? d.tickets : []);
      if (d.empresas) setEmpresas(d.empresas);
    } catch { setTickets([]); }
  }, [alcance, filtro, busqueda, equipo, empresa]);
  useEffect(() => { const t = setTimeout(cargar, busqueda ? 250 : 0); return () => clearTimeout(t); }, [cargar, busqueda]);

  return (
    <div className="@container p-4 sm:p-6 lg:p-8 max-w-6xl">
      <header className="flex flex-wrap items-end justify-between gap-4 pb-5">
        <div>
          <h1 className="text-[22px] leading-tight font-semibold tracking-tight text-tinta dark:text-slate-50">{equipo ? 'Soporte técnico' : 'Soporte'}</h1>
          <p className="mt-1 max-w-2xl text-sm text-tinta-2 dark:text-slate-400">
            {equipo ? 'Consultas de soporte de los clientes, separadas por empresa. Los errores de la plataforma están en «Errores reportados».' : 'Cuéntanos qué te pasa y te respondemos aquí mismo. Verás la conversación completa y te avisamos por correo.'}
          </p>
        </div>
        {!equipo && <Boton variante="primario" icono={<Plus size={16} stroke={1.75} />} onClick={() => { setNuevo(true); setSel(null); }}>Nuevo ticket</Boton>}
      </header>

      <div className="mb-4 flex flex-wrap items-center gap-3">
        {esAdminEmpresa && <Pestanas id="soporte-vista" valor={vista} onCambio={v => { setVista(v); setSel(null); }} opciones={[{ valor: 'mios', etiqueta: 'Mis tickets' }, { valor: 'empresa', etiqueta: 'De mi empresa' }]} />}
        {equipo && (
          <select aria-label="Empresa" value={empresa} onChange={e => { setEmpresa(Number(e.target.value)); setSel(null); }} className={`${CAMPO} !w-auto`}>
            <option value={0}>Todas las empresas</option>
            {empresas.map(e => <option key={e.id} value={e.id}>{e.nombre}{e.abiertos ? ` (${e.abiertos} abiertos)` : ''}</option>)}
          </select>
        )}
        <Pestanas id="soporte-filtro" valor={filtro} onCambio={setFiltro} opciones={[{ valor: 'abiertos', etiqueta: 'Abiertos' }, { valor: 'cerrados', etiqueta: 'Cerrados' }, { valor: 'todos', etiqueta: 'Todos' }]} />
        <input value={busqueda} onChange={e => setBusqueda(e.target.value)} placeholder={equipo ? 'Buscar por asunto, persona o N.º' : 'Buscar por asunto o N.º'} aria-label="Buscar tickets" className={`${CAMPO} max-w-xs`} />
      </div>

      <div className="grid gap-4 @4xl:grid-cols-[minmax(0,22rem)_1fr]">
        <section aria-label="Tickets" className="space-y-2">
          {tickets === null ? [1, 2, 3].map(i => <Esqueleto key={i} className="h-[72px] rounded-xl" />)
            : tickets.length === 0 ? (
              <Vacio icono={<Lifebuoy size={28} stroke={1.75} />} titulo={filtro === 'abiertos' ? 'No hay tickets abiertos' : 'No hay tickets aquí'}
                texto={equipo ? undefined : 'Si algo falla o tienes una duda, abre un ticket.'} />
            ) : tickets.map(t => {
              const e = ESTADOS[t.estado] || ESTADOS.abierto;
              const pendiente = equipo ? t.ultimo_mensaje_de === 'cliente' && !['resuelto', 'cerrado'].includes(t.estado) : t.ultimo_mensaje_de === 'soporte' && !['resuelto', 'cerrado'].includes(t.estado);
              return (
                <button key={t.id} onClick={() => { setSel(t.id); setNuevo(false); }} aria-current={sel === t.id}
                  className={`${SUPERFICIE} w-full px-4 py-3 text-left transition-shadow hover:shadow-tarjeta-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-marca/60 ${sel === t.id ? 'ring-2 ring-marca/50' : ''}`}>
                  <p className="mb-1 flex items-center justify-between gap-2 text-xs text-tinta-2 dark:text-slate-400">
                    <span className="font-medium text-tinta dark:text-slate-200"><Estado color={e.color}>{e.texto}</Estado></span>
                    <span className="tabular-nums">#{t.id} · {fecha(t.actualizado_en)}</span>
                  </p>
                  <p className="truncate text-[14px] font-semibold text-tinta dark:text-slate-100">{t.asunto}</p>
                  <p className="mt-0.5 truncate text-xs text-tinta-2 dark:text-slate-400">
                    {equipo ? `${t.empresa || 'Sin cuenta conocida'} · ${t.contacto_nombre || t.contacto_email}${t.origen === 'publico' ? ' · sin sesión' : ''}` : (CATEGORIAS[t.categoria] || t.categoria)}
                    {pendiente && <span className="ml-2 font-semibold text-marca">{equipo ? 'Falta responder' : 'Te respondieron'}</span>}
                    {t.prioridad === 'alta' && <span className="ml-2 font-semibold text-urgente">Prioridad alta</span>}
                  </p>
                </button>
              );
            })}
        </section>

        <section aria-label="Detalle" className="min-w-0">
          {nuevo ? <NuevoTicket onCreado={id => { setNuevo(false); setSel(id); setVista('mios'); setFiltro('abiertos'); cargar(); toast.success('Ticket enviado', 'Te avisamos por correo cuando respondamos.'); }} onCancelar={() => setNuevo(false)} />
            : sel ? <Detalle key={sel} id={sel} equipo={equipo} yo={usuario?.id ?? 0} onCambio={cargar} />
            : <div className={`${SUPERFICIE} grid min-h-[200px] place-items-center p-8 text-center text-sm text-tinta-2 dark:text-slate-400`}>Elige un ticket para ver la conversación.</div>}
        </section>
      </div>
    </div>
  );
}

function NuevoTicket({ onCreado, onCancelar }: { onCreado: (id: number) => void; onCancelar: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({ categoria: 'duda', asunto: '', mensaje: '' });
  const [enviando, setEnviando] = useState(false);
  const enviar = async (e: React.FormEvent) => {
    e.preventDefault(); setEnviando(true);
    try {
      const r = await fetch('/api/soporte/tickets', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...f, url: document.referrer ? undefined : window.location.pathname }) });
      const d = await r.json();
      if (!r.ok) { toast.error('No se pudo enviar', d.error); return; }
      onCreado(d.id);
    } catch { toast.error('No se pudo enviar', 'Revisa tu conexión e intenta de nuevo.'); } finally { setEnviando(false); }
  };
  return (
    <form onSubmit={enviar} className={`${SUPERFICIE} space-y-4 p-5`}>
      <h2 className="text-[15px] font-semibold text-tinta dark:text-slate-50">Nuevo ticket</h2>
      <div>
        <label htmlFor="t-cat" className="mb-1 block text-xs font-medium text-tinta-2 dark:text-slate-400">¿Sobre qué es?</label>
        <select id="t-cat" value={f.categoria} onChange={e => setF(p => ({ ...p, categoria: e.target.value }))} className={CAMPO}>
          {Object.entries(CATEGORIAS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
      </div>
      <div>
        <label htmlFor="t-asunto" className="mb-1 block text-xs font-medium text-tinta-2 dark:text-slate-400">Asunto</label>
        <input id="t-asunto" value={f.asunto} maxLength={200} required onChange={e => setF(p => ({ ...p, asunto: e.target.value }))} className={CAMPO} placeholder="Ej.: No me abre el costeo de una licitación" />
      </div>
      <div>
        <label htmlFor="t-msg" className="mb-1 block text-xs font-medium text-tinta-2 dark:text-slate-400">Cuéntanos qué pasó</label>
        <textarea id="t-msg" rows={6} value={f.mensaje} maxLength={5000} required onChange={e => setF(p => ({ ...p, mensaje: e.target.value }))} className={CAMPO}
          placeholder="Qué estabas haciendo, qué esperabas que pasara y qué pasó. Si es de una licitación, escribe su código." />
      </div>
      <div className="flex justify-end gap-2">
        <Boton type="button" variante="fantasma" onClick={onCancelar}>Cancelar</Boton>
        <Boton type="submit" variante="primario" disabled={enviando || f.asunto.trim().length < 4 || f.mensaje.trim().length < 15}>{enviando ? 'Enviando…' : 'Enviar ticket'}</Boton>
      </div>
    </form>
  );
}

function Detalle({ id, equipo, yo, onCambio }: { id: number; equipo: boolean; yo: number; onCambio: () => void }) {
  const toast = useToast();
  const [d, setD] = useState<{ ticket: Ticket & { empresa?: string | null }; mensajes: MensajeTicket[] } | null>(null);
  const [error, setError] = useState(false);

  const cargar = useCallback(async () => {
    try {
      const r = await fetch(`/api/soporte/tickets/${id}`);
      if (!r.ok) { setError(true); return; }
      setD(await r.json());
    } catch { setError(true); }
  }, [id]);
  useEffect(() => { cargar(); }, [cargar]);
  // Se actualiza sola (como un chat): cada 10 s mientras la pestaña esté a la vista.
  useEffect(() => {
    const t = setInterval(() => { if (document.visibilityState === 'visible') cargar(); }, 10_000);
    return () => clearInterval(t);
  }, [cargar]);

  const llamar = async (metodo: 'POST' | 'PATCH', cuerpo: object, mensajeError: string) => {
    try {
      const r = await fetch(`/api/soporte/tickets/${id}`, { method: metodo, headers: { 'content-type': 'application/json' }, body: JSON.stringify(cuerpo) });
      const j = await r.json();
      if (!r.ok) { toast.error(mensajeError, j.error); return false; }
      await cargar(); onCambio(); return true;
    } catch { toast.error(mensajeError, 'Revisa tu conexión.'); return false; }
  };

  if (error) return <div className={`${SUPERFICIE} p-8 text-center text-sm text-tinta-2`}>No se pudo abrir este ticket.</div>;
  if (!d) return <Esqueleto className="h-64 rounded-xl" />;
  const t = d.ticket, e = ESTADOS[t.estado] || ESTADOS.abierto, cerrado = ['resuelto', 'cerrado'].includes(t.estado);

  return (
    <div className={`${SUPERFICIE} p-5`}>
      <div className="mb-4 border-b border-linea pb-4 dark:border-slate-800">
        <p className="mb-1 text-xs text-tinta-2 dark:text-slate-400"><span className="font-medium text-tinta dark:text-slate-200"><Estado color={e.color}>{e.texto}</Estado></span> · #{t.id} · {CATEGORIAS[t.categoria] || t.categoria}</p>
        <h2 className="text-[17px] font-semibold tracking-tight text-tinta dark:text-slate-50">{t.asunto}</h2>
        <p className="mt-1 text-xs text-tinta-2 dark:text-slate-400">
          {t.contacto_nombre || t.contacto_email}{t.contacto_nombre ? ` <${t.contacto_email}>` : ''}{equipo && t.empresa ? ` · ${t.empresa}` : ''}{t.origen === 'publico' ? ' · escribió sin iniciar sesión (correo no verificado)' : ''} · abierto el {fecha(t.creado_en)}
        </p>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          {equipo ? (
            <>
              <select aria-label="Estado" value={t.estado} onChange={ev => llamar('PATCH', { estado: ev.target.value }, 'No se pudo cambiar el estado')} className={`${CAMPO} !w-auto`}>
                {Object.entries(ESTADOS).map(([k, v]) => <option key={k} value={k}>{v.texto}</option>)}
              </select>
              <select aria-label="Prioridad" value={t.prioridad} onChange={ev => llamar('PATCH', { prioridad: ev.target.value }, 'No se pudo cambiar la prioridad')} className={`${CAMPO} !w-auto`}>
                <option value="baja">Prioridad baja</option><option value="normal">Prioridad normal</option><option value="alta">Prioridad alta</option>
              </select>
              <Boton tamano="sm" onClick={() => llamar('PATCH', { asignado_a: t.asignado_a === yo ? null : yo }, 'No se pudo asignar')}>{t.asignado_a === yo ? 'Soltar ticket' : t.asignado_a ? 'Tomarlo yo' : 'Asignármelo'}</Boton>
            </>
          ) : cerrado
            ? <Boton tamano="sm" onClick={() => llamar('PATCH', { estado: 'abierto' }, 'No se pudo reabrir')}>Reabrir</Boton>
            : <Boton tamano="sm" onClick={() => llamar('PATCH', { estado: 'cerrado' }, 'No se pudo cerrar')}>Ya se resolvió, cerrar</Boton>}
        </div>
      </div>
      <Conversacion mensajes={d.mensajes} cerrado={cerrado} puedeNota={equipo} soy={equipo ? 'soporte' : 'cliente'} nombreSoporte={equipo ? 'Equipo LICITANK' : 'Soporte LICITANK'}
        onEnviar={(texto, interno) => llamar('POST', { texto, interno }, 'No se pudo enviar')} />
    </div>
  );
}
