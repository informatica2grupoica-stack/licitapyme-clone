'use client';

// CARGA MASIVA DE COTIZACIONES (24-sep-2026). Se sueltan varios PDF/imágenes a la vez; cada uno se
// sube, se lee con OCR y se registra como cotización con el MISMO camino que el formulario individual
// (POST /cotizaciones con solo el archivo: el servidor extrae proveedor, precio, plazo, flete… y, sin
// productos marcados a mano, el agente activo la homologa contra los productos ganados).
//
// NADA QUEDA SIN LEER (dueño, 24-dic-2026): va de a pocas, lo que falla se reintenta solo una vez, y lo que igual no se pudo leer queda en la
// lista con el motivo y el botón «Leer de nuevo». Los archivos que no se pueden subir también aparecen en la lista, con su nombre.
//
// Esto NO decide nada por sí solo: lo que la IA asignó queda a la vista, fila por fila, para que se
// revise — y cada cotización se puede corregir con "Asignar productos". Un documento del que no se
// puede identificar el proveedor NO se registra (se avisa), en vez de guardar una cotización a ciegas.
import { useState, useRef, useEffect } from 'react';
import { useToast } from '@/app/components/ui/toast';
import { PreguntaDolares } from './PreguntaDolares';
import { dolaresPorConfirmar } from '@/app/lib/compras-cotizacion-dolares-core';
import { yaRegistrada, esperaAsignacionMs } from '@/app/lib/carga-masiva-core';
import { RevisionCotizaciones } from './RevisionCotizaciones';
import type { CotizacionARevisar } from '@/app/lib/compras-revision-cotizacion-core';
import { IconLoader2 as Loader2, IconUpload as Upload, IconCircleCheck as CheckCircle2, IconAlertTriangle as AlertTriangle, IconClock as Clock } from '@tabler/icons-react';

interface ProductoLite { id: number; descripcion: string }
interface ItemCot { productoId: number; precioUnitario: number | null; cumple: string }
type ItemServidor = CotizacionARevisar['items'][number] & ItemCot;
type CotServidor = Omit<CotizacionARevisar, 'items'> & { archivoNombre?: string | null; precioUnitarioClp: number | null; homologadaAt: string | null; items: ItemServidor[]; notas?: string | null };

// 'sin_leer' = guardada, pero el documento no se pudo leer (o se leyó a medias). 'omitido' = no se puede subir (formato, peso).
type Estado = 'espera' | 'leyendo' | 'registrada' | 'sin_leer' | 'sin_proveedor' | 'error' | 'omitido';
interface Fila { key: string; file: File; estado: Estado; mensaje?: string; cotizacionId?: number }
const POR_LEER: Estado[] = ['sin_leer', 'error'];

const MAX_ARCHIVOS = 150;
const MAX_MB = 20;
// Los mismos formatos que entiende el lector (lectura-archivo.ts). Antes solo dejaba PDF e imagen y el Word/Excel se omitía.
const ACEPTA = ['.pdf', '.png', '.jpg', '.jpeg', '.webp', '.doc', '.docx', '.xls', '.xlsx', '.txt', '.csv'];
const CONCURRENCIA = 2; // el OCR + la IA son lentos y con cuota: de a dos, no todos a la vez
const PAUSA_REINTENTO_MS = 15_000; // antes de insistir con lo que falló: si el proveedor de IA pidió esperar, se le da aire
const pausa = (ms: number) => new Promise(res => setTimeout(res, ms));
const fmtCLP = (n: number | null | undefined) => n == null ? '—'
  : new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP', maximumFractionDigits: 0 }).format(n);
const CUMPLE_TXT: Record<string, string> = {
  CUMPLE: 'cumple', MEJORA: 'mejora', INFERIOR_NEGOCIABLE: 'inferior (negociable)',
  INFERIOR_INSALVABLE: 'inferior (insalvable)', NO_ES_EL_PRODUCTO: 'no es el producto',
};

