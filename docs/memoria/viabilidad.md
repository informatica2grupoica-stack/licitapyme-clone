# Viabilidad IA, modalidad, prefiltro y radar

Traspasado desde la memoria personal el 2026-10-27; las fechas son de cuando se decidió.

## 2026-12-22 — Kimi primero en toda la viabilidad: K2.6, luego K3, después GLM (en producción)
- **Verificado en producción (2422-194-LE26, 22-dic, 11:10):** respondió `kimi-k2.6` en unos 4 min, 237 productos, costeo guardado sin cambios, y ahora sí trae Programa de Integridad y Sello Mujer. **GLM quedó sin saldo el mismo día:** el OCR también depende de GLM; no se probó si sigue respondiendo.
- **Decisión del dueño:** queda más saldo en Kimi (US$91 el 22-dic). Orden: K2.6 sin razonar → K3 (si K2.6 falla o responde mal) → GLM → Gemini. **El OCR sigue en GLM-OCR.** Reemplaza «viabilidad = GLM» del 25-nov.
- Dónde: `PROVEEDOR_VIABILIDAD` / `IA_VIABILIDAD` en `gemini.ts`; las usan las dos viabilidades (ICA y `cv`), el análisis automático (`llamarGemini`), juicio y riesgo, reglas aprendidas y el dictamen de empresas-cliente. `VIABILIDAD_PROVEEDOR=zai` vuelve a GLM primero. K3 va con razonamiento `low`.
- **Tiempos propios de Kimi:** tarda en mandar el primer dato (3 s con 11k tokens, 15 s con 53k, 47 s con 137k). Con el corte de 45 s de GLM fallaban las 4 partes: ahora Kimi espera 120 s. Tope por parte 300 s (con 200 s se cortó la lista de productos).
- Medido con bases reales, sin guardar: 1057898-103-LP26 (154k tokens por parte) y 2446-253-LE26 (48k). JSON completo en todas las partes. La grande cuesta ~US$0,70 con K2.6; K3 ~US$0,5-0,6 POR PARTE y 74-220 s.
- PENDIENTE: correr un análisis completo desde la pantalla y comparar la calidad contra GLM. En el servidor K3 depende de `KIMI_MODELO=kimi-k3` (puesto el 4-dic); sin esa variable el segundo intento de K3 no existe.

## 2026-12-22 — Prueba de punta a punta con 3 licitaciones reales antes de desplegar (sin commit ni desplegar)
- Pedido del dueño: descargar documentos, viabilidad y costeo de solo 3, sin avisos web ni móvil. Se corrió en el Docker local: 1057417-293-LE26 (3 líneas), 3017-112-L126 (7) y 2422-194-LE26 (1 línea, lista larga). 26 de 26 documentos leídos.
- **Productos perdidos:** si el organismo repite un número por error («…4, 5, 4, 5, 6…»), la segunda fila se botaba por «repetida». 2422-194: 237, salían 235 (también en el informe del servidor). Medido en 3.034 documentos del servidor con tablas: cambian 11; además recuperan filas 2467-136, 3434-14 y 1057509-199.
- **Cantidades con decimales:** «6.5» de un Excel se leía 65 y en una tabla de Word o PDF se truncaba a 6. Corregido en `aNumero`, tablas, fuentes del control y relectura por línea.
- **Un formulario económico por línea** («N°6 A», «6 B», «6 C»): `formulariosPorLinea` une cada uno con su línea por el TÍTULO, nunca por el orden; si no calza, null. Manda sobre la lista de la IA en las dos viabilidades, en el costeo sin IA y en el control. 1057417-293: 39 de 39 (la IA perdió 9 y agregó 4 muebles de los planos).
- «Bimando (Grifería)» ya no se bota por «inventado» si las dos partes están en las bases.
- **Lista larga con pocas líneas:** desde 80 productos en una tabla, la IA responde por tramos de 50 (`tandasDeProductos`). Antes no cabía: 38 minutos, contra un tope de 20 en el servidor. Solo en la viabilidad principal; `cv/viabilidad-ia.ts` no tiene tandas (PENDIENTE).
- Arreglado: la viabilidad se caía al guardar si la lista venía del anexo y no había planilla (`planilla!.fuenteDoc`).
- OJO respaldos de IA el 22-dic: Gemini respondió 402 (sin saldo) con la clave local, glm-4.5-air no acepta un prompt tan largo, kimi-k3 y glm-5 no contestaron en 300 s. En la práctica solo quedaron glm-4.7-flashx y glm-4.7.
- Pruebas: `prueba-tres-licitaciones.test.mts`.

## 2026-12-22 (madrugada) — Prueba en vivo de 1274285-66-L126: chat y viabilidad se contradecían (sin commit ni desplegar)
- El chat decía «un solo oferente» y la viabilidad «por línea». Causa: el informe se recorta a 40.000 caracteres antes de llegar al chat y `adjudicacion` quedaba fuera. Ahora va primero (`chat-licitacion.ts`) + regla 9d: «al oferente que obtenga el mayor puntaje» sola no prueba un único ganador.
- El chat copiaba palabra por palabra su respuesta anterior del historial: la última pregunta ahora pide releer y corregirse.
- Motivo de la regla 3 por línea: «Las bases van por línea: se puede ofertar solo las que convengan» (antes afirmaba «permiten repartir»).
- **Precedente verificado en Mercado Público:** el mismo organismo adjudicó 1274285-26-LE26 a 6 proveedores (59 líneas). No se leyeron las bases de esa. Las respuestas del foro de la 66 se publican el 29-12-2026: revisarlas.
- «El conteo no cuadra: 85 · 15» era falso: con lectura por tramos, `mapa_items` trae el conteo del tramo, no del documento (`tandas.ts`, con prueba). Un número distinto al del tramo sigue avisando. Los informes ya guardados cambian al re-analizar.
- Con más de 12 líneas, «Qué cotizar» filtra con una lista en vez de un botón por línea.

## 2026-12-22 — Lector de frases por línea/global, contrastado con lo adjudicado de verdad (sin commit ni desplegar)
- Pedido del dueño: revisar muchas bases y completar cómo se decide. Se leyeron 189 bases completas (`documentos_cache` + `licitacion_contexto_chat`) y las frases de 660 informes. Nuevo `app/lib/adjudicacion-frases.ts`: lo usan el costeo sin IA y las dos viabilidades; su frase cuenta aunque la IA la dude.
- **La verdad está en `adjudicacion_cache`**: 2 o más proveedores = era por línea. Los 22 informes repartidos de verdad salen POR_LINEAS (antes 20 de 22; muestra chica). Sin IA, 11 de 13 (antes 7); los otros 2 no traen la frase en sus documentos.
- «Adjudicación simple» a secas YA NO es global: 1028897-42 y 1057858-3 lo dicen y se repartieron entre 3 y 4 proveedores. Con «es decir, a un solo oferente», sí.
- 1 línea en Mercado Público = global sigue (de 2.031 adjudicadas, 14 se repartieron). Excepción nueva: las bases dicen por línea Y muestran varias («una o ambas líneas», líneas numeradas con su presupuesto): 1057509-345, 2793-182.
- **Ampliado con el servidor (solo lectura, OK del dueño, mismo día):** 763 licitaciones más, 5.481 documentos. Sin IA, de 173 repartidas entre varios proveedores: 132 POR_LINEAS, 40 NO_CLARO, 1 GLOBAL (antes 115 / 45 / 13). La que queda, 4610-51-LP26, sí dice «ofertar la totalidad de los bienes». Ojo: las frases salieron de estas mismas licitaciones; en nuevas puede acertar menos.
- Errores que corrigió esa muestra: «todas las líneas DEL ÍTEM AL QUE desea ofertar», «los productos de la línea postulada / del grupo», preguntas sin «¿», «los insumos (Ítem 1.1 al 1.22) a un solo proveedor» y comodato no son global.
- **Letras rotas («adjudicaciÛn», «deber·», «LICITACI”N P⁄BLICA»):** `app/lib/reparar-letras.ts` las corrige al leer un documento y al usar el texto ya guardado (viabilidades, costeo, chat, anexos); la base no se modifica. Cambio exacto (Windows leído como Mac), más fórmulas («푃푢푛푡푎푗푒» = «Puntaje») y «Ã³». De 7.173 documentos tocó 143 y los sanos quedan idénticos. Sin cubrir: la fuente Calibri rota de 2057-5-LE26 («ĞŶ ĚĞ»), 1 documento.
- Para agregar una frase: ponerla en `PATRONES` y su caso real en `adjudicacion-frases.test.mts`; lo dudoso no se agrega (NO_CLARO lo confirma una persona).

## 2026-12-22 — Nombres con la medida de la tabla técnica y documentos propios fuera del análisis (sin commit ni desplegar)
- Anexo con nombres genéricos («Tornillos») + tabla de especificaciones: el producto sale «Tornillos concreto de 8"» (`especificaciones-tabla.ts`, `igualarAlAnexo`).
- El análisis leía también las cotizaciones y fichas que subió el equipo; ahora solo documentos del organismo (`SIN_PROPIOS`): de 25 a 11.
- PENDIENTE: la copia `cv/viabilidad-ia.ts` no tiene estos dos cambios.

## 2026-12-21 (noche) — Por línea o global: frases que decidían mal (sin commit ni desplegar)
- Pedido del dueño: revisar qué se lee de las bases para decidir. Se volvieron a decidir con código 660 informes locales: cambian 17 (7 pasan a por línea, 1 a global y 9 que decidían sin fundamento quedan NO_CLARO). Los informes guardados no se tocan hasta re-analizar.
- Ya no deciden: «declarar desierta la licitación» (4142-9, 3141-6), «al oferente de mayor puntaje» (4469-279, 2704-93), «subcontratar parcialmente» (1953-29), «totalidad de las especificaciones / formularios» (1291-27, 1180825-17) y una fila con su precio si el formulario pide un solo total (2929-27, 728-18).
- Ahora sí: «ofertas parciales dentro de una línea» = completar esa línea (5513-8); «se adjudicará cada ítem» y «adjudicación múltiple» valen aunque el chequeo de sentido con IA las rechace (3587-24, 1057822-57).
- **Decisión del dueño (21-dic):** (1) «ofertar la totalidad de los productos» + «podrá ofertar una o más líneas» = POR_LINEAS, completando cada línea (1288419-11, 808211-8); «todas LAS LÍNEAS» o un único oferente sigue GLOBAL, y 1 línea en Mercado Público sigue mandando. (2) «Total o parcialmente» genérica no decide sola (1537592-23, 3268-39 → NO_CLARO); con otra señal por línea, sí.
- OJO al tocar (2): la que nombra los bienes («adjudicar total o parcialmente los bienes requeridos») SÍ decide: es Arica 2585-87-LE26, confirmada por línea por un experto. El costeo sin IA ahora también lee esa frase.

## 2026-12-21 — La excepción de «1 línea = GLOBAL» estaba rota (sin commit ni desplegar)
- `N_LINEAS` (adjudicacion.ts, ICA y cv) perdió las barras invertidas al guardarse el 20-nov: «13 líneas» y «dos líneas» no se reconocían. La prueba de 1172445-10 pasaba por el presupuesto por línea. Corregido con prueba propia; de 304 informes locales con regla 1, no cambia ninguno.
- `veredictoModalidadDeterminista` se movió a `modalidad-costeo.ts` (era idéntica en las dos viabilidades).
- 17 informes tienen adjudicación GLOBAL por regla 1 y `modalidad.tipo` por_linea: no afecta al costeo, `generar-costeo.ts` arma una sola hoja si la adjudicación es GLOBAL.

## 2026-12-21 — 3268-40-LE26 (negocio 1953): la línea 4 y 7 líneas más se perdían; la tabla de las bases se descartaba
**Qué pasaba:** MP tiene 29 líneas y las bases traen un formulario (Anexo B) con los 29 renglones numerados igual, pero el lector los deja
todos en «línea 1». Por eso `planillaDegradaLineas` descartaba la tabla, la IA había listado solo 22 (líneas 8 a 29) y
`conteo_cruzado` decía «cuadra» (declarado 22). El costeo guardado quedó con 28 filas (sin la línea 4, 48 rollos de vinilo).
No hay presupuesto por línea: solo «Monto Total Estimado $13.883.216» (con IVA, neto $11.666.568; por eso cada hoja sale «sin presupuesto» y
solo «Todas juntas» compara). El otro PDF (CCF_000182) es de otra licitación (electrodomésticos): ruido.
**Hecho (sin commit, sin re-analizar, sin desplegar):** `numerarTablaComoLineasMP` (manifiesto-por-linea.ts): si la tabla tiene un renglón por
línea de MP y ≥90 % de cantidades iguales una a una, el renglón es la línea; usado en `viabilidad-ia.ts` y `cv/viabilidad-ia.ts` antes de
decidir si la tabla manda. Probado con el texto real (29 líneas, la 4 = vinilo 48) + test `tabla-como-lineas-mp.test.mts`; tsc limpio.
**Pendiente:** re-analizar 3268-40-LE26 tras desplegar y «Actualizar» el costeo; la viabilidad guardada y el costeo siguen con la lista corta.
Aparte: `desglose.presupuesto` (viabilidad.ts) dice «tratado como neto» con $13.883.216 mientras el informe v3 lo da con IVA (neto $11.666.568).

## 2026-12-16 — Las citas sobre bases en Word descargaban el archivo (633-90-LP26); ahora abren la página marcada
Un `.docx` no trae páginas, así que el botón «Cita» caía a un enlace al archivo. **Regla del dueño:** la cita abre el
documento en el visor, marca en amarillo de dónde salió y no inventa. Ahora `/api/pdf-pagina` convierte el Word a PDF
(conversor de anexos, cache en R2), busca la frase textual y abre esa página; si no la encuentra lo dice. Vale para informes
ya guardados, sin reanalizar (equipo y empresas-cliente). Probado: 121 de 124 citas ubicadas, 3 imágenes generadas y 2 vistas.
**Ojo:** en local necesita el contenedor `conversor-doc` o LibreOffice. Desplegado (commit 2fb35fb3) y visto en licitank.cl el 16-dic. Luego (mismo día): el visor abre en la página citada (en bases Word, a la altura de la frase) y marca solo en ella.
Desplegado (commit 2871dd6f) y visto en licitank.cl el 16-dic con 633-90-LP26: presupuesto (pág. 6) y adjudicación (pág. 21).

