# API de Obuma

**Antes de tocar cualquier llamada a Obuma, lee `docs/obuma/GUIA-API.md`** (spec oficial completa en `docs/obuma/openapi-v1.0.yaml`, índice en `docs/obuma/indice-endpoints.txt`). Todo se entrega por `app/lib/obuma.ts` (capa HTTP) y `app/lib/obuma-compras.ts` (cron).

## 2026-11-30 (tarde) — Notas de venta (tipo 4): crear desde LICITANK PROBADO en vivo; «borrar» = ANULAR
- **Crear funciona:** `ventasIntegracionExternas.create` con `venta_tipo_dcto: 4` y solo `cliente_id`, `venta_fecha`, neto/iva/total, `venta_detalle[{producto_nombre,cantidad,producto_precio,subtotal}]`, `venta_observacion` y `venta_external_id`. Respuesta `result_dte[0]` = `dte_id` (= `venta_id`) y `dte_folio`. Queda EMITIDA, sin stock, sin contabilidad, sin SII (`dte_pdf: no-procede`). Sin sucursal, bodega ni centro de costo si no se mandan (`rel_sucursal_id` 0, `venta_centro_costo` 0; las reales traen ambos): falta probar cómo mandarlos. Se creó con producto suelto por nombre (Obuma le puso un código propio); falta probar con `producto_id`/SKU real.
- **Borrar NO elimina:** `ventas.deleteNotaVenta?id_venta=…` responde «anula nota venta» y la nota queda `ANULADA` con su folio (prueba: id 8607920, folio 1013, Comercial MP SPA, $1.190, obs «PRUEBA LICITANK - ELIMINAR»). El folio 1013 quedó ocupado y anulado: no se puede «des-crear». Lo borrado solo se ve anulado en Obuma; no se probó borrar una FACTURADA (no hacerlo).
- **Se pueden leer:** `ventas.list?tipo_dcto=4` (1.010 al 30-nov, estados EMITIDA/FACTURADA/ANULADA) y `ventas.listOne/{id}` (trae cliente, líneas, referencias OC tipo 801, sucursal, bodega, centro de costo, canal «MERCADO PUBLICO»). `clientes.list` NO filtra por `cliente_razon_social` (devuelve todo igual); usar `clientes.findByRut.json/{rut}`.
- Plan: `docs/plan-etiquetas-nota-venta.md`. Scripts de la prueba solo en el scratchpad, no en el repo.

## 2026-11-30 — ¿Guías 52 desde LICITANK? Documentado en parte, NUNCA probado (solo lecturas, nada creado)
- `ventasIntegracionExternas.create` está en la spec (trae `venta_guia_tipo_traslado/despacho`; nombra tipos 4/33/34 «y otros DTE»; NO trae chofer ni patente). `venta_modo_borrador=5` NO es simulación: guarda y asigna folio.
- **`api-test1` NO sirve como ambiente seguro:** devolvió las mismas guías que producción (empresa 1005, 1.826, últimas 1924-1926). No escribir ahí creyendo que es prueba.
- Folios tipo 52: rango 1461-1960, último usado 1926 (quedan 34).
- 30-nov: la spec en línea (`/v1.0/openapi.yaml`, enlazada desde `/v1.0/docs/`) es IDÉNTICA a la copia guardada: 207 operaciones; sin menciones de chofer ni patente.
- Correo con las dudas listo (sin enviar): `docs/obuma/CORREO-soporte-guias-despacho.md`. Ojo: el botón «Crear guía en Obuma» de «Gestionar documentos» emite de verdad (sin `OBUMA_SIMULAR=1`).

## 2026-11-25 — Hallazgos nuevos (probados en vivo)
- **`pg-bancos.list.json` SÍ existe** (id → nombre, código SBIF, RUT): `proveedor_banco_cuenta` es el ID del banco. Antes se creía que no había catálogo.
- **No hay endpoints para crear/renombrar centros de costo ni proyectos** (`contabilidadCentrosDeCostos` y `ext-proyectos` solo `list`/`findById`). El número PR en el nombre del centro lo escribe quien lo crea en Obuma.
- **`proveedores.update.json` no borra lo que no se manda** (ficha 158108 igual antes y después, con banco/cuenta fuera del payload). Banco, N° y tipo de cuenta siguen sin guardarse al escribir. Correo para Obuma: `docs/obuma/CORREO-soporte-proveedores-banco.md`. Detalle en `compras.md` (2026-11-25).

## 2026-11-24 (noche) — Checkpoint en el cron de Obuma (sin desplegar)
**Qué cambia (`app/lib/obuma-compras.ts`):** el cron ya no pide ítems ni facturas de cada OC en cada corrida. Compara la fila del listado con lo guardado (estado, neto/total/IVA, enlace de factura, referencia, observación, centro de costo, proveedor); si no cambió y ya tiene ítems, RUT y facturas, la salta (0 llamadas). La revisión de notas de crédito (baja `compras.list` entero, ~17 llamadas) corre como máximo cada 6 h en el cron (temporizador en memoria: un reinicio la vuelve a permitir). El botón «Sincronizar con Obuma ahora» (`soloCodigo`) NO usa checkpoint y refresca todo. El resumen trae `sinMovimiento`.
**Pendiente:** desplegar y mirar `sinMovimiento` y el contador por método tras un día; si hace falta ahorrar más, usar `id_dcto_desde` para el barrido del listado.

