# Auditor de la licitación (técnico + costo + pre-postulación)

Pantalla: ítem «Auditor» del negocio, `AuditorOpcionesPanel.tsx`. Traspasado desde la memoria
personal el 2026-10-27; las fechas son de cuando se decidió.

> Historial: `docs/memoria/historial/auditor.md` (no leerlo entero: buscar con grep el código de licitación, negocio o archivo).
> «Sin commit / sin desplegar» vale solo para el día en que se escribió: comprobar con `git log`.

## 2026-12-29 — Con cotización y ficha que cumple se puede aprobar (local, sin desplegar)
Caso: 2495-30-LE26 (negocio 2041). La ficha cumplía, pero frenaban «sin marca ni modelo» (V1) y el margen bajo 20 % (V4), este último porque nadie había decidido el 6 % de descuento global.
**Regla del dueño:** si hay cotización y la ficha pasa, es suficiente. Marca, margen, mínimo de compra y ahorro solo avisan en rojo (`soloAvisar` en `auditor-opciones-core.ts`, aplicado en `armarPanelAuditor`). Reemplaza el freno del 20 % (V4) en ese caso.
Siguen frenando: la ficha que no cumple o con datos por confirmar, un precio que no se puede usar (sin IVA claro, otra moneda, dudoso) y una cotización de OTRO producto. Sin ficha comparada, o con solo un link, nada cambió.
**Verificado:** 466 tests del Auditor y asistente, y el 2041 real en solo lectura (queda «verificada», sin bloqueos). **No verificado:** la pantalla en el navegador.
**Pendiente:** el descuento global sin decidir sigue escondido en «Ver detalle o corregir»; si se aprueba así, el costo queda sin descuento.

## 2026-12-29 — Cinco arreglos salidos de 564953-95-LP26 (local, sin desplegar)
Pedido del dueño («Sí, corrige los 5»):
- **Neto por las sumas** (`ivaPorTotalesDelDocumento`): si neto + IVA da el total AL PESO, el IVA puede correrse hasta 0,002 % del neto. De 115 cotizaciones desde el 20-nov solo cambia Dartel 69540.
- **Proveedor:** `proveedorConForma` acepta los datos como texto suelto al guardar y al leer (sirve para lo ya leído); `nombreDelProveedor` = razón social, fantasía o sitio web. El panel muestra el del documento si la opción no lo tiene. Si el documento no trae nombre: RUT o archivo (`nombreDeQuienCotiza`).
- **Costo cruzado** (`costosCruzados`): el costo de un ítem es, al peso, el precio cotizado de otro. Sale en el asistente como pregunta con «Está bien así» (se recuerda en ese navegador). No bloquea nada.
- **Asistente:** `comparar_cotizaciones` trae `fichas_ya_revisadas` y los costos dudosos; regla nueva: nunca recomendar, sumar ni combinar algo que no cumple.
- **Comparación automática solo con ficha** (`autoVerificar` del panel). Sin ficha dice «Falta la ficha» y queda el botón «Comparar con las bases». Medido desde el 10-dic: 520 sin ficha, 463 «falta dato», 20 cumplían todo y 37 no cumplían; esas 57 ahora piden apretar el botón. La cola de fichas y Compras no cambian.
- **Probado** solo leyendo, con 5 vigentes y cliente de IA falso (sin gastar). Después, 5 preguntas al asistente real (US$ 0,04): no recomienda lo que no cumple y avisa la Curvadora. Llamó proveedor a Comercial MP (el destinatario): regla nueva y aviso `proveedor_sin_identificar`; al repetir ya no lo hizo. **Falta:** mirar el panel del Auditor en pantalla.
- **Multiempresa:** sin datos de empresa nuevos; sirve igual para otro cliente.

## 2026-12-29 — Revisión completa de 564953-95-LP26 (negocio 1955): fallas encontradas (las cinco primeras, corregidas arriba)
Solo lectura, sin gastar IA. En orden de importancia:
- **IVA por totales** (`ivaPorTotalesDelDocumento` y `cotizacion-cuentas.ts`): Dartel 69540 queda «no declarado» en sus 11 productos porque su IVA difiere $17 del 19 % exacto y la tolerancia es $2. Las filas suman el neto y neto + IVA = total: es neto. Es la única de 112 cotizaciones con cierre desde diciembre que la cuenta exacta arreglaría.
- **Costo en la fila equivocada:** la Curvadora quedó con $6.299, el precio del Desguarnizador. Nada avisa cuando el costo de un ítem es el precio cotizado de otro. Buscarlo en 630 filas dio 18 avisos, varios legítimos: sirve para preguntar, no para bloquear.
- **Asistente:** ante «dos fichas no cumplen» respondió que no veía fichas (solo cuenta las sueltas); recomendó sumar la FX-350LA después de que su ficha salió «No cumple»; dijo que el Desguarnizador no estaba en la cotización (es el ítem 8).
- **Proveedor vacío:** en Cot Prisa la lectura trajo `razon_social` como texto y el código espera `{valor}`.
- **Gasto:** 13 de las 15 comparaciones técnicas guardadas se hicieron sin ficha y solo podían dar «falta dato».
- **Dudoso:** el partidor 3RW3018 sale «No cumple» por los contactos auxiliares, pero las bases describen un Siemens SIRIUS con sus mismos datos eléctricos.

## 2026-12-28 — Ojo: LEER el Auditor escribe en la base
- `armarPanelAuditor` pasa opciones entre tanteo, formalizada y verificada, y `armarPrePostulacion` agrega o anula compromisos. Un script de medición sin bloqueo dejó 31 opciones de 2446-294-LP26 en «verificada» (21:11): el mismo recálculo que al abrir la pantalla, sin aprobar ni descartar nada. No se revirtió.
- En scripts contra producción, bloquear todo lo que no sea SELECT/SHOW/WITH antes de importar el Auditor. El GET de `/comercial` también puede escribir.

## 2026-12-28 — Plazos de entrega en horas, semanas y meses (local, sin desplegar)
- `plazoExcedido` y `plazoDeCotizacion` (`auditor-opciones-core.ts`; el lector está en `plazos-texto.ts`). Detalle y prueba en [chat.md](chat.md).
- Pendiente: el Auditor puede dar por cumplida una garantía que el catálogo contradice (3978-14-LE26: 6 meses contra 12).

## 2026-12-28 — El IVA ya no se descuenta dos veces cuando la cotización trae los dos precios (local, sin desplegar)
- **Caso:** Cencosud en 693-36-LE26 muestra $59.990 con IVA y $50.412 neto. Se elegía el neto, pero quedaba marcado «IVA incluido» y salía $42.363 (margen 37,6 % en vez de 25,8 %).
- **Regla 3c** (`ivaPorParDePrecios`, `auditor-opciones-core.ts`): si dos precios vigentes del producto difieren justo en 19 % (±$1), el menor es neto y el mayor incluye IVA. No cuenta el tachado, el de tarjeta ni el «desde».
- **Medido** en las 1.706 lecturas vigentes (3.385 productos): cambian 3, los tres revisados y correctos: 693-36-LE26, 1233623-58-LP26 (RS Group, ahora $349.209) y 4192-61-LE26 (Garmin, mismo costo, el IVA pasa a estar declarado). Se calcula al abrir: no hay que releer documentos ni gastar IA.
- Pruebas: `auditor-iva-par-precios.test.mts`. **Multiempresa:** sin datos de empresa, vale para todos.

## 2026-12-28 — Vista del ítem: cotización, ficha, precio y veredicto (2793-185-LE26, negocio 2071; sin commit ni desplegar)
- **Pedido del dueño:** no se sabía qué ficha era de cuál cotización, «Cargar su ficha» salía aunque ya la tuviera y «Ficha y requisitos» confundía.
- La pestaña «Precios» ahora se llama «Cotizaciones»: una fila por cotización con su archivo, su ficha, su precio neto y el resultado contra las bases. Arriba dice cuántas tienen ficha y de quién falta. Cargar la ficha solo es botón si falta; si ya está, queda plegado en «Cambiar su ficha técnica».
- «Ficha y requisitos» muestra una cotización a la vez, agrupada en No cumple / Falta que el proveedor lo confirme / Cumple. «Ver las N lado a lado» mantiene el cuadro anterior. Ahí ya no salen el ranking ni «Volver a comparar» (este sigue en Cotizaciones). El PDF no cambia.
- De los 7 puntos «por pulir» de la entrada de abajo quedan resueltos 1, 2, 3, 4, 6 y 7 (detalle en chat.md; el 7: `estadoCola` ya no cuenta fichas borradas). Sigue (5).
- **Plazo máximo:** con las fichas completas, una cotización de 25 días hábiles salía «Cumple todo» con máximo de 5. Ahora `plazoExcedido` (`auditor-opciones-core.ts`) compara el plazo leído en la cotización con `plazos.plazo_entrega` de la viabilidad: sale «Pasa el plazo máximo» en rojo y no compite como «la más barata que cumple». No bloquea el envío a aprobar. Si las bases dan el plazo en horas o semanas, o distinto por línea, no lo revisa.
- **Subida real en Chrome (28-dic):** 3 fichas completas por el asistente, unidas solas a su cotización y comparadas en menos de 1 minuto (33 de 33 cada una).
- Visto en Chrome con datos reales: 1920, 1366 y 800 px en claro; en oscuro solo a 1920.
- Multiempresa: solo pantalla y datos ya validados por negocio.

## 2026-12-28 — Cotización, ficha e ítem se unen solos (2793-185-LE26, negocio 2071; sin commit ni desplegar)
- **Regla del dueño:** una ficha va siempre con su cotización, y quien trabaja la licitación no las une a mano. Antes la ficha solo buscaba entre las opciones que ya tenían ítem.
- `repartirFicha`: si ninguna opción calza por marca y modelo, busca en las cotizaciones sin ítem (`cotizadosSinItem`, `cotizacionDeFicha`). Con una sola que calce la pone en su ítem y le une la ficha. **Ya no crea una opción desde una ficha sin cotización**: queda esperando y dice qué cotización falta.
- Al leer o asignar una cotización, `reintentarFichasSueltas` devuelve a la cola las fichas que ahora calzan (sin releerlas ni usar IA). Las fichas asignadas a mano siguen como antes.
- «Revisar con IA» aplica primero las sugerencias guardadas que bastan. El asistente lo ofrece en un botón, «Unir ahora» (destino `unir`), para lo que ya estaba cargado.
- Con varios ítems y propuesta de confianza media no se decide solo: paso «Confirma el ítem de…». Dos cotizaciones con el mismo modelo tampoco se adivinan.
- Paso nuevo «Elige con qué cotización vas» cuando hay varias y ninguna marcada. La fila de Ítems dice «2 no cumplen · faltan 17» (antes sumaba todo como «por confirmar»).
- Probado sin guardar (escrituras interceptadas) con los archivos reales: la ficha Uno encuentra su cotización y la pone en el ítem. Pruebas en `auditor-ficha-linea.test.mts`.
- **Recorrido completo desde cero en Chrome (28-dic, subida real por el asistente):** 3 cotizaciones y 3 fichas quedaron unidas solas, sin asignar nada a mano. El asistente recomendó Uno y descartó Tres por el tablero de 12 puestos.
- **Por pulir, visto en ese recorrido:** (1) mientras el Auditor compara, el paso dice «Elige con qué cotización vas» y recién después «Subir fichas»; con las fichas pasa algo parecido («Hay 3 fichas sin su cotización» mientras se leen); (2) el asistente no avisa cuando termina, hay que preguntarle; (3) recomienda antes de tener las fichas; (4) no avisa que la cotización deja el margen en negativo, y el Auditor sí; (5) el panel del asistente tapa los precios del ítem; (6) la elección se marca en el Auditor, no desde el asistente; (7) «Revisión lista · 6 fichas» cuenta fichas ya borradas (quedan filas en `auditor_cola_ficha`).
- **Sigue pendiente:** los 16 requisitos de electricidad que el Auditor no compara (ver la entrada de abajo). Mientras tanto el asistente los cruza él.
- Multiempresa: todo va por `negocio_id`, ya validado por la ruta.