## 2026-12-16 — «El puente se queda pegado»: la pantalla responde bien; lo lento es la fila de análisis (solo diagnóstico)
Probado en producción: pasar 2 (con informe) 49 ms, abrir `/puente` 162 ms, simular 38 ms, sacarlas 32 ms; se dejó igual.
La fila es serial: 14 empujadas a las 17:04-17:05 y la 1.ª (3253-132-LE26) seguía en análisis 10 min después, con
glm-4.7-flashx cortando por tiempo y pasando a respaldo. **Pendiente (sin reproducir):** el GET del puente pide a MP, de a
una, hasta 12 licitaciones que no están en caché antes de pintar (`completarUbicacion`), lo que con MP lento puede tardar minutos.

**Reproducido con 40 nuevas (mismo día, sin asignar):** abrir `/puente` tardó 49, 29 y 21 s (pantalla en gris), por las
consultas a MP de `completarUbicacion` (con HTTP 429); sacarlas, 0,03 s. Además 3253-132-LE26 trancó la fila 20 min y se
abandonó por el tope. Sacar del puente NO saca de la cola en memoria: las 40 siguieron en fila (se borraron sus marcas de
`puente_cola`, así que un reinicio las cancela). **Pendiente:** no esperar a MP al abrir; decidir si sacar del puente cancela el análisis.

**Arreglado (autorizado por el dueño; sin commit ni desplegar):** `/puente` solo lee lo guardado; el detalle de MP se pide
en segundo plano, de a una, al empujar y al abrir (`traerDetallesEnSegundoPlano`, `licitacion-ubicacion.ts`). Probado con MP
simulado de 2 s: la pantalla responde en 2 ms y no se piden repetidas; `tsc` limpio; SIN ver en navegador.
**Multiempresa:** usa el ticket y cupo de MP de la empresa que abre o empuja (`conCliente`); el caché de licitaciones es público.
**También arreglado:** simular/repartir «por monto» o «por región» ahora completan igual que la pantalla (`contextoReparto`);
antes no veían esos datos. Probado con BD simulada; `puente-reparto.test.mts` 13/13. Si los datos llegan entre simular y
confirmar, puede pedir simular de nuevo.

## 2026-12-15 — El puente no analizaba solo: cola durable que se retoma y `deploy.sh` que la espera (sin commit ni desplegar)
**Caso:** 4020-44-LE26 quedó PENDIENTE con 0 intentos en `puente_cola` desde el 14-dic (148 pendientes en total, 102 sin un solo
intento desde octubre). Causa: la cola en memoria se pierde al reiniciar y el cron `puente-cola` (cada 10 min en el scheduler) no
hacía nada con `NEXT_PUBLIC_AUTOMATIZACION_PAUSADA=1` (pausada: el scheduler lo omitía y la ruta devolvía `pausada`). La lentitud
que se vio ese día (~14 min hasta la 1.ª llamada de IA) era la fila: «free demo» lanzó 8 análisis a la vez y el tope es 3 turnos.
**Hecho:** el cron del puente ya no respeta la pausa (empujar al puente es una orden explícita; apaga `VIABILIDAD_AL_ASIGNAR=false`),
en la ruta y en `scheduler.mjs` (`ignorarPausa`). Nuevo estado `PROCESANDO` en `puente_cola` mientras una fila corre (VARCHAR(12), sin
migración); `reanudarPuenteCola` devuelve a PENDIENTE las PROCESANDO sin cambios por 35 min y solo retoma filas con actividad en los
últimos 3 días (lo viejo no se toca). `deploy.sh` espera también las filas PROCESANDO recientes (hasta los mismos 15 min).
**Regla del dueño (mismo día):** lo que se pasa al puente se descarga y se analiza solo, y se termina aunque se asigne a otro
usuario (asignar solo borra de `puente_radar`; la cola `puente_cola` no depende de eso). Tope del análisis del puente 15 → 20 min.
**Probado:** `tsc` limpio, `bash -n deploy.sh`, `node --check scheduler.mjs`. **NO probado:** el reintento real en el VPS ni el SQL nuevo de `deploy.sh`.
**Pendiente:** las 102+ filas viejas siguen PENDIENTES (decidir cuáles se analizan o se cierran); la pantalla YA mostraba «En fila» (fase `en_cola`);
se le agregó una línea que explica que el cronómetro cuenta la espera (sin ver en pantalla). El tope por empresa era 2 de 3 turnos; **ahora Grupo ICA
(cliente 1, la plataforma) usa los 3** y cada cliente sigue dejando uno libre (`maximoPorEmpresa(clienteId)` en `viabilidad-turnos.ts`;
prueba en `viabilidad-fallas-en-vivo.test.mts`, 7 de 7 verdes; sin desplegar). Sigue siendo una sola cola serial en un proceso.

## 2026-12-14 — Líneas cruzadas entre viabilidad/costeo y Mercado Público (pendiente)
Caso 2785-91-LP26 (negocio 1482). Bases 6.1/6.2, anexo 8 y MP: línea 1 = minicargador ($60.618.600), línea 2 =
camión ($173.000.000). El análisis (14-oct, «listado directo del modelo») numeró camión = 1 y minicargador = 2; los
presupuestos quedaron cambiados y el costeo y Compras heredaron la numeración. Se ganó el minicargador (acta
correlativo 1; en el costeo, LINEA2, $43.500.000). Solo diagnóstico: no se cambió código ni datos.
**Arreglo (autorizado por el dueño; sin commit ni desplegar):** `alinearLineasConMP` (`manifiesto-por-linea.ts`):
renumera como MP solo si cada línea calza con un ítem de MP Y las frases de presupuesto de las bases lo confirman;
si no, no toca y manda a REVISIÓN HUMANA. Barrido sobre 346 informes por línea (solo lectura): 339 calzan, 1 se
corrige (este), 6 avisan (5394-18-LE26, 1057891-19-LE26, 1546207-1-LP26, 1004823-11-LE26, 1293138-15-LP26,
1422051-32-LP26). No se re-analizó con IA.
**Datos del 1482 corregidos en producción (autorizado):** minicargador = línea 1, camión = 2 en costeo, líneas
ofertadas, checklist, Compras y viabilidad. Script y respaldo (solo en el PC, ignorados por git):
`scripts/scratch/_corregir-lineas-1482.cjs` y `_respaldo-lineas-1482.json`. Sin ver en pantalla.
**Regla del dueño:** una exigencia como «servicio técnico en la Provincia de Concepción» no es un producto y no va en
el costeo. En el 1482 se quitó (costeo, Compras, lista de la viabilidad; respaldo `_respaldo-servicio-1482.json`).
**Arreglo (sin commit ni desplegar):** `exigenciasEnLista` (`viabilidad-v4/productos.ts`) saca de la lista de la IA el
servicio técnico/postventa exigido y la garantía mínima, los deja como característica del producto de la línea y avisa
(revisión humana). No saca mantenciones, garantía extendida, ítems de MP, filas de planilla/anexo ni lo único de una
línea. Capacitación e instalación NO se tocan (suelen cotizarse). Barrido de 485 informes: ninguno más afectado.

## 2026-12-11 (2) — Regla: nunca juntar ni botar ítems en silencio; si pasa, alerta
**Regla del dueño:** «eso no debe realizarlo nunca, siempre tienen que ser los [ítems] que corresponden, y si lo va a
realizar que nos dé una alerta». Vale para viabilidad y costeo: la lista y el costeo llevan TODOS los renglones de las bases.
**Hecho (sin commit ni desplegar):**
- `parsearPlanillaCosteo` devuelve `filasQuitadas` (las que sacó por copia: número repetido, misma fila, ficha sin
  número, otro espaciado). La viabilidad las pone en «Advertencias» (pestaña Preparación) con sus nombres. No pasa a
  revisión humana: casi siempre es la tabla repetida (resumen + anexo). En 400 licitaciones saldría en 27.
- Si las bases declaran más ítems que la lista leída (`conteo_cruzado`, V-21, antes solo «aviso» interno), el
  informe pasa a REVISIÓN HUMANA: «las bases declaran N y la lista tiene M; faltan K».
- Costeo: el GET de costeo-editor devuelve `itemsEsperados` (lista de la viabilidad sin líneas apagadas y total de
  las bases) y el editor muestra en rojo «Faltan N ítem(s): X de Y» (`itemsFaltantes`, `costeo-editor-fusion.ts`;
  no cuentan gastos extra, costos adicionales ni filas de Compras). En los 240 costeos guardados saldría en 19; vivos:
  3510-26-LP26 (22 de 24), 1548962-3-LE26 (negocios 1845: 30 de 40 y 1844: 30 de 38), 1030177-16-LE26 (5 de 7),
  3489-50-LE26 postulada (18 de 19). Barrido: `scripts/scratch/_barrido-faltan-items.mts` (solo lectura).
- Tests nuevos en los dos archivos de test; todo verde salvo el del radar que ya fallaba; `tsc` limpio.
**Sin verificar en pantalla:** el aviso rojo del costeo (el login local quedó pendiente).
**Revisados los 5 costeos vivos (mismo día, contra los documentos):** a ninguno le falta un ítem. En los 5 el costeo
calza con la lista de la viabilidad y con la tabla/formulario de las bases; el «total de las bases» que usa la alerta es
el que declaró la IA y en los 5 estaba mal (3489-50: 19 vs tabla de 18; 3510-26: 24 vs 22; 1548962-3: 38 y 40 vs 30;
1030177-16: 7 = unidades, 6 juegos + 1 piano, en 5 productos). O sea: la alerta por «total declarado» da falsos
avisos; la comparación costeo ↔ lista de la viabilidad sí es confiable. Hallazgos en las bases (contradicciones):
3510-26-LP26 congelador industrial «2 puertas, 100 lts» en la ficha vs «4 PUERTAS» en el formulario (el costeo usa 2);
1548962-3-LE26 mesa de centro rectangular «02» en la ficha vs 1 en el Anexo 7 (y el total de la línea, 138, cuadra
con 1); el costeo de los negocios 1844 y 1845 tiene 2.
**Ajuste hecho (mismo día, a pedido del dueño):** el «total declarado» por la IA ya NO manda el informe a REVISION_HUMANA:
ahora es solo una advertencia («el análisis contó N y la lista tiene M… confirmar contra la tabla»). El aviso rojo
«Faltan N ítem(s)» del costeo compara únicamente con la lista de la viabilidad (`itemsFaltantes`, sin `bases`).
Siguen igual: la advertencia de filas quitadas por el lector (`filasQuitadas`) y la corrección de repetidos por destino.
Limitación: si el lector fusiona repetidos y deja la lista corta (como el 133 de 727202 antes del arreglo), el aviso rojo
no lo ve; lo cubre la advertencia de filas quitadas.

## 2026-12-11 — 727202-72-LP26: el lector de tablas juntaba el mismo producto de distintos SSR (146 → 133)
**Pedido del dueño:** revisar por qué la viabilidad dejaba 133 productos si las Bases Técnicas declaran 146 (alerta V-21).
**Causa:** `parsearPlanillaCosteo` (tablas HTML sin correlativo) quitaba como «copia de la tabla» toda fila con la misma
descripción + cantidad + unidad, y un segundo filtro juntaba las de distinto espaciado. Las bases traen una tabla por SSR
(«Elemento·APR La Calera») y el mismo rotomartillo, sierra sable, pozómetro o geófono de 1 un. en varios SSR se perdía (5 + 8).
**Arreglado:** el destino del encabezado de la tabla («Elemento·X» o «Elemento - X») entra en los dos filtros; la misma
tabla repetida sigue contando una vez. Test nuevo en `planilla-costeo-parser.test.mts` (falla con el lector anterior).
Barrido de solo lectura sobre 400 licitaciones con documentos (`scripts/scratch/_barrido-planilla-destinos.mts`, HEAD vs
nuevo): solo cambia 727202-72-LP26 (133 → 146). Tests de `app/lib/__tests__` verdes salvo el del radar en
`correcciones-cliente.test.mts`, que ya fallaba antes. `tsc` limpio. Sin commit ni desplegar.
**No hecho:** no se re-analizó la viabilidad de 727202 (gasta IA y está adjudicada; el costeo ya se completó a mano, ver costeo.md).

## 2026-12-10 (noche, 3) — 1057390-80-LE26: tabla de presupuesto por línea escaneada no se leía
El costeo quedaba «sin tope» en las 10 líneas (el chat sí las veía): flashx devolvió en `por_linea` solo un marcador y el
respaldo en código no conocía la tabla suelta del escaneo. Arreglado en `extraerPresupuestoPorLineaTabla`: lee
«Distribución del presupuesto por línea» fila a fila y solo la acepta si suma el total escrito (aquí $10.280.480 exacto).
Con pruebas; tsc ok; falla 1 prueba ajena (radar/prefiltro). **Sin commit ni desplegar. El informe guardado sigue sin
montos por línea** (falta desplegar y re-analizar, o reparar el dato con OK del dueño).
**De raíz (pedido «que no vuelva a pasar»):** en los dos motores, si es por línea y faltan montos, `completarMontosPorLinea`
relee SOLO eso (llamada extra con glm-4.7, solo si las bases hablan de montos por línea), comprueba cada cifra contra las bases
y, si faltan, lo deja en revisión. Probado con IA simulada, **no con el modelo real**.

## 2026-12-10 (noche, 3) — glm-4.7 en bases grandes: comparado en 3 más, sigue apagado
Corregido `reponerPesoEscrito` (el peso final ya no borra la pauta por módulos). Sin guardar, flashx → glm-4.7:
966131-89 440→238 s (US$0,21→0,33) · 1057448-59 736→271 s (0,36→0,49) · 1233623-58 362 s → **sin informe en 900 s**
(glm-4.7 y flashx cortados por tope, glm-5 JSON inválido). **No se activa.**
**Pendiente (afecta al modelo actual):** flashx deja «No indicado» plazos de firma que sí están: 966131-89 (15 días hábiles,
plazo previo 1 día vs 43) y 1057448-59 (15 corridos y 3 hábiles de aceptar OC, 0 vs 32). No revisados los informes guardados.

