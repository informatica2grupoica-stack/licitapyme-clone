// JUNTAR DOS GUARDADOS DEL COSTEO (17-dic-2026): dos personas en el mismo costeo ya no se rechazan.
// Mezcla de tres vías: `base` = lo que tenía la pantalla al cargar, `mio` = lo que hay en pantalla,
// `otro` = lo que guardó la otra persona. Cada casilla que yo no toqué queda como la dejó la otra
// persona; si las dos cambiaron la misma casilla, queda la mía y se informa en `choques`.
// Pura: la usan el servidor (al guardar) y el editor (para no perder lo tecleado mientras guardaba).

type Obj = Record<string, any>;

const igual = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const nombreProducto = (f: Obj) => `${f.lineaReal ?? ''}|${String(f.detalle ?? '').trim().toLowerCase()}`;

const ETIQUETA: Record<string, string> = {
  detalle: 'Detalle', complemento: 'Complemento', unidad: 'Unidad', skuProveedor: 'SKU', cantidad: 'Cantidad',
  valorConIva: 'Valor c/IVA', costoRealUnitario: 'Costo unit. REAL', margenVenta: 'Margen', imagenUrl: 'Imagen',
  link1: 'Link 1', link2: 'Link 2', link3: 'Link 3', costoAdicionalNeto: 'Costo adicional',
};

export interface Mezcla<T> { estado: T; choques: string[] }

/** Campo por campo. `choque` se llama cuando las dos personas cambiaron lo mismo a valores distintos. */
function mezclarCampos(base: Obj | undefined, mio: Obj, otro: Obj, saltar: string[], choque?: (campo: string, delOtro: unknown) => void): Obj {
  const r: Obj = {};
  for (const k of new Set([...Object.keys(otro), ...Object.keys(mio)])) {
    if (saltar.includes(k)) continue;
    const b = base?.[k], m = mio[k], o = otro[k];
    if (igual(m, o) || (base && igual(m, b))) r[k] = o;
    else {
      // Sin base (fila que las dos pantallas crearon por separado) lo vacío no pisa lo escrito.
      const vacio = (v: unknown) => v == null || v === '';
      r[k] = !base && vacio(m) ? o : m;
      if (!(base && igual(o, b)) && !vacio(o) && !igual(r[k], o)) choque?.(k, o);
    }
  }
  return r;
}

/** id → fila con el nombre de su hoja. */
function filasPorId(estado: Obj | null | undefined): Map<string, { fila: Obj; hoja: string }> {
  const m = new Map<string, { fila: Obj; hoja: string }>();
  for (const g of estado?.grupos ?? []) for (const f of g.filas ?? []) m.set(f.id, { fila: f, hoja: g.nombre });
  return m;
}

export function mezclarCosteos<T extends Obj>(base: T | null | undefined, mio: T, otro: T): Mezcla<T> {
  const choques: string[] = [];
  const b = filasPorId(base), m = filasPorId(mio), o = filasPorId(otro);

  // Un costeo nunca guardado genera ids distintos en cada pantalla: esas filas se reconocen por producto.
  const libres = new Map<string, string[]>();
  for (const [id, x] of m) if (!o.has(id)) libres.set(nombreProducto(x.fila), [...(libres.get(nombreProducto(x.fila)) ?? []), id]);
  for (const [id, x] of [...o]) {
    if (m.has(id) || b.has(id)) continue;
    const par = libres.get(nombreProducto(x.fila))?.shift();
    if (par) { o.delete(id); o.set(par, { fila: { ...x.fila, id: par }, hoja: x.hoja }); }
  }

  const finales = new Map<string, { fila: Obj; hoja: string }>();
  for (const id of new Set([...o.keys(), ...m.keys()])) {
    const vb = b.get(id), vm = m.get(id), vo = o.get(id);
    if (vm && vo) {
      const fila = mezclarCampos(vb?.fila, vm.fila, vo.fila, ['id', 'item'], (campo, delOtro) =>
        choques.push(`Ítem ${vm.fila.item} · ${ETIQUETA[campo] ?? campo}: la otra persona puso «${String(delOtro ?? '').slice(0, 60)}»`));
      finales.set(id, { fila: { ...fila, id, item: vm.fila.item }, hoja: vb && vm.hoja === vb.hoja ? vo.hoja : vm.hoja });
      continue;
    }
    const queda = (vm ?? vo)!;
    // Está en un solo lado: o es nueva (se queda), o el otro lado la borró (se va, salvo que acá se haya trabajado).
    if (!vb || !igual({ ...queda.fila, item: 0 }, { ...vb.fila, item: 0 })) finales.set(id, queda);
  }

  const gm = new Map<string, Obj>((mio.grupos ?? []).map((g: Obj) => [g.nombre, g]));
  const go = new Map<string, Obj>((otro.grupos ?? []).map((g: Obj) => [g.nombre, g]));
  const gb = new Map<string, Obj>((base?.grupos ?? []).map((g: Obj) => [g.nombre, g]));
  const grupos: Obj[] = [];
  for (const nombre of new Set<string>([...gm.keys(), ...go.keys()])) {
    const vm = gm.get(nombre), vo = go.get(nombre);
    const filas = [...finales.values()].filter(x => x.hoja === nombre).map((x, i) => ({ ...x.fila, item: i + 1 }));
    // Hoja que un lado eliminó o unió y que quedó sin filas: no vuelve.
    if (!filas.length && (!vm || !vo) && gb.has(nombre)) continue;
    grupos.push({ ...mezclarCampos(gb.get(nombre), vm ?? vo!, vo ?? vm!, ['filas']), filas });
  }

  const cabecera = mezclarCampos(base ?? undefined, mio, otro, ['grupos', 'baseActualizadoAt', 'base']);
  return { estado: { ...cabecera, grupos } as unknown as T, choques };
}
