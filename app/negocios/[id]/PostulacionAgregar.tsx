'use client';

// POSTULACIÓN › subir un anexo hecho fuera de LICITANK (a mano, firmado a puño y letra) y decir en qué caja de Mercado Público va.
// Usa las mismas rutas de siempre: sube a Documentos, crea un punto en el checklist (bloque = caja) y le carga el archivo.
import { useRef, useState } from 'react';
import { IconLoader2 as Loader2, IconUpload as Upload } from '@tabler/icons-react';
import { tituloDesdeArchivo } from '@/app/lib/anexos-traer';
import type { CategoriaArchivo } from '@/app/lib/anexos-claude-postulacion-core';

export const CAJAS_UI: Array<{ valor: CategoriaArchivo; label: string; bloque: string }> = [
  { valor: 'administrativo', label: 'Administrativos', bloque: 'ADMINISTRATIVO' },
  { valor: 'tecnico', label: 'Técnicos', bloque: 'TECNICO' },
  { valor: 'economico', label: 'Económicos', bloque: 'COMERCIAL' },
];

async function pedir(url: string, opciones: RequestInit) {
  const r = await fetch(url, opciones);
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || 'No se pudo completar la operación.');
  return d;
}
const json = (method: string, body: unknown): RequestInit => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

export function PostulacionAgregar({ negocioId, codigo, onListo }: { negocioId: number; codigo: string; onListo: () => Promise<void> }) {
  const [caja, setCaja] = useState<CategoriaArchivo>('administrativo');
  const [subiendo, setSubiendo] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);

  async function subir(files: FileList | null) {
    if (!files?.length) return;
    setSubiendo(true); setError(null);
    try {
      const fd = new FormData();
      fd.append('licitacionCodigo', codigo);
      for (const f of Array.from(files)) fd.append('files', f);
      const subida = await pedir('/api/documentos/subir', { method: 'POST', body: fd });
      const documentos: Array<{ url: string; nombre: string }> = subida.documentos ?? [];
      if (!documentos.length) throw new Error('No se pudo subir el archivo.');
      const base = `/api/negocios/${negocioId}/comercial`;
      for (const doc of documentos) {
        const punto = await pedir(base, json('POST', { accion: 'agregar', titulo: tituloDesdeArchivo(doc.nombre), bloque: CAJAS_UI.find(c => c.valor === caja)!.bloque, tipo: 'documento' }));
        await pedir(base, json('PATCH', { itemId: punto.itemId, accion: 'CARGAR', documentos: [{ url: doc.url, nombre: doc.nombre }] }));
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      await onListo().catch(() => {});
      setSubiendo(false);
      if (input.current) input.current.value = '';
    }
  }

  return (
    <div className="px-5 py-3 border-t border-zinc-100 dark:border-slate-800 flex items-center gap-2 flex-wrap">
      <span className="text-[12px] text-zinc-600">¿Hiciste un anexo a mano? Súbelo a la caja</span>
      <select value={caja} onChange={e => setCaja(e.target.value as CategoriaArchivo)} disabled={subiendo} aria-label="Caja de Mercado Público del archivo que vas a subir"
        className="h-8 rounded-lg border border-linea bg-white dark:bg-slate-900 px-2 text-[12px] text-tinta dark:text-slate-100">
        {CAJAS_UI.map(c => <option key={c.valor} value={c.valor}>{c.label}</option>)}
      </select>
      <button type="button" onClick={() => input.current?.click()} disabled={subiendo}
        className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-linea text-[12px] font-semibold text-marca hover:bg-marca-suave disabled:opacity-60">
        {subiendo ? <Loader2 size={13} className="animate-spin" /> : <Upload size={13} stroke={1.75} />}{subiendo ? 'Subiendo…' : 'Subir archivo'}
      </button>
      <input ref={input} type="file" multiple accept=".pdf,.doc,.docx,.xls,.xlsx" className="hidden" onChange={e => subir(e.target.files)} />
      {error && <p className="w-full text-[12px] text-rose-600">{error}</p>}
    </div>
  );
}