## 2026-12-10 (noche, 2) — Velocidad: glm-4.7 en bases grandes es rápido pero NO se activó
A/B en 2831-51-LR26 (una corrida cada uno, sin guardar): flashx 431 s (grupos 106/109/157 s y uno cortado a 200 s);
`glm-4.7` 112 s (21/41/60/76 s), ~US$0,32 contra ~0,12. **Peor calidad:** puso la ponderación efectiva como nominal (3 en vez
de 5), el control borró TODA la pauta; plazo previo 43 días contra 29; conteo de productos dudoso. Queda el interruptor
`VIABILIDAD_MODELO_GRANDE` **apagado** (sin commit). **Pendiente:** arreglar eso y repetir en más licitaciones antes de activar.
Activarlo cambia la regla del 20-08 (probar siempre la escalera desde el barato): requiere OK del dueño.

## 2026-12-10 (noche) — Corrida medida de 2831-51-LR26: errores pendientes de arreglar
Pedido del dueño: viabilidad producto estrella, certera y rápida. Corrida real desde este PC (config local, no la del VPS;
textos ya en caché): 431 s. 200 s perdidos por flashx sin responder (tope total) y 45 s por stream sin datos. **Pendiente:**
1) `construirListaUnica`: si la planilla trae más filas (9) que ítems el modelo (3) y los nombres no son idénticos, se
pierden TODAS las características; 2) hito de firma (10 + 10 días hábiles, escrito en las bases) salió «no indicado»;
3) consejos falsos: «plazo máximo 90 días» en criterio de menor plazo y F8 «alternativa A» cuando vale A o B;
4) la multa por atraso cita la cláusula de reposición; advertencia de oferta temeraria cita la frase de la UTP;
5) V-21 falsa alarma 3 vs 9 (accesorios de la planilla) que baja la confianza del nivel.
**Arreglados 1-5 (mismo día, «sí, arregla errores»)**, en los dos motores: ficha ↔ fila de planilla por nombre antes de la
coma; `repararFirmaPorTexto`; `viabilidad-v4/coherencia.ts` (consejos y cita de multa, sin IA); V-21 no cuenta accesorios.
Prueba `viabilidad-2831.test.mts`. **Sin commit ni desplegar; el informe guardado de 2831-51-LR26 sigue con los errores
hasta re-analizar (pedir OK).** Pendiente: velocidad (flashx colgado en bases grandes).
**Re-analizado con OK del dueño (mismo día):** informe guardado ya corregido. Apareció y se arregló otro: la segunda pasada
dio al minicargador las características de las 3 máquinas (el nombre de la licitación partido en dos líneas se tomó como
título de sección, `caracteristicas-seccion.ts`). **Arreglado (OK del dueño):** si falla el guardado, la corrida termina en error en los dos
motores (antes figuraba como terminada; visto al caerse el túnel). Probado simulando la base caída. **Pendiente:** el hito de garantía queda en revisión
(V-25) por una cita que no nombra «fiel cumplimiento»; `glm-4.7-flashx` se cuelga 45 s en la 2.ª pasada.

## 2026-12-10 — Pantalla de análisis: avance real, sin tiempo estimado (en producción)
**Regla del dueño:** no mostrar tiempo estimado ni tope («1 a 3 minutos», «/ 20:00»): siempre tarda más. Mostrar con animación
lo que de verdad está haciendo. Hecho: `app/lib/viabilidad-avance.ts` (en memoria, por empresa + código; documento que se lee y
parte de las bases que se analiza), lo entregan las dos rutas en `avance` y lo pinta `components/ui/AvanceViabilidadIA.tsx`
en los paneles ICA y clientes, con «Lleva m:ss». El tope duro del servidor no cambió.
**Verificado:** tsc y el componente en navegador con datos de ejemplo (claro, 800 px). El dueño lo probó después en producción: funciona bien.

## 2026-12-10 (tarde, 2) — Regla del dueño: la viabilidad siempre se completa, sin errores y sin inventar
Con su OK: VPS `VIABILIDAD_STREAM_IDLE_MS=90000` (antes 45 s), copia `~/env-licitapyme.bak-20261210-1620`. Air confirmado:
400 código 1261 «Prompt exceeds max length» con ~106k tokens; ahora se salta con prompts > 320.000 caracteres
(`cfgViabilidadRespaldos`, prueba `cadena-viabilidad.test.mts`; **sin commit ni desplegar**). Desde la recarga del 30-11
no hay análisis guardados en error; los 4 últimos (29 y 30-11) fueron por falta de saldo → vigilar saldo.

## 2026-12-10 (tarde) — Regla del dueño: GLM-5 no se saca, queda como ÚLTIMO GLM
Corrige la entrada de abajo: quería sumar GLM-4.7, no perder GLM-5. Cadena de viabilidad: flashx → air → glm-4.7 →
glm-5 → Kimi → Gemini (`gemini.ts`, `zai_glm5`; **sin commit ni desplegar**: en el VPS la viabilidad aún salta de 4.7 a
Kimi). VPS: se agregó `GLM_TEXT_MODEL_FALLBACK3=glm-5` (resto de llamadas), copia `~/env-licitapyme.bak-20261210-1613`.
Por qué fallan (registros del 10-12, 3791-108-LP26, ~106k tokens): flashx «stream sin datos 45s»; air error 400,
probable por tamaño (106k + 32k de salida > 128k del modelo). 4.7 respondió las 3 veces. Pendiente: desplegar;
decidir si se sube `VIABILIDAD_STREAM_IDLE_MS` o se salta air con bases grandes. Pruebas: falla 1 de 2460
(«radar de un cliente… prefiltro», del cambio sin commit en `radar/page.tsx`).

## 2026-12-10 — GLM-5 sacado del respaldo en el VPS (con OK del dueño)
`ia_uso` del 5 al 10-12: flashx 280, air de respaldo 121, **glm-5 de respaldo 20 (US$3,11 de 5,35)**. Causa: el `.env`
del VPS tenía `GLM_TEXT_MODEL_FALLBACK=glm-5` (el diseño del 25-nov es flashx → air → glm-4.7 → Kimi). Se cambió a
`glm-4.7`, copia en `~/env-licitapyme.bak-20261210-1605`, recreada solo la app sin análisis en curso (sana).
Afecta también el 1.er respaldo del resto de llamadas GLM. Pendiente: ver en `ia_uso` que ya no aparezca glm-5 y
mirar los avisos `[ia]` para saber por qué fallan flashx y air (al recrear se perdieron los registros anteriores).

## 2026-12-10 — 2585-174-LE26: miles con coma («$11,200,000» leído como $11)
La línea 1 venía en las bases con comas y `interpretarMonto` tomaba «11,200» como decimal: tope $11 c/IVA
($9 neto) y `suma_lineas_cuadra=false`. Ahora coma seguida de tres cifras = miles (`viabilidad-v4/presupuesto.ts` y
`cv/v4/presupuesto.ts`, con prueba). Informe del 1926 reparado a mano en producción (solo ese de 557 informes ICA
estaba afectado). Pendiente: desplegar; antes de eso, re-analizar vuelve a traer el error.
Control de respaldo (pedido del dueño): una línea con menos de $10.000 queda sin presupuesto y el informe va a
revisión (`descartarLineasImposibles`, también al leer informes guardados en `lineasDelInforme`). Que la suma de las
líneas no cuadre con el total NO se usa como filtro: pasa en 21 de 316 informes, varios legítimos (neto o parcial).

## 2026-12-01 (7) — Detector de tabla con columna «PTJ MAX» corregido (sin commit ni desplegar)
`criterios-en-anexo.ts`: `hayTablaConColumnaDePuntaje` (HTML del OCR): encabezado «PTJ/PTOS/PUNTAJE/PUNTOS MAX», fila
«PUNTAJE/PORCENTAJE FINAL|TOTAL … 100» y ≥3 filas cuya última celda sume exactamente 100. No reconoce tablas en texto
plano. **Verificado:** 49 tests, tsc; en 1.378 licitaciones con esas palabras, sin regresiones; gana tabla en 3 y solo
1548962-3 deja de borrar criterios; 2981-214 y -230 siguen igual.
**PENDIENTE:** el informe guardado de 1548962-3 sigue sin criterios: no hay checkpoint local, hay que re-analizar
(pagado); esperando OK del dueño sobre el modelo.

## 2026-12-01 (6) — Causa de los criterios perdidos en 1548962-3 (diagnóstico, sin cambios de código)
Corrige el pendiente (a) de abajo: los modelos NO fallaron. Pro, GLM-4.7 y FlashX sacaron los 7 criterios con puntaje
(suman 100) y quedaron en `criterios_evaluacion._descartado_por_anexo_ausente`. Los borra el código: las bases remiten
al «Anexo 4» y `hayTablaDeCriterios` (`criterios-en-anexo.ts`) solo reconoce pesos como «N%», «N pts/puntos» junto al
nombre o fórmulas «x0,NN». Esta tabla (estilo PDI) trae una columna «PTJ MAX» con números solos, total «PUNTAJE FINAL
100» y fórmulas «…entre oferentes … 40» → `tablaPresente=false` (reproducido con el texto real) → se vacía la lista y el
aviso dice, falsamente, que el anexo no está.
Medido: 3 informes guardados con criterios descartados: 1548962-3 (vigente; 9 filas con 9 citas verificadas, 2 N/A),
2981-214 (el caso que originó la regla) y 2981-230 (0 citas verificadas ambos; no revisadas sus bases).
**PENDIENTE (decide el dueño):** reconocer la tabla con columna de puntaje máximo y total 100, sin dejar de descartar
2981-214; actualizar el informe de 1548962-3.

## 2026-12-01 (5) — Comparativa DeepSeek V4 Pro vs GLM-4.7 vs GLM-4.7-FlashX (pedido del dueño)
4 vigentes (1434-38, 1548962-3, 2427-115, 1250360-1), sin guardar informe (`analizarViabilidadIAV3`), razonamiento
apagado, sin checkpoint ni escalado. Una sola corrida por caso: no basta para medir calidad.
Totales / promedio por licitación, costo SIN descontar caché con tarifa oficial: Pro 524 s / 131 s, US$0,79 / 0,20 (fuera
de punta) · GLM-4.7 322 s / 80 s, US$0,69 / 0,17 · FlashX 2.024 s / 506 s, US$0,10 / 0,026.
Presupuesto, resultado de adjudicación y nivel iguales en los tres. Errores vistos: Pro sumó criterios 103 en 1434-38
(repitió el sustentable); GLM-4.7 puso 2 «mesa de centro» donde Anexo 7 y tabla de precios dicen 1 (FlashX también);
FlashX leyó los pesos como puntos en 1250360-1 (suman 10), y en 2 de 4 respondió en parte DeepSeek Flash.
**PENDIENTES (del sistema):** (a) 1548962-3: los TRES modelos y el informe guardado salen sin criterios («las bases no
traen la tabla») aunque el ANEXO 4 está en el texto extraído de la Resolución 240 (≈ carácter 94.000); causa sin
investigar. (b) `IA_SIN_RESPALDO=1` no se respeta en la viabilidad: el bloque `soloGlm` de `gemini.ts` vuelve a agregar
DeepSeek y Gemini. Recomendación dada al dueño (sin decidir): para el veredicto GLM-4.7 antes que FlashX; entre
GLM-4.7 y Pro no hay diferencia de calidad demostrada.

## 2026-12-01 (4) — «Listado de adjudicación» es una línea (sin commit ni desplegar)
Cierra el pendiente (b) de abajo. «La totalidad de los bienes de un listado» contaba como COTIZAR_TOTALIDAD y la regla 2
volvía GLOBAL la 1434-38-LE26. En `viabilidad-v4/adjudicacion.ts` y `cv/v4/` (idénticas): «cada / de un / un mismo / por /
su respectivo listado» = completar cada línea; «totalidad / todos los listados» sigue global; «del listado» no se tocó
(suele ser la lista única). `NOMBRA_UNIDAD` reconoce «por listado», «cada listado», «listados».
**Verificado:** 76 tests de adjudicación/v4, tsc; re-decisión de 511 informes guardados (solo lectura, sin los datos de la
API de líneas salvo regla 1): por este arreglo solo cambia 1434-38 (GLOBAL r2 → POR_LINEAS r3). El informe guardado sigue
GLOBAL hasta re-analizar con el código nuevo o confirmarlo en el visor.
**Re-analizada el 01-dic** desde el PC (DeepSeek V4 Pro, reutilizando los 4 grupos del checkpoint de la corrida anterior;
2 llamadas nuevas, < US$0,01, 44 s): POR_LINEAS regla 3, modalidad por_linea, sigue EXCLUIDO por presupuesto, costeo del
negocio 1895 rearmado por línea. No se re-ejecutó la fase previa (las 64 líneas basura de abajo no se revisaron).

## 2026-12-01 (3) — Prueba de viabilidad completa con DeepSeek V4 Pro (1434-38-LE26, pedido del dueño)
Corrida desde el PC (BD real), solo por variables de entorno, sin cambiar código: `IA_TEXT_PROVIDER=deepseek`,
`DEEPSEEK_TEXT_MODEL=deepseek-v4-pro`, `IA_SIN_RESPALDO=1` (razonamiento apagado, como en la config). Quedó asignada a
Alexis (negocio 1895), con informe guardado, modelo `ia+v4+deepseek-v4-pro`. Descarga 9 archivos 11,7 s · lectura 5,1 s
(PDF 33 págs con texto; Word/Excel completos) · viabilidad 168,6 s · 8 llamadas, 283.444 in / 27.160 out, todas completas.
GLM-OCR aparte sobre el PDF: 68 s, 33/33 págs, ~US$0,0041. Resultado EXCLUIDO por presupuesto (neto $7.534.321 < $10M;
comprobado en las bases). 12 productos, cuadran por cantidad con los Excel.
**Problemas vistos, PENDIENTES:** (a) `tarifaModelo` tiene deepseek-v4-pro a 0,435/0,87; la oficial hoy es 0,66/1,98
fuera de punta y el doble en punta (01-04 y 06-10 UTC, lun-vie): ~US$0,24 reales contra ~0,15 registrados;
(b) adjudicación salió GLOBAL pero las bases (II.3) dicen listados que se postulan y evalúan por separado (lo obligatorio
es completar cada listado); (c) la fase previa del pipeline guardó 64 «líneas» que son texto del formulario Excel, avisó
que no había bases (sí están) y tomó $3.998.400 (solo listado A) como presupuesto; (d) el texto de los Excel es 93 %
comas/espacios (~27.000 caracteres por ~1.400 útiles); (e) ~15 s perdidos esperando mindicador.cl.

