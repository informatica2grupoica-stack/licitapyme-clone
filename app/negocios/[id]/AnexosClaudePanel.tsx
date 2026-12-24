'use client';

// «Anexos con tu Claude» (Pre-postulación): ejemplos de qué pedirle, abrirlo en claude.ai y ver los borradores.
// Claude trabaja desde claude.ai a través del conector app/api/mcp. Reglas de lo que puede escribir: app/lib/anexos-claude-core.ts.
import { useCallback, useEffect, useState } from 'react';
import { Boton } from '@/app/components/ui/kit/Boton';
import { Modal } from '@/app/components/ui/Modal';
import { Select } from '@/app/components/ui/Select';
import { esAlertaDeCumplimiento, esLineaTecnica } from '@/app/lib/checklist-comercial';
/** Lo que se usa de cada punto de Pre-postulación. */
interface ItemComercial { id: number; titulo: string; bloque: string; tipo: string; clave_origen?: string | null; documentos: { url: string }[] }
import { useConfirm } from '@/app/components/ui/confirm';
import { Estado } from '@/app/components/ui/kit/Tarjeta';
import { LogoClaude } from './LogoClaude';
import { EditorBorrador } from './EditorBorrador';
import { useToast } from '@/app/components/ui/toast';
import { IconAlertTriangle, IconCopy, IconExternalLink, IconFileText, IconListCheck, IconBook, IconFilePencil, IconRefresh, IconDownload, IconTrash, IconPencil } from '@tabler/icons-react';

interface Pedido { estado: 'PENDIENTE' | 'HECHO' | 'RECHAZADO'; pidio: string | null; resumen: string | null }
interface Generacion { estado: 'EN_CURSO' | 'HECHO' | 'ERROR'; resumen: string | null; costoUsd?: number; pidio: string | null }
interface Info {
  codigo: string; tieneEmpresa: boolean; esAdmin: boolean; hayApi: boolean;
  pedido: Pedido | null; generacion: Generacion | null; borradores: { nombre: string; url: string }[];
}

function AvisoSinEmpresa() {
  return (
    <p role="status" className="flex items-center gap-1.5 text-xs text-amber-700 dark:text-amber-400">
      <IconAlertTriangle size={14} stroke={1.75} aria-hidden />
      Para usar este botón primero elige la empresa que postula en la ficha del negocio.
    </p>
  );
}

const ESTADO_GENERACION = {
  EN_CURSO: { color: '#d97706', texto: 'Generando anexos…' },
  HECHO: { color: '#059669', texto: 'Anexos generados' },
  ERROR: { color: '#dc2626', texto: 'No se completó' },
} as const;

