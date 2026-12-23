// Reglas para editar o eliminar un SKU ya creado (sin base ni red). Las lecturas y escrituras están en compras-sku-editar.ts.

export interface UsoProductoObuma {
  /** Otros productos (de esta u otras licitaciones) enlazados al mismo producto de Obuma. */
  otros: { licitacion: string | null }[];
  /** Lo creó Licitank, según el historial. Si no, ya existía en Obuma y puede usarse por fuera. */
  creadoEnLicitank: boolean;
  /** Folios de órdenes de compra vigentes de OTRAS licitaciones que lo llevan. */
  ocsAjenas: string[];
  /** Obuma le registra alguna compra o venta. */
  conMovimiento: boolean;
}

const lista = (xs: (string | null)[]) => {
  const u = [...new Set(xs.filter((x): x is string => !!x))];
  return u.slice(0, 3).join(', ') + (u.length > 3 ? ` y ${u.length - 3} más` : '');
};

/** Por qué el producto debe seguir activo en Obuma aunque se quite el SKU de esta licitación. null = se puede desactivar. */
export function motivoParaNoDesactivar(u: UsoProductoObuma): string | null {
  if (u.otros.length) return `también lo usa ${lista(u.otros.map(o => o.licitacion)) || 'otro producto'}`;
  if (u.ocsAjenas.length) return `está en otra orden de compra (${lista(u.ocsAjenas)})`;
  if (!u.creadoEnLicitank) return 'ya existía en Obuma antes de enlazarlo aquí';
  if (u.conMovimiento) return 'Obuma le registra compras o ventas';
  return null;
}

/** Aviso que hay que confirmar antes de editar: el cambio se ve en más lados que esta licitación. null = no hace falta. */
export function avisoDeCompartido(u: UsoProductoObuma): string | null {
  const motivo = motivoParaNoDesactivar({ ...u, conMovimiento: false });
  return motivo && `Este producto de Obuma ${motivo}: el cambio se verá en todos lados.`;
}

/** Fecha real de Obuma («0000-00-00» y vacío son «nunca»). */
export const hayFecha = (v: unknown) => /^[1-9]\d{3}-/.test(String(v ?? ''));

/** ¿Alguna línea de esta orden (items_json de obuma_compras) lleva el producto? */
export function ordenLlevaProducto(itemsJson: string | null, productoId: string, codigo: string | null): boolean {
  try {
    return (JSON.parse(itemsJson || '[]') as any[]).some(it => {
      const id = String(it.producto_id ?? '');
      return id && id !== '0' ? id === productoId : !!codigo && String(it.codigo_comercial ?? '') === codigo;
    });
  } catch { return false; }
}