## 2026-12-01 (2) — Prefiltro pasa a DeepSeek, respaldo GLM barato (sin commit ni desplegar)
**Decisión del dueño** (ya cargó saldo en DeepSeek; reemplaza «el prefiltro va con Kimi» del 28-oct): prefiltro con DeepSeek
y, de último respaldo, el GLM de menor costo. Hecho: `crearChatIA` acepta `respaldoUnico`; proveedor `zai_barato`
(`glm-4.7-flashx` fijo); 60 s por llamada; la ruta del cron procesa máximo 15 por lote (cierra el PENDIENTE de abajo). El
corte «sin saldo» de Z.AI ya no se salta un principal que no sea de Z.AI.
**Verificado:** tsc, 12 tests; 16 casos inventados sin guardar: DeepSeek 16/16 en 7,7 s; forzando el respaldo, flashx
16/16 en 100 s, con una llamada que pasó los 60 s (el reintento respondió). No probado con licitaciones reales ni en el VPS.
Si DeepSeek está caído y flashx muy lento, una llamada todavía podría rozar los 300 s.

## 2026-12-01 — Prefiltro falla con «error de red» (diagnóstico)
Visto en los logs del VPS: la tanda de 15 con `kimi-k2.6` razonando se pasa de los 180 s (la que respondió tardó 176 s);
los respaldos DeepSeek y Gemini dan 402 (sin saldo) y GLM no entra en la cadena cuando el activo es Kimi
(`cfgTextoRespaldos`). El scheduler corta a los 300 s (límite por defecto de `fetch` en Node) → «fetch failed», y como corta
el loop, solo avanza una pasada por corrida. El servidor sigue trabajando y guarda lo que alcanza a decidir.
El commit 14b79191 (17-nov) cambió el modelo por defecto de `kimi` de K3 a K2.6 (`KIMI_MODELO` no está en el VPS); los
comentarios de `prefiltro.ts` siguen diciendo K3. **PENDIENTE (decide el dueño):** modelo del prefiltro, agregar respaldo GLM
y tandas que terminen antes de 300 s. No se contó el atraso de licitaciones sin decidir.

## 2026-11-30 (noche, 3) — Corregido «sin presupuesto» (sin commit ni desplegar)
**Regla del dueño:** una nota de pedido interna NO es el presupuesto de la licitación; a lo más se menciona.
Reemplaza el PENDIENTE de la entrada de abajo. En los dos flujos (ICA y `cv/`): `limpiarSinPresupuesto` deja bruto/neto vacíos y quita
la nota del art. 32, la cita de portada y los montos de `atractivo`; un neto de la IA sin total exige cifra en las bases y ≥ $84.000;
`detectarNotaDePedido` guarda `presupuesto.mencion_interna`. La tarjeta dice «No declarado» con la mención o el rango del tipo; `/analizadas`
y Compras ya no toman el 0 como monto; el chat de la licitación limpia los informes guardados y tiene la regla 9c.
**Probado:** tsc; 2.192 pruebas (3 nuevas); limpieza y detector en memoria sobre 3141 y 1376 (solo lectura; el detector encuentra 1 de las 35
licitaciones que nombran «nota de pedido», las otras no se revisaron). **NO probado:** pantallas, chat real ni análisis completo.
La mención y la lectura comercial en la pantalla de viabilidad de 3141 no cambian hasta re-analizar (antes revisar que no esté descartada).
No se tocó `json-ia.ts` (`28.151.260.504` es ambiguo).

## 2026-11-30 (noche, 2) — Revisión de código de los dos pendientes (3141-6 y 1376-22), sin código tocado
Solo lectura del código y de la BD.
- **3141-6, hoy:** el grupo «decisiones» no informó monto (`monto_texto` «reservado / no informado», que repite la línea «PRESUPUESTO PORTADA
  (API MP)» del prompt, citada como si fuera del PDF). Por eso `bruto`/`neto` = 0 y `nivel_presupuesto_neto` null. «28151.26» está en
  `atractivo.presupuesto_neto`, que escribe el grupo «síntesis» y el código solo pisa si `bruto > 0`; su `presupuesto_mostrar` sí dice $33.500.000.
- **Escalas:** probado en `parseJsonIA`: `28.151.260.504` → 28151260504 y `28151.260` → 28151.26 (33,5M / 1,19 = 28.151.260,504). Origen
  probable de ambos valores; la respuesta cruda no se guarda. Además un `presupuesto.neto` del modelo sin `bruto` se acepta sin control.
- **Sin presupuesto en pantalla (leído en código, no visto):** la tarjeta muestra «No publicado» + la nota del art. 32 («se puede ofertar sobre
  el estimado») y una cita falsa (también en la copia `components/cv`); `/analizadas` mostraría «$0»; en Compras `pres.neto = 0` deja
  `presupuestoProyecto = 0`: salta el respaldo de MP, muestra $0 y marca «excede presupuesto» con cualquier costeo.
- **1376-22:** los $4.201.681 (= $5.000.000 / 1,19) están en `COSTEO_1376-22-LE26_2026-11-25.xlsx` (DOCUMENTOS_PROPIOS); no se hallaron en las bases.
- **PENDIENTE (decide el dueño):** si una nota de pedido cuenta como presupuesto referencial; OK para corregir lo anterior.

## 2026-11-30 (noche) — Revisión de la viabilidad de las 38 asignadas vigentes de Carolina González (usuario 12), sin código tocado
Pedido del dueño: ver cuáles asignadas (ASIGNADO/EN_PROCESO, no descartadas) no tenían viabilidad. Las 38 tienen fila en `viabilidad_licitacion`;
10 no traen semáforo ni puntaje porque el análisis v4 solo guarda `nivel_atractivo` (los 28 con semáforo son de antes; no es error).
**Re-analizadas con `scripts/reanalizar-viabilidad.mts` (BD de producción por túnel 3307, con OK del dueño):** las 10 sin semáforo (3791-98-LP26,
4295-100-LP26, 4044-70-LE26, 539119-104-LE26, 966539-37-LE26, 2408-243-LE26, 1080089-59-LP26, 2427-115-LE26, 1300-65-LP26, 539119-105-LP26) y 5
con datos dudosos (3141-6, 1376-22, 3065-65, 1057822-57, 617807-90). Todas terminaron OK; siguen sin semáforo. Cambios de nivel: 4044-70
MEDIO_BAJO→MUY_ALTO (revisar contra bases), 539119-104 MEDIO_ALTO→MEDIO, 2427-115 MEDIO→MEDIO_ALTO, 3141-6 MUY_ALTO→MEDIO_BAJO, 1376-22 MEDIO→MEDIO_BAJO.
Respaldos de las filas antes de re-analizar en el scratchpad de la sesión (`_respaldo_viab_10_301126.json`, `_respaldo_viab_5_301126.json`; pueden haberse borrado).
**Hallazgos:**
- 1057822-57 y 617807-90 EXCLUIDO es correcto: la causal está en `score.motivo_exclusion` (F4 Formulario N°7 Tecnovigilancia ISP; F3 ninguna línea llega al mínimo
  de $10M), NO en `exclusion` (ese campo es solo contrato de suministro). No es bug.
- **3141-6-LE26 (PENDIENTE, error de escala):** único monto en las bases = nota de pedido de $33.500.000 (IVA incl.) → neto $28.151.260. Primero se guardó
  $28.151.260.504 (×1000), tras re-analizar quedó «28151.26» (÷1000) y `nivel_presupuesto_neto` en null → nivel MEDIO_BAJO sin presupuesto, no confiable.
  Falta ver en el código por qué cambia la escala (ojo regla «montos en miles ×1000» de 2026-10-29) y si una nota de pedido cuenta como presupuesto referencial.
- **1376-22-LE26:** las bases NO declaran presupuesto (hay instituciones que no lo ponen, dicho por el dueño); el $0 es correcto pero conviene mostrar «no declarado».
  El costeo trae «Presupuesto licitación neto $4.201.681» que no está en las bases (origen desconocido). PENDIENTE: ver cómo se muestra el sin presupuesto en pantalla.
- 3065-65-LE26: presupuesto $19.695 neto (EXCLUIDO), sin revisar contra bases. 3791-98, 4295-100 y 4044-70 siguen con «conteo de productos no cuadra» (V-21).

## 2026-11-30 (tarde, 2) — Prueba en el sitio ya desplegado (`7b336790`) con 3 vigentes de Carolina González, sin intervenir
Lanzadas con el botón desde Chrome: 539119-105-LP26, 1300-65-LP26, 2427-115-LE26 (Carolina Sepúlveda sin pendientes; las otras 19 sin
v4 de González están cerradas). Las 3 terminaron (366 s, 386 s y 198 s + ~5 min en fila). La fila funcionó («2 corriendo, 1 en fila»).
**Bien (contra bases):** pesos de criterios de las 3; productos y cantidades (4, 34 de 34 exactas sumando 5 hogares, 1).
**Corregidos el mismo día con OK del dueño (1 a 4; sin commit ni desplegar):** margen tolerado por código
(`detectarToleranciaPresupuesto`: «inadmisible solo si supera en más de X %» = REFERENCIAL con tope, y se limpian los textos de la IA que
decían tope duro); el nivel se sigue calculando con el total (regla aprobada, prueba Arica) pero el total ya no se publica como monto de
cada línea ni como «Línea 1» (los chips siguen mostrando un nivel por línea: decisión pendiente del dueño); subcriterios solo con número
si no suman más que su criterio y están escritos (`depurarSubfactores`; si venían «sobre 100» se calcula el peso real); tope de multas en
% del contrato por código (`detectarTopeMultasPorcentaje`, se muestra junto al otro y el estimado usa el menor).
Probado: tsc, 2.161 pruebas, las 3 reales sin IA; en 507 informes guardados: 5 con margen (revisados 5), 214 con tope en % (muestra
revisada), 14 de 84 con subcriterios pierden el número, 28 cambian de resumen. NO probado: análisis completo ni pantalla.
Los informes guardados no cambian hasta re-analizar.
**Regla del dueño (30-nov): no se analiza ni re-analiza una licitación DESCARTADA (ya no vale la pena).** Revisar el estado antes de lanzar.
**Re-análisis de las 3 de Carolina ya desplegado (`73ad9af4`)**, las tres ASIGNADO: 2427 quedó REFERENCIAL con margen 30 % (tope
$36,4M) en pantalla; 1300 sin monto repetido y resumen «en total (34 líneas…)» (34 cantidades iguales; el desglose «solo admin» aún
nombra «Línea N: $111,8M»); 539119 con tope de multa 15 % guardado (esta vez la IA no dio subfactores).
**CORREGIDO EN CÓDIGO (sin commit ni desplegar; 2427 NO re-analizada, falta OK del dueño):** causa confirmada en `descartarItemsInventados`
(`app/lib/viabilidad-v4/productos.ts` y espejo `app/lib/cv/v4/productos.ts`): la base de comparación incluía los `nombresApi`, así que un ítem
sin ficha cuyo nombre venía de la categoría mal clasificada de la API se «encontraba» a sí mismo. Ahora se descarta si su nombre coincide con el
`nombre` de una línea de la API cuya descripción no lo contiene y las bases (sin API) no lo mencionan. Tests nuevos en
`app/lib/__tests__/viabilidad-v4.test.mts` (48/48; 297 de viabilidad pasan; tsc limpio). Límite: si el ítem inventado no coincide
exactamente con un `nombre` de la API, el control sigue como antes. Para sanar 2427 hay que re-analizarla (decide el dueño).
**ERROR NUEVO (ya corregido arriba):** 2427 quedó con producto «Software de escáner o lector óptico (OCR)» (no está en las bases; es un tomógrafo
Arbotom). Origen probable, sin confirmar: el ítem mal clasificado de la API de MP (el control de inventados acepta nombres de la API).
Respondió el respaldo glm-4.5-air; bajó a MEDIO y los ítems del análisis quedan mal.
**Asesor:** 3978-26-LE26 y 1250360-1-LE26 sin criterios (grupo `admisibilidad_criterios` caído el 29-nov sin saldo; el informe se guarda
incompleto); 2831-51-LR26 y 966131-82-LR26 sin viabilidad (mismo corte). Sin analizar: falta OK del dueño.
**Detalle de lo encontrado (5 a 8 siguen pendientes):**
1. 2427: presupuesto marcado EXCLUYENTE en $28M; las bases dicen referencial e inadmisible solo si supera en más de 30 % ($36,4M).
2. 1300: adjudica por línea sin presupuesto por línea y `score.lineas` asigna el TOTAL ($111,8M neto) a cada una de las 34 (todas
   «Muy alto»); portada «Línea 1: $111,8M · 1 producto».
3. 539119: subfactores de sustentabilidad con 1 % cada uno (4 bajo un criterio de 2 %); las bases dan el 100 % con cumplir una. La
   comprobación no cubre subfactores.
4. 539119: multa muestra tope 60 días (correcto, está en las bases) pero omite el tope del 15 % del contrato (el chat también).
5. 1300: «Propuesta Técnica 60 %» no se aplana (`aplanarGrupos` no reconoce «propuesta»); es como la tabla de las bases.
6. 539119: pide confirmar el presupuesto («cita no encontrada») aunque el monto está en una tabla.
7. «En fila» convive con los textos «Analizando…» y «Leyendo los documentos…». Grupo ICA usa máx. 2 de 3 turnos aunque no haya otros.
8. VPS: `GLM_TEXT_MODEL_FALLBACK=glm-5` y sin FALLBACK2: 1300 costó US$0,42 (≈0,40 en dos llamadas glm-5); flashx se cortó varias veces.
El chat acertó en presupuesto de 2427, criterios y cantidades consultadas.

