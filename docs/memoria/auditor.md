# Auditor de la licitación (técnico + costo + pre-postulación)

Pantalla: ítem «Auditor» del negocio, `AuditorOpcionesPanel.tsx`. Traspasado desde la memoria
personal el 2026-10-27; las fechas son de cuando se decidió.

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
- **Cotización a proveedores** para lo que no está en ninguna tienda web: `cotizacion-proveedores-3017-105-LE26.xlsx` en la raíz del repo (no versionar). Hoja 1 para enviar, hoja 2 «Uso interno» con a quién pedir y lo visto en la web. Líneas: 15, 24, 34, 35, 37-39, 43, 47, 51, 59, 70/88 (confirmar 32 A), 77 y 78-82. Además siguen sin comparar (sin requisitos o esperando despliegue): 31, 32, 45, 52, 69. No se ha enviado a nadie.

**Cuarta vuelta: trabajar el Auditor para que las líneas pasen (11-dic, pedido del dueño: «tu trabajo es el costeo a buen precio y trabajar en el auditor», no mandar todo a proveedores).**
- **Producto de MercadoLibre sin link legible** (el Auditor ve «login»): `crear_opcion` (marca, modelo, proveedor = vendedor ML), captura real de la publicación **sin el encabezado de ML** (ahí salen el nombre y la dirección del dueño) subida como ficha de imagen (presign → PUT → `documentos/guardar` con subcategoría `fichas_tecnicas` → `agregar_ficha` con `opcionId`), `corregir_costo` con el link en el motivo y `verificar_tecnico`. Así pasó la línea 35 (pack 10 puntas tiburón 2 mm negro mate, $37.950, op 1528).
- **Más grueso o más capaz también cumple:** al volver a comparar la línea 43, la plancha negra de 0,5 mm (op 1460) quedó CUMPLE contra 0,3 mm pedido.
- **Las bases piden algo que no existe:** «Borne Viking 2,5 mm², 32 A». Según Legrand, el Viking de 2,5 mm² (037160) es de 24 A y el de 4 mm² (037161) es de 32 A y admite cable de 2,5 mm². Se cargó el 037161 (Guzmán, $1.975) en 70 y 88 y se confirmó la casilla con esa explicación (lo revisa el EM).
- Línea 59: Saime 6831 «escalonado» con stock en **Dartel** (dartel.cl, VTEX; su buscador responde), $12.178, CUMPLE (1476 descartada).
- Línea 47: Passol aluminio 1/4 gl (op 1522) restaurada y confirmada como «tarro de 1 litro comercial» (en Chile el tarro de «1 litro» es el de 1/4 gl; BMAC lo publica así). Lo revisa el EM.
- **Vía liviana aprobada sin comparar:** 15, 31, 32, 45, 46 (1463), 47 (1464), 52, 69 y 79-82 estaban aprobadas sin pasar por el comparador. Revisadas a mano contra las bases: 31, 32, 45, 52 y 69 cumplen. **No cumplen y están aprobadas** (rechazarlas es del dueño o el EM): 1431 arena gruesa (piden arena de río), 1463 spray dorado (ya hay 1521), 1464 Pajarito galón (ya hay 1522), 1499-1502 son links de esmalte **blanco brillante** en líneas de amarillo, azul, verde trébol y negro semibrillante.
- Costeo **versión 12**: venta $15.834.407, costo $11.871.774. **70 de 88** líneas con opción que cumple; con las 5 liviana revisadas, 75.
- **Sin producto en ninguna tienda web ni en MercadoLibre** (buscado en Sodimac, Easy, Construplaza, Falabella, Guzmán, Dartel, Passol, BMAC, Pinturas Online, Solintek y MercadoLibre): 15 arena de río (Áridos Madesal vende por m³ a $16.541, pero con mínimo de 14 m³), 24 zinc negro de 2,5 m (negro solo en 3,66 m), 34 perno 1 ½" x 2 ½", 37-39 perfiles de 3 mm (Multiaceros y Cintac los tienen solo a cotizar), 51 perno galvanizado 3/4" x 8" (Solintek a cotizar, sin stock), 77 pomel 1 ½", 78-82 esmalte sintético semibrillante en tineta (Ceresita Cereluxe Aquatech es sintético semibrillo pero solo en galón y en blanco, negro, gris, café; amarillo, azul y verde trébol solo en brillante). Planilla de cotización actualizada con esas 13 líneas.

## RELEVO 2026-12-07 — para retomar desde otra cuenta o sesión (leer esto primero)

### SIGUIENTE PASO: crear los anexos de 1434-38-LE26 (el dueño lo dejó para después; cierra 17-12 15:01)
- Ya listo en licitank.cl: 4 líneas aprobadas, 21/21 causales, 18/18 compromisos, candado abierto. Sin ningún borrador todavía.
- Se hace desde la cuenta de claude.ai que tiene el proyecto «MCP LICITANK» (no es la «alexis · Pro» abierta en Chrome el 7-dic).
- Pedido para pegar en ese proyecto:
  > Crea los anexos A, B, E y G de la licitación 1434-38-LE26 en LICITANK, con firma y timbre. Solo ofertamos los listados A y B. El mesón mural de la línea 2.1 es de acero inoxidable AISI 430, no 304. El plazo de entrega no puede superar 5 días hábiles; pregúntame cuántos días ofrecemos antes de escribirlo. Al final dime qué decidiste tú, qué quedó en blanco y qué tengo que revisar.
- Después: revisar los borradores (Pre-postulación → «Borradores de Claude») contra costeo y Auditor. Pendiente fuera de LICITANK: stock Maigas y carro, datos del servicio técnico en la RM, programa de integridad de Comercial MP (Anexo E), respaldos del G.

### Avance 2026-12-07 (tarde)
- **Regla del dueño:** los anexos se crean con «Anexos con tu Claude» → «Abrir en Claude» (proyecto MCP LICITANK), no llamando al conector desde otra sesión: es el flujo que se está probando.
- La cuenta «alexis · Pro» de Chrome ya abre el proyecto «MCP LICITANK»; el pedido de A, B, E y G se envió ahí (chat «Anexos licitación 1434-38-LE26»). Quedó esperando que el dueño apriete «Permitir una vez».
- **Anexos A y B son Excel** (`ANEXO_A_…xlsx`, `ANEXO_B_…xlsx`) y el conector solo ve Word (E, F, G, H): por ese camino no salen. Pendiente.
- El borrador de Anexo E hecho desde Claude Code se borró con OK del dueño; la caja «Borradores Claude» quedó vacía.
- **Firma de Comercial MP sale con fondo blanco** (el dueño quiere sin fondo): la principal es un JPEG y el timbre también trae blanco; el motor pega la imagen tal cual. Hay dos PNG transparentes cargados, pero traen nombre (y RUT) escritos. Arreglado en el código (ver anexos.md, 7-dic); **desplegar antes de generar los anexos de 1895**.
- **Decidido por el dueño (7-dic):** se generan solo A, B, E y G, **después de desplegar**; plazo de entrega ofrecido: **1 día hábil**.
- **Generado (7-dic, ya desplegado `1a935a4d`):** borradores E y G desde «Abrir en Claude», con firma en PNG (sin fondo); ninguno pide timbre. Quedan: SÍ/NO de integridad, criterios del G y, en el E, «Licitación ID (debe indicar Id…)» **sin llenar y sin aviso** (falla del motor, pendiente).
- **A y B no salen de LICITANK:** el motor Excel no reconoce su tabla de precios (`analizar-xlsx`, documentos 34568 y 34567), su pantalla (`AnexoRellenoExcelModal`) no se usa en ninguna parte y no llena identificación ni firma. **Construido para el flujo de Claude** (ver anexos.md, 7-dic): falta desplegar y pedir A y B con «Abrir en Claude».

### Hecho hoy (en el código, SIN commit, SIN desplegar)
1. Aprobar ya no relee con IA; el link se revisita solo si tiene más de 3 días; grado AISI de la ficha manda sobre la web (detalle más abajo).
2. **Bandeja del encargado con respaldo desplegable** (maqueta aprobada por el dueño): en Aprobaciones → Opciones del Auditor, cada opción tiene «Ver respaldo» con alertas, precio + captura, ficha(s), requisitos (primero lo confirmado a mano, lo que no cumple y lo complementado) y venta unitaria + margen sobre la venta. Archivos: `app/lib/auditor-bandeja-em-core.ts` (nuevo, puro), `app/aprobaciones/RespaldoOpcion.tsx` (nuevo), `BandejaAuditorEM.tsx`, `auditor-bandeja-em.ts`, test `auditor-bandeja-em-core.test.mts`.
- Probado: 353 pruebas del Auditor y `tsc` OK; eslint solo marca `any` que ya existían.
- **Visto en el navegador local** (Docker 3308, 7-dic): 1366 y 800 px, claro y oscuro, sin desborde; precio, alertas, ficha y filas «Confirmado a mano» se ven bien. Sin ver: filas con complemento y «No acreditado»; abrir la captura (la copia local no trae capturas). Datos y usuario de prueba restaurados.
- No incluye el aviso «supera el presupuesto de la línea» que salía en la maqueta: ese tope no viene en el panel del Auditor.
- Ojo: un encargado sin permiso `auditor_compra`/`auditor_tecnico` (y que no sea admin) no podría abrir la captura (la ruta usa el acceso del Auditor). Confirmado en el código (`contextoAuditor` → 403); en la copia local del 4-dic ningún usuario activo queda así (2 encargados no admin, ambos con permiso). Sin cambiar.
- El margen mostrado es sobre la venta (línea 1 de 1895: 21,3 %), distinto del recargo 27 % del costeo.
- Los cambios en archivos de Compras y `RevisionSkuModal.tsx` que aparecen en `git status` NO son de esta sesión.

### Flujo explicado al dueño
Asistente carga respaldo y compara → firma → solicita aprobación (todo debe cumplir) → encargado (admin o `aprobar_comercial`/`auditor_aprobar`) aprueba o rechaza → aviso al asistente. Si firma un encargado, «Firmar y aprobar» no pasa por otra persona.

### Licitación 1434-38-LE26 (https://licitank.cl/negocios/1895, cierra 17-12-2026 15:01)
- En aprobación: línea 1 Maigas (op. 1350), 2.2 Big Cook (1356), 2.3 kit (1353). Ninguna aprobada.
- **2.1 sin enviar:** Imas (1351) ficha dice AISI 430 y piden 304. Alternativas: Airgreen (1358, cumple, sin precio publicado; no se mandan correos de cotización) o Versatile (1357, falta dato del grado).
- Pendiente: plazo entrega + instalación ≤ 5 días hábiles (causal de inadmisibilidad), confirmar stock (Maigas y carro), «Sku proveedor» de la línea 1 aún dice RAC Chile, anexos (Word E, G y H), ficha oficial de Maigas por si se quiere reemplazar la armada.