## 2026-12-28 — El asistente pide las fichas y, con un solo producto, la cotización se asigna sola (2793-185-LE26, negocio 2071; sin commit ni desplegar)
- **Reclamo del dueño:** subió 3 cotizaciones y el asistente pasó a «Enviar a aprobar» sin pedirle las fichas. Causa: el avance no contaba fichas. Ahora `negocio-avance.ts` da `sinFicha` (ninguna opción cumple, a alguna le falta un dato y ninguna tiene ficha) y `fichasSueltas`; pasos «Subir fichas» y «Ver fichas» antes de «Enviar a aprobar». Lo subido con «Subir fichas» va como ficha aunque el nombre no lo diga.
- **Asignación:** si la licitación tiene UN producto basta confianza «media» de la IA (`seAsignaSola`); con varios sigue siendo «alta». Vale para cotizaciones y fichas. No cambia lo ya subido.
- **PENDIENTE, grave:** el Auditor comparó con 33 exigencias y faltan 16, toda la electricidad (tablero 24 puestos, 8 luminarias, aire tipo ventana). La viabilidad las leyó con el rótulo «ELECTRICIDAD OFICINA: …», que no está escrito tal cual, y `caracteristicaEnBases` (`viabilidad-v4/productos.ts` y su copia `cv/v4`) exige que el rótulo también exista: quedaron en `caracteristicas_no_encontradas` y no llegan al Auditor. Puede pasar en otras licitaciones; sin contar cuántas.
- **Multiempresa:** sirve igual para cualquier cliente.

## 2026-12-28 — Tercera prueba del Auditor guiado: 3797-59-LE26 (negocio 2040), con líneas (muestra local, sin commit)
- **Pedido del dueño:** ver la muestra con esta licitación. Se ve en `/muestra-auditor/2040`; la de 727202-72 pasó a `/muestra-auditor/1356`. La ruta ahora es `app/muestra-auditor/[id]/page.tsx` y lee `scripts/scratch/muestra-auditor-<id>.json` (fuera del repo; en producción responde 404).
- **Resultado:** una sola llamada a Sonnet con bases, 8 archivos y 15 páginas web: US$0,42 y 113 s. De 74 ítems con precio del equipo, 67 iguales. En 3 cambia la unidad (baldosas y geotextil: Claude pasó a m² el precio por pieza o rollo) y 4 los dejó fuera (bolardo, solera, esmalte 900 cc, broca 12 mm). Las preguntas agrupadas ya las redacta Claude (5 grupos).
- **Aprendido:** las líneas se eligen en el paso Empresa y todo lo demás cuenta solo esas. Falta que el Auditor guiado compare la cotización con el costeo ya escrito: Claude no lo recibió y por eso no avisó el error de IVA de abajo.
- **Sigue sin corregir en el costeo (visto 28-dic 13:35):** línea 2 con precios netos escritos en «Valor c/IVA»: usa $4.024.563 y la cotización 139245 suma $4.789.245 neto (≈$764.700 menos). Línea 4: basurero con «precio no confirmado» y bicicletero sin cotización.

## 2026-12-28 — Rumbo nuevo: guía por licitación y Claude armando todo junto (pedido del dueño; prueba hecha, SIN construir)
- **Pedido del dueño:** no emparejar a mano fichas ni cotizaciones; un clic por paso y sin botones de más; que el sistema sugiera la empresa (experiencia → Inversiones Claro; si no, Comercial MP), lleve el precio al costeo y al empezar el día pregunte si se sigue con lo de ayer o algo nuevo. Quiere que aprenda de lo que hace el equipo.
- **Causa del trabajo a mano:** cada archivo se lee por separado y se empareja con un resumen (nombre, cantidad, precio).
- **Prueba** (1426039-8-LE26, compra aprobada; Sonnet 5.6, una sola llamada con bases escaneadas + 56 archivos sin nombre; sin guardar nada): tipo 56 de 56; precios 175 de 176 iguales al equipo, más 26 correctos de una versión que el equipo no asignó; fichas 36 de 37 (la otra es una cotización usada como ficha); proveedor igual en 22 de 31. 138 s y US$ 0,70.
- **Falla vista:** eligió por precio opciones sin ficha (colchones P26 y P27: había otra con ficha que cumple). Para construir: sin ficha que lo pruebe no gana por precio. También marcó «no cumple» por espesor MAYOR al pedido.
- **Maqueta hecha (28-dic), falta que el dueño la apruebe:** `/muestra-auditor/1356` (`app/muestra-auditor/`), 4 pasos: Empresa → Dudas agrupadas → Costeo → Aprobación. Solo local: en producción da 404 y lee `scripts/scratch/muestra-auditor.json` (no va al repo; se rehace con `muestra-auditor-datos.mjs`). No guarda ni usa IA. Los 8 grupos de dudas se armaron a mano para la muestra. Borrarla cuando se construya la pantalla real. Vista a 1366 y 375 claro y 800 oscuro.
- **Regla del dueño (28-dic):** si ofrecen una medida mayor a la pedida (piden 15 mm, ofrecen 18 mm), el sistema PREGUNTA: va a la lista de dudas y no se aprueba ni se descarta solo.
- **Límite:** una sola licitación, fácil de emparejar (nombres claros) y una sola corrida. La de ferretería va abajo.
- **Prueba 2, ferretería** (727202-72-LP26: 146 productos, 173 archivos; sin guardar nada): 331 s y US$ 1,87. Pasos: Haiku separa tipos → Sonnet 5.6 lee cotizaciones y fichas en paralelo → Sonnet elige. Tipo 171 de 173. De 396 precios que pusieron los dos, 356 equivalen (328 iguales; el resto por dólar, descuento o adicionales); en 29 el documento le da la razón a Claude (IVA sin quitar, neto ×1.000, kit incompleto) y 11 son discutibles. Fichas: 87 de 96 completas y 5 en parte. Proveedor igual en 103 de 146.
- **Fallas vistas en la 2:** (1) un archivo que era cotización y ficha a la vez se clasificó solo como ficha y se perdieron 6 precios: todo archivo debe leerse para precios; (2) 89 de 146 elecciones quedaron en duda y 15 sin proveedor, casi siempre porque la marca o el modelo no es el pedido; el equipo sí acepta equivalentes; (3) la regla «sin ficha no gana» a veces elige más caro (sierra Makita 318.479 contra 115.966). Hay que preguntar por equivalentes en grupo y avisar cuando la ficha encarece.
- **Precios mal guardados que se vieron (sin corregir en producción):** cotizaciones 402 y 613 con IVA incluido guardado como neto; 622 con cinco precios multiplicados por mil; 415 con descuento mal aplicado.
- **OC por revisar de 727202-72:** folio 4188 (kit y esmeril Makita a precio sin baterías) y 4165 (la «máquina de termofusión» lleva el precio de la de electrofusión).
- **Dato de experiencia:** `experiencia_requerida.exige_experiencia_publica` dice «no» en 5 vigentes que sí la puntúan; usar los criterios de evaluación.
- **Gasto:** el 28-dic se fueron US$ 5,50 en Claude; 4,77 en comparar ficha por ficha (2,91 en 727202-72-LP26, ya ganada). Sin saldo desde las 12:09, siguió GLM.

## 2026-12-24 — Un ítem no puede llevar las especificaciones de otros productos (633-90-LP26, negocio 1927; sin commit ni desplegar)
- **Regla del dueño:** las especificaciones de un ítem son solo las suyas; si se mezclan, el sistema tiene que notarlo y no dar el ítem por válido.
- **Caso:** el cable (línea 4) quedó con 34 requisitos, 30 de otros 6 productos. La sección de las bases se cortaba solo en el título de otro ítem «específico» escrito igual (`caracteristicas-seccion.ts`); «Terminal para batería» no calzaba con «Terminal eléctrico para batería». Además se descartaban datos cortos que sí estaban («Sección: 25 mm2»): 12 propios del cable.
- **Arreglo:** el corte mira todos los productos; los datos cortos se aceptan si el renglón está literal; los informes ya guardados se limpian al leer (`sinAjenas`, auditor-tecnico-core) y Compras avisa y deja el producto con pendientes, no en «Cumple».
- **Corregido en producción (24-dic, con OK del dueño):** el informe de 633-90-LP26 tiene en las 20 líneas las especificaciones tal como están en las bases. Respaldo del anterior en `documentos-privados/respaldo-informe-633-90-LP26-2026-12-24.json`.
- **Regla:** si los requisitos del ítem cambiaron después de comparar, Compras lo dice y no muestra «Cumple» (falta desplegar).
- **Reparado sin IA (24-dic):** en el negocio 1927 se agregaron 24 comparaciones nuevas con las especificaciones correctas: se conserva lo ya comparado y lo nuevo queda «Falta dato». Las anteriores siguen en la tabla; los ids nuevos están en `documentos-privados/reparacion-comparaciones-1927-ids.json`.
- **Pendiente:** volver a comparar las fichas del negocio 1927 (gasta IA). Las bases se contradicen en la línea 4 (4AWG y 25 mm2) y en la 10 (80 A y 50 A): preguntar o decidir. La pestaña Auditor no tiene este aviso. No se revisó cuántos informes más están mezclados.
**Multiempresa:** sin tablas ni datos de empresa; sirve para cualquier informe.

## 2026-12-24 — Una cotización en otra moneda NO se pasa sola a pesos: se pregunta (regla del dueño; sin commit ni desplegar)
- **Regla del dueño:** «si la cotización viene en dólar u otra moneda debe preguntarme si realizamos el cambio a peso chileno o no». Reemplaza la conversión automática del Auditor (Compras ya preguntaba).
- Sin respuesta o con «No»: el precio queda en `otraMoneda` (`precio` = null), se muestra como «US$ 36», no entra al costo ni se compara (bloqueo V3) y no se le suman complementos. Con «Sí» (`responderMoneda`): dólar, euro o UF del día, guardado con la lectura; se puede cambiar de respuesta y «Volver a leer» la conserva. No gasta IA.
- La pregunta sale en la pestaña Cotizaciones (y su rótulo dice «por responder»), en la cotización abierta y en la opción del ítem si esa cotización sostiene el costo. Proforma de importación y links de tiendas quedan como antes. Lecturas ya convertidas (traen `tiposCambio`) siguen convertidas.
- Visto en navegador con la base local y una cotización puesta en dólares a mano (No, Sí, 1211 y 375 px); datos restaurados. **Sin ver:** modo oscuro, una cotización en dólares leída de punta a punta y el botón de la opción del ítem. Pruebas: `auditor-moneda.test.mts`.

## 2026-12-24 — El precio de una cotización se muestra siempre NETO, con el «con IVA» al lado (regla del dueño; sin commit ni desplegar)
- **Regla del dueño:** «decirme el con IVA pero destacarme el neto… siempre nos interesa saber el neto». En `AuditorOpcionesPanel.tsx` (`netoYConIva`, `ConIva`): fila de cada cotización, encabezado del ítem, tarjeta de la opción, productos sin ítem, tabla de la cotización abierta y resumen. Si no dice si lleva IVA, se muestra el precio escrito y cuánto sería el neto si lo llevara; no se supone.
- **Caso 3797-59-LE26 (negocio 2040), Ferretería El Martillo:** la columna se llama «Precio IVA», pero las filas suman el **Neto** del pie en las 5 cotizaciones: los precios son NETOS y el sistema lo leyó bien. En el costeo se escribieron como «Valor c/IVA» en 57 ítems: el costo queda cerca de $1.309.000 neto por debajo. **Pendiente:** que el equipo lo corrija antes del cierre (28-dic, 15:01) y lo confirme con el proveedor. No fiarse del título de la columna: mandan las sumas.
- **Pendiente:** en cotizaciones antiguas de negocios ya postulados o cerrados, el IVA guardado no coincide con las sumas (p. ej. 3489-29-LP26 y 727202-72-LP26: dice neto y las filas suman el total con IVA). No se tocó.
- Visto en navegador con la base local, en modo claro (1366 y 375 px). El modo oscuro y el caso «no dice si lleva IVA» quedaron sin ver.

