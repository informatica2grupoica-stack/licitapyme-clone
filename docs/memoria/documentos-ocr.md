# Documentos, OCR, parser de planillas y manifiesto de productos

Traspasado desde la memoria personal el 2026-10-27; las fechas son de cuando se decidió.

## 2026-12-28 — El original llega a Claude aunque la transcripción falle (sin commit ni desplegar)
Pedido del dueño, al comparar con QuoteStack (manda el PDF entero a la API de Claude y una persona revisa: lo dice su política de privacidad; su código es cerrado).
- Compras y Auditor: si ni el texto digital, ni la visión hoja por hoja, ni GLM-OCR sacan texto, el PDF original entero va a Claude antes de Tesseract (`transcribirOriginalConClaude`, hasta 30 hojas y 20 MB). También al volver a analizar una foto que los dos OCR no leyeron.
- Los rótulos «[PÁGINA SIN TEXTO]» y «[OCR_NO_DISPONIBLE]» ya no cuentan como texto leído en esos dos módulos.
- **Se mantienen las dos lecturas del escaneado** (transcribir y después sacar los datos): los precios se comprueban contra la transcripción. Con una sola no habría contra qué comparar.
- Si la transcripción se corta, sale «Lectura incompleta».
**Verificado:** pruebas con un Claude simulado (`lectura-original-claude.test.mts`). **NO probado:** una lectura real (gasta saldo; pedir el OK).
**Multiempresa:** el gasto se anota por módulo como el resto; la llave de Claude sigue siendo una sola (.env).

## 2026-12-23 — Hojas leídas a medias: segunda lectura y aviso (el dueño dijo «sí, agrégala»; sin commit ni desplegar)
Caso real: 2446-384-LE26. GLM-OCR devolvió solo la tabla chica de tallas y perdió las exigencias de pantalón y botas (págs. 5 y 6); el informe decía «lectura completa».
- **Cómo se detecta** (`ocr-paginas-respaldo.ts`): se cuentan las manchas del tamaño de una letra en la hoja y se comparan con las letras leídas. Se relee si faltan 200 o más y se leyó menos del 75 %. Medido en 1.569 hojas de 80 documentos: 9 marcadas (0,6 %), 3 con texto perdido de verdad; el resto, timbres y firmas (solo cuestan una lectura extra).
- **Qué se hace:** esa hoja se lee también con glm-4.6v y se juntan. Manda la más completa; de la otra solo entra lo que falta, y lo dudoso como texto, no como tabla, para no contar dos veces un producto.
- Si aún falta, queda la marca `[LECTURA_PARCIAL…]` y el informe lo dice (reglas V-28 hojas a medias y V-29 productos sin exigencias).
- **Los textos ya guardados no se arreglan solos.** También perdieron texto 1057822-53-LE26 (pág. 13, criterios de evaluación), 4993-72-LE26 (pág. 13) y 759-38-LE26 (pág. 4). **Decisión del dueño (23-12-2026): no se releen; no se analizan más documentos con IA, para dejar saldo.**
**Pendiente:** releer y re-analizar las vigentes afectadas en producción (requiere OK del dueño).

## 2026-12-21 — Lectura por capas: más respaldos antes de Tesseract y más formatos (sin commit ni desplegar)
- Comparado en 3 bases 100 % escaneadas (44 páginas): GLM-OCR 44/44 (US$0,007 en total); MarkItDown solo, 0 caracteres; MarkItDown + glm-4.6v-flash (gratis), 44 llamadas fallidas por 429 y SIN avisar; glm-4.6v 44/44 (US$0,13). Decisión del dueño: seguir con GLM-OCR; MarkItDown no se usa.
- Página que falla: GLM-OCR por URL → GLM-OCR sobre la imagen de la página → glm-4.6v → Tesseract → queda marcada como hueco (`ocr-paginas-respaldo.ts`). Sirve también para PDF sin URL pública. `GLM_VISION_MODEL` cambia el modelo. Probado con una página real apagando el primer lector.
- La viabilidad ahora lee txt, csv, rtf, pptx, ods, xlsm, html, eml y zip (con `lectura-archivo.ts`), y las fotos JPG/PNG solo si son bases o anexos. PENDIENTE: .rar (4494-69-LE26, FORMATOS.rar) necesita una librería nueva; .dwg no se lee.
- Todas las lecturas de Z.AI usan la misma cuenta: sin saldo, solo queda Tesseract.

