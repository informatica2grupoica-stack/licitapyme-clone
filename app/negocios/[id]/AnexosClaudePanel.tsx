'use client';

// «Anexos con tu Claude» (Pre-postulación): conectar la cuenta de claude.ai, copiar el pedido y ver los borradores.
// Claude trabaja desde claude.ai a través del conector app/api/mcp. Reglas de lo que puede escribir: app/lib/anexos-claude-core.ts.
import { useCallback, useEffect, useState } from 'react';
import { Boton } from '@/app/components/ui/kit/Boton';
import { Modal } from '@/app/components/ui/Modal';
import { useConfirm } from '@/app/components/ui/confirm';
import { useToast } from '@/app/components/ui/toast';
import { IconCopy, IconFileText } from '@tabler/icons-react';

interface Info { codigo: string; tieneEmpresa: boolean; borradores: { nombre: string; url: string }[] }

export function AnexosClaudePanel({ negocioId }: { negocioId: number }) {
  const toast = useToast();
  const [info, setInfo] = useState<Info | null>(null);
  const [conectar, setConectar] = useState(false);

  const leer = useCallback(
    () => fetch(`/api/negocios/${negocioId}/anexos-claude`).then(r => (r.ok ? r.json() as Promise<Info> : null)).catch(() => null),
    [negocioId],
  );
  useEffect(() => {
    let vigente = true;
    leer().then(d => { if (vigente && d) setInfo(d); }); // sin permiso u otra empresa: no se muestra
    return () => { vigente = false; };
  }, [leer]);

  if (!info) return null;
  const pedido = `Crea los anexos de la licitación ${info.codigo} en LICITANK`;
  const copiar = (t: string) => navigator.clipboard.writeText(t).then(
    () => toast.success('Copiado'), () => toast.error('No se pudo copiar', 'Selecciona el texto y cópialo a mano.'),
  );

  return (
    <div className="bg-white border border-linea rounded-2xl shadow-tarjeta dark:bg-slate-900 dark:border-slate-800">
      <div className="p-5 flex items-start justify-between gap-3 flex-wrap">
        <div className="min-w-0">
          <h3 className="text-[15px] font-semibold tracking-tight text-tinta dark:text-slate-50">Anexos con tu Claude</h3>
          <p className="text-xs text-tinta-2 dark:text-slate-400">Pídeselo a Claude en claude.ai: lee esta licitación y deja aquí los borradores para revisar.</p>
        </div>
        <div className="flex gap-2 flex-wrap">
          <Boton variante="secundario" onClick={() => setConectar(true)}>Conectar mi Claude</Boton>
          <Boton variante="primario" icono={<IconCopy size={16} stroke={1.75} />} onClick={() => copiar(pedido)}>Copiar pedido</Boton>
        </div>
      </div>
      <div className="px-5 py-3 border-t border-linea dark:border-slate-800 space-y-2">
        <p className="text-[13px] text-tinta dark:text-slate-200">«{pedido}»</p>
        {!info.tieneEmpresa && <p className="text-xs text-alerta">Elige primero la empresa que postula.</p>}
        <div className="flex items-center justify-between gap-3">
          <p className="text-xs text-tinta-2 dark:text-slate-400">{info.borradores.length ? `${info.borradores.length} borradores de Claude` : 'Todavía no hay borradores de Claude.'}</p>
          <Boton variante="fantasma" tamano="sm" onClick={() => leer().then(d => d && setInfo(d))}>Actualizar</Boton>
        </div>
        <ul className="space-y-1.5">
          {info.borradores.map(b => (
            <li key={b.url} className="flex items-center gap-2 min-w-0">
              <IconFileText size={16} stroke={1.75} className="text-slate-400 shrink-0" />
              <a href={b.url} target="_blank" rel="noreferrer" title={b.nombre} className="truncate text-[13px] text-marca hover:underline">{b.nombre}</a>
            </li>
          ))}
        </ul>
      </div>
      {conectar && <ModalConectar onClose={() => setConectar(false)} copiar={copiar} />}
    </div>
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
  const [conexion, setConexion] = useState<{ final: string; usadaEn: string | null } | null | undefined>(undefined);
  const [clave, setClave] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const url = `${window.location.origin}/api/mcp`;

  const pedir = async (method: 'GET' | 'POST' | 'DELETE') => {
    const res = await fetch('/api/perfil/claude', { method });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'No se pudo completar la acción.');
    return data;
  };
  useEffect(() => {
    pedir('GET').then(d => setConexion(d.conexion), e => { setConexion(null); toast.error('No se pudo revisar la conexión', e.message); });
  }, [toast]);

  const crear = async () => {
    if (conexion && !(await confirmar({ titulo: '¿Crear una clave nueva?', mensaje: 'La clave anterior deja de funcionar y hay que cambiarla en claude.ai.', confirmarLabel: 'Crear clave nueva' }))) return;
    setOcupado(true);
    try {
      const d = await pedir('POST');
      setClave(d.clave);
      setConexion({ final: d.clave.slice(-4), usadaEn: null });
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
        <li>En un chat nuevo, pega el pedido que copias desde la licitación.</li>
      </ol>
    </Modal>
  );
}