## 2026-12-24 — La comparación con las bases pasa a Claude Sonnet y la revisión del costo a Haiku (decisión del dueño; sin commit ni desplegar)
- **Decisión del dueño:** «las comparaciones de cotizaciones y fichas técnicas las tenía que poner con la API de Claude». Reemplaza lo de «el comparador sigue igual» de más abajo. Aplica al Auditor y a Compras (mismo motor).
- **Por qué salió:** Kimi quedó en US$0 y el Auditor comparaba solo con Kimi: «La IA no tiene saldo disponible».
- **Modelo:** `claude-sonnet-5-6` (`MODELO_COMPARADOR_CLAUDE` en `lector-claude.ts`), **solo para comparar la ficha con las bases**. Leer, parear y revisar el costo va con Haiku (dueño, 24-dic: «en lo demás de las cotizaciones usamos Haiku»).
- **Orden:** Auditor: Claude → Kimi → error a la vista. Compras: Claude → Kimi → GLM → DeepSeek, con aviso. También la segunda pasada de rojos y el costo (`auditor-costo-ia.ts`): Claude → Kimi. `LECTOR_DOCUMENTOS=kimi` apaga todo Claude.
- **Probado con Sonnet real** (3 comparaciones de Vicuña en la base local, US$0,12: 2,4 a 5 centavos y 7 a 16 s cada una): las dos llaves de latón donde piden bronce salieron CUMPLE, igual que con Haiku (y Kimi variaba). No es el modelo: el prompt acepta sinónimos y no habla de materiales.
- **Control en código** (`parsearSalidaV3`, con `choqueDeMaterial` de `respuesta-corta-core.ts`): bronce/latón e inoxidable/galvanizado/aluminio distintos bajan de CUMPLE a FALTA DATO, con nota, y lo confirma una persona. Solo mira el dato y la cita de esa fila, y solo esos materiales. El prompt no se tocó.
- **NO probado:** la revisión del costo con Haiku real.
- **Siguen en Kimi:** pre-postulación, conjunto de piezas, posición de precio y ficha propia. Las rutas viejas `caracteristicas`, `comparador` y `documento-todas` también, pero ninguna pantalla las llama.
**Multiempresa:** la llave de Claude es una sola (.env); falta una por cliente. `/privacidad` no nombra a Anthropic entre los proveedores de IA: falta agregarlo.

## 2026-12-24 — En cada ítem se elige una cotización y su ficha, y solo eso se manda a aprobar (pedido del dueño; sin aprobar, sin commit ni desplegar)
- **Regla del dueño:** con varias cotizaciones en un ítem, la persona marca UNA con una casilla. Cargarle la ficha a una cotización la deja elegida. Después marca los ítems que quiere y los envía juntos (precio + especificaciones), o de a uno. Parecido a Compras, pero más simple.
- **Sin ficha se puede enviar, con aviso** (decisión del dueño, 24-dic): hay productos genéricos a los que solo hay que completarles las medidas o un dato. Botón «Es un producto genérico» (usa `corregir_producto`, marca «Genérico») y `CompletarDatos`: escribe varios requisitos sin dato de una vez.
- Lo que puede dejarnos fuera lo sigue cerrando el EM: el asistente escribe el dato con una captura y espera que el EM lo acepte. Los «No cumple» no se completan ahí, siguen en Ficha y requisitos.
- Elegir no es aprobar: se puede elegir aunque falte algo; la pantalla dice «Para enviarla: …». Los frenos de `firmarOpcion` y `solicitarAprobacion` no cambiaron.
- Se guarda como evento `elegida` en `auditor_evento` (sin migración); lógica en `auditor-eleccion.ts` (`plegarElecciones`, `elegidaDeLinea`). Manda la firmada o enviada; si no, la marcada; si no, la única con precio. Con varias y sin marcar: «N cotizaciones: elige una».
- Con una elegida, el estado del ítem, Costos y la posición de precio usan esa, no la más barata.
- El envío en lote ya no toma solo la única que cumple cuando hay varias: exige elegirla. Las que no tienen requisitos comparados no entran en «Los N listos»; se marcan a mano.
- La pestaña Cotizaciones muestra aparte las que dan precio a un ítem pero no están en Documentos (en la base local pasa mucho: la copia de `documentos_cache` está incompleta).
- **Pendiente:** probar con IA real que cargar una ficha deje elegida la cotización (no se probó por no gastar saldo); aprobación del dueño.
**Multiempresa:** todo va por `negocio_id`; sin tablas nuevas ni datos de empresa.

## 2026-12-24 — El Auditor se divide en pestañas: Ítems · Cotizaciones · Fichas técnicas · Costos (pedido del dueño; sin aprobar, sin commit ni desplegar)
- **Regla del dueño:** las cotizaciones y las fichas NO se mezclan con la lista de ítems, y nada importante va en un desplegado. Un usuario nuevo tiene que entenderlo solo.
- Cada pestaña muestra su cantidad y lo que falta (sin leer, sin asignar, sin cotizar). Lo que no calzó con ningún ítem, lo marcado «no va» y «Mensaje al proveedor» están en Cotizaciones, a la vista.
- En el ítem, cantidad, costeo, cotización y diferencia se ven siempre (`PreciosDelItem`); lo que era «Detalle técnico y requisitos» son las pestañas Precios · Ficha y requisitos · Detalle y correcciones. Los precios se comparan netos; si la cotización no dice si lleva IVA, no se compara.
- `?imprimir=1` (PDF) muestra todo sin pestañas; `?ux=v1` conserva el diseño anterior.
- Solo cambió la pantalla: subir, leer, asignar y comparar funcionan igual. **Pendiente:** aprobación del dueño y ver una carga masiva real en la pantalla nueva (no se probó: gasta IA y escribe datos).
**Multiempresa:** solo visual, sin tablas ni datos de empresa.

## 2026-12-24 — Al releer una cotización se completa el proveedor que faltaba (sin commit ni desplegar)
- **Regla:** si la opción está «Sin proveedor» (o quedó con nuestra propia empresa) y la lectura nueva sí lo trae, se anotan nombre y RUT (`proveedorQueFalta`, en `pasarALecturaNueva`; vale para «Volver a leer» y para la corrección a mano). Nunca se pisa un proveedor ya anotado ni se mezcla el RUT de uno con el nombre de otro.
- Caso: 3333-58-LE26, Tecnored. GLM no encontró el proveedor y tomó el precio de lista; Claude leyó bien ambos, pero solo cambiaba el precio.
- **Pendiente:** esas 3 opciones se completan recién al volver a leer la cotización con esta versión desplegada.
**Multiempresa:** las empresas propias salen de la cuenta dueña del negocio (`empresasPropias`).

## 2026-12-24 — Cotizaciones y fichas las lee Claude Haiku; la comparación con las bases sigue igual (desplegado el 24-dic, leyendo desde las 11:01)
- Decisión del dueño. Detalle, reintentos y pendientes en `compras.md` (misma fecha). El comparador ficha ↔ bases y el auditor de costos siguen con Kimi: Haiku aprobó latón donde pedían bronce.
- Al subir cotizaciones, lo que no se pudo leer se intenta otra vez solo. `leerDocumento` devuelve el estado que da el servidor: **no usar `panelRef` justo después de leer**, está atrasado y haría pagar una lectura de más.
**Multiempresa:** todo va por `negocio_id`; la llave de Claude es una sola (.env).

## 2026-12-23 — Un intento fallido de la IA no tapa lo bueno, y sin comparación no se aprueba (EN EL CÓDIGO, sin commit ni desplegar)
- **Regla:** manda la última lectura o comparación BUENA; si un intento posterior falla, se avisa y se sigue mostrando la anterior (`lecturasVigentes` para cotizaciones, `corridasVigentesV3` para la comparación con las bases).
- `solicitarAprobacion` rechaza una opción sin comparar (`NO_CORRIDO`), y la pantalla ya no la cuenta como que cumple.
- Los errores de la IA pasan por `textoErrorIA` (`ia-mensaje.ts`): en español, sin nombres de modelos. Al enviar a aprobar con bloqueos se dice cuál es, no solo «V4».
- Probado en 1274565-23-LE26 con la IA cortada (ver `negocios-dashboard.md`).

## 2026-12-23 — Las cotizaciones se leen con código + IA y se comprueban con sus propias sumas (EN EL CÓDIGO, sin commit ni desplegar)
**Pedido del dueño:** llegar a 100/100 con código e IA, gastar menos, y que lo que falle lo arregle el asistente fácil. Se entiende como: **ninguna cotización queda mal leída sin que se note** (calza con sus sumas o queda marcada).
**Cómo funciona** (solo modo `comercial`, no fichas ni páginas web):
1. `cotizacion-cuentas.ts` lee la tabla y la acepta solo si cantidad × precio = total por fila y la suma da el neto o total del documento.
2. Si calza, GLM-4.7 solo nombra las filas (`nombrarFilas` en `auditor-lector.ts`); el código rechaza nombres corridos de fila, precios inventados o filas que faltan. Cualquier duda, o US$/€/UF → lectura completa de siempre.
3. En ambos casos `aplicarTabla` impone cantidad, precio e IVA comprobados y agrega las filas que la IA se saltó (`probado` en cada producto: `normalizarProductos` no lo reinterpreta).
4. Pantalla (`CorregirLectura.tsx`): «Cuentas comprobadas» / «No calza con el documento» / «Sin total». «Usar los números del documento» (un clic) o «Corregir a mano» (tabla con suma en vivo). Acción `corregir_lectura`: **nunca llama a la IA**, crea una lectura nueva, la anterior queda en el historial, conserva ítems, «no va» y la comparación técnica. Bloqueada con productos en aprobación o aprobados, y con el Auditor congelado.
**Regla:** el precio es el que cobra el documento, con el descuento **de la fila** ya aplicado. El descuento **global** lo sigue decidiendo quien cotiza, y no se ofrece si ya está en los precios.
**Error que destapó:** la lectura guardaba el precio de lista e ignoraba el descuento por fila: 183 productos en 31 cotizaciones (60 días). En 2446-384-LE26 el Auditor avisaba «los proveedores salen $1.542.560 más caros que tu costeo» y era solo el 15 % de descuento.
**Medido sin gastar IA** (296 cotizaciones guardadas): 245 las comprueba el código solo; 22 más calzan con lo que leyó la IA (267 = 90 %); 29 quedan avisadas (unas 20 no traen total). Camino corto simulado con respuestas guardadas: 183 de 200 aceptadas; de 126 con nombres corridos y 126 con una fila menos, 0 aceptadas.
**Lo que las sumas NO prueban:** marca, modelo y a qué ítem va cada producto. Eso lo sigue mirando una persona.
**Pendiente:**
- Probar `nombrarFilas` con IA real: solo se simuló (el dueño pidió no gastar IA en pruebas). Mirar las primeras lecturas después de desplegar y el gasto por lectura.
- Nada se cambió en producción. Cotizaciones por corregir con el botón: 2446-384-LE26 (P2366–P2370), 3333-58-LE26 (P1742, P1743), 3842-45-LE26 (P2329, P2345; antes hay que rechazar P2328 y P2346, en aprobación). Ya cerradas, solo para saberlo: 3477-112-LE26 (postulada), 633-90-LP26, 2446-330-LE26.
- Guardar desde la pantalla no se probó de verdad: se ensayó con datos reales interceptando las escrituras.
- Fichas (segunda etapa): 88 % de lo que saca la IA está literal en el texto y el comparador ya lo recibe, así que la primera lectura podría sobrar. Medirlo gasta Kimi. Asignar la ficha por código: en PDF 278 de 491 bien, 15 mal; solo no basta.
Pruebas: `cotizacion-cuentas.test.mts`. Visto en navegador a 1366, 800 y 375, claro y oscuro (sin guardar).
Multiempresa: sin tablas nuevas ni datos de empresa en el código; todo va por `negocio_id` y la IA usa la cuenta de siempre.

## 2026-12-23 — La revisión de costo con IA va una vez por cotización, no por producto (REVERTIDO: no está en el código)
**Decisión del dueño (23-dic):** sacarlo hasta confirmar el caso P2139. Se subió en e4ea9dfa, no llegó al VPS y se devolvieron sus 7 archivos a la versión anterior. La revisión vuelve a ir una vez por opción (~US$0,049).
**Para recuperarlo:** tomar de e4ea9dfa `auditor-costo-ia.ts`, `auditor-costo-ia-core.ts`, `auditor-costo-lotes.ts`, `auditor-opciones.ts`, `auditor/route.ts`, `AuditorOpcionesPanel.tsx` y su prueba (revisar antes si cambiaron). Con él se fueron también dos arreglos: las alertas de la IA que desaparecen al volver a verificar y el pago doble con dos pantallas abiertas.
Lo que sigue describe lo revertido.
Qué pasaba: `auditor.costo` mandaba la cotización entera por cada opción (583 consultas en diciembre para unos 115 grupos de documentos, US$29).
Ahora las opciones con los mismos documentos van juntas, de a 10 (`auditor-costo-lotes.ts`, `consultarCostoIA`); lo general (flete, plazo, vigencia) se pide una vez y se reparte a todas.
La corrida automática se salta lo ya revisado y dos pantallas abiertas no pagan dos veces. «Volver a verificar» revisa solo esa opción.
**Falla anterior corregida:** al volver a verificar, las alertas de la IA se mandaban como «ya detectadas por código» y desaparecían (94 de 271 opciones revisadas más de una vez quedaron sin alertas).
**Medido** (54 opciones reales de 1979, 1844, 1957 y 2017, sin guardar): de ~US$0,049 a US$0,014 por opción en K3 `high`. K3 `low` se descartó: perdió un producto distinto y ahorra casi nada más.
**Verificado:** tipos y las 2.783 pruebas. NO visto en pantalla ni en producción.
**Pendiente antes de desplegar:** P2139 de 1957 (piden esmalte acrílico, cotizan sintético) salió como «otro producto» en una corrida agrupada y como OK en la otra. Falta repetirlo 3 veces en lote y por separado: `npx tsx --env-file=.env.local scripts/scratch/costo-ia-v1.mts` (solo lectura). No se pudo: Kimi respondió 429 por saldo.
**Multiempresa:** sin tablas ni cuentas nuevas; las opciones salen solo del panel del negocio pedido.

