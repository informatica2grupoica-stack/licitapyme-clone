# Prueba de uso del módulo Negocio (17-12-2026)

Licitación 1548962-3-LE26 (30 productos en 3 líneas), negocio 1844, en la base Docker local. Datos inventados y marcados «PRUEBA QA».

## Errores encontrados (arreglar antes de simplificar)

1. **Precios cambiados sin aviso.** `$118.000` quedó como `$8.000` y `$96.000` como `$6.000`. `separarPrecioPegadoACantidad` (`app/lib/auditor-opciones-core.ts`, línea 187) cree que la cantidad venía pegada al precio porque otra cifra del mismo documento calza («11 × 8.000 = 88.000»). Pasó en 2 productos de 2 cotizaciones distintas.
2. **Ese precio se aprobó.** «Aprobar las 6 líneas que cumplen» aprobó la silla a $8.000 con costeo de $118.000 (−93 %). El resumen final muestra margen 94,7 %. El diálogo de aprobación no lo advierte.
3. **El resumen compara contra el presupuesto total** aunque se oferte una sola línea: muestra «queda 94,7 %» cuando el costeo avisa que la línea 2 está sobre su presupuesto.

**Arreglado el error 1 (17-12-2026):** solo se separa la cantidad cuando el documento escribe el número mal agrupado («17374.000»); un «118.000» se deja tal cual. Un caso pegado que quede bien agrupado («2» + «90.000» = «290.000») ya no se separa: se muestra el precio alto. Las líneas aprobadas con el precio malo hay que revisarlas. No se revisaron cotizaciones reales de producción. **Arreglado el error 2:** aprobar o enviar a aprobar (una o varias) avisa si el costo difiere más de 30 % del costeo, hacia arriba o abajo (`DESVIO_AVISO_PCT` en `AuditorOpcionesPanel.tsx`); no bloquea. El error 3 sigue pendiente.

**Fichas en lote (17-12-2026):** por defecto «cada ficha donde corresponda»: se eligen varias, se asignan por marca y modelo (o por su línea si no hay duda) y después se comparan. Lo dudoso queda «Sin asignar» con el porqué (`destinoDeFicha` en `auditor-opciones-core.ts`, acción `repartir_ficha`). Si las cotizaciones no traen marca/modelo y la línea tiene varias opciones, hay que elegir a mano.

**Bloqueos claros (18-12-2026):** si el respaldo no dice marca ni modelo, se pueden escribir en la tarjeta («Escribir marca y modelo…», con de dónde se sabe): levanta el bloqueo V1 y deja un aviso amarillo. Los botones bloqueados dicen la causa real, y si el costeo no está confirmado sale arriba del Auditor con «Ir al Costeo».

## Lo que más cuesta, de mayor a menor

| # | Qué pasa | Cuánto | Cómo simplificarlo |
|---|---|---|---|
| 1 | Requisitos en «Falta dato» porque la cotización solo trae el nombre del producto | 30 de 30 líneas; 189 requisitos, cada «Lo confirmo» pide escribir lo ofertado | Pedir ficha antes de comparar; confirmar varios a la vez; rellenar el texto desde la ficha |
| 2 | Cotización sin marca ni modelo bloquea la aprobación | Todas las de muebles generales; no hay dónde escribirlos en esa opción | Permitir escribir marca y modelo en la tarjeta, o que sea aviso y no bloqueo |
| 3 | Fichas técnicas una por una, eligiendo antes la línea en una lista de 97 opciones | 30 fichas = 30 elecciones + 30 archivos; cerca de 1 min cada una | Subir todas juntas y que se asignen solas, como las cotizaciones |
| 4 | El mensaje de bloqueo manda a otro lado | «mira la fila Costo» cuando la fila dice «Igual al costeo» y la causa es marca/modelo | Decir la causa en el mismo botón, con el arreglo al lado |
| 5 | La confirmación «comparé con las bases» está en Costeo y el Auditor no la pide | Aprobar devolvió 6 rechazos; no vi el motivo en pantalla | Mostrar el paso en la barra del Auditor, con el botón ahí mismo |
| 6 | El costeo se llena aparte | 30 precios + 30 «Link 1» (columna fuera de pantalla); Enter no baja; las cotizaciones no lo llenaron | Botón «Llenar costeo con las cotizaciones»; Enter baja; cotización = respaldo |
| 7 | Esperas | Unos 10 min entre leer y comparar 4 archivos | Procesar en el servidor y avisar al terminar |
| 8 | Compromisos de Pre-postulación | 29 para 6 productos, confirmando línea por línea | Juntar los repetidos y confirmarlos una vez |

Lo que funciona bien: las cotizaciones se leen solas y cada producto cayó en su línea; una ficha que trae los requisitos deja la línea en «Cumple» sola.

## Hasta dónde se llegó

Se terminó con la línea 2 (6 productos) aprobada y sus compromisos confirmados; las líneas 1 y 3 quedaron fuera de la oferta. Para la línea 2 se usó una cotización y fichas con marca y modelo.

No probado: generar anexos (la base local no tiene las bases descargadas), postular en Mercado Público y el paso de aprobación con dos personas distintas (se usó un solo usuario administrador).

Atajos de la prueba: costeo y compromisos se cargaron por la API después de ver cómo es a mano. La subida de archivos se simuló en disco porque el almacenamiento está apagado en local.