function GenerarAnexos({ negocioId, info, onGeneracion }: { negocioId: number; info: Info; onGeneracion: (g: Generacion) => void }) {
  const toast = useToast();
  const [firmar, setFirmar] = useState(false);
  const [nota, setNota] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const g = info.generacion;
  const andando = g?.estado === 'EN_CURSO';

  const generar = async () => {
    setOcupado(true);
    try {
      const res = await fetch(`/api/negocios/${negocioId}/anexos-claude`, { method: 'POST', body: JSON.stringify({ conApi: true, firmar, nota }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.generacion) throw new Error(data.error || 'Intenta de nuevo.');
      onGeneracion(data.generacion);
    } catch (e) { toast.error('No se pudo generar', (e as Error).message); }
    finally { setOcupado(false); }
  };

  return (
    <div className="rounded-xl border border-linea dark:border-slate-700 px-4 py-3 space-y-2">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <p className="text-[13px] font-medium text-tinta dark:text-slate-100">Generar anexos ahora</p>
        {g && <span className="text-[13px]"><Estado color={ESTADO_GENERACION[g.estado].color}>{ESTADO_GENERACION[g.estado].texto}</Estado></span>}
      </div>
      {andando
        ? (
          <div className="space-y-1.5">
            <p className="text-xs text-tinta-2 dark:text-slate-400">Lo pidió {g.pidio ?? 'alguien del equipo'}. Tarda unos minutos; puedes seguir en otra cosa.</p>
            {/* Mientras corre, «resumen» trae los pasos: el último es el que va. */}
            <ol aria-live="polite" className="max-h-48 overflow-y-auto flex flex-col-reverse text-xs">
              {(g.resumen?.split('\n') ?? ['Empezando']).reverse().map((paso, i) => (
                <li key={i} className={i === 0 ? 'font-medium text-tinta dark:text-slate-100' : 'text-tinta-3'}>{paso}{i === 0 ? '…' : ''}</li>
              ))}
            </ol>
          </div>
        )
        : g?.resumen && <p className="max-h-48 overflow-y-auto text-xs whitespace-pre-line text-tinta-2 dark:text-slate-400">{g.resumen}</p>}
      {g && !andando && g.costoUsd != null && <p className="text-xs tabular-nums text-tinta-3">Costo aproximado: US$ {g.costoUsd.toFixed(2).replace('.', ',')}</p>}
      <div className="flex items-center gap-3 flex-wrap">
        <label className="flex items-center gap-2 text-[13px] text-tinta dark:text-slate-200">
          <input type="checkbox" checked={firmar} onChange={e => setFirmar(e.target.checked)} className="accent-marca" />
          Con firma y timbre
        </label>
        <input value={nota} onChange={e => setNota(e.target.value)} maxLength={500} aria-label="Datos que Claude debe saber" placeholder="Datos que Claude deba saber (opcional)"
          className="min-w-0 flex-1 h-9 rounded-lg border border-linea bg-white px-3 text-sm focus:outline-none focus:ring-2 focus:ring-marca/60 dark:bg-slate-900 dark:border-slate-700" />
        <Boton variante="secundario" tamano="sm" onClick={generar} disabled={ocupado || andando || !info.tieneEmpresa}>Generar con Claude</Boton>
      </div>
      {!info.tieneEmpresa && <AvisoSinEmpresa />}
    </div>
  );
}

const FRASE_PEDIDOS = 'Muéstrame los pedidos de anexos pendientes en LICITANK para aprobarlos.';
const ESTADO_PEDIDO = {
  PENDIENTE: { color: '#d97706', texto: 'Esperando aprobación' },
  HECHO: { color: '#059669', texto: 'Anexos hechos' },
  RECHAZADO: { color: '#dc2626', texto: 'Pedido rechazado' },
} as const;

function PedirAnexos({ negocioId, info, onPedido, copiar }: { negocioId: number; info: Info; onPedido: (p: Pedido) => void; copiar: (t: string) => void }) {
  const toast = useToast();
  const [firmar, setFirmar] = useState(false);
  const [nota, setNota] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const { pedido } = info;

  const pedir = async () => {
    setOcupado(true);
    try {
      const res = await fetch(`/api/negocios/${negocioId}/anexos-claude`, { method: 'POST', body: JSON.stringify({ firmar, nota }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.pedido) throw new Error(data.error || 'Intenta de nuevo.');
      onPedido(data.pedido);
      toast.success('Pedido enviado');
    } catch (e) { toast.error('No se pudo pedir los anexos', (e as Error).message); }
    finally { setOcupado(false); }
  };

  return (
    <div className="rounded-xl border border-linea dark:border-slate-700 px-4 py-3 space-y-2">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <p className="text-[13px] font-medium text-tinta dark:text-slate-100">Pedir anexos al administrador</p>
        {pedido && <span className="text-[13px]"><Estado color={ESTADO_PEDIDO[pedido.estado].color}>{ESTADO_PEDIDO[pedido.estado].texto}</Estado></span>}
      </div>
      {pedido?.resumen && <p className="text-xs whitespace-pre-line text-tinta-2 dark:text-slate-400">{pedido.resumen}</p>}
      {pedido?.estado === 'PENDIENTE' ? (
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <p className="text-xs text-tinta-2 dark:text-slate-400">
            Lo pidió {pedido.pidio ?? 'alguien del equipo'}.{info.esAdmin ? ` Apruébalo en tu Claude: «${FRASE_PEDIDOS}»` : ''}
          </p>
          {info.esAdmin && <Boton variante="fantasma" tamano="sm" icono={<IconCopy size={16} stroke={1.75} />} onClick={() => copiar(FRASE_PEDIDOS)}>Copiar frase</Boton>}
        </div>
      ) : (
        <>
        <div className="flex items-center gap-3 flex-wrap">
          <label className="flex items-center gap-2 text-[13px] text-tinta dark:text-slate-200">
            <input type="checkbox" checked={firmar} onChange={e => setFirmar(e.target.checked)} className="accent-marca" />
            Con firma y timbre
          </label>
          <input value={nota} onChange={e => setNota(e.target.value)} maxLength={500} aria-label="Nota para quien aprueba" placeholder="Nota (opcional)"
            className="min-w-0 flex-1 h-9 rounded-lg border border-linea bg-white px-3 text-sm focus:outline-none focus:ring-2 focus:ring-marca/60 dark:bg-slate-900 dark:border-slate-700" />
          <Boton variante="secundario" tamano="sm" onClick={pedir} disabled={ocupado || !info.tieneEmpresa}>Pedir anexos</Boton>
        </div>
        {!info.tieneEmpresa && <AvisoSinEmpresa />}
        </>
      )}
    </div>
  );
}

// Solo pedidos que las herramientas del conector (app/lib/anexos-claude-mcp.ts) pueden cumplir.
const EJEMPLOS = [
  { valor: 'crear', titulo: 'Crear anexos', detalle: 'Word y Excel de una vez, con firma si quieres.', Icono: IconFilePencil,
    pedido: (c: string) => `Crea todos los anexos de la licitación ${c} en LICITANK. Antes de empezar pregúntame si van con firma y timbre. Al final dime qué decidiste tú, qué quedó en blanco y qué tengo que revisar.` },
  { valor: 'riesgos', titulo: 'Buscar riesgos', detalle: 'Qué nos podría dejar fuera, citando las bases.', Icono: IconAlertTriangle,
    pedido: (c: string) => `Revisa los anexos de la licitación ${c} en LICITANK contra sus bases y dime qué nos podría dejar inadmisibles, citando las bases. No guardes nada.` },
  { valor: 'falta', titulo: 'Qué falta', detalle: 'Datos pendientes y decisiones que son tuyas.', Icono: IconListCheck,
    pedido: (c: string) => `Revisa los anexos de la licitación ${c} en LICITANK y hazme la lista de datos que faltan y decisiones que tengo que tomar para completarlos. No guardes nada.` },
  { valor: 'bases', titulo: 'Resumir las bases', detalle: 'Plazos, garantías, multas y documentos.', Icono: IconBook,
    pedido: (c: string) => `Lee las bases de la licitación ${c} en LICITANK y resume plazos, garantías, multas y documentos obligatorios, citando las bases. No guardes nada.` },
] as const;

/**
 * Qué hacer con cada borrador: verlo, bajarlo, ponerlo en su anexo (queda «Por aprobar» y pasa a Postulación)
 * o borrarlo. Usa las mismas acciones que «Traer desde Documentos».
 */
function Borradores({ negocioId, codigo, borradores, alCambiar }: {
  negocioId: number; codigo: string; borradores: Info['borradores']; alCambiar: () => void;
}) {
  const toast = useToast();
  const confirm = useConfirm();
  const [puntos, setPuntos] = useState<ItemComercial[]>([]);
  const [ocupado, setOcupado] = useState('');
  const [editando, setEditando] = useState<Info['borradores'][number] | null>(null);

  const leerPuntos = useCallback(() => fetch(`/api/negocios/${negocioId}/comercial`, { cache: 'no-store' })
    .then(r => (r.ok ? r.json() : null))
    .then(d => d?.items && setPuntos((d.items as ItemComercial[]).filter(
      i => i.bloque === 'ADMINISTRATIVO' && i.tipo === 'documento' && !esAlertaDeCumplimiento(i) && !esLineaTecnica(i))))
    .catch(() => {}), [negocioId]);
  useEffect(() => { if (borradores.length) leerPuntos(); }, [borradores.length, leerPuntos]);

  const usar = async (x: Info['borradores'][number], itemId: number) => {
    setOcupado(x.url);
    try {
      const res = await fetch(`/api/negocios/${negocioId}/comercial`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accion: 'CARGAR', itemId, documentos: [{ nombre: x.nombre, url: x.url }] }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || 'Intenta de nuevo.');
      await leerPuntos();
      toast.success('Archivo cargado', 'Quedó «Por aprobar»; ya se ve en Postulación.');
    } catch (e) { toast.error('No se pudo cargar', (e as Error).message); }
    finally { setOcupado(''); }
  };

  const borrar = async (x: Info['borradores'][number]) => {
    if (!(await confirm({ titulo: '¿Eliminar el borrador?', mensaje: x.nombre, confirmarLabel: 'Eliminar', peligro: true }))) return;
    const res = await fetch(`/api/documentos/${encodeURIComponent(codigo)}`, {
      method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: x.url }),
    }).catch(() => null);
    if (!res?.ok) toast.error('No se pudo eliminar', 'Intenta de nuevo.');
    else alCambiar();
  };

  return (
    <ul className="max-h-96 overflow-y-auto divide-y divide-linea dark:divide-slate-800">
      {borradores.map(x => {
        // Un PDF puede traer varios anexos sin separar: se puede poner en más de un punto.
        const usos = puntos.filter(p => p.documentos.some(d => d.url === x.url));
        const libres = puntos.filter(p => !usos.includes(p));
        const enUso = usos.length > 0;
        const nombre = x.nombre.replace(/^BORRADOR_CLAUDE_\d+_/, '').replace(/_+/g, ' ');
        return (
          <li key={x.url} className="flex items-center gap-2 flex-wrap py-2">
            <a href={x.url} target="_blank" rel="noreferrer" title={x.nombre} className="flex flex-1 items-center gap-2 min-w-[180px] text-[13px] text-marca dark:text-teal-400 hover:underline">
              <IconFileText size={16} stroke={1.75} className="text-slate-400 shrink-0" />
              <span className="truncate">{nombre}</span>
            </a>
            {enUso && <span className="max-w-[260px] truncate text-xs" title={usos.map(p => p.titulo).join(' · ')}>
              <Estado color="#059669">En {usos.length === 1 ? usos[0].titulo : `${usos.length} anexos`}</Estado>
            </span>}
            {libres.length > 0 && <Select value={null} onChange={v => usar(x, Number(v))} placeholder={enUso ? 'Usar en otro…' : 'Usar en anexo…'} minWidth={enUso ? 160 : 260} align="right" disabled={ocupado === x.url}
              options={libres.map(p => ({ value: String(p.id), label: p.titulo, description: p.documentos.length ? 'Ya tiene archivo' : undefined }))} />}
            <button type="button" onClick={() => setEditando(x)} aria-label={`Editar ${nombre}`} title="Editar" className="grid place-items-center h-8 w-8 rounded-lg text-slate-400 hover:text-marca">
              <IconPencil size={16} stroke={1.75} />
            </button>
            <a href={x.url} download={x.nombre} aria-label={`Descargar ${nombre}`} title="Descargar" className="grid place-items-center h-8 w-8 rounded-lg text-slate-400 hover:text-marca">
              <IconDownload size={16} stroke={1.75} />
            </a>
            <button type="button" onClick={() => borrar(x)} disabled={enUso} aria-label={`Eliminar ${nombre}`}
              title={enUso ? 'Está puesto en un anexo: quítalo de ahí primero' : 'Eliminar'}
              className="grid place-items-center h-8 w-8 rounded-lg text-slate-400 hover:text-urgente disabled:opacity-30 disabled:hover:text-slate-400">
              <IconTrash size={16} stroke={1.75} />
            </button>
          </li>
        );
      })}
      {editando && <EditorBorrador negocioId={negocioId} borrador={editando} onClose={() => setEditando(null)} onGuardado={alCambiar} />}
    </ul>
  );
}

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

  // Mientras el servidor genera, se revisa cada 5 s.
  const generando = info?.generacion?.estado === 'EN_CURSO';
  useEffect(() => {
    if (!generando) return;
    const t = setInterval(() => leer().then(d => d && setInfo(d)), 5000);
    return () => clearInterval(t);
  }, [generando, leer]);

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
        {info.hayApi && <GenerarAnexos negocioId={negocioId} info={info} onGeneracion={g => setInfo(i => i && { ...i, generacion: g })} />}
        <PedirAnexos negocioId={negocioId} info={info} copiar={copiar} onPedido={p => setInfo(i => i && { ...i, pedido: p })} />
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

      <div className="px-5 py-3 border-t border-linea dark:border-slate-800 space-y-2">
        <div className="flex items-center justify-between gap-3">
          <p className="text-[13px] font-medium text-tinta dark:text-slate-100">
            Borradores de Claude <span className="text-xs font-semibold tabular-nums text-tinta-3">{info.borradores.length}</span>
          </p>
          <Boton variante="fantasma" tamano="sm" icono={<IconRefresh size={16} stroke={1.75} />} onClick={() => leer().then(d => d && setInfo(d))}>Actualizar</Boton>
        </div>
        {info.borradores.length === 0 && <p className="text-xs text-tinta-2 dark:text-slate-400">Todavía no hay. Elige «Crear anexos» y ábrelo en Claude.</p>}
        {info.borradores.length > 0 && <Borradores negocioId={negocioId} codigo={info.codigo} borradores={info.borradores}
          alCambiar={() => leer().then(d => d && setInfo(d))} />}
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