## 2026-12-23 — Volver a leer una cotización no bloquea ni revive productos; el Auditor se congela al postular (sin commit ni desplegar)
Casos: 2446-384-LE26 y 2422-194-LE26. La IA redacta distinto cada lectura, y eso bloqueaba productos buenos:
- Marca y modelo repartidos distinto («jofa RaceGuard» + «RG-20» / «jofa» + «RaceGuard RG-20 negro») o con otra tilde («Volcán»): mismo producto (`mismoProductoReescrito`, en la verificación y al reconocerlo en la lectura nueva: si no lo reconocía, creaba una opción repetida). No junta números que se contradicen (36.000 y 24.000 BTUH). En 1.588 opciones reales solo 4 dejan de bloquearse.
- Si una lectura anterior del MISMO documento calzaba con la opción, otra redacción («THHN 14 rojo x100» → «THHN 14 AWG rojo rollo 100 m») avisa, pero no bloquea (`lecturasPrevias`).
- Moneda «no declarada» vale igual que el campo vacío: pesos (`moneda-texto.ts`). Una cotización formal del negocio 1960 venía igual. Si la frase nombra otra moneda, manda esa.
- Última ronda: 3 cotizaciones de 2422-194 y 4 lecturas de una de 2446, 0 bloqueos nuevos y 0 opciones repetidas. Cada lectura de la IA puede traer una redacción nueva: si vuelve a pasar, el caso va a `fallas-negocio-2446.test.mts`.
- «$5,691» marcado ambiguo: se aclara si todos los montos del documento usan ese signo para miles (`separadorDeMilesClaro`, solo CLP). Se aclaran 7 de 47.
- El flete se busca también en la fila «Flete…» de la cotización, no solo en la frase de la IA; se ofrece una sola vez por cotización.
- **Regla:** lo que una persona descartó no revive al volver a leer; queda en «no van en ningún ítem».
- **Regla:** mientras está postulada, el Auditor es de solo lectura (`auditorCongelado`: panel y cola de fichas); el admin puede. Al ganarse se reabre, porque Compras lo usa.
- «Aprobada» muestra quién aprobó, y al asistente ya no se le ofrece confirmar lo que solo cierra el Encargado de Mercado Público.
**Pendiente:** «Volver a leer» tarda cerca de 3 minutos en 2422-194 (237 ítems): decenas de preguntas chicas a la IA, una tras otra. No se probó con cotizaciones en foto (la prueba bloqueaba la descarga del segundo lector).

## 2026-12-23 — Sin ficha no hay «Cumple», y cada producto con SUS exigencias (sin commit ni desplegar)
- **Regla / decisión (dueño, «sí, agrégala»):** un producto sin ficha técnica, o del que solo se conoce el nombre como exigencia, no sale «Cumple»: queda con pendientes. No vale para la vía de Compras (`soloProducto`). No es retroactivo: aplica al volver a comparar. Si la cotización trae la ficha dentro, hay que subirla también como ficha.
- Impacto en la copia del 23-dic: de 603 opciones en «Cumple», 168 no tienen ficha ni link (96 en negocios vigentes) y 105 solo tienen el nombre como exigencia.
- Si el re-análisis renumera las líneas, el producto se busca por nombre, perdonando plurales y «par de» (`productosDeItem`). En 2446-384-LE26 el pantalón se comparaba con las exigencias de las botas.

## Decisiones vigentes del dueño

- **UNA sola pantalla** (2026-09-30), sin separar Técnico/Compra; desde el 2026-12-24 tiene pestañas por dentro
  (Ítems · Cotizaciones · Fichas técnicas · Costos). Pestañas finales del negocio: Auditor ·
  Costeo · Checklist · Pre-postulación · Postulación (solo los PDF a subir a MP) · Resumen del
  Auditor.
- **Comparador técnico = Prompt 4 v3.0** (reemplaza al verificador v2): 4 estados por requisito
  (✅ CUMPLE · 🟩 SOBRECUMPLE · ❌ NO CUMPLE · ❓ FALTA DATO), máx. 3 preguntas técnicas por
  proveedor. Firmar/aprobar se bloquea con ❌ o con ❓ sin confirmar.
- Los prompts del comparador se generan desde el `.md` (`scripts/generar-prompts-comparador.mjs`
  → `auditor-comparador-prompts.ts`); NO editarlos a mano, un test los compara.
- Lo que el `.md` deja al modelo pero conviene hacer por código (sobrecumple, veredicto global,
  certificado de admisibilidad, bloqueos) vive en `auditor-comparador-core.ts`.
- **Todo el Auditor con Kimi** (2026-10-26), con respaldo a glm-4.7. Kimi + `response_format:
  json_object` rompe las claves del JSON: no volver a ponerlo. `auditor_extraccion.motor` dice
  quién leyó.
- Precio manual sin documento: se acepta con precio + IVA + motivo; la opción queda en TANTEO y no
  se firma sin cotización.
- Complementos de una opción (accesorios, instalación y envío de la MISMA cotización) se suman al
  costo por unidad; proveedor = la propia empresa se deja vacío (2026-10-26).
- El Auditor respeta el selector «¿A qué líneas vamos?» (`negocio_lineas_oferta`).
- El comparador filtra los requisitos por producto siempre (2026-10-09, caso 387-55-LE26: mezclaba
  84 requisitos de 21 muebles).
- Revocada/Desierta son estados de pipeline propios (REVOCADA, DESIERTA): salen de Postuladas,
  KPIs y lista de Negocios. Toda lista nueva de «estados resueltos» debe incluirlos.
- Cálculo dice CUMPLE y la IA NO_CUMPLE → queda PENDIENTE con nota, nunca aprobado solo.

## Reglas para trabajar aquí

- **Las confirmaciones las hace el equipo, nunca la IA**: precio dudoso, «Lo confirmo», «Sí
  cumple», firmar, aprobar. Quedan con nombre en la BD de producción. Al probar, solo mirar,
  abrir/plegar y filtrar.
