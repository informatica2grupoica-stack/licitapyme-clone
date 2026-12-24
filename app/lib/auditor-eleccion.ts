// AUDITOR · QUÉ COTIZACIÓN SE ELIGIÓ EN CADA ÍTEM (pedido del dueño, 24-dic-2026). Puro y sin imports de servidor: lo usa la pantalla.
// Elegir no es aprobar: se puede marcar una cotización aunque todavía le falte la ficha o un dato. Los frenos siguen estando al enviar a aprobar.

/** Eventos `elegida` en orden → qué opción quedó elegida en cada ítem. */
export function plegarElecciones(detalles: Array<{ opcionId: number; detalle: string | null }>): Map<string, number> {
  const out = new Map<string, number>();
  for (const { opcionId, detalle } of detalles) {
    try {
      const d = JSON.parse(detalle || '{}');
      if (!d.filaId) continue;
      if (d.elegir) out.set(String(d.filaId), opcionId);
      else if (out.get(String(d.filaId)) === opcionId) out.delete(String(d.filaId));
    } catch { /* evento mal formado */ }
  }
  return out;
}

/** La cotización que manda en el ítem: la ya firmada o enviada; si no, la que marcó una persona; si no, la única con precio. */
export function elegidaDeLinea<O extends { id: number; estado: string }>(
  l: { opciones: O[]; opcionDefinitivaId: number | null; opcionElegidaId?: number | null }, conPrecio: (o: O) => boolean,
): { opcion: O; unica: boolean } | null {
  const vivas = l.opciones.filter(o => o.estado !== 'descartada');
  const marcada = vivas.find(o => o.id === l.opcionDefinitivaId) ?? vivas.find(o => o.id === l.opcionElegidaId);
  if (marcada) return { opcion: marcada, unica: false };
  const precios = vivas.filter(conPrecio);
  return precios.length === 1 ? { opcion: precios[0], unica: true } : null;
}
