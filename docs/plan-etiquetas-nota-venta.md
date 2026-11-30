# Plan: Nota de venta + etiquetas de despacho (Logística)

Estado: PLAN, sin código (30-nov-2026). Decidido con el dueño: las etiquetas se hacen desde la nota de venta; la nota de venta se genera en LICITANK y después se manda a Obuma.

## Qué sabemos (verificado en la spec, nada probado contra Obuma)
- `POST /ventasIntegracionExternas.create.json` acepta `venta_tipo_dcto: 4` = nota de venta (spec `docs/obuma/openapi-v1.0.yaml`, ~línea 10220). Contrato «no verificado contra servidor real».
- La nota de venta no es tributaria (sin SII, sin folios CAF). Es el documento más seguro para empezar a escribir en Obuma.
- `api-test1` NO es un ambiente seguro (devuelve los datos de producción). Toda prueba de escritura queda en la empresa real.
- Existe `ventas.deleteNotaVenta` (GET que BORRA): usar solo con el id exacto de una nota que creamos nosotros.
- Ya existe `app/lib/compras-guia-despacho-obuma.ts` (borrador + confirmación + `OBUMA_SIMULAR=1`) y `crearVentaIntegracionExterna` en `app/lib/obuma.ts`: se reutiliza el patrón.
- Hoy en Logística solo hay fleteros (`app/api/logistica/fleteros`). No hay etiquetas.

## Fases

### Fase 0 — Decisiones y lectura (sin escribir nada)
- Confirmar con el dueño: tamaño de etiqueta (¿10×15 cm térmica?), bultos por nota, qué datos van (destinatario, dirección, licitación, N° nota, producto, cantidad, bulto 1/N, logo).
- Ver si las notas de venta ya hechas a mano en Obuma se pueden leer (`ventas.list` con `tipo_dcto=4`) para copiar su formato y comprobar que el filtro existe. Solo lectura.
- Leer `compras-guia-despacho-obuma.ts` entero para copiar cómo arma cliente/bodega/líneas.

#### Resultado Fase 0 (30-nov-2026, solo lectura + 1 nota de prueba anulada)
- **Probado en vivo:** crear nota tipo 4 con `ventasIntegracionExternas.create` funciona (folio 1013, hoy ANULADA). «Borrar» (`ventas.deleteNotaVenta`) solo **anula**; el folio queda ocupado. Ver `docs/memoria/obuma-api.md`.
- **Qué repiten las notas reales (últimas 14):** bodega «BOD. MERCADO PUBLICO» (id 2916, código `BOD002`, sucursal Talagante `SUC001`), canal «MERCADO PUBLICO» (código `CV002`, id 939), vendedor 5707 (código 2121), centro de costo SIEMPRE (la licitación), dirección de despacho SIEMPRE, SKU en cada línea, lista de precio y condición de pago en 0, sin observación. La sucursal varía (Talagante o Casa Matriz).
- **Referencia a la OC de MP** (tipo 801, folio de la OC, razón «ID de la licitación») solo en 1 de las 3 miradas a fondo; no es obligatoria.
- **Fecha de entrega** (`venta_nv_fecha_entrega`, que las notas reales sí traen) NO está en la spec de creación: sin probar cómo mandarla. Podría ir solo en la etiqueta/LICITANK.
- **Ya tenemos casi todo el armado:** `compras-guia-despacho-obuma.ts` (líneas 160-230) manda sucursal por bodega, centro de costo por licitación, referencia 801, cliente por RUT, líneas con `codigo_comercial`. La nota de venta es una copia con `venta_tipo_dcto: 4`, sin chofer/patente/traslado y sin rebajar stock.
- **Quedan por probar** (con 1 nota real, última): `venta_canal` = `CV002`, `venta_vendedor`, `venta_bodega` = `BOD002`, `venta_centro_costo` con código real y si Obuma acepta SKU existente en vez de nombre suelto.

**Decisión del dueño (30-nov):** la bodega de las notas de venta es SIEMPRE «BOD. MERCADO PUBLICO» (`BOD002`, sucursal Talagante `SUC001`). Va como ajuste por empresa (bodega, canal y vendedor por defecto, en la config de la empresa-cliente), nunca escrita en el código. Se manda siempre sin rebajar stock. Como la bodega ya fija la sucursal (Talagante), la variación Talagante/Casa Matriz que se vio en notas viejas no se replica: sale de la bodega.