- **Hooks de React antes de cualquier `return` temprano** en `AuditorOpcionesPanel.tsx`: uno
  después rompe producción (React #310) y `tsc` no lo ve. Correr
  `npx eslint <archivo> | grep rules-of-hooks`.
- El error más caro es aprobar un modelo y costear otro.
- Ante un Auditor «con requisitos de más», mirar primero cuántos requisitos rotulados tiene la
  línea del informe frente al producto.
- `leerSinGuardar` (`auditor-lector.ts`) diagnostica una lectura sin escribir en la BD.

## Pendientes conocidos

- IVA: la v3 dice «cotización sin IVA → precio tal cual + marca»; hoy rige «cotización sin
  declarar IVA bloquea». Decisión pendiente del dueño.
- 10 decisiones del asesor (CA) en `docs/AUDITORIA_SISTEMA_AUDITOR_2026-10-01.md`, sección 11.
- PRE-POSTULACIÓN (la migration-135 ya estaba aplicada al 2026-10-27, ver `infra.md`): regla de corte
  técnico vs técnico-administrativo por confirmar con CA. No reabrir el diseño.
- Retiro del checklist viejo pendiente de 3 decisiones del dueño (doble firma, anexos hasta
  pre-postulación…).
- Aviso de producto repetido (marca+modelo / RUT); V8 contra plazo ofertado.
- Auditor Técnico viejo: 3 grupos de checklist en conflicto con evidencia real en más de una fila
  (requieren decisión humana); 27 negocios con datos fragmentados sin reconciliar por decisión del
  dueño; Fase 5 (agente administrativo-documental) en pausa — no necesita Google Docs API, edita el
  `.docx` del organismo.
- Plan estratégico (jul-2026), 4 decisiones de CA sin zanjar: motor de búsqueda Ruta B y su costo,
  automatización vs confirmación del homólogo, contenido del resumen de entrega, alcance del
  histórico a cargar.
- El recorrido «Siguiente paso» del Auditor no se ha visto con clics reales en todos los botones.

## Reglas que salieron de entradas archivadas

La más nueva manda. Si una contradice «Decisiones vigentes» o una entrada de más abajo, mandan esas.

- 2026-12-07 · **Regla del dueño:** los anexos se crean con «Anexos con tu Claude» → «Abrir en Claude» (proyecto MCP LICITANK), no llamando al conector desde otra sesión: es el flujo que se está probando.
- 2026-12-07 · **Regla:** no se puede ofertar un producto que no acredite las especificaciones técnicas que piden las bases (por eso existe la viabilidad y se leen los documentos de la licitación). Las opciones del Auditor deben nacer de **buscar en la web productos cuya ficha diga cada requisito**, no solo de los links que trae el costeo.
- 2026-12-07 · **Regla del dueño (7-dic): no se mandan correos de cotización; todo se busca en la web.** Resultado de esa búsqueda para 1895: 2.2 → Steward Bc-Big Cook SKU 030001816 (steward.cl/mesones/3096…): AISI 304, 140×60×85, desliza bandejas + repisa intermedia, patines regulables, $399.990 (solo web; ≈$336.126 neto si incluye IVA) → cumple los 5 requisitos con la ficha de la propia página (Ventus VENEMNA-140 no declara el grado ni tiene ficha descargable). 2.1 → Versatile «Mesón Puertas 160» (160×60×85, correderas, repisa intermedia, respaldo, patines) pero acero sin grado declarado y repisas galvanizadas: falta dato AISI 304. 2.3 porta cubiertos 75 cm con ruedas: Steward V-GCB-1 mide 83×48×140 (no calza); Mercado Libre carro 75 cm largo con ruedas y freno $127.990 (no es porta cubiertos). Sin cargar nada en el Auditor.
- 2026-12-07 · **Regla del dueño (7-dic):** la imagen de las bases es referencial; no hace falta el mismo producto, sí cumplir el 100 % de las especificaciones. En 1434-38-LE26 (RESOL.0483, págs. 19-20) el «porta cubiertos» de la imagen es un carro angosto de repisas con ruedas + cilindro: el kit está bien armado y falta un carro de ~75 cm. Candidato: Mercado Libre MLC2127763296 (84×75×40, inox, 3 niveles, con freno, $89.999, «última unidad»); sin cambiar aún.
- 2026-12-07 · **Regla del dueño (7-dic): todos los productos con su ficha al 100 %.** Subidas fichas armadas (foto + datos de la web, con fuente) a Maigas 1350, Big Cook 1356, Airgreen 1358 (opción nueva 2.1) y cilindro en el kit 1353. Firmas: 2.2 pasó a Big Cook (CUMPLE); 1 sigue Hyundai porque firmar el Maigas lo bloquea V4 (+4,4 %, margen 30→27,6 %); 2.1 sigue Imas.
- 2026-11-03 · **Regla** (`puntuar`, auditor-opciones-core.ts): si solo UNO de producto/línea es pieza (mango, astil, repuesto, reemplazo, recambio; en las 2 primeras palabras, o reemplazo/repuesto en cualquier parte) → −0,5. Test con el caso. Suite 1701/1701, tsc limpio. Dato: opción 823 movida a la línea 10 (`moverOpcionALinea`).
- 2026-10-30 · **Regla:** un set/kit/juego/surtido/estuche es UNA unidad; sus piezas no son «unidades por empaque». Solo se divide si el texto habla de varios («caja de 6 sets», «caja/bulto/display/cartón/docena»). **Arreglo:** `unidadesPorEmpaqueValidas` (`auditor-opciones-core.ts`) al normalizar; el prompt del Lector lo dice; cuando SÍ se divide aparece una alerta V2 amarilla («se dividió por N»); la alerta «parece empaque» no sale si la línea pide un set. La opción ya guardada se corrige sola (se recalcula desde la extracción). **Verificado:** test con el caso real + variantes, suite 1664/1664.
- 2026-10-29 · **Regla / decisión:** dos lecturas de fuentes distintas («(texto) / (ficha)») o un dato marcado contradictorio/ambiguo → casilla VACÍA (la pantalla ya cuenta «sin completar»); nunca se elige una. Nota entre paréntesis, tras coma o en lista hasta el fin del tramo → se quita; «confirmado»/«cumple» pegados al dato también. Lo que es dato se queda aunque diga «no» («(no melanina)», «requiere 1 batería»).
- 2026-10-28 · ASIGNADO, 1 EN_PROCESO, 2 POSTULADA, el resto cerrados/descartados). **Regla (dueño):** toda licitación debe dejar poner el plazo.
- 2026-10-28 · vendomarket ahora vuelve en ~75 s «activo» con el título del producto; agrosystems 17 s. **Regla:** MercadoLibre no se puede leer (pide cuenta) ni se intenta saltar: esos ítems (22, 26, 35) van con cotización, captura o ficha. **Pendiente:** desplegar y pulsar «Traer 9 links del costeo» en el 1511 (no se hizo desde aquí: crea opciones y gasta IA).
- 2026-10-28 · **Regla (dueño):** quien pega especificaciones como texto (o sube una ficha `.txt`) adjunta una imagen de dónde las copió, y quien complementa un requisito sube una imagen de dónde sacó ese complemento: así se corrobora que la fuente es fiable. **Qué se hizo:** «Pegar el texto de la ficha» exige la captura (adjuntar o Ctrl+V en el cuadro; miniatura; `CapturaOrigen`); la ruta `agregar_ficha` rechaza un `.txt` sin captura (400) salvo al mover una ficha ya en uso, y guarda el vínculo como evento `origen_ficha_texto` (opcion_id 0, `{ficha, imagen, por}`; sin migración; `origenesFichaTexto`/`registrarOrigenFichaTexto` en `auditor-opciones.ts`). La captura se ve con «captura de origen» en «Comparado con» y en la tarjeta de la pestaña Fichas técnicas (`RespaldoDTO.origenImagen`). «Complementar» exige al menos una imagen PNG/JPG/WEBP (se pueden sumar otros archivos); `agregarRespaldoCelda` ya no acepta la nota sola (la regla del 26-oct que la permitía quedó retirada); las notas ya guardadas se siguen viendo. **Verificado:** tsc, 1618 tests, sin errores de hooks. **NO visto en el navegador** (el dev server de otra sesión pide login). Las fichas de texto anteriores no tienen captura.
- 2026-10-28 · **Regla:** postulado = congelado; solo el admin puede enlazar (bypass que ya existía en `congelamiento.ts`). Al resto el botón le explica por qué no.
- 2026-10-27 · **Decisión del dueño:** lo técnico por línea ya está en el Auditor (compra y técnico, con su firma y aprobación), así que sale del Checklist del negocio. Quedan el bloque **Comercial** y las **Alertas de cumplimiento**. Se saca TODO lo de las filas `linea_tecnica`: la pantalla (filas, «Limpiar todas», «PDF de todos los ítems», «Generar nuestra ficha»), el avance, el estado del bloque, el semáforo (ya no hay causales «bloque técnico sin aprobar» ni «NO CUMPLE sin resolver» salidos de esas líneas), la bandeja `/aprobaciones` (ya no cuenta ni muestra cumple/no cumple de líneas) y la decisión de generar el anexo técnico. Regla única: `esLineaTecnica` en `checklist-comercial.ts`, usada por `resumirChecklist` y `estadoDeBloque`.
- 2026-10-27 · **Regla (dueño):** nuestra ficha es Word, no PDF, para que el equipo la edite antes de presentarla. Lo arma `ficha-tecnica-docx.ts` con la librería `docx` (9.11.0, nueva dependencia: el Docker la instala con `npm ci`), con el mismo contenido y orden que la versión HTML: tablas de ancho fijo, fotos en fila, encabezado azul de la tabla que se repite en cada hoja, casilla sin dato en amarillo, un salto de página por ficha, sin marca/modelo ni pie. Nombres `FICHA_TECNICA_<código>_L<n>.docx` y `ANEXO_<anexo>.docx` en Documentos › Anexos Técnicos. Word no muestra WEBP: la «Foto para la ficha» acepta solo PNG/JPG y una WEBP del costeo se pasa a PNG con `sharp` (si falla, va sin esa foto). La ficha antigua del costeo (`comercial/ficha-tecnica`) también sale en Word.
- 2026-10-27 · **Reglas (dueño):** (1) nuestra ficha técnica NO nombra marca ni modelo: nos amarra a entregar ese equipo. El producto va con el nombre genérico de la línea; la marca y el modelo se quitan también de las especificaciones y de «Incluye» (`sinMarcaNiModelo`, `ficha-tecnica.ts`; vale también para la ficha antigua del costeo). Lo que no se puede quitar: las fotos pueden mostrar el logo, y submarcas que no son la marca registrada («Bandeja Bake 60x40») quedan. (2) La ficha se arma por LÍNEA: el botón de una opción genera un PDF con todos los ítems de su línea, cada uno en su página («Línea 1 · Ítem 2 · Ficha técnica 02»). Por ítem va la opción pulsada / la firmada / la única lista; los que no están listos se avisan y hay que regenerar (`opcionesDeLaLinea`, `generarFichaPropiaDeLinea`). Antes cada ítem generaba `…_L1.pdf` y el segundo reemplazaba al primero en Documentos (2446-240-LE26 L1 tiene 3 ítems). Una global con todos los ítems en la misma línea sale completa; la oferta técnica del anexo en blanco junta todas las líneas.
- 2026-10-27 · «Falta confirmar el precio», y el equipo no encontraba dónde resolverlo. **Regla (dueño):** si el pie de una cotización (no página web) trae subtotal/neto, IVA y total, el IVA es el 19% del subtotal y subtotal + IVA = total (±$2), los precios son netos (`ivaPorTotalesDelDocumento`, `auditor-opciones-core.ts`; se calcula al armar el panel con el texto ya guardado, sin releer con IA). Sin las tres cifras o si no cuadran, sigue la regla 3 (no se supone). Además «Qué falta» dice que se corrige en «Corregir precio o IVA…» (columna Respaldo).
- 2026-10-27 · se rechaza: va por «Rellenar anexo». **Regla:** por línea va la opción firmada (definitiva); si no hay, la única con lo técnico cumplido; con varias listas sin firmar no se elige: la línea sale en «faltan».
- 2026-10-27 · **Regla (dueño, mismo día):** la ficha declara SOLO lo que ofertamos: columna izquierda = nombre corto de la característica, nunca el texto de las bases. Sale de lo que el requisito trae antes de «:» (≤ 50 letras, `nombreDeCaracteristica`); si no lo trae, una llamada a Kimi por ficha pone los rótulos (`nombrarCaracteristicasConIA`); si falla, el dato va a todo el ancho sin rótulo. Formato: tabla con encabezado «Característica | Especificación ofertada», marca/modelo/cantidad en una tabla corta con la foto principal al lado.
- 2026-10-27 · **Regla:** las notas internas del comparador pegadas al dato ofertado («ningún documento acredita…») no se imprimen (`datoParaPresentar`); sin dato, la casilla queda vacía en amarillo. Ajustes pedidos el mismo día al ver la ficha del horno (1414396-26-LP26 L7): sección «Incluye» con los complementos de producto e instalación (el envío y los cargos manuales no van); hasta 4 fotos, todas con pie «Foto referencial» (la del costeo primero; después las de la ficha o, si no hay, de la cotización, fotos antes que planos — `extraerImagenesProducto`); color azul marino #1f3864 en vez del verde; la ficha puede seguir en la hoja siguiente (antes saltaba entera a la página 2); los tramos del dato ofertado que hablan de la cotización o del proveedor no se imprimen.

## 2026-12-22 (mediodía) — Auditor lento de verdad: el control del costeo; Kimi solo, sin GLM (2422-194-LE26; sin commit ni desplegar)
- **Causa real de los 5 s congelado:** cada carga del Auditor comparaba los 237 ítems con las bases (`bloqueoDeCosteoGuardado` → `validarCosteo`, 3-5 s medidos) y botaba el resultado, porque el control solo avisa. Ahora `CONTROL_SOLO_AVISA` (costeo-validacion.ts) corta antes de calcular. El arreglo de `normalizarExtraccion` de la mañana ayudó poco. Si algún día el control vuelve a bloquear, cambiar esa constante y mover el cálculo fuera de la carga.
- **GLM sin saldo (429 «Insufficient balance»):** las lecturas ya no tienen respaldo. Kimi se cortaba a los 90 s en listas largas porque el tope miraba el largo del texto: ahora con más de 20 filas espera 285 s (`topeKimiMs`, `filasConNumero`). Medido con K3: 90 de 90 productos en 230 s (US$0,26); 84 filas en 160 s (US$0,21).
- **Filas repetidas:** Kimi juntaba dos filas del mismo código (ítems 203 y 211). El prompt del lector ahora dice «una fila = un producto».
- **Verificado en producción:** el reparto de fichas de la mañana dejó 90 de 105 en su ítem y ninguna de esas en uno ajeno; las otras 15 se asignaron a mano. Los productos mezclados de 228 y 229 quedaron separados (se descartó la opción y se asignó cada producto).
- **Pendiente:** «Volver a leer» 02_Excel y 03_Word tras desplegar. La carga del Auditor espera además ~4-12 s a la base: falta saber qué consulta. No hay botón para sacar UN producto metido en la opción de otro (hoy: descartar la opción y asignar de nuevo).

## 2026-12-22 (mañana) — Cotizaciones largas se leían a medias y metros contra rollos (2422-194-LE26, producción; arreglo sin commit ni desplegar)
Prueba de uso con 237 ítems y 12 cotizaciones de PRUEBA en 7 formatos (PDF, PDF escaneado, foto, WEBP, Word, Excel, CSV, TXT).
- **Lectura cortada en silencio (grave):** la respuesta de la IA tiene tope de largo; al pasarlo, `parseJsonIA` reparaba el JSON y se guardaba como completo. Excel de 90 productos → 40; Word de 84 → 41, sin aviso. Ahora se piden «los que siguen» hasta completar (`completarProductos`, lectura-verificar.ts; usado en `llamarLector` solo para cotizaciones) y, si no se logra, la cotización queda con error.
- **Metros contra rollos (grave):** las bases piden 1.380 metros de cable y se cotizan 14 rollos de 100 m: el precio del rollo quedaba como precio del metro («los proveedores salen $110.672.039 más caros»). `medidaPorEnvase` (auditor-opciones-core.ts) divide SOLO si la cuenta cuadra (unidades cotizadas = las justas para cubrir lo pedido) y deja aviso.
- **Servidor congelado 2-5 s en cada refresco del Auditor:** `normalizarExtraccion` se recalculaba por cada opción (90 productos × 90 opciones, dos veces). Ahora se guarda por extracción. En la prueba el login llegó a tardar 9,8 s y hubo errores 502. Con más de 100 ítems, correr comparaciones masivas fuera de horario hasta desplegar y volver a medir.
- **Fichas «Sin asignar» siendo del mismo producto (105 de 195):** el lector deja el código con la palabra de adelante («Easy 1211443», «SKU 85278») y no calzaba con «1211443». `mismoCodigo` compara la palabra completa (nunca un trozo del número) y solo si la marca no choca. Si marca y medida se repiten en varios ítems, decide el código (`destinoDeFicha`). Con tests; falta volver a repartir las 105 en producción tras desplegar.
- **Productos distintos juntados en una opción (grave):** mismo proveedor y marca, sin modelo → se tomaban por el mismo aunque el código fuera otro (la pileta 237175 quedó como respaldo de la vee 237111 y mandaba su precio). `mismoProductoDelProveedor`: dos códigos distintos son dos productos. **En producción hay que separar a mano los ítems 228 (codo del 64) y 229 (pileta del 136)** y sacar 9 fichas mal puestas de los ítems 64, 72 y 114.
- **Ojo al desplegar:** el 22-dic a las 10:30 se desplegó con estos cambios preparados en git pero sin commit ni push, así que el servidor siguió con el código de las 09:05. `deploy.sh` solo baja lo que está en GitHub.
- **Verificado:** los mismos dos archivos leídos en local con el código nuevo: 90 de 90 y 84 de 84 (con GLM, porque Kimi pasó su tope de 90 s; 4-5 min cada uno). Tests del proyecto sin fallas. NO probado en producción.
- **Pendiente:** cotizaciones antiguas de más de ~40 productos pueden estar a medias en producción: hay que «Volver a leer». Filas idénticas (mismo producto en dos ítems) se leen como una sola. «Subir cotizaciones» queda bloqueado mientras compara (113 ítems ≈ más de 20 min). Una ficha con un código DISTINTO al de la cotización (tienda vs fabricante), misma marca y sin modelo, sigue quedando «Sin asignar».

