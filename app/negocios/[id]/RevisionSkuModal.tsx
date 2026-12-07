'use client';

// REVISAR LOS SKU ANTES DE CREARLOS (pedido del dueño, 4-dic): el sistema propone subcategoría y nombre para todos los productos,
// el asistente de compras corrige y marca los revisados, y recién entonces se crean. Lo editado queda guardado en este navegador.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Modal } from '@/app/components/ui/Modal';
import { Boton } from '@/app/components/ui/kit/Boton';
import { useToast } from '@/app/components/ui/toast';
import { normalizar, claveNombre, codigoQueTocaria, nombreDeLicitacion, type Hallazgo } from '@/app/lib/compras-subcategoria-core';
import type { FilaPropuestaSku, PropuestaSku, VerificacionSku } from '@/app/lib/compras-sku-propuesta';
import { IconLoader2 as Loader2, IconAlertTriangle as AlertTriangle } from '@tabler/icons-react';

const CATEGORIA_MERCADO_PUBLICO = '13255';
const clp = (n: number | null) => n == null ? '—' : `$${Math.round(n).toLocaleString('es-CL')}`;
const numero = (s: string) => Number(s.replace(/[^\d]/g, '')) || 0;

interface Edicion { nombre: string; subcategoriaId: string; costo: string; venta: string; existente: { obumaProductoId: string; codigo: string; nombre: string } | null; revisado: boolean; /** Nombre con el que la persona dijo «revisé las dudas: ninguno es el mismo». */ distinto?: string; /** El costo se rellenó con el del costeo. */ delCosteo?: boolean }
/** `ia`: lo que encontró la IA para cada producto, con el nombre que se buscó (`hallazgos` null = no respondió). */
interface Guardado { propuesta: PropuestaSku; ediciones: Record<number, Edicion>; ia?: Record<number, { nombre: string; hallazgos: Hallazgo[] | null }> }
type Filtro = 'todos' | 'aprobados' | 'incompletos' | 'avisos';
/** Resultado de buscar en Obuma los nombres tal como están escritos ahora (`firma` = qué nombres se buscaron). */
type Verificacion = { firma: string; nombres: Record<number, string>; filas: Record<number, VerificacionSku['filas'][number]>; correlativos: VerificacionSku['correlativos'] };

const edicionInicial = (f: FilaPropuestaSku): Edicion => ({
  nombre: f.nombre || nombreDeLicitacion(f.descripcion), subcategoriaId: f.subcategoriaId ?? '', costo: '', venta: f.venta ? String(Math.round(f.venta)) : '', existente: f.fijo, revisado: false,
});

/** Líneas de la cotización con el precio asignado (lo guardado antes solo trae `lineas`). */
const alPrecio = (f: FilaPropuestaSku) => f.cotizacion?.mismoPrecio ?? f.cotizacion?.lineas ?? [];

/** Qué le falta a una fila para poder crearse ('' = está completa). */
function falta(f: FilaPropuestaSku, e: Edicion, yaExiste: boolean, ia: 'pendiente' | 'decidir' | '', repetido: boolean): string {
  if (e.existente) return '';
  if (yaExiste) return 'cambiar el nombre o usar el que ya existe';
  if (!e.nombre.trim()) return 'el nombre';
  if (repetido) return 'cambiar el nombre; si es el mismo artículo, crea primero el otro y usa ese SKU';
  if (ia === 'pendiente') return 'que la IA termine de revisar';
  if (ia === 'decidir') return 'revisar las dudas: usar el que ya existe o confirmar que ninguno es';
  if (!e.subcategoriaId) return 'la subcategoría';
  if (f.costo == null && !numero(e.costo)) return 'el costo';
  if (!f.esServicio && !numero(e.venta)) return 'el precio de venta';
  return '';
}