## 2026-11-30 (tarde) — Arregladas las fallas vistas en vivo y lo de varias a la vez (desplegado: `7b336790`)
Pedido del dueño («ya desplegué y cargué GLM, realiza lo necesario»). Lo desplegado en el VPS (`622c4a04`) NO incluye esto.
- **324:** lo que la tabla de una sola línea trae y la lista no, se suma (`sumarFaltantesDeTabla`); los grupos «Económico/Técnico/
  Complementarios» se muestran como sus criterios (`aplanarGrupos`).
- **Costeo:** si pasa de una hoja a por línea y nadie lo trabajó, se rearma; el mismo nombre en dos líneas son dos filas (solo si a esa
  línea le faltan). Los ítems del análisis escritos por la viabilidad se reemplazan aunque la lista nueva sea más corta.
- **Saldo de IA (`ia-saldo.ts`):** el corte caduca a los 5 min (texto y OCR); aviso en la campana a los superadmin de ICA (máx. 1 cada
  6 h); error que dice «sin saldo»; la cola al asignar espera sin gastar intentos y los cron se detienen.
- **Varias a la vez (`viabilidad-turnos.ts`):** tope general 3 (`VIABILIDAD_MAX_SIMULTANEAS`), una empresa no ocupa todos, entra primero
  la que menos tiene; el plazo máximo cuenta desde el turno; fase «En fila» en pantalla; registros con `[código · empresa N]`; el cupo
  mensual cuenta los análisis en curso y se revisa en serie; `deploy.sh` espera también los de clientes; el costo nombra el modelo real.
**Probado:** tsc; 2.142 pruebas. Re-análisis real de las dos a la vez desde el PC: 324 = 7 criterios, 27 productos (19+8), costeo 19+8,
27 ítems; 3920 = 7 criterios, 3 productos, costeo 3, 3 ítems (451 s y 501 s). En esa corrida la IA listó los 27 sola: la suma desde la
tabla solo está probada con pruebas. Respaldos `_respaldo_viab_*_301126(b).json`.
**NO probado:** la fila con más de 3 a la vez en el sitio, la pantalla «En fila», el aviso de saldo real ni `deploy.sh` en el VPS.
**Multiempresa:** turnos y cupo por empresa; el aviso de saldo solo a ICA (la cuenta de IA es de la plataforma). El tope vive en memoria
(un solo proceso); con más de una instancia hay que pasarlo a la base.
**Pendiente:** GLM flashx se detuvo varias veces («stream sin datos 45s» / tope 200 s) y suma minutos; OCR que se repite en cada análisis;
118 filas viejas en `puente_cola`; la cola al asignar sigue en memoria.

## 2026-11-30 — Re-análisis real de 324 y 3920 (a la vez, desde el PC con código nuevo) + revisión de la consola del VPS
Respaldo previo en `scripts/scratch/_respaldo_viab_<código>_301126.json`. Los arreglos del día ya están en git (commit `a53c07b7`
«viabilidad», en origin/master; reemplaza el «sin commit» de abajo). El VPS sigue en `a51b4346`: sin desplegar.
- **3920 bien:** 35/20/20/10/5/5/5, 3 productos, costeo de 3 filas. **Mal:** `analisis_ia_licitacion` quedó con los 10 ítems falsos
  (`volcarManifiestoAItems` no reemplaza si la lista nueva es más corta). 533 s (231 s releyendo con OCR dos PDF).
- **324 incompleta** (264 s): criterios agrupados 50/47/3 (los 7 reales quedaron como subfactores). Productos **18 de 27**: faltan los 9
  de moto y cuatrimoto, aunque el lector de planillas los tenía (se descartó por «perdería las líneas»); los controles nuevos no actúan
  porque están las dos líneas. El «19 y 8» anterior era solo de la relectura aislada. Costeo mezclado: hoja vieja «Costeo» + LINEA1/2, 13
  filas, sigue `suma_alzada` (0 filas con precio).
- **VPS:** Z.AI sin saldo (errores desde el 27-nov, masivos 29–30; fallaron ambas hoy en el sitio, ~15 min cada una); la cola lo mostraba
  como «Gemini no respondió»; los cortes `glmOcrSinSaldo`/`textoPrincipalSinSaldo` no se apagan hasta reiniciar (OCR seguía cortado a las
  12:51 UTC). 118 filas PENDIENTE en `puente_cola` (110 ya con informe; automatización pausada).
- **Varias a la vez / multiempresa (pendiente):** solo la cola al asignar es de a una; botón e informe de clientes sin tope global; cupo
  mensual se puede pasar con arranques simultáneos (`estadoCupo` cuenta solo terminados); registros sin código ni cliente; `deploy.sh` no
  espera `cliente_viabilidad_jobs` ni la cola en memoria; una sola cuenta de IA para todos; el costo registra como flashx el respaldo glm-4.7.
**Pendiente (sin OK aún):** lo anterior + reiniciar la app del VPS + corregir costeo e ítems de las dos.

## 2026-11-30 — Diagnóstico: criterios inventados y líneas perdidas (324-57-LP26, 3920-26-LR26). SIN arreglar
Solo lectura en la BD; no se usó IA ni se re-analizó.
- **Criterios:** el prompt (`viabilidad-v4/prompt-v4.ts` y copia `cv/`, regla «PTOS») trae un ejemplo con precio 40, garantía técnica 15,
  plazo 30 y «x 100 x 0,40»; `glm-4.7-flashx` lo devuelve como si fuera de las bases. Las citas pasan porque solo se comprueba que la
  frase exista, no que contenga el porcentaje. Real 3920: 35/20/20/10/5/5/5; real 324: 50 precio, 20 garantía, 18 plazo y 4 de 3 %.
- 324 además: la tabla (carácter 44.388) nunca llegó al modelo: `2084-2~1.PDF` sin categoría → `recortarDocsParaAnalisis` lo corta a 15.000.
  3920 sí la recibió completa (`docs_hash` igual).
- 17 de 502 informes v4 repiten 40/15/30; en 14 no se encontraron esos % en el texto (búsqueda simple, revisar uno por uno).
- **Líneas 324:** el lector de planillas saca 15 ítems solo de `EETT_LINEA_1.pdf` (de `EETT_LINEA_2.pdf` no saca nada) y reemplaza la lista;
  nada avisa que la API y el presupuesto tienen 2 líneas. Lo correcto es 19 en L1 (faltan 3 vehículos y la maleta ATV) y 8 en L2.
- **3920 productos:** desde `ANEXOS_Maquinaria.docx` salen filas de especificaciones como productos (son 2 + 1 camiones y 1 motoniveladora).
- El chat acierta: manda todo el texto sin corte por documento (hasta 350.000), con Kimi K2.6 y una sola pregunta.

### Arreglado el mismo día (sin commit ni desplegar)
**Regla del dueño: «que eso no pase y la IA no invente nada».** Un dato de la IA solo vale si se puede comprobar en las bases.
En los dos motores (`viabilidad-ia.ts` y `cv/viabilidad-ia.ts`):
- Prompts sin ponderaciones ni nombres de ejemplo, más la regla «cero inventos».
- `criterios-verificacion.ts`: cada % debe estar escrito junto a su criterio. Si no: se relee solo la pauta (glm-4.7); si tampoco,
  no se muestra (queda `ponderacion_sin_respaldo`; con la mitad o más sin respaldo cae la lista), se vacían las jugadas y va a revisión.
- Un documento con la pauta de evaluación no se recorta a 15.000.
- `manifiesto-por-linea.ts`: si faltan líneas (presupuesto por línea o documentos «LINEA_n», solo adjudicación por línea) o la lista es
  una tabla de requisitos, se leen productos por línea; solo entra lo copiado de las bases, la cantidad es la escrita (si no, vacía) y
  lo ya leído no se pierde. Más de 12 líneas o 80 productos: solo avisa.
- Lector de planillas: mismo nombre y cantidad con otra ficha = otro producto.
- Presupuesto: si el total es el monto de una sola línea, vale la suma.
**Probado:** tsc; 2.120 pruebas (nuevas en `viabilidad-sin-inventos.test.mts`); sobre 507 informes guardados, la comprobación marca 64 de
484 (se revisó una muestra: puede haber algún falso positivo, que se relee), el detector de requisitos marca solo 3920, y la lectura de
planillas cambia en 3 (1028897-47, 3035-12 sin revisar una a una; 324). Relecturas con IA real: 3920 = 35/20/20/10/5/5/5 y 3 productos;
324 = 50/20/18/3/3/3/3, L1 19 y L2 8 (cantidad vacía en el equipamiento del sedán: no está escrita por producto).
**NO probado:** análisis completo de punta a punta ni la pantalla. No se guardó ningún informe: los viejos siguen mal hasta re-analizar.
**No cubierto:** la comprobación es de porcentajes, productos y total; textos libres (forma de aplicación, estrategia) no se comprueban.
**Multiempresa:** igual para todas las empresas (mismos módulos en el motor de clientes); sin datos de empresa en el código.

## 2026-11-26 — Prueba LICITANK vs Comercial MP (1548962-3-LE26) + grupo crítico con 3 intentos
**Prueba (producción, dueño lanzó las dos desde pantalla):** lectura de documentos COMPARTIDA (`documentos_cache` cliente_id 0; MP no releyó nada, fue directo a «analizando_ia»); veredicto separado (`viabilidad_licitacion` vs `cliente_viabilidad_v4`). Resultado casi idéntico: MEDIO_BAJO, L1 $25.692.437 neto, 30 productos, REVISION_HUMANA, mismas reglas V-21/V-25/V-26; difiere en citas no verificadas (7 vs 5) y MP no trae `_reglas_activas` (ICA 21). La de MP tardó ~7 min y falló una vez («no se puede completar», texto no guardado; sospecha: grupo crítico caído en 2 intentos).
**Cambio:** en `viabilidad-ia.ts` y `cv/viabilidad-ia.ts`, los grupos críticos (`decisiones`, `productos`) hacen 3 intentos en vez de 2 antes de tumbar el análisis. Causa del error NO confirmada. Sin desplegar. Idea abierta: compartir entre empresas los hechos de la licitación y que cada una corra solo su síntesis (más rápido).

## 2026-11-25 — La viabilidad ya no genera el Excel COSTEO_*.xlsx en los documentos (pedido del dueño)
**Regla:** `analizarYGuardarViabilidadIAImpl` (`viabilidad-ia.ts`) ya no llama a `autoGenerarCosteo` (se borró junto a `cotizarPreciosManifiesto`). El costeo digital del negocio (`actualizarCosteosTrasReanalisis`) y el volcado de ítems siguen. **Decisión (dueño, 25-nov): «nos quedamos solo con el costeo digital».** Se borró la ruta `/api/documentos/generar-costeo`, los botones «Regenerar» (DocumentosSection) y «Productos a costeo» (GestionAside, ya estaba oculto) y su regla en `modulos.ts`. `generar-costeo.ts` (la librería) se conserva: la usan el costeo digital y «exportar Excel» del editor. No volver a generar un COSTEO_*.xlsx automático en Documentos.
**Costeo digital (aclarado el mismo día):** no se guarda al terminar la viabilidad; se arma al abrir la pestaña Costeo desde el informe (`estadoDesdeViabilidad`) y el re-análisis lo actualiza si ya está guardado. Los anexos toman precios primero del costeo digital; el xlsx en Documentos Propios era solo respaldo. Sin viabilidad, la pestaña muestra la alerta «Ojo: no tienes costeo si no realizas la viabilidad» (`CosteoEditorCard.tsx`).
**Pendiente:** sin desplegar; los `COSTEO_*.xlsx` ya subidos siguen en los documentos de cada licitación (no se borraron). `cv/viabilidad-ia.ts` ya no lo generaba (queda su función muerta).

## 2026-11-25 — Cadena de IA de la viabilidad (pedido del dueño) + Gemini fuera de Compras
**Regla:** la viabilidad (`viabilidad-ia.ts` y `cv/viabilidad-ia.ts`) corre GLM de la más barata a la más cara SIN glm-5.2 (flashx → glm-4.5-air → glm-4.7), si todas caen o se pasan de tiempo salta a Kimi (`kimi`) y al final Gemini. DeepSeek ya no entra. Flag `cadenaViabilidad` en `crearChatIA` (`gemini.ts`, `cfgViabilidadRespaldos`); manda sobre `soloGlm`/`deepSeekUltimoRecurso`/`geminiUltimoRecurso`.
**Gemini sale de Compras:** el pareo de cotizaciones corre solo con glm-4.7 y el agente de documentos de Compras queda apagado (`agenteDocumentosDisponible` = false; pasarlo a otra IA queda pendiente si se quiere de vuelta). Gemini solo queda como último eslabón de la viabilidad.
**Pendiente:** sin desplegar ni probar con una licitación real; Kimi razona en `high` (lento) y el corte por inactividad es de 45 s. Inventario por IA: `docs/uso-de-ia-por-proveedor.pdf`.

