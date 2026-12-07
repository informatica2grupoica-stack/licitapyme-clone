'use client';

// PROVEEDORES POR CREAR EN OBUMA (pedido del dueño, 4-dic): la ficha llega leída de la cotización, con el documento al lado; la persona
// completa lo que falte, revisa y crea solo las marcadas. Lo editado queda en este navegador.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Modal } from '@/app/components/ui/Modal';
import { Boton } from '@/app/components/ui/kit/Boton';
import { Estado } from '@/app/components/ui/kit/Tarjeta';
import { useToast } from '@/app/components/ui/toast';
import { useConfirm } from '@/app/components/ui/confirm';
import { fetchJsonReintento } from '@/app/lib/fetch-reintento';
import { tipoDe } from '@/app/components/DocumentViewerModal';
import { verificarProveedores, olvidarProveedores } from '@/app/lib/compras-estado-proveedor';
import { frenosProveedor, type CamposProveedor } from '@/app/lib/compras-proveedor-propuesta-core';
import type { PropuestaProveedor } from '@/app/lib/compras-proveedor-propuesta';
import type { EstadoProveedor } from '@/app/lib/compras-oc-revision-core';
import type { ProveedorRevision } from './RevisionOcModal';
import { ElegirExtranjero } from './ElegirExtranjero';
import { esRutGenericoExtranjero } from '@/app/lib/rut-generico';
import { IconLoader2 as Loader2 } from '@tabler/icons-react';

interface Ficha { propuesta: PropuestaProveedor; campos: CamposProveedor; ningunoEsElMismo?: boolean; cuentaConfirmada?: boolean }

const campo = 'h-9 w-full min-w-0 rounded-lg border border-linea bg-white px-2 text-[13px] text-tinta outline-none focus:ring-2 focus:ring-marca/60 disabled:opacity-60 dark:bg-slate-900 dark:text-slate-100 dark:border-slate-700';
const ETIQUETAS: Array<[keyof CamposProveedor, string, boolean?]> = [
  ['rut', 'RUT'], ['razonSocial', 'Razón social'], ['contacto', 'Contacto'], ['telefono', 'Teléfono'], ['email', 'Correo'],
  ['giro', 'Giro', true], ['direccion', 'Dirección', true], ['comuna', 'Comuna', true],
];
const plano = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, '');

