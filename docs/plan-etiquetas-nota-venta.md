# Plan: Nota de venta + etiquetas de despacho (Logística)

## RETOMAR AQUÍ (guardado al cerrar el 30-nov-2026; ESTO manda sobre las líneas antiguas de más abajo)
**Estado:** el commit `ddcb1bb2` trae el selector de bultos y parte del armado de la nota. **Sin commit:** la regla «no pasarse de lo ganado», precios con decimales, el PDF ORIGINAL de Obuma en las miniaturas y el borrado de la copia propia (ver `git status`). tsc ok, 19 pruebas. No se comprobó qué está desplegado.
**Reglas del dueño** (`docs/memoria/compras.md`, 30-nov «noche, 10» a «13»): la nota de venta se crea en Obuma desde LICITANK y se ve con el original de Obuma; el logo propio va solo en las etiquetas; las notas de una licitación suman justo lo ganado; las etiquetas son un paso aparte.
**Mañana, en orden:**
1. El dueño inicia sesión en localhost → comprobar que la miniatura de la nota 990 (negocio 1191, sin confirmar que sea ese) abre el PDF original.
2. Probar «Guardar cambios» de un borrador con decimales y «Guardar armado» de bultos (escriben en la base real: pedir OK).
3. Decidir: etiquetas en notas entre empresas del grupo (en la 990 saldrían remitente y destinatario Comercial MP).
4. Fase 3: preparar el envío a Obuma sin enviar (repetir el control de lo ganado); la primera nota real solo con OK del dueño. Datos de Obuma abajo.
**Pendientes menores:** 4 borradores vacíos en el 315 (ids 1, 2, 4, 5; no borrar sin OK); sin probar descarga de etiquetas, térmica en pantalla con el selector, modo oscuro y 800 px del selector y del armado; avisar a Obuma de los enlaces de PDF que abren sin sesión.

### Antecedente (30-nov, noche; ya superado en parte)
**Actualización:** la revisión en pantalla del 315 YA SE HIZO (ver `docs/memoria/compras.md`, 30-nov «noche, 3»): funciona; los 3 detalles visuales ya se corrigieron («noche, 4»); queda probar la descarga, media carta y varios bultos, y las decisiones del dueño de abajo.
**Dónde quedó:** Fases 0, 1 y 2 hechas EN CÓDIGO, sin commit, sin desplegar y SIN VER EN PANTALLA (pide login del dueño). Falta la Fase 3 (enviar a Obuma) y verlo en el navegador.
**Lo primero:** abrir `/compras/315` (licitación 1422051-16-LP26, 5 notas de Obuma: 977-981) en el navegador con la sesión del dueño → etapa «Entrega y cierre» → pestaña «Nota de venta». Revisar a 1366 y ~800 px, claro y oscuro: tarjeta «Notas de venta en Obuma · etiquetas» (lista, ventana de etiquetas, vista previa, descarga) y la tarjeta «Nota de venta» (borrador propio; en el 315 saldría con productos sin SKU ni precio: es lo esperado). NO pulsar «Crear nota de venta» en producción (escribe en la base real); mirar, no operar.
**Archivos nuevos/tocados (todos sin commit salvo lo que el dueño haya subido):** `app/lib/compras-nota-venta-core.ts` + `compras-nota-venta.ts` + `docs/migration-213-notas-venta.sql`; `app/lib/compras-etiqueta-core.ts` + `compras-etiqueta-pdf.ts`; `app/lib/obuma.ts` (al final: `listarNotasVentaObuma`, `notaVentaObumaPorId`); rutas `app/api/compras/[negocioId]/nota-venta/`, `.../nota-venta-obuma/` y `app/api/logistica/notas-venta/`; pantallas `app/negocios/[id]/NotaVentaCard.tsx`, `NotasObumaEtiquetasCard.tsx` y `app/logistica/notas-venta/page.tsx`; menú en `AppLayout.tsx`; pestaña en `ComprasChrome.tsx`; pruebas en `app/lib/__tests__/compras-{nota-venta,etiqueta}-core.test.mts`.
**Pendientes de decisión del dueño:** (1) ¿el 3.er formato de etiqueta es 10×15 cm térmica? (2) ¿se despacha todo de una vez o en partes (el borrador propio solo sirve para despacho completo)? (3) ¿precio de las líneas siempre el del costeo? (4) ¿seguimos con la Fase 3 (enviar la nota a Obuma, probar con UNA nota: canal CV002, bodega BOD002, vendedor 5707/2121, centro de costo, SKU real)?
**Datos clave de Obuma:** crear nota tipo 4 funciona; «borrar» solo ANULA (folio 1013 quedó anulado por la prueba); bodega siempre BOD. MERCADO PUBLICO (BOD002). Ver `docs/memoria/obuma-api.md` y `docs/memoria/compras.md` (entradas del 30-nov, noche).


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

### Fase 2 — Etiquetas desde la nota de venta — HECHA EN CÓDIGO el 30-nov, DESDE LAS NOTAS DE OBUMA (decisión del dueño; sin ver en navegador)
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