## 2026-11-11 — Tabla de oferta de 7 líneas descartada (2410-21-LE26: 13 «productos» de basura)
Caso real: UAPOftalmo, Los Ángeles. Las bases traen 7 líneas (Tabla n°1 de las Bases Técnicas y Anexo N°4),
pero el manifiesto salió con 13: inhabilidades del proveedor («cohecho», «500 UTM»), un criterio de
evaluación, el presupuesto referencial pegado al nombre («Campímetro computarizado $32.000.000», tipo
Genérico), cantidad 100 en el tonómetro (las «100 sondas»), nombres cortados («Montura de prueba de») y
sin el cono tonómetro. Causa: `parsearTablasHtml` exigía ≥ 8 filas; con 7 ningún documento calificaba y
quedaba el parser de último recurso (`parsearItemizadoPdf`) sobre el decreto. Ahora una tabla de 3 a 7
filas vale solo si (`esTablaChicaDeCompra`): documento técnico/económico (no el ómnibus), correlativos
1..N seguidos, cantidad en todas las filas y ninguna fila de rótulo. Además «Anexo_N°4_Tecnico_económico»
cuenta como anexo económico (autoridad 0).
**Verificado:** 2410-21-LE26 sale con las 7 líneas y cantidades 4,1,3,2,1,1,1. Barrido solo lectura sobre
1.366 licitaciones con tablas HTML (`scripts/scratch/_barrido_tabla_chica.mts`): 1.355 iguales, 11 cambian
(revisadas a mano; 8 pasan de «sin planilla» a su tabla real, y 1057937-12-LP26 13→3, 852-32-LE26 12→6 y
2410-21 13→7 dejan de usar listas del decreto). 2 tests nuevos; 1.808/1.808; `tsc` limpio.
**Pendiente:** desplegar y volver a analizar 2410-21-LE26 (el informe guardado y el costeo digital siguen
con los 13); las otras 10 licitaciones del barrido también quedan por re-analizar si están activas. No se
tocó la BD.

## 2026-10-28 — Word: imágenes base64 inflaban el texto (1.289 caracteres → 1,27 M)
Caso real: visto al habilitar .dotx en 3712-74-LP26. Las tablas de Word se anexan con
`mammoth.convertToHtml()`, que por defecto incrusta cada imagen como `<img src="data:…;base64,…">`.
En `documentos_cache` había 99 de 5.435 docs `word` (64 licitaciones) así: 121,5 MB, todo el base64
dentro de `<img>`. Eso entraba al contexto de viabilidad, chat y parser. Ahora `extractTextFromDocument`
pide a mammoth un `src` vacío (`convertImage`) y quita los `<img>` del HTML de tablas
(`app/lib/document-extraction.ts`); filas y celdas de texto quedan igual.
**Verificado:** test nuevo con un .docx real (tabla + 200 imágenes) en `document-extraction.test.mts`;
1.610/1.610 y `tsc` limpio. Simulado sobre los 99 docs guardados (`scripts/scratch/_word-imagenes-base64.mts`,
solo lectura): 115,8 MB → 3,9 MB y `parsearPlanillaCosteo` no cambia ningún conteo (ni por documento ni
por licitación).
**Pendiente:** los 99 textos de `documentos_cache` siguen con base64 hasta re-extraerlos o limpiarlos
(quitar `<img…>` del texto guardado); no se tocó producción, falta OK del dueño. Falta desplegar.

## 2026-10-28 — Pulgadas como «&quot;» y filas de Word con comas que se perdían
Caso real 1: 3712-74-LP26. Los 39 productos estaban bien (calzan con el Anexo económico), pero el costeo
mostraba «Manguera Espiralada 2&quot;x50(m)»: GLM-OCR escribe la pulgada como entidad HTML y
`parsearTablasHtml` no la decodificaba. Ahora decodifica `&quot; &#39; &lt; &gt; &nbsp; &#N; &amp;`.
Los nombres raros «partátil», «demaledor», «Clarimetro» vienen así del propio anexo: no se corrigen.
Caso real 2: 2446-307-LE26. Alerta «las fuentes no coinciden: DECRETO (43) · FORMULARIO_N°4 (44) ·
PROYECTO.pdf (44)». Los tres documentos traen 44. El Formulario N°4 (.doc, tabulado) daba 42: `celdasDe`
leía como CSV toda línea con 3+ comas, y «36	5	Tineta látex amarillo rey, antihongos, inoloro, terminación
mate» se perdía (igual la 38). Con 42 < 43 se descartó y mandó la lista del modelo, que se saltó el ítem 24
«Kit de soplete; gas; guantes; escobilla 1200°c». Ahora una línea con 2+ tabs cuyo primer tab va antes de
la primera coma se lee por tabs (el CSV de Excel trae tabs DENTRO de celdas con viñetas y sigue como CSV).
**Verificado:** barrido sobre 2.116 licitaciones: 2.027 iguales, 86 solo cambian `&quot;` por `"`, 3 suben
de conteo con productos reales (2446-307-LE26 42→44, 5052-11-LE26 14→20, 2258-108-LR26 0→23), ninguna baja.
Una primera versión (tabs siempre antes que comas) rompía Excel (2320-32-LE26 13→0): descartada.
Tests nuevos en `planilla-costeo-parser.test.mts`; 1.609/1.609.
**Pendiente:** desplegar y re-analizar 2446-307-LE26 (otra sesión trabaja su presupuesto en paralelo).
37 informes guardados siguen con «&quot;» hasta re-analizarlos. Los 4 costeos digitales que lo tenían
(5040-11-LE26, 727202-72-LP26, 2446-274-LE26, 3712-74-LP26; 40 textos de «Detalle») se corrigieron en
producción el 2026-10-28 con OK del dueño (`scripts/scratch/_costeos_quot.mts`, solo `datos_json`, sin
versión nueva ni cambio de `actualizado_at`). Si alguien tenía el editor abierto, su autoguardado los
vuelve a dejar con «&quot;»: recargar la pestaña antes de seguir.