### 2.1 APROBADA con el Imas (7-dic, decisión del dueño, riesgo asumido) — manda sobre lo de abajo
- Opción 1351: requisito 1 confirmado a mano; «Ofertamos» dice **AISI 430**, material apto uso alimentario (requisito general 7), no 304. Riesgo: si el comprador no lo acepta, puede caer el listado 2 completo. Las 4 líneas de 1895 quedan aprobadas; 18 compromisos armados y **confirmados el 7-dic con el OK del dueño** (incluye 5 días hábiles y entrega sin subcontratar): candado abierto, **listo para generar anexos** (A, B, E, G) con Claude. El dueño pidió enviarlo con firma: **no se envió** (la cuenta de claude.ai abierta en Chrome no tiene acceso al proyecto «MCP LICITANK» ni muestra el conector); debe enviarlo desde la cuenta donde está conectado.

### Estado visto en licitank.cl (7-dic, solo lectura) — manda sobre «Licitación 1434-38-LE26» de arriba
- **Aprobadas:** línea 1 Maigas (1350), 2.2 Big Cook (1356), 2.3 kit (1353). **Falta solo 2.1** (firmada Imas 1351 con «Falta dato»; alternativas Airgreen 1358 y Versatile 1357 en tanteo). Las 4 firmadas tienen ficha técnica.
- **Postulación:** 0 archivos. Para listados A y B faltan Anexo A, B, E y G (más respaldos de G); F, C y D no aplican; H solo si se va a la visita.
- **Pre-postulación (7-dic, pedido del dueño de dejar todo listo para crear anexos con Claude):** se apretó «Revisar compromisos» → 12 compromisos en las 3 líneas aprobadas, **sin confirmar** (los de 2.1 se arman al aprobarla). Ojo: uno exige entregar los bienes sin subcontratar. Claude conectado. Búsqueda web 2.1: sin mesón 160 cm con AISI 304 y precio publicado (Imahe 160 = el mismo 997TOPM160; Steward no tiene 160).
- **Ojo (código):** la pantalla bloquea económico y técnico, pero el conector (`anexos-claude.ts`) solo aplica el candado en etapas ANEXOS/ANEXO_LISTO/VISADO; en ASIGNADO los deja crear. Sin cambiar.

## 2026-12-07 (noche) — Regla del dueño: los productos se buscan por la ficha técnica y los requisitos de las bases
- **Regla:** no se puede ofertar un producto que no acredite las especificaciones técnicas que piden las bases (por eso existe la viabilidad y se leen los documentos de la licitación). Las opciones del Auditor deben nacer de **buscar en la web productos cuya ficha diga cada requisito**, no solo de los links que trae el costeo.
- **Caso 1434-38-LE26 (negocio 1895), datos revisados en las páginas:** Hyundai HY1200RV (RAC) no publica descongelamiento, ruedas regulables, 50 Hz ni AISI 304; Maigas FAGARFM37 (La Casita) sí publica AISI 304, deshielo/evaporación automática, 8 parrillas regulables y 220 V/50 Hz (le falta despacho e instalación, que se confirman con el proveedor). Imahe 2.2: altura se contradice (80/85 cm), sin patas ni IVA; Imahe 2.1 y mueble de pan no se pudieron leer (error 429, reintentar pasado 1 min); no se encontró porta cubiertos de 75 cm con ruedas (búsqueda parcial).
- **Hecho (kit):** `documentosDeOpcion` suma los documentos de las piezas unidas (`piezasDeKit`, complemento `o:<id>`), con nombre «PIEZA DEL KIT: …»; el comparador v3 le dice a la IA que es un kit (un requisito cumple si alguna pieza lo acredita). Al unir o quitar una pieza se borra la comparación técnica de la principal para que se rehaga. La segunda pasada de rojos usa lo mismo. No busca en la web ni toca el costeo. Sin probar en producción.
- **Verificación con fichas oficiales (7-dic, negocio 1895, hecha en producción con Claude in Chrome):** se subieron como ficha técnica la de 2.1 (997TOPM160), 2.2 (FG8SC1406085) y el mueble de pan de 2.3 (FG8JIBB65484); las páginas de Imahe sí traen un botón «Ficha Técnica» (`button[data-url]` con el PDF en `cdn/shop/files/`; no es un `<a>`: por eso la búsqueda de fichas no la veía). Resultado: 2.1 ítems 3 y 4 CUMPLEN pero el ítem 1 pasa a NO CUMPLE (la ficha dice AISI **430**, la página decía 304; las bases piden 304 o similar); 2.2 ítems 2 y 4 siguen sin dato (ficha sin patas regulables, y no hay referencia de la «línea existente»); 2.3 ítems 1 y 2 cumplen, el 3 (porta cubiertos 75 cm con ruedas) no. Línea 1: la ficha del Hyundai NO acredita descongelamiento automático, ruedas regulables ni 50 Hz; el Maigas sí (3,5,6,7) y solo le falta despacho/instalación. No se confirmó a mano ningún requisito. **Pendiente:** que la búsqueda de fichas (`buscarFichasEnPagina`) reconozca `button[data-url]` con PDF; las bases de 1434-38-LE26 no están leídas en LICITANK (no hay medidas de la «línea existente»).
- **Alternativas buscadas (7-dic, a mano en Chrome; sin pedir cotización ni cargar en el Auditor):** 2.1 — no se encontró un mesón mural 160 cm con puertas correderas con AISI 304 acreditado (Easy/Lider/Paris venden el mismo Imas 997TOPM160, ficha dice 430; ProChef 160×70×85 es cerrado con cajones). 2.2 — Ventus VENEMNA-140 (punto-maq.cl, $558.450, patines regulables, pasabandejas fijo, 140×60×85, material «acero inoxidable» sin grado; ≈$469.286 neto si trae IVA, sobre el costeo $399.320); Big Cook (steward.cl) aparece con AISI 304 y repisa intermedia en Google pero su página muestra otro producto ($616.990): sin confirmar. Porta cubiertos 75 cm con ruedas: ninguno en tiendas chilenas revisadas (Imahe, La Casita, Google); en España sí existen («mueble autoservicio cubiertos»). Falta pedir cotización/ficha a proveedores.
- **Regla del dueño (7-dic): no se mandan correos de cotización; todo se busca en la web.** Resultado de esa búsqueda para 1895: 2.2 → Steward Bc-Big Cook SKU 030001816 (steward.cl/mesones/3096…): AISI 304, 140×60×85, desliza bandejas + repisa intermedia, patines regulables, $399.990 (solo web; ≈$336.126 neto si incluye IVA) → cumple los 5 requisitos con la ficha de la propia página (Ventus VENEMNA-140 no declara el grado ni tiene ficha descargable). 2.1 → Versatile «Mesón Puertas 160» (160×60×85, correderas, repisa intermedia, respaldo, patines) pero acero sin grado declarado y repisas galvanizadas: falta dato AISI 304. 2.3 porta cubiertos 75 cm con ruedas: Steward V-GCB-1 mide 83×48×140 (no calza); Mercado Libre carro 75 cm largo con ruedas y freno $127.990 (no es porta cubiertos). Sin cargar nada en el Auditor.
- **Cargado en producción (7-dic):** opción 1356 Big Cook en 2.2 (4/5 CUMPLE; abierto solo «altura compatible con la línea existente»; $336.126 neto) y 1357 Versatile 160 en 2.1 (4/5; falta grado AISI; costo corregido a mano a $367.490 bruto). Firmas sin cambiar (1351 y 1352 siguen definitivas). Kit 2.3: el carro Imas JX700X1001 mide 95×95×50 y es AISI 201 (las bases piden ~75 cm); candidato Mercado Libre MLCU3148362456 (75 cm largo, $127.990), sin cambiar en el kit.
- **Error visto:** al agregar un link de tienda con variantes (Shopify, versatilechile.cl) la captura toma el precio de la variante por defecto (90 cm) y no el de la medida de la línea. Sin arreglar.
- **Regla del dueño (7-dic):** la imagen de las bases es referencial; no hace falta el mismo producto, sí cumplir el 100 % de las especificaciones. En 1434-38-LE26 (RESOL.0483, págs. 19-20) el «porta cubiertos» de la imagen es un carro angosto de repisas con ruedas + cilindro: el kit está bien armado y falta un carro de ~75 cm. Candidato: Mercado Libre MLC2127763296 (84×75×40, inox, 3 niveles, con freno, $89.999, «última unidad»); sin cambiar aún.
- **Requisitos generales de las bases que el Auditor NO revisa por línea** (pág. 19): ficha con fotos, marca y modelo (n.º 5); equipos eléctricos con certificación SEC (n.º 6: ni la ficha Hyundai ni la página Maigas la mencionan); contacto con alimentos AISI 304 **o material apto uso alimentario** DS 977 (n.º 7: abre la puerta a defender el Imas AISI 430 de 2.1, decisión del dueño). Pendiente: que el Auditor sume estos requisitos generales.
- **Hecho (7-dic, con OK del dueño):** en el kit 1353 el carro Imas se cambió por el Iridescent 84×75×40 (MLC2127763296, $89.999); se subió su ficha (armada con foto y datos de la publicación, citando la fuente) y la línea 2.3 quedó **CUMPLE** en los 3 requisitos, $176.453 neto (+$1.688 sobre el costeo). Sin firmar. El cilindro porta cubiertos sigue sin ficha con marca y modelo en la opción.
- **Firmada 2.3 (7-dic, pedida por el dueño):** opción 1353. Las 4 líneas de 1895 quedan firmadas, sin enviar a aprobación; 2.1 sigue con el Imas 1351 (NO_CUMPLE por AISI 430), 2.2 con el Imas 1352 y 1 con el Hyundai.
- **Regla del dueño (7-dic): todos los productos con su ficha al 100 %.** Subidas fichas armadas (foto + datos de la web, con fuente) a Maigas 1350, Big Cook 1356, Airgreen 1358 (opción nueva 2.1) y cilindro en el kit 1353. Firmas: 2.2 pasó a Big Cook (CUMPLE); 1 sigue Hyundai porque firmar el Maigas lo bloquea V4 (+4,4 %, margen 30→27,6 %); 2.1 sigue Imas.
- **2.1:** Airgreen (airgreen.cl, 1600×600×850, AISI 304) cumple todo, pero no publica precio. **Ojo:** al volver a comparar, el Imas 1351 pasó de NO_CUMPLE a CUMPLE usando el «AISI 304» de la web aunque su ficha dice 430. Error del comparador pendiente: ante contradicción web/ficha no debe dar CUMPLE.
- **SEC refrigerador:** el protocolo doméstico PE 1/17:2023 excluye equipos profesionales; no se pudo confirmar si el comercial (PE 1/28) es exigible.
- **Costeo línea 1 (7-dic), sin cambiar:** el dueño aprobó subir el costo a $1.175.650 (c/IVA $1.399.024), pero el precio se recalcula con el recargo (−0,6 %) y queda sobre el tope de la línea ($3.505.788 > $3.360.000). Para mantener el precio hace falta recargo ≈ −4,8 % → listado A pierde ≈$169.000 (hoy −$20.271). Falta que el dueño autorice el recargo; el Maigas sigue sin firmar.
- **Pendiente:** construir la búsqueda por requisitos (base: `app/lib/buscador-precios.ts`) y proponerla como opciones de línea. Aún no hecha.

