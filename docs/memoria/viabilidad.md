# Viabilidad IA, modalidad, prefiltro y radar

Traspasado desde la memoria personal el 2026-10-27; las fechas son de cuando se decidió.

> Historial: `docs/memoria/historial/viabilidad.md` (no leerlo entero: buscar con grep el código de licitación, negocio o archivo).
> «Sin commit / sin desplegar» vale solo para el día en que se escribió: comprobar con `git log`.

## Decisiones vigentes del dueño

- **GLM primero en toda la viabilidad, con respaldos** (2026-12-24: «dejamos el GLM con la viabilidad como lo
  teníamos antes y los respaldos»): GLM de la más barata a la más cara → Kimi → Gemini; el OCR sigue en GLM-OCR.
  Reemplaza «Kimi primero» del 22-dic. Sin DeepSeek. No reabrir sin que el dueño lo pida.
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
  modelo (cadena de respaldo).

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

## Reglas que salieron de entradas archivadas

La más nueva manda. Si una contradice «Decisiones vigentes» o una entrada de más abajo, mandan esas.

- 2026-11-30 · **Regla del dueño:** una nota de pedido interna NO es el presupuesto de la licitación; a lo más se menciona. Reemplaza el PENDIENTE de la entrada de abajo. En los dos flujos (ICA y `cv/`): `limpiarSinPresupuesto` deja bruto/neto vacíos y quita la nota del art. 32, la cita de portada y los montos de `atractivo`; un neto de la IA sin total exige cifra en las bases y ≥ $84.000; `detectarNotaDePedido` guarda `presupuesto.mencion_interna`. La tarjeta dice «No declarado» con la mención o el rango del tipo; `/analizadas` y Compras ya no toman el 0 como monto; el chat de la licitación limpia los informes guardados y tiene la regla 9c.
- 2026-11-30 · **Regla del dueño (30-nov): no se analiza ni re-analiza una licitación DESCARTADA (ya no vale la pena).** Revisar el estado antes de lanzar.
- 2026-11-30 · **Regla del dueño: «que eso no pase y la IA no invente nada».** Un dato de la IA solo vale si se puede comprobar en las bases. En los dos motores (`viabilidad-ia.ts` y `cv/viabilidad-ia.ts`):
- 2026-11-25 · **Regla:** `analizarYGuardarViabilidadIAImpl` (`viabilidad-ia.ts`) ya no llama a `autoGenerarCosteo` (se borró junto a `cotizarPreciosManifiesto`). El costeo digital del negocio (`actualizarCosteosTrasReanalisis`) y el volcado de ítems siguen. **Decisión (dueño, 25-nov): «nos quedamos solo con el costeo digital».** Se borró la ruta `/api/documentos/generar-costeo`, los botones «Regenerar» (DocumentosSection) y «Productos a costeo» (GestionAside, ya estaba oculto) y su regla en `modulos.ts`. `generar-costeo.ts` (la librería) se conserva: la usan el costeo digital y «exportar Excel» del editor. No volver a generar un COSTEO_*.xlsx automático en Documentos.
- 2026-11-23 · texto (solo prueba que existe en el PDF). **Regla:** `depurarRequisitosGenerales` (`viabilidad-v4/productos.ts`) quita los no hallados literales, deja de la segunda pasada solo lo que habla de garantía/capacitación/manuales/certificados/mantención/documentación/ entrega/ensayes, y junta repetidos (si venía de varios productos pasa a general). Sobre el informe guardado: 227 → 42.
- 2026-11-13 · **Regla / decisión (dueño, 13-nov: «que diga global y que el sistema aprenda, sin eliminar conocimiento»):**
- 2026-10-28 · **Regla / decisión (dueño, 28-oct):** el prefiltro va con Kimi.
- 2026-10-28 · **Regla / decisión (dueño, 28-oct):** 1 línea en la API = GLOBAL; con más de una, las bases deciden según el prompt. Esto no cambia: solo filtra qué frases de las bases cuentan.
- 2026-10-27 · **Regla:** no desplegar con `docker compose up -d --build` a mano; usar `deploy.sh`. Las fechas de la BD leídas con mysql2 desde el PC salen corridas de hora: formatearlas en SQL.

## 2026-12-24 — La viabilidad vuelve a GLM con respaldos (sin desplegar)
- **Decisión del dueño (24-dic).** Solo cambió el valor por defecto de `PROVEEDOR_VIABILIDAD` (`gemini.ts`) a `zai`; la cadena `cfgViabilidadRespaldos` y los tiempos propios de GLM ya existían.
- **Al desplegar:** si el `.env` del VPS trae `VIABILIDAD_PROVEEDOR=kimi_rapido`, esa línea manda y hay que borrarla o dejarla en `zai` (no se revisó el VPS).
- **Ojo con el saldo:** GLM quedó sin saldo el 22-dic y ahora dependen de él la viabilidad y el OCR. Kimi, el respaldo, también está casi sin saldo, y K2.6 se retira a fines de diciembre.
- **Verificado:** prueba `cadena-viabilidad.test.mts`. No se corrió ninguna viabilidad real.
**Multiempresa:** igual para todos los clientes; la llave es la de .env.

## 2026-12-22 — Kimi primero en toda la viabilidad: K2.6, luego K3, después GLM (REEMPLAZADO el 24-dic, ver arriba)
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