## 2026-11-23 — «Requisitos generales de los productos»: 227 citas en 3708-49-LE26 (obra vial, Pitrufquén)
La segunda pasada (`completarCaracteristicasLiterales`) corre una vez por ítem y las EETT se remiten entre sí («Ídem Ítem 1.0.1»):
el mismo párrafo llegaba N veces, mezclado con detalles constructivos (curado de hormigón, riego de liga), y la «Cita» era el propio
texto (solo prueba que existe en el PDF). **Regla:** `depurarRequisitosGenerales` (`viabilidad-v4/productos.ts`) quita los no hallados
literales, deja de la segunda pasada solo lo que habla de garantía/capacitación/manuales/certificados/mantención/documentación/
entrega/ensayes, y junta repetidos (si venía de varios productos pasa a general). Sobre el informe guardado: 227 → 42.
**Segunda vuelta (mismo día):** re-analizada, la IA devolvió solo 2 (la lista del modelo cambia entre corridas con las mismas bases).
Se agregó `extraerRequisitosGeneralesDeBases` (barrido SIN IA de las BASES_TECNICAS: frases con verbo de obligación + garantía/
capacitación/manual/certificado/ensaye/mantención/libro de obras…; excluye garantías de la oferta; literal, siempre verificable) que se
une a lo del modelo: 3708-49-LE26 quedó en 15, todos con página (BD de producción re-analizada). El piso ya no depende del modelo.
**Misma regla para los clientes (dueño: «para toda la plataforma y las empresas que compren el sistema»):** copiado a
`cv/v4/productos.ts` y conectado en `cv/viabilidad-ia.ts` (motor de clientes); tsc OK, sin probar con un cliente real.
**Pendiente:** sin desplegar; el barrido no capta frases sin
punto final ni listas sueltas («Mantener PROFESIONAL…», «Pagos de derechos Municipales…»: esas dependen del modelo). Sin decidir (dueño): excluir/bajar obras civiles con mano de obra para empresas que solo venden productos (hoy
OBRA_CIVIL «no excluye en esta versión») y la tarjeta «OPORTUNIDAD DE PRECIO» que contradice el MEDIO_BAJO.

## 2026-11-13 — «La o las propuestas» y una tabla de acopio se leían como «por línea»; la confirmación ya no se pierde
Caso real: 1024-61-LP26 (Vialidad Tarapacá, 466 barreras tipo F + 466 captafaros). El informe la daba POR_LINEAS
(regla 3) con la frase tipo de las bases MOP «Se adjudicará a la o las propuestas más ventajosas», etiquetada
TOTAL_O_PARCIAL. Las bases no permiten repartir: Anexo 2 con un único «VALOR TOTAL DE SU OFERTA», precio evaluado
sobre el total, un solo plazo «para la totalidad del producto», garantía 5 % del total, sin variación de cantidades.
**Regla / decisión (dueño, 13-nov: «que diga global y que el sistema aprenda, sin eliminar conocimiento»):**
1. TOTAL_O_PARCIAL cuenta solo si la frase dice que se puede adjudicar UNA PARTE (parcial, parte, alguna/s, varias,
   línea, ítem, lote, categoría, cobertura, múltiple, más de un, uno o más oferentes/proveedores, independiente,
   separado, distinto) y no habla de descargos, multas, sanciones, incumplimiento o inadmisibilidad.
   `hablaDeAdjudicarParte` en `viabilidad-v4/adjudicacion.ts` (copia idéntica en `cv/v4/`). Revisadas las 73 frases
   guardadas: además de 1024 no cuentan «aceptar cualquiera… o rechazarlas todas» (2744-38), «adjudicar a cualquiera
   de las ofertas» (3748-24) y los «total o parcial» de descargos/multas/inadmisible (3587-24, 3996-47, 4559-37,
   634-96, 2711-27).
2. ADJUDICA_POR_LINEA (del modelo o del lector de cláusulas) cuenta solo si la frase NOMBRA qué se adjudica aparte:
   línea, ítem, lote, rubro, grupo, familia, categoría, partida, «opción N», múltiple, «más de un proveedor»…
   (`nombraUnidadDeAdjudicacion`). El 2.º análisis de 1024 citó la tabla de ACOPIO («Rol Camino … A-65 … 333 un
   Barreras de hormigón») como «se adjudica por línea». De 234 frases guardadas que cuentan, solo salen esa y «se
   adjudicará a la que ofrezca…» (2403-77-LE26). Las de los detectores no pasan por el filtro.
3. `detectarOfertaTotalUnico` (`planilla-costeo-parser.ts`) reconoce el pie «VALOR TOTAL OFERTA NETO / VALOR TOTAL
   OFERTA CON IVA» (exige «oferta» en los dos: sin eso calzaban encabezados de columna por ítem, 1191688-75-LP26).
   Sobre 408 licitaciones solo cambian 1024-48, -58 y -61-LP26 (misma plantilla Vialidad Tarapacá). Solo afecta cómo se
   COTIZA (costeo de total único), no la adjudicación.
4. **La confirmación del equipo sobrevive al re-análisis** (`conservarConfirmacionAdjudicacion`, llamada en
   `analizarYGuardarViabilidadIAImpl` de `viabilidad-ia.ts`): antes el re-análisis pisaba el informe entero y se
   perdía lo confirmado en el visor (regla CONFIRMADA). Ahora se mantiene y lo que dijo la IA queda en
   `adjudicacion.segun_ia`. La copia `cv/` no tiene confirmación de adjudicación: no se tocó su flujo.
**Probado y RETIRADO el mismo día: «regla 8» (total único sin señal por línea = GLOBAL).** Se alcanzó a desplegar
(a94a2b3). Lo desmiente 3328-82-LE26: su anexo cierra con un solo NETO/IVA/TOTAL y se adjudicó a 4 proveedores
(4 OC), y Alexis Tobar ya la había confirmado POR_LINEAS en el visor. El total al pie dice cómo se COTIZA, no a
cuántos se adjudica (regla madre de los dos ejes). No volver a proponerla.
**Medido** (`scripts/scratch/_adj_antes_despues_1311.mts`, decisor de 8920bef vs el nuevo sobre 408 informes v4):
cambian 3, todas POR_LINEAS → NO_CLARO: 1024-61 (frase tipo + tabla de acopio), 3587-24-LP26 y 3996-47-LE26 (decidían
por «total o parcial» de descargos de multas; 3587 probablemente sí es por ítem —«Se adjudicará cada ítem…», la IA lo
marcó PARCIAL—). 3587 y 3996 están DESCARTADAS: no se re-analizaron ni se tocaron en la BD.
**Hecho con 1024-61:** re-análisis con IA desde el PC (dio POR_LINEAS por la tabla de acopio → origen del filtro 2);
luego otro análisis en el VPS dio GLOBAL por la regla 8; al final se re-decidió sin IA con el código nuevo
(NO_CLARO) y se registró la confirmación GLOBAL del dueño (regla CONFIRMADA, «Dueño (pedido a Claude)», sin
usuario_id; `scripts/scratch/_1024_confirmar.mts`, respaldos `_respaldo_viab_1024-61-LP26_*_131126.json`). Costeo
de 1 hoja «Costeo» con los 2 ítems (respaldo del de 2 hojas en `_respaldo_COSTEO_1024-61-LP26_2026-11-13.xlsx`).
`gold-v4.json`: 1024-61 espera NO_CLARO por código (nunca POR_LINEAS).
**Verificado:** test `adjudicacion-total-o-parcial.test.mts` (frases reales, detector, confirmación), 1.822 tests, tsc.

## 2026-10-29 — PDF escaneado sin leer contaba como «leído»: nunca iba a OCR y el informe decía «lectura completa»
Pedido del dueño: «que lea siempre los documentos en su totalidad; si falla, que reintente con GLM o Kimi».
`largoTextoReal` (`viabilidad-ia.ts` y `cv/viabilidad-ia.ts`, desde 88076a6 del 22-oct) tenía la regex sin
barras (`/[[P[ÁA]GINA[^]]*]]/`) y NO quitaba los marcadores `[[PÁGINA N]]`: un escaneado guardado con solo
marcadores (≥4 páginas ≈ 50 chars) pasaba por leído → se reusaba la caché, no iba a GLM-OCR ni a la 2.ª pasada de
críticos. `evaluarCoberturaLectura` (`lectura-documentos.ts`) medía el largo bruto: mismo efecto en el portero.
Medido (solo lectura, `scripts/scratch/_audit_cob2.mts` / `_audit_cob3.mts`): 338 documentos de licitaciones con
negocio tienen <50 chars reales y la cobertura los cuenta como leídos (141 son bases/anexos/EETT); 23 informes dicen
«completa» con un crítico sin texto (4 v4: 387-55-LE26 bases adm. 11 MB, 377-48-LE26, 1095439-28-LP26, 3328-82-LE26).
Arreglo: regex con barras en las dos copias y cobertura sin marcadores. Test nuevo en `lectura-documentos.test.mts`.
**Verificado:** 1.643 tests, tsc. NO desplegado; los informes guardados no cambian hasta re-analizar.
**Pendiente (lectura, sin decidir):** (1) .zip/.rar no se descomprimen y cuentan como «no legibles» (no falla):
3443-44-LP26 tiene las EETT dentro de un .zip, 2928-26-LR26 los anexos editables. (2) Imágenes .jpg/.jpeg no van a
GLM-OCR (2827-72-LP26: certificado de disponibilidad presupuestaria en .jpg). (3) `.odt/.ods` y archivos sin extensión
(«download») se ignoran en silencio: `esFormatoLegible` devuelve false para todo lo que no está en la lista, contra lo
que dice su comentario. (4) `noRequiereOCR` decide por nombre («imagen», «planta»): 2950-49-LE26
«IMAGEN_DEL_ITEM_N°29_DEL_ANEXO_ECONÓMICO.pdf» no se OCR-eó. (5) La cadena de OCR es GLM-OCR → Tesseract; Kimi no
está (habría que ver si la cuenta tiene modelo con visión). (6) `recortarDocsParaAnalisis` corta anexos no protegidos
a 15k y el total a 350k sin dejarlo en el informe (el resultado se descarta): 109 licitaciones con negocio pasan el
tope (varias por Word con base64 sin limpiar, ver documentos-ocr.md) y 569 tienen algún anexo cortado. El chatbot
responde bien porque recibe los documentos para UNA pregunta; la viabilidad pide ~40 campos en una sola respuesta.

## 2026-10-29 — Auditoría del presupuesto guardado (solo lectura, `scripts/scratch/_audit_viab_presupuesto.mts`)
Sobre 1.133 informes v4. Errores que el código ACTUAL todavía comete (probado con `_audit_monto_actual.mts`):
- Monto por línea en miles sin «M$» en la frase: 1057898-88-LP26, -103-LP26, -74-LE26 (Salud Ñuble, «VALOR TOTAL
  IVA INCLUIDO $ 10.710» = $10.710.000) → tope de línea ÷1000; suma de líneas ≈ total/1000 y nadie lo corrige.
- Frase sin cifra: 2905-52-LE26 «…en el numeral 13 de las presentes Bases» → presupuesto total $13 (toma el 13).
- Bruto del modelo distinto del texto dentro de ×0,5–×2 manda el modelo: 2711-19-LP26 texto $72.911.000, guardado
  $61.163.293; 1057898-74-LE26 texto $14.544.000, guardado $17.287.376 (le sumó IVA).
- Montos por línea marcados «(neto)» quedan en `presupuesto_linea` sin la marca y el costeo/Motor Comercial los
  vuelve a dividir por 1,19 (1488-39-LE26, negocio 1486: tope de cada hoja 16 % más bajo).
Ya arreglados en el código pero guardados mal (falta re-analizar): «millones» ×1.000.000 en 2730-133-LE26 (negocio
1453, costeo por línea con topes de $15 billones) y 1002588-103-LE26.
Costeo (146 guardados): 8 tienen más filas vendibles que la viabilidad (1002588-102 +14 postulado, 4697-25 +8,
2446-225 +7, 5040-11 +5, 701426-14 +4); 9 costos adicionales y 5 filas de Compras (no se venden, correcto).
**Arreglado (dueño, 29-oct, «sí, arréglalos»)** en `viabilidad-v4/presupuesto.ts` (copia idéntica `cv/v4/`) y en el
bloque P2 de `viabilidad-ia.ts` / `cv/viabilidad-ia.ts`:
1. `interpretarMonto`: una cifra sin «$», sin puntos de miles y menor a 100.000 no es monto (el «13» del numeral).
   Un total del modelo bajo $100.000 sin cifra en el texto se descarta.
2. `escalarLineasEnMiles`: si ninguna línea llega a $1M y la suma ×1.000 da el total (±2 %), ×1.000.
3. `brutoDesdeTexto`: el monto citado manda sobre el `bruto` del modelo si difieren más de 1 % (antes solo fuera de
   ×0,5–×2); texto «neto» → ×1,19 salvo exento; con DOS montos distintos en el texto no decide (queda el modelo).
   Revisado en las bases de 9 casos dudosos (3328-82, 745712-26, 2289-52, 2785-90, 2424-90, 3587-24, 4777-28,
   4592-20, 1057898-74): en todos el texto tenía razón (el modelo había sumado o quitado IVA).
4. `interpretarPorLinea`: `monto_pesos` va siempre CON IVA (línea «(neto)» → ×1,19, salvo exento); `neto` igual.
5. Sin total en el texto y con ≥2 montos por línea, el total es la suma de las líneas («RESERVADO / NO INFORMADO»:
   1388961-49, 1414396-26, 2320-32, 1079694-51, 564162-120 quedaban con presupuesto $0).
**Verificado:** test nuevo `presupuesto-lectura-montos.test.mts` (casos reales), 1.651 tests, tsc. Barrido sobre los
327 informes v4 con `_presupuesto_antes_despues.mts` (solo lectura): cambian 19 totales y 8 informes en montos por línea,
revisados. NO desplegado; los informes guardados siguen mal hasta re-analizarlos (pedir OK: gasta IA y toca el costeo).
**Re-análisis (dueño, 29-oct: «solo las activas, asignadas, en proceso o que se pueda trabajar; cerradas, revocadas o desiertas no»):**
de las 25 licitaciones con presupuesto cambiado, solo 5 son ASIGNADO con la licitación Publicada: 1057898-103-LP26,
1063534-9-LE26, 1079694-51-LE26, 3587-24-LP26 y 564162-120-LE26; se re-analizaron desde el PC con el código nuevo
(`scripts/scratch/_reanalizar_lote_291026.mts`, respaldos en `respaldos_reanalisis_291026/`). El resto NO se tocó:
Cerradas/Descartadas (incl. 2424-90 y 2785-90, abiertas en MP pero descartadas por el equipo), Desierta (1057898-88),
Adjudicada (3328-82) y Postuladas (2730-133, 1414396-26). Resultado: 1057898-103 líneas en pesos reales ($77,6M…),
1063534-9 $14.129.000, 3587-24 $141.662.000 (la IA marcó sin IVA: neto = bruto, las bases no dicen), 564162-120 $10.901.000.
**Hallazgo en el re-análisis:** en 1079694-51-LE26 la IA antepuso un «M$» que las bases no escriben («M$ 1.000.000» sobre la frase
«…$1.000.000») y el total salió $8.799 millones. Dos guardias nuevos (`presupuesto.ts`, copia `cv/v4/`): (a) si la frase citada
trae la misma cifra y NO trae marca de miles, el «M$» es del modelo y se lee en pesos; (b) `totalPorEscalaDeLineas`: si total y
suma de líneas difieren ×300–3.000, manda la suma (quedó $11.569.000). Re-analizado de nuevo con el guardia: OK.
La lectura de la IA no es determinista: la corrida anterior de esa misma licitación había leído las líneas sin «M$».
**Verificado:** 1.654 tests, tsc. NO desplegado (si otro re-análisis corre en el VPS antes del deploy, vuelve el código viejo).
Costeo: solo 564162-120 (negocio 1640) tiene costeo; sus 4 hojas y topes no cambiaron, no había alertas que recalcular.