**Decisiones del dueño (30-nov) — etiqueta y quién crea la nota:**
- **Quién (corregido por el dueño, 30-nov):** NO existe un perfil de Logística. La nota de venta y las etiquetas las hacen los usuarios de **Compras** y los **admin**; se usa el permiso de Compras que ya existe (el mismo del menú «Fleteros», `puedeVerCompras`), sin permiso ni perfil nuevo.
- **Dónde:** tarjeta «Nota de venta» en la ficha del negocio, etapa «Entrega y cierre» (antes de la guía y el acta), más una pantalla «Notas de venta» bajo el menú Logística (`/logistica/notas-venta`) con todas las notas; ambas muestran las mismas notas.
- **Formatos de papel (se elige al imprimir):** carta completa (lo normal), media carta, y uno más por definir (candidato: 10×15 cm térmica). El formato es una lista que se puede ampliar.
- **Contenido (opciones que se marcan al imprimir):** con logo / sin logo (el logo sale de la empresa); SKU, cantidad y nombre de cada ítem; N° de nota de venta; cliente. Dirección de despacho y licitación quedan como opciones extra (sin confirmar con el dueño).
- Una etiqueta por bulto «1/N»: con ítems largos, una etiqueta carta puede llevar muchas líneas; si no caben, sigue en la hoja siguiente.

### Fase 1 — Nota de venta en LICITANK (sin Obuma) — HECHA EN CÓDIGO el 30-nov (sin ver en navegador ni desplegar)
- Migración nueva: tabla `compras_nota_venta` (+ líneas) con `cliente_id` (multiempresa), `negocio_id`, `empresa_id` emisora, cliente, dirección de despacho, líneas (producto, cantidad, precio neto), estado (`BORRADOR`/`EMITIDA`/`ANULADA`), `obuma_venta_id` y `obuma_folio` nulos.
- Núcleo puro `compras-nota-venta-core.ts` (armar líneas desde el acta/costeo con la regla «venta y costo solo con las líneas ganadas», totales neto/IVA/bruto) con pruebas.
- Ruta API + tarjeta en «Entrega y cierre» o Logística: crear borrador, editar cantidades/dirección, ver.
- Nada de datos de empresa en el código; emisor y logo salen de la empresa (skill `multiempresa-escalable`).

### Fase 2 — Etiquetas desde la nota de venta
- PDF de etiquetas, una por bulto (`1/N`), generado desde la nota (patrón de `compras-guia-pdf.ts`).
- Pantalla en Logística: elegir nota → cantidad de bultos → vista previa → imprimir.
- Esta fase no depende de Obuma: se puede usar apenas esté lista.

### Fase 3 — Enviar la nota a Obuma
- Botón «Enviar a Obuma» con borrador visible y confirmación de una persona (igual que la guía), `OBUMA_SIMULAR=1` apagado solo en la prueba real.
- Prueba: UNA nota real de un negocio chico; guardar `obuma_venta_id`/folio; comprobar en Obuma que quedó bien; borrarla con `deleteNotaVenta` solo si el dueño lo autoriza.
- Evitar duplicados: id externo por nota (como `idExternoGuia`) y no reenviar si ya tiene `obuma_venta_id`.
- Respetar el límite de 1.500 llamadas/día por método.

### Fase 4 — Cierre
- Entrada en `docs/memoria/compras.md` (o módulo Logística) e índice; actualizar `obuma-api.md` con lo realmente probado.

## Riesgos
- El contrato de Obuma puede rechazar campos o exigir algunos no documentados → por eso la Fase 3 va última y con una sola nota.
- Escribir en Obuma deja registro real en la empresa; no hay ambiente de prueba.
- Si `ventas.list` no lista notas de venta, no se podrá sincronizar su estado desde Obuma (la nota igual vive en LICITANK).

## Pendiente de decidir (dueño)
1. Tamaño y contenido de la etiqueta.
2. Quién y desde qué pantalla crea la nota (¿Compras al cerrar la entrega, o Logística?).
3. ¿Ya hacen notas de venta a mano en Obuma? ¿Con qué formato?