## 2026-12-07 (noche) — Decisión del dueño: se quita la relectura con IA al aprobar (sin commit, sin desplegar)
- «Firmar y aprobar» / «Solicitar aprobación» ya NO corren la segunda pasada de rojos con IA (decisión CA 1-oct-2026 revertida por el dueño: repetía la comparación y costaba ~1 min por opción). En `construirResultadoTecnico` un rojo CUMPLE cuenta como `reverificado` siempre; lo rectificado antes sigue valiendo. `segundaPasadaRojosV3` queda solo para el botón manual de PRE-POSTULACIÓN (que ya no debería aparecer).
- El link que sostiene el costo se revisita al aprobar solo si su última lectura tiene más de 3 días (`DIAS_LINK_VIGENTE`) o salió caído/redirige/login. El botón manual de revisitar sigue igual.
- Comparador v3: si la ficha/cotización declara un grado AISI y ninguno es el exigido (316 vale por 304), el CUMPLE cae a FALTA_DATO con nota (`aceroDeFichaDistinto`); el prompt suma «ficha manda sobre la web». Caso: Imas 2.1 de 1895 (web 304, ficha 430). Solo el acero; otras contradicciones dependen del prompt.
- Riesgo asumido: un CUMPLE falso de la primera lectura ya no lo ataja una segunda lectura; lo ve quien firma.
- Probado: 351 pruebas del Auditor y `tsc` OK. Sin verlo en pantalla ni medir tiempos reales.

## 2026-12-07 — 1434-38-LE26 (negocio 1895): envío a aprobación y tiempos
- En aprobación (no aprobadas): línea 1 Maigas (op. 1350, 81 s), 2.2 Big Cook (1356, 54 s), 2.3 kit (1353, 94 s).
- 2.1 Imas (1351) rechazada en la pasada final tras 81 s: FALTA_DATO ítem 1 (calidad del acero; su ficha dice AISI 430 y se pide 304). Pendiente decidir: Airgreen (cumple, sin precio publicado), Imas o Versatile.
- Esos tiempos son con el código ANTERIOR: producción respondía «Acción desconocida: unir_pieza», o sea no tenía el commit 04129f4c (que trae el cambio de velocidad de abajo). Falta desplegar y volver a medir.

## 2026-12-07 (tarde) — «Firmar y aprobar» / «Solicitar aprobación» tardaban demasiado (sin desplegar)
- Medido en producción (1895): armar el panel tarda 0,2–3,7 s; NO es lo lento. Lo lento es la pasada final: visitar el link con navegador + releerlo con la IA, y después la segunda pasada de rojos con otra llamada a la IA, una tras otra.
- Cambios en `solicitarAprobacion`: la revisita del link y la segunda pasada de rojos corren **en paralelo**; y `revisitarLinkDeOpcion` **no vuelve a llamar a la IA si el texto de la página es idéntico** (mismo hash) a la captura anterior del respaldo (el precio no pudo cambiar). Reglas de aprobación intactas.
- Pendiente: si sigue lenta, mirar cuánto tarda la visita con navegador y si la segunda pasada puede hacerse al firmar (en segundo plano) en vez de al aprobar. Sin medir el tiempo real antes/después en producción.

