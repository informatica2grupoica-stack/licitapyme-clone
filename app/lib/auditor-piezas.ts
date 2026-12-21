// Sin imports a propósito: lo usan la pantalla y el servidor (desde un núcleo con dependencias arrastraría la BD al navegador).

/** Lo que suma a UNA unidad del ítem comprar `cantidad` piezas para las `unidadesItem` unidades. */
export const porUnidadDePieza = (unitario: number, cantidad: number, unidadesItem: number) =>
  Math.round((unitario * cantidad) / (unidadesItem > 0 ? unidadesItem : 1));
