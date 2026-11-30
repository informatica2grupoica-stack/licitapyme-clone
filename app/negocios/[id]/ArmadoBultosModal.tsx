'use client';

// Etiquetas de despacho de una nota de venta de Obuma: se confirma el destinatario, se marca con clic qué va en cada bulto y se imprime
// una etiqueta por bulto con SOLO su contenido. Se puede guardar e imprimir a medias (se avisa lo que queda fuera); no deja imprimir con un bulto vacío.
import { useEffect, useRef, useState } from 'react';
import { Modal } from '@/app/components/ui/Modal';
import { useToast } from '@/app/components/ui/toast';
import { useConfirm } from '@/app/components/ui/confirm';
import { Boton } from '@/app/components/ui/kit/Boton';
import { Pestanas } from '@/app/components/ui/kit/Pestanas';
import { IconDownload as Descargar, IconPlus as Mas, IconLoader2 as Girando } from '@tabler/icons-react';
import {
  FORMATOS, MAX_BULTOS, asignado, leerOpcionesEtiqueta, revisarArmado,
  type Armado, type Destinatario, type FormatoEtiqueta, type LineaEtiqueta, type OpcionesEtiqueta,
} from '@/app/lib/compras-etiqueta-core';

const mensaje = (e: unknown) => (e instanceof Error ? e.message : 'Error desconocido');
const num = (n: number) => n.toLocaleString('es-CL', { maximumFractionDigits: 3 });
const SUAVE = 'text-tinta-2 dark:text-slate-400';
const ENTRADA = 'h-9 w-full rounded-lg border border-linea bg-white px-3 text-sm text-tinta outline-none focus:ring-2 focus:ring-marca/60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100';
const ROTULO = 'block mb-1 text-[13px] font-medium text-tinta dark:text-slate-200';
const CASILLA = 'h-4 w-4 rounded border-linea accent-[var(--color-marca)]';

const CAMPOS: { clave: keyof Destinatario; rotulo: string; opcional?: boolean; ancho?: boolean }[] = [
  { clave: 'nombre', rotulo: 'Destinatario', ancho: true }, { clave: 'direccion', rotulo: 'Dirección de despacho', ancho: true },
  { clave: 'comuna', rotulo: 'Comuna', opcional: true }, { clave: 'atencion', rotulo: 'Quién recibe', opcional: true },
  { clave: 'telefono', rotulo: 'Teléfono', opcional: true }, { clave: 'ordenCompra', rotulo: 'Orden de compra', opcional: true },
  { clave: 'guia', rotulo: 'Guía de despacho', opcional: true },
];
const OPCIONES: { clave: 'logo' | 'sku' | 'nombre' | 'nroNota' | 'licitacion'; rotulo: string }[] = [
  { clave: 'logo', rotulo: 'Logo de la empresa' }, { clave: 'nroNota', rotulo: 'N° de nota de venta' }, { clave: 'licitacion', rotulo: 'Código de la licitación' },
  { clave: 'sku', rotulo: 'SKU' }, { clave: 'nombre', rotulo: 'Nombre del producto' },
];

interface Respuesta { lineas: LineaEtiqueta[]; armado: Armado; otraDireccion: string; guardado: boolean; guardadoPor: string | null; aviso: string; error?: string }