## 2026-10-27 — Parser de planillas: «X1…X6» como productos y la lista repetida (80 → 39)
Caso real: 3712-74-LP26 (Los Vilos, SSR). Salían 80 productos: 34 fichas técnicas sin número, el plazo
(«120 días corridos») como producto ×120, la pauta de evaluación («X1 | Oferta económica | 30%») como X1…X6,
y los 39 insumos del Anexo económico numerado. El header de la primera tabla queda vigente en las tablas
siguientes del documento. En `parsearTablasHtml` (`planilla-costeo-parser.ts`): una fila con «%» o con
«días corridos/hábiles» en la cantidad no es producto; una fila sin número que nombra un producto numerado
(mismas palabras y todas sus medidas, con a lo más una palabra distinta) se quita; la misma tabla sin
número copiada con otro espaciado u OCR («50gramos»/«50 gramos», «flerro»/«fierro», «(It)»/«(lt)») se
quita; a igual autoridad y cantidad gana la lista numerada.
**Verificado:** barrido sobre 1.455 licitaciones: 1.390 iguales, 65 cambian. Revisadas a mano: salen
pautas de evaluación, multas y plazos (29-99-LP26, 3328-77/78/82/97-LE26, 1242131-8-LR26, 1298354-15-LP26…)
y copias de tablas (2723-46-LP26 821→458, 4563-10-LP26 526→470, 3378-43-LR26 71→50). Siete quedan sin planilla
porque, sin la basura, tienen menos de 8 productos (1002772-64-LP26 tiene 7): ahí manda la lista de la IA.
Tests 1.551/1.551 + test nuevo del caso; caso agregado a `scripts/regresion/gold.json` (39 ítems).
Re-análisis real de 3712 en producción (2026-10-27 12:01, código desplegado `b279e8e`): 39 productos desde
el Anexo económico, sin X1…X6 ni plazo; checklist del negocio 1511 sanado.
**Pendiente:** 1293138-6-LR26 sube de 4.541 a 4.610 (la regla vieja de «fuentes complementarias» une
ahora el decreto con el anexo): revisar si esos 69 son reales.

## Reglas vigentes del dueño

- **El código nunca rellena un dato que el documento no trae**: va null o vacío. Si un consumidor
  necesita un valor, que lo ponga el consumidor (la celda del Excel queda en blanco para que la
  llene una persona), nunca el parser, que representa «lo que dice el documento». Antes de
  escribir un default, preguntar qué chequeo aguas abajo se apoya en que ese campo venga vacío.
- **La fidelidad del listado la garantiza la capa determinista**: el LLM trunca listas largas por
  pereza estructural. «El parser manda si trae ≥ ítems que el modelo.»
- **Un fallo de lectura que no se registra no existe para el usuario**: todo fallo de lectura de un
  documento debe quedar escrito y avisarse; el análisis no puede seguir sin las bases en silencio.
- Los documentos de Mercado Público no se obtienen por scraping simple: hace falta el flujo de
  descarga con IP chilena (`mp-descarga-orquestador.ts`). Archivos con extensión fuera de
  pdf/doc/docx/xls/xlsx disparan «revisar bases manualmente».
- Regla V-16 del validador: el manifiesto solo lleva productos (ni rótulos de formulario, ni
  criterios de evaluación).

## Cómo diagnosticar

- «No lee todos los ítems»: volcar `documentos_cache.texto_extraido` y probar
  `parsearPlanillaCosteo` con ese texto; casi siempre el OCR está bien y es un formato que el parser
  no reconoce. Correr un barrido sobre toda la caché antes de dar por bueno un filtro nuevo.
- «Faltan datos que sí están en las bases»: revisar primero `metodo_extraccion` y la densidad del
  texto cacheado (PDF escaneado guardado como texto sin OCR) ANTES de tocar el prompt.
- Grillas de MP (competencia/apertura) paginan: 10 oferentes / 6 anexos por página, y el nombre
  del botón (`ctlNN`) se reinicia en cada página.
- Tablas de Word llegan separadas por TAB: el parser tiene que leerlas o el cuadro económico nunca
  gana.
- Un filtro de siglas borró equipamiento médico real (DEA, MAF): todo filtro nuevo se prueba sobre
  la caché completa.

## Pendientes conocidos

- 55 documentos con páginas sin OCR por sanar (`scripts/sanar-ocr-huecos.mts`) y re-analizar sus
  licitaciones.
- Formulario ETT («SI ___ NO ___ Obs:») que se cuela entero como listado de productos (caso
  722-3-LR26): requiere clasificar el documento, no filtrar filas.
- Excel `COSTEO_2026-66-LE26` en caché pendiente de revisión del dueño.
