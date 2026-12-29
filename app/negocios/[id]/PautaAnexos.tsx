'use client';

// La pauta que se revisa antes de «Generar con Claude»: qué se oferta, qué plazo y garantía se prometen y qué sigue abierto.
import { useEffect, useState } from 'react';
import { Modal } from '@/app/components/ui/Modal';
import { Boton } from '@/app/components/ui/kit/Boton';
import { Estado } from '@/app/components/ui/kit/Tarjeta';
import { Esqueleto } from '@/app/components/ui/kit/Estructura';
import { avisoDePlazo, type PautaAnexos as Pauta, type ProductoPauta } from '@/app/lib/anexos-pauta-core';

const CAMPO = 'w-full h-9 rounded-lg border border-linea bg-white px-3 text-sm text-tinta focus:outline-none focus:ring-2 focus:ring-marca/60 dark:bg-slate-900 dark:border-slate-700 dark:text-slate-100';

function Campo({ id, rotulo, valor, onChange, porque, aviso, ejemplo }: { id: string; rotulo: string; valor: string; onChange: (v: string) => void; porque: string; aviso?: string; ejemplo: string }) {
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-[13px] font-medium text-tinta dark:text-slate-200">{rotulo}</label>
      <input id={id} value={valor} onChange={e => onChange(e.target.value)} maxLength={300} placeholder={ejemplo} aria-describedby={`${id}-porque`} className={CAMPO} />
      <p id={`${id}-porque`} className="mt-1 text-xs leading-relaxed text-tinta-2 dark:text-slate-400">{valor.trim() ? '' : 'Vacío: queda en blanco en el anexo. '}{porque}</p>
      {aviso && <p role="alert" className="mt-1 text-xs font-medium text-urgente">{aviso}.</p>}
    </div>
  );
}

function Productos({ titulo, filas, abierto = false, nota }: { titulo: string; filas: ProductoPauta[]; abierto?: boolean; nota?: string }) {
  if (!filas.length) return null;
  return (
    <details open={abierto} className="border-t border-linea py-3 dark:border-slate-800">
      <summary className="cursor-pointer rounded text-[13px] font-semibold text-tinta focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-marca/60 dark:text-slate-100">
        {titulo} <span className="text-xs font-semibold tabular-nums text-tinta-2 dark:text-slate-400">{filas.length}</span>
      </summary>
      {nota && <p className="mt-1 text-xs text-tinta-2 dark:text-slate-400">{nota}</p>}
      <ul className="mt-1.5 max-h-56 divide-y divide-linea overflow-y-auto dark:divide-slate-800">
        {filas.map(f => (
          <li key={f.numero} className="py-1.5 text-[13px]">
            <p className="text-tinta dark:text-slate-100"><span className="tabular-nums text-tinta-2 dark:text-slate-400">Ítem {f.numero}</span> · {f.producto}</p>
            {(f.marca || f.modelo) && <p className="text-xs text-tinta-2 dark:text-slate-400">{[f.marca && `Marca ${f.marca}`, f.modelo && `Modelo ${f.modelo}`].filter(Boolean).join(' · ')}</p>}
          </li>
        ))}
      </ul>
    </details>
  );
}

export function PautaAnexos({ negocioId, onClose, onGenerar }: { negocioId: number; onClose: () => void; onGenerar: (revisado: { plazo: string; garantia: string }) => Promise<boolean> }) {
  const [pauta, setPauta] = useState<Pauta | null>(null);
  const [error, setError] = useState('');
  const [plazo, setPlazo] = useState('');
  const [garantia, setGarantia] = useState('');
  const [enviando, setEnviando] = useState(false);

  useEffect(() => {
    let vivo = true;
    fetch(`/api/negocios/${negocioId}/anexos-claude/pauta`, { cache: 'no-store' }).then(async r => {
      const d = await r.json().catch(() => ({}));
      if (!vivo) return;
      if (!r.ok || !d.pauta) { setError(d.error || 'No se pudo armar la pauta. Cierra e intenta de nuevo.'); return; }
      setPauta(d.pauta); setPlazo(d.pauta.plazo.propuesto); setGarantia(d.pauta.garantia.propuesta);
    }).catch(() => { if (vivo) setError('No se pudo armar la pauta. Cierra e intenta de nuevo.'); });
    return () => { vivo = false; };
  }, [negocioId]);

  const generar = async () => {
    setEnviando(true);
    if (!(await onGenerar({ plazo: plazo.trim(), garantia: garantia.trim() }))) setEnviando(false);
  };

  return (
    <Modal open onClose={onClose} title="Revisa la pauta antes de generar" subtitle="Claude llena los anexos con esto. Los precios salen del costeo."
      footer={<div className="flex justify-end gap-2">
        <Boton variante="secundario" onClick={onClose} disabled={enviando}>Cancelar</Boton>
        <Boton variante="primario" onClick={generar} disabled={!pauta || enviando}>{enviando ? 'Enviando…' : 'Generar con esta pauta'}</Boton>
      </div>}>
      {error ? <p role="alert" className="text-sm text-urgente">{error}</p>
        : !pauta ? <div className="space-y-3" aria-busy="true"><Esqueleto className="h-14" /><Esqueleto className="h-14" /><Esqueleto className="h-32" /></div>
        : (
          <div className="space-y-4">
            {!pauta.aprobados.length && <p role="status" className="text-[13px] font-medium text-alerta">
              {pauta.usaAuditor ? 'Ningún producto está aprobado todavía' : 'El Auditor no se ha usado en este negocio'}: marca, modelo y «cumple» quedarán en blanco.
            </p>}
            <Campo id="pauta-plazo" rotulo="Plazo de entrega a ofrecer" valor={plazo} onChange={setPlazo} ejemplo="Ej.: 10 días hábiles" porque={pauta.plazo.porque} aviso={avisoDePlazo(plazo, pauta.plazo)} />
            <Campo id="pauta-garantia" rotulo="Garantía de los productos" valor={garantia} onChange={setGarantia} ejemplo="Ej.: 12 meses" porque={pauta.garantia.porque} />
            {pauta.dudas.length > 0 && (
              <section aria-label="Falta resolver">
                <h3 className="text-[13px] font-semibold text-tinta dark:text-slate-100">Falta resolver <span className="text-xs tabular-nums text-tinta-2 dark:text-slate-400">{pauta.dudas.length}</span></h3>
                <ul className="mt-1 max-h-64 divide-y divide-linea overflow-y-auto dark:divide-slate-800">
                  {pauta.dudas.map((d, i) => (
                    <li key={i} className="py-1.5 text-[13px] leading-relaxed text-tinta-2 dark:text-slate-300">
                      <span className="mr-2 text-xs"><Estado color={d.grave ? '#dc2626' : '#d97706'}>{d.grave ? 'Importante' : 'Por confirmar'}</Estado></span>{d.texto}
                    </li>
                  ))}
                </ul>
                <p className="mt-1 text-xs text-tinta-2 dark:text-slate-400">Puedes generar igual: Claude deja en blanco lo que no esté resuelto.</p>
              </section>
            )}
            <div>
              <Productos titulo="Se ofertan, aprobados" filas={pauta.aprobados} abierto={pauta.aprobados.length <= 8} />
              <Productos titulo="Se ofertan, sin aprobar" filas={pauta.sinAprobar} nota="Su marca, modelo y «cumple» quedan en blanco." />
              <Productos titulo="No se ofertan" filas={pauta.noOfertados} />
            </div>
          </div>
        )}
    </Modal>
  );
}
