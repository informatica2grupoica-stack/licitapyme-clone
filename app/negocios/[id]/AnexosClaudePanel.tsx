'use client';

// «Anexos con tu Claude» (Pre-postulación): ejemplos de qué pedirle, abrirlo en claude.ai y ver los borradores.
// Claude trabaja desde claude.ai a través del conector app/api/mcp. Reglas de lo que puede escribir: app/lib/anexos-claude-core.ts.
import { useCallback, useEffect, useState } from 'react';
import { Boton } from '@/app/components/ui/kit/Boton';
import { Modal } from '@/app/components/ui/Modal';
import { useConfirm } from '@/app/components/ui/confirm';
import { Estado } from '@/app/components/ui/kit/Tarjeta';
import { LogoClaude } from './LogoClaude';
import { MemoriaClaude, type NotaClaude } from './MemoriaClaude';
import { GuiaClaude, type EmpresaClaude } from './GuiaClaude';
import { useToast } from '@/app/components/ui/toast';
import { IconAlertTriangle, IconCopy, IconExternalLink, IconFileText, IconListCheck, IconBook, IconFilePencil, IconRefresh } from '@tabler/icons-react';

interface Info { codigo: string; tieneEmpresa: boolean; empresa: EmpresaClaude | null; borradores: { nombre: string; url: string }[]; notas: NotaClaude[] }

// Solo pedidos que las herramientas del conector (app/lib/anexos-claude-mcp.ts) pueden cumplir.
const EJEMPLOS = [
  { valor: 'crear', titulo: 'Crear anexos', detalle: 'Llena los Word y deja borradores para revisar.', Icono: IconFilePencil,
    pedido: (c: string) => `Crea los anexos de la licitación ${c} en LICITANK, uno por uno, y al final dime qué quedó en blanco y qué tengo que decidir yo.` },
  { valor: 'riesgos', titulo: 'Buscar riesgos', detalle: 'Qué nos podría dejar fuera, citando las bases.', Icono: IconAlertTriangle,
    pedido: (c: string) => `Revisa los anexos de la licitación ${c} en LICITANK contra sus bases y dime qué nos podría dejar inadmisibles, citando las bases. No guardes nada.` },
  { valor: 'falta', titulo: 'Qué falta', detalle: 'Datos pendientes y decisiones que son tuyas.', Icono: IconListCheck,
    pedido: (c: string) => `Revisa los anexos de la licitación ${c} en LICITANK y hazme la lista de datos que faltan y decisiones que tengo que tomar para completarlos. No guardes nada.` },
  { valor: 'bases', titulo: 'Resumir las bases', detalle: 'Plazos, garantías, multas y documentos.', Icono: IconBook,
    pedido: (c: string) => `Lee las bases de la licitación ${c} en LICITANK y resume plazos, garantías, multas y documentos obligatorios, citando las bases. No guardes nada.` },
] as const;