## 2026-10-28 — El radar no recibía licitaciones: el intake no corría desde el 22-oct; prefiltro pasa a Kimi
Caso real: «no caen licitaciones de maquinaria». El scheduler del VPS llama a todos los cron con POST y
`/api/cron/alertas` (intake) solo exportaba GET → 405 en cada corrida. Antes del 22-oct el intake lo hacía otro
disparador (GET) contra la BD de Bluehost; al pasar la BD al VPS quedó sin nadie. Síntoma en BD: 128 de 170 palabras
clave con `ultima_busqueda` congelada en el 22-oct 11:00, y solo entraban al radar las que re-matcheaba el job
«enriquecer» (:30) → ~12 licitaciones/día en vez de ~80. Medido el 28-oct (solo lectura, API real + palabras clave
reales): 276 licitaciones calzan y no estaban en el radar (p. ej. 1173467-1-LE26 maquinaria agrícola, 3920-26-LR26
maquinaria vial). Arreglo: `export const POST = GET` en `app/api/cron/alertas/route.ts`.
Prefiltro: corría con el proveedor de texto por defecto (glm-4.7-flashx, no DeepSeek) y dejaba pasar convenios de
suministro explícitos. Ahora `prefiltro.ts` usa Kimi (`proveedorPreferido:'kimi'`, esfuerzo low, 16k tokens; si Kimi
falla cae a la cadena GLM) y guarda en `modelo` el que respondió de verdad.
**Regla / decisión (dueño, 28-oct):** el prefiltro va con Kimi.
**Verificado:** tsc; POST === GET al importar la ruta; prefiltro Kimi sobre 16 casos reales SIN guardar
(`scripts/scratch/probar-prefiltro-kimi.mts`): ~57 s y ~$0,066 por lote de 15; maquinaria agrícola/vial/reciclaje → PASA,
mantención de maquinarias → EXCLUIDO, 4 convenios de insumos médicos que GLM pasaba → EXCLUIDO. Diagnóstico:
`scripts/scratch/diag-intake-radar.mts`. NO desplegado ni corrido el intake en producción.
**Verificado en producción (28-oct, corrida de las 16:00 tras el deploy):** las 170 palabras clave buscadas, 0
congeladas; entraron 223 licitaciones nuevas al radar (212 aún abiertas), entre ellas 1173467-1-LE26 y 3920-26-LR26.
**Verificado 29-oct (solo lectura):** desde el fix entraron 2.419 licitaciones distintas (888 abiertas); el prefiltro
las decidió con Kimi (`kimi-k3` 314 filas vs 13 con respaldo GLM) y solo quedan 16 pendientes del cliente 1. Las corridas
normales traen 2–14; los picos (28-oct 16:00 = 1.268, 29-oct 00:00 = 823, 12:00 = 304) son en su mayoría licitaciones
publicadas antes del 27-oct (890/782/269): rezago, probablemente por los días que la API de MP devuelve vacíos por 429.
Causa del rezago NO confirmada. Scripts: `scripts/scratch/radar-conteo*.mts`.
**Pendiente (antes):** confirmar que el prefiltro de las 17:00 las decidió con Kimi (columna `modelo`) — ya confirmado. La API de MP devuelve 429 a las 16 consultas en paralelo de `obtenerUltimosDias` (tras 3
reintentos un día queda vacío en silencio) — no se tocó. Si sigue existiendo el disparador externo viejo (cron-job.org
u otro), apunta a la BD de respaldo: apagarlo.

## 2026-10-28 (noche) — COTIZAR_TOTALIDAD tiene que hablar de totalidad; «un solo oferente por familia» es por línea
Revisión de los 13 GLOBAL «por regla 2» con señales por línea, contra el texto de sus bases. La IA etiquetaba como
COTIZAR_TOTALIDAD frases que no dicen ofertar todo («oferta seria, única…» 2744-38-LE26, «Ofertar de acuerdo a lo
requerido» 734-63-LE26, «sumatoria de los ítems» / «todas las partidas y adicionales» / tabla de plazos 701426-14-LP26,
«todos los gastos asociados» 1042-15-LE26) y la regla 2 las volvía GLOBAL. En `viabilidad-v4/adjudicacion.ts` (y la
copia `cv/v4/`, idéntica): `hablaDeTotalidad` exige totalidad / todos los productos-ítems-líneas / 100 % / completa /
parcial / íntegro / el total (global) de / alguno de; «la familia» cuenta como línea; ADJUDICA_GLOBAL con «un solo
oferente POR línea/familia/lote» no cuenta (1057898-103 y -112-LP26, Salud Ñuble).
**Regla / decisión (dueño, 28-oct):** 1 línea en la API = GLOBAL; con más de una, las bases deciden según el prompt.
Esto no cambia: solo filtra qué frases de las bases cuentan.
**Verificado:** 1628 tests, tsc; decisor HEAD vs nuevo sobre las evidencias guardadas de 284 informes v4: cambian 9,
revisados uno a uno (6 → POR_LINEAS, 3 → NO_CLARO de 1 línea o sin frase; con la API real esos 1-línea siguen GLOBAL);
golden con evidencias v4: 3/3 igual. Siguen bien en GLOBAL 2950-49, 2709-83, 2981-293, 3712-74, 2730-133, 4055-87,
1488-39. Script: `scripts/scratch/_adjudicacion_antes_despues.mts`.
**Re-analizadas (28-oct, desde el PC con el código de a763ba2, `scripts/scratch/_reanalizar_lote_281026.mts`,
respaldos en `respaldos_reanalisis_281026/`):** 1028897-42, 2744-38, 734-63, 701426-14, 1057898-103 y -112 → las 6
POR_LINEAS. 2744-38 ($18,5M neto) y 734-63 (contrato de suministro) quedan EXCLUIDO por sus propias reglas (F3 y
suministro), no por la adjudicación.
**Pendiente:** 3434-14-LE26 sigue GLOBAL: «Licitación por Línea… no oferte la totalidad de los productos» — la IA no
sacó la frase «por línea» como evidencia; la totalidad sola es ambigua. 1426099-12-LE26 («servicio íntegro», 3 centros
con presupuesto propio) sigue GLOBAL, dudoso.

## 2026-10-28 (noche) — 1028897-42-LP26 salía GLOBAL siendo por línea; presupuestos de $29 guardados
Caso real: 1028897-42-LP26 (3 líneas con presupuesto propio, «línea a la cual postula»). El detector de cláusulas
tomó «se debe ofertar y valorizar cada bien requerido» como COTIZAR_TOTALIDAD y la regla 2 la volvía GLOBAL →
score por PROYECTO ($108,9M). `totalidadDentroDeLinea` (`viabilidad-v4/adjudicacion.ts` y `cv/v4/`) ahora también
reconoce «ofertar/valorizar/cotizar cada bien/producto/artículo»; sin el verbo no («ficha técnica de cada producto»,
1013353-36-LP26, sigue GLOBAL). Medido sobre 284 informes v4: solo cambia 1028897.
**Verificado:** tests de adjudicación (58/58) y tsc; NO re-analizada (el informe guardado sigue GLOBAL hasta re-analizar
con el código desplegado).
**Pendiente:** (1) los GLOBAL dudosos se resolvieron en la entrada siguiente («COTIZAR_TOTALIDAD tiene que hablar
de totalidad»). (2) Presupuesto guardado mal leído (puntos de miles
como decimales) en 2736-44-LE26 ($29), 3729-86-LE26 y 1126920-34-LE26, los tres en nivel EXCLUIDO; el código ya lo
arregla — `scripts/scratch/_presupuesto_descuadrado.mjs`. **Hecho 28-oct:** re-analizadas; 2736-44 = $34.025.543
(neto $28.592.893, nivel BAJO), 3729-86 = $9.711.460 y 1126920-34 = $8.628.000 (estas dos siguen EXCLUIDO, ahora con
razón: F3, bajo $10M neto). Alertas del Motor Comercial recalculadas (`_recalcular_alertas_29.mts`): el «Sobre
presupuesto» de 2736-44 (negocio 1525) desapareció. Ojo: las alertas del costeo solo se recalculan al cambiar un precio
o subir costeo; re-analizar la viabilidad no las refresca.

## 2026-10-28 (tarde) — 2446-307-LE26: $28 billones y el ítem 5 del Formulario N°4 perdido
Re-análisis de las 16:38 (VPS): presupuesto bruto 28.003.098.000.000 y manifiesto de 43 (faltaba «Juego de
herramientas de 151 piezas»); el costeo digital quedó con 43 filas desordenadas y 5 hojas vacías (Línea 2, 4, 5,
6 y 37). Dos causas generales:
1. `interpretarMonto` (`viabilidad-v4/presupuesto.ts` y `cv/v4/`) multiplicaba ×1.000.000 por la palabra
   «millones» de la glosa en letras («$28.003.098.-(Veintiocho millones…)»). Ahora «millones» solo multiplica
   una cifra menor a 1.000.000 (igual que el tope del «M$»). El arreglo del bruto descuadrado (×0,5–×2) usaba
   ese mismo monto malo para «corregir» al modelo.
