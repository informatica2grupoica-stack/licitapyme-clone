'use client';

// «Generar anexo» para un formulario de oferta en Excel (Pre-postulación). Un solo paso: elegir si va firmado y
// generar. El servidor pone datos de la empresa, precios netos del costeo, totales y firma (mismo motor que el
// borrador de Claude); lo que no puede saber queda en blanco y se muestra al terminar para llenarlo a mano.
import { useState } from 'react';
import { Modal } from '@/app/components/ui/Modal';
import { IconLoader2 as Loader2, IconFileSpreadsheet as FileSpreadsheet, IconAlertTriangle as AlertTriangle, IconCheck as Check } from '@tabler/icons-react';

export interface AnexoExcelDoc { id: number; nombre: string; url: string }

interface Resultado {
  archivo: { nombre: string; url: string };
  completados: number;
  totalNeto: number | null;
  avisos: string[];
  casillasEnBlanco: string[];
}

const clp = (n: number) => new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP', maximumFractionDigits: 0 }).format(n);

export function AnexoFormularioExcelModal({ doc, codigo, onClose, onGenerado }: {
  doc: AnexoExcelDoc | null;
  codigo: string;
  onClose: () => void;
  onGenerado: (archivo: { nombre: string; url: string }) => void;
}) {
  const [firmar, setFirmar] = useState(true);
  const [generando, setGenerando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resultado, setResultado] = useState<Resultado | null>(null);

  const cerrar = () => { if (!generando) { setError(null); setResultado(null); onClose(); } };

  const generar = async () => {
    if (!doc) return;
    setGenerando(true); setError(null);
    try {
      const r = await fetch('/api/anexos/generar-formulario-excel', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ codigo, documentoId: doc.id, firmar }),
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok || !data.success) { setError(data.error || 'No se pudo generar el anexo'); return; }
      setResultado(data as Resultado);
    } catch (e: any) {
      setError(e?.message || 'Error de red al generar el anexo');
    } finally { setGenerando(false); }
  };

  const terminar = () => {
    if (!resultado) return;
    const archivo = resultado.archivo;
    setResultado(null); setError(null);
    onGenerado(archivo);
  };

  return (
    <Modal open={doc != null} onClose={cerrar} size="md" title="Generar formulario en Excel" subtitle={doc?.nombre}>
      {!resultado ? (
        <div className="space-y-4">
          <p className="text-sm text-slate-600">
            Se llenan los datos de la empresa del negocio, los precios <b className="font-medium text-slate-800">netos</b> del costeo y los totales.
            Lo que depende de una decisión tuya (marca, modelo…) queda en blanco y te lo muestro al terminar.
          </p>
          <label className="flex items-start gap-2 text-sm text-slate-700">
            <input type="checkbox" checked={firmar} onChange={e => setFirmar(e.target.checked)} disabled={generando} className="mt-0.5" />
            <span>Poner la firma (y el timbre, si el anexo lo pide)</span>
          </label>
          {error && (
            <div className="flex items-start gap-2 px-3 py-2.5 bg-amber-50 border border-amber-200 rounded-xl">
              <AlertTriangle size={14} className="text-amber-500 flex-shrink-0 mt-0.5" />
              <p className="text-[12.5px] text-amber-800">{error}</p>
            </div>
          )}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={cerrar} disabled={generando} className="px-3.5 py-2 rounded-lg text-sm border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-40">Cancelar</button>
            <button type="button" onClick={generar} disabled={generando}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-sm font-medium bg-teal-700 text-white hover:bg-teal-800 disabled:opacity-60">
              {generando ? <Loader2 size={14} className="animate-spin" /> : <FileSpreadsheet size={14} />} {generando ? 'Generando…' : 'Generar'}
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <p className="flex items-center gap-2 text-sm font-medium text-emerald-700"><Check size={15} /> Generado: {resultado.completados} casillas{resultado.totalNeto != null ? ` · total neto ${clp(resultado.totalNeto)}` : ''}</p>
          {resultado.avisos.length > 0 && (
            <ul className="text-[12.5px] text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2 list-disc pl-6">
              {resultado.avisos.map(a => <li key={a}>{a}</li>)}
            </ul>
          )}
          {resultado.casillasEnBlanco.length > 0 && (
            <div className="text-[12.5px] text-slate-700">
              <p className="font-medium mb-1">Quedaron en blanco (llénalas a mano en el Excel):</p>
              <ul className="list-disc pl-6 max-h-40 overflow-y-auto">{resultado.casillasEnBlanco.map((c, i) => <li key={i}>{c}</li>)}</ul>
            </div>
          )}
          <div className="flex justify-end">
            <button type="button" onClick={terminar} className="px-3.5 py-2 rounded-lg text-sm font-medium bg-teal-700 text-white hover:bg-teal-800">Cargar al punto</button>
          </div>
        </div>
      )}
    </Modal>
  );
}