export function AnexosClaudePanel({ negocioId }: { negocioId: number }) {
  const toast = useToast();
  const [info, setInfo] = useState<Info | null>(null);
  const [conectar, setConectar] = useState(false);
  const [ejemplo, setEjemplo] = useState<(typeof EJEMPLOS)[number]['valor']>('crear');
  const [conexion, setConexion] = useState<{ usadaEn: string | null; proyecto: string | null } | null | undefined>(undefined);

  const leer = useCallback(
    () => fetch(`/api/negocios/${negocioId}/anexos-claude`).then(r => (r.ok ? r.json() as Promise<Info> : null)).catch(() => null),
    [negocioId],
  );
  useEffect(() => {
    let vigente = true;
    leer().then(d => { if (vigente && d) setInfo(d); }); // sin permiso u otra empresa: no se muestra
    const leerConexion = () => fetch('/api/perfil/claude').then(r => (r.ok ? r.json() : null))
      .then(d => { if (vigente && d) setConexion(d.conexion); }).catch(() => {});
    leerConexion();
    // Al volver desde la ventana de Claude se ven los borradores nuevos.
    const alVolver = () => { leer().then(d => { if (vigente && d) setInfo(d); }); leerConexion(); };
    window.addEventListener('focus', alVolver);
    return () => { vigente = false; window.removeEventListener('focus', alVolver); };
  }, [leer]);

  if (!info) return null;
  const pedido = EJEMPLOS.find(e => e.valor === ejemplo)!.pedido(info.codigo);
  const copiar = (t: string) => navigator.clipboard.writeText(t).then(
    () => toast.success('Copiado'), () => toast.error('No se pudo copiar', 'Selecciona el texto y cópialo a mano.'),
  );
  // Se copia además de abrir: si claude.ai no trae el pedido escrito, basta con pegarlo.
  const abrir = () => {
    navigator.clipboard.writeText(pedido).catch(() => {});
    const proyecto = conexion?.proyecto ? `&project=${conexion.proyecto}` : '';
    window.open(`https://claude.ai/new?q=${encodeURIComponent(pedido)}${proyecto}`, '_blank', 'noopener,noreferrer,popup,width=720,height=900');
  };

  const estado = conexion === undefined ? null
    : !conexion ? { color: '#94a3b8', texto: 'Sin conectar' }
    : conexion.usadaEn ? { color: '#059669', texto: 'Claude conectado' }
    : { color: '#d97706', texto: 'Clave creada, sin usar' };

  return (
    <section className="@container bg-white border border-linea rounded-2xl shadow-tarjeta dark:bg-slate-900 dark:border-slate-800">
      <div className="p-5 flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-3 min-w-0">
          <span className="grid place-items-center w-11 h-11 rounded-xl bg-[#D97757]/10 text-[#D97757] shrink-0"><LogoClaude size={24} /></span>
          <div className="min-w-0">
            <h3 className="text-[15px] font-semibold tracking-tight text-tinta dark:text-slate-50">Anexos con tu Claude</h3>
            <p className="text-xs text-tinta-2 dark:text-slate-400">Claude lee esta licitación y trabaja contigo desde tu propia cuenta.</p>
          </div>
        </div>
        <div className="flex items-center gap-3 flex-wrap">
          {estado && <span className="text-[13px]"><Estado color={estado.color}>{estado.texto}</Estado></span>}
          <Boton variante="secundario" tamano="sm" onClick={() => setConectar(true)}>{conexion ? 'Mi conexión' : 'Conectar mi Claude'}</Boton>
        </div>
      </div>

      <div className="px-5 pb-5 space-y-3">
        <p className="text-[13px] font-medium text-tinta dark:text-slate-100">¿Qué hacemos con Claude?</p>
        <div className="grid gap-2 @xl:grid-cols-2 @4xl:grid-cols-4">
          {EJEMPLOS.map(({ valor, titulo, detalle, Icono }) => {
            const activo = valor === ejemplo;
            return (
              <button key={valor} type="button" aria-pressed={activo} onClick={() => setEjemplo(valor)}
                className={`flex items-start gap-3 text-left rounded-xl border px-4 py-3.5 transition-[border-color,box-shadow,transform] duration-150 ease-lk motion-reduce:transition-none
                  hover:-translate-y-px hover:shadow-tarjeta-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-marca/60
                  ${activo ? 'border-[#D97757] ring-1 ring-[#D97757]' : 'border-linea dark:border-slate-800'}`}>
                <span className={`grid place-items-center w-7 h-7 rounded-lg shrink-0 ${activo ? 'bg-[#D97757]/10 text-[#D97757]' : 'bg-slate-100 text-slate-400 dark:bg-slate-800'}`}>
                  <Icono size={18} stroke={1.75} />
                </span>
                <span className="min-w-0">
                  <span className="block text-[13px] font-semibold text-tinta dark:text-slate-50">{titulo}</span>
                  <span className="block text-xs text-tinta-2 dark:text-slate-400">{detalle}</span>
                </span>
              </button>
            );
          })}
        </div>

        <div className="rounded-xl border border-linea bg-slate-50 dark:bg-slate-800/50 dark:border-slate-700">
          <p className="px-4 pt-3.5 text-sm text-tinta dark:text-slate-100">{pedido}</p>
          <div className="px-4 py-3 flex items-center justify-between gap-3 flex-wrap">
            <p className={`text-xs ${info.tieneEmpresa ? 'text-tinta-2 dark:text-slate-400' : 'text-alerta'}`}>
              {!info.tieneEmpresa ? 'Elige primero la empresa que postula.' : conexion?.proyecto ? 'Se abre en tu proyecto de Claude, en una ventana aparte. Tú lo envías.' : 'Se abre en una ventana aparte. Tú lo envías.'}
            </p>
            <div className="flex gap-2">
              <Boton variante="fantasma" icono={<IconCopy size={16} stroke={1.75} />} onClick={() => copiar(pedido)}>Copiar</Boton>
              <Boton variante="primario" icono={<LogoClaude size={16} />} onClick={abrir}>
                Abrir en Claude <IconExternalLink size={16} stroke={1.75} />
              </Boton>
            </div>
          </div>
        </div>
      </div>

      {info.empresa && <GuiaClaude negocioId={negocioId} empresa={info.empresa} recargar={() => leer().then(d => d && setInfo(d))} />}

      <MemoriaClaude negocioId={negocioId} notas={info.notas} tieneEmpresa={info.tieneEmpresa}
        recargar={() => leer().then(d => d && setInfo(d))} />

      <div className="px-5 py-3 border-t border-linea dark:border-slate-800 space-y-2">
        <div className="flex items-center justify-between gap-3">
          <p className="text-[13px] font-medium text-tinta dark:text-slate-100">
            Borradores de Claude <span className="text-xs font-semibold tabular-nums text-tinta-3">{info.borradores.length}</span>
          </p>
          <Boton variante="fantasma" tamano="sm" icono={<IconRefresh size={16} stroke={1.75} />} onClick={() => leer().then(d => d && setInfo(d))}>Actualizar</Boton>
        </div>
        {info.borradores.length === 0 && <p className="text-xs text-tinta-2 dark:text-slate-400">Todavía no hay. Elige «Crear anexos» y ábrelo en Claude.</p>}
        <ul className="max-h-48 overflow-y-auto divide-y divide-linea dark:divide-slate-800">
          {info.borradores.map(x => (
            <li key={x.url}>
              <a href={x.url} target="_blank" rel="noreferrer" title={x.nombre} className="flex items-center gap-2 min-w-0 py-2 text-[13px] text-marca dark:text-teal-400 hover:underline">
                <IconFileText size={16} stroke={1.75} className="text-slate-400 shrink-0" />
                <span className="truncate">{x.nombre}</span>
              </a>
            </li>
          ))}
        </ul>
      </div>
      {conectar && <ModalConectar onClose={() => { setConectar(false); fetch('/api/perfil/claude').then(r => (r.ok ? r.json() : null)).then(d => d && setConexion(d.conexion)).catch(() => {}); }} copiar={copiar} />}
    </section>
  );
}