## 2026-12-22 (madrugada) — Tercera pasada, en vivo en Chrome (negocio 2036 de la copia local, 1274285-66-L126; sin commit ni desplegar)
- La revisión de precios con IA ya no bloquea «Aprobar» (antes ~8 min más con el botón apagado): corre aparte y se salta lo aprobado o descartado. Bajo «Siguiente paso» una línea dice qué se está haciendo (leyendo / comparando / revisando precios N de M).
- «ERGO ERGO»: un modelo que solo repite la marca no cuenta como modelo al reconocer la ficha (`coincidenciaIdentidad`).
- Pieza ya incluida en otro producto: al descartarla, su producto queda «no va en ningún ítem» y deja de contar como «por asignar» (solo descartes nuevos).
- «Volver a leer» una cotización no volvía a juntar piezas (faltaba `juntarPiezasDeItems` en `releer_documento`): el cartucho reaparecía compitiendo con la cocinilla. Corregido.
- **Precio mal tomado (importante):** en una cotización de UN solo producto el Lector anota también el pie, y `elegirPrecio` podía tomar «IVA 19%: $2.552» como unitario en vez de $1.679 (regla «rige el más alto»). Pasa cuando el IVA total supera al unitario (6 o más unidades). Corregido con `ES_MONTO_IVA`; de 917 productos leídos en la copia local cambian solo los 2 malos. El precio ya guardado en opciones existentes NO se recalcula: hay que «Volver a leer». Falta mirar si hay casos en producción.
- Los mensajes nombran la línea que se ve en pantalla («45 a 68, 70»), no «1, 1, 1…». `app/lib/auditor-etiquetas.ts` va SIN imports: lo usa la pantalla, e importar desde `auditor-opciones-core` arrastra mysql2 al navegador y rompe el build.
- Medido: 8 cotizaciones ~4-5 min; 84 ítems comparados en ~9,5 min; 47 cumplen, 36 sin dato en la cotización, 1 no cumple (manguera de 20 m por 30 m, trampa puesta a propósito y detectada).
- El dueño pidió NO generar anexos en esta prueba: se generó uno (N°5) antes del aviso y se borró; `AnexoRellenoModal.tsx` quedó sin cambios.
- Pendiente de decidir: (a) la pestaña Auditor marca «84» (precios del checklist por aprobar) y la guía dice 37; (b) Pre-postulación dice «Anexos económico y técnico bloqueados», pero «Generar anexo» sobre un Word igual genera (el candado solo se exige en `generar-formulario-excel` y en el flujo de Claude).

## 2026-12-22 — Segunda pasada de la prueba de uso: más rápido y más claro (1274285-66-L126, sin commit ni desplegar)
- Cotizaciones y comparación técnica van de a 3 (antes de a 1), con «Comparando… 12 de 72» y un solo aviso al final. 8 cotizaciones: ~3 min la mayoría.
- «Juntar piezas» le preguntaba a la IA por TODOS los ítems después de cada documento (una lectura tardó 4,4 min): ahora recuerda lo ya clasificado y va de a 3.
- Una pieza que la cotización principal ya trae («+ 4 cartuchos») no se suma ni compite como alternativa: se descarta con su motivo; si alguien la recupera, no se vuelve a descartar.
- Ficha sin asignar con ítem reconocido: un botón por cotización de ese ítem, sin buscar en la lista de 84.
- En el ítem va primero «Resumen para decidir»; el detalle técnico queda plegado debajo y lo abre «Ver detalle» (abierto si el ítem no tiene cotizaciones).
- «Siguiente paso» del paso 3 ofrece, en orden: aprobar en lote los que cumplen → las fichas subidas que esperan cotización → subir fichas de los que les falta dato → abrir un ítem. Probado: 43 aprobados en ~3,5 min y una ficha asignada con un clic.
- La tabla por línea del «Resumen de la licitación» solo sale si alguna línea trae varios ítems.
- Pieza ya incluida (cartucho suelto de la cocinilla): probada, se aparta sola con su motivo y se puede recuperar.
- Pendiente: 34 ítems de jardinería necesitan ficha o link (las bases piden un párrafo de especificaciones y la cotización trae solo el nombre).

## 2026-12-21 (tarde) — Accesorios de OTRO proveedor: elegir productos de una segunda cotización y sumarlos a la opción (pedido del dueño, 1274565-23-LE26)
- Caso: se cotiza el producto con un proveedor y los accesorios con otro; hay que subir la segunda cotización, elegir QUÉ productos de ella se suman y que el costo de la línea sea el total.
- Hecho: en «Productos sin ítem» y en «no van en ningún ítem» cada producto tiene un selector «＋ Sumar como complemento de…» con las opciones sin firmar y con precio. Clave de complemento nueva `x:<extracción>:<idx>` (`sugerenciaDeOtraCotizacion`, auditor-complementos-core.ts; `ponerComplemento`, auditor-opciones.ts). El monto sale de la lectura de esa cotización (nunca de la pantalla), se pasa a la base de IVA de la principal y se reparte entre las unidades de la principal en su cotización. Se quita con «Quitar» como cualquier complemento (el producto vuelve a la lista). Si ese producto ya era opción propia del mismo ítem sin firmar, se descarta solo.
- Se niega con mensaje claro si falta el IVA de la principal o del accesorio (no se suma a ciegas), si el precio es ambiguo o si es de la misma cotización de la opción.
- **Retirar aprobación (mismo día):** una opción APROBADA no tenía salida en la pantalla (`quitarFirma` y `rechazar` solo valen en «definitiva»/«en aprobación»), lo que impedía sumarle complementos o borrar su cotización. Nuevo `retirarAprobacion` (auditor-opciones.ts) + acción `retirar_aprobacion` (solo EM: admin o aprobar_comercial/auditor_aprobar; motivo de 8+ letras; vuelve a «verificada», sin firma; evento `aprobacion_retirada`) + botón «Retirar aprobación» en la tarjeta de la opción aprobada. No revisa anexos ni Compras ya generados con ella (el aviso del modal lo dice). Borrar una cotización ya existía (botón de la fila en «Cotizaciones»; se niega si sostiene una opción firmada).
- Límite: el descuento global de la otra cotización no se aplica. Sin migración. Probado: 3 tests nuevos (9 en el archivo), `tsc` limpio. NO visto en pantalla ni con datos reales; sin commit ni desplegar.

## 2026-12-21 (noche) — Cola de fichas por capas: subir 30 o 150 sin saturar (pedido del dueño: «escalable, que nunca se equivoque, todo real»)
**Qué hace:** subir fichas (PDF/foto/Word/Excel) las sube de a 4 y las pone en una cola en el SERVIDOR (`auditor_cola_ficha`, migration-230). Pasan por capas con tope: leer (3 a la vez) → asignar al ítem (2 a la vez, y **de a una por negocio** para no crear dos opciones iguales) → comparar con las bases (4 a la vez, `AUDITOR_COLA_COMPARAR` lo sube hasta 12). Estados: EN_COLA → LEYENDO → LEIDA → ASIGNANDO → ASIGNADA → COMPARANDO → LISTA | SIN_ASIGNAR | ERROR. El avance vive en la base: se puede cerrar la página y al volver se retoma; el cron `/api/cron/auditor-cola-fichas` (scheduler, cada 2 min, corre aunque la automatización esté pausada) retoma lo que quedó a medias y recupera tareas tomadas hace >12 min.
**Reglas que no se rompen:** usa las MISMAS funciones del Auditor (`leerFicha`, `repartirFicha`, `verificarTecnicoDeOpcion`): no inventa criterio. Falla transitoria (IA caída, 429, timeout) → reintenta 1, 3 y 8 min, máximo 3 intentos y queda ERROR con el porqué; definitiva → ERROR al tiro. «Vía liviana» o «sin requisitos» no son falla: cuentan «se revisan a mano». **Una ficha con algo sin comparar o sin ninguna comparación NUNCA sale «cumple»** (la prueba lo cazó: antes una «lista» vacía contaba como cumple). La ficha en texto (.txt) no entra a la cola (exige su captura). Los archivos de otra licitación o de otra empresa se rechazan.
**Archivos:** `app/lib/auditor-cola-fichas-core.ts` (reglas puras) · `auditor-cola-fichas.ts` (base + procesador) · `app/api/negocios/[id]/auditor/cola-fichas/route.ts` (GET avance, POST encolar) · `app/api/cron/auditor-cola-fichas/route.ts` · `scheduler/scheduler.mjs` · pantalla en `AuditorOpcionesPanel.tsx` (barra «Revisando N fichas… puedes cerrar la página», resumen «19 cumplen · 4 no cumplen · 2 por revisar…», «Reintentar» por ficha) · `docs/migration-230-auditor-cola-fichas.sql` + `scripts/aplicar-migration-230.mjs`. Se quitó `repartirFichas` (la versión de a una desde el navegador). `leerFicha` ahora se exporta.
**Probado de verdad (sin IA, sin tocar producción):** 9 pruebas del núcleo (`npx tsx --test app/lib/__tests__/auditor-cola-fichas.test.mts`) · `npx tsx scripts/probar-cola-fichas.mts` (16 comprobaciones contra el Docker local 3308: 34 fichas de 2 negocios en 2,8 s con demora simulada, topes medidos, nunca 2 asignaciones a la vez del mismo negocio, gasto atribuido al cliente dueño, reintentos, abandono, 3 pasadas a la vez = cada ficha se lee una sola vez) · `npx tsx scripts/probar-cola-fichas-rutas.mts` (9 comprobaciones de las rutas: sin sesión 401, otra empresa 404 sin escribir nada, encolar y avance) · pantalla vista en Chrome con un servidor aparte sobre la base local (`node scripts/dev-bd-local.mjs`, configuración «dev-bd-local» de `.claude/launch.json`, carpeta `.next-bd-local`) y filas de ejemplo ya borradas. `tsc` OK; `chequear-aislamiento` no marca nada nuestro (solo `soporte_mensajes` y `/api/soporte/tickets/[id]`, que ya estaban).
**NO probado:** con la IA real (lectura, asignación y comparación reales; el tiempo real de 145 fichas — estimado 1 a 3 min por comparación ÷ 4 a la vez ≈ 70 min, subible con `AUDITOR_COLA_COMPARAR`); el flujo real de subida a R2 (apagado en local). Sin commit ni desplegar.
**Para desplegar:** migration-230 YA aplicada en producción el 2026-12-21 (con OK del dueño; tabla vacía, verificada). Falta desplegar el código y reiniciar app + scheduler.
**Multiempresa:** sirve para otra empresa-cliente (cliente_id sale del negocio, rutas con `contextoAuditor`, gasto de IA atribuido con `conCliente`). Pendiente igual que el resto del Auditor: sus tablas aún son de ICA (ver skill).
**Pendiente:** la misma cola para COTIZACIONES (hoy se leen de a una desde el navegador); zona única «subir todo» que distinga ficha de cotización (no hay detector fiable).

## 2026-12-21 — Subir ficha y cotización más simple (pedido del dueño)
**Pedido:** subir la ficha, que se compare sola con las bases y dé el veredicto; poco texto, intuitivo para usuarios nuevos.
**Hecho (en código, `tsc` OK, sin ver en pantalla, sin commit ni desplegar):** botón «Subir ficha y ver si cumple»; el selector de ítem de la ficha queda escondido tras «Elegir el ítem yo» (por defecto cada ficha busca su ítem); el estado de cada ficha es un veredicto en una palabra (Cumple / No cumple / Revisar) con el detalle; textos de la subida de cotizaciones acortados.
**Segunda tanda (mismo día):** pestañas «Cotizaciones · precio» y «Fichas · ¿cumple?»; el recorrido de 5 pasos queda plegado («Paso N de 5 · ver todos los pasos») y se ve el «Siguiente paso»; la ficha de una opción de vía liviana ya no ofrece «Ver si cumple» (el servidor la rechaza). Visto en pantalla local (negocio 1089: etiqueta «No cumple» y recorrido plegado).
**Decidido no hacer:** una sola zona de subida que adivine si el archivo es ficha o cotización (no hay detector en el Auditor y adivinar por el nombre se equivoca).