export function RevisionSkuModal({ negocioId, puedeOperar, soloAprobados = false, pasos, onCerrar, onCreado }: { negocioId: number; puedeOperar: boolean; soloAprobados?: boolean; pasos?: React.ReactNode; onCerrar: () => void; onCreado: () => void }) {
  const toast = useToast();
  const clave = `sku-revision-${negocioId}`;
  const [datos, setDatos] = useState<Guardado | null>(null);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filtro, setFiltro] = useState<Filtro>(soloAprobados ? 'aprobados' : 'todos');
  const [ver, setVer] = useState<Verificacion | null>(null);
  const [errorVer, setErrorVer] = useState<string | null>(null);
  const [intento, setIntento] = useState(0);
  const [creando, setCreando] = useState<{ hechos: number; total: number } | null>(null);
  const [errores, setErrores] = useState<Record<number, string>>({});
  // Cada fila muestra lo justo; el detalle (cotización, dudas, parecidos) se abre a pedido, o solo al cambiar su nombre.
  const [abiertas, setAbiertas] = useState<Record<number, boolean>>({});
  const [todoAbierto, setTodoAbierto] = useState(false);

  const proponer = useCallback(async () => {
    setCargando(true); setError(null);
    try {
      const r = await fetch(`/api/compras/${negocioId}/sku/propuesta`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      const d = await r.json();
      if (!r.ok || !d.success) throw new Error(d.error || 'No se pudo armar la propuesta');
      const propuesta: PropuestaSku = { subcategorias: d.subcategorias, filas: d.filas, avisos: d.avisos };
      setDatos({ propuesta, ediciones: Object.fromEntries(propuesta.filas.map(f => [f.productoId, edicionInicial(f)])) });
      setErrores({});
    } catch (e: any) { setError(e.message); }
    finally { setCargando(false); }
  }, [negocioId]);

  // Al abrir: lo que ya estaba revisándose en este navegador; si no hay nada, se pide la propuesta.
  useEffect(() => {
    let guardado: Guardado | null = null;
    try { guardado = JSON.parse(localStorage.getItem(clave) || 'null'); } catch { /* guardado ilegible: se pide de nuevo */ }
    if (guardado?.propuesta?.filas) {
      // Revisiones guardadas antes de que el nombre vacío partiera con el de la licitación.
      for (const f of guardado.propuesta.filas) { const e = guardado.ediciones[f.productoId]; if (e && !e.nombre) e.nombre = nombreDeLicitacion(f.descripcion); }
      setDatos(guardado);
    } else void proponer();
  }, [clave, proponer]);
  useEffect(() => { if (datos) { try { localStorage.setItem(clave, JSON.stringify(datos)); } catch { /* sin espacio: solo se pierde al cerrar */ } } }, [clave, datos]);

  const editar = (id: number, cambio: Partial<Edicion>) => setDatos(d => d && ({
    ...d, ediciones: { ...d.ediciones, [id]: { ...d.ediciones[id], revisado: false, ...cambio } },
  }));

  // Verificación de duplicados: los nombres tal como están ahora se buscan en Obuma (al abrir y cada vez que se edita uno).
  const pedidas = (datos?.propuesta.filas ?? []).map(f => { const e = datos!.ediciones[f.productoId]; return { productoId: f.productoId, nombre: e.existente ? '' : e.nombre.trim(), subcategoriaId: e.subcategoriaId }; });
  const firma = pedidas.length ? JSON.stringify(pedidas) : '';
  const verificar = useCallback(async (f: string): Promise<Verificacion> => {
    const r = await fetch(`/api/compras/${negocioId}/sku/propuesta`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: `{"verificar":${f}}` });
    const d = await r.json();
    if (!r.ok || !d.success) throw new Error(d.error || 'No se pudo consultar Obuma');
    return { firma: f, nombres: Object.fromEntries((JSON.parse(f) as { productoId: number; nombre: string }[]).map(x => [x.productoId, x.nombre])), filas: Object.fromEntries((d as VerificacionSku).filas.map(x => [x.productoId, x])), correlativos: d.correlativos };
  }, [negocioId]);
  const ultima = useRef('');
  useEffect(() => {
    if (!firma) return;
    ultima.current = firma;
    const t = setTimeout(() => {
      verificar(firma).then(v => { if (ultima.current === firma) { setVer(v); setErrorVer(null); } })
        .catch(x => { if (ultima.current === firma) setErrorVer(x.message); });
    }, 600);
    return () => clearTimeout(t);
  }, [firma, intento, verificar]);
  const verificado = !!ver && ver.firma === firma;
  // Sin compra elegida, el costo parte con el del costeo (una sola vez: lo que escriba la persona manda).
  useEffect(() => {
    if (!ver) return;
    setDatos(d => {
      if (!d) return d;
      const nuevas = d.propuesta.filas.filter(f => { const v = ver.filas[f.productoId], e = d.ediciones[f.productoId]; return v && v.costo == null && !!v.costeado && !e.costo && !e.delCosteo; });
      return nuevas.length ? { ...d, ediciones: { ...d.ediciones, ...Object.fromEntries(nuevas.map(f => [f.productoId, { ...d.ediciones[f.productoId], costo: String(Math.round(ver.filas[f.productoId].costeado!)), delCosteo: true }])) } } : d;
    });
  }, [ver]);

  // Lo guardado en el navegador puede ser de antes de la aprobación: mandan el estado y el costo recién leídos.
  const filas = (datos?.propuesta.filas ?? []).filter(f => !ver?.filas[f.productoId]?.conSku)
    .map(f => {
      const v = ver?.filas[f.productoId]; if (!v) return f;
      const cambio = !!v.proveedor && !!f.cotizacion && v.proveedor !== f.cotizacion.proveedor;
      return { ...f, puedeCrear: v.puedeCrear, costo: v.costo, proveedorNuevo: cambio ? v.proveedor : null, cotizacion: f.cotizacion && { ...f.cotizacion, elegida: !!v.proveedor && !cambio } };
    }) as (FilaPropuestaSku & { proveedorNuevo?: string | null })[];
  const igualDe = (id: number) => (datos!.ediciones[id].existente ? null : ver?.filas[id]?.igual ?? null);
  // Segunda revisión, con IA: el mismo artículo escrito de otra forma. Solo para lo aprobado (lo que se puede crear).
  const iaDe = (id: number) => { const x = datos!.ia?.[id]; return x && x.nombre === datos!.ediciones[id].nombre.trim() ? x : null; };
  const porRevisarIA = !verificado ? [] : filas.filter(f => { const e = datos!.ediciones[f.productoId]; return f.puedeCrear && !e.existente && e.nombre.trim() && !igualDe(f.productoId) && !iaDe(f.productoId); });
  const [buscandoIA, setBuscandoIA] = useState(false);
  const [errorIA, setErrorIA] = useState<string | null>(null);
  const tanda = JSON.stringify(porRevisarIA.slice(0, 16).map(f => ({ productoId: f.productoId, nombre: datos!.ediciones[f.productoId].nombre.trim(), detalle: [f.descripcion, ...(f.cotizacion?.lineas ?? [])].join(' | ') })));
  useEffect(() => {
    if (tanda === '[]' || buscandoIA || errorIA) return;
    // Se espera a que se termine de escribir el nombre.
    const t = setTimeout(async () => {
      setBuscandoIA(true);
      // De a cuatro productos por pedido y hasta cuatro pedidos a la vez (en serie eran 155 s para 58); cada uno se muestra apenas llega.
      const todos = JSON.parse(tanda) as { productoId: number; nombre: string }[];
      const fallos = (await Promise.allSettled([0, 4, 8, 12].map(i => todos.slice(i, i + 4)).filter(g => g.length).map(async grupo => {
        const r = await fetch(`/api/compras/${negocioId}/sku/propuesta`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mismo: grupo }) });
        const d = await r.json();
        if (!r.ok || !d.success) throw new Error(d.error || 'La IA no respondió');
        const nuevos = Object.fromEntries(grupo.map(p => [p.productoId, { nombre: p.nombre, hallazgos: d.hallazgos[p.productoId] ?? null }]));
        setDatos(x => x && ({ ...x, ia: { ...x.ia, ...nuevos } }));
      }))).find(x => x.status === 'rejected');
      if (fallos) setErrorIA(fallos.reason.message);
      setBuscandoIA(false);
    }, 2000);
    return () => clearTimeout(t);
  }, [tanda, buscandoIA, errorIA, negocioId]);
  // Parecido fuerte por palabras, del nombre que se va a crear y de la línea cotizada.
  const parecidoDe = (f: FilaPropuestaSku) => (datos!.ediciones[f.productoId].existente || igualDe(f.productoId) ? null
    : [...(ver?.filas[f.productoId]?.similares ?? []), ...f.similares].sort((x, y) => y.igualdad - x.igualdad).find(s => s.igualdad >= 0.75) ?? null);
  // Un producto de Obuma que ya trae TODAS las palabras del nombre nuevo también es duda, aunque la IA diga que no existe («CALIBRACION» ↔ «CALIBRACION DE … FERRECERT»).
  const contenidoEnOtro = (f: FilaPropuestaSku) => {
    const e = datos!.ediciones[f.productoId], c = ver?.nombres[f.productoId] === e.nombre.trim() ? ver.filas[f.productoId]?.coincidencias : undefined;
    return !e.existente && !igualDe(f.productoId) && c?.por === 'nombre' && c.total > 0;
  };
  // Antes de crear: la IA tiene que haber revisado, y cualquier duda (mismo, posible, parecido fuerte, mismas palabras o sin respuesta) la resuelve la persona.
  const estadoIA = (f: FilaPropuestaSku): 'pendiente' | 'decidir' | '' => {
    const e = datos!.ediciones[f.productoId], x = iaDe(f.productoId);
    if (!f.puedeCrear) return '';
    if (!x && !errorIA) return 'pendiente';
    const duda = !x?.hallazgos || x.hallazgos.some(h => h.veredicto !== 'PARECIDO') || !!parecidoDe(f) || contenidoEnOtro(f);
    return duda && e.distinto !== e.nombre.trim() ? 'decidir' : '';
  };
  const sub = new Map((datos?.propuesta.subcategorias ?? []).map(s => [s.id, s.nombre]));
  const repetidos = new Map<string, number>();
  for (const f of filas) { const e = datos!.ediciones[f.productoId]; if (!e.existente && e.nombre.trim()) repetidos.set(claveNombre(e.nombre), (repetidos.get(claveNombre(e.nombre)) ?? 0) + 1); }
  // De dos productos con el mismo nombre solo se crea el primero; el otro cambia el nombre o usa después ese SKU.
  const primero = new Map<string, number>();
  for (const f of filas) { const e = datos!.ediciones[f.productoId], n = claveNombre(e.nombre); if (f.puedeCrear && !e.existente && n && !primero.has(n)) primero.set(n, f.productoId); }
  const repiteA = (f: FilaPropuestaSku) => { const p = primero.get(claveNombre(datos!.ediciones[f.productoId].nombre)); return f.puedeCrear && p != null && p !== f.productoId; };
  const faltaDe = (f: FilaPropuestaSku) => falta(f, datos!.ediciones[f.productoId], !!igualDe(f.productoId), estadoIA(f), repiteA(f));
  const avisoDe = (f: FilaPropuestaSku, e: Edicion) => ({
    igual: igualDe(f.productoId),
    duplicado: parecidoDe(f),
    contenido: contenidoEnOtro(f),
    repetido: !e.existente && (repetidos.get(claveNombre(e.nombre)) ?? 0) > 1,
    hallazgos: e.existente || igualDe(f.productoId) ? [] : iaDe(f.productoId)?.hallazgos ?? [],
    proveedorNuevo: (f as { proveedorNuevo?: string | null }).proveedorNuevo ?? null,
    sinLinea: !f.esServicio && !f.cotizacion?.lineas.length,
    variasLineas: !e.existente && alPrecio(f).length > 1,
    nombreGenerico: !f.esServicio && !f.cotizacion?.lineas.length && e.nombre.trim() === nombreDeLicitacion(f.descripcion),
  });
  const visibles = filas.filter(f => {
    const e = datos!.ediciones[f.productoId]; const a = avisoDe(f, e);
    return filtro === 'todos' || (filtro === 'aprobados' ? f.puedeCrear : filtro === 'incompletos' ? !!faltaDe(f) : !!(a.igual || a.duplicado || a.contenido || a.hallazgos.some(h => h.veredicto !== 'PARECIDO') || a.repetido || a.sinLinea || a.variasLineas || a.proveedorNuevo));
  });
  const marcadas = filas.filter(f => f.puedeCrear && datos!.ediciones[f.productoId].revisado && !faltaDe(f));
  const completas = filas.filter(f => !faltaDe(f)).length;
  const aprobadas = filas.filter(f => f.puedeCrear).length;
  // Código con que quedaría cada producto nuevo: los que se van a crear antes en la misma subcategoría corren el correlativo
  // (los marcados; sin nada marcado, todos los aprobados, o todos saldrían con el mismo número).
  const codigos = new Map<number, string>();
  const usados: Record<string, number> = {};
  for (const f of filas) {
    const e = datos!.ediciones[f.productoId]; const c = ver?.correlativos[e.subcategoriaId];
    if (e.existente || !c) continue;
    codigos.set(f.productoId, codigoQueTocaria(c.prefijo, c.numero, usados[e.subcategoriaId] ?? 0));
    if (marcadas.length ? marcadas.includes(f) : f.puedeCrear) usados[e.subcategoriaId] = (usados[e.subcategoriaId] ?? 0) + 1;
  }

  // El botón se bloquea desde el primer clic (antes recién al terminar de verificar: dos clics = dos envíos).
  const enCurso = useRef(false);
  const crear = async () => {
    if (enCurso.current) return;
    enCurso.current = true;
    setCreando({ hechos: 0, total: marcadas.length });
    const soltar = () => { enCurso.current = false; setCreando(null); };
    const nuevos = marcadas.filter(f => !datos!.ediciones[f.productoId].existente).length;
    // Se vuelve a mirar Obuma justo antes: alguien pudo crear el mismo producto mientras se revisaba.
    try {
      const v = await verificar(firma); setVer(v);
      const repetidosAhora = marcadas.filter(f => !datos!.ediciones[f.productoId].existente && v.filas[f.productoId]?.igual);
      if (repetidosAhora.length) { toast.error(`${repetidosAhora.length} ya existen en Obuma`, 'Revisa esas filas antes de crear.'); return soltar(); }
    } catch (x: any) { toast.error('No se pudo verificar contra Obuma', x.message); return soltar(); }
    if (!window.confirm(`Se van a crear ${nuevos} productos nuevos en Obuma y a vincular ${marcadas.length - nuevos} que ya existen.\n\nUn producto creado en Obuma no se borra desde LICITANK. ¿Continuar?`)) return soltar();
    setErrores({});
    const creados: number[] = []; const fallos: Record<number, string> = {};
    // En serie: cada código nuevo se calcula contando el anterior.
    for (const f of marcadas) {
      const e = datos!.ediciones[f.productoId];
      const enNombre = (v: string) => (v && normalizar(e.nombre).includes(normalizar(v)) ? v : null);
      const cuerpo = e.existente
        ? { productoId: f.productoId, skuPropio: e.existente.codigo, obumaProductoId: e.existente.obumaProductoId, crearEnObuma: false, proveedorNombre: f.cotizacion?.proveedor || null }
        : {
          productoId: f.productoId, skuPropio: '', crearEnObuma: true, obumaCategoriaId: CATEGORIA_MERCADO_PUBLICO, obumaSubcategoriaId: e.subcategoriaId,
          nombreObuma: e.nombre.trim(), marca: enNombre(f.marca), modelo: enNombre(f.modelo), proveedorNombre: f.cotizacion?.proveedor || null,
          costoEsperado: f.costo, costoManual: f.costo == null ? numero(e.costo) : null, precioVentaNeto: numero(e.venta) || null,
          paraVenta: !f.esServicio, paraCompra: true, inventariable: !f.esServicio, venderEnWeb: false,
        };
      try {
        const enviar = (permitirRepetido: boolean) => fetch(`/api/compras/${negocioId}/sku`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...cuerpo, permitirRepetido }) });
        let r = await enviar(false);
        let d = await r.json();
        // Usar un SKU que ya tiene otro producto de esta licitación: puede ser el mismo artículo, lo confirma la persona.
        if (r.status === 409 && d.codigo === 'SKU_REPETIDO' && window.confirm(`${d.error}\n\n¿Son el mismo artículo y quieres usar ese mismo SKU?`)) { r = await enviar(true); d = await r.json(); }
        if (!r.ok || !d.success) throw new Error(d.error || 'No se pudo crear');
        creados.push(f.productoId);
      } catch (x: any) { fallos[f.productoId] = x.message; }
      setCreando({ hechos: creados.length + Object.keys(fallos).length, total: marcadas.length });
    }
    soltar(); setErrores(fallos);
    setDatos(d => d && ({ ...d, propuesta: { ...d.propuesta, filas: d.propuesta.filas.filter(f => !creados.includes(f.productoId)) } }));
    if (creados.length) { toast.success(`${creados.length} SKU creados`); onCreado(); }
    if (Object.keys(fallos).length) toast.error(`${Object.keys(fallos).length} no se crearon`, 'El motivo está en cada fila.');
  };

  const campo = 'w-full text-[13px] text-tinta dark:text-slate-100 bg-white dark:bg-slate-900 border border-linea dark:border-slate-700 rounded-lg px-2.5 py-1.5 outline-none focus:ring-2 focus:ring-marca/50';

  return (
    <Modal open onClose={creando ? () => {} : onCerrar} size="xl" title="Revisar los SKU antes de crearlos"
      subtitle="Categoría «Mercado Publico». El sistema propone; tú corriges y marcas las filas revisadas. Nada se crea solo."
      footer={<>
        <span className="mr-auto text-xs text-tinta-3">
          {datos ? <>{completas} de {filas.length} completas · {marcadas.length} marcadas{aprobadas < filas.length ? ` · ${filas.length - aprobadas} sin compra aprobada: se pueden revisar, no crear` : ''}</> : ''}
        </span>
        <Boton variante="fantasma" onClick={onCerrar} disabled={!!creando}>Cerrar</Boton>
        <Boton variante="primario" onClick={crear} disabled={!puedeOperar || !marcadas.length || !verificado || !!creando}>
          {creando ? <><Loader2 size={14} className="animate-spin" /> {creando.hechos} de {creando.total}</> : `Crear ${marcadas.length} SKU marcados`}
        </Boton>
      </>}>
      <div className="space-y-3" data-testid="revision-sku">
        {pasos && <fieldset disabled={!!creando} className="min-w-0">{pasos}</fieldset>}
        {cargando && <p className="flex items-center gap-2 text-[13px] text-tinta-2 py-8 justify-center"><Loader2 size={16} className="animate-spin" /> Leyendo Obuma y las cotizaciones… con muchos productos puede tardar un par de minutos.</p>}
        {error && !cargando && <p className="text-[13px] text-urgente">{error} <button type="button" className="underline font-semibold" onClick={proponer}>Reintentar</button></p>}
        {datos && !cargando && <>
          {datos.propuesta.avisos.map(a => <p key={a} className="text-[12.5px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">{a}</p>)}
          {errorVer ? <p className="text-[12.5px] text-urgente">No se pudo verificar contra Obuma: {errorVer} <button type="button" className="underline font-semibold" onClick={() => { setErrorVer(null); setIntento(n => n + 1); }}>Reintentar</button></p>
            : !verificado && filas.length > 0 && <p className="flex items-center gap-2 text-[12.5px] text-tinta-3"><Loader2 size={13} className="animate-spin" /> Verificando los nombres en Obuma…</p>}
          {errorIA ? <p className="text-[12.5px] text-amber-800">La IA no pudo buscar el mismo artículo con otro nombre: {errorIA} <button type="button" className="underline font-semibold" onClick={() => setErrorIA(null)}>Reintentar</button></p>
            : porRevisarIA.length > 0 && <p className="flex items-center gap-2 text-[12.5px] text-tinta-3"><Loader2 size={13} className="animate-spin" /> La IA está buscando si ya existen con otro nombre: quedan {porRevisarIA.length}.</p>}
          <div className="flex items-center gap-2 flex-wrap">
            {([['todos', 'Todos'], ['aprobados', `Aprobados (${aprobadas})`], ['incompletos', 'Les falta algo'], ['avisos', 'Con aviso']] as const).map(([v, t]) => (
              <Boton key={v} tamano="sm" variante={filtro === v ? 'secundario' : 'fantasma'} onClick={() => setFiltro(v)}>{t}</Boton>
            ))}
            <span className="flex-1" />
            {(() => {
              const completasVisibles = visibles.filter(f => !faltaDe(f)).map(f => f.productoId);
              const todas = completasVisibles.length > 0 && completasVisibles.every(id => datos.ediciones[id].revisado);
              return (
                <label className="flex items-center gap-1.5 text-[13px] font-medium text-tinta dark:text-slate-100 mr-2 cursor-pointer">
                  <input type="checkbox" className="accent-teal-600 w-4 h-4" checked={todas} disabled={!verificado || !!creando || !completasVisibles.length}
                    onChange={x => setDatos(d => d && ({ ...d, ediciones: { ...d.ediciones, ...Object.fromEntries(completasVisibles.map(id => [id, { ...d.ediciones[id], revisado: x.target.checked }])) } }))} />
                  Seleccionar todo ({completasVisibles.length})
                </label>
              );
            })()}
            <Boton tamano="sm" disabled={!verificado || !!creando} onClick={() => setDatos(d => d && ({ ...d, ediciones: Object.fromEntries(Object.entries(d.ediciones).map(([id, e]) => {
              const f = visibles.find(x => x.productoId === Number(id)); if (!f || faltaDe(f)) return [id, e];
              const a = avisoDe(f, e); return [id, a.duplicado || a.contenido || a.repetido || a.proveedorNuevo || a.nombreGenerico || a.variasLineas || a.hallazgos.some(h => h.veredicto === 'POSIBLE') ? e : { ...e, revisado: true }];
            })) }))}>Marcar las completas sin aviso de duplicado</Boton>
            <Boton tamano="sm" variante="fantasma" onClick={() => { setTodoAbierto(!todoAbierto); setAbiertas({}); }}>{todoAbierto ? 'Ocultar detalles' : 'Ver todos los detalles'}</Boton>
            <Boton tamano="sm" variante="fantasma" disabled={!!creando} onClick={() => { if (window.confirm('Se descarta lo que editaste y se vuelve a proponer todo. ¿Continuar?')) void proponer(); }}>Volver a proponer</Boton>
          </div>
          {!filas.length && <p className="text-[13px] text-tinta-3 py-6 text-center">No quedan productos sin SKU.</p>}
          {filas.length > 0 && !visibles.length && <p className="text-[13px] text-tinta-3 py-6 text-center">Ningún producto en este filtro.</p>}
          <ul className="@container divide-y divide-linea dark:divide-slate-800 border-y border-linea dark:border-slate-800">
            {visibles.map(f => {
              const e = datos.ediciones[f.productoId]; const a = avisoDe(f, e); const pendiente = faltaDe(f); const codigo = codigos.get(f.productoId);
              const editado = !e.existente && e.nombre.trim() !== (f.nombre || nombreDeLicitacion(f.descripcion)).trim();
              const abierta = abiertas[f.productoId] ?? (todoAbierto || editado);
              // Aunque el detalle esté cerrado, la fila dice qué conviene mirar antes de marcarla.
              const ojo = [a.proveedorNuevo && 'cambió el proveedor elegido', a.repetido && 'nombre repetido en la lista', a.duplicado && 'puede que ya exista', a.contenido && 'en Obuma hay productos con esas palabras',
                a.hallazgos.some(h => h.veredicto === 'POSIBLE') && 'la IA ve uno que podría ser', a.nombreGenerico && 'sin línea cotizada',
                a.variasLineas && `la cotización trae ${alPrecio(f).length} líneas a ese precio: revisa el nombre`].filter(Boolean).join(' · ');
              return (
                <li key={f.productoId} className="py-2 grid gap-x-4 gap-y-1.5 @3xl:grid-cols-[minmax(0,1fr)_minmax(0,2.4fr)]" data-testid={`revision-fila-${f.productoId}`}>
                  <div className="flex gap-2.5 min-w-0">
                    <input type="checkbox" className="mt-1 accent-teal-600 w-4 h-4 flex-shrink-0" aria-label="Revisado" checked={e.revisado && !pendiente} disabled={!!pendiente || !!creando}
                      onChange={x => editar(f.productoId, { revisado: x.target.checked })} />
                    <div className="min-w-0">
                      <p className="text-[13px] font-medium text-tinta dark:text-slate-100 leading-snug line-clamp-2" title={f.descripcion}>{f.descripcion.split(' - ')[0]}</p>
                      <p className="text-xs text-tinta-3 truncate" title={f.cotizacion?.proveedor}>{f.cantidad ?? '—'} {f.unidad || ''}{f.cotizacion ? ` · ${f.cotizacion.proveedor}` : f.esServicio ? '' : ' · sin cotización'}</p>
                    </div>
                  </div>
                  <div className="space-y-1 min-w-0">
                    {e.existente ? (
                      <p className="text-[13px] text-tinta dark:text-slate-100">Usa el SKU <b className="tabular-nums">{e.existente.codigo}</b> · {e.existente.nombre} <span className="text-tinta-3">(ya existe en Obuma: no se crea nada)</span>{' '}
                        <button type="button" disabled={!!creando} className="text-xs font-semibold text-marca underline" onClick={() => editar(f.productoId, { existente: null })}>Mejor crear uno nuevo</button></p>
                    ) : (
                      <div className="grid gap-1.5 grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)] @3xl:grid-cols-[minmax(0,1fr)_180px_110px_110px]">
                        <input className={`${campo} col-span-3 @3xl:col-span-1`} value={e.nombre} title={e.nombre} disabled={!!creando} aria-label="Nombre en Obuma" placeholder="Nombre en Obuma: lo que se compra" onChange={x => editar(f.productoId, { nombre: x.target.value.toUpperCase() })} />
                        <select className={campo} value={e.subcategoriaId} disabled={!!creando} aria-label="Subcategoría" onChange={x => editar(f.productoId, { subcategoriaId: x.target.value })}>
                          <option value="">Elegir subcategoría…</option>
                          {datos.propuesta.subcategorias.map(s => <option key={s.id} value={s.id}>{s.nombre}</option>)}
                        </select>
                        {f.costo != null ? <p className="text-[13px] text-tinta-2 self-center tabular-nums" title="Costo de la compra elegida">Costo {clp(f.costo)}</p>
                          : <input className={`${campo} tabular-nums`} inputMode="numeric" value={e.costo} disabled={!!creando} aria-label="Costo neto" placeholder="Costo neto" onChange={x => editar(f.productoId, { costo: x.target.value })} />}
                        <input className={`${campo} tabular-nums`} inputMode="numeric" value={e.venta} disabled={!!creando} aria-label="Venta neta" title="Venta neta" placeholder="Venta neta" onChange={x => editar(f.productoId, { venta: x.target.value })} />
                      </div>
                    )}
                    <p className="flex items-start gap-2 text-xs">
                      <span className="min-w-0 flex-1">
                        {pendiente ? <span className="font-medium text-amber-700">Falta {pendiente}</span>
                          : !f.puedeCrear ? <span className="text-tinta-3">Compra sin aprobar: todavía no se puede crear</span>
                          : <span className="font-medium text-emerald-700 dark:text-emerald-400">Lista{codigo && !e.existente ? <> · quedaría como <b className="tabular-nums">SKU {codigo}</b></> : ''}</span>}
                        {ojo && <span className="text-amber-800"> · Ojo: {ojo}</span>}
                      </span>
                      <button type="button" className="flex-shrink-0 font-semibold text-marca rounded focus-visible:ring-2 focus-visible:ring-marca/60" aria-expanded={abierta}
                        onClick={() => setAbiertas(x => ({ ...x, [f.productoId]: !abierta }))}>{abierta ? 'Ocultar detalle' : 'Ver detalle'}</button>
                    </p>
                    {errores[f.productoId] && <p className="text-xs font-medium text-urgente">{errores[f.productoId]}</p>}
                      {!errorVer && e.nombre.trim() && ver?.nombres[f.productoId] !== e.nombre.trim() && (
                        <p className="flex items-center gap-1.5 text-xs text-tinta-2" role="status"><Loader2 size={13} className="animate-spin" /> Buscando en Obuma «{e.nombre.trim()}»…</p>
                      )}
                      {a.igual && (
                        <p className="text-xs font-medium text-urgente flex items-start gap-1"><AlertTriangle size={13} className="mt-px flex-shrink-0" />
                          <span>Ya existe en Obuma con este nombre: {a.igual.codigo} · {a.igual.nombre} <button type="button" disabled={!!creando} className="font-semibold underline" onClick={() => editar(f.productoId, { existente: { obumaProductoId: a.igual!.id, codigo: a.igual!.codigo, nombre: a.igual!.nombre } })}>Usar este</button></span>
                        </p>
                      )}
                    {abierta && (
                      <div className="space-y-1.5 border-t border-linea dark:border-slate-800 pt-1.5">
                        {f.cotizacion && <p className="text-xs text-tinta-2 dark:text-slate-300">{f.cotizacion.proveedor} {clp(f.cotizacion.precio)} ({f.cotizacion.elegida ? 'compra elegida' : 'menor precio, sin elegir'})</p>}
                        {alPrecio(f).map(l => <p key={l} className="text-xs text-tinta-2 dark:text-slate-300">{f.cotizacion!.lineas.includes(l) ? 'Cotizado' : 'También a ese precio'}: {l}</p>)}
                        {a.proveedorNuevo && <p className="text-xs font-medium text-amber-700">La compra elegida ahora es de {a.proveedorNuevo}: este nombre salió de otra cotización. Usa «Volver a proponer» o corrígelo.</p>}
                        {!e.existente && (<>
                      <p className="text-xs text-tinta-3">
                        {e.subcategoriaId && e.subcategoriaId === f.subcategoriaId ? (f.origen === 'ia' ? 'Subcategoría propuesta por la IA' : f.origen === 'parecidos' ? 'Subcategoría de productos parecidos' : 'Subcategoría de servicios') : e.subcategoriaId ? 'Subcategoría elegida a mano' : ''}
                        {f.similares[0] && <>{e.subcategoriaId ? ' · ' : ''}Parecido en Obuma: {f.similares[0].nombre.slice(0, 45)} ({sub.get(f.similares[0].subcategoriaId) || 'sin subcategoría'})</>}
                      </p>
                      {verificado && e.nombre.trim() && !a.igual && !a.duplicado && !a.contenido && !a.hallazgos.some(h => h.veredicto !== 'PARECIDO') && (
                        <p className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
                          {iaDe(f.productoId)?.hallazgos ? 'No existe en Obuma: ni con este nombre ni, según la IA, con otro' : 'Ninguno en Obuma se llama exactamente así'}
                        </p>
                      )}
                      {(() => {
                        const c = ver?.nombres[f.productoId] === e.nombre.trim() ? ver.filas[f.productoId]?.coincidencias : undefined;
                        if (!c || !e.nombre.trim()) return null;
                        if (!c.total) return <p className="text-xs text-tinta-3">En Obuma no hay nada con esas palabras.</p>;
                        const palabra = c.por === 'nombre' ? e.nombre.trim() : e.nombre.trim().split(/\s+/)[0];
                        // Se abre sola en la fila cuyo nombre se cambió a mano.
                        const editado = e.nombre.trim() !== (f.nombre || nombreDeLicitacion(f.descripcion)).trim();
                        return (
                          <details key={editado ? 'editado' : 'propuesto'} open={editado || a.contenido} className="text-xs rounded-lg border border-linea dark:border-slate-700">
                            <summary className="cursor-pointer px-2.5 py-1.5 font-semibold text-tinta dark:text-slate-100">En Obuma hay {c.total} con «{palabra}»: míralos antes de crear</summary>
                            <ul className="max-h-48 overflow-y-auto divide-y divide-linea dark:divide-slate-800 border-t border-linea dark:border-slate-700">
                              {c.lista.map(x => (
                                <li key={x.id} className="flex items-center gap-2 px-2.5 py-1.5">
                                  <span className="min-w-0 flex-1 text-tinta-2 dark:text-slate-300"><b className="tabular-nums">{x.codigo}</b> · {x.nombre} <span className="text-tinta-3">({sub.get(x.subcategoriaId) || 'sin subcategoría'})</span></span>
                                  <button type="button" disabled={!!creando} className="font-semibold text-marca underline flex-shrink-0" onClick={() => editar(f.productoId, { existente: { obumaProductoId: x.id, codigo: x.codigo, nombre: x.nombre } })}>Usar este</button>
                                </li>
                              ))}
                              {c.total > c.lista.length && <li className="px-2.5 py-1.5 text-tinta-3">Y {c.total - c.lista.length} más: escribe otra palabra para acotar.</li>}
                            </ul>
                          </details>
                        );
                      })()}
                      {iaDe(f.productoId) && !iaDe(f.productoId)!.hallazgos && <p className="text-xs text-amber-800">La IA no respondió para este: revisa tú si está con otro nombre.</p>}
                      {a.hallazgos.length > 0 && (
                        <ul className="space-y-1">
                          {a.hallazgos.map(h => (
                            <li key={h.id} className={`text-xs ${h.veredicto === 'MISMO' ? 'text-urgente font-medium' : h.veredicto === 'POSIBLE' ? 'text-amber-800' : 'text-tinta-3'}`}>
                              {h.veredicto === 'MISMO' ? 'La IA dice que es el mismo' : h.veredicto === 'POSIBLE' ? 'Podría ser el mismo' : 'Mismo tipo, pero distinto'}: {h.codigo} · {h.nombre.slice(0, 70)}
                              {h.por && <span className="font-normal"> — {h.por}</span>}{' '}
                              <button type="button" disabled={!!creando} className="font-semibold underline" onClick={() => editar(f.productoId, { existente: { obumaProductoId: h.id, codigo: h.codigo, nombre: h.nombre } })}>Usar este</button>
                            </li>
                          ))}
                        </ul>
                      )}
                      {codigo && !a.igual && <p className="text-xs text-tinta-2 dark:text-slate-300">Quedaría como <b className="tabular-nums">SKU {codigo}</b> · Mercado Publico / {sub.get(e.subcategoriaId)}</p>}
                      {a.duplicado && (
                        <p className="text-xs text-amber-800 flex items-start gap-1"><AlertTriangle size={13} className="mt-px flex-shrink-0" />
                          <span>Puede que ya exista: {a.duplicado.codigo} · {a.duplicado.nombre.slice(0, 60)} <button type="button" disabled={!!creando} className="font-semibold underline" onClick={() => editar(f.productoId, { existente: { obumaProductoId: a.duplicado!.id, codigo: a.duplicado!.codigo, nombre: a.duplicado!.nombre } })}>Usar este</button></span>
                        </p>
                      )}
                      {verificado && !a.igual && estadoIA(f) === 'decidir' && (
                        <p className="text-xs"><button type="button" disabled={!!creando} className="font-semibold text-marca underline" onClick={() => editar(f.productoId, { distinto: e.nombre.trim() })}>{iaDe(f.productoId)?.hallazgos ? 'Ya miré las dudas: ninguno es el mismo, crear uno nuevo' : 'La IA no revisó este: ya busqué yo y no existe'}</button></p>
                      )}
                      {a.nombreGenerico && <p className="text-xs text-amber-800">No hay línea cotizada: el nombre es el de la licitación{f.costo == null && e.delCosteo ? ' y el costo el del costeo' : ''}. Revísalo antes de crear.</p>}
                      {a.repetido && <p className="text-xs text-amber-800">Otro producto de esta lista tiene el mismo nombre: distínguelos.</p>}
                        </>)}
                      </div>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </>}
      </div>
    </Modal>
  );
}