function Copiable({ valor, copiar }: { valor: string; copiar: (t: string) => void }) {
  return (
    <div className="flex items-center gap-2 mt-1">
      <code className="min-w-0 flex-1 break-all rounded-lg border border-linea dark:border-slate-700 px-3 py-2 font-mono text-xs">{valor}</code>
      <Boton variante="secundario" tamano="sm" onClick={() => copiar(valor)}>Copiar</Boton>
    </div>
  );
}

function ModalConectar({ onClose, copiar }: { onClose: () => void; copiar: (t: string) => void }) {
  const toast = useToast();
  const confirmar = useConfirm();
  const [conexion, setConexion] = useState<{ final: string; usadaEn: string | null; proyecto: string | null } | null | undefined>(undefined);
  const [clave, setClave] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [enlace, setEnlace] = useState('');
  const url = `${window.location.origin}/api/mcp`;

  const pedir = async (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', body?: object) => {
    const res = await fetch('/api/perfil/claude', { method, body: body && JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'No se pudo completar la acción.');
    return data;
  };
  useEffect(() => {
    pedir('GET').then(d => { setConexion(d.conexion); if (d.conexion?.proyecto) setEnlace(`https://claude.ai/project/${d.conexion.proyecto}`); }, e => { setConexion(null); toast.error('No se pudo revisar la conexión', e.message); });
  }, [toast]);

  const crear = async () => {
    if (conexion && !(await confirmar({ titulo: '¿Crear una clave nueva?', mensaje: 'La clave anterior deja de funcionar y hay que cambiarla en claude.ai.', confirmarLabel: 'Crear clave nueva' }))) return;
    setOcupado(true);
    try {
      const d = await pedir('POST');
      setClave(d.clave);
      setConexion({ final: d.clave.slice(-4), usadaEn: null, proyecto: conexion?.proyecto ?? null });
    } catch (e) { toast.error('No se pudo crear la clave', (e as Error).message); }
    finally { setOcupado(false); }
  };
  const desconectar = async () => {
    if (!(await confirmar({ titulo: '¿Desconectar tu Claude?', mensaje: 'Claude deja de tener acceso a LICITANK con tu clave.', confirmarLabel: 'Desconectar', peligro: true }))) return;
    setOcupado(true);
    try { await pedir('DELETE'); setConexion(null); setClave(null); }
    catch (e) { toast.error('No se pudo desconectar', (e as Error).message); }
    finally { setOcupado(false); }
  };

  const guardarEnlace = async () => {
    setOcupado(true);
    try {
      const { proyecto } = await pedir('PATCH', { enlace });
      setConexion(c => c && { ...c, proyecto });
      toast.success(proyecto ? 'Proyecto guardado' : 'Proyecto quitado');
    } catch (e) { toast.error('No se pudo guardar el proyecto', (e as Error).message); }
    finally { setOcupado(false); }
  };

  return (
    <Modal open onClose={onClose} size="sm" title="Conectar mi Claude" subtitle="Se hace una sola vez y usa tu propia cuenta de claude.ai.">
      <ol className="p-5 space-y-4 overflow-y-auto list-decimal list-inside text-[13px] text-tinta dark:text-slate-200">
        <li>
          Crea tu clave personal.
          {clave ? (<><Copiable valor={clave} copiar={copiar} /><p className="mt-1 text-xs text-alerta">Cópiala ahora: no se vuelve a mostrar. No la compartas.</p></>)
            : conexion && <p className="mt-1 text-xs text-tinta-2 dark:text-slate-400">Tienes una clave que termina en {conexion.final}{conexion.usadaEn ? ', ya usada por Claude.' : ', todavía sin usar.'}</p>}
          <div className="mt-2 flex gap-2">
            <Boton variante="primario" tamano="sm" onClick={crear} disabled={ocupado || conexion === undefined}>{conexion ? 'Crear clave nueva' : 'Crear clave'}</Boton>
            {conexion && <Boton variante="fantasma" tamano="sm" onClick={desconectar} disabled={ocupado}>Desconectar</Boton>}
          </div>
        </li>
        <li>En claude.ai entra a Customize → Connectors → Add → Add custom connector, ponle de nombre LICITANK y esta dirección:<Copiable valor={url} copiar={copiar} /></li>
        <li>En «Request headers» agrega uno llamado <code className="font-mono text-xs">x-api-key</code> con tu clave como valor.</li>
        {conexion && (
          <li>
            <label htmlFor="proyecto-claude">Enlace de tu proyecto en claude.ai <span className="text-tinta-3">(opcional)</span></label>
            <div className="mt-1 flex gap-2">
              <input id="proyecto-claude" value={enlace} onChange={e => setEnlace(e.target.value)} placeholder="https://claude.ai/project/…"
                className="min-w-0 flex-1 h-9 rounded-lg border border-linea bg-white px-3 text-sm focus:outline-none focus:ring-2 focus:ring-marca/60 dark:bg-slate-900 dark:border-slate-700" />
              <Boton variante="secundario" tamano="sm" onClick={guardarEnlace} disabled={ocupado}>Guardar</Boton>
            </div>
          </li>
        )}
        <li>En la licitación elige un pedido y pulsa «Abrir en Claude».</li>
      </ol>
    </Modal>
  );
}