## 2026-12-21 · QA emparejamiento (negocio 1844, producción)
- Prueba: 2 cotizaciones de 30 ítems, 2 de un ítem y 2 fichas: 118 de 119 asignaciones bien. Falló «Mueble colgante de cocina» (Beauty Home, ítem 1.11) que cayó en el 2.2 lavapelo sin aviso: compartía solo «mueble» y la cantidad y el precio le sumaban hasta el umbral.
- Arreglo en `puntuar` (`auditor-opciones-core.ts`): cantidad y precio solo suman si el nombre ya se parece (puntaje >= 0.5). Ese producto queda en «Productos sin ítem» para la IA/asignación manual.
- Revisado: el modelo «200» venía de la cotización de prueba (decía «Aqua-Pro 200», SKU LV-AQ200), no era error del sistema. El flete de $148.000 sí se leyó: queda como sugerencia «Envío» por ítem (repartido por unidades) y en las notas; no se suma solo. Ojo: se ofrece repetido en los 30 ítems, y aceptarlo en todos lo contaría 30 veces. Sin desplegar.

## 2026-12-21 — «Sumar varias piezas» en la opción (1274565-23-LE26)
Pedido del dueño: cargar varias cotizaciones en un ítem, elegir más de una y ver el total; lo de sumar una por una era enredado.
- Hecho: en la tarjeta de la opción, botón «Sumar varias piezas» → ventana con casillas (otras opciones del ítem, lo demás de su
  cotización y lo cotizado que no va en ningún ítem), cantidad que se compra **para todo el ítem** y total por unidad y del ítem contra
  el costeo. Lo que no se puede sumar (sin IVA declarado, sin precio) aparece con el motivo. Acción `sumar_piezas` (`sumarPiezas`,
  `auditor-opciones.ts`): revisa todas antes de sumar. Reemplaza los botones «＋» sueltos; «Otro cargo» y «quitar» siguen igual.
- Regla: lo que suma por unidad = precio × cantidad ÷ unidades del ítem. Por defecto, otra opción del ítem = una por unidad; lo de una
  cotización = la cantidad cotizada.
- Visto en local a 1366 px (claro): ventana, casillas, cantidad y totales correctos, sin apretar «Sumar» (no se probó guardar).
  La función de reparto vive en `auditor-piezas.ts` sin imports: desde un núcleo con dependencias arrastraba la BD al navegador.
- Desplegado y visto en licitank.cl el 21-dic (ventana y totales; no se probó guardar).
- Pendiente: sin ver celular ni modo oscuro. La COT-30919 (Tecnomas) se leyó sin IVA
  declarado aunque dice «Los precios incluyen IVA»: revisar el Lector.

## 2026-12-21 — Relectura de cotizaciones y fichas de 1274565-23-LE26 (pendientes)

- Cotizaciones: precios, cantidades, proveedor y descuentos bien leídos contra los originales.
- ALA-218A (ítem 2): las bases piden 35–1.800 Hz y 140 dB; la ficha dice 40–200 Hz y 132/138 dB pico. El lector marcó NO_CUMPLE y se cambió a mano. Falta que el dueño lo decida.
- «Sumar varias piezas» propone la cantidad del ítem para opciones hermanas, no la cotizada (DPC-1000 = 2, Kirlin = 4). Corregido (usa la cotizada; sin ver en pantalla).
- `ivaConfiable` (`auditor-opciones-core.ts`) no reconoce «incluyen IVA» (solo «incluid…»): deja `no_declarado` en COT-30919. Corregido.
- El lector corta a 40.000 caracteres: en el manual VENU360 no llega a la tabla de especificaciones (pág. 124; revisada a mano, coincide). Corregido: `textoParaLector` agrega las especificaciones que quedan después del corte; los documentos ya leídos hay que releerlos.
- Falso aviso «$15.118 no aparece escrito» (el PDF lo extrae como «$15.1 18»).
- Frases de IVA: el diccionario está en `app/lib/iva-frases.ts` (pedido del dueño); una frase nueva se agrega ahí y en `iva-frases.test.mts`.
- Montos de cotizaciones (pedido del dueño): formas con punto, coma, sin separador, «.-», apóstrofo y partidas por el PDF («$15.1 18») están como ejemplos en `app/lib/__tests__/montos-cotizacion.test.mts`; una forma nueva que se lea mal se agrega ahí primero. Sin deploy.

## 2026-12-21 — Un ítem es UNA sola oferta: las piezas se juntan solas (regla del dueño)

Todo lo que se sube para un ítem se trata como un conjunto: equipo principal + piezas (cables, adaptadores), con un costo y una comparación técnica (las fichas se complementan). `juntarPiezasDeItems` (auditor-opciones.ts) corre al leer/asignar cotizaciones y con «Sugerir líneas»; la IA clasifica (auditor-conjunto.ts).
No junta nada si hay dos equipos (se elige), sin precio o cantidad cotizada, opciones firmadas/aprobadas, ni piezas que alguien separó con «quitar».
Simulado sin guardar en 1274565-23-LE26 ítem 1: principal RCF HDL 6-A + 5 piezas. Sin deploy y sin ver en pantalla.
- 2026-12-21: sumadas las 5 piezas del ítem 1 en licitank.cl ($1.820.535 por unidad). La ventana las volvía a ofrecer (doble cobro); corregido en `auditor-opciones.ts` (piezas «o:<id>»). Sin deploy: no volver a sumar en ese ítem hasta subirlo.

## 2026-12-21 — Prueba de uso completa: radar → costeo → 8 cotizaciones + 6 fichas → aprobar → anexo (1274285-66-L126, 85 ítems)
En copia local (Docker), sin avisos ni escrituras en producción. Todo sin commit ni desplegar.
Arreglado:
- Auditor se caía entero si el ítem elegido no tenía cotizaciones.
- Emparejar: un número o unidad en común bastaba («Soldadura 6011 3/32» → «Frascos Pack 32»); ahora exige una palabra real o modelo/SKU. 6 de 110 quedaban mal.
- `pdf-parse` con PDF < 4 KB devolvía el texto de otro archivo: única puerta `app/lib/pdf-parse-seguro.ts`.
- Fichas subidas por «Subir cotizaciones» quedaban sin ítem y sin verse: ahora van a la cola de fichas (por el nombre).
- Pre-postulación no mostraba el motivo de cada bloqueo.
- Anexos: rótulos con tabulaciones o partidos en dos párrafos dejaban razón social y representante en blanco.
- Costeo: 85 ítems quedaban en 80; importar Excel solo con costo; aviso falso de «otra persona guardó».
- Radar: código completo encuentra la L1 aunque el filtro de tipo la esconda. Resumen mostraba «Estado 5».
Pendiente (decidir o revisar):
- Cerrar la página deja sin leer las cotizaciones y sin comparar los ítems que falten (las fichas sí siguen solas en el servidor).
- OCR IA sin resultado en local (cae a Tesseract); re-analizar puede cambiar modalidad y presupuesto.
- Fallan desde antes (también en el último commit): «Rastrillo McLeod», «factura-xml lee emisor…» y «guardia: el radar de un cliente…».

## 2026-12-11 — «Traer links del costeo» tomaba los comentarios de Link 2/3 como links (3017-105-LE26)
**Falla:** `linksPendientesDelCosteo` (app/lib/auditor-opciones.ts) usaba todo lo escrito en Link 1/2/3; un comentario o descripción («cotizado por mail») se visitaba como `https://<frase>` y dejaba una opción «no carga». En 1945 contaba 179 «links» cuando eran 93.
**Arreglado en código:** filtra con `esLinkDeProducto` (el mismo del costeo). `tsc` OK. Sin commit ni desplegar.
**Mientras no se despliegue:** en 1945 se borraron las descripciones de Link 2 (costeo versión 8, mismos totales) y se apretó «Traer 93 links del costeo» el 11-dic; lee ~1 link por minuto en la pestaña de Chrome (no cerrarla). Línea 1.1 leída bien (Sodimac $22.450, igual al costeo).
**Fichas (11-dic, tarde):** se corre «Buscar ficha en la página del link» en todas las opciones de 1945 desde la pestaña de Chrome (~25 s por opción) y se trae sola la primera PDF que ofrezca; las primeras 10 (Sodimac) no ofrecen ninguna: en esas tiendas la ficha es la propia página capturada. Ninguna línea de 1945 exige vía completa y casi todas tienen 1 requisito (el texto de la línea).
**Hecho (11-dic, con OK del dueño; en código, sin commit ni desplegar):** «Firmar» pasa a llamarse **«Enviar a aprobar»** (paso 3, botón, avisos y errores del servidor); quien puede aprobar ve **«Aprobar»**; con ❓ pendientes el botón dice «Elegir esta opción»; «Quitar firma» → «Cambiar de opción». Por dentro las acciones siguen siendo `firmar` / `firmar_y_enviar` / `solicitar_aprobacion` y los estados no cambian. Nuevo botón en lote **«Enviar a aprobar (o Aprobar) las N líneas que cumplen»** junto a «Comparar las líneas pendientes»: solo líneas con UNA opción comparada sin ❓, sin bloqueos de costo y con precio confirmado (o vía liviana / sin requisitos); una opción ya elegida va con `solicitar_aprobacion` (+ `aprobar` si es EM). La comparación contra las bases se mantiene también para genéricos.
**Desplegado y revisado en licitank.cl (11-dic, commit eb271e96):** se ven «3 · Enviar a aprobar» y «Aprobar las 38 líneas que cumplen»; «Buscar ficha» en Easy ya no ofrece los PDFs del pie. **Falla encontrada al revisar:** el lote incluía 13 líneas con 0 requisitos sacados de las bases (`SIN_REQUISITOS`: 1.15, 31, 32, 45, 46, 47, 52, 69, 78–82), justo las de pintura que no calzan (spray por esmalte dorado, galón por tarros de 1 L, tinetas brillantes por semibrillantes). Arreglado en código (sin desplegar): el lote ya no manda líneas sin requisitos; van a mano. **Causa de las 13 líneas sin requisitos (investigado 11-dic):** el informe de viabilidad no les trae `caracteristicas` y `exigenciasDelNombre` (auditor-tecnico-core.ts) solo toma del nombre los tramos con un número distinto de 1; «ESMALTE DORADO», «TINETA SEMIBRILLANTE», «TARROS DE 1 LITRO», «1 PULGADA», «1 MT» no tienen ninguno → 0 requisitos → `SIN_REQUISITOS` cuenta como «cumple» en todo el Auditor (botón de a una, resumen, lote). **Arreglado en código (sin desplegar):** sin características y sin medidas en el nombre, el nombre ENTERO es el requisito. Prueba nueva; 355 pruebas del Auditor y 37 relacionadas pasan, tsc OK. Al desplegar, esas 13 líneas de 1945 aparecen «sin comparar» y hay que compararlas (IA, 1–3 min c/u). Vale para todas las licitaciones: líneas que antes pasaban sin comparar ahora se comparan.
**Fichas desde la página del link — falla vista en 1945 y arreglada en código:** `buscarFichasEnPagina` ofrecía PDFs de toda la tienda (Easy: protocolo-ingreso-mascotas y código de ética de Cencosud; Sodimac: Guia_como_calcular_m2; Servimetal: catálogo 2026 del pie). Ahora descarta enlaces dentro de <footer> y `RE_NO_FICHA` mira también el nombre del archivo (protocolo, código digital/ética, como calcular). Al traerlos, el Lector los rechazó («no se encontró ningún producto» / «elegir producto»): ninguno quedó como ficha. Resultado real: Sodimac, Easy, Servimetal, Vitel y Paris no publican ficha técnica descargable de estos productos; la ficha es la página capturada. Vitel ofrece un PDF de la página (`/es/productpagepdf/product/printaction/product_id/<id>/`), no cargado.
**Lectura de links:** la pestaña de Chrome donde corría pasó a otra página (BancoEstado) y se cortó con 18 links por leer; se retomó en una pestaña nueva.
**Lo técnico que el Auditor debería marcar en 1945** (se adjudica por línea): 1.29 piden SL802 (cotizado SL428), 1.34 pernos 1 ½"x2 ½" (cotizado 1/2"x2"), 1.46 esmalte dorado (spray), 1.47 aluminio en tarros de 1 L (galón), 1.51 perno 3/4"x8" (3/4"x5 ½"), 1.55 Legrand 2x20 (Bticino), 1.60 reloj con reserva de marcha (timer digital), 1.62 RV-K (H05), 1.66 luminaria colonial IP65 IK08 (luminaria vial Vitel), 1.70/1.88 borne Viking (genérico), 1.77 pomel 1 ½" (1"), 1.78–1.82 tineta semibrillante (BMAC brillante, colores sin publicar).