export function RevisionProveedoresModal({ negocioId, puedeOperar, oculta, pasos, onCerrar, onCambio, onSeguir }: {
  negocioId: number; puedeOperar: boolean; oculta?: (p: ProveedorRevision) => boolean; pasos?: React.ReactNode;
  onCerrar: () => void; onCambio: () => void; onSeguir?: () => void;
}) {
  const toast = useToast();
  const confirmar = useConfirm();
  const clave = `prov-revision-${negocioId}`;
  const [proveedores, setProveedores] = useState<ProveedorRevision[] | null>(null);
  const [estados, setEstados] = useState<Record<string, EstadoProveedor>>({});
  const [fichas, setFichas] = useState<Record<string, Ficha>>({});
  const [errores, setErrores] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [marcados, setMarcados] = useState<string[]>([]);
  const [viendo, setViendo] = useState<string | null>(null);
  const [bancos, setBancos] = useState<Array<{ id: string; nombre: string }>>([]);
  const [creando, setCreando] = useState<{ hechos: number; total: number } | null>(null);
  const [resultados, setResultados] = useState<Array<{ nombre: string; ok: boolean; texto: string }>>([]);
  const ocupado = useRef(false);
  const leyendo = useRef(new Set<string>());

  const cargar = useCallback(async () => {
    try {
      const d: any = await fetchJsonReintento(`/api/compras/${negocioId}/orden-compra-obuma`);
      if (!d.success) throw new Error(d.error || 'No se pudieron leer los proveedores.');
      const lista = (d.proveedores as ProveedorRevision[]).filter(p => !p.yaCreada && !p.ocRealObuma);
      setProveedores(lista); setError(null);
      await verificarProveedores(negocioId, lista, (n, e) => setEstados(x => ({ ...x, [n]: e })));
    } catch (e: any) { setError(e.message); }
  }, [negocioId]);
  useEffect(() => {
    try { setFichas(JSON.parse(localStorage.getItem(clave) || '{}')); } catch { /* guardado ilegible: se lee de nuevo */ }
    void cargar();
    fetch('/api/compras/proveedores/bancos').then(r => r.json()).then(d => { if (d.success) setBancos(d.bancos || []); }).catch(() => {});
  }, [clave, cargar]);
  useEffect(() => { if (Object.keys(fichas).length) localStorage.setItem(clave, JSON.stringify(fichas)); }, [clave, fichas]);

  const faltan = (proveedores ?? []).filter(p => !oculta?.(p) && ['sin_rut', 'no_existe'].includes(estados[p.proveedorNombre]));
  const verificando = Object.values(estados).includes('cargando');
  const sinConsultar = (proveedores ?? []).filter(p => !oculta?.(p) && estados[p.proveedorNombre] === 'error').length;

  // Las cotizaciones se leen de a dos.
  const porLeer = faltan.filter(p => !fichas[p.proveedorNombre] && !errores[p.proveedorNombre]).map(p => p.proveedorNombre);
  const firma = porLeer.join('|');
  const [vuelta, setVuelta] = useState(0);
  useEffect(() => {
    for (const p of faltan.filter(x => porLeer.includes(x.proveedorNombre))) {
      const n = p.proveedorNombre;
      if (leyendo.current.size >= 2 || leyendo.current.has(n)) continue;
      leyendo.current.add(n);
      void (async () => {
        try {
          const r = await fetch(`/api/compras/${negocioId}/proveedor-propuesta`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ proveedorNombre: n, proveedorRut: p.proveedorRut }) });
          const d = await r.json();
          if (!r.ok || !d.success) throw new Error(d.error || 'No se pudo leer la cotización');
          setFichas(x => ({ ...x, [n]: { propuesta: d.propuesta, campos: d.propuesta.campos } }));
        } catch (e: any) { setErrores(x => ({ ...x, [n]: e.message })); }
        finally { leyendo.current.delete(n); setVuelta(v => v + 1); }
      })();
    }
  }, [firma, vuelta]);   // eslint-disable-line react-hooks/exhaustive-deps

  const frenosDe = (n: string) => {
    const f = fichas[n];
    if (!f) return [errores[n] ? 'No se pudo leer la cotización' : 'Leyendo la cotización…'];
    if (f.propuesta.existente && plano(f.propuesta.existente.rut) === plano(f.campos.rut)) return [];
    return frenosProveedor(f.campos, { hayParecidos: !!f.propuesta.parecidos.length, ningunoEsElMismo: !!f.ningunoEsElMismo, cuentaConfirmada: !!f.cuentaConfirmada });
  };
  const listos = faltan.filter(p => !frenosDe(p.proveedorNombre).length);
  const elegidos = listos.filter(p => marcados.includes(p.proveedorNombre));
  const editar = (n: string, x: Partial<Ficha>) => setFichas(f => ({ ...f, [n]: { ...f[n], ...x } }));

  /** Proveedor sin RUT en la cotización: se guarda ahí, y si Obuma ya lo tiene queda enlazado. */
  const enlazar = async (nombre: string, rut: string, elegido?: { obumaId?: string; nombreObuma?: string }) => {
    const r = await fetch(`/api/compras/${negocioId}/orden-compra-obuma/proveedor`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ proveedorNombre: nombre, rut, ...elegido }) });
    const d = await r.json();
    if (!r.ok || !d.success) throw new Error(d.error || 'No se pudo guardar el RUT');
    return d as { existe: boolean; nombre: string };
  };
  const usarParecido = async (p: ProveedorRevision, s: { rut: string; razonSocial: string; obumaId?: string }) => {
    ocupado.current = true;
    const ok = await confirmar({ titulo: `¿Usar «${s.razonSocial}»?`, mensaje: `Es el proveedor que ya está en Obuma (RUT ${s.rut}). La cotización de «${p.proveedorNombre}» quedará con ese RUT y ese nombre.`, confirmarLabel: 'Usar este' });
    if (ok) try {
      await enlazar(p.proveedorNombre, s.rut, { obumaId: s.obumaId, nombreObuma: s.razonSocial });
      toast.success('Proveedor enlazado', s.razonSocial);
      olvidarProveedores(); await cargar(); onCambio();
    } catch (e: any) { toast.error('No se pudo enlazar', e.message); }
    ocupado.current = false;
  };

  const crear = async () => {
    const lote = elegidos;
    if (!lote.length) return;
    ocupado.current = true;
    const ok = await confirmar({
      titulo: lote.length === 1 ? '¿Crear 1 proveedor en Obuma?' : `¿Crear ${lote.length} proveedores en Obuma?`,
      mensaje: 'Se crean de verdad en Obuma, de a uno.', lista: lote.map(p => `${fichas[p.proveedorNombre].campos.razonSocial} · ${fichas[p.proveedorNombre].campos.rut}`), confirmarLabel: 'Crear en Obuma',
    });
    if (!ok) { ocupado.current = false; return; }
    setResultados([]); setCreando({ hechos: 0, total: lote.length });
    for (const [i, p] of lote.entries()) {
      const n = p.proveedorNombre, f = fichas[n], c = f.campos;
      let res: { ok: boolean; texto: string };
      try {
        let yaEstaba = false;
        if (!p.proveedorRut) yaEstaba = (await enlazar(n, c.rut)).existe;
        if (yaEstaba) res = { ok: true, texto: 'Ya estaba en Obuma con ese RUT: quedó enlazado.' };
        else {
          const banco = bancos.find(b => plano(c.banco).length > 3 && (plano(b.nombre).includes(plano(c.banco)) || plano(c.banco).includes(plano(b.nombre))));
          const conCuenta = !!c.nroCuenta.trim() && !!f.cuentaConfirmada;
          const r = await fetch(`/api/compras/${negocioId}/orden-compra-obuma/proveedor`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ rut: c.rut, razonSocial: c.razonSocial, contacto: c.contacto, telefono: c.telefono, email: c.email, giro: c.giro, direccion: c.direccion, comuna: c.comuna, pais: esRutGenericoExtranjero(c.rut) ? '' : 'CHILE',
              ...(conCuenta ? { bancoCuenta: banco?.id ?? '', tipoCuenta: c.tipoCuenta, nroCuenta: c.nroCuenta } : {}) }),
          });
          const d = await r.json().catch(() => ({}));
          if (!r.ok || !d.success) throw new Error(d.error || 'No se pudo crear. Antes de reintentar, mira en Obuma si quedó creado.');
          // Extranjero creado con otro nombre: se enlaza, porque por RUT no se puede encontrar.
          if (esRutGenericoExtranjero(c.rut)) await enlazar(n, c.rut, { nombreObuma: c.razonSocial }).catch(() => {});
          res = { ok: true, texto: conCuenta ? 'Creado. Obuma no guarda la cuenta bancaria por su API: complétala allá (en Licitank quedó guardada).' : 'Creado en Obuma.' };
        }
      } catch (e: any) { res = { ok: false, texto: e.message }; }
      setResultados(x => [...x, { nombre: c.razonSocial, ...res }]);
      setCreando({ hechos: i + 1, total: lote.length });
    }
    setMarcados([]); olvidarProveedores();
    await cargar();
    setCreando(null); ocupado.current = false; onCambio();
  };

  return (
    <Modal open onClose={() => { if (!ocupado.current) onCerrar(); }} sinCerrar={!!creando} size="xl" title="Proveedores por crear en Obuma"
      subtitle="La ficha llega leída de la cotización. Completa lo que falte, revisa contra el documento y crea los marcados. Nada se crea solo."
      footer={<>
        <span className="mr-auto text-xs text-tinta-2 dark:text-slate-400 tabular-nums">{proveedores ? `${faltan.length} por crear · ${listos.length} ${listos.length === 1 ? 'completo' : 'completos'} · ${elegidos.length} ${elegidos.length === 1 ? 'marcado' : 'marcados'}` : ''}</span>
        <Boton variante="fantasma" onClick={onCerrar} disabled={!!creando}>Cerrar</Boton>
        {onSeguir && !elegidos.length && <Boton onClick={onSeguir} disabled={!!creando}>Seguir con las órdenes</Boton>}
        <Boton variante="primario" onClick={() => void crear()} disabled={!puedeOperar || !elegidos.length || !!creando} icono={creando ? <Loader2 size={16} className="animate-spin" /> : undefined}>
          {creando ? `Creando ${creando.hechos} de ${creando.total}…` : `Crear los marcados (${elegidos.length})`}
        </Boton>
      </>}>
      <div className="@container space-y-3" data-testid="revision-proveedores">
        {pasos && <fieldset disabled={!!creando} className="min-w-0">{pasos}</fieldset>}
        {error && <p className="text-[13px] text-urgente">{error} <button type="button" onClick={() => void cargar()} className="font-medium text-marca underline">Reintentar</button></p>}
        {(!proveedores || verificando) && !error && <p className="flex items-center justify-center gap-2 py-4 text-[13px] text-tinta-2"><Loader2 size={16} className="animate-spin" /> Buscando en Obuma qué proveedores faltan…</p>}
        {resultados.length > 0 && (
          <ul className="rounded-xl border border-linea dark:border-slate-700 px-4 py-3 space-y-1 text-[13px]" role="status" data-testid="revision-prov-resultados">
            {resultados.map((r, i) => <li key={i}><Estado color={r.ok ? '#059669' : '#dc2626'}><b className="font-medium text-tinta dark:text-slate-100">{r.nombre}</b></Estado> <span className={r.ok ? 'text-tinta-2 dark:text-slate-300' : 'text-urgente'}>{r.texto}</span></li>)}
          </ul>
        )}
        {!verificando && sinConsultar > 0 && <p className="text-[13px] text-alerta">{sinConsultar === 1 ? 'No se pudo consultar 1 proveedor en Obuma.' : `No se pudo consultar ${sinConsultar} proveedores en Obuma.`} <button type="button" onClick={() => void cargar()} className="font-medium text-marca underline">Reintentar</button></p>}
        {proveedores && !verificando && !faltan.length && !sinConsultar && <p className="py-8 text-center text-[13px] text-tinta-2">Todos los proveedores de las órdenes pendientes ya están en Obuma.</p>}
        {faltan.length > 1 && listos.length > 0 && <Boton tamano="sm" onClick={() => setMarcados(listos.map(p => p.proveedorNombre))} disabled={!!creando}>{listos.length === 1 ? 'Marcar el completo' : `Marcar los ${listos.length} completos`}</Boton>}
        {faltan.map(p => {
          const n = p.proveedorNombre, f = fichas[n], frenos = frenosDe(n), listo = !frenos.length, doc = f?.propuesta.documento;
          const inline = doc ? `/api/proxy?url=${encodeURIComponent(doc.url)}&inline=1` : '';
          const ver = viendo === n && !!doc;
          return (
            <section key={n} className="rounded-xl border border-linea bg-white shadow-tarjeta px-4 py-3.5 space-y-2.5 dark:bg-slate-900 dark:border-slate-800" data-testid="revision-prov">
              <div className="flex items-start gap-3 flex-wrap">
                <input type="checkbox" className="mt-1 h-4 w-4 accent-teal-700 disabled:opacity-40" checked={listo && marcados.includes(n)} disabled={!listo || !!creando}
                  onChange={e => setMarcados(m => e.target.checked ? [...m, n] : m.filter(x => x !== n))} aria-label={`Marcar ${n}`} />
                <div className="flex-1 min-w-[220px]">
                  <p className="text-[14px] font-semibold text-tinta dark:text-slate-50">{n}</p>
                  <p className="text-xs text-tinta-2 dark:text-slate-300"><Estado color={listo ? '#059669' : '#d97706'}>{listo ? 'Completo para crear' : 'Antes de crear:'}</Estado>{!listo && <span className="text-alerta"> {frenos.join(' · ')}</span>}</p>
                </div>
                {doc && <Boton tamano="sm" onClick={() => setViendo(ver ? null : n)} aria-expanded={ver}>{ver ? 'Ocultar cotización' : 'Ver cotización'}</Boton>}
              </div>
              {errores[n] && <p className="text-xs text-urgente">{errores[n]} <button type="button" className="font-medium text-marca underline" onClick={() => setErrores(({ [n]: _, ...r }) => r)}>Leer de nuevo</button></p>}
              {f && (
                <div className={ver ? 'grid gap-3 @4xl:grid-cols-2' : ''}>
                  <div className="space-y-2.5">
                    {f.propuesta.aviso && <p className="text-xs text-alerta">{f.propuesta.aviso}</p>}
                    {f.propuesta.existente && <p className="text-xs text-tinta-2">Ya está en Obuma como «{f.propuesta.existente.razonSocial}»: márcalo para enlazarlo.</p>}
                    {f.propuesta.parecidos.length > 0 && (
                      <div className="space-y-1 text-xs">
                        <p className="font-medium text-urgente">En Obuma hay proveedores con nombre parecido:</p>
                        {f.propuesta.parecidos.map(s => (
                          <p key={s.rut + s.razonSocial} className="flex items-center gap-2 flex-wrap text-tinta dark:text-slate-200">{s.razonSocial} · {s.rut || 'sin RUT'}
                            {(!p.proveedorRut || esRutGenericoExtranjero(p.proveedorRut)) && s.rut && <button type="button" className="font-medium text-marca" disabled={!puedeOperar || !!creando} onClick={() => void usarParecido(p, s)}>Usar este</button>}</p>
                        ))}
                        <label className="flex items-center gap-1.5 text-tinta dark:text-slate-200"><input type="checkbox" className="accent-teal-700" checked={!!f.ningunoEsElMismo} onChange={e => editar(n, { ningunoEsElMismo: e.target.checked })} /> Ninguno es el mismo: crear uno nuevo</label>
                      </div>
                    )}
                    {esRutGenericoExtranjero(f.campos.rut) && (
                      <ElegirExtranjero nombre={n} disabled={!puedeOperar || !!creando} onElegir={x => void usarParecido(p, { rut: '55.555.555-5', razonSocial: x.nombre, obumaId: x.obumaId })} />
                    )}
                    <div className={`grid gap-2 @xl:grid-cols-2 ${ver ? '' : '@4xl:grid-cols-4'}`}>
                      {ETIQUETAS.map(([k, titulo, opcional]) => (
                        <label key={k}><span className="block text-[11px] text-tinta-2 dark:text-slate-400 mb-0.5">{titulo}{opcional ? ' (opcional)' : ''}{f.propuesta.origen[k] && f.campos[k] === f.propuesta.campos[k] ? ` · de la ${f.propuesta.origen[k] === 'ficha' ? 'ficha' : 'cotización'}` : ''}</span>
                          <input className={campo} value={f.campos[k]} disabled={!!creando || (k === 'rut' && !!p.proveedorRut)} onChange={e => editar(n, { campos: { ...f.campos, [k]: e.target.value } })} /></label>
                      ))}
                    </div>
                    <fieldset className="border-t border-linea dark:border-slate-800 pt-2 space-y-1.5">
                      <legend className="sr-only">Cuenta para pagarle</legend>
                      <p className="text-[11px] text-tinta-2 dark:text-slate-400">Cuenta para pagarle (opcional){f.propuesta.origen.nroCuenta ? ' · leída de la cotización' : ''}</p>
                      <div className="grid gap-2 @xl:grid-cols-3">
                        {([['banco', 'Banco'], ['tipoCuenta', 'Tipo de cuenta'], ['nroCuenta', 'N° de cuenta']] as const).map(([k, titulo]) => (
                          <input key={k} className={campo} placeholder={titulo} aria-label={titulo} value={f.campos[k]} disabled={!!creando} onChange={e => editar(n, { campos: { ...f.campos, [k]: e.target.value }, cuentaConfirmada: false })} />
                        ))}
                      </div>
                      {f.campos.nroCuenta.trim() && <label className="flex items-center gap-1.5 text-xs text-tinta dark:text-slate-200"><input type="checkbox" className="accent-teal-700" checked={!!f.cuentaConfirmada} disabled={!!creando} onChange={e => editar(n, { cuentaConfirmada: e.target.checked })} /> Revisé la cuenta número por número contra la cotización</label>}
                    </fieldset>
                  </div>
                  {ver && (tipoDe(doc!.nombre, doc!.url) === 'img'
                    ? <img src={inline} alt={doc!.nombre} className="w-full max-h-[70vh] object-contain rounded-lg border border-linea" />
                    : <iframe src={`${inline}#view=FitH`} title={doc!.nombre} className="w-full h-[70vh] rounded-lg border border-linea bg-white" />)}
                </div>
              )}
            </section>
          );
        })}
      </div>
    </Modal>
  );
}
