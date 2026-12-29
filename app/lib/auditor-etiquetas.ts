// Cómo se nombran los ítems en el Auditor. Sin imports a propósito: lo usan la pantalla y el servidor (auditor-opciones-core arrastra la base de datos).

/** Número visible de cada línea: el de la LÍNEA de Mercado Público (lineaReal; caso 1414396-26-LP26: solo la línea 7) o, si no se sabe, el ítem
 *  del costeo. Si una línea tiene varios ítems (o dos filas comparten número), 7.1, 7.2… en el orden del costeo. */
export function etiquetasDeItem(lineas: Array<{ filaId: string; item: number; lineaReal?: number | null }>): Map<string, string> {
  const veces = new Map<string, number>();
  for (const l of lineas) veces.set(String(l.lineaReal ?? l.item), (veces.get(String(l.lineaReal ?? l.item)) ?? 0) + 1);
  const vistos = new Map<string, number>();
  return new Map(lineas.map(l => {
    const k = String(l.lineaReal ?? l.item);
    if ((veces.get(k) ?? 0) < 2) return [l.filaId, k];
    const n = (vistos.get(k) ?? 0) + 1; vistos.set(k, n);
    return [l.filaId, `${k}.${n}`];
  }));
}

/** Quién cotiza una opción. Si el documento no trae el nombre, el RUT o el archivo: con eso la persona lo ubica. */
export function nombreDeQuienCotiza(o: { proveedorRazonSocial: string | null; proveedorRut: string | null; respaldos: Array<{ vigente: boolean; tipo: string; documentoNombre: string | null }> }): string {
  const archivo = o.respaldos.find(r => r.vigente && r.tipo !== 'ficha_tecnica')?.documentoNombre;
  return o.proveedorRazonSocial || (o.proveedorRut ? `Proveedor RUT ${o.proveedorRut}` : archivo ? `Cotización «${archivo}»` : 'Proveedor sin nombre');
}

/** «45 a 52, 60»: 37 números seguidos no se leen. */
export function listaCorta(etiquetas: string[]): string {
  const tramos: string[][] = [];
  for (const x of etiquetas) {
    const t = tramos[tramos.length - 1];
    if (t && /^\d+$/.test(x) && Number(x) === Number(t[t.length - 1]) + 1) t.push(x); else tramos.push([x]);
  }
  return tramos.map(t => t.length > 2 ? `${t[0]} a ${t[t.length - 1]}` : t.join(', ')).join(', ');
}

/** «1.1 a 1.8 · 1.10 · 1.13 a 1.18»: recibe, en el orden de la pantalla, la etiqueta de cada ítem incluido y null en los que no. */
export function tramosDeItems(etiquetas: Array<string | null>): string {
  const tramos: string[][] = [];
  const n = (x: string) => Number(x.split('.').pop());   // si la numeración salta (31 → 33), el tramo se corta: «1 a 44» con 43 ítems confunde
  etiquetas.forEach((x, i) => {
    if (x == null) return;
    const antes = i > 0 ? etiquetas[i - 1] : null;
    if (antes != null && n(x) === n(antes) + 1) tramos[tramos.length - 1].push(x); else tramos.push([x]);
  });
  return tramos.map(t => t.length > 2 ? `${t[0]} a ${t[t.length - 1]}` : t.join(' · ')).join(' · ');
}