**Revisión completa de 1945 (11-dic, noche): 55 de 88 líneas listas para enviar a aprobar** (antes 38).
- Precios por unidad de la línea corregidos con «Corregir precio» (m³ de gravilla/arena = 56 sacos, caja de tornillos, par de pomeles, kg de electrodo, metro de evaflex, riel DIN $2.390 en vez del aviso CMR de $10.000, Legrand 16A). Piezas unidas: 68 (tubo + copla + terminal EMT) y 73 (tuerca + perno).
- Confirmados a mano con lo que dice la página: 18 OSB 122x244x9, 50 terciado cepillado, 48/49 fierro A63 estriado, 30 pomel de acero, 63 H07Z1-K, 68 y 73 con sus piezas.
- Reemplazos que sí cumplen (y costeo versión 9: venta $15.944.820): 53 rueda 60 mm (Sodimac), 54 tablero TIBOX con placa de montaje, 60 reloj ORBIS UNO-QRD con reserva (1 módulo), 62 RV-K 3x2,5 (estos tres de Vitel). Descartadas las opciones que no cumplían.
- **Falla de código encontrada y arreglada (sin commit ni desplegar):** `factorSegunLinea` dividía por 2 el pack de 2 pomeles aunque la línea pide «PARES DE POMELES» (45 y 77 salían a la mitad del costeo) y no reconocía «100 UNIDAD» en singular (25 salía a $84). Ahora no divide si la línea pide pares o «N unidad». 66 pruebas OK. Tras desplegar: «Revisitar link» en 25, 45, 56 y 77.
- **Sin producto que cumpla en las tiendas revisadas (Sodimac, Easy, Vitel, Servimetal):** 17 malla 1,85x3, 24 zinc 2,5 m negro (solo gris), 28 plancha 1000x2500x3, 29 chapa SL802, 34 pernos 1 ½"x2 ½", 37-39 perfiles de 3 mm, 43 plancha 0,3 mm, 46 esmalte dorado (litros), 47 aluminio en tarros de 1 L, 51 perno 3/4"x8", 55 Legrand 2x20A, 77 pomel 1 ½", 70/88 borne Viking, 79-82 esmalte sintético semibrillante en tineta de color. 78 tiene una 2.ª opción BMAC óleo semibrillo blanco (es base agua: decidir). Se ofrecen a «No ofertar» o se cotizan con proveedor.
- Con dato pendiente para confirmar a mano: 35 puntas, 58 diferencial 30 mA, 59 repartidor escalonado, 61 regleta aislada; sin requisitos (se comparan tras desplegar): 15, 31, 32, 45, 52, 69.

**Segunda búsqueda en más tiendas (11-dic, pedido del dueño: «busca un producto que cumpla sin que se escape del precio»): 58 de 88 listas.**
- Tiendas útiles además de Sodimac/Easy/Vitel: **Construplaza** (construplaza.cl, fierro y planchas, su buscador VTEX responde) y **Falabella** (marketplace: Ferrespacio, Pinturas BMAC, tienda oficial Legrand Bticino, Ingoa, Casa Musa). El Auditor sí lee links de Falabella.
- Reemplazos que cumplen (costeo versión 10, venta $15.884.521): 17 malla ACMANET 1,85x3 (Sodimac, $18.990), 28 plancha negra laminada en caliente 3,0x1000x2500 (Construplaza, $59.119), 55 Legrand RX3 2P 20A C 6kA (Falabella, tienda Legrand Bticino, $11.490 precio normal; con oferta $9.190).
- Siguen sin producto en tiendas web: 24 zinc negro de 2,5 m (negro solo en 3,66 m, al mismo precio del costeo: se podría ofrecer cortado), 29 chapa SL802, 34 pernos 1 ½"x2 ½", 37-39 perfiles de 3 mm (Cintac sí fabrica 20x20x3: hay que cotizarlo a un distribuidor de acero), 43 plancha 0,3 mm de 1x3 m (lo más fino es 0,5 mm), 46 esmalte dorado, 47 aluminio en tarros de 1 L (solo galón), 51 perno 3/4"x8", 77 pomel 1 ½", 79-82 esmalte sintético semibrillante en tineta de color, 70/88 borne Legrand Viking 2,5 mm² 32 A (en Falabella solo genéricos y más caros).

**Tercera búsqueda: ferreterías y Google, regla «todos los ítems deben cumplir» (11-dic).**
- Tiendas nuevas que sirven: **Guzmán** (guzman.cl, eléctrico; su buscador `busqueda?controller=search&s=` responde sin JS) y **Passol** (passol.cl, Shopify; esmalte sintético 1/4 gl en dorado y aluminio). Para pernos: Solintek (Shopify, lista 3/4-10 x 8 galvanizado, sin stock), Brunele, Los Guindos. Para pintura sintética semibrillo en tineta: catálogo de **Pinturas Tajamar** (sin precio web).
- Cargadas en el Auditor:

  | Línea | Opción | Producto | Estado |
  |---|---|---|---|
  | 58 | 1517 | Legrand RX3 2P 25A 30mA, Falabella tienda Legrand Bticino, $22.590 | CUMPLE (1475 descartada) |
  | 61 | 1518 | Barra DIN 8 polos verde aislada Lexo, Guzmán, $1.596 | CUMPLE (1478 descartada) |
  | 29 | 1523 | Chapa SL802 Steeltools, Importadora Oro, $11.788 | CUMPLE (1445 descartada; Ferroelectronic da «link caído») |
  | 46 | 1521 | Esmalte sintético Passol dorado 1/4 gl, $10.990 (precio corregido: el link leía la variante de $7.990) | CUMPLE; la opción vieja de spray (1463) está **aprobada** y no se tocó: rechazarla a mano |
  | 47 | 1522 | Passol aluminio 1/4 gl (950 ml) | NO_CUMPLE (no es tarro de 1 L), descartada; va a cotización |
  | 70 / 88 | 1519 / 1520 | Borne Legrand Viking 037160 2,5 mm², Guzmán, $1.582 | FALTA_DATO: la página no dice 32 A (LEIPOLE 1489/1507 descartadas) |

- Costeo **versión 11**: venta $15.841.987, costo $11.877.453 (sigue sobre el presupuesto de $11.344.538). Resultado: **64 de 88 líneas** con opción que cumple.
- **Cotización a proveedores** para lo que no está en ninguna tienda web: `documentos-privados/cotizacion-proveedores-3017-105-LE26.xlsx` (no se versiona). Hoja 1 para enviar, hoja 2 «Uso interno» con a quién pedir y lo visto en la web. Líneas: 15, 24, 34, 35, 37-39, 43, 47, 51, 59, 70/88 (confirmar 32 A), 77 y 78-82. Además siguen sin comparar (sin requisitos o esperando despliegue): 31, 32, 45, 52, 69. No se ha enviado a nadie.

**Cuarta vuelta: trabajar el Auditor para que las líneas pasen (11-dic, pedido del dueño: «tu trabajo es el costeo a buen precio y trabajar en el auditor», no mandar todo a proveedores).**
- **Producto de MercadoLibre sin link legible** (el Auditor ve «login»): `crear_opcion` (marca, modelo, proveedor = vendedor ML), captura real de la publicación **sin el encabezado de ML** (ahí salen el nombre y la dirección del dueño) subida como ficha de imagen (presign → PUT → `documentos/guardar` con subcategoría `fichas_tecnicas` → `agregar_ficha` con `opcionId`), `corregir_costo` con el link en el motivo y `verificar_tecnico`. Así pasó la línea 35 (pack 10 puntas tiburón 2 mm negro mate, $37.950, op 1528).
- **Más grueso o más capaz también cumple:** al volver a comparar la línea 43, la plancha negra de 0,5 mm (op 1460) quedó CUMPLE contra 0,3 mm pedido.
- **Las bases piden algo que no existe:** «Borne Viking 2,5 mm², 32 A». Según Legrand, el Viking de 2,5 mm² (037160) es de 24 A y el de 4 mm² (037161) es de 32 A y admite cable de 2,5 mm². Se cargó el 037161 (Guzmán, $1.975) en 70 y 88 y se confirmó la casilla con esa explicación (lo revisa el EM).
- Línea 59: Saime 6831 «escalonado» con stock en **Dartel** (dartel.cl, VTEX; su buscador responde), $12.178, CUMPLE (1476 descartada).
- Línea 47: Passol aluminio 1/4 gl (op 1522) restaurada y confirmada como «tarro de 1 litro comercial» (en Chile el tarro de «1 litro» es el de 1/4 gl; BMAC lo publica así). Lo revisa el EM.
- **Vía liviana aprobada sin comparar:** 15, 31, 32, 45, 46 (1463), 47 (1464), 52, 69 y 79-82 estaban aprobadas sin pasar por el comparador. Revisadas a mano contra las bases: 31, 32, 45, 52 y 69 cumplen. **No cumplen y están aprobadas** (rechazarlas es del dueño o el EM): 1431 arena gruesa (piden arena de río), 1463 spray dorado (ya hay 1521), 1464 Pajarito galón (ya hay 1522), 1499-1502 son links de esmalte **blanco brillante** en líneas de amarillo, azul, verde trébol y negro semibrillante.
- Costeo **versión 12**: venta $15.834.407, costo $11.871.774. **70 de 88** líneas con opción que cumple; con las 5 liviana revisadas, 75.
- **Sin producto en ninguna tienda web ni en MercadoLibre** (buscado en Sodimac, Easy, Construplaza, Falabella, Guzmán, Dartel, Passol, BMAC, Pinturas Online, Solintek y MercadoLibre): 15 arena de río (Áridos Madesal vende por m³ a $16.541, pero con mínimo de 14 m³), 24 zinc negro de 2,5 m (negro solo en 3,66 m), 34 perno 1 ½" x 2 ½", 37-39 perfiles de 3 mm (Multiaceros y Cintac los tienen solo a cotizar), 51 perno galvanizado 3/4" x 8" (Solintek a cotizar, sin stock), 77 pomel 1 ½", 78-82 esmalte sintético semibrillante en tineta (Ceresita Cereluxe Aquatech es sintético semibrillo pero solo en galón y en blanco, negro, gris, café; amarillo, azul y verde trébol solo en brillante). Planilla de cotización actualizada con esas 13 líneas.

## 2026-12-22 — Prueba 2422-194-LE26 (237 ítems): 14 cotizaciones y 85 fichas rehechas en producción
- Lectura: 85 de 85 productos con precio y cantidad correctos (PDF, Word, Excel, CSV, TXT, JPG, PNG, WEBP).
- Reparto a ítems: 10 de 85 mal o sin ítem, corregidos a mano. **Corregido (sin desplegar):** `noEsLoPedido` descarta otra cosa u otra medida (`chocaMedida`), usando lo que piden las bases (`conLoQuePiden`); por palabras solo se asigna la confianza alta y el resto lo decide la IA. Medido con 303 productos reales: de 33 mal repartidos a 0 (queda un cruce entre 137 y 138, que es el mismo producto).
- **Corregido (sin desplegar):** `juntarPiezasDeItems` sumó 5 productos que las bases piden en OTRO ítem (tapa al codo, 380 canaletas al gancho: $787 → $8.541). Ahora no junta lo que las bases piden en otro ítem (`esDeOtroItem`) ni lo que cuesta más que el equipo.
- **Corregido (sin desplegar):** ítems con el mismo nombre (220/221 tubo de 1 m y 3 m; 132/133 pernos). La viabilidad les ponía a todos la primera ficha (`construirListaUnica`, también en `cv/v4`) y el Auditor juntaba los requisitos (`soloElRepetido`, `repetida`). Los informes ya hechos siguen mal hasta re-analizar la viabilidad.
- Pruebas: `auditor-items-parecidos.test.mts`. Costo: la IA de reparto corre en casi toda cotización, unos US$0,05 cada una con 237 ítems.
- Al subir fichas de a 5 hubo unos segundos de error 502; al reintentar subieron todas. Causa sin revisar.
