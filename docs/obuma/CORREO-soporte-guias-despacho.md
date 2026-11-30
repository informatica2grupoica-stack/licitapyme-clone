**Asunto:** Crear guías de despacho (DTE 52) por API — Inversiones Claro

Hola, equipo de Obuma:

Queremos crear guías de despacho electrónicas desde nuestro sistema con `POST /v1.0/ventasIntegracionExternas.create.json` y `venta_tipo_dcto = 52`. Antes de emitir la primera, necesitamos confirmar:

1. ¿Este método sirve para guías de despacho (tipo 52)? En la especificación de la API solo aparecen nombrados los tipos 4, 33 y 34 («admite otros tipos DTE»).
2. ¿Obuma asigna el folio, timbra la guía y la envía al SII automáticamente?
3. Muchas de nuestras guías se emiten sin chofer ni patente. Cuando sí queremos ponerlos, ¿cómo se envían el RUT y el nombre del chofer y la patente? No aparecen en la documentación del método. Hoy preparamos `venta_guia_rut_chofer`, `venta_guia_nombre_chofer` y `venta_guia_patente`, los nombres que vemos al leer una guía.
4. ¿Hay un ambiente de pruebas que NO emita al SII ni toque nuestros datos reales? Al consultar `api-test1.obuma.cl` (solo lectura) vimos nuestras mismas guías, con el mismo total y los mismos últimos folios que en `api.obuma.cl`.
5. `venta_modo_borrador = 5`: la documentación dice que guarda el documento y asigna folio. Con una guía 52, ¿se envía al SII? ¿Se puede eliminar sin perder el folio?
6. ¿`venta_rebajar_stock = 0` crea la guía sin mover el inventario?
7. Si una guía queda mal emitida, ¿cómo se anula (por la web o por la API)?
8. ¿`venta_external_id` con `venta_external_id_validar = 1` evita que se cree dos veces la misma guía?

Si pueden, envíennos un ejemplo completo del JSON para una guía de despacho que constituye venta.

Gracias.