## 2026-12-07 — Arreglos de los errores 1, 2, 3, 5, 6 y 7 de abajo (código y tests listos; sin commit, sin desplegar, sin ver en navegador)
- **1 (PDF como link):** `agregarLinkALinea` detecta `esLinkDeArchivo` (PDF/imagen), lo valida (`comprobarArchivoPublico`) y lo suma como FICHA a la opción de la misma tienda (o a la única de la línea); toast «el link era una ficha técnica». «Traer links» deja los archivos al final.
- **2 (ficha no encontrada):** `esEnlaceDeFicha` acepta `?attachment_id=N` con texto de ficha; `buscarFichasEnPagina` ya no devuelve [] cuando falla: lanza «No se pudo abrir la página…».
- **3 (ficha sin modelo):** si la ficha no imprime modelo y el NOMBRE del archivo cita el modelo/SKU de la opción, se acepta; si no, el modal dice «¿Es el mismo producto?» (la ficha no imprime el modelo) en vez de «de otro producto».
- **5 (despacho/instalación):** `esCompromisoDelOferente` → ruta de cierre propia («compromiso nuestro, confírmalo con proveedor o EM»); no se pregunta al proveedor.
- **6 (mensaje al proveedor):** el comparador v3 agrega «¿Nos confirman por escrito que cumple: …?» por cada ❓ del producto que ninguna pregunta cubre (tope 3 por proveedor).
- **7 («lista para firmar» antes de comparar):** la tarjeta exige que exista comparación.
- **4 (partida compuesta) → «conjunto» modelado (decisión del dueño, 7-dic):** en la tarjeta de la opción principal, «Suma la pieza a esta opción» (`unirOpcionComoPieza`, acción `unir_pieza`): el costo neto de la pieza se suma como complemento (clave `o:<id>`, en la base de IVA de la principal) y la opción de la pieza queda descartada con motivo; «quitar» el complemento la devuelve como opción propia. Así costo verificado, Resumen, margen, firma y anexos usan lo que ya existía. Límite: los requisitos técnicos que solo cubría la pieza quedan en «falta dato» en la principal (se confirman a mano / EM). Sin test automático (usa la base) y sin ver en navegador; falta probarlo en 1434-38-LE26 línea 2.3 (mueble #1353 + carro #1354 + cilindro #1355).
- Tests: `auditor-ficha-link.test.mts` (nuevo); se actualizó la expectativa de preguntas en `auditor-comparador-v3.test.mts`. Suite completa 2342 verde, `tsc` limpio.

## 2026-12-04 — Auditor de 1434-38-LE26 (negocio 1895) recorrido hasta «Firmar»; errores vistos en producción (arreglados el 7-dic salvo el 4)
**Hecho (pedido del dueño):** «Traer 8 links del costeo», comparación de las 4 partidas y ficha PDF del Hyundai (la de la página de RAC) subida y recomparada. No se firmó, aprobó ni confirmó ningún requisito. Anexos económico y técnico siguen con candado (0 de 4 aprobadas).
**Falta dato:** L1 Hyundai 4/8 (descongelamiento automático, ruedas regulables, 50 Hz, despacho/instalación); L1 Maigas 7/8 (solo despacho/instalación); 2.1 fondo/altura, respaldo y repisa, patas; 2.2 altura y patas; 2.3 sin revisar el detalle.
**Errores:**
1. Un link del costeo que es la ficha PDF crea una opción fantasma «Producto sin identificar» (opción 1349) en vez de quedar como ficha del producto.
2. «Buscar ficha en la página del link» responde que no hay ficha aunque la página de RAC la enlaza (la propia comparación lo dice). `buscarFichasEnPagina` devuelve [] también cuando falla; causa sin confirmar.
3. La ficha correcta se rechazó como «de otro producto» (HYUNDAI vs HYUNDAI HY1200RV): el PDF no imprime el modelo.
4. Partida compuesta (2.3: mueble + carro + cilindro, un link por pieza): quedan como 3 alternativas; muestra el cilindro $1.672 como «la más barata» (−99 %) y el costo total del Resumen sale $4.245.496 vs $4.321.110 del costeo.
5. «Incluye despacho, instalación y puesta en marcha» se compara como especificación del producto: queda «falta dato» inadmisible en toda opción.
6. El mensaje al proveedor omite requisitos pendientes (RAC: solo pregunta 220 V/50 Hz con 4 pendientes).
7. Antes de comparar, la tarjeta dice «Nada: lista para firmar» y abajo «Aún no se puede firmar: falta comparar».

## 2026-11-04 (tarde) — «Cotizado» ya no muestra las opciones que solo traen ficha técnica (1057922-28-LP26)
Dueño, con captura: «las fichas me las muestra en Cotizado… se mezcla información». Decisión (elegida entre dos): **solo en «Ficha y requisitos»**. `tienePrecio(o)` (cotización/link vigente, precio leído, costo verificado o precio a mano): «Cotizado» muestra solo esas tarjetas y su contador cuenta solo esas; si no hay ninguna, un aviso con el número de productos con ficha y enlace a la pestaña. En «Ficha y requisitos», cada opción sin precio dice «Sin cotización todavía…» con «Ingresar precio a mano» y «Descartar» (con precio pasa a «Cotizado», donde se firma). El PDF (vista 'todo') sigue mostrando todas. **Sin ver en navegador:** mientras se hacía, el equipo descartó la YXZ-E-4L («no va») y borró la YA-PS07, así que la línea quedó sin opciones. tsc limpio.

## 2026-11-04 — QA de fichas en el AUDITOR del negocio (no Compras) con 31 fichas: varias por ítem, línea equivocada, «cuál cumple más» (negocio 296 = 1191688-50-LE26; sin desplegar, sin ver en navegador)
Misma batería de Compras (`scripts/scratch/fichas-prueba-1191688/`, scripts `_aud_subir.mts` / `_aud_chequear.mts` / `_aud_limpiar.mts`), pero con el flujo del Auditor: la ficha entra a la caja «Fichas técnicas» (documentos_cache) y se agrega a la LÍNEA elegida a mano con `agregarFichaAOpcion` (el Auditor NO rutea solo como Compras). Todo lo creado se borró (opciones, lecturas, documentos).
- **Varias fichas por ítem YA funcionaba:** cada modelo distinto crea su propia opción en la línea (calzado 3, parka 2, lentes 2…), el mismo modelo en otra ficha se suma a la misma opción (sin duplicar) y `verificarTecnicoDeOpcion` compara la línea entera en una llamada (6 líneas a la vez, 32-93 s). 42 de 42 subidas correctas aceptadas.
- **Hueco encontrado y arreglado:** subida a la línea equivocada se aceptaba sin avisar (un televisor quedó como opción de «Guantes anticorte», una orilladora en «Arnés», guantes de nitrilo en «Pigmentados»). Ahora `fichaNoEsDeLaLinea` (auditor-opciones.ts): palabras primero (`puntuar` ≥ 0,5), si no alcanzan decide la IA (`sugerirLineas`); si no es de la línea devuelve `estado: 'linea_distinta'` con la línea correcta sugerida y la pantalla muestra «La ficha no parece de esta línea» con «Pasarla a …» o «Sí es de esta línea: usarla igual» (`forzar`). Sin IA disponible NO bloquea. Solo corre al subir a una línea, no a una opción. Test: `auditor-ficha-linea.test.mts`.
- **Faltaba el resumen «cuál ficha cumple más»** (solo existía en Compras): nuevo `auditor-ranking-fichas.ts` (+ test) y `RankingOpcionesAuditor.tsx` sobre las pestañas de la línea cuando hay 2+ opciones con ficha: orden por % de requisitos cumplidos, «La ficha que más cumple» / «Empatan», barra, fichas de cada opción y «sin comparar todavía».
- **Límites:** subir ~46 fichas a la vez desde un script llena la cola del pool de la BD («Queue limit reached», 17 fallas); la pantalla las sube de a una, así que ahí no se da. Una cotización con precios subida como ficha de su mismo producto se acepta como respaldo técnico (no se distingue). Ficha sin marca/modelo: error claro («crea la opción a mano»).

## 2026-11-03 (tarde) — Lista de líneas sin precio cuando no se había comparado (607-84-LE26; sin desplegar, sin ver en navegador)
«Sin comparar» y «Ninguna cumple todavía» no mostraban monto: no se sabía si la línea tenía cotización. `estadoDeLinea` (AuditorOpcionesPanel.tsx) ahora dice
«Cotizada · sin comparar» / «Cotizada · ninguna cumple» y muestra el menor precio cotizado (neto verificado, o lo que dice el documento). tsc limpio.

## 2026-11-03 (tarde) — «Releer» le quitaba el precio a las líneas (607-84-LE26; sin desplegar)
**Síntoma:** línea con «Cotizado 1» pero sin monto («La opción no tiene respaldo con precio legible», estado Tanteo).
**Causa:** al releer un PDF el modelo reescribe nombre/marca/código («Astil para McLeod» → «Astil Para McLeod Council Tool», marca «Coucil Tool (sic…)», «FFSHOSS38 FSS» → «FFSHOSS3»).
`emparejarProductoReleido` no los reconocía → respaldo viejo sin vigencia (opciones 815 y 817 sin precio) y opciones duplicadas (825, 826).
**Arreglos (core):** (1) `emparejarProductoReleido` cae a «mismo código ≥5 caracteres (igual o uno dentro del otro) + mismo precio»; (2) `coincidenciaIdentidad` compara la marca sin
lo que va entre paréntesis y da «coincide» si el código del proveedor es igual (≥5) y los modelos no chocan (antes: «el respaldo es de otro producto»); (3) `sugerirLineas` numera las líneas
1..N para la IA: con 2 grupos el «item» se repite (1.3 y 2.3) y el astil McLeod cayó en la manguera verde (2.3); también arregla compras-fichas.ts.
**Datos:** respaldos 1032/1033 devueltos a 815/817 (formalizada), 825/826 descartadas. Tests 1704, tsc limpio.

## 2026-11-03 — Repuesto/mango se mezclaba con la herramienta (607-84-LE26, negocio 1630; sin desplegar)
Start Fire cotizó «Rastrillo McLeod forestal» y el emparejador lo puso en «MANGO DE REEMPLAZO PARA RASTRILLO MCLEOD» (empate de palabras; ganó el primero).
**Regla** (`puntuar`, auditor-opciones-core.ts): si solo UNO de producto/línea es pieza (mango, astil, repuesto, reemplazo, recambio; en las 2 primeras
palabras, o reemplazo/repuesto en cualquier parte) → −0,5. Test con el caso. Suite 1701/1701, tsc limpio. Dato: opción 823 movida a la línea 10 (`moverOpcionALinea`).
**Pendiente (ambiguo, no tocado):** astil 69089 «para Pala Forestal» (38'') está en la línea 6 (mango pala de combinación, 42''); probable línea 5 (pala de combate).
«Pala incendio forestal» de Start Fire (opción 824) está en «Pala de combinación – Combi Tool». Manguera ZYFIRE 1.5'' (15 u.) cubre solo la línea verde (5 u.).

## 2026-11-02 — «Asignar a la línea» no hacía nada (1090-17-LE26, negocio 1629; sin desplegar)
Dos productos distintos de una misma captura sin marca ni modelo («Azadón con mango de 2 LBS» $11.320 y «2 1/2 LBS» $11.490) se tomaban por la MISMA opción (mismo proveedor + marca vacía), y como el documento ya respaldaba esa opción, `crearOpcionDesdeProducto` devolvía la existente sin crear respaldo: el segundo seguía en «Productos sin línea». Arreglo en `auditor-opciones.ts`: una opción que ya respalda otro producto del mismo documento no cuenta como «la misma». Pendiente: tras desplegar, volver a asignar ese producto a la línea 2. Revisado después: los precios del PDF 86884 están bien (cantidad × unitario = total de cada ítem); la lista «La misma cotización también trae» mostraba total ÷ cantidad de la línea del azadón (90), por eso no coincidía, y ofrecía como complemento productos que ya son la opción de otra línea (un clic habría inflado el costo del azadón). Ahora esa lista excluye los productos que ya tienen línea propia (`conLineaPropia`). Pendiente de decisión del equipo: pala jardinera → línea 8 (confianza media, el PDF no dice «punta cuadrada» ni «mango corto»).

### 2026-11-02 (más tarde) — El PDF 86884 SÍ decía el IVA y el sistema no lo vio
Pie del PDF: SubTotal 7.370.158 + Impuesto 1.400.330 = Total 8.770.488 (suma de las 11 líneas = subtotal, impuesto = 19%): precios NETOS. La regla 3b (`ivaPorTotalesDelDocumento`) no disparaba porque el documento dice «Impuesto» (no «IVA») y la extracción trae las cifras ANTES de sus rótulos; por eso las líneas decían «no se puede comparar: no dice si el precio lleva IVA». Se agregó un respaldo sin rótulos: tres cifras del texto que cuadran solas (neto + 19% = total, ±$2). Probado con el texto real de la extracción 769 y con test; las líneas del PDF recién cambian al releer o recalcular. Contexto: el PDF es de Cobronce (RUT 81761200-8; el Lector lo guardó como «Schumy Rodriguez Ltda.»), el WhatsApp es del vendedor José Ignacio y completa lo que faltaba (azadón con mango 2 LBS ×90, escobas ×170, rastrillos Mcleod ×145; «2 1/2 LBS» no trae cantidad y «todos valores + IVA»). Duda abierta: ¿«Schumy Rodriguez Ltda.» es el vendedor o el cliente? Aparece junto a Fecha Doc.

## 2026-10-30 — Corte automático de Word con anexos pegados (sin desplegar, sin probar en vivo)
Aprendido de lo que el equipo ya hace: 67 cortes a mano en 45 licitaciones, casi todos .docx en Anexos Oferente. Calibración: el detector vio ≥2 anexos en los 40 .docx separados por el equipo (0 falsos negativos); entre ~120 docx no separados dio 32 «positivos», casi todos paquetes reales; los de un solo anexo («Anexo_N°4.docx») se excluyen por nombre. `anexos-separar-auto.ts`: `sincronizar` lo lanza en segundo plano; corta solo Word (.doc/.docx), una vez por documento (revisa actividad `anexo_separado` y evento `ANEXOS_SEPARADOS_AUTO`), original intacto, aviso en historial, y re-sincroniza para crear las casillas. **Pendiente:** probarlo en vivo en un negocio (la prueba contra la BD fue bloqueada por permisos), decidir si se muestra el aviso en el Auditor.

## 2026-10-30 — Anexos sueltos en «Anexos Oferente» ya tienen casilla (1090-17-LE26)
Los 10 `Anexo_N°X.pdf` quedaban en Anexos Oferente y la pre-postulación mostraba solo el N°1 (había que arrastrarlos a mano). `esArchivoDeAnexoSuelto`/`nombresDeArchivosConCasilla` (checklist-comercial.ts): un archivo llamado «Anexo/Formulario/Formato N°X» en Anexos Oferente genera su casilla; los paquetes apilados (otro nombre) no. Neg 1629: 9 casillas nuevas. **Pendiente (propuesto, sin hacer):** detectar paquetes y cortarlos solos avisando.

## 2026-10-30 — El checklist del Auditor conservaba casillas del análisis anterior (1090-17-LE26)
Re-analizar solo agregaba casillas y quitaba las de líneas inexistentes; las exigencias que el análisis nuevo ya no trae seguían (42 casillas, 9 viejas). `sincronizar` (comercial/route.ts) ahora llama a `podarFilasObsoletas`: borra casillas de origen viabilidad, sin línea y **vírgenes** que ya no están en el análisis vigente. Nunca toca trabajo cargado. Aplicado al neg 1629: 42 → 33. Sin test nuevo; sin desplegar.

## 2026-10-30 — Costo neto 14 veces menor: el precio del set se dividía por sus piezas (2446-307-LE26, Makita D-71956)
**Causa (BD del VPS, solo lectura):** la página decía «$17.990 IVA incluido» y el Lector lo leyó bien, pero anotó `unidades_por_empaque = 14`
(las 14 brocas del set). `precioNetoUnitario` dividió: 17.990 ÷ 1,19 ÷ 14 = $1.080 (debía ser $15.118, lo costeado) y la tarjeta mostraba «-92,9 %».
**Regla:** un set/kit/juego/surtido/estuche es UNA unidad; sus piezas no son «unidades por empaque». Solo se divide si el texto habla de varios
(«caja de 6 sets», «caja/bulto/display/cartón/docena»). **Arreglo:** `unidadesPorEmpaqueValidas` (`auditor-opciones-core.ts`) al normalizar; el prompt del
Lector lo dice; cuando SÍ se divide aparece una alerta V2 amarilla («se dividió por N»); la alerta «parece empaque» no sale si la línea pide un set.
La opción ya guardada se corrige sola (se recalcula desde la extracción). **Verificado:** test con el caso real + variantes, suite 1664/1664.
**Medido:** 7 de 53 respaldos con factor eran sets (negocios 1522: opciones 735-737; 1561: 722-723; 1243: 680 queda dividida por decir «caja»).
**Segunda pasada (mismo día):** si la línea pide el empaque entero («Caja de 100 un de tornillo» L31, «Pack 10 unidades» L21) tampoco se divide
(`factorSegunLinea`; el tornillo habría salido $87 en vez de $8.657). Se usa en la verificación, el emparejado y la columna de factor de OBUMA.
**Verificado con las 28 opciones reales del 1522** (código nuevo contra la BD, `scripts/scratch/_qa_2446_neto_nuevo.mts`): todas calzan con lo costeado;
solo L32 y L33 (perfiles) quedan +10 % sobre el costeo, diferencia real de precio. Suite 1665/1665, tsc limpio.
**Cotizaciones (el 1522 solo tiene links; se auditaron las 271 subidas de todos los negocios, código nuevo contra la BD, solo lectura):**
- *Cantidad leída como empaque:* PC Factory (ext 472, neg 1376) 5 notebooks a $909.655 salían a $181.931 (÷5); Locker Plus (ext 473, neg 1515) ÷100/÷20. Regla: «unidades por empaque» solo vale si el documento describe un empaque (contenido o unidad de precio con caja/pack/set…); si no, es la cantidad de la fila. Factores dudosos 5 → 0.
- *Código leído como precio:* Locker Plus tomó `10304040004` (código DEF-61A) como $10.304 millones. Un número ≥ 1.000 millones o igual al SKU/EAN no es precio; con un total de línea a la vista el unitario es el que lo divide exacto (52.990 con 7 % → 49.281; 100 × 49.281 = 4.928.100).
- *IVA por totales (3b) fallaba en 12 documentos con pie que cuadra:* tomaba solo la primera coincidencia («Total Neto 100» de encabezado, «Total» pegado a otra frase, separador «‖»). Ahora prueba todas y vale el trío que cuadra. Documentos con IVA no declarado 34 → 30.
- *Sin tocar:* Play Plaza (neg 1373, ext 392/393) trae «Valores INCLUYEN IVA» y el pie en formato inglés (92,352,883) y sigue «no declarado» (conservador); su «Juego Modular 47» viene con el número corrupto en el PDF («15,294,11», real ≈ 15.294.112) y el Lector lo marcó ambiguo: queda bloqueado hasta confirmarlo.
Suite 1668/1668, tsc limpio.
**Fichas técnicas / comparador (2446-307-LE26, 25 de 28 opciones comparadas; los CUMPLE de la BD están todos sustentados con cita de la página):**
- *Exigencias que solo estaban en el nombre:* el informe de viabilidad dejó `caracteristicas` vacías en L2 («14 piezas… brocas de 5; 6; 7 y 8 mm × 110 mm»), L6 («120 piezas») y L37 («rendimiento de 9,7 m² por capa»), y sin la medida en «Brocha multiuso 2"», «Prensa 8"», «Esmeril 9"», disco «g 120»: la pantalla decía «las bases no traen exigencias» y nada se comparaba. `exigenciasDelNombre` (`auditor-tecnico-core.ts`) agrega como requisito cada tramo del nombre con una cifra que ninguna característica cubre (el 1 suelto no cuenta); fuente «Descripción de la línea en las bases». Solo en `requisitosDeLinea` y `contarRequisitosPorLinea` (Auditor): Checklist y anexos no cambian.
- **Efecto colateral:** 99 de 515 comparaciones guardadas (19 %: 31 POSTULADAS, 29 ADJUDICADAS, 15 VISADO, 9 PERDIDAS, 15 DESCARTADAS) ganan un requisito y la pantalla las mostrará «comparación desactualizada» hasta recomparar la línea (gasta IA). No se recompararon.
- *CUMPLE con dato vacío:* si la cita está verificada en el documento, el dato ofertado es esa cita (pistola calafatera #749); antes la ficha propia salía con la casilla en blanco.
- Suite 1669/1669, tsc limpio.
**Visto en licitank.cl (30-oct, Chrome, solo lectura):** L1.2 Cotización $15.118 = Costeo, «Igual al costeo» (antes $1.080 / −92,9 %); L1.31 $8.657 = Costeo (la caja de 100 ya no se divide); «Comparar» pasó de 25 a 19 de 44 y quedan «Sin comparar» justo las 9 líneas previstas (1.2, 1.6, 1.13, 1.18, 1.19, 1.21, 1.31, 1.37, 1.40); la L1.2 ya no dice «Sin requisitos técnicos». Los 28 netos de la lista calzan con lo costeado.
**Intento de recomparar (30-oct, «Comparar las 9 líneas pendientes»):** falló con «429 … account org-… is suspended due to insufficient balance» = la cuenta del proveedor de IA del Auditor (Kimi, ver memoria personal) está sin saldo. No se comparó nada ni cambió ningún dato; hay que recargar saldo y repetirlo.
**Pendiente:** recomparar esas 9 líneas del 1522 (bloqueado por saldo de IA); decidir si «Valores INCLUYEN IVA» al pie basta como declaración de IVA (Play Plaza); el informe de viabilidad de 2446-307-LE26 pone las 44 líneas bajo «L1» (se resuelve por nombre).

## 2026-10-30 (tarde) — Lectura de links «sea cual sea la página»: medido sobre los 418 links guardados
**Medido (BD del VPS, solo lectura):** 362 links traen precio declarado por la tienda (JSON-LD/META): la IA coincide en 333 (92 %). 17 sin precio, 1 listado.
**Causas reales (por clase, no por sitio):** (1) *texto cortado antes del precio*: la captura se cortaba a 14.000 caracteres desde el principio y el menú de navegación se comía el precio (sdmed.cl, aguaclima.cl); (2) *dos precios* (transferencia vs «otros medios»/tarjeta): la IA elegía uno u otro sin criterio (prido, pcfactory, opencluster-tech: transferencia −5 %; spdigital: otros medios); (3) *variantes* (homerdesign: 5 ofertas en sus datos, se leyó una sin avisar); (4) *tiendas que no publican precio* (redstihl, simtech, comercialvr: «Añadir al cotizador», META 0) — la IA acierta al no inventar, pero el mensaje decía «no se encontró un precio legible».
**Arreglo:** `recortarCuerpo` (`auditor-compras-captura.ts`) parte el texto desde el h1 del producto y agrega las líneas con precio del resto de la página, rotuladas; `preciosEstructuradosDeLaPagina` + alerta V4 amarilla cuando la IA leyó otro precio que el que la tienda declara (acepta el declarado ×1,19: enertik y maquipan publican NETO en sus datos; y miles tipo «29.99»); mensaje propio para tienda sin precio publicado (`agregarLinkALinea`). Con datos reales la alerta salta en 10 de 362 (2,8 %), todas ambigüedades reales. Suite 1673/1673, tsc limpio.
**Pendiente / decisión del dueño:** qué precio rige cuando la tienda da dos (transferencia vs otros medios): hoy lo decide la IA y es inconsistente; las 8 páginas afectadas solo quedan avisadas. Capturas viejas ya guardadas no se recortan de nuevo (hay que volver a visitar el link). No se probó la captura nueva contra una página en vivo. Recomparar las 9 líneas del 1522 sigue bloqueado por saldo de IA (el dueño dice que la cuenta tiene saldo: confirmar qué clave usa producción).

## 2026-10-29 (tarde) — 2827-102-LE26 L2: «Técnico sin comparar» aunque estaba aprobada (la viabilidad copió los requisitos de L1 a L2)
**Causa (BD del VPS, solo lectura):** la opción 676 (Luster 780E, L2) se comparó el 28-oct con 11 requisitos (los de EETT_B_Manual: 12 V, 20 Ah, 50 L…). El re-análisis de viabilidad del 28-oct 18:01 dejó `productos.items` con L1 y L2 **idénticos** (los mismos 19 requisitos de la barredora industrial del TDR; ambos con la cita del TDR; el informe mismo avisa `conteo_cruzado.cuadra=false`). `armarPanelAuditor` compara filas guardadas vs requisitos del ítem (11 ≠ 19) y por diseño oculta la comparación: «Comparación desactualizada» → «Sin comparar», paso 2 del Auditor «1 de 2». La aprobación y la firma siguen intactas. Mismo origen que el costeo del 29-oct: las dos líneas se llaman «Barredora de suelos».
**Pendiente (no tocado):** corregir la viabilidad — que el ítem de la línea 2 lleve los requisitos de EETT_B_Manual.docx (documento «especificaciones» que el propio mapa del informe lista con 1 ítem) — y recién ahí «Comparar la línea pendiente». Re-analizar a ciegas puede repetir el error. Pre-postulación sigue bloqueando económico/técnico por: 1 causal de inadmisibilidad (19 de 20) y «Revisar compromisos» (0 de 0): los cierra el equipo.

## 2026-10-29 — Nuestra ficha técnica llevaba notas internas del comparador (2827-102-LE26 L1)
Caso real: ficha L1 de 2827-102-LE26 (barredora, opción 678): «hasta 5 horas (texto) / hasta 6 horas (ficha);
bases exigen 6 a 8 h», «hidrolavadora integrada; largo de manguera no indicado» iban al documento que se
presenta. `datoParaPresentar` (`auditor-ficha-propia-core.ts`) solo quitaba tramos con «;» y no veía el
participio («no indicado»), las notas entre paréntesis ni las de tras una coma; además cortaba al medio
un paréntesis con «;» adentro y en «…; dato contradictorio, confirmar» dejaba la nota y botaba el dato.
**Regla / decisión:** dos lecturas de fuentes distintas («(texto) / (ficha)») o un dato marcado
contradictorio/ambiguo → casilla VACÍA (la pantalla ya cuenta «sin completar»); nunca se elige una. Nota
entre paréntesis, tras coma o en lista hasta el fin del tramo → se quita; «confirmado»/«cumple» pegados
al dato también. Lo que es dato se queda aunque diga «no» («(no melanina)», «requiere 1 batería»).
**Verificado:** los 2.292 datos ofertados reales del comparador (BD del VPS, solo lectura), viejo vs nuevo:
cambian 156 de 1.928 distintos, revisados uno a uno; 13 quedan vacíos (contradictorios, dos fuentes,
o eran solo nota). Ficha L1 rearmada sin guardar: limpia, «Autonomía» vacía (1 sin completar). Suite
1642/1642, tsc limpio.
**Pendiente:** la FICHA_TECNICA_2827-102-LE26_L1.docx guardada (doc 31074) sigue con las notas: generarla
de nuevo una vez desplegado. «Autonomía» de esa barredora la decide el equipo: el texto dice 5 h, la ficha
6 h y las bases piden 6 a 8 h (el requisito se cerró a mano como cumple). Otras fichas ya generadas con
el filtro viejo pueden traer notas igual: no se revisaron en la BD.

## 2026-10-28 — Bloque Comercial sin casilla de plazo de entrega (2736-44-LE26, negocio 1525)
**Causa (BD del VPS, solo lectura):** la casilla «Plazo de entrega ofertado» (`comercial:plazo_entrega`) solo se creaba si el
informe de viabilidad traía rango (`plazos.plazo_entrega.min/max`) o un criterio de plazo. En 2736-44-LE26 la IA dejó min/max vacíos
y no hay criterios, así que el bloque Comercial solo tenía el precio. Afectaba a 81 negocios con checklist (1 en ANEXOS, 5
ASIGNADO, 1 EN_PROCESO, 2 POSTULADA, el resto cerrados/descartados). **Regla (dueño):** toda licitación debe dejar poner el plazo.
**Arreglo (`generarItemsDesdeViabilidad`):** la casilla se crea siempre; sin rango va como `COMPROMISO_EJECUCION` con la nota
«revisar en las bases» y no bloquea ningún valor (el cruce contra el máximo sigue solo cuando hay rango). Tests 1622/1622, tsc ok.
**Pendiente:** los negocios ya armados la reciben al pulsar «Resincronizar» en el Checklist (o al re-analizar la viabilidad /
guardar costeo); no se corrió un relleno masivo. En el 1525 se insertó a mano SOLO esa fila (id 36829, sin resincronizar
todo para no mover nada más de un negocio adjudicado). Si el Auditor está congelado (ya postulado), solo admin puede resincronizar.
Ojo: la casilla nueva queda «por aprobar» y el anexo económico espera a que se vise.

## 2026-10-28 — «Traer links del costeo» se quedaba pegado (3712-74-LP26, negocio 1511: 30 de 39 links)
**Causa (medida contra la BD del VPS, solo lectura):** los 39 ítems tienen link1; el Auditor tenía 30. Los ítems 22 y 26 son
MercadoLibre: la página que ve el sistema es «¡Hola! Para continuar, ingresa a tu cuenta» (`/gz/account-verification`) y se
clasificaba «redirige» porque el texto venía partido en dos líneas. Los ítems 33–39 NUNCA se visitaron: la cola del navegador va de a
uno y el 33 (vendomarket.cl) colgaba la visita sin fin (los timeouts de `goto` no cubren leer el texto ni la foto; medido: >280 s), así
que los reintentos de 13:49 y 13:51 hicieron 22, 26 y se quedaron ahí. **Arreglo general (`auditor-compras-captura.ts`):** tope de 60 s
por visita con navegador (si no responde, se lee con fetch) y cierre del navegador que no espera a una página colgada (mata el proceso
a los 5 s); el fetch reintenta con UA genérico «Mozilla/5.0» si la tienda corta la conexión al UA de Chrome (vendomarket: con el UA de
Chrome `UND_ERR_SOCKET`, con el genérico 200); «ingresa a tu cuenta» partido en líneas ya cuenta como `login`. **Verificado:**
vendomarket ahora vuelve en ~75 s «activo» con el título del producto; agrosystems 17 s. **Regla:** MercadoLibre no se puede leer
(pide cuenta) ni se intenta saltar: esos ítems (22, 26, 35) van con cotización, captura o ficha. **Pendiente:** desplegar y pulsar
«Traer 9 links del costeo» en el 1511 (no se hizo desde aquí: crea opciones y gasta IA).

## 2026-10-28 — Ficha pegada como texto y complementos: obligatoria una CAPTURA de dónde salió el dato
**Regla (dueño):** quien pega especificaciones como texto (o sube una ficha `.txt`) adjunta una imagen de dónde las copió, y quien
complementa un requisito sube una imagen de dónde sacó ese complemento: así se corrobora que la fuente es fiable. **Qué se hizo:**
«Pegar el texto de la ficha» exige la captura (adjuntar o Ctrl+V en el cuadro; miniatura; `CapturaOrigen`); la ruta `agregar_ficha`
rechaza un `.txt` sin captura (400) salvo al mover una ficha ya en uso, y guarda el vínculo como evento `origen_ficha_texto`
(opcion_id 0, `{ficha, imagen, por}`; sin migración; `origenesFichaTexto`/`registrarOrigenFichaTexto` en `auditor-opciones.ts`). La
captura se ve con «captura de origen» en «Comparado con» y en la tarjeta de la pestaña Fichas técnicas (`RespaldoDTO.origenImagen`).
«Complementar» exige al menos una imagen PNG/JPG/WEBP (se pueden sumar otros archivos); `agregarRespaldoCelda` ya no acepta la nota
sola (la regla del 26-oct que la permitía quedó retirada); las notas ya guardadas se siguen viendo. **Verificado:** tsc, 1618 tests,
sin errores de hooks. **NO visto en el navegador** (el dev server de otra sesión pide login). Las fichas de texto anteriores no tienen captura.

## 2026-10-28 — QA «¿la ficha que subí se lee y se compara?» (3712-74-LP26 L1.1, KRAFTER KRD3500EA-M, opción 635)
**Lo que pasaba de verdad:** la ficha `4471000004500.pdf` SÍ se leyó (extracción 608) y SÍ se comparó sola: la línea pasó de
2 a 5 de 10 cumplen (potencia máx., voltaje, refrigeración salieron de la ficha). Lo que queda es real: la ficha dice
«Partida eléctrica» (las bases piden manual → NO CUMPLE) y no trae amperaje, fase, capacidad de estanque ni tipo de uso.
**Fallas encontradas:** (1) la pantalla no decía que la ficha se había leído/comparado (solo un aviso que desaparece);
(2) el selector «¿Para qué línea u opción es?» de Documentos › Fichas técnicas parecía pedir asignar la ficha ya subida, pero
es solo para subir una nueva; (3) la comparación se pagó DOS veces (verificaciones 875 y 876, 4 s aparte): el navegador
reintenta ante «Failed to fetch»/504 y el servidor seguía con la primera (aquí probablemente por la recompilación del `next dev`
mientras se editaba; en producción lo haría un 504 del proxy).
**Arreglo:** `EstadoFicha` (pestaña Ficha y requisitos + tarjeta de la ficha en Documentos): «Comparando…», «Leída y comparada ·
X de Y cumplen · fecha», o «Leída · falta compararla» con botón Comparar (solo esa opción). Ojo: `cargadoAt` del respaldo llega
en ISO UTC y `tecnico.corridoAt` en hora de Chile: se comparan como fechas. El selector dice «Subir una ficha nueva a» y parte
con la línea abierta en «3 · Líneas» (su única opción abierta; sin opciones, «nueva opción»; con varias no adivina). En el
servidor, `verificarTecnicoDeOpcion` junta llamadas iguales en curso (misma línea, o misma opción con `solo`): la segunda espera
la primera en vez de llamar otra vez a la IA (en memoria del proceso).
**Verificado:** BD del VPS (solo lectura, `scripts/scratch/_qa_ficha_1511*.mjs`); en Chrome con el 1511 L1.1 (estado
«Leída y comparada · 5 de 10», selector preelegido en KRAFTER); tsc. **No probado:** subir una ficha nueva de punta a punta
ni el «Comparar» del estado (gasta IA).

## 2026-10-28 — Auditor ordenado para licitaciones con muchas líneas: resumen plegado + líneas en lista con pestañas
**Pedido del dueño** (visto en 3712-74-LP26, negocio 1511, 39 líneas): «el resumen no puede ser así, imagínate 100 ítems»
y al pinchar una línea «se abre un montón de cosas». **Qué se hizo (solo pantalla, `AuditorOpcionesPanel.tsx`):**
- **2 · Resumen de la licitación**: arriba quedan siempre los totales (costo total, presupuesto, queda, aviso) y la tabla por
  línea se despliega con «Ver el detalle por línea»; abierta, se recorre en su propio cuadro de 440 px con encabezado fijo.
  Clic en una fila elige esa línea abajo. Los emojis 🔴🟡✅ del aviso pasaron a punto de color.
- **3 · Líneas**: lista a la izquierda (número, nombre, estado con punto y el mejor costo; buscador con más de 8 líneas) y la
  línea elegida a la derecha con encabezado (cantidad, costeo, estado, opciones, ‹ ›) y pestañas **Cotizado** (tarjeta de cada
  opción: precio vs costeo, qué falta, respaldo, firmar) · **Ficha y requisitos** (la ficha o la página del link de cada opción
  con subir/pegar/buscar ficha, y la tabla de requisitos con su panel) · **Detalle avanzado** (la tabla de siempre).
  `CuadroLinea`/`CuadroTecnico` reciben `vista`; `'todo'` es el PDF («PDF» del Auditor sigue imprimiendo todas las líneas
  apiladas con todo). La tarjeta de opción se apila según el ancho del panel (`@container`), no de la pantalla.
**Verificado:** en Chrome con el 1511 (líneas 1.2 y 1.4, las tres pestañas, resumen abierto y salto desde una fila); tsc
sin errores; lint igual que antes. **No probado:** el botón PDF, modo oscuro (el panel no tiene variantes `dark:`), pantalla
de celular.

## 2026-10-28 — «Traer desde Documentos» en Pre-postulación › Anexos a generar
Caso real: 4022-19-LE26 (negocio 1568). Consuelo hizo los anexos fuera de la app (firma a puño y letra) y subió
`ANEXO N° 1..5.pdf` + `FICHA TECNICA.pdf` a Documentos; ninguno quedó en una casilla y Postulación salía vacía. El
camino inverso («Enviar al Auditor» en Documentos) existía pero no se usó.
**Qué se hizo:** botón «Traer desde Documentos» en cada fila tipo documento (no pide empresa) + aviso «N archivos en
Documentos no están en ninguna casilla» con «Repartir en las casillas» (`TraerDocumentosModal.tsx`, lógica pura en
`anexos-traer.ts`). Enlaza con la misma acción `CARGAR` (no vuelve a subir): queda «Por aprobar» y el equipo aprueba.
Un archivo sin punto (el Anexo 5, la ficha) se elige como «Punto nuevo» → `POST comercial {accion:'agregar'}` (ahora
devuelve `itemId`) y llega a Postulación. «Sueltos» = Documentos Propios PDF/Word/Excel sin casilla, fuera de lo que
genera la app (subcarpetas «Anexos Administrativos/Técnicos/Económicos») y de carpetas de cotizaciones, fichas,
experiencia, comprobantes, OC, costeo, actas. `anexos-match`: «Anexo Administrativo 1» / «Anexo Técnico 3» ya leen su
número (antes el tipo en medio lo impedía). La propuesta exige el número o 2 palabras en común (una sola no basta).
**Regla:** postulado = congelado; solo el admin puede enlazar (bypass que ya existía en `congelamiento.ts`). Al resto
el botón le explica por qué no.
**Verificado:** 1608 tests; tsc; modal renderizado con los datos reales del 1568 (reparto 1→34017, 2→34018,
3→35390, 4→34020; 5 y ficha sin punto). NO se probó con clics en el navegador (otra sesión ocupaba el `next dev`) ni
se cargó nada en el 1568.
**Pendiente:** que un admin reparta los archivos del 1568. El 1568 tiene el Anexo 3 repetido («Anexo Técnico 3 -
Oferta Técnica» 35390 y «Oferta Técnica (Anexo 3)» 35365): dedupe sin revisar.

## 2026-10-27 — «Sin requisitos técnicos» en líneas que sí los tienen (4022-19-LE26 L3 y L5): línea renumerada por la viabilidad
**Causa:** la viabilidad se re-analizó (27-oct 17:02) y el informe quedó con UNA línea («L1 — 7 productos»), pero el costeo
seguía con `lineaReal` 1 a 7. El Auditor busca los requisitos por número de línea (`productosCrudosDeLinea(informe, lineaReal)`):
la línea 3 no existía en el informe → 0 requisitos → «Sin requisitos técnicos: las bases no traen exigencias», y la ficha de
texto no se comparaba contra nada. Las líneas que ya tenían una comparación guardada (2, 4, 6, 7) seguían mostrando CUMPLE.
**Arreglo general:** si la línea del costeo no existe en el informe, se busca el producto por NOMBRE en todo el informe
(`productoDeInformePorNombre`, `auditor-tecnico-core.ts`; usado por `requisitosDeLinea` y `contarRequisitosPorLinea`).
Solo vale con nombre EXACTO (sin tildes/mayúsculas/signos) y un único producto: con 0 o 2+ no se adivina. La criticidad se lee
de la línea del informe donde está. **Efecto a vigilar:** una comparación guardada con otra cantidad de requisitos que la actual
se marca «desactualizada» (regla ya existente): el cinturón EQ-27 (L7, 2 requisitos guardados vs 1 hoy) pasó a «sin comparar»
y hay que pulsar «Volver a comparar la línea» (gasta IA; no se hizo). **Pendiente:** comparar L3, L5 y L7 en 4022-19-LE26.

## 2026-10-27 — «Falta confirmar el precio» aunque ya se corrigió el IVA: la moneda venía como frase (4022-19-LE26 L7, EQ-27)
**Causa:** el Lector escribió `moneda = «CLP (inferido del símbolo $ y formato de miles chileno; la página no declara moneda)»`
en vez de `CLP`. El verificador (V3) y `precioNetoUnitario` comparan la moneda con `'CLP'` tal cual, así que bloqueaban el costo
(«el precio está en CLP (…), no en CLP») y el costo neto quedaba vacío. «Corregir precio o IVA…» no lo arreglaba porque no toca la
moneda; la corrección de Alexis sí se aplicó (el costo neto ya era $58.699). **Arreglo general:** `monedaDeTexto`
(`moneda-texto.ts`) saca el código de la frase (el primero que aparece; «pesos», «$», «US$», «dólares», «euros»; una moneda
desconocida se deja como texto para que V3 avise, nunca se supone) y lo usan `normalizarProductos` y `tiposCambioDeLaLectura`
(esta última antes solo reconocía `USD`/`EUR` exactos: una frase «USD (…)» no se convertía). Se aplica al armar el panel con la
lectura ya guardada: no hace falta releer ni gastar IA. **Verificado:** opción 592 real → `verificada`, costo neto $58.699, sin
bloqueos (quedan las alertas V7 y V11, que no bloquean); 1588 tests; tsc. Otros negocios con la misma frase se arreglan solos.

## 2026-10-27 — El Checklist ya no lleva las líneas técnicas (solo Comercial y alertas)
**Decisión del dueño:** lo técnico por línea ya está en el Auditor (compra y técnico, con su firma y aprobación), así que sale
del Checklist del negocio. Quedan el bloque **Comercial** y las **Alertas de cumplimiento**. Se saca TODO lo de las filas
`linea_tecnica`: la pantalla (filas, «Limpiar todas», «PDF de todos los ítems», «Generar nuestra ficha»), el avance, el
estado del bloque, el semáforo (ya no hay causales «bloque técnico sin aprobar» ni «NO CUMPLE sin resolver» salidos de esas
líneas), la bandeja `/aprobaciones` (ya no cuenta ni muestra cumple/no cumple de líneas) y la decisión de generar el anexo
técnico. Regla única: `esLineaTecnica` en `checklist-comercial.ts`, usada por `resumirChecklist` y `estadoDeBloque`.
**Mismo día, 2.ª decisión:** el encabezado del Checklist (avance, «por aprobar», semáforo) cuenta SOLO lo que se ve en esa
pestaña — Comercial, ítems técnicos que no son líneas y TODAS las alertas de cumplimiento —; los **anexos administrativos** (documentos)
se generan y aprueban en **Pre-postulación › Anexos a generar** y ya no entran ahí (función `resumirChecklist`). La nota del encabezado y el
aviso del semáforo lo dicen. En el negocio 1454 pasa de 25 puntos (17 alertas + 6 anexos + 2 comerciales) a 19.
**Lo que NO se tocó:** las filas siguen en `checklist_comercial` (no se borró nada); el bloque Técnico sigue apareciendo,
con su aprobación, solo si el negocio tiene ítems técnicos que no son líneas (documentos de criterios; hay ~500 en la BD).
`FilaLineaTecnica.tsx` y la ruta `comercial/ficha-tecnica` quedaron sin uso desde la pantalla (la ficha se genera desde el
Auditor). `anexos-datos.ts` lee líneas técnicas APROBADAS del checklist: como ya no se aprueban ahí, no le llegan más.
**Verificado:** negocio 1454 con datos reales (15 líneas técnicas: ya no cuentan; bloque técnico = SIN_ITEMS; Comercial sigue
por aprobar; 17 alertas intactas); 1572 tests; tsc. **Pendiente:** verlo en el navegador (pestaña Checklist y /aprobaciones).

## 2026-10-27 — Nuestra ficha técnica sale en WORD (.docx); los anexos, en PDF
**Corrección del dueño (mismo día):** SOLO nuestra ficha técnica va en Word (es lo nuestro que se sube a Mercado
Público); los ANEXOS quedan en PDF, incluida la oferta técnica de un anexo en blanco (`armarFichaPropia(…, 'pdf')`).
Los dos botones de nuestra ficha dan Word: «Generar nuestra ficha técnica» (Auditor) y «Generar nuestra ficha»
(Información Comercial, ruta `comercial/ficha-tecnica`). El dueño desplegó y apretó este último, que seguía en PDF.
**Regla (dueño):** nuestra ficha es Word, no PDF, para que el equipo la edite antes de presentarla. Lo arma
`ficha-tecnica-docx.ts` con la librería `docx` (9.11.0, nueva dependencia: el Docker la instala con `npm ci`), con el
mismo contenido y orden que la versión HTML: tablas de ancho fijo, fotos en fila, encabezado azul de la tabla que se
repite en cada hoja, casilla sin dato en amarillo, un salto de página por ficha, sin marca/modelo ni pie. Nombres
`FICHA_TECNICA_<código>_L<n>.docx` y `ANEXO_<anexo>.docx` en Documentos › Anexos Técnicos. Word no muestra WEBP: la
«Foto para la ficha» acepta solo PNG/JPG y una WEBP del costeo se pasa a PNG con `sharp` (si falla, va sin esa foto).
La ficha antigua del costeo (`comercial/ficha-tecnica`) también sale en Word.
**Verificado:** Word real del horno (1414396 L7) y de la oferta técnica de 4022-19-LE26 armados sin subir; tamaños de
imagen, saltos y textos revisados en el XML; 1567 tests; tsc. **Pendiente:** que el dueño lo abra en Word y lo vea.
Los PDF ya subidos siguen en Documentos: al regenerar queda el .docx al lado.

## 2026-10-27 — Firma en un clic; fotos de la ficha en fila y «Foto para la ficha»
**Firma (decisión de QA delegada por el dueño):** antes eran tres clics (Firmar → Solicitar aprobación → Aprobar) y en
1414396 L7 el mismo EM se pidió aprobación a sí mismo. Ahora un botón: «Firmar y enviar al EM» (asistente) o «Firmar y
aprobar» (EM), acción `firmar_y_enviar` en la ruta del Auditor. La pasada final SE MANTIENE: relee con IA solo los
requisitos INADMISIBLES que quedaron «cumple», una sola vez por comparación (`rojosPendientesDeSegundaPasada` ya salta
los releídos y los confirmados a mano); un «cumple» falso ahí nos deja fuera. Medido: 44,5 s y US$0,054 en el horno.
Mientras corre, la pantalla lo dice. Si la pasada final encuentra algo, la opción queda firmada y se muestra qué falta.
**Fotos:** todas en una fila, una al lado de la otra (máx. 4). Si la ficha del proveedor es solo texto, «Foto para la
ficha…» (columna Respaldo) sube una foto por opción, que va primero (eventos `foto_ficha`, sin migración); al generar,
se avisa si un producto salió sin foto.
**Verificado:** ficha real del horno con 2 fotos en fila; 1560 tests; tsc. **Pendiente:** ver en el navegador el botón
nuevo de firma, el aviso de la pasada final y «Foto para la ficha».

## 2026-10-27 — Nuestra ficha: sin marca ni modelo, y una por LÍNEA
**Reglas (dueño):** (1) nuestra ficha técnica NO nombra marca ni modelo: nos amarra a entregar ese equipo. El producto
va con el nombre genérico de la línea; la marca y el modelo se quitan también de las especificaciones y de «Incluye»
(`sinMarcaNiModelo`, `ficha-tecnica.ts`; vale también para la ficha antigua del costeo). Lo que no se puede quitar: las
fotos pueden mostrar el logo, y submarcas que no son la marca registrada («Bandeja Bake 60x40») quedan.
(2) La ficha se arma por LÍNEA: el botón de una opción genera un PDF con todos los ítems de su línea, cada uno en su
página («Línea 1 · Ítem 2 · Ficha técnica 02»). Por ítem va la opción pulsada / la firmada / la única lista; los que no
están listos se avisan y hay que regenerar (`opcionesDeLaLinea`, `generarFichaPropiaDeLinea`). Antes cada ítem
generaba `…_L1.pdf` y el segundo reemplazaba al primero en Documentos (2446-240-LE26 L1 tiene 3 ítems). Una global con
todos los ítems en la misma línea sale completa; la oferta técnica del anexo en blanco junta todas las líneas.
**Verificado:** horno real 1414396 L7 sin «Unox» ni «Bakerlux»; 1555 tests; tsc. **Pendiente:** probar una línea
real de varios ítems con opciones listas (2446-240-LE26 aún no tiene opciones) y ver el botón en el navegador.

## 2026-10-27 — IVA: regla 3b «Subtotal + IVA 19% = Total» → precios NETOS
La cotización del horno (1414396-26-LP26 L7) no decía «neto» con palabras y quedaba «IVA sin definir» →
«Falta confirmar el precio», y el equipo no encontraba dónde resolverlo. **Regla (dueño):** si el pie de una
cotización (no página web) trae subtotal/neto, IVA y total, el IVA es el 19% del subtotal y subtotal + IVA =
total (±$2), los precios son netos (`ivaPorTotalesDelDocumento`, `auditor-opciones-core.ts`; se calcula al
armar el panel con el texto ya guardado, sin releer con IA). Sin las tres cifras o si no cuadran, sigue la
regla 3 (no se supone). Además «Qué falta» dice que se corrige en «Corregir precio o IVA…» (columna Respaldo).
**Verificado:** opción 602 real → neto, costo neto $3.624.195, sin bloqueos; 1551 tests; tsc. El aviso nuevo
de «Qué falta» no se miró en el navegador.

## 2026-10-27 — Anexo técnico EN BLANCO → oferta técnica desde el Auditor
El anexo técnico que solo trae su título («ANEXO TÉCNICO 3 · OFERTA TÉCNICA», 4022-19-LE26) se completa
con nuestra ficha armada desde el Auditor, con el título de ESE anexo (`encabezadoDeAnexoEnBlanco`,
`armarOfertaTecnicaDeAnexoPdf` en `auditor-ficha-propia.ts`; ruta `app/api/anexos/oferta-tecnica`; aviso con
botón en `AnexoRellenoModal.tsx` cuando el anexo no tiene nada que llenar). Un anexo con tablas o texto largo
se rechaza: va por «Rellenar anexo». **Regla:** por línea va la opción firmada (definitiva); si no hay, la
única con lo técnico cumplido; con varias listas sin firmar no se elige: la línea sale en «faltan».
**Verificado:** PDF con el anexo real de 4022-19-LE26 (negocio 1568) sin subir: 4 líneas, 3 en «faltan»; tsc.
**Pendiente:** ver el botón del modal en el navegador.

## 2026-10-27 — La ficha no ponía lo complementado («Control de Humedad», 1414396-26-LP26 L7)
Si la ficha del proveedor no traía el dato y el asistente cerró el requisito con una NOTA de complemento,
la casilla salía vacía en amarillo: la ficha solo miraba el dato del comparador. Decisión del dueño: va el
valor de la nota, lo que sigue al «:» (la nota más reciente manda); sin «algo: valor», queda vacía como antes
(`datoDeComplemento`, `auditor-ficha-propia-core.ts`). **Verificado:** opción 602 real → «0 - 20 – 40 - 60 -
80 - 100%»; tests. **Pendiente:** el PDF ya subido (`FICHA_TECNICA_1414396-26-LP26_L7.pdf`) es el viejo:
volver a generarlo desde el Auditor.
Mismo día, pedido del dueño: la ficha (`ficha-tecnica.ts`) ya no lleva pie («Documento generado por
LICITANK… · usuario», «fotografías referenciales…», «casillas en blanco deben completarse…»). Los avisos de
casillas vacías y foto sin confirmar viven solo en la pantalla.
**Regla (dueño, mismo día):** la ficha declara SOLO lo que ofertamos: columna izquierda = nombre corto de la
característica, nunca el texto de las bases. Sale de lo que el requisito trae antes de «:» (≤ 50 letras,
`nombreDeCaracteristica`); si no lo trae, una llamada a Kimi por ficha pone los rótulos
(`nombrarCaracteristicasConIA`); si falla, el dato va a todo el ancho sin rótulo. Formato: tabla con encabezado
«Característica | Especificación ofertada», marca/modelo/cantidad en una tabla corta con la foto principal al lado.
**Verificado:** PDF real del horno (1414396 L7) y del GETAC (2427-98-LE26 L2), mirados en el navegador; 1550 tests.

## 2026-10-27 — Ficha técnica PROPIA desde el Auditor
Decisión del dueño: nuestra ficha técnica se arma desde la comparación de fichas del Auditor (comparador
v3), NO desde el checklist técnico antiguo, que se va a retirar. Botón «Generar nuestra ficha técnica» en
cada opción, visible solo con lo técnico TODO cumplido (sin ❌ ni ❓ abiertos; lo confirmado a mano cuenta).
Una ficha por producto con el formato de `ficha-tecnica.ts` (requisito de las bases | lo que ofrecemos,
foto, logo, firma y timbre). Foto: la de la fila del costeo; si no hay, la extraída de la ficha del
proveedor (se avisa para revisarla). Queda en Documentos › «Anexos Técnicos» (nunca en
«fichas_tecnicas», que es de los proveedores). Archivos: `auditor-ficha-propia-core.ts` (puro, tests) y
`auditor-ficha-propia.ts`.
**Regla:** las notas internas del comparador pegadas al dato ofertado («ningún documento acredita…») no
se imprimen (`datoParaPresentar`); sin dato, la casilla queda vacía en amarillo.
Ajustes pedidos el mismo día al ver la ficha del horno (1414396-26-LP26 L7): sección «Incluye» con los
complementos de producto e instalación (el envío y los cargos manuales no van); hasta 4 fotos, todas con
pie «Foto referencial» (la del costeo primero; después las de la ficha o, si no hay, de la cotización,
fotos antes que planos — `extraerImagenesProducto`); color azul marino #1f3864 en vez del verde; la
ficha puede seguir en la hoja siguiente (antes saltaba entera a la página 2); los tramos del dato
ofertado que hablan de la cotización o del proveedor no se imprimen.
**Verificado:** PDF armado con datos reales (4022-19-LE26 L2, 2427-98-LE26 L2 GETAC, 1414396 L7) sin subir; tests.
**Pendiente:** ver el botón en el navegador; siguiente paso pedido: llenar el anexo técnico con estos
mismos datos.

## 2026-10-27 — Al eliminar la ficha técnica seguían «cumplen» y «por resolver»
Al quitar una ficha («Dejar de usar») o borrarla desde Documentos, la comparación técnica de la
opción quedaba guardada tal cual (era así a propósito: «vuelve a comparar»). Ahora se retiran las
comparaciones hechas desde que la ficha se cargó (`retirarComparacionesConFicha`,
`app/lib/auditor-opciones.ts`); las anteriores no la vieron y se conservan. Si no queda ninguna,
la opción vuelve a «sin comparar». No se re-compara sola (gasta IA).
**Verificado:** `tsc`, tests y el caso real en la BD: negocio 1454, ficha `XEFR_04EU…pdf`; las
comparaciones #797 (opción 593) y #804 (opción 602) se hicieron con la ficha; #796 y #803 son
anteriores. **Pendiente:** retirar #797 y #804 a mano (la ficha se borró antes del arreglo; escribir
en producción requiere el OK del dueño) y desplegar el arreglo.

## Decisiones vigentes del dueño

- **UNA sola pantalla** (2026-09-30), sin pestañas Técnico/Compra. Pestañas finales: Auditor ·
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
- PRE-POSTULACIÓN: `docs/migration-135-prepostulacion.sql` sin aplicar a esa fecha; regla de corte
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

## 2026-10-30 · Tienda con dos precios: rige el MÁS ALTO (decisión del dueño)
- `elegirPrecio` (auditor-opciones-core.ts): si la página trae dos o más precios vigentes (condición actual / internet / otro: transferencia o efectivo vs otros medios de pago) y ninguno viene «seleccionado», el costo es el **más alto**. Protege el margen y no depende de pagar por transferencia.
- No entran: tachado, tarjeta, desde, volumen, variante, totales, ni un precio que sea múltiplo exacto de otro (total de línea = precio × cantidad).
- Test: «dos precios vigentes de la tienda: rige el más alto…». Sin desplegar.

## 2026-11-05 · Nuestra ficha: fuera la fila cuyo ofertado es solo marca y modelo (decisión del dueño)
- Caso 4844-24-LE26 (negocio 1635): requisito «Impresora Cannon Maxify GX7110 (similar o superior)», ofertado «Canon MAXIFY GX7110». Como nuestra ficha no nombra marca ni modelo, la casilla quedaba vacía y salía «1 casilla sin dato ofertado».
- `productoFichaDeOpcion` (auditor-ficha-propia-core.ts) saca la fila cuando lo ofertado, sin marca ni modelo, queda vacío. Una fila que no trae dato ofertado sigue saliendo vacía y se avisa, porque no se inventa el dato.
- Test: «la fila cuyo ofertado es solo marca y modelo no va». Sin desplegar. Las fichas ya generadas siguen igual hasta volver a generarlas.
- «X productos salieron sin foto» es solo un aviso: la foto sale de «Foto para la ficha», de la fila del costeo o del PDF del proveedor. Un respaldo que es solo link web no trae foto.

## 2026-11-12 · Corregir marca/modelo de una opción (bloqueo V1)
- Caso 2981-334-LE26 línea 1.2: opción «TkStar TK905 4G LTE» y respaldo «TK905 4G» → V1 «otro producto» y no se podía firmar; no había cómo corregir la opción desde pantalla.
- Ahora: botón «Corregir marca o modelo…» en la tarjeta Cotizado, solo cuando hay V1 de identidad. Acción `corregir_producto` (motivo obligatorio, bloqueada en aprobación/aprobada), evento `producto_corregido` con el nombre anterior. Sin migración.
- Pendiente: no probado en navegador ni desplegado.
- Mismo día, regla del dueño: «que no bloquee para seguir, pero que no se salte que cumpla todo para aprobar».
  - V1 tolerante: misma marca y las palabras de un modelo contenidas en el otro (el corto con un código letras+número) → aviso amarillo, no bloqueo.
  - Firmar ya no espera los ❓: solo frena un T_NO_CUMPLE. Con ❓ abiertos el botón dice «Firmar» (sin aprobar). `solicitarAprobacion` sigue exigiendo TODO cerrado.
  - En la tarjeta «Cotizado» se listan los requisitos pendientes (hasta 5) con confirmar/respaldar ahí mismo, sin ir a «Ficha y requisitos».

## 2026-11-12 · Tabla de requisitos muestra lo que complementó el asistente
- Caso 2981-334-LE26: la celda decía solo «confirmado por X 📎1»; había que abrir el panel del requisito para ver el complemento.
- `CeldaCompacta` (AuditorOpcionesPanel.tsx) ahora recibe la lista de respaldos y debajo del estado muestra hasta 2 (💬 nota o 📎 nombre de archivo + nota, con «+N más») y, si está confirmada, «Ofertamos: …». Solo presentación, sin migración.
- Pendiente: no visto en navegador ni desplegado.

## 2026-12-07 · 1895 línea 1
- Requisito 8 (despacho, instalación, puesta en marcha) confirmado por el dueño en la opción 1350. Queda el 6: la ficha oficial Maigas (maigas.cl, FAGARFM37.pdf) dice «ruedas y frenos», no «regulables». Esa ficha oficial sirve para reemplazar la armada a mano; aún no subida. maigas.cl lo muestra sin stock («Notificarme cuando esté disponible»).
- Requisito 6 (ruedas regulables) confirmado por el dueño. Las 4 líneas de 1895 quedan firmadas, en CUMPLE y sin bloqueos; sin enviar a aprobación.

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
