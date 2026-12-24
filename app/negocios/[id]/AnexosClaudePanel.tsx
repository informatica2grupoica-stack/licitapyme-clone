'use client';

// «Anexos con Claude» (Pre-postulación): un administrador los genera con la API y el equipo trabaja los borradores.
// Reglas de lo que Claude puede escribir: app/lib/anexos-claude-core.ts.
import { useCallback, useEffect, useState } from 'react';
import { Boton } from '@/app/components/ui/kit/Boton';
import { Select } from '@/app/components/ui/Select';
import { esAlertaDeCumplimiento, esLineaTecnica } from '@/app/lib/checklist-comercial';
/** Lo que se usa de cada punto de Pre-postulación. */
interface ItemComercial { id: number; titulo: string; bloque: string; tipo: string; clave_origen?: string | null; documentos: { url: string }[] }
import { useConfirm } from '@/app/components/ui/confirm';
import { Estado } from '@/app/components/ui/kit/Tarjeta';
import { LogoClaude } from './LogoClaude';
import { EditorBorrador } from './EditorBorrador';
import { useToast } from '@/app/components/ui/toast';
import { IconAlertTriangle, IconFileText, IconRefresh, IconDownload, IconTrash, IconPencil } from '@tabler/icons-react';

interface Generacion { estado: 'EN_CURSO' | 'HECHO' | 'ERROR'; resumen: string | null; costoUsd?: number; pidio: string | null }
interface Info {
  codigo: string; tieneEmpresa: boolean; esAdmin: boolean; hayApi: boolean;
  generacion: Generacion | null; borradores: { nombre: string; url: string }[];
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
      const res = await fetch(`/api/negocios/${negocioId}/anexos-claude`, { method: 'POST', body: JSON.stringify({ firmar, nota }) });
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
  const [info, setInfo] = useState<Info | null>(null);

  const leer = useCallback(
    () => fetch(`/api/negocios/${negocioId}/anexos-claude`).then(r => (r.ok ? r.json() as Promise<Info> : null)).catch(() => null),
    [negocioId],
  );
  useEffect(() => {
    let vigente = true;
    leer().then(d => { if (vigente && d) setInfo(d); }); // sin permiso u otra empresa: no se muestra
    // Al volver a la ventana se ven los borradores nuevos.
    const alVolver = () => { leer().then(d => { if (vigente && d) setInfo(d); }); };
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
  return (
    <section className="@container bg-white border border-linea rounded-2xl shadow-tarjeta dark:bg-slate-900 dark:border-slate-800">
      <div className="p-5 flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-3 min-w-0">
          <span className="grid place-items-center w-11 h-11 rounded-xl bg-[#D97757]/10 text-[#D97757] shrink-0"><LogoClaude size={24} /></span>
          <div className="min-w-0">
            <h3 className="text-[15px] font-semibold tracking-tight text-tinta dark:text-slate-50">Anexos con Claude</h3>
            <p className="text-xs text-tinta-2 dark:text-slate-400">Claude lee esta licitación y llena los anexos. Quedan como borrador para que los revises.</p>
          </div>
        </div>
      </div>

      <div className="px-5 pb-5 space-y-3">
        {!info.esAdmin
          ? <p className="text-xs text-tinta-2 dark:text-slate-400">Los genera un administrador. Cuando estén listos, aparecen aquí abajo.</p>
          : info.hayApi
            ? <GenerarAnexos negocioId={negocioId} info={info} onGeneracion={g => setInfo(i => i && { ...i, generacion: g })} />
            : <p role="status" className="text-xs text-alerta">Falta configurar la llave de la API de Claude en el servidor.</p>}
      </div>

      <div className="px-5 py-3 border-t border-linea dark:border-slate-800 space-y-2">
        <div className="flex items-center justify-between gap-3">
          <p className="text-[13px] font-medium text-tinta dark:text-slate-100">
            Borradores de Claude <span className="text-xs font-semibold tabular-nums text-tinta-3">{info.borradores.length}</span>
          </p>
          <Boton variante="fantasma" tamano="sm" icono={<IconRefresh size={16} stroke={1.75} />} onClick={() => leer().then(d => d && setInfo(d))}>Actualizar</Boton>
        </div>
        {info.borradores.length === 0 && <p className="text-xs text-tinta-2 dark:text-slate-400">Todavía no hay.</p>}
        {info.borradores.length > 0 && <Borradores negocioId={negocioId} codigo={info.codigo} borradores={info.borradores}
          alCambiar={() => leer().then(d => d && setInfo(d))} />}
      </div>
    </section>
  );
}