2. El filtro de «ítems inventados» (`descartarItemsInventados`) se aplicaba también al manifiesto que sale de
   la planilla de un documento de la licitación, y el ítem 5 («DADOS REG. DE 6PT. DE 13-1/4" DR.: 4-4.5-5…14mm»)
   no calzaba palabra a palabra. Ya no se aplica cuando el manifiesto viene de `tabla_canonica` o de una
   planilla que no es un `COSTEO_` propio (`viabilidad-ia.ts` y `cv/viabilidad-ia.ts`).
**Verificado:** re-análisis local contra la BD del VPS: 44 ítems desde el Formulario N°4, conteo cuadra (F4 44 ·
PROYECTO 44 · API 44), bruto $28.003.098, neto $23.532.015, nivel ALTO. Costeo del negocio 1522: 44 filas en el
orden del F4, una sola hoja, precios y links intactos (`scripts/scratch/_2446_307_ordenar_costeo.mts`).
Tests 1.624/1.624. **Pendiente:** desplegar (si no, otro re-análisis en el VPS vuelve a dejar 43 y $28 billones).
El dueño habló de «34 ítems»: el Formulario N°4 trae 44 (y la API 44 líneas).

## 2026-10-28 — 3712: presupuesto por línea del convenio con UNA línea en la API + .dotx sin leer
Caso real: 3712-74-LP26 (negocio 1511). La tarjeta de viabilidad mostraba bien el total ($93.503.799 IVA
incl.), pero `presupuesto.por_linea_interpretado` traía L1/L2/L3 = las «líneas de intervención» del convenio
(Correspondencia_3837.pdf: M$ 28.097 / 40.294 / 25.113) y el manifiesto `presupuesto_linea` = 28.097.000:
la única hoja del costeo tomaba $23,6M neto de tope en vez de $78,6M (Consuelo lo escribió a mano en la
versión 5). Ahora, si la API trae una sola línea, no hay presupuesto por línea (`viabilidad-ia.ts` y
`cv/viabilidad-ia.ts`, junto a `por_linea_interpretado`). Además el `.dotx` («Anexos_editables_….dotx»)
salía `metodo=error` en cada análisis: `document-extraction.ts` ya lo lee con mammoth (mismo zip que .docx)
y `lectura-documentos.ts` lo cuenta como legible. Lo que contiene ya venía en las bases (Anexo económico de
39 insumos), así que el conteo de 3712 no cambia. La lectura de 3712 SÍ fue completa: bases y convenio por
GLM-OCR; los COSTEO_*.xlsx propios salen en «documentos leídos» pero se excluyen de las fuentes.
**Verificado:** tests 1.609/1.609, `tsc` limpio, .dotx de prueba leído con `extractTextFromDocument`.
NO verificado: re-análisis real de 3712 (falta desplegar).
**Pendiente:** desplegar y re-analizar 3712; el presupuesto de la hoja del costeo guardado ya lo corrigió
Consuelo a mano. La alerta «DECRETO… (43) · FORMULARIO_N°4… (44) · PROYECTO.pdf (44)» es de 2446-307-LE26,
no de 3712 (ver documentos-ocr.md).

## 2026-10-28 — Presupuesto $28 en vez de $28.003.098 (IA leyó los puntos de miles como decimal)
Caso real: 2446-307-LE26. La IA trajo `monto_texto` «$28.003.098» bien, pero `bruto` = 28.003098 y el código
le creyó (solo corregía con el texto si el bruto faltaba o era un «M$»). Efecto en cadena: neto 24, multa
≈ $0, nivel EXCLUIDO, y el costeo guardado quedó con presupuesto 28. Ahora en `viabilidad-ia.ts` (y
`cv/viabilidad-ia.ts`) si el bruto del modelo está fuera de ×0,5–×2 del monto del texto, manda el texto.
La tarjeta Presupuesto ya no muestra 44 chips L1…L44: con más de 6 líneas, «Tope por línea (N líneas)»
plegado en lista compacta. El «$0 que sube» es la animación del contador, no un dato.
**Verificado:** tests viabilidad-v4 (45/45), tsc limpio en esos archivos. Tarjeta NO vista en navegador.
Re-analizado el mismo día (script local con el arreglo): bruto $28.003.098, neto $23.532.015, multa 1 %/día
hábil ≈ $235.320, nivel ALTO. Esta vez la IA trajo bien el bruto, así que el arreglo no llegó a actuar.
**Pendiente:** el presupuesto del costeo editable (28) hay que revisarlo a mano (la re-viabilidad no toca el
costeo guardado). `presupuesto_display` (`viabilidad.ts:795`) rotula «neto» un monto que es IVA incluido.

## 2026-10-27 — «Completar cada línea» se leía como «ofertar todas las líneas» (adjudicación GLOBAL falsa)
Caso real: 4697-25-LP26 (negocio 1376). Bases: «Licitación por Línea», 2 líneas con monto propio (Equipos
$36.419.000, Equipamiento $46.882.000), evaluación y facturación separadas. Salía GLOBAL por la regla 2 de CA
(COTIZAR_TOTALIDAD gana) con la frase «el no ofertar un producto del lote quedará fuera de bases», que pide
completar CADA lote, no ofertar todos. Ahora `marcarEvidenciasQueCuentan` (`viabilidad-v4/adjudicacion.ts` y
`cv/v4/adjudicacion.ts`) no cuenta como COTIZAR_TOTALIDAD una frase de «cada línea / su respectiva línea / del
lote / línea ofertada / por línea», salvo que diga ofertar «la totalidad de las líneas», «por el todo», «un
solo proveedor» o «adjudicación global» sin «por separado / o bien». La marca `completar_cada_linea` y el
análisis pone el requisito «Ofertar todos los productos de cada línea que se oferte». La regla 2 no cambió.
**Verificado:** test `adjudicacion-totalidad-por-linea.test.mts` con frases reales; re-decisión de los 278
informes guardados (solo lectura): cambian 18, todos con frase de «cada línea»; 16 GLOBAL → POR_LINEAS
(4697-25/26, 986278-23, 1388961-49, 3035-12, 4858-63, 1305544-50, 1002588-103, 2546-58, 2403-77, 1175-82,
1028897-42, 1233615-62, 4295-86, 1423921-19, 1057898-108); 4473-23 y 2427-98 siguen GLOBAL por otra
evidencia. Golden set con IA no corrido. NO cambia lo guardado: hay que re-analizar esas licitaciones.
**Pendiente:** frases sin palabra de línea («ofertar la totalidad de productos requeridos», «familia
completa» en 1057898-103) siguen contando como totalidad; ahí decide la persona.

## 2026-10-27 — Costeo «por línea» con una sola línea en la API
Caso real: 3712-74-LP26. Re-analizada con el parser nuevo, salió costeo `por_linea` aunque la API trae 1
línea, las bases dicen «1 línea licitatoria», hay que ofertar todo y la adjudicación es GLOBAL. El modelo
tomó las «líneas de intervención» del convenio de financiamiento (Correspondencia_3837.pdf: Equipamientos
M$ 28.097, Instrumentos M$ 40.294…) como presupuesto por línea y marcó heterogeneidad alta; la regla de
«líneas heterogéneas con presupuesto propio» cambiaba el costeo. Ahora esa regla exige `lineasApi !== 1`
(`viabilidad-ia.ts` y `cv/viabilidad-ia.ts`); las reglas de formato de la oferta no cambian.
**Verificado:** `tsc` limpio, tests 1.560/1.560. NO verificado: re-análisis de 3712 con este cambio (falta
desplegar). En la BD hay 11 informes con costeo por línea y «una sola línea» en la API (2709-83-LE26,
727202-72-LP26, 3729-86-LE26, 1057509-335/317/345/366-LE26, 1126920-34-LE26, 1057510-70-LE26,
1555621-1-LE26 y 3712): no todos por esta regla; quedan así hasta re-analizarlos.

## 2026-10-27 — «El análisis se interrumpió»: despliegues a mitad de análisis + re-lectura de 10 MB
Caso real: 3712-74-LP26, dos re-análisis seguidos (10:15 y 10:28 hora Chile) cortados en `leyendo_documentos`.
**Causa confirmada con los logs del VPS:** los mató el despliegue. Análisis desde 13:28:12 UTC, contenedor
recreado 13:38:48 UTC (commit de las 10:36); el intento anterior coincide con el commit de las 10:17.
`deploy.sh` ahora hace `docker compose build`, espera hasta 15 min a que no haya jobs `procesando` con
latido vivo y recién ahí `docker compose up -d` (`FORZAR=1` lo salta).
Lo que agravaba la causa (el análisis duraba 13 min en vez de unos 2):
`Correspondencia_3837.pdf` (45 págs, ya leído con `pdf-glm-ocr`) se re-OCR-eaba en CADA análisis:
`numeracionTablaIncompleta` tomaba la columna «Cantidad» (9, 9, 9, 18…) como numeración que parte
en 9. Arreglos: el detector solo mira tablas cuya 1ª columna sube (`zai-ocr.ts`); un documento ya
leído completo por GLM-OCR no se re-lee por numeración (`viabilidad-ia.ts` y `cv/viabilidad-ia.ts`);
el GET ya no declara huérfano un job que sigue vivo en el mismo proceso, y el mensaje nombra la fase.
Skill nueva `viabilidad-interrumpida` con `diagnosticar.mjs <codigo>` (solo lectura).
**Verificado:** barrido sobre 4.067 documentos con tablas: 252 marcados antes → 176 ahora (80 falsos
de columnas de cantidad dejan de marcarse, 4 nuevos marcados); `tsc` limpio; diagnóstico corrido
sobre 3712; `bash -n deploy.sh`. NO verificado: la espera de `deploy.sh` corriendo en el VPS ni un
re-análisis real con el arreglo (falta desplegar).
**Regla:** no desplegar con `docker compose up -d --build` a mano; usar `deploy.sh`. Las fechas de la
BD leídas con mysql2 desde el PC salen corridas de hora: formatearlas en SQL.
**Pendiente:** desplegar y re-analizar 3712-74-LP26 (con OK del dueño). `Anexos_editables_….dotx`
sale `metodo=error` en cada análisis: los .dotx no se extraen.

## Decisiones vigentes del dueño

- **GLM para viabilidad aunque sea más lento que DeepSeek** (2026-07-21): la calidad narrativa
  del informe es mejor y el golden set no lo mide. DeepSeek queda solo para el chatbot de
  documentos. No reabrir sin que el dueño lo pida.
- **«CA» en las specs = el perfil del Asesor + el superusuario del dueño.** No es «cualquier
  admin»: permiso propio `reglas_ia`, no heredado por admin (`esCA()` en `api-auth.ts`).
  Solo CA crea reglas de IA (pantalla `/reglas-ia`).
- **Prompt dinámico por composición**: prompt base fijo + «Reglas aprendidas del experto»
  inyectadas en cada análisis. Nunca reescribir el prompt maestro con IA. Cada regla es auditable,
  desactivable y borrable.
- **Modalidad (suma alzada vs por línea) la decide la capa determinista** (frases-ancla en
  `planilla-costeo-parser.ts`), no el feedback loop ni el LLM. Manda el FORMATO de la oferta
  económica: un único total consolidado al pie = suma alzada, aunque haya precio por ítem; la
  frase «adjudicación múltiple» sola no implica por línea.
- **Prefiltro (PROMPT 0)**: excluir por NATURALEZA del objeto, no por palabra clave. Descartar de
  más es grave (oportunidad perdida); pasar de más cuesta unos tokens. Solo se descargan
  documentos y se calcula viabilidad de PASA o REVISION_HUMANA. Las EXCLUIDO se ven con badge.
- La descarga de documentos ya no se hace para todas las PASA: se descarga al asignar; la
  viabilidad se dispara desde el botón (cadena limpia, 2026-07-08).
- Presupuesto se MUESTRA con IVA («IVA incl.»), pero gate y score siguen sobre el NETO (umbrales
  de compras públicas son netos).
- Informe técnico PDF eliminado (2026-08-13): gastaba tokens sin uso. El buscador de equipamiento
  es otra función y sigue viva.
- Word de anexos genéricos/específicos de la v3.3: diferido; viven como datos en el JSON.
- Hay que leer TODAS las páginas de todos los documentos; el sistema nunca debe caer por un solo
  modelo (cadena de respaldo GLM).

## Cómo procesar un error de viabilidad que reporta el dueño (protocolo acordado)

1. Ver el texto real (`documentos_cache.texto_extraido`) antes de culpar al prompt.
2. Patrón de texto reconocible → código determinista (detector/frase-ancla, «gated» para no
   sobre-disparar) con barrido de falsos positivos sobre ~150 licitaciones.
3. Criterio de juicio sin patrón exacto → regla aprendida (feedback loop, sin deploy).
4. Re-analizar con `scripts/reanalizar-viabilidad.mts <cod>` y fijar el caso en
   `scripts/regresion/gold.json`.
5. El golden set es la verificación DESPUÉS de arreglar, nunca el paso 1.
6. Cambios al prompt: aditivos, un cambio = un flag, lo estable arriba y los documentos abajo
   (caché de Z.AI), decidir con A/B.
- Un dato que se «pierde en medio» de 170k caracteres se arregla con una lectura dirigida por
  código, no alargando el prompt.
- En una cadena multi-proveedor, el error del último eslabón no es el diagnóstico.
- Llamadas grandes a `crearChatIA` con timeouts: usar streaming + `streamIdleMs` (corte por
  inactividad), no timeout total.
- No indexar fichas técnicas por `linea` del manifiesto (puede ser constante o agrupar productos).
- El arreglo corrige análisis futuros; los informes guardados quedan con el veredicto viejo hasta
  re-analizar. Re-analizar gasta IA y toca checklist/costeo: pedir OK antes.

## Pendientes conocidos

- Otorgar el permiso `reglas_ia` al Asesor y al superusuario en `/admin/usuarios` (al 2026-10-27
  ningún usuario lo tiene).
- Golden v4: Valdivia (1057937-12-LP26) no pasa (encabezados de ficha leídos como productos).
- Re-analizar licitaciones que quedaron mal guardadas: las 22 de «subconjunto de ítems»;
  3480-14-LE26, 1057509-148-LE26, 1057547-301-LE26 (regenerar costeo por línea); 859378-8-LE26;
  1057448-45-LP26 (tabla repetida; viabilidad y checklist del negocio 1330 siguen malos).
- Auditoría masiva del párrafo «licitación de tipo múltiple» sobre lo ya analizado
  (`scripts/auditar-modalidad.mts`), no pedida aún.
- (Resuelto 2026-12-22 en `viabilidad-ia.ts`; falta en `cv/`) Documentos propios (costeo, informe técnico) entraban al contexto del LLM aunque se excluyen de
  los detectores: sacarlos también de `recortarDocsParaAnalisis`.
- Unificar el piso de presupuesto: prefiltro $8M vs viabilidad $10M (franja muerta).
- PROMPT 3 real (búsqueda de producto) sin construir; `trigger_busqueda` sin consumidor.
- Foro de preguntas y respuestas de MP no se lee: las aclaraciones que viven solo ahí no llegan.
- Compra Ágil (gran parte del volumen) no está integrada.
- Tanda 2 de viabilidad v4: producto de referencia, carpeta de documentos por empresa, editor de
  catálogos. Bandejas/radar aún usan el score del perfil inicial.
- Telemetría de costo por modelo usa una sola tarifa; curar/fusionar reglas aprendidas cuando se
  acumulen; timeouts de 240 s por modelo en la cadena (propuesto acortar los primeros, sin decidir).
- Doctor del pipeline: falta re-OCR y descomprimir zip.

## 20-nov-2026 · 1172445-10-LE26 salía GLOBAL siendo por línea
- Causa: la API de Mercado Público trae 1 solo ítem («Proyectos de equipamiento») y la regla 1 de
  `decidirAdjudicacion` (1 línea en la API = GLOBAL) pisaba las evidencias de las bases («13 líneas… cada línea se
  adjudicará de manera independiente», presupuesto máximo por línea).
- Regla: la regla 1 cede si hay evidencia válida de varias líneas: `ADJUDICA_POR_LINEA` con «N líneas» (N ≥ 2) o
  `PRESUPUESTO_POR_LINEA` del modelo (no del detector). «Se adjudica por línea» genérico con 1 ítem sigue GLOBAL.
  Cambio en las dos copias (`viabilidad-v4/` y `cv/v4/`), con test.
- Pendiente: el informe guardado sigue diciendo GLOBAL hasta re-analizar la licitación (no se tocó la BD).
- Costeo de 1172445-10-LE26 (20-nov): el costeo manda por `modalidad.tipo`, no por la adjudicación; el re-decidir sin IA
  dejaba `suma_alzada` → una sola hoja. Ahora el informe y el editor (negocio 1738, sin precios) quedaron por línea,
  13 hojas. Además: la tabla de la L4 (9 productos) es imagen en el PDF REX (págs. 36) y el texto no la trae → la IA la
  metió dentro de la L6 (19 productos, con «Punto» basura); se movió a L4 y se agregó la L7 (2). Filas por línea del
  Anexo 5: 10/6/3/9/2/9/2/1/15/1/1/11/3. Respaldos en scripts/scratch/_respaldo_*_pre_lineas_201126.json.
- Pendiente: la L1 tiene 12 filas contra 10 del Anexo 5 (saltos de página partieron «Tornillo micrométrico», «Máscara»,
  «Careta»); y el pipeline sigue sin leer tablas-imagen: un re-análisis desde el VPS volvería a mezclar L4 con L6.
- Regla para scripts de re-decidir: si el resultado pasa a POR_LINEAS, poner también `modalidad.tipo = 'por_linea'`.
- Presupuesto por línea de 1172445-10-LE26 (20-nov): el análisis descartaba los montos por línea cuando la API trae 1 ítem
  (`viabilidad-ia.ts`, «montos por línea ignorados») y las 13 hojas quedaban sin tope. Ahora el descarte se hace DESPUÉS de
  decidir la adjudicación y solo si NO es POR_LINEAS. Datos arreglados en el informe (por_linea_interpretado + presupuesto_linea
  del manifiesto; suma = $86.125.144 = total de las bases). El editor lee los topes del informe, no se tocó.