export function CotizacionesMasivas({ negocioId, productos, onTerminado }: {
  negocioId: number; productos: ProductoLite[]; onTerminado: () => void | Promise<void>;
}) {
  const toast = useToast();
  const [filas, setFilas] = useState<Fila[]>([]);
  const [procesando, setProcesando] = useState(false);
  const [cotizaciones, setCotizaciones] = useState<Map<number, CotServidor>>(new Map());
  const [esperandoIA, setEsperandoIA] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const [respondiendoIva, setRespondiendoIva] = useState<number | null>(null);
  const cola = useRef<Fila[]>([]);
  const corriendo = useRef(false);
  const antes = useRef<Set<number> | null>(null);   // cotizaciones que ya había al partir la carga (null = no se alcanzó a saber)
  const filasRef = useRef<Fila[]>([]);            // la carga dura minutos: lee siempre la lista vigente
  // Los archivos en espera viven en esta pestaña: cerrarla a mitad de camino los dejaría sin leer.
  useEffect(() => {
    if (!procesando) return;
    const avisar = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener('beforeunload', avisar);
    return () => window.removeEventListener('beforeunload', avisar);
  }, [procesando]);

  // «¿Los precios son netos o con IVA?»: solo se pregunta cuando el documento no lo decía (la lectura deja el aviso «IVA sin confirmar» en las notas).
  const responderIva = async (cotizacionId: number, modo: 'neto' | 'con_iva') => {
    setRespondiendoIva(cotizacionId);
    try {
      const res = await fetch(`/api/compras/${negocioId}/cotizaciones/${cotizacionId}/iva`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ modo }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data.error || 'No se pudo guardar');
      toast.success(modo === 'neto' ? 'Precios confirmados como netos' : 'Precios pasados a neto', modo === 'neto' ? 'Quedan tal como los dice el documento.' : 'Se dividieron por 1,19.');
      const r = await fetch(`/api/compras/${negocioId}/cotizaciones`);
      const d = await r.json().catch(() => ({}));
      if (d.success) setCotizaciones(new Map<number, CotServidor>((d.cotizaciones as CotServidor[]).map(c => [c.id, c])));
      await onTerminado();
    } catch (e: any) { toast.error('No se pudo guardar la respuesta', e.message); } finally { setRespondiendoIva(null); }
  };

  const cambiarFilas = (hacer: (fs: Fila[]) => Fila[]) => { filasRef.current = hacer(filasRef.current); setFilas(filasRef.current); };
  const actualizar = (key: string, patch: Partial<Fila>) => cambiarFilas(fs => fs.map(f => f.key === key ? { ...f, ...patch } : f));

  const registrarUna = async (fila: Fila): Promise<number | null> => {
    actualizar(fila.key, { estado: 'leyendo' });
    try {
      const fd = new FormData();
      fd.set('file', fila.file);
      fd.set('origen', fila.file.type === 'application/pdf' ? 'pdf' : fila.file.type.startsWith('image/') ? 'imagen' : 'texto');
      const res = await fetch(`/api/compras/${negocioId}/cotizaciones`, { method: 'POST', body: fd });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success && data.sinLeer) {
        actualizar(fila.key, { estado: 'sin_leer', cotizacionId: data.id, mensaje: data.sinLeer });
        return data.id as number;
      }
      if (res.ok && data.success) {
        // Un documento que es ficha técnica (specs, sin precio ni proveedor) se guarda, pero se dice claro que no es una cotización.
        actualizar(fila.key, { estado: 'registrada', cotizacionId: data.id, mensaje: data.fichaTecnica ? 'Parece una ficha técnica, no una cotización (no trae precio ni proveedor). En la lista de cotizaciones te pregunta si lo es: Sí la pasa a Fichas técnicas; No no hace nada.' : undefined });
        return data.id as number;
      }
      if (res.status === 400 && /proveedor/i.test(data.error || '')) {
        actualizar(fila.key, { estado: 'sin_proveedor', mensaje: 'No se pudo identificar al proveedor en el documento. Regístrala a mano con "Registrar cotización".' });
        return null;
      }
      actualizar(fila.key, { estado: 'error', mensaje: data.error || 'No se pudo registrar' });
    } catch (e: any) {
      actualizar(fila.key, { estado: 'error', mensaje: e?.message || 'Error de red' });
    }
    return null;
  };

  const listar = async (): Promise<CotServidor[] | null> => {
    const d = await fetch(`/api/compras/${negocioId}/cotizaciones`).then(r => r.json()).catch(() => ({}));
    if (!d.success) return null;
    setCotizaciones(new Map<number, CotServidor>((d.cotizaciones as CotServidor[]).map(c => [c.id, c])));
    return d.cotizaciones as CotServidor[];
  };

  // Vuelve a leer el archivo YA guardado y asigna sus productos. Devuelve false si sigue sin poder leerse.
  const leerDeNuevo = async (fila: Fila, id: number): Promise<boolean> => {
    actualizar(fila.key, { estado: 'leyendo', cotizacionId: id });
    try {
      const res = await fetch(`/api/compras/${negocioId}/cotizaciones/${id}/homologar`, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data.error || 'No se pudo leer');
      if (data.sinLeer) { actualizar(fila.key, { estado: 'sin_leer', mensaje: data.sinLeer }); return false; }
      actualizar(fila.key, { estado: 'registrada', mensaje: undefined });
      return true;
    } catch (e: any) { actualizar(fila.key, { estado: 'sin_leer', mensaje: e?.message || 'Error de red' }); return false; }
  };

  // Una fila que falló: si el archivo alcanzó a guardarse se lee ese; si no, se sube otra vez. Nunca queda dos veces.
  const reintentar = async (fila: Fila): Promise<void> => {
    let id = fila.cotizacionId ?? null;
    if (id == null) {
      const lista = await listar();
      if (!lista) { actualizar(fila.key, { estado: 'error', mensaje: 'Sin conexión con el servidor. Vuelve a intentarlo.' }); return; }
      // Sin saber qué había antes no se adopta ninguna: podría ser una cotización antigua con el mismo nombre y esta quedaría sin subir.
      id = antes.current && yaRegistrada(lista, fila.file.name, antes.current, new Set(filasRef.current.flatMap(f => f.cotizacionId != null ? [f.cotizacionId] : [])));
    }
    if (id != null) await leerDeNuevo(fila, id); else await registrarUna(fila);
  };

  // La asignación de la IA corre en segundo plano: se consulta hasta que todas tengan su resultado. A las que se quedaron sin él se les pide otra vez, de a una.
  const esperarAsignacion = async () => {
    const ids = filasRef.current.filter(f => f.estado === 'registrada' && f.cotizacionId != null).map(f => f.cotizacionId!);
    if (ids.length === 0) return;
    // La que viene en dólares no se asigna hasta que respondan si se pasa a pesos: no hay nada que esperar.
    const faltan = (lista: CotServidor[] | null) => lista ? ids.filter(id => { const c = lista.find(x => x.id === id); return c && !c.homologadaAt && !dolaresPorConfirmar(c); }) : ids;
    setEsperandoIA(true);
    try {
      const limite = Date.now() + esperaAsignacionMs(ids.length);
      let quedan = faltan(await listar());
      while (quedan.length && Date.now() < limite) { await pausa(4000); quedan = faltan(await listar()); }
      for (const id of quedan) { const fila = filasRef.current.find(f => f.cotizacionId === id); if (fila) await leerDeNuevo(fila, id); }
      if (quedan.length) await listar();
    } finally { setEsperandoIA(false); }
  };

  // UNA sola cola, aunque se suelten más archivos a mitad de camino: nunca hay más de CONCURRENCIA leyéndose.
  const procesar = async (nuevas: Fila[]) => {
    cola.current.push(...nuevas);
    if (corriendo.current) return;
    corriendo.current = true;
    setProcesando(true);
    try {
      const habia = await listar();
      antes.current = habia && new Set(habia.map(c => c.id).filter(id => !filasRef.current.some(f => f.cotizacionId === id)));
      const intentadas = new Set<string>();
      while (cola.current.length) {
        const trabajador = async () => { for (let f = cola.current.shift(); f; f = cola.current.shift()) await registrarUna(f); };
        await Promise.all(Array.from({ length: CONCURRENCIA }, trabajador));
        const fallidas = filasRef.current.filter(f => POR_LEER.includes(f.estado) && !intentadas.has(f.key));
        if (fallidas.length) {
          await pausa(PAUSA_REINTENTO_MS);
          for (const f of fallidas) { intentadas.add(f.key); await reintentar(f); }
        }
      }
    } finally { corriendo.current = false; setProcesando(false); }
    await onTerminado();
    await esperarAsignacion();
    await onTerminado();
  };

  const leerPendientes = async (lista: Fila[]) => {
    if (corriendo.current) return;
    corriendo.current = true;
    setProcesando(true);
    try { for (const f of lista) await reintentar(f); await listar(); } finally { corriendo.current = false; setProcesando(false); }
    await onTerminado();
    if (cola.current.length) await procesar([]);   // archivos soltados mientras tanto
  };

  const agregarArchivos = (lista: FileList | File[]) => {
    const validos: Fila[] = [];
    const yaEstan = new Set(filas.map(f => `${f.file.name}|${f.file.size}`));
    const omitidos: Fila[] = [];
    const omitir = (file: File, mensaje: string) => omitidos.push({ key: `omitido|${file.name}|${Math.random().toString(36).slice(2, 7)}`, file, estado: 'omitido', mensaje });
    let repetidos = 0;
    for (const file of Array.from(lista)) {
      const okTipo = ACEPTA.some(e => file.name.toLowerCase().endsWith(e)) || file.type === 'application/pdf' || file.type.startsWith('image/');
      if (!okTipo) { omitir(file, 'No se subió: solo se leen PDF, imagen, Word, Excel o texto.'); continue; }
      if (file.size === 0) { omitir(file, 'No se subió: el archivo está vacío.'); continue; }
      if (file.size > MAX_MB * 1024 * 1024) { omitir(file, `No se subió: pesa más de ${MAX_MB} MB. Comprímelo o divídelo.`); continue; }
      const firma = `${file.name}|${file.size}`;
      if (yaEstan.has(firma)) { repetidos++; continue; }
      yaEstan.add(firma);
      validos.push({ key: `${firma}|${Math.random().toString(36).slice(2, 7)}`, file, estado: 'espera' });
    }
    const cupo = Math.max(0, MAX_ARCHIVOS - filas.filter(f => f.estado !== 'omitido').length);
    const aceptados = validos.slice(0, cupo);
    for (const f of validos.slice(cupo)) omitir(f.file, `No se subió: el máximo es ${MAX_ARCHIVOS} archivos por tanda. Súbelo en la siguiente.`);
    if (omitidos.length) toast.error(`${omitidos.length} archivo(s) no se subieron`, 'Están en la lista con el motivo.');
    if (repetidos) toast.info(`${repetidos} archivo(s) repetidos omitidos`);
    cambiarFilas(fs => [...fs, ...aceptados, ...omitidos]);
    if (aceptados.length === 0) return;
    void procesar(aceptados);
  };

  const recargar = async () => { await listar(); await onTerminado(); };

  const nombreProducto = (id: number) => productos.find(p => p.id === id)?.descripcion || `#${id}`;
  const registradas = filas.filter(f => f.estado === 'registrada').length;
  const sinLeer = filas.filter(f => POR_LEER.includes(f.estado));

  return (
    <div className="space-y-3">
      <p className="text-sm text-tinta-2">Suelta las cotizaciones (PDF, foto, Word, Excel o texto): cada uno se lee, se registra y la IA lo asigna al producto que corresponde. Revisa la asignación abajo; puedes corregirla con &quot;Asignar productos&quot;.</p>

      <div
        onDragOver={e => e.preventDefault()}
        onDrop={e => { e.preventDefault(); if (e.dataTransfer.files?.length) agregarArchivos(e.dataTransfer.files); }}
        onClick={() => inputRef.current?.click()}
        className="cursor-pointer border-2 border-dashed border-teal-200 hover:border-teal-400 bg-white rounded-xl px-4 py-5 text-center transition-colors">
        <Upload size={18} className="mx-auto text-teal-400 mb-1" />
        <p className="text-[12px] font-semibold text-zinc-600">Arrastra los archivos aquí o haz clic para elegirlos</p>
        <p className="text-[10.5px] text-zinc-400">PDF, imagen, Word, Excel o texto · hasta {MAX_ARCHIVOS} archivos · {MAX_MB} MB cada uno</p>
        <input ref={inputRef} type="file" multiple accept={`${ACEPTA.join(',')},image/*`} className="hidden"
          onChange={e => { if (e.target.files?.length) agregarArchivos(e.target.files); e.target.value = ''; }} />
      </div>

      {filas.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-[11px] text-zinc-500">
            {procesando ? <span className="inline-flex items-center gap-1"><Loader2 size={11} className="animate-spin" /> Leyendo de a {CONCURRENCIA}, con calma, para no dejar ninguna sin leer… {registradas} de {filas.length}. No cierres esta página.</span>
              : <>{registradas} de {filas.length} leída(s){esperandoIA && <span className="inline-flex items-center gap-1 text-teal-600"> · <Loader2 size={11} className="animate-spin" /> la IA está asignando productos…</span>}</>}
          </p>
          {!procesando && sinLeer.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2" data-testid="masiva-sin-leer">
              <p className="text-[12px] font-semibold text-amber-900">{sinLeer.length === 1 ? 'Quedó 1 cotización sin leer' : `Quedaron ${sinLeer.length} cotizaciones sin leer`}: sus precios todavía no están.</p>
              <button type="button" onClick={() => leerPendientes(sinLeer)}
                className="text-[12px] font-semibold text-teal-700 border border-teal-200 bg-white hover:bg-teal-50 rounded-md px-2.5 py-1">Leer {sinLeer.length === 1 ? 'la que falta' : 'las que faltan'}</button>
            </div>
          )}
          {/* Lo que hay que revisar de ESTA tanda, apenas la IA termina de asignar. */}
          {!procesando && !esperandoIA && <RevisionCotizaciones negocioId={negocioId} cotizaciones={[...cotizaciones.values()]} productos={productos}
            soloIds={filas.flatMap(f => f.cotizacionId != null ? [f.cotizacionId] : [])} onCambio={recargar} />}
          {filas.map(f => {
            const cot = f.cotizacionId != null ? cotizaciones.get(f.cotizacionId) : undefined;
            return (
              <div key={f.key} className="bg-white border border-zinc-200 rounded-lg px-3 py-2 text-[11.5px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-zinc-700 truncate">{f.file.name}</span>
                  <span className="flex-shrink-0">
                    {f.estado === 'espera' && <span className="inline-flex items-center gap-1 text-zinc-400"><Clock size={11} /> En espera</span>}
                    {f.estado === 'leyendo' && <span className="inline-flex items-center gap-1 text-teal-600"><Loader2 size={11} className="animate-spin" /> Leyendo…</span>}
                    {f.estado === 'registrada' && <span className="inline-flex items-center gap-1 text-emerald-700"><CheckCircle2 size={11} /> Leída</span>}
                    {f.estado === 'sin_proveedor' && <span className="inline-flex items-center gap-1 text-amber-700"><AlertTriangle size={11} /> Revisar</span>}
                    {f.estado === 'omitido' && <span className="inline-flex items-center gap-1 text-amber-700"><AlertTriangle size={11} /> No se subió</span>}
                    {POR_LEER.includes(f.estado) && <span className="inline-flex items-center gap-1.5 text-amber-700"><AlertTriangle size={11} /> Sin leer
                      {!procesando && <button type="button" onClick={() => leerPendientes([f])} className="font-semibold text-teal-700 hover:underline">Leer de nuevo</button>}</span>}
                  </span>
                </div>
                {f.mensaje && <p className="text-[10.5px] text-amber-700 mt-0.5">{f.mensaje}</p>}
                {f.estado === 'registrada' && cot && (
                  <div className="mt-1 text-[10.5px] text-zinc-500">
                    <span className="font-semibold text-zinc-600">{cot.proveedorNombre}</span>
                    {cot.precioUnitarioClp != null && <> · {fmtCLP(cot.precioUnitarioClp)} c/u</>}
                    {cot.items.length > 0 ? (
                      <ul className="mt-0.5 space-y-0.5">
                        {cot.items.map(it => (
                          <li key={it.productoId}>→ <b className="text-zinc-700">{nombreProducto(it.productoId)}</b> · {CUMPLE_TXT[it.cumple] || it.cumple}{it.precioUnitario != null && ` · ${fmtCLP(it.precioUnitario)}`}</li>
                        ))}
                      </ul>
                    ) : cot.homologadaAt ? (
                      <p className="text-amber-700">La IA no identificó a qué producto corresponde: asígnala a mano con &quot;Asignar productos&quot;.</p>
                    ) : dolaresPorConfirmar(cot) ? <p>En dólares: no entra a la comparación hasta pasarla a pesos.</p>
                      : <p className="text-teal-600">Asignando producto…</p>}
                    {(cot.homologadaAt || dolaresPorConfirmar(cot)) && <div className="mt-1.5 empty:hidden"><PreguntaDolares negocioId={negocioId} cotizacion={cot} soloPendientes onCambio={recargar} /></div>}
                    {cot.homologadaAt && String(cot.notas || '').includes('IVA sin confirmar:') && !String(cot.notas || '').includes('÷ 1,19') && (
                      <div className="mt-1.5 rounded-md border border-amber-300 bg-amber-50 px-2 py-1.5" data-testid={`masiva-iva-${cot.id}`}>
                        <p className="text-[11.5px] font-semibold text-amber-900">Este documento no dice si sus precios son netos o con IVA. ¿Cómo vienen?</p>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5">
                          <button type="button" disabled={respondiendoIva === cot.id} onClick={() => responderIva(cot.id, 'neto')}
                            className="text-[11px] font-semibold text-teal-700 border border-teal-200 bg-white hover:bg-teal-50 disabled:opacity-50 rounded-md px-2 py-0.5">Son netos (más IVA aparte)</button>
                          <button type="button" disabled={respondiendoIva === cot.id} onClick={() => responderIva(cot.id, 'con_iva')}
                            className="text-[11px] font-semibold text-teal-700 border border-teal-200 bg-white hover:bg-teal-50 disabled:opacity-50 rounded-md px-2 py-0.5">Llevan IVA: pasar a neto (÷ 1,19)</button>
                          {respondiendoIva === cot.id && <Loader2 size={11} className="animate-spin text-amber-700" />}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