export function ArmadoBultosModal({ url, nota, puedeOperar, onCerrar }: { url: string; nota: { id: string; folio: string }; puedeOperar: boolean; onCerrar: () => void }) {
  const toast = useToast();
  const confirmar = useConfirm();
  const [datos, setDatos] = useState<Respuesta | null>(null);
  const [armado, setArmado] = useState<Armado | null>(null);
  const [error, setError] = useState('');
  const [actual, setActual] = useState(0);
  const [op, setOp] = useState<OpcionesEtiqueta>(() => leerOpcionesEtiqueta({}));
  const [vista, setVista] = useState('');
  const [problemas, setProblemas] = useState<string[]>([]);
  const [cambios, setCambios] = useState(false);
  const [ocupado, setOcupado] = useState<'' | 'ver' | 'bajar' | 'guardar'>('');
  const urlVista = useRef('');

  useEffect(() => {
    let vivo = true;
    fetch(`${url}?notaId=${nota.id}&armado=1`, { cache: 'no-store' })
      .then(async r => { const d: Respuesta = await r.json(); if (!r.ok) throw new Error(d.error || 'No se pudo cargar la nota.'); if (vivo) { setDatos(d); setArmado(d.armado); } })
      .catch(e => { if (vivo) setError(mensaje(e)); });
    return () => { vivo = false; if (urlVista.current) URL.revokeObjectURL(urlVista.current); };
  }, [url, nota.id]);

  // Cualquier cambio deja la vista previa vieja: se quita para no imprimir algo que ya no corresponde.
  const limpiarVista = () => { setVista(''); setProblemas([]); };
  const modificar = (a: Armado) => { setArmado(a); setCambios(true); limpiarVista(); };

  const poner = (linea: number, cantidad: number) => {
    if (!armado || !datos) return;
    modificar({ ...armado, bultos: armado.bultos.map((b, k) => k !== actual ? b : {
      items: [...b.items.filter(i => i.linea !== linea), ...(cantidad > 0 ? [{ linea, sku: datos.lineas[linea].sku, cantidad }] : [])].sort((x, y) => x.linea - y.linea),
    }) });
  };
  const enEste = (linea: number) => armado?.bultos[actual]?.items.find(i => i.linea === linea)?.cantidad ?? 0;
  const falta = (linea: number) => (datos && armado ? Math.max(0, Math.round((datos.lineas[linea].cantidad - asignado(armado.bultos, linea)) * 1000) / 1000) : 0);
  const faltanTotal = datos && armado ? Math.round(datos.lineas.reduce((s, _, i) => s + falta(i), 0) * 1000) / 1000 : 0;

  function ponerResto() {
    if (!armado || !datos) return;
    modificar({ ...armado, bultos: armado.bultos.map((b, k) => k !== actual ? b : {
      items: datos.lineas.map((l, i) => ({ linea: i, sku: l.sku, cantidad: Math.round((enEste(i) + falta(i)) * 1000) / 1000 })).filter(x => x.cantidad > 0),
    }) });
  }
  function agregarBulto() {
    if (!armado || armado.bultos.length >= MAX_BULTOS) return;
    setActual(armado.bultos.length);
    modificar({ ...armado, bultos: [...armado.bultos, { items: [] }] });
  }
  function quitarBulto() {
    if (!armado || armado.bultos.length === 1) return;
    modificar({ ...armado, bultos: armado.bultos.filter((_, k) => k !== actual) });
    setActual(Math.max(0, actual - 1));
  }

  async function pedirPdf(descargar: boolean) {
    if (!armado || !datos) return;
    const p = revisarArmado(datos.lineas, armado);
    if (p.length) { setVista(''); setProblemas(p); return; }
    setOcupado(descargar ? 'bajar' : 'ver');
    try {
      const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ notaId: nota.id, armado, opciones: op, descargar }) });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'No se pudieron generar las etiquetas.');
      const u = URL.createObjectURL(await r.blob());
      if (descargar) {
        const a = document.createElement('a'); a.href = u; a.download = `etiquetas-nota-venta-${nota.folio}.pdf`; a.click();
        setTimeout(() => URL.revokeObjectURL(u), 10_000);
      } else {
        if (urlVista.current) URL.revokeObjectURL(urlVista.current);
        urlVista.current = u; setVista(u);
      }
      setProblemas([]);
    } catch (e) { setProblemas([mensaje(e)]); }
    finally { setOcupado(''); }
  }

  async function guardar() {
    setOcupado('guardar');
    try {
      const r = await fetch(url, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ notaId: nota.id, armado }) });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'No se pudo guardar.');
      setCambios(false); toast.success('Armado guardado', 'Al volver a abrir esta nota aparece igual.');
    } catch (e) { toast.error('No se pudo guardar el armado', mensaje(e)); }
    finally { setOcupado(''); }
  }

  async function cerrar() {
    if (ocupado) return;
    if (cambios && puedeOperar && !(await confirmar({ titulo: '¿Cerrar sin guardar?', mensaje: 'Se pierde el armado de bultos que no has guardado.', confirmarLabel: 'Cerrar sin guardar', peligro: true }))) return;
    onCerrar();
  }

  const girador = <Girando size={16} className="animate-spin" />;
  const bulto = armado?.bultos[actual];

  return (
    <Modal open onClose={cerrar} sinCerrar={!!ocupado} size="lg" title={`Etiquetas de despacho · nota de venta N° ${nota.folio}`}
      subtitle="Marca qué va en cada bulto. Sale una etiqueta por bulto, solo con su contenido."
      footer={armado && (
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <div>{puedeOperar && <Boton onClick={guardar} disabled={!!ocupado} icono={ocupado === 'guardar' ? girador : undefined}>{ocupado === 'guardar' ? 'Guardando…' : 'Guardar armado'}</Boton>}</div>
          <div className="flex flex-wrap gap-2">
            <Boton onClick={cerrar} disabled={!!ocupado}>Cerrar</Boton>
            <Boton onClick={() => pedirPdf(false)} disabled={!!ocupado} icono={ocupado === 'ver' ? girador : undefined}>Ver etiquetas</Boton>
            <Boton variante="primario" onClick={() => pedirPdf(true)} disabled={!!ocupado} icono={ocupado === 'bajar' ? girador : <Descargar size={16} stroke={1.75} />}>Descargar PDF</Boton>
          </div>
        </div>
      )}>
      {error && <p className="text-sm text-urgente">{error}</p>}
      {!armado && !error && <div className="h-40 rounded-lg bg-slate-100 dark:bg-slate-800" />}
      {armado && datos && bulto && (
        <div className="space-y-4">
          {datos.aviso && <p className="text-xs text-alerta">{datos.aviso}</p>}
          {datos.guardado && <p className={`text-xs ${SUAVE}`}>Armado guardado{datos.guardadoPor ? ` por ${datos.guardadoPor}` : ''}.</p>}

          <fieldset>
            <legend className="mb-2 text-[13px] font-semibold text-tinta dark:text-slate-100">A dónde va</legend>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {CAMPOS.map(c => (
                <label key={c.clave} className={`block min-w-0 ${c.ancho ? 'sm:col-span-2' : ''}`}>
                  <span className={ROTULO}>{c.rotulo}{c.opcional && <span className={`font-normal ${SUAVE}`}> (opcional)</span>}</span>
                  <input value={armado.destinatario[c.clave]} onChange={e => modificar({ ...armado, destinatario: { ...armado.destinatario, [c.clave]: e.target.value } })} className={ENTRADA} />
                  {c.clave === 'direccion' && datos.otraDireccion && <span className="mt-1 block text-xs text-alerta">La nota de Obuma tiene otra dirección: {datos.otraDireccion}. Confirma cuál es la de despacho.</span>}
                </label>
              ))}
            </div>
          </fieldset>

          <div className="border-t border-linea pt-3 dark:border-slate-800">
            <div className="flex flex-wrap items-center gap-2">
              {armado.bultos.map((b, k) => (
                <button key={k} type="button" aria-pressed={k === actual} onClick={() => setActual(k)}
                  className={`h-9 rounded-lg border px-3 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-marca/60 ${k === actual ? 'border-marca bg-marca-suave text-marca dark:bg-teal-950 dark:text-teal-300' : 'border-linea text-tinta-2 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-white/[0.04]'}`}>
                  Bulto {k + 1} <span className="font-normal tabular-nums">· {num(b.items.reduce((s, i) => s + i.cantidad, 0))} un.</span>
                </button>
              ))}
              <Boton tamano="sm" onClick={agregarBulto} icono={<Mas size={16} stroke={1.75} />}>Agregar bulto</Boton>
            </div>
            <p className={`mt-2 text-xs ${faltanTotal ? 'text-alerta' : 'text-exito'}`} aria-live="polite">
              {faltanTotal ? `Quedan ${num(faltanTotal)} unidades sin bulto. Puedes imprimir igual: no saldrán en ninguna etiqueta.` : 'Todas las unidades están asignadas.'}
            </p>
            <ul className="mt-2 divide-y divide-linea border-y border-linea dark:divide-slate-800 dark:border-slate-800">
              {datos.lineas.map((l, i) => {
                const aqui = enEste(i), libre = falta(i), maximo = Math.round((aqui + libre) * 1000) / 1000;
                return (
                  <li key={i} className="flex items-center gap-3 py-2">
                    <input type="checkbox" className={CASILLA} checked={aqui > 0} disabled={maximo <= 0} aria-label={`Incluir ${l.nombre} en el bulto ${actual + 1}`}
                      onChange={e => poner(i, e.target.checked ? maximo : 0)} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm text-tinta dark:text-slate-100" title={l.nombre}>{l.nombre}</span>
                      <span className={`block text-xs ${libre ? 'text-alerta' : 'text-exito'}`}>{libre ? `Faltan ${num(libre)} de ${num(l.cantidad)}` : `Completo (${num(l.cantidad)})`}{l.sku && <span className={`ml-2 font-mono ${SUAVE}`}>{l.sku}</span>}</span>
                    </span>
                    <input type="number" min={0} max={maximo} step="any" value={aqui || ''} placeholder="0" disabled={maximo <= 0} aria-label={`Cantidad de ${l.nombre} en el bulto ${actual + 1}`}
                      onChange={e => poner(i, Math.min(maximo, Math.max(0, Number(e.target.value) || 0)))} className={`${ENTRADA} !w-24 text-right tabular-nums`} />
                  </li>
                );
              })}
            </ul>
            <div className="mt-2 flex flex-wrap gap-2">
              <Boton tamano="sm" onClick={ponerResto} disabled={!faltanTotal}>Poner aquí todo lo que falta</Boton>
              <Boton tamano="sm" onClick={quitarBulto} disabled={armado.bultos.length === 1}>Eliminar este bulto</Boton>
            </div>
          </div>

          <div className="space-y-3 border-t border-linea pt-3 dark:border-slate-800">
            <div>
              <span className={ROTULO}>Tamaño del papel</span>
              <Pestanas id="formato-etiqueta" valor={op.formato} onCambio={(v: FormatoEtiqueta) => { setOp(o => ({ ...o, formato: v })); limpiarVista(); }}
                opciones={(Object.keys(FORMATOS) as FormatoEtiqueta[]).map(k => ({ valor: k, etiqueta: FORMATOS[k].nombre }))} />
            </div>
            <div className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-3">
              {OPCIONES.map(o => (
                <label key={o.clave} className="flex items-center gap-2 text-[13px] text-tinta-2 dark:text-slate-300">
                  <input type="checkbox" className={CASILLA} checked={op[o.clave]} onChange={e => { setOp(p => ({ ...p, [o.clave]: e.target.checked })); limpiarVista(); }} />{o.rotulo}
                </label>
              ))}
            </div>
          </div>

          {problemas.length > 0 && (
            <ul role="alert" ref={el => el?.scrollIntoView({ block: 'nearest' })} className="space-y-0.5 text-sm text-urgente">{problemas.map(p => <li key={p}>{p}</li>)}</ul>
          )}
          {vista && faltanTotal > 0 && <p className="text-xs text-alerta">Ojo: {num(faltanTotal)} unidades de la nota quedan fuera de estas etiquetas.</p>}
          {/* Sin el panel de miniaturas y ajustada al ancho; al cargar se desplaza para que se vea. */}
          {vista && <iframe title="Vista previa de las etiquetas" src={`${vista}#navpanes=0&view=FitH`} onLoad={e => e.currentTarget.scrollIntoView({ block: 'nearest' })}
            className="h-[26rem] w-full rounded-lg border border-linea dark:border-slate-700" />}
        </div>
      )}
    </Modal>
  );
}