## 2026-11-24 — Documentación revisada completa y guardada (solo lectura; nada cambiado en código)
**Qué se hizo:** se bajó la especificación OpenAPI (207 operaciones, 57 grupos), se revisó entera, se probó en vivo con la cuenta real y se escribió la guía.
**Hallazgos que importan:**
- **Límite = 1.500 llamadas/día POR MÉTODO**, reinicio a las 00:00; el contador (`endpoint-rate-limit-used/remaining`) viene en el cuerpo de cada respuesta. Hoy a media mañana: `compras.list` 561, `comprasOc.listItems` 407, `comprasDte.list` 374, `comprasOc.list` 260. Obuma puede subir el límite por empresa y método: es lo que hay que pedirles por correo.
- **`fecha_desde` filtra pero OMITE registros** (probado después, 24-nov tarde): `comprasOc.list` con `fecha_desde=2026-05-08` dio 396 de 407 OC (faltaron 11); con 5 semanas de margen aún faltaron 2. **Usar `id_dcto_desde`**: probado exacto en `comprasOc.list` (201 = 201, sin faltantes ni sobrantes); `id_desde` no filtra. Sin probar `id_dcto_desde` en `listItems` y `compras.list`. `limit` máximo 1000 (el cron usa 100). La propuesta de «1 llamada de listItems para todas las OC nuevas» sigue valiendo, pero con `id_dcto_desde`.
- **`ventasCobros.list` trae los cobros con fecha real** (`vp_fecha`, `rel_venta_id`; 1.433 en total = pantalla «Cobros Realizados») y `comprasPagos.list` los pagos a proveedores. `ventas.list` con `tipo_dcto=33/34` trae `venta_total_pagado` (coincide con los cobros).
- Hay un servidor **TEST** (`api-test1.obuma.cl`) — sin probar con nuestro token.
- Hay operaciones GET que BORRAN o MODIFICAN (`compras.delete`, `comprasOc.delete`, `ventas.update`, `ventas.delete`, `contabilidad.createDiario`…): jamás llamarlas por probar.
- HTTP 200 no significa éxito (errores como JSON, texto «Error 005…» o HTML).
**Pendiente (propuesto, no hecho):** cron con `id_dcto_desde`; guardar y vigilar el contador por método; marcar «pagada» con `ventasCobros.list` (fecha real); probar el servidor TEST; correo a Obuma pidiendo subir el límite con estas cifras.

## 2026-11-25 (tarde) — Espejo completo de Obuma en la BD (migration-209 aplicada, sin desplegar)
Tabla `obuma_registro` (entidad: compra, compra_oc, compra_dte, gasto, pago_compra, venta, cobro_venta, cliente, proveedor, producto; `cliente_id`; `raw_json` completo) + `obuma_sync_estado`. Primera carga cuadrada con Obuma (~70.000 filas). **Guías de despacho = `ventas.list` con `tipo_dcto=52`** (1.822). `comprasPagos.list` entrega máx. 500 por página aunque se pida `limit=1000` (y `data-total-pages` se calcula con el limit pedido): el sincronizador corta por total de filas. Fechas de compras/gastos vienen `DD-MM-AAAA`. Estado vacío se guarda como `VIGENTE` (para no perder filas con `<> 'ANULADA'`). **Regla del dueño:** el espejo es para el CHAT; los cron/automatismos de Obuma siguen como están y no se reemplazan por la BD; nada debe releer todo Obuma ni licitaciones sin movimiento, ni tocar lo de licitaciones canceladas o pagadas; pero todo lo NUEVO que llegue de Obuma debe guardarse siempre. Por eso el cron diario 07:55 es incremental (modo rápido: páginas nuevas hasta la primera sin novedades + refresco de documentos con pago nuevo, ~15 llamadas un día tranquilo; `--completo` solo manual). Pendiente: desplegar, ítems de OC/ventas, y migrar las lecturas en vivo a la BD. Detalle en `docs/plan-licitank-100-en-bd.md`.

## 2026-11-25 (noche) — El chat de Compras y Órdenes de compra ya lee Obuma (sin desplegar)
`obuma_compras` + `obuma_registro` agregadas a las secciones «Compras» y «Órdenes de compra» de `chat-secciones.ts`, con nota de cruce: la licitación se une con sus facturas, pagos y guías por **centro de costo** (`obuma_registro.centro_costo = obuma_compras.centro_costo`). Verificado en SQL con datos reales (sin IA): de 44 licitaciones con OC de Obuma, 42 tienen facturas contables y 40 tienen pagos. Sin probar con el chat real (gasta IA) y sin desplegar.
