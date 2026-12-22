# Anexos — motor de relleno

Reglas vigentes del motor: ver también `.claude/skills/motor-anexos/SKILL.md` y
`docs/anexos-motor-reglas.md`. Las entradas con fecha van arriba; al final, lo traspasado desde la
memoria personal el 2026-10-27.

## 2026-12-22 — Anexo económico: filas con el mismo nombre recibían el mismo precio (1274285-66-L126, sin commit ni desplegar)
- El Anexo 5 escribe «Tornillos» en cinco filas y «Puerta» en tres: todas llevaban el precio de la primera. Ahora `matchearFilasDePrecio` (anexos-precios-ia.ts, Word y Excel) las cruza por orden y solo si hay un ítem para cada una y las cantidades calzan; si no, quedan pendientes.
- Un cruce hecho por la IA no puede traer otra cantidad: a la fila de 1 plancha le puso el precio de la de 4.
- Total por línea: «60 Mts.» es 60 y «1.000» es mil (antes 1); la columna «precio total con IVA» se llena desde el neto.
- «Razón social oferente, nombre persona natural o nombre UTP» y «RUT del oferente, persona jurídica, persona natural» ya se llenan.
- Verificado con el documento real: 84 filas igual al costeo, $5.016.090 neto y $5.969.147 con IVA. «N° ítem» y «Tiempo de entrega» quedan en blanco para la persona.
- Cierre «<Ciudad>, <día/mes/año>» + «<Nombre y firma> <Representante Legal…>»: la fecha y el nombre salían dos veces. Un párrafo que es solo marcadores ya no es rótulo del renglón vacío de abajo; el segundo marcador lleva el cargo.
- En ese cierre la ciudad es la comuna del ORGANISMO (localidad de firma). Antes el Word decía Talagante y la pantalla San Bernardo.
- Columna «N° Item» con numeración automática de Word: ya no se ofrece como casilla pendiente (eran 85).
- PDF final verificado: 85 filas, 84 con precio, $5.016.090 neto / $5.969.147 con IVA, igual al costeo. La hoja 6 en blanco viene del original. «Tiempo de entrega» queda para la persona.

## 2026-12-21 — PDF escaneado: la raya de firma nunca se reconocía (sin commit ni desplegar)
- `esRayaDeFirma` tenía caracteres invisibles en vez de `\b` desde agosto: la raya sobre «Firma» se ofrecía como campo para llenar. Corregido con prueba; falta verlo en un PDF escaneado real.

## 2026-12-21 — Todos los perfiles pueden generar anexos (permiso `anexos`)
- Pedido del dueño. Perfiles de partida Analista, Consulta y Externo ahora traen `anexos` (app/lib/equipo-permisos.ts); Administrador y Gestor ya lo tenían.
- Usuarios que ya existen: docs/migration-231-anexos-todos-los-perfiles.sql (agrega `anexos` a todo no-admin de Grupo ICA). **Aplicada en local y en producción el 2026-12-22 con OK del dueño** (`scripts/aplicar-migration-231.mjs`): 23 con Anexos. Nuevos, por si hay que deshacer: ids 8, 10, 13, 14, 15, 17, 27, 28, 29, 31 (lo tenía desmarcado a mano), 36; solo 17, 31 y 36 están activos. Los 2 usuarios de empresas-cliente no se tocaron.
- Externo con anexos usa la clave de IA de Grupo ICA: revisar si se quiere mantener.

## 2026-12-18 (5) — Negocio 1945: borradores separados por anexo y cargados en sus casillas; un re-análisis borró 4 casillas (PENDIENTE)
- Se cortaron los 2 borradores en 5 PDF (uno por hoja), se subieron a Documentos y se cargaron con «Traer desde Documentos». Quedan «Por aprobar».
- Al re-analizar la viabilidad (17:33) desaparecieron las casillas vírgenes de Formulario 1, Formulario 2, Anexo 3 y Anexo 4; el informe nuevo igual las lista en `requisitos_admisibilidad.documentos_solicitados`. Causa: el informe redactó los títulos con otras palabras (slug distinto); la creación descarta los «repetidos» y la poda (`podarFilasObsoletas`) borra las viejas. Arreglado 2026-12-21: la poda no borra una casilla de anexo vieja que coincide por número/núcleo con un título del informe (`anexoSigueVigente`, prueba `checklist-comercial-poda-anexos.test.mts`); sin commit ni deploy. Se recrearon como puntos manuales (salen «Informativo», no «Admisibilidad»).

## 2026-12-18 (4) — «Generar con Claude» ya llena PDF (escaneados incluidos)
- app/lib/anexos-claude-pdf.ts: listar_pdf, ver_pdf (hojas como imagen) y guardar_pdf (vista previa con guardar=false, luego borrador). Escribe sobre el original; candado, congelado y firma igual que Word/Excel. Solo en el botón (API), no en el conector MCP.
- Probado con el 1945 en localhost: 2 borradores PDF, US$ 0,28, cerca de 1 minuto. Bien ubicados. Después se ajustó la instrucción (timbre solo si lo pide; domicilio del representante en blanco) y eso NO se volvió a probar.
- Segunda corrida (plazo 15 días en la nota): sin timbre, domicilio del representante en blanco y Anexos 4 y 5 firmados; US$ 0,39. La tarjeta muestra los pasos mientras corre (se guardan en `claude_generacion.resumen`); ese avance no se ha visto en una corrida real.
- Regla del dueño: domicilio, ciudad y teléfono del representante legal = los de la empresa (guardada en `claude_notas`, cliente 1).
- Cuenta bancaria en PDF: la IA recibe banco y tipo; el número lo pone el servidor con la marca `{{banco_numero}}` (en la vista previa va en ceros).
- Tercera corrida del 1945 (se borraron los 4 borradores anteriores): 5 PDF, uno por formato, con cuenta en el Anexo 4 y domicilio del representante; US$ 0,50. Revisados hoja por hoja. Gasto del día en el 1945: US$ 1,17.
- El motor no verifica los precios del PDF contra el costeo (en Word/Excel sí): revisar el monto a mano.
- Borradores de Claude (tarjeta): «Usar en anexo…» (acción CARGAR, queda «Por aprobar» y sale en Postulación), descargar y eliminar. Visto en Chrome a 1568 px, claro; no se cargó ninguno de verdad. 
- Editor de borradores (lápiz): PDF (mover/cambiar textos, firma, timbre), Word (párrafos) y Excel (celdas); guardar crea un borrador nuevo. Los PDF generados antes de hoy 2026-12-18 ~19:50 UTC no recuerdan sus textos: solo se les puede agregar. PDF visto en Chrome (abrir, agregar, guardar, reabrir, arrastrar); Word y Excel probados por la ruta de lectura, la pantalla y el guardado sin ver. Una persona puede cambiar montos y RUT (sin candado).

## 2026-12-18 (3) — Negocio 1945 (3017-105-LE26, cierra 21-12): anexos PDF llenados a mano con Inversiones Claro
- Visto en Chrome (localhost): «Generar anexo» de Pre-postulación dice que no hay Word ni Excel y **no llena PDF**; ninguna pantalla llama a `/api/anexos/rellenar-pdf`. «Generar con Claude» tampoco. Candado: económico bloqueado (76/88 líneas, 73/85 causales).
- Faltan del dueño: plazo ofrecido (Anexo 5), forma de pago y cuenta (Anexo 4), estado civil y domicilio del representante (no están en la ficha).
- **Oferta sobre presupuesto:** costeo da $18.686.394 con IVA y las bases dicen $13.500.000. El negocio sigue sin empresa elegida en LICITANK.

## 2026-12-18 (2) — «Generar con Claude» con la API (en código, sin commit ni deploy, sin probar con la API real)
- **Decisión del dueño:** probar con la API; él carga saldo y pone la llave (`ANTHROPIC_API_KEY` en `.env.local` y en el VPS; nunca por el chat).
- **Hecho:** `app/lib/anexos-claude-api.ts` (bucle con las herramientas del conector, `claude-sonnet-5-5` (el dueño no quiso Opus por precio), tope US$ 3 por corrida; se cambian con `ANEXOS_API_MODELO` y `ANEXOS_API_TOPE_USD`), tabla `claude_generacion` (migration-228), botón en Pre-postulación. El botón solo aparece si hay llave. Dependencia nueva `@anthropic-ai/sdk`.
- **Probado:** bucle con API simulada contra Docker 3308, `tsc` y eslint. **Falta:** corrida real (calidad y costo), verlo en navegador y migration-228 en producción.
- **Queda además** el flujo de pedidos de la entrada de abajo (no se quitó; decidir si se deja).
- **Multiempresa:** datos por `cliente_id`; la llave es una sola y de ICA.

## 2026-12-18 — Pedidos de anexos: el equipo pide, un administrador aprueba desde su Claude (en código, sin commit ni deploy)
- **Por qué:** el dueño no puede pagar la API ahora y quiere que los anexos del equipo salgan con su Claude, solo para Grupo ICA (Inversiones Claro y Comercial MP).
- **Hecho:** tabla `claude_pedido` (migration-227), `app/lib/claude-pedidos.ts`, bloque «Pedir anexos al administrador» en Pre-postulación y herramientas del conector `listar_pedidos_anexos` / `resolver_pedido_anexos` (solo admin). Frase: «Muéstrame los pedidos de anexos pendientes en LICITANK para aprobarlos».
- **Probado:** lógica contra el espejo Docker 3308, `tsc` y eslint limpios. La pantalla **sin ver** en navegador; el conector sin probar desde claude.ai.
- **Pendiente:** aplicar migration-227 en producción (`node scripts/aplicar-migration-227.mjs --produccion`, con OK del dueño) antes o junto con el deploy. Sin aviso automático al administrador de que hay pedidos.
- **Multiempresa:** la tabla y las consultas van por `cliente_id`; el conector y la pantalla siguen solo para ICA, como el resto de anexos.

## CONTINUAR AQUÍ (traspaso entre sesiones, actualizado 2026-12-09 tarde)
- **Caso de prueba:** 1434-38-LE26 (negocio 1895, cierra 17-12-2026 15:01), se postula con **Inversiones Claro ARZ SPA** (antes Comercial MP). Costeo: línea 1 = 3 refrigeradores $1.493.076 neto c/u ($4.479.228); línea 2 = 3 productos sumados $2.819.521; total neto $7.298.749; líneas 3 y 4 apagadas (no se ofertan).
- **Estado del candado:** ABIERTO en producción (21/21 causales, 18/18 compromisos). Pre-postulación › Anexos a generar estaba en **0/9**: faltan generar A a H y el respaldo de G para Inversiones Claro.
- **Hecho hoy (en código, el dueño hace commit/deploy):** herramienta `paquete_postulacion` (solo lectura) del conector; «Generar anexo» sin Claude ahora ofrece los Excel (`/api/anexos/generar-formulario-excel`, total comparado por listado); el Word sin Claude completa el ID de la licitación y el día (fecha de CIERRE) con `completarMarcadoresDeDocx`; el emparejador sugiere por LETRA («Anexo A» ya no sugiere el C). Detalle en las entradas de abajo.
- **Para probar con la cuenta de claude.ai que tiene el conector LICITANK (el Chrome de este PC no la tiene):** pedirle «Usa paquete_postulacion con 1434-38-LE26» y revisar que salgan las líneas 1 y 2 con precios netos, las líneas 3 y 4 como «No oferto» y qué falta. Luego crear los anexos con Claude (A, B, E, G, H y respaldo de G; C y D no aplican: líneas sin oferta).
- **Reglas del dueño:** NO postular, NO enviar, NO firmar por la representante (lo hace ella en Mercado Público); los precios que se suben a MP son SIEMPRE netos; las fechas de los anexos son SIEMPRE la fecha de cierre; el dueño hace los commits y el deploy.
- **Pendientes:** probar en producción el Excel A/B y el Word E regenerados (firma, total neto, casillas en blanco, ID y día); convertir a PDF lo que MP pida (microservicio `conversor-doc`); confirmar con el formulario real de MP líneas, cantidades y formatos aceptados (el portal tuvo una caída 403.18); pasos 4–5 del formulario de MP sin ver; el borrador «PRUEBA - NO ENVIAR» de 4642-116-LE26 no se puede borrar desde Ofertas (pedir a ChileCompra); siguientes fases: bloque «Postular en Mercado Público» en la pestaña Postulación y extensión de Chrome propia (plan en `docs/informes/informe-postulacion-y-conector-claude.md`).

## 2026-12-09 (5) — Postulación asistida, fase 1: herramienta `paquete_postulacion` del conector (en código, sin commit, sin desplegar, SIN probar con datos reales)
- **Hecho:** `app/lib/anexos-claude-postulacion-core.ts` (puro) + herramienta `paquete_postulacion` en `anexos-claude-mcp.ts` (solo lectura). Entrega lo que lleva el formulario de MP: paso 1 (nombre y descripción), paso 2 (por línea: sí oferto, especificación ≤ 400 tomada del detalle del costeo, precio unitario NETO entero, moneda), paso 3 (borradores de Claude con nombre ≤ 70, categoría solo si el nombre lo dice, avisos de > 20 MB y de formato no PDF), `falta`, `avisos`, `listo_para_llenar` y un recordatorio de que la declaración jurada y el envío NO los hace ni LICITANK ni Claude. Mismos permisos que el costeo (sin costos); candado del Auditor respetado (sin Auditor = «no se ha evaluado»). `INSTRUCCIONES` la nombra.
- **Probado:** 9 tests nuevos (38 del conector pasan) y `tsc` sin errores en `app/` (los errores de `.next/dev/types` ya existían). **No** se leyó con datos reales: no había Docker local arriba. Falta probar con 1434-38-LE26 y regenerar sus anexos con Inversiones Claro.
- **Probado con datos reales (Docker local 3308, copia del 4-dic, negocio 1895, solo lectura):** el costeo de 1434-38-LE26 trae **varios productos por línea** (LINEA2 = 3 productos, LINEA3 = 6) y el formulario de MP pide **un precio por línea**: falta agregar por línea (hoy el paquete lista un renglón por producto del costeo; no sumar a ciegas, hay que ver cuántas líneas tiene el formulario real de MP) y en esa copia los precios de venta venían vacíos (null) → «no está listo», como corresponde. Además `empresa_id` está NULL en esa copia (la empresa se asignó después en producción).
- **Hecho después (misma sesión): agregación por línea.** Los productos del costeo con el mismo número de línea se juntan en UN renglón: precio = suma de sus totales netos, cantidad 1 y unidad «Global», especificación = los detalles unidos con « + » (máx. 400), con `suma_de_productos` para ver el desglose y un aviso «confirma la cantidad ofertada de esa línea en el formulario». Si un producto no tiene precio, la línea queda sin precio y se dice. 40 tests del conector pasan, tsc limpio. **Supuesto sin confirmar:** que cada línea del formulario de MP corresponde al número de línea del costeo y que su cantidad es 1 (Global) cuando reúne varios productos; se verifica con el formulario real de 1434-38-LE26 cuando MP vuelva.
- **Visto en licitank.cl con Chrome (2026-12-09, negocio 1895, solo mirar):** la pestaña **Postulación** (menú del negocio, bajo Auditor) muestra «Archivos listos 0 para subir a Mercado Público», «Aprobados 0 de 0», «Falta el archivo 9» y «Documentos para subir a Mercado Público» (vacío), y debajo «Resumen de lo realizado en el Auditor». Es el lugar del bloque «Postular en Mercado Público». La licitación tiene **4 listados** (Anexos A, B, C y D, cada uno «Formulario de identificación y oferta económica») + E, F, G, H y respaldos de G; pestaña «Líneas 4». Eso apoya el supuesto de 4 líneas en el formulario de MP. **Ojo:** los archivos que se suben a MP salen de esa lista «Archivos listos» (PDF generados/adjuntados en Pre-postulación), NO de los borradores de Claude (`DOCUMENTOS_PROPIOS`) que hoy lee `paquete_postulacion`: hay que cambiar la fuente de archivos del paquete. Además el negocio sigue en estado «ANEXO LISTO» con 9 archivos pendientes (aunque los borradores A, B y E de Comercial MP existan).
- **Corregida la fuente de archivos (misma sesión):** `paquete_postulacion` ya lee la misma lista que la pestaña Postulación (`armarPrePostulacionCompartida` → `documentosOferta`), no los borradores de Claude. La categoría sale del bloque del checklist (ADMINISTRATIVO → administrativo, TECNICO → técnico, COMERCIAL → económico) y solo si falta usa el nombre; cada archivo dice a qué documento cubre y si aún no está aprobado; los documentos sin archivo salen en `falta` («Falta el archivo de «Anexo B»…»). **Solo administradores** (igual que Postulación, regla del 5-oct). 41 tests, tsc limpio; sin probar con datos reales.
- **Probado con datos reales (2026-12-09, tarde):** se sincronizó el Docker local desde producción (13 tablas, solo lectura de prod; túnel SSH 3307 abierto a mano y sigue abierto) y se ejecutó la herramienta real de `paquete_postulacion` con 1434-38-LE26 (admin, cliente 1, Inversiones Claro): salen LINEA1 (3 refrigeradores, $1.493.076 neto c/u) y LINEA2 (3 productos sumados: $2.819.521, cantidad 1 Global); LINEA3 y LINEA4 no se ofertan → `lineas_que_se_marcan_no_oferto` (el formulario de MP las trae igual); `falta`: candado del Auditor cerrado (1 pendiente) y los 9 archivos (Anexos A a H y respaldos de G) sin archivo. 42 tests, tsc limpio. Script temporal borrado.
- **Candado de 1434-38-LE26 (copia de producción de las ~12:50 del 9-dic, vista con `auditor_negocio`, solo lectura):** 1 pendiente = 4 causales PENDIENTE iguales, «la verificación técnica de la opción no se ha corrido» (SIN_VERIFICAR, «Verificador técnico (Prompt 4)») en las 4 opciones aprobadas (La Casita refrigerador; Imahe mesón mural; Steward.cl mesón neutro; Imahe mueble de pan/kit). Todo lo demás está bien: 0 no cumplen, 18 compromisos confirmados, 0 abiertos, las 4 líneas con opción aprobada. Cómo se cierra: correr la verificación técnica de cada opción en el Auditor (gasta IA; NO se corrió desde aquí: lo decide y lo hace el dueño en producción). El Auditor numera las líneas por listado (1; 2.1, 2.2, 2.3), distinto al costeo (LINEA1, LINEA2 con 3 productos).
- **Deploy (9-dic, hecho por el dueño):** licitank.cl carga bien y el resumen del Auditor del 1895 (venta neta $7.298.749, presupuesto $7.534.321) coincide con la suma del paquete. **`paquete_postulacion` NO se probó en claude.ai:** la cuenta de claude.ai abierta en el Chrome de este PC no es la que tiene el conector LICITANK (el dueño no tiene esa cuenta a mano); se probó solo el código contra datos reales de producción. Pendiente: probarla desde la cuenta con el conector.
- **Candado ABIERTO en producción (visto en licitank.cl, 9-dic tarde, solo mirar):** Pre-postulación de 1434-38-LE26 dice «Listo: se pueden generar los anexos económico y técnico»: 4 de 4 líneas con opción aprobada, **21 de 21 causales cumplidas**, 18 de 18 compromisos; en el Auditor los pasos 1 a 5 están completos (4 de 4). O sea, lo de «verificación técnica sin correr» de la copia de las 12:50 ya se resolvió (lo corrió el equipo o el deploy). Ahí mismo: «Anexos a generar 0/9» (se generan en la pantalla con los datos de la empresa y quedan como PDF en Postulación) y «Borradores de Claude 0». Falta generar los anexos A a H para Inversiones Claro.
- **Hallazgo (9-dic): «Generar anexo» de Pre-postulación no sirve para los Excel (Anexos A–D de 1434-38-LE26)** cuando no se usa Claude. `SelectorDocumentoAnexo.tsx` filtra `/\.docx?$/` («¿Cuál de estos Word…?»): solo ofrece E–H (Word) y nunca los 4 `.xlsx`. `AnexoRellenoExcelModal` + `/api/anexos/analizar-xlsx` y `generar-xlsx` existen pero **ninguna pantalla los usa**, y además solo escriben precios y plazo (no razón social, RUT, correo ni firma). El motor completo de Excel (`anexos-excel-formulario.ts`: datos de empresa, precios, totales, firma) solo lo llama el flujo Claude (`anexos-claude.ts`). «Traer desde Documentos» tampoco los ve (solo `DOCUMENTOS_PROPIOS`, y los originales son «Anexos Oferente»). **Hecho (9-dic, sin desplegar ni commit): «Generar anexo» ahora ofrece los Excel.** `SelectorDocumentoAnexo` lista `.xlsx`; al elegir uno abre `AnexoFormularioExcelModal` → ruta nueva `POST /api/anexos/generar-formulario-excel` (misma guardia que la de Word: permiso «anexos», congelado, candado; empresa del negocio) que usa el motor de Claude (`analizarFormularioExcel` + `rellenarFormularioExcel`: empresa, precios netos, totales, firma/timbre opcional, plazo del Auditor), valida «completo y cuadrado con el costeo» y total contra el costeo, guarda como `ANEXO_<nombre>.xlsx` en «Anexos Económicos» y lo adjunta al punto de origen (CARGAR). Lo que no puede saber (marca/modelo) queda en blanco y se lista al terminar. `imagenConTamano` pasó a exportarse desde `anexos-claude.ts`. tsc limpio, 46 tests del motor pasan; **sin probar con el Excel real ni con el modal en pantalla**. Ojo: los listados sin costeo (C y D de 1434-38-LE26, líneas 3 y 4 no ofertadas) quedan bloqueados por «no tiene precio en el costeo»: no se generan. Sin prueba automática propia de la ruta (orquesta piezas ya probadas). **Corregido el mismo día tras la primera prueba del dueño:** el Anexo A (solo línea 1, $4.479.228) salía bloqueado porque se comparaba con el total del costeo completo ($7.298.749; la diferencia $2.819.521 era la línea 2, que va en el listado B). Ahora, si el Excel no cubre todos los ítems del costeo, se compara con la suma de los ítems que le tocaron y se avisa «cubre N de M ítems». **Segunda prueba del dueño (9-dic, Word E generado desde la pantalla, sin Claude):** quedaban sin llenar «ID (debe indicar Id de la licitación)» y «a XX días del mes de…», y la pantalla no las ofrece como casilla manual. Causa: esos marcadores solo los completaba el flujo Claude (`completarMarcadores`). Arreglo: `completarMarcadoresDeDocx` (en `anexos-claude-extras.ts`) se aplica tras `generarAnexoFinal` en `/api/anexos/generar` y `/api/anexos/vista-previa-pdf` (así la vista previa y el PDF firmado salen iguales). El día es `fecha_hoy_dia`, que **ya se calcula con la FECHA DE CIERRE de la licitación** (regla del dueño, confirmada 9-dic: «las fechas son siempre la fecha de cierre»; `cargarEmpresaEnriquecida` pasa el cierre a `conCamposDerivados`; solo sin cierre disponible cae al reloj), igual que en el flujo Claude. Ojo: el nombre `fecha_hoy_*` engaña, no es «hoy». Prueba nueva con un .docx sin ids de párrafo; sin probar con el Word real. Sigue sin haber casilla manual en pantalla para lo que el motor no ve (rayas «___» para marcar X, celdas vacías de tabla): hoy solo las cubre Claude. **Revisión en producción (9-dic, tras deploy, solo mirar):** el selector ya lista los 4 Excel junto a los Word. Falla encontrada: para «Anexo A» sugería el **C** (comparte más palabras: «equipos eléctricos», «casino»). `anexos-match.ts` solo leía números de anexo; ahora lee también la LETRA («Anexo A», «ANEXO_A_…») y suma +100 si coincide, solo cuando ninguno de los dos trae número (2 pruebas nuevas en `anexos-match.test.mts`, 10 pasan). Sin desplegar. **Mismo riesgo sin corregir en `generar-xlsx` (modal Excel huérfano) y a revisar en el económico Word cuando hay varios listados.**
- **Decisiones/pendientes:** la especificación del proveedor sale del detalle del costeo (puede traer nombre de producto: revisar antes de subir); las categorías (administrativo/técnico/económico) de los archivos no siempre se deducen del nombre; el tamaño de los archivos no se lee aún; formato PDF vs Word/Excel sin confirmar con MP.
- **Multiempresa:** filtra por `cliente_id` de la clave y toma la empresa del negocio (sin datos escritos en el código); el conector sigue solo para ICA.

## 2026-12-09 (7) — Postulación asistida: paquete corregido, endpoint, extensión de Chrome v0.1 y tarjeta en Postulación (en código; sin commit, sin desplegar, extensión SIN probar en Chrome)
- **Paquete corregido (`anexos-claude-postulacion-core.ts`):** cada línea trae `linea_mercado_publico` (LINEA3 → 3) y `precio_total_neto`; el precio unitario que se escribe es **total ÷ la «Cantidad Ofertada» del formulario de MP** (en 1434-38-LE26 todas dicen «1 Global»). Las líneas «No oferto» también llevan su número. Las direcciones de archivos solo salen con `{ conUrl: true }` (extensión), no para Claude.
- **`app/lib/postulacion-paquete.ts`** (nuevo): `paqueteDeNegocio()` compartido por el conector y la API; el conector lo usa sin direcciones. **`GET /api/postulacion/[codigo]/paquete`**: solo administrador, cliente sacado de la sesión (`x-cliente-id`), pasa por `contextoAuditor`. Probado contra la base local (`scripts/scratch/probar-paquete-postulacion.mts`).
- **Extensión `extension-mp/`** (MV3; `LEEME.md` con instalación): panel que trae el paquete, rellena paso 1 (nombre y descripción), paso 2 (Sí/No oferto, especificación, precio neto), sube anexos al paso 3 por caja y verifica lo escrito. **No toca Siguiente/Volver/Guardar/Salir/declaración/envío** (vigilado por `extension-mp-segura.test.mts`, 4 pruebas). Ids reales vistos en MP el 2026-12-09: ver `LEEME.md`.
- **Tarjeta «Paquete para Mercado Público»** (`PaqueteMercadoPublicoCard.tsx`, en la pestaña Postulación): muestra qué se escribirá y qué falta.
- **Visto en MP:** desde el paso 3 TODO botón de navegación (Siguiente, Volver, menú izquierdo) exige la declaración firmada; solo «Salir» funciona y ofrece «Salir y descartar cambios». El paso 1 guardó el borrador «PRUEBA - NO ENVIAR» en la cuenta (estado «Guardada»): sigue ahí; descartar/borrar a mano en MP.
- **Probado en el formulario real (2026-12-09, código inyectado, sin instalar):** pasos 1 y 2 escriben y verifican bien; paso 3 sube Excel y PDF a las 3 cajas. **Hallazgo:** el formulario de cada caja (`frm_file_{admin|tec|eco}_local`) lleva 5 campos ocultos (`docNumber, orgCode, userCode, rlrRFBCode, rutProveedor`) que MP solo llena con un clic de persona; vacíos → «Hubo un error en la subida del archivo». La extensión los copia de los ocultos globales de la página (`input.docNumberClassGlobal, orgCodeClassGlobal, userCodeClassGlobal, rlrCodeGlobal, rutProveedorGlobal`) antes de pulsar la flecha. MP acepta .xlsx y .pdf. Archivos de prueba quedaron en el borrador de MP (PRUEBA*.pdf, Anexo A xlsx): borrar a mano.
- **Imagen de la extensión (2026-12-09):** ícono con el logo oficial (`app/icon.svg` → `extension-mp/iconos/16|32|48|128.png`) y panel con la marca LICITANK (teal #0f766e, bordes redondeados, logo en la cabecera). Visto en el navegador real; la extensión instalada en Chrome hay que recargarla (↻ en `chrome://extensions`) para ver los cambios.
- **Probado con el despliegue real (2026-12-09):** la extensión instalada trae el paquete de 1434-38-LE26 con la sesión de LICITANK. Dice «no está listo» porque los borradores de Claude (`BORRADOR_CLAUDE_…`, caja aparte en `documentos_cache`) no cuentan: el paquete lee solo la lista oficial de Postulación (`documentosOferta`).
- **Decisión del dueño (siguiente mejora, sin hacer):** los anexos que prepara Claude deben poder **verse y corregirse dentro de LICITANK** (editar casillas, ver el documento), **firmarse** y **convertirse a PDF** igual que los anexos generados por código («Generar anexo»), y quedar en la lista de Postulación; hoy quedan como borrador Word/Excel sin firmar, sin botón para borrarlos y sin pasar a PDF. Dudas por resolver: si «Generar anexo» convierte los Excel (A–D) a PDF; formato que exigen las bases (MP aceptó .xlsx y .pdf en la prueba de subida).
- **Flujo de «Generar anexo» recorrido en el navegador (2026-12-09, negocio 1895 = 1434-38-LE26):**
  - *Excel (A–D):* Generar anexo → elegir cuál Excel de las bases (el sugerido va primero) → modal «Generar formulario en Excel» (casilla «Poner la firma», la dejé sin marcar) → «Generar» (20–60 s; una vez salió «No autenticado» y al reintentar funcionó) → resumen (casillas llenas, total neto, qué quedó en blanco: plazo de entrega y descripción del oferente) → «Cargar al punto» → el punto queda **«Por aprobar»** con Corregir / Aprobar / Observar / Volver a generar. Sale **.xlsx**, sin PDF. A: 4 casillas, $4.479.228; B: 6 casillas, $2.819.521 (coinciden con las líneas 1 y 2 del costeo). Cada Excel cubre solo los ítems de su listado.
  - *Word (E, G…):* abre un visor a pantalla completa (original a la izquierda, relleno a la derecha con datos de la empresa y el representante), pregunta los SÍ/NO («Antes de generar») → «Continuar a firma» → hay que **arrastrar una de las 3 firmas del representante (y el timbre)** sobre el documento → «Generar documento firmado» (PDF). Aquí está la edición/firma/PDF que el dueño quiere para los anexos de Claude. No se firmó nada: la firma la pone una persona.
  - Con A y B cargados, `paquete_postulacion` ya no los da como faltantes (cuentan aunque estén «Por aprobar»). No se generaron C y D (líneas 3 y 4 = «No oferto»), F (persona natural) ni H (sin visita a terreno); E y G quedaron sin firmar.
- **Prueba hecha por el dueño (2026-12-09 tarde):** desde LICITANK (Postulación › tarjeta «Paquete para Mercado Público» › botón nuevo «Abrir en Mercado Público», que lleva a la ficha; ahí se pulsa Ofertar con la sesión de MP iniciada) la extensión instalada trajo el paquete y rellenó el paso 1 sin problemas («me hace todo»). Anexos A, B y E aprobados en LICITANK. El paquete marca como faltantes C, D, F, G, H y el respaldo de G: no aplican a esta licitación, pero el aviso confuso se podría ocultar (los puntos «No oferto»/sin visita no deberían contarse).
- **Análisis (2026-12-10), sin implementar — perfiles que no hacen todo el flujo (anexos a mano):** hoy Postulación exige admin + Auditor/Pre-postulación (`page.tsx` `hayPrePostulacion`), costeo digital (si no, `PaqueteNoDisponible`) y los archivos salen solo de los puntos «documento» del checklist (a mano ya se puede con «Cargar» o «Traer desde Documentos»). Además la caja sale del bloque del punto: los anexos económicos A y B fueron a **Administrativos**. Propuesta: en Postulación subir/elegir archivos directamente con caja elegida por la persona, y precios por línea a mano cuando no hay costeo; Auditor = aviso, no requisito. Falta decisión del dueño (quién ve Postulación y si el candado bloquea).
- **Hecho (2026-12-10, en código; sin commit, sin ver en navegador):** en Postulación cada archivo tiene selector de caja (Administrativos/Técnicos/Económicos) y hay «Subir archivo» para anexos hechos a mano (sube a Documentos, crea un punto manual en el bloque de la caja y lo carga; queda «Por aprobar»). Regla automática `cajaAutomatica`: «oferta económica» en un punto administrativo → Económicos. La elección se guarda en `postulacion_archivo_caja` (**migration-222 aplicada en producción el 2026-12-10** con OK del dueño; el espejo local Docker no). Multiempresa: la tabla lleva `cliente_id` y la ruta comprueba que negocio y archivo sean del cliente. No cambió quién ve Postulación (admin) ni el candado. Falta: precios a mano sin costeo, «No aplica» para anexos que no corresponden.
- **Mañana (2026-12-10):** (1) probar con una **licitación real**; (2) decidir si la extensión puede **avanzar sola de Siguiente en Siguiente** entre los pasos 1→2→3. Hoy NO lo hace: `extension-mp-segura.test.mts` prohíbe `btnNext`. Si se permite, solo para 1→2 y 2→3 (nunca el paso 3→4, la declaración jurada ni «Confirmar e ingresar»), con la prueba de seguridad actualizada a propósito. Cuidado: «Siguiente» guarda el borrador en la cuenta de MP.
- **Pendiente:** probar la extensión con los pasos 1 a 3 sobre anexos reales en Postulación (la prueba fue con el código inyectado; falta el mensaje real con el servidor de LICITANK); costeos cuya hoja no se llama «LINEAn» no tienen número de línea de MP (la extensión no los toca y lo dice); token propio por usuario/empresa en vez de la sesión de LICITANK; documentos de la empresa (RUT, vigencia, boletín, quiebras) no están cargados; subir los anexos Word/Excel: falta confirmar formatos que acepta MP (LICITANK convierte Word a PDF); pasos 4 y 5 de MP sin ver; botón de marcar POSTULADA; Chrome Web Store o distribución privada; revisar `/privacidad`.

## 2026-12-09 (6) — Postulación asistida: recorrido real de los pasos 1 a 3 de MP con 1434-38-LE26 (borrador de prueba, NADA firmado ni enviado)
- **Hecho (Chrome, sesión de Alexis Tobar, empresa Inversiones Claro):** nombre «PRUEBA - NO ENVIAR - 1434-38-LE26» + descripción, paso 2 con precios, paso 3 visto. Se pulsó «Siguiente» (no «Guardar»); el borrador pudo quedar en la cuenta de MP: borrarlo a mano si aparece.
- **Paso 2 (precios):** MP muestra las líneas por LISTADO, no por producto: línea 1 = Listado A (refrigeradores), 2 = B, 3 = C, 4 = D. Cada una dice **Cantidad 1, Medida Global**, con «Sí oferto / No oferto», «Especificaciones del Proveedor» (máx. 400 caracteres) y «Precio Unitario» (Peso Chileno). **ERROR A CORREGIR en `paquete_postulacion`:** devuelve la línea 1 con cantidad 3 y precio $1.493.076; en MP la cantidad es 1 Global, así que el precio a escribir es el TOTAL de la línea ($4.479.228 neto). Las líneas 3 y 4 se marcan «No oferto».
- **Paso 3 (Documentación Anexa):** tres cajas de archivos: Administrativos, Técnicos y Económicos (cada una con «Seleccionar archivo» y botón de subir; máx. 20 MB y 70 caracteres de nombre), y una cuarta «Agregue desde su equipo» para los «Documentos solicitados para contratar» (RUT legalizado, declaración jurada art. 4 inc. 6 ley 19.886, vigencia de la sociedad, boletín de informes comerciales, quiebras/convenio judicial). Lista «Todos los archivos agregados».
- **Declaración jurada (obligatoria):** «Declaración de ausencia de conflicto de interés e inhabilidades por condenas», estado PENDIENTE, enlace «Declarar y firmar». **Sin firmarla, «Siguiente» muestra «Para poder continuar, debes completar y firmar la declaración jurada» y NO pasa al paso 4.** La firma la hace el Representante Legal de la empresa en MP: LICITANK/Claude no la firman.
- **No visto:** pasos 4 (confirmar e ingresar) y 5 (comprobante); y qué archivos va en cada caja (administrativos = A/E/F/G/H, técnicos, económicos = A a D según las bases).
- **Para la extensión:** campos y orden claros (paso 1 nombre/descripción; paso 2 por línea; paso 3 subir archivos por categoría); la persona hace login, firma la declaración y pulsa enviar.

## 2026-12-09 (4) — Postulación asistida: levantamiento del formulario de oferta de Mercado Público (solo mirar; nada enviado ni guardado; sin código)
- **Decidido (dueño):** mirar cómo se postula en MP con su sesión (Claude in Chrome, la persona inicia sesión; LICITANK nunca guarda la Clave Única) y NO postular nada. Mercado Público no tiene API oficial para ofertar: la única vía es operar su formulario web.
- **Camino visto:** Licitaciones → «Búsqueda de Licitaciones para Ofertar» → ficha (`/Procurement/Modules/RFB/DetailsAcquisition.aspx?idlicitacion=<código>` redirige a `?qs=<cifrado>`) → botón **Ofertar** (arriba a la derecha; `#ibtnOfertar`) → pantalla de resumen con el historial de ofertas propias y **«Ingresar Nueva Oferta»** → «Realizar Oferta para Adquisición <código>», estado «OFERTA NO ENVIADA».
- **Estructura del asistente (5 secciones, a la izquierda):** 1 Completar Nombre de la Oferta · 2 Completar Oferta Económica · 3 Documentación Anexa · 4 Confirmar e Ingresar Oferta · 5 Comprobante de mi Oferta. Botones **Salir / Guardar / Siguiente**.
- **Paso 1 (visto):** Nombre de la oferta (obligatorio, máx. 255), Descripción de la oferta (obligatoria, editor de texto enriquecido), y «Oferta conjunta (UTP)» con opción proveedor individual / parte de una UTP. Aviso: cotizaciones de empresas relacionadas del mismo grupo en un mismo proceso → solo se admite la más conveniente.
- **Técnico:** el formulario vive DENTRO de `Portal/Modules/Menu/Menu.aspx` (marco incrustado, no ventana aparte); el árbol de la página no lo expone y las herramientas de Chrome bloquean leer datos con `qs=` cifrado, así que se lee con capturas. Sitio ASP.NET WebForms con direcciones cifradas por sesión: no se arman a mano.
- **Sesión usada:** Inversiones Claro ARZ SPA, Hábil, unidad «Maquinaria - Servicio técnico - Servicios». Licitaciones de prueba abiertas: 359-141-LP26 y 4642-116-LE26.
- **Pasos 2 y 3 vistos (2026-12-09, tarde; el dueño autorizó borrador «PRUEBA - NO ENVIAR», sin enviar ni borrar):** paso 2 = una tarjeta por línea (clasificación ONU, especificación del comprador, cantidad), «Sí oferto / No oferto» (+ «Marcar todas como No oferto»), cantidad ofertada fija, **Especificaciones del Proveedor** (obligatoria, máx. 400 caracteres) y **Precio Unitario** (obligatorio >0, moneda Peso Chileno); con 0 o vacío sale «Debe ingresar una especificación / un precio». Paso 3 = tres recuadros de archivos (1 Administrativos, 2 Técnicos, 3 Económicos; máx. **20 MB** por archivo, nombre ≤ **70 caracteres**; cada uno con «Seleccionar archivo» + botón de subir), **declaración jurada electrónica obligatoria** «ausencia de conflicto de interés e inhabilidades por condenas» (PENDIENTE, «Declarar y firmar», la firma un Representante Legal; NO se tocó), «Documentos solicitados para contratar» y lista de archivos agregados. En 4642-116-LE26 quedó un borrador con precio 1 y texto PRUEBA en las 2 líneas (no se pulsó Guardar explícito ni Enviar; en la cuenta puede figurar como no enviado). Siguen sin verse pasos 4 y 5.
- **«Declarar y firmar» NO firma al pulsarlo (visto 2026-12-09; lo abrió el dueño, yo solo leí sin marcar nada):** abre una pantalla aparte «Declaración Jurada de Requisitos para Ofertar» (estado PENDIENTE) con: selector de **Representante Legal** (lista del SII, p. ej. el RUT inscrito, más «Otro RUT» y «Extranjero sin RUT»; con Clave Única el RUT debe coincidir), texto «Yo… en representación de <empresa> RUT … para la licitación ID …», **11 casillas** a marcar a mano (condenas, conflictos de interés con funcionarios, sociedades relacionadas, grupo empresarial 9-11, con enlaces «Declarar un posible conflicto de interés»), una casilla final de veracidad con aviso de perjurio (art. 210 Código Penal), y al pie dos botones deshabilitados hasta completar: **ClaveÚnica** y **Firmar sin Clave Única**. O sea, firmar = elegir representante + marcar las casillas + pulsar uno de esos dos botones; es acto personal del representante y NO lo hace LICITANK. Plan acordado: la extensión llena pasos 1-3 y se detiene antes de esta declaración.
- **Decidido (dueño, 2026-12-09):** los precios que se postulan a Mercado Público son SIEMPRE netos; la extensión escribe el neto del costeo. Extensión propia de LICITANK aprobada como camino (diseño en `docs/informes/informe-postulacion-y-conector-claude.md`, sección 3). Borrador de prueba «PRUEBA - NO ENVIAR» en 4642-116-LE26: SÍ quedó guardado (visto 2026-12-09 en Ofertas de la licitación: estado «Guardada», fecha de ingreso vacía, «Mis ofertas» sigue en 0); sus opciones son solo **Editar** e **Historial**, no hay botón Eliminar visible (fila sin tocar). Hay que ver si se puede eliminar o si basta dejarlo «Guardada» hasta que cierre la licitación (21-12-2026).
- **Caso de prueba elegido (dueño, 2026-12-09):** 1434-38-LE26 (negocio 1895, cierra 17-12-2026 15:01) para recorrer todo de la licitación a la postulación. Estaba con Comercial MP; **ahora postula Inversiones Claro** → hay que regenerar anexos A, B, E y G con los datos y el representante de Inversiones Claro (los actuales son de Comercial MP). Por revisar: las bases/Mercado Público podrían exigir **PDF** (los anexos salen en Word, y los Excel); decidir conversión a PDF (y qué pasa con Excel) a medida que se avance.
- **Word → PDF ya existe en el código (visto 2026-12-09, sin cambios):** `app/lib/anexos-doc-legacy.ts` llama al microservicio `conversor-doc` (LibreOffice, `/convertir-pdf` de .docx a .pdf; aviso en `generar-firmado/route.ts`: la paginación de LibreOffice puede mover la firma/timbre respecto de Word). Falta decidir si el paquete de postulación convierte con eso o si MP acepta Word/Excel (no se pudo leer la ficha: abre en ventana emergente y MP bloquea la URL con `qs=` fuera del portal; ese día MP dio un error 403.18 propio). Los Excel de anexos económicos: sin definir.
- **No visto aún:** pasos 4 y 5 (confirmación y comprobante; piden la declaración firmada). Para avanzar del 1 al 2 hay que escribir nombre y descripción y pulsar Siguiente, lo que probablemente guarda un borrador «no enviado» en la cuenta: pendiente decisión del dueño. No se encontró un manual oficial de ChileCompra para estos pasos.
- **Multiempresa:** la postulación asistida deberá usar la sesión de MP de cada empresa-cliente; nunca una cuenta compartida.

## 2026-12-09 (3) — Conector: `historial_resultados` (pedido del dueño; en código, sin commit, sin desplegar, sin probar con claude.ai)
- **Hecho:** `historial_resultados` entrega, sin llamar a Mercado Público (lee `adjudicacion_cache`), efectividad ganadas/perdidas, por empresa que postula, quién nos ganó y por cuánto, organismos, productos donde perdemos con precio mediano ganador y las últimas licitaciones resueltas; con `codigo` explica una licitación (quién ganó cada línea, precio, oferentes, acta). Reutiliza `competencia-core.ts` (mismo criterio que la pantalla Competencia) en `anexos-claude-historial-core.ts`; la herramienta está en `anexos-claude-mcp.ts`. Filtros opcionales `organismo` y `limite` (1-30).
- **Alcance:** admin o `ver_otros_negocios` ven todos los negocios de la empresa; el resto, solo los asignados. Detalle con `codigo` exige poder ver esa licitación.
- **Decidido en el diseño:** la comparación «nuestra oferta vs adjudicado» solo se calcula si se perdió una licitación de UNA línea y hay `monto_ofertado`; con varias líneas no (la primera versión mostró «22,9 % más barato» en 2730-133-LE26 comparando contra el total de 3 líneas). La nota avisa de verificar que ambos montos estén en la misma base (neto o con IVA): **no está confirmado si `monto_ofertado` es neto**.
- **Probado:** 29 tests del conector (5 + 1 nuevos de historial) y lectura real en el Docker local (`scripts/scratch/probar-historial-mcp.mts`): 334 negocios, 292 resueltas, 76 ganadas, 216 perdidas, efectividad 26 %, 233 competidores, $8.215 MM adjudicados a terceros. No se probó desde claude.ai.
- **Datos incompletos que Claude verá:** muchas licitaciones traen `licitacion_organismo` vacío (aparece «Sin organismo» arriba en la lista); es el hueco ya anotado en el plan «LICITANK 100 % en la BD».
- **Multiempresa:** filtra por `cliente_id` de la clave y por los RUT de las empresas de ese cliente; nombres y RUT de competidores son datos públicos del acta. Conector sigue solo ICA.
- **Pendiente:** comparar con el costeo de lo ofertado (precio por línea nuestro vs ganador), tope de presupuesto por línea, desplegar y probar en claude.ai.

## 2026-12-09 (2) — Conector: `costeo_negocio` y `auditor_negocio` (pedido del dueño; en código, sin commit, sin desplegar, sin probar con claude.ai)
- **Hecho:** `costeo_negocio` entrega por línea costo, precio de venta neto y margen **sobre la venta** (27 % de recargo = 21,3 %), totales con costos adicionales, líneas con margen bajo (mínimo 20 %, ajustable) y líneas sin costo cargado; usa `editorAFilasCosteo` (las mismas fórmulas del editor), solo hojas que se ofertan. `auditor_negocio` resume Pre-postulación: líneas con opción aprobada, causales de admisibilidad abiertas con cómo cerrarlas, compromisos sin confirmar, documentos de la oferta sin archivo y candado. Archivos: `anexos-claude-costeo-core.ts`, `anexos-claude-auditor-core.ts`, herramientas en `anexos-claude-mcp.ts`; `INSTRUCCIONES` las nombra.
- **Permisos (iguales a las pantallas):** costeo = admin o `costeo_editor` (ve todo) o visor (`costeo_ver`, `compras_ver`, `compras_todo`, `compras`, `compras_auditor`: solo lectura, **sin costo real**); Auditor = admin, `auditor_tecnico` o `auditor_compra`. Sin permiso, Claude recibe un aviso claro.
- **Decidido en el diseño:** `auditor_negocio` NO entrega marca ni modelo (misma regla de las fuentes de anexos). Sin opciones aprobadas no dice «limpia» ni «puede generar»: devuelve `null` y un aviso «no se ha evaluado» (visto en 1426039-8-LE26, Docker local: 31 líneas, Auditor sin usar).
- **Probado:** 23 tests del conector (6 nuevos de costeo/Auditor + 1 del caso sin Auditor), tsc sin errores en `app/`, y lectura real en el Docker local con `scripts/scratch/probar-costeo-auditor-mcp.mts` (1426039-8-LE26: venta $53.696.693, costo $44.494.605, margen 17,1 %, 31 líneas bajo 20 %). No se probó desde claude.ai.
- **Ojo:** al armar el Auditor la app ordena sus propios compromisos repetidos y precarga costos asociados (igual que al abrir la pantalla); no toca datos del usuario, pero la herramienta no es «cero escritura» estricta.
- **Privacidad / multiempresa:** el costo y el margen salen a la cuenta de claude.ai de cada persona con permiso; `/privacidad` ya nombra costeo y Auditor, falta revisar con el abogado que cubra costo y margen. Filtra por `cliente_id` de la clave; el conector sigue solo ICA.
- **Pendiente:** presupuesto/tope por línea en `costeo_negocio` (hoy no se compara con el tope); historial de resultados; desplegar y probar en claude.ai.

## 2026-12-09 — Conector: herramienta `estado_negocio` (pedido del dueño; en código, sin commit, sin desplegar, sin probar con claude.ai)
- **Decidido (dueño):** Claude tiene que ver el negocio completo, no solo los anexos; se avanza paso a paso. Primer paso: el estado. Después: costeo y Auditor, historial de resultados, y el llenado asistido del formulario de Mercado Público (antes hay que ver el formulario real con la sesión del dueño; sin API oficial para ofertar).
- **Hecho:** `estado_negocio` (en `anexos-claude-mcp.ts`; lógica pura en `anexos-claude-estado-core.ts`, 7 tests en `app/lib/__tests__/anexos-claude-estado.test.mts`). Entrega etapa, fase (en preparación / postulada / con resultado / descartada), `ya_postulada`, cierre y horas restantes, encargado, empresa que postula, estado en Mercado Público, `puede_crear_anexos` con su motivo, `falta` (empresa sin elegir + pendientes de Pre-postulación) y `avisos`. `listar_anexos` ahora trae `etapa` y `ya_postulada`: arregla el fallo del 4-dic en que Claude dijo «ya no se puede postular» en un negocio POSTULADA.
- **Multiempresa:** sirve para otro cliente (filtra por `cliente_id` de la clave, sin datos de empresa en el código); el conector sigue siendo solo ICA por lo ya anotado.
- **Pendiente:** desplegar y probar en claude.ai con un negocio POSTULADA y uno en preparación; las herramientas de costeo, Auditor e historial.

## 2026-12-07 — Claude edita todo el anexo, se revisa y aprende en LICITANK (pedido del dueño; sin commit, sin desplegar)
- **Decidido:** aprender es fundamental y se guarda en LICITANK (tabla `claude_notas`, ya creada), no solo en el proyecto de claude.ai: reemplaza lo del 2026-12-04. Claude guarda la regla al ser corregido, sin pedir permiso, y avisa; `olvidar_regla` la borra.
- **Decidido:** una sola tanda de preguntas y genera todos de una vez; reemplaza «uno a uno y espera visto bueno».
- **Hecho:** `ver_anexo` entrega el documento como «id|texto»; `guardar_borrador` acepta `correcciones` y `aprendido` y devuelve `como_quedo` para que Claude se revise. Reglas en `claude-notas.ts`, ediciones en `anexos-claude-corregir.ts`. Protegidos: montos, RUT que no esté en la ficha, fórmulas e itemizado.
- **Probado:** tests y el Word E real. Pantalla para ver las reglas no hay (se piden por chat).
- **Desplegado** y las instrucciones nuevas pegadas en el proyecto (2026-12-07). **Falta** desplegar el filtro que impide guardar cuentas bancarias como regla.
- **Prueba real en claude.ai (2026-12-09, 1434-38-LE26):** una tanda de preguntas, A, B y E firmados de una vez, sin errores de fecha, SÍ/NO ni correo (revisado por dentro: precios, firma estampada, sin marcadores); guardó 5 reglas en LICITANK. El dueño abrió A, B y E en Excel/Word y se ven bien. Pendiente: G, H y el respaldo de integridad (esperan respuestas del dueño).
- **Pendiente aparte:** `listarParrafos` se traga el párrafo que sigue a un `<w:p/>` autocerrado.
- **Multiempresa:** reglas filtradas por `cliente_id`; el conector sigue solo para Grupo ICA.

## 2026-12-07 — Correcciones del dueño a los borradores de Claude (sin commit, sin desplegar)
- **Reglas:** el día se escribe «a 17 del mes de…» (el marcador «XX días» se va entero); respondido el SÍ/NO, el «(SI/NO)» se borra; lo escrito en un Excel tiene que leerse entero.
- El correo y las descripciones sí estaban en el Excel, pero la fila era de una línea: ahora crece, y un texto largo baja a letra 10.
- Solo flujo Claude. Probado con tests y los borradores A, B y E reales; **sin abrir el Excel en pantalla**.
- **Pendiente:** regenerar A, B y E firmados después de desplegar.

## 2026-12-07 — Prueba real en claude.ai con 1434-38-LE26 (borradores A, B y E sin firma)
- Funcionó: dijo qué anexos van, usó las respuestas por empresa, preguntó el plazo; ID, SÍ, precios y totales quedaron escritos. Sin ver el Excel abierto.
- **Confirmado por el dueño:** la representante legal de Comercial MP es Carolina Gonzalez M. (la ficha está bien; los anexos de septiembre iban con Lidia Valenzuela). Pendiente: regenerar firmados.
- Visto: como no se respondió lo de la firma, generó sin firma en vez de volver a preguntar.

## 2026-12-07 — Respuestas habituales por empresa, una sola vez (pedido del dueño; pegado en el proyecto de claude.ai; sin probar en un chat)
- **Decidido:** Claude NO consulta anexos anteriores al llenar (gasta tokens). Lo estable de cada empresa va en `docs/claude-respuestas-empresas.md`, que se pega en las instrucciones del proyecto de claude.ai.
- Salió de 8 anexos presentados (integridad y sustentabilidad); declaraciones juradas no revisadas.
- **Multiempresa:** el archivo es solo de Grupo ICA; otro cliente arma la suya en su proyecto.

## 2026-12-07 — Claude pregunta antes, va uno a uno y llena lo que el motor no veía (pedido del dueño; desplegado)
- **Reglas del dueño:** antes de guardar muestra lo que va a escribir y espera el visto bueno; detecta qué anexos corresponden y va uno a uno; el documento del organismo no se modifica, solo se llena; las respuestas sobre la empresa se aprenden en la memoria del proyecto de claude.ai. Reemplaza «haz todos sin detenerte y pregunta al final».
- **Casillas nuevas (solo flujo Claude, `anexos-claude-extras.ts`):** rayas «___» tras «Marque con una X», celdas de tabla vacías, «(debe indicar el ID)» y «XX días»; avisa lo que siga sin llenar. La generación de la pantalla no cambió.
- **Probado:** tests y los Word E y G de 1434-38-LE26 (mismos párrafos antes y después). Falta desplegar y **actualizar las instrucciones del proyecto en claude.ai** con `docs/claude-proyecto-instrucciones.md` (con OK del dueño).
- **Dato del dueño:** Comercial MP **sí** tiene programa de integridad. Sin documento de respaldo cargado en LICITANK; criterios sustentables sin respuesta aún.

## 2026-12-07 — Claude llena el formulario de oferta en Excel (pedido del dueño; desplegado)
Caso: A y B de 1434-38-LE26. La tabla parte en la fila 32 (se miraba hasta la 30) y «ITEM» se tomaba por la columna del producto.
- **Hecho:** `listar_anexos` / `ver_anexo` / `guardar_borrador` aceptan `.xlsx` (`anexos-excel-formulario.ts`). El motor pone razón social, RUT, teléfono/correo, precios del costeo y totales, y la firma sobre «FIRMA…» (timbre solo si el rótulo lo pide). Claude propone el plazo (persona o Auditor) y la «descripción del oferente».
- **Regla:** no se guarda si algún ítem queda sin precio o su cantidad no calza con el costeo. No se compara contra el total del costeo (se oferta por listado).
- **Probado:** tests con un libro armado con la forma real. Sin probar con los archivos reales ni abrir el resultado en Excel (logo, formato, posición de la firma).
- **Pendiente:** la pantalla de Pre-postulación sigue sin generar Excel; en el Word E, «ID (debe indicar Id de la licitación)» queda sin llenar.

## 2026-12-07 — Firma y timbre se estampan sin fondo blanco (pedido del dueño; desplegado)
- **Regla:** `descargarFirma` pasa la imagen por `quitarFondoBlanco` (`imagen-sin-fondo.ts`): si el borde es blanco, el blanco queda transparente (también dentro del timbre). No toca imágenes ya transparentes ni con fondo de color o gris. Vale para el Word y para «firmar PDF», de cualquier empresa; el archivo guardado no cambia.
- **Probado:** tests y `tsc`; la misma regla sobre la firma y timbre reales de Comercial MP en el navegador. Sin generar un anexo con el cambio.
- **Fuera:** la vista previa en pantalla, la ficha técnica y los documentos de Compras siguen usando la imagen original.

## 2026-12-04 — Revisión en producción del llenado con Claude (desplegado; sin generar ningún borrador todavía)
- **Comprobado:** `ver_anexo` en 2446-330-LE26 ya entrega los lugares de firma.
- **Hecho:** instrucciones del proyecto «MCP LICITANK» actualizadas en claude.ai con `docs/claude-proyecto-instrucciones.md` (con OK del dueño; comprobado reabriéndolas).
- **Falta para generar:** las 8 licitaciones vigentes revisadas no tienen empresa elegida (el conector no abre sus anexos); Comercial MP e Inversiones Claro no tienen certificados ni experiencia cargados (tampoco el programa de integridad); Comercial MP sin notaría, repertorio ni fojas.
- **Por mirar en el primer borrador:** en FORMULARIO N°3 de 2446-330-LE26 el párrafo con «XXXX» aparece como una sola casilla.

## 2026-12-04 — Claude llena todo: SÍ/NO, integridad, declaraciones y firma con timbre (paso 5; desplegado)
El dueño: lo que más importa es generar todos los anexos de una vez, con firma sí o no y timbre si lo pide. La generación antigua no se toca (no se cambió ningún archivo del motor).
- **Hecho:** `ver_anexo` entrega casillas para marcar con sus opciones y los lugares de firma. `guardar_borrador` pide `firmar`; si es true estampa la firma principal y el timbre donde la leyenda lo pide (modo «firmar en Word», flotante). «Todos de una vez» es Claude recorriendo los anexos; no hay herramienta por lote.
- **Reglas:** dato = cita literal (ficha, costeo, Auditor, bases, documento de la empresa) o respuesta de la persona. SÍ/NO, declaraciones y opciones: Claude decide con sustento y quedan listadas para revisar. «Cumple» solo desde un requisito cumplido del Auditor o la persona. Montos nunca. Casillas de terceros nunca. La fuente «persona» no se puede comprobar: queda registrada en la actividad.
- **Probado:** tests; generación con firma sobre 18 anexos Word locales (imágenes puestas en los que pedían firma; uno ya venía mal formado) y marca de opción más firma en un Word de prueba. Sin probar contra base, R2 ni desde claude.ai; sin mirar cómo queda la firma en Word.
- **Al desplegar:** sin migraciones. Actualizar el conector en claude.ai y las instrucciones del proyecto con `docs/claude-proyecto-instrucciones.md`.
- **Pendiente:** documentos nuevos guardados en Word, adjuntar certificados existentes, anexos Excel/PDF por Claude, verificación por anexo en pantalla, subir la oferta al portal.
- **Multiempresa:** documentos citados filtrados por `cliente_id` y empresa del negocio; firma y timbre salen de la ficha de esa empresa.

## 2026-12-04 — La guía y la memoria viven en el proyecto de claude.ai, no en LICITANK (desplegado)
El dueño vio en LICITANK las secciones de guía y memoria y pidió que eso esté en su proyecto «MCP LICITANK». Reemplaza lo decidido el mismo día (guardar guía y notas en LICITANK).
- **Hecho:** quitadas las secciones «Lo que Claude sabe de la empresa» y «Memoria de Claude», `proponer_nota`, `claude-notas.ts`. Las tablas `claude_notas` y `claude_guia` quedan en la base sin uso (no se borraron). Nueva `listar_empresas` (ficha sin banco, qué firma/timbre/logo hay, documentos); `leer_documento_empresa` va por empresa. Datos, documentos, firmas y logos siguen una sola vez en LICITANK.
- **Guía:** `docs/claude-proyecto-instrucciones.md`, ya guardada en las instrucciones del proyecto en claude.ai. Si cambia una regla del conector, actualizar ambas.
- **Pendiente:** paso 5 (llenado completo con SÍ/NO e integridad, documentos como fuente), firma/timbre/logo puestos por LICITANK en el borrador, documentos nuevos guardados en Word.
- **Sin probar** contra una base ni desde claude.ai.
- **Multiempresa:** empresas y documentos filtrados por `cliente_id`; la guía no tiene datos escritos en el código.

## 2026-12-04 — Claude lee documentos de la empresa y una guía de llenado (paso 4; desplegado y panel visto en producción; lectura por Claude sin probar, la empresa de 2446-330-LE26 tiene 0 documentos)
- **Hecho:** `listar_anexos` entrega `guia_de_llenado` y `documentos_de_la_empresa`; herramienta nueva `leer_documento_empresa` (Word, Excel, PDF; los escaneados pasan por el OCR del servidor; imágenes sueltas no). La guía se escribe en Pre-postulación › Anexos con tu Claude (tabla `claude_guia`, `app/lib/claude-empresa.ts`, `GuiaClaude.tsx`).
- **Reglas:** documentos con nombre bancario no salen hacia Claude (se filtran por título y nombre de archivo, no por contenido). Los documentos aún NO son fuente para escribir casillas (paso 5).
- **Antes de desplegar:** `scripts/aplicar-migration-220.mjs --produccion`; sin la tabla el panel de Claude no aparece. Después, actualizar el conector en claude.ai para ver la herramienta nueva.
- **Visto** solo como vista temporal con datos de muestra (~900 px, claro y ventana de la guía en oscuro).
- **Multiempresa:** guía con `cliente_id`; documentos filtrados por la empresa del negocio y su cliente; conector sigue solo para Grupo ICA.

## 2026-12-04 — «Abrir en Claude» abre dentro del proyecto de cada persona (desplegado; el campo se ve en producción)
- **Hecho:** en «Mi conexión» se pega el enlace del proyecto de claude.ai; se guarda por persona (`claude_conexion.proyecto_id`) y el botón abre `claude.ai/new?q=…&project=<id>`. Comprobado en claude.ai que así llega el pedido escrito dentro del proyecto (parámetro no documentado: puede cambiar). El dueño creó su proyecto «MCP LICITANK».
- **Antes de desplegar:** `scripts/aplicar-migration-219.mjs --produccion`; sin la columna, el estado de conexión y «Mi conexión» fallan.
- **Visto** solo como vista temporal con datos de muestra.
- **Multiempresa:** el enlace es de cada usuario, nada escrito en el código.

## 2026-12-04 — Decisiones del dueño: el camino de Claude es aparte y llena todo (sin programar el llenado)
- **La forma de siempre no se toca:** el motor, «Generar» y Programa de Integridad manual siguen igual. Claude es un segundo camino, totalmente aparte, para anexos y documentos.
- **Claude llena todo** lo que pida la licitación: también integridad, SÍ/NO, declaraciones y documentos nuevos; adjunta certificados que ya estén guardados (no crea los de terceros). Se le advirtió que un SÍ/NO mal marcado compromete a la empresa.
- **Propuesta explicada, a construir paso a paso:** documentos, anexos de ejemplo y guía de llenado guardados en LICITANK por empresa (no en Drive); precios desde el costeo, «cumple» técnico desde el Auditor; dato que no exista se pregunta; cada borrador indica qué decidió Claude y de dónde; un solo proyecto en claude.ai con su enlace en LICITANK; correcciones subidas → Claude propone notas.
- **Orden:** 1) desplegar memoria (hecho), 2) proyecto en claude.ai (dueño), 3) subir certificados y programa de integridad en Empresas (dueño), 4) Claude lee documentos y guía, 5) llenado completo, 6) enlace, correcciones, ejemplos, certificados y eliminar borradores desde el panel.

## 2026-12-04 — Memoria de Claude en LICITANK (desplegada; vista en producción sin notas; agregar y proponer sin probar)
El dueño preguntó cómo «aprende» Claude de lo que se hace en las licitaciones; eligió guardar la memoria en LICITANK (no un proyecto de claude.ai por licitación).
- **Hecho:** notas por licitación o por empresa que postula (tabla `claude_notas`, `app/lib/claude-notas.ts`). En Pre-postulación › Anexos con tu Claude se agregan, aprueban y quitan (`MemoriaClaude.tsx`). Claude las recibe en `listar_anexos` y `leer_bases`, y propone con `proponer_nota`.
- **Reglas:** lo que propone Claude no se usa hasta que una persona lo aprueba; una nota nunca es fuente para llenar casillas. Aprueba o quita cualquiera con permiso «Anexos» que vea la licitación, también las de toda la empresa.
- **Antes de desplegar:** aplicar `scripts/aplicar-migration-218.mjs --produccion`; sin la tabla el panel entero no aparece. Después de desplegar, en claude.ai puede hacer falta actualizar el conector para ver la herramienta nueva.
- **Visto** solo como vista temporal con datos de muestra (~900 px claro y ~500 px oscuro).
- **Multiempresa:** la tabla separa por `cliente_id`; el conector sigue solo para Grupo ICA.
- **Pendiente:** firma y logo en los borradores; que Claude vea etapa y cierre del negocio.

## 2026-12-04 — «Anexos con tu Claude» rediseñado con el logo de Claude (desplegado y visto en producción)
**Producción, 4-dic (en Chrome, 2446-330-LE26, 1568 px, claro):** panel y ventana «Mi conexión» se ven, estado «Claude conectado», la elección de tarjeta cambia el pedido, «Abrir en Claude» arma `claude.ai/new?q=…` (la apertura se interceptó; esa dirección se abrió aparte y trae el pedido escrito). No se envió. Hay 1 borrador de Claude (Formulario N° 1), sin revisar su contenido.
**En vivo:** el dueño envió «Buscar riesgos»; Claude usó el conector, citó las bases, y no creó borradores nuevos. Las citas no se cotejaron contra los documentos. **Pendiente:** `listar_anexos` no entrega etapa ni cierre, así que Claude advirtió «ya no se puede postular» en un negocio que figura POSTULADA.
El dueño pidió el panel «bonito», mostrando qué se hace con Claude y con su logo.
- **Hecho:** cuatro tarjetas elegibles (Crear anexos, Buscar riesgos, Qué falta, Resumir las bases), pedido a la vista, «Abrir en Claude», estado de la conexión (Sin conectar / Clave creada, sin usar / Claude conectado) y borradores. Logo en `app/negocios/[id]/LogoClaude.tsx`: dibujo propio parecido al destello de Claude (#D97757), no es el archivo oficial.
- **Visto en navegador** solo como vista temporal con datos de muestra (la pantalla real pide login): ~900 y ~500 px de panel, claro y oscuro. Falta verlo en producción tras desplegar.

## 2026-12-04 — «Anexos con tu Claude»: ejemplos y botón «Abrir en Claude» (reemplazado por el rediseño de arriba)
El dueño conectó su claude.ai (plan Pro) en producción y el primer pedido sobre 2446-330-LE26 «salió bien» (su reporte). Pidió algo como la sección «Lo que le puedes pedir» de Onslov, con el chat dentro de LICITANK: claude.ai no se puede incrustar ni usar la suscripción dentro del sistema.
- **Hecho:** cuatro pedidos de ejemplo (Crear anexos, Riesgos, Qué falta, Resumen de bases), «Abrir en Claude» abre `claude.ai/new?q=…` en una ventana aparte y además copia el pedido; la lista de borradores se refresca al volver a la pestaña. Probado en Chrome que claude.ai trae el pedido escrito (muestra su aviso de precaución y no lo envía solo).
- **Pendiente / ideas sin aprobar:** conectar iniciando sesión (OAuth) en vez de clave; herramientas de ventas y órdenes de compra; botón propio «Llenar anexos» dentro de LICITANK con GLM o Claude por API.

## 2026-12-04 — Conector de Claude (MCP) para anexos (en código y probada la lectura en Docker local; sin commit, sin desplegar, sin ver en pantalla)
**Producción, 4-dic (revisado en Chrome):** desplegado en licitank.cl; `/api/mcp` responde 401 sin clave y 405 a GET; el panel y la ventana se ven. El 500 de `GET /api/perfil/claude` era la tabla faltante: el dueño aplicó migration-217 en producción y la ventana ya abre sin error. Pendiente: crear la clave, conectar claude.ai y guardar el primer borrador (ese día ninguna de las 27 licitaciones en preparación y vigentes tenía empresa elegida).
Pedido del dueño: crear los anexos **con su cuenta de claude.ai**, no con API de pago. La primera versión del día (botón con `@anthropic-ai/sdk` y `ANTHROPIC_API_KEY`) se retiró entera, librería incluida.
- **Cómo funciona:** cada persona crea su clave en Pre-postulación › «Conectar mi Claude» y agrega en claude.ai un conector personalizado con `<dominio>/api/mcp` y la cabecera `x-api-key`. Herramientas: listar_licitaciones, listar_anexos, ver_anexo, leer_bases (completas, en trozos), guardar_borrador (`BORRADOR_CLAUDE_<fecha>_…`, caja «Borradores Claude»: no pisa nada y va sin firma).
- **Regla:** Claude propone y `anexos-claude-core.ts` decide: el valor debe estar copiado en una cita literal de la fuente. Nunca montos, SÍ/NO, «cumple», catálogo, observaciones ni firmas; plazo y garantía solo desde el Auditor; datos de la empresa solo desde la ficha; de las bases solo datos de la licitación. Respeta candado, congelamiento, permiso «Anexos», visibilidad de la licitación y cruce del total con el costeo.
- **Seguridad:** `/api/mcp` es pública en `proxy.ts` y exige la clave en cada llamada; en la BD solo la huella (tabla `claude_conexion`, migration-217); cuenta desactivada o sin permiso = 401. Protocolo propio mínimo (`mcp-protocolo.ts`), sin dependencia nueva.
- **Multiempresa:** solo Grupo ICA (rutas `interno` o 404). La clave lleva `cliente_id`. Para venderlo: anexos con `cliente_id` y nombrar a Anthropic en `/privacidad`. Salen a la cuenta de claude.ai de cada persona: ficha (sin banco ni firma/timbre), costeo, Auditor, bases y texto del anexo.
- **Pendiente (dueño):** aplicar `scripts/aplicar-migration-217.mjs --produccion` (en el Docker local ya está), desplegar (claude.ai solo llega a HTTPS público, puerto 443), conectar y probar con una licitación real; ver el panel a 1366 y 800, claro y oscuro. **Probado en Docker local (con OK del dueño):** 401 sin clave y tras desconectar; las 5 herramientas se anuncian; listar_licitaciones, listar_anexos, leer_bases (57.000 a 214.000 caracteres, en trozos) y ver_anexo sobre Word .docx reales (la ficha sale sin datos bancarios). Los .doc no se probaron (conversor apagado en local) y guardar_borrador tampoco (sube a R2). En plan Team de claude.ai la clave la pone el dueño de la organización y sirve para todos (cada acción quedaría a su nombre).

## 2026-11-25 — Auditoría con banco de 14 licitaciones (Docker local, sin tocar el VPS): 6 arreglos generales + IA medida
Banco: 2723-79, 2981-334, 3978-14, 1002588-102, 1057536-137, 1180747-16, 3489-29, 2495-17-B226, 2585-87, 2924-25, 1013353-36, 4844-24, 1057922-28, 2296-48 (130 Word; costeo, bases, Auditor y OC reales copiados al Docker `licitank-dev-db` con una copia selectiva; los `.doc` convertidos con Word). `scripts/anexos-banco.mts --lic COD,… --con-datos` (nuevo) usa costeo/bases/Auditor como la ruta real y guarda texto generado y totales para el diff. Línea base → después: 1107 → 1125 automáticos solo con código (+15 con la IA), 0 regresiones, 0 errores.
**Arreglado (general, con test):** (1) `<w:br/>` entre textos de una celda = espacio («Valor Neto⏎Unitario» no era precio unitario; 2723-79 Formato 6 sin unitarios ni pie); (2) la fila se nombra por la columna «Descripción», no por «Ítem 1.1» (el precio nunca cruzaba con el costeo); (3) `matchPorSimilitud`: emparejado con el costeo sin IA cuando solo difiere el «- modelo» o la puntuación (con candados: números iguales, sin empate); (4) «Descripción de los productos ofertados» del técnico = costeo + cantidad + lo ofertado del Auditor aprobado (sin marca ni modelo; un producto por párrafo; avisa los que quedan solo con nombre); (5) el rótulo «(NOMBRE DEL PROPONENTE…)» bajo la raya ya no se toma por casilla (4844 Anexo 3 borraba el rótulo y repetía el nombre); «a … días del mes de … del año …» dentro de un párrafo largo se llena; (6) **dato equivocado en producción**: la IA de bases copiaba el texto del requisito en las columnas CUMPLE / CATÁLOGO / OBSERVACIONES (1180747-16 Formulario 3) porque «1.2 | UNIDAD DENTAL» (numeración decimal) se tomaba por encabezado; ahora esas columnas nunca pasan por la IA de bases.
**IA medida (código actual, 130 anexos):** sin IA 1125 casillas; GLM-4.7 (lo de producción) 1140 (+15, todas precios de económicos: 2296-48 $21.589.995, 2924-25 $22.748.250, 4844 Anexo 5 total con IVA $43.859.790 = costeo); Kimi K2.6 sin razonar 1147 (+22; las 7 extras, en 2981-334, son «36»/«36 GPS TRACKER» de las bases sin poder verificar de qué lote son: riesgo). Costo: GLM ≈ US$0,68 y ~9 min de IA por las 130; Kimi ≈ US$1,24 y ~30 min. **Descubrimiento:** TODAS las llamadas de IA de anexos estaban fijadas a `glm-4.7` + `soloGlm`; las primeras pasadas «Kimi» eran GLM. Ahora `opcionesIAAnexos` (anexos-ia-opciones.ts) lo centraliza y `ANEXOS_IA_PROVEEDOR` permite medir otro proveedor (por defecto nada cambia). Kimi K2.6 razonando en `low` NO se midió (se detuvo por costo/tiempo).
**Veredicto:** el código manda; la IA solo aporta en el emparejado de precios cuando los nombres difieren mucho, y GLM-4.7 ya lo hace bien y más barato; no cambiar a Kimi. `ANEXOS_IA_REPASO` no se volvió a medir. **No hecho** (la auditoría se cortó a pedido del dueño): comparación casilla por casilla contra lo presentado (casi todo está como PDF firmado) y las 3 licitaciones de reserva (2585-142, 4494-69, 2446-240, 986278-14 quedaron copiadas en el Docker sin usar).
**Pendiente / por decidir:** la línea del Auditor del escaño en 2723-79 figura como línea 1 igual que el basurero (numeración del Auditor); typo «Electristatica» viene del Auditor; fecha «a … días del mes de …» en párrafos distintos (1002588 Anexo 2-A) sin resolver; el 85 % de lo pendiente son tablas de especificaciones que solo llena el Auditor aprobado. El conversor `.doc` del VPS no se alcanza desde el PC (Word COM sirvió). Sin commit ni deploy; en el árbol hay cambios de OTRAS sesiones que no son de esta auditoría.

## 2026-11-12 — «No me separa los anexos» en 2981-334-LE26 (ANEXOS_EDITABLES.doc): 0 → 8 anexos
Causa: el organismo rotula **«ANEXO A/B/C/D» con una letra sola** (título «“PROPUESTA ECONÓMICA”» abajo) y varios abren con **«ANEXO» pelado** + título en la línea siguiente; ninguna de las 10 formas lo cubría (0 encabezados). Arreglo general en `anexos-dividir.ts`: undécima forma `RE_ENCABEZADO_LETRA_O_SOLO` (mayúsculas, línea completa, solo párrafos sueltos, nombre de archivo «A», «B»…) + `ajustarPorBannersDeSeccion` (banner «[OTROS] ANEXOS A COMPLETAR POR EL OFERENTE (…)» viaja con el anexo que presenta; si el anexo del grupo no trae «ANEXO», la primera línea tras el banner es su título: «IDENTIFICACIÓN Y DECLARACIÓN JURADA PERSONAS JURÍDICAS») + el subtítulo ya no recoge prosa larga. Test de regresión agregado. Probado con el .doc convertido con **Word** (acá no hay LibreOffice): el conversor del VPS puede pegar párrafos (ver 13-ago); si en producción sigue sin separar, revisar ese XML. Los anexos ya separados mal siguen en la BD: hay que volver a separar.

## 2026-11-09 — Revisión del dueño de 4022-19-LE26: Descripción del económico y ESPECIFICACIÓN con lo que ofertamos
El dueño abrió los anexos de 4022-19-LE26 (probados el 06-nov) y encontró dos cosas:
- **Económico, «Descripción» vacía.** Tabla «Descripción | Precio Total» de UNA fila (neto/IVA/total apilados a la derecha). Regla del dueño: ahí van los nombres de los ítems del costeo, y según el anexo la columna se llama Descripción, Ítem, Producto o Detalle. `resolverDescripcionDeItems` (anexos-tabla-por-orden.ts): solo con una fila de datos, sin columna «unitario», con una columna de total y la celda vacía; nombres unidos con «; ». Ojo: «Precio Total» NO es precio unitario (la regla se descartaba a sí misma con `esCandidatoDePrecioUnitario`). Verificado con el .docx real: los 7 productos.
- **Técnico, ESPECIFICACIÓN: va SOLO lo que nosotros ofertamos** = la columna derecha del Auditor (el dato ofertado leído de la ficha), NO el texto del requisito de las bases, y **sin marca ni modelo** (regla vigente de la ficha propia: nombrarlos nos amarra a entregar ese equipo; `sinMarcaNiModelo`). `textoEspecificacionDeFicha` reescrita: solo requisitos CUMPLE (o confirmados a mano) con valor ofertado; sin rótulos sueltos («marca,») ni coma decimal rota. `fichasDesdePanel` usa la misma limpieza que la ficha propia (`datoParaPresentar`, `datoDeComplemento`). Resultado 4022-19 L1: «Litio LiFePO4 12,8 V, 100 Ah, >6000 ciclos al 80% DOD.».
- **Auditor: «Lo que ofertamos» obligatorio al dar por cumplido un ❌/❓.** Pedido del dueño: en los requisitos «no cumple»/«falta dato» el asistente debe escribir lo que ofertamos para que pase a las fichas técnicas y el anexo y no quede vacío. `Confirmacion.valor` (se guarda en el evento `confirmacion_tecnica`), `confirmarCelda(..., valor)`, la ruta `confirmar_celda` rechaza (400) sin valor de 3+ caracteres salvo `exigirValor: false` (la aceptación EN LOTE del EM de lo ya complementado); la pantalla (`CeldaTecnica`, AuditorOpcionesPanel.tsx) tiene el cuadro obligatorio y muestra «Ofertamos: …» en lo confirmado. Lo usan `fichasDesdePanel` (anexo) y `especificacionesDeOpcion` (ficha propia en PDF). **Sin ver en el navegador** ni probado con un clic real (regla: las confirmaciones las hace el equipo).
**Pendiente / por mirar:** el tubo (L3 de 4022-19) sigue vacío: su requisito figura «cumple» pero sin dato ofertado en el Auditor (el asistente debe escribirlo); el «modelo» a veces es en realidad una medida («Perfil Tubo… 3" x2.0 X6MTS.») y al quitar el modelo se pierde esa medida; las confirmaciones ya hechas antes de este cambio no tienen valor ofertado.

## 2026-11-06 (noche) — Prueba de económicos con costeo real: 7 de 8 bien (2483-265 ya estaba bien: solo plazo y garantía pendientes, los compromete el oferente); falta 1 (1057898)
Pedido del dueño: probar la creación de anexos (admin/técnico/económico) sobre licitaciones reales **sin guardar nada**. Todo en memoria (`auditor-anexos-generacion.mts` + `analizarAnexoParaUI`/`generarAnexoFinal` con costeo real; solo SELECT a la BD).
**Barrido de 190 documentos (250 anexos):** 0 rotos, 0 ciegos; 122 con casillas pendientes, casi todos administrativos y por datos que la ficha no tiene o que decide el oferente (correcto). Ese auditor NO usa costeo/Auditor: no sirve para juzgar económicos ni técnicos.
**Económicos con costeo real (8):** 2827-102, 4844-24 y 4022-19 bien y calzan con el costeo; fallaban 3712-74, 808211-6, 1057898-112 y 2013-22.
**Arreglado (general, con test):**
- **Subtítulo de grupo dentro de la tabla de precios (3712-74-LP26, Anexo 7, 39 líneas):** «EQUIPOS» (una celda) justo bajo el encabezado terminaba la tabla y no se ofrecía ni un precio. `esSubtituloDeGrupo` (anexos-detectar.ts): un divisor de una celda no corta si la fila siguiente tiene tantas celdas como el encabezado (3+ columnas); los dos sitios que cortan usan la misma regla. Comparado contra el commit anterior en 300 documentos reales: solo cambian 2 (4610-85 «Calidad Técnica»), a mejor (las etiquetas de fila eran «2», «4», «1»).
- **Pie «NETO: $ / IVA: $ / BRUTO: $» en párrafos sueltos (808211-6-LE26, Anexo 8):** `detectarPieApiladoEnCelda` ahora también reconoce 2-3 párrafos seguidos que terminan en «$» (`PIE_SUELTO`); el monto va pegado al «$» sin repetirlo; el BRUTO ya no toma el párrafo vacío de la firma.
- **«por el VALOR NETO de $» (monto único):** `tipoDeMontoDeOferta` lo acepta (la frase ya dice que es la oferta). Salió neto $27.823.247, IVA $5.286.417, bruto $33.109.664 y el monto en palabras.
- **«NETO / IVA / VALOR TOTAL» (3712):** con neto e IVA explícitos, un «total» a secas es neto + IVA (antes repetía el neto: $78.530.667 en vez de $93.451.494). El guardarraíl contra el costeo no lo habría visto (compara el neto).
**Verificado:** reproducido con el .docx real + costeo de la BD; 3712 → 39 unitarios y totales por línea, pie 78.530.667 / 14.920.827 / 93.451.494; suite de anexos y tsc limpios. No visto en el navegador ni exportado a PDF con Word.
**Pendiente / por decidir:**
- **2013-22-LE26 Anexo 6 (carta oferta) — HECHO por orden del dueño (06-nov):** la tabla trae solo el N.º de ítem; la línea N del costeo va en la fila N: nombre del costeo en DESCRIPCIÓN, cantidad y valor total neto del costeo, y el pie (neto, IVA %, total con impuesto, monto en palabras). `anexos-tabla-por-orden.ts`. Solo actúa si las filas son 1..N, N = líneas del costeo, todas las casillas vacías y todas las líneas con cantidad; si no, no escribe. Verificado con el .docx real: 8 × $1.278.369 = $10.226.952, neto $14.928.058, IVA $2.836.331, total $17.764.389; entre los últimos 400 documentos reales con negocio solo se activa en 2013-22. La descripción de las BASES por línea NO se usa (no hay descripción por línea guardada; el dueño la pidió «si la tiene»): hoy va el nombre del costeo. El orden del costeo debe coincidir con el de la licitación — el equipo lo revisa en la pantalla.
- **1057898-112-LP26 Anexo 4 (propuesta por familia) NO se automatiza (revisado 06-nov con el .docx y el costeo reales):** la plantilla trae solo 2 bloques de producto (ficha + precios) y pide presentar UN anexo POR FAMILIA; el costeo tiene 8 productos (soportes, carros, camillas, pisos) sin guardar a qué familia pertenece cada uno. Llenar «bloque N = línea N» sería adivinar la familia y obligaría a duplicar bloques del papel del organismo (el documento debe salir idéntico, solo rellenado). Para hacerlo bien hace falta primero guardar la familia de cada línea (viene en las bases) y decidir si se genera un anexo por familia. Mientras, queda manual.
- **Técnicos con Auditor aprobado (medidos 06-nov, solo lo que hay en el caché):** 7 licitaciones con opción aprobada, pero solo 2 con anexo técnico propio. **4022-19-LE26 Anexo 3 «Oferta técnica»:** PRODUCTO y CANTIDAD salían del costeo pero **ESPECIFICACIÓN quedaba vacía en las 7 líneas** (las filas en blanco no nombran el producto, así que la ficha del Auditor no se cruzaba). Arreglado: `resolverTablaProductosEnBlanco` recibe las fichas, `fichaDeProducto` casa por parecido claro del nombre (60 %, sin empate) y solo con opción APROBADA, `textoEspecificacionDeFicha` escribe marca, modelo, fabricante, país y los requisitos que CUMPLEN con su valor ofertado (los NO cumple / falta dato no se escriben). Verificado con el .docx real: 7/7 líneas. **759-21-LE26 Anexo 5:** plazo del Auditor escrito; «Garantía extendida» queda pendiente (compromiso del oferente, el Auditor no la tiene). **1414396-26-LP26:** Anexo 6 (distribución de entrega) 7/7; los pendientes de los anexos 3 y 4 (SÍ/NO de integridad, meses de garantía) son del oferente. Los demás con aprobada (1350137-7, 2827-102) no tienen anexo técnico Word en el caché. Pendiente de revisar a ojo: el texto del requisito a veces repite el nombre del producto («Batería Litio…: Litio LiFePO4 12.8 V…»). Un primer intento con 8 procesos en paralelo agotó las conexiones de la BD del VPS: correr de a uno.
- Cosmético: «de $27.823.247(SIN IVA…» queda pegado al paréntesis; un test fija que «(Indicar)» va pegado, no se tocó.
- **Anexos técnicos con Auditor aprobado: sin medir** en esta pasada.
- Falla ajena a anexos: `compras-reloj-sugerido.test.mts` («plazos distintos por línea…») de la sesión de Compras.

## 2026-11-06 — Económico con columnas corridas y presupuesto de las bases como oferta (4170-63-LE26 Anexo Nº4)
Caso real: «ANEXO Nº4 OFERTA ECONÓMICA», tubos de hormigón (Galvarino), negocio 1633, costeo con unitarios netos 86.400 / 39.600 / 27.000. El PDF que mandó el dueño traía: el unitario bajo «Monto total», en la columna del total el **presupuesto máximo del municipio** por ítem ($19.063.800, «$ 7-514-850» tal cual del OCR, $3.927.000) y el pie IVA $29.070 / total $182.070 (19 % de la SUMA DE LOS UNITARIOS).
**Causas y arreglos (generales):**
- Las columnas se ubican por ancho de celda, pero solo se leía `w:type="pct"`; este Word mide en `dxa` → reparto parejo → con 4 columnas en el encabezado y 5 celdas por fila (columna fantasma a la derecha) todo corrido uno. Ahora `anchosParaAlinear` usa `pct` o `dxa` (misma unidad en encabezado y fila; si no, como antes) y corre las filas con `<w:gridBefore>`/`<w:wBefore>` (pie «NETO | $ | $» de 5827-4-LE26, que antes quedaba bajo GARANTÍA/CANTIDAD). anexos-detectar.ts.
- Sin cantidad bien ubicada no había total por línea, y la casilla quedaba «dato de la licitación» → la IA de BASES le ponía el presupuesto. **Regla nueva:** ninguna casilla de monto (monto, precio, valor unitario/total, neto, IVA, «$») pasa por la IA de bases (`RE_MONTO_DE_LA_OFERTA`, anexos-rellenar.ts). La de órdenes de compra sí (Monto de la experiencia).
**Resultado:** 86.400 / 39.600 / 27.000, totales 15.552.000 / 5.940.000 / 2.700.000, IVA $4.596.480, total $28.788.480; exportado con Word cada número bajo su columna, 1 hoja.
**Verificado:** reproducido con el .docx real + costeo de la BD; banco de alineación sobre los últimos 400 Word reales: 34 cambian la foto interna, 21 cambian en pantalla y todos con las mismas casillas/automáticos salvo 4170 y 1057448 (abajo); 2 tests nuevos en anexos-deteccion (fallan con la alineación vieja); suite 1766/1766, tsc. No visto en el navegador; desplegado 2026-11-06 (lo confirmó el dueño).
**Pendiente:** 1057448-25-LR26 «Anexo 7-A Personal Técnico Certificado»: el motor escribe razón social, RUT y teléfono de la EMPRESA en el listado de técnicos (antes y después; ahora al menos en su columna) — es un dato de terceros, no debería autocompletarse. «Plazo de entrega» del Anexo Nº4 queda pendiente (correcto: lo compromete el oferente).

## 2026-11-05 (auditoría QA) — Barrido de 400 documentos reales: 3 bugs generales arreglados
Pedido del dueño: auditar si el motor es eficiente y si aprende. `auditor-anexos-generacion.mts` sobre 400 docs (598 anexos), sin IA opcional: 7 rotos, 282 con casillas pendientes, 30 % de las casillas «de ficha» sin llenar, 0 ciegos.
**Arreglado (con test):**
- **XML roto al separar (2467-119-LE26):** el banner «ANEXO Nº1 / BASES ADMINISTRATIVAS» es un cuadro de texto con copia en `mc:Fallback`; la copia se leía como 2.º formulario y los 2 archivos salían corruptos. `dividirPorFormularios` ahora quita la copia (`eliminarRespaldoVmlDuplicado`; `/api/anexos/separar` no lo hacía) y, si un fragmento sale mal formado, **no divide** (nunca entrega archivos corruptos).
- **Razón social duplicada (2013-22-LE26 Anexo 11):** «Quien suscribe (razón social) ____» — el paréntesis pegado a una raya es su **rótulo**, no otra casilla (`listarBlancosInline`). Antes salía «Quien suscribe Inversiones X Inversiones X» y se perdía el rótulo.
- **«(Ciudad) DD/MM/AA» dejaba el formato a la vista (Anexos 5/10/11):** el formato de fecha escrito suelto es ahora casilla; campos nuevos `fecha_hoy_numerica` (05/11/2026) y `fecha_hoy_numerica_corta` (05/11/26). **Cambio de regla:** «dd/mm/aaaa» / «DD-MM-AAAA» antes escribía la fecha larga; ahora numérica del mismo largo («día/mes/año» sigue larga).
- **Aprendizaje:** `esCorreccionAprendible` rechaza (con motivo) montos, plazos y correcciones que no cambian nada. De las 16 correcciones guardadas ninguna tenía `campo`, así que **ninguna ha cambiado jamás un anexo**; varias eran montos/plazos de una licitación.
- El auditor ahora mide con los mismos datos de licitación que producción (código, nombre, comuna): «falta código/nombre» era un artefacto; bajó de 30,8 % a 29,7 % pendientes de ficha.
**No eran bugs:** los 5 `.doc` «rotos» fallaron solo desde el PC (el conversor está en la red docker); en el VPS `/convertir` responde 200 con un .doc real. Producción tiene `conversor-doc` con las 4 Quattrocento Sans.
**Pendiente / decisión del dueño:**
- `ANEXOS_IA_REPASO` está **apagado en producción**. Medido en 8 anexos de 2013-22-LE26: 1 corrección en 19 casillas, 0 degradadas, mismos totales; ~$0,002 por documento. Beneficio chico y barato; encenderlo es una variable en el `.env` del VPS (no se tocó).
- Comuna del organismo: 9 licitaciones sin fila en `licitacion_unidad_cache` (se llena sola cuando MP responde); se podría precalentar.
- 22 anexos «sin clasificar» (títulos como «(NOMBRE FIRMA Y TIMBRE)», «DEL PROPONENTE», «DECLARA:») caen en la caja genérica.
- Nombramiento de representante / experiencia: las casillas pendientes son cláusulas de un mandato entre dos partes y tablas que dependen de las OC; el banco no las mide con OC (en la app sí se pasan).
- Las 16 correcciones ya guardadas con basura (monto, plazo, «SÍ→SÍ», «(sin contexto)») siguen activas: se pueden desactivar (`activa=0`) con OK del dueño.
Suite 1764/1764, tsc limpio.

## 2026-11-05 (noche) — Botón «Firmar en Word» (4844-24-LE26)
Decisión del dueño tras descartar LibreOffice y OnlyOffice: cuando el anexo tiene línea de firma, el modal ofrece **«Firmar en Word»** junto a «Continuar a firma» (que sigue igual). Genera el .docx por `/api/anexos/generar` con `firmaEnWord: '1'` y cada lugar `firma:N` = su `porDefecto` (o «firma» si hay firma cargada); en `generarAnexoFinal` la firma (y el timbre, a la derecha, si la leyenda lo pide) va con `insertarImagenEnParrafo(..., { sobreLaRaya: true })`: imagen FLOTANTE (`wp:anchor`, `wrapNone`) apoyada sobre la raya (borde inferior 0,7 cm bajo el inicio del párrafo; alto máx. 2,2 cm), sin borrar la raya ni mover texto. El equipo abre el Word y lo guarda como PDF: sale idéntico al original. Este camino sí pasa por el guardarraíl del total contra el costeo (el de firma en PDF no).
**Verificado:** 4844 Anexo N°5 generado y exportado con Word → 1 hoja, firma sobre la raya sin tapar el plazo, Nombre/Rut abajo; test en anexos-docx-namespaces; suite 1753/1753, tsc. **No visto en el navegador** (otra sesión tenía `next dev` en la misma carpeta). Usa la firma principal de la empresa (no elige entre varias firmas). Sin desplegar.

## 2026-11-05 (tarde) — «Me lo das distinto»: el PDF salía en 2 hojas por fuentes faltantes en el conversor (4844-24-LE26)
**Regla del dueño (reiterada): el anexo generado es SIEMPRE el mismo documento del organismo, solo rellenado** — mismas hojas, Nombre/Rut abajo de la firma en la misma hoja, nada movido.
Causa (medida): el .docx rellenado es el mismo documento (exportado con Word: 1 hoja). El PDF lo hace el contenedor `conversor-doc` (LibreOffice en el VPS) y **hasta el original SIN rellenar sale en 2 hojas ahí**. Dos causas:
1. Faltaban **Quattrocento Sans** (143 textos) y **Bookman Old Style** (título) → Liberation, más ancha (montos partidos «$9.644.3/36»). Arreglo: el Dockerfile baja la Quattrocento Sans real de Google Fonts (OFL; mismo hash que la que baja Office desde su nube) + fonts-urw-base35 con alias Bookman Old Style → URW Bookman. Probado en el VPS con una imagen de prueba aparte (`fc-match` OK, la letra sale igual). **Falta reconstruir el contenedor real** (`docker compose build conversor-doc && docker compose up -d conversor-doc`).
2. Aun con la fuente correcta queda a 27 pt de caber: mismas columnas (medido con pdfjs, «$» en x=381/446 en los dos) y mismo interlineado, pero LibreOffice corta distinto que Word: «CANTIDAD» (58 pt en 58,2 útiles) sale «CANTIDA/D» y no corta entre guion y número («DS-530» baja entero). Es del motor de LibreOffice, no del relleno; **sin resolver**. Comprobado: Word da posiciones IDÉNTICAS para el original y el rellenado (1 hoja los dos).
**OnlyOffice probado y descartado (2026-11-05, contenedor aparte en el VPS, ya borrado):** con las mismas fuentes también da 2 hojas y queda peor en la tabla (total 33 pt bajo Word vs 27 pt de LibreOffice); solo acierta «CANTIDAD» en un renglón. Quedan: firmar sobre el .docx y sacar el PDF con Word, o convertir con el motor de Word en la nube (Microsoft Graph, necesita cuenta Microsoft 365).
**Regla del dueño:** en el pie «Total con IVA», la casilla bajo «VALOR UNITARIO CON IVA» = suma de los unitarios con IVA ($2.055.581 en este caso); solo cuando la columna total va justo a la derecha de la del unitario (anexos-totales-seccion.ts). Lección: cuando una plantilla pide una fuente que no está en el conversor, mirar `word/fontTable.xml` del .docx y agregarla al Dockerfile.

## 2026-11-05 — Anexo N°5 técnico + económico: precios CON IVA, celdas «$» y plazo (4844-24-LE26)
Caso real: «Anexo N°5 Formulario de oferta económica y plazo de entrega» (El Tabo), 5 productos, todo aprobado (Auditor: plazo «1 día habil», precio total neto $36.856.973; costeo con los 5 unitarios). Salía con empresa y plazo, sin un solo precio; el PDF del dueño traía 4 filas tecleadas a mano, la del escáner y el total en «$» vacío, la columna del total en otra letra y «1 día habil días hábiles».
**Causas y arreglos (generales):**
- La fila del escáner traía «$» en sus dos casillas y se tomaba por encabezado → `numCeldasConTexto` ya no cuenta celdas de solo «$» (anexos-detectar.ts).
- Columna «VALOR UNITARIO CON IVA» se descartaba a propósito (costeo = neto) → ahora es candidata y se escribe neto × 1,19 (`esPrecioUnitarioConIva`, `precioSegunColumna`); total por línea en la columna con IVA y pie «Total con IVA» = suma (anexos-totales-seccion.ts).
- Precios del costeo/Auditor en celda «$» no llevaban `dosPuntos` → no se escribían; el número reemplaza los espacios de relleno y va pegado («$602.771»), antes se partía en dos renglones (anexos-docx.ts).
- Plazo: el papel ya imprime «días hábiles» → solo el número (`plazoSinUnidadImpresa`).
- **Peligro encontrado**: al generar, la segunda pasada con IA sobre las bases le dio un monto propio a «Total con IVA» y, por ir antes, le ganaba al total calculado → `sinCasillasCalculadas` (lo calculado del costeo manda en su casilla).
- Guardarraíl: con unitarios redondeados el total queda a $8 de costeo × 1,19 → holgura ½ peso por unidad (auditor-verificacion-total.ts + ruta generar).
**Resultado:** 15 automáticos, 0 avisos; unitarios 602.771 / 553.826 / 428.890 / 83.707 / 386.387, total con IVA $43.859.790, plazo «1». Exportado a PDF con Word: mismo formato del organismo, nada partido. La casilla «Total con IVA» bajo la columna del unitario queda en «$» (no tiene sentido sumar unitarios). Suite 1752/1752, tsc.
**«Que aprenda»:** decisión de esta sesión: los montos no se aprenden, salen siempre del costeo/Auditor aprobados; lo que se aprende es el tipo de columna (regla general + test). Correcciones a mano de una casilla siguen yendo a `anexos_feedback` (falta la pantalla para verlas/borrarlas).
**Pendiente:** el PDF del servidor salió con letra serif en algunas celdas y la firma a la hoja 2: la plantilla usa «Quattrocento Sans», que probablemente no está instalada en el VPS para LibreOffice (no verificado). No desplegado; el dueño subió los cambios a git (3bc54e8).

## 2026-11-04 (tarde, 2) — «( X ) Persona Jurídica» en la lista de tipo de oferente (Formulario Nº1A)
Pedido del dueño con captura: la lista «( ) Persona Natural / ( ) Persona Jurídica / ( )Otra (Indicar)» se marca. **Corrección del mismo día (dueño): «la idea es que yo la pueda seleccionar»** — la primera versión la escribía fija en el texto. Ahora `detectarGruposParentesis` (anexos-detectar.ts) la vuelve un grupo de opciones como los checkboxes de Word (`parentesis: true`), la pantalla la trae **preseleccionada** en «Persona Jurídica» (`sugerida`, si la ficha es persona jurídica) y se puede cambiar o desmarcar con un clic; al generar, `marcarParentesis` (anexos-docx.ts) pone la X en la elegida sin cambiar el largo del texto. **Segunda corrección (dueño): «tiene que estar donde es la selección o se pueden confundir»** — el recuadro arriba del documento se quitó para estos grupos; los «( )» de la réplica (celda o párrafo) son botones ahí mismo (`TextoConOpciones` + contexto `OpcionesParentesisCtx` en AnexoRellenoModal, solo panel derecho). Visto en localhost con 1057922-28-LP26: «( ) Persona Natural ( X ) Persona Jurídica ( ) Otra», se cambia tocando el paréntesis. Los checkboxes nativos de Word siguen en el recuadro de arriba. Tests en anexos-deteccion.

## 2026-11-04 (tarde) — Test de llenado de los 10 anexos de 1057922-28-LP26
Pedido del dueño: «dime por qué no los llena», técnicos desde las fichas del asistente (y si no, aviso), empresa al 100%, casilla para lo que no se encuentra. Test: `analizarAnexoParaUI` + `generarAnexoFinal` sobre los 10 separados, mirando el Word resultante.
**Causas y arreglos (generales):**
- Ficha técnica: el motor leía SOLO el Auditor antiguo (`checklist_comercial_caracteristicas`); el nuevo (`auditor_opcion` + comparador v3) no llegaba. `fichasDelAuditorParaAnexo` / `resolverFichaTecnicaConAuditor`: con opción **aprobada** escribe marca, modelo y por requisito que cumple «SI» + ficha + ofertado. Sin aprobada, nada, y el porqué va en «Antes de generar».
- Detección de la tabla de especificaciones: fila «1 | CARACTERÍSTICAS GENERALES» se tomaba por encabezado; «CUMPLE SI/NO» se perdía por angosta; «[kg]»/«[cm]» salían como casillas; «PUNTAJE ASIGNADO» era casilla; filas largas perdían la columna en la etiqueta.
- **Peligro encontrado**: la IA de órdenes de compra escribía «SI» en «CUMPLE SI/NO» y la de bases elegía «15 días» y garantía 12. Plazo/garantía/«marcar X» y casillas de la ficha técnica ya no pasan por esas IA.
- Formulario Nº1A: rótulos solos en celda («Teléfono», «Giro», «Nombre» bajo REPRESENTANTE LEGAL) invisibles → `detectarRotulosSolosEnCelda`; «Banco con que opera»; domicilio «Calle | Nº | Depto | Ciudad» quedaba solo-manual (regla de lista contaba filas de rótulos); «Giro :» y «noviembrede» (espacios). Referente técnico = familia coordinador (nombre del representante, decisión del 31-ago); **tecnovigilancia** queda pendiente (cargo regulatorio).
- Formulario Nº1B «exclusivamente… UTP» se llenaba con nuestra razón social → ahora «no corresponde».
**Resultado (empresa 1):** 1-A de 14 a 46 datos (pendientes: tecnovigilancia, tributación, afecta/exenta, otros, país, fantasía); Formulario 2 camilla con la opción 950 aprobada (simulado en memoria) 71 llenos / 15 pendientes legítimos. Sin aprobación: 3 (empresa, fecha) + aviso.
**Pendiente / decidir:** «Nombre de fantasía» = razón social es regla documentada (se dejó); faltan en la ficha: nombre de fantasía, tipo de tributación (afecta/exenta), responsable de tecnovigilancia, referente técnico propio, celular, país; líneas 2-7 no están en el costeo como ofertadas (Auditor solo tiene línea 1); plazo de entrega y garantía del Formulario 2 aún no salen del Auditor (compromisos de Pre-postulación). No se miró el PDF ni se generó desde la pantalla. No desplegado.

## 2026-11-04 — Separar ponía malos nombres y Pre-postulación quedaba descuadrada (1057922-28-LP26)
El corte de «Formularios.docx» estaba bien (10 anexos), pero los nombres no: «FORMULARIO Nº1A/Nº1B» salían los dos «Formulario 1» (+ «_2»), y los 7 «FORMULARIO N°2 ESPECIFICACIONES TÉCNICAS <producto>» salían «…Técnicas», «…Técnicas_2», «…Técnicas S»… (el nombre corto cortaba justo antes del producto). En Pre-postulación eso dejaba una casilla «Formulario 1 2» sobrante y ningún archivo se reconocía como 1A/1B.
**Arreglo:** `anexos-dividir.ts`: la letra pegada al número cuenta («Nº1A» → «Formulario 1-A»); `nombresDeArchivoDesdeTitulos` — si varios anexos comparten tipo y número, las palabras clave salen de lo que viene después de lo que tienen en común, sin distinguir tildes («Formulario 2 - Camilla Transporte», «Formato 2 - Natural/Jurídica»). `checklist-comercial.ts` (`RE_NUM_FORMATO`): «Formulario N°1A» del informe ahora se lee como 1-A, así el archivo «Formulario 1-A» cae en su casilla y no abre otra.
**Verificado:** banco de separación con nombres (`--fragmentos` ahora imprime el nombre) contra el commit anterior: corte igual en los 400; cambian 11 nombres, todos a mejor. Suite completa y tsc limpios.
**Regla del dueño (mismo día): «si los separo es porque se deben llenar» → cada anexo separado tiene su casilla en Pre-postulación.** `casillasDeAnexosSeparados` (checklist-comercial.ts): archivos de Separar (`documentos_generados_separar`) que comparten número y tienen títulos distintos → una casilla por archivo, clave `anexo:separado:<slug>` (copia descripción/criticidad de la casilla del informe, sin ponderación); la genérica del informe con ese número sale de las vigentes y `podarFilasObsoletas` la borra si está virgen. La regla 4 de `planDeReconciliacion` no funde casillas `anexo:separado:`; `limpiarCasillasDeArchivosMovidos` también las borra cuando su archivo se va. Un número con un solo archivo (1-A, 1-B, Anexo 1) sigue en su casilla de siempre. `POST /api/anexos/separar` ahora llama `sanarChecklistDeLicitacion` al terminar (antes la casilla aparecía solo si algo más resincronizaba).
**Hecho en vivo (local contra la BD del VPS, a pedido del dueño):** se borraron los 10 separados viejos (ids 32072-32081) y se volvió a separar «Formularios.docx» (31414): 10 archivos con nombre nuevo y Pre-postulación «Administrativo 0/10» = 1A, 1B, Anexo 1 (su PDF firmado sigue cargado) + 7 «Formulario 2 - <producto>»; la genérica «Formulario N°2» y la sobrante «Formulario 1 2» desaparecieron solas. Detalle: las 7 salen en orden alfabético, no por número de línea. Producción necesita desplegar.

## 2026-10-29 (noche, 4) — Anexo 4: «Neto» y «Con Iva» con el monto a la izquierda del rótulo (2827-102-LE26)
La tabla «Detalle | Valor» trae el pie «Valor total / Neto / Con Iva» con los rótulos EN la columna Valor y la celda de la izquierda vacía; `calcularTotalesAlPie` escribía el monto en esa celda vacía («20.547.687 | Neto»). Ahora, si el rótulo vive en la columna de valores y la única casilla vacía queda a su izquierda, el monto se agrega en la celda del propio rótulo («Neto 20.547.687»): `RellenoPie.anexar` + `dosPuntos` en `anexos-rellenar`. Los precios por línea (19.773.000 y 774.687) y los totales (20.547.687 / 24.451.748) no cambian.
**Efecto colateral revisado:** en 4 documentos más del corpus (980313-41, 3992-32, 1057049-376, 4777-28) el pie tenía una celda «$» en la columna de totales y el monto se escribía en una celda vacía de otra columna (p. ej. «Cantidad»); ahora cae en la celda «$» del total. Suite 1663/1663, tsc. Sin ver el PDF; pendiente comprobar en vivo tras desplegar. Los bordes gruesos de las filas de ítems que se ven en el PDF vienen de la plantilla, no del motor (no revisado).

## 2026-10-29 (noche, 3) — Hoja 2 con solo la raya de firma y el escudo (Anexo 1 de 2827-102-LE26)
El dueño lo vio en el PDF generado: tabla de firma vacía al pie de la hoja 1; raya + «Nombre y Firma» + nombre + escudo SOLOS en la hoja 2. Causa (XML del fragmento en producción): 8 párrafos vacíos entre la tabla de firma y la raya y 4 después (uno con el escudo anclado) calzan justo en Word, pero con las métricas del conversor a PDF desbordan. La vista previa de Separar ya marcaba «2 páginas» para ese anexo.
**Arreglo:** `compactarVaciosDeRelleno` (anexos-docx.ts) baja la altura (line=80 exacto, sin quitar párrafos) de los vacíos en un tramo ≥6 seguidos antes de una raya/leyenda de firma (deja 3 normales) y de un tramo final ≥3 antes del cierre del cuerpo. Se aplica al armar cada fragmento (`dividirPorFormularios`) y al final de `generarAnexoFinal`. Nunca toca texto, tablas, saltos de página/sección ni campos; idempotente.
**Verificado:** 400 .docx reales: toca 178, 0 XML rotos, 0 párrafos ni textos distintos; test nuevo; suite 1662/1662, tsc. **No se midió el PDF** (sin conversor local): comprobar en vivo tras desplegar — «Separar» debe decir 1 página para el Anexo 1 y el PDF generado no debe traer hoja 2. Los anexos YA separados no se arreglan solos: borrar y separar de nuevo. Pendiente aparte: la firma no queda dentro de la celda «Firma del(los) Representante(s)».

## 2026-10-29 (noche, 2) — Razón social vacía en el Anexo 1 de 2827-102-LE26 (visto en producción, licitank.cl)
Separación y vista previa OK en producción (6 anexos, 3 y 4 económicos). Al generar el Anexo 1 desde Pre-postulación, «Razón Social o nombre completo persona natural» salía SIN casilla resuelta: `RE_TIPO_DE_PERSONA_AL_FINAL` (normalizarEtiqueta) se comía la «o» de «complet[o]» al quitar «persona natural» y la etiqueta quedaba «…nombre complet». Arreglado en `anexos-determinista.ts` (la «o» tiene que ser palabra suelta) + test. **Falta desplegar**; hasta entonces producción deja la razón social a mano. Pre-postulación bloquea económico y técnico por 2 pendientes del equipo (1 causal de inadmisibilidad del certificado; «Revisar compromisos» 0 de 0): no se tocan. Anexo 1: el pie «___ Nombre y Firma del Proponente + nombre» cae en la página 2, aparte de la celda de firma (ya es 2 páginas en el original separado); sigue pendiente (ver entrada de la miniatura).

## 2026-10-29 (noche) — Banco contra lo que llenó el equipo: `scripts/anexos-banco-humano.mts`
Compara, por palabras, lo que el motor escribe sobre el anexo en blanco con lo que una persona escribió en el .docx que subió a Documentos propios (74 .docx, 50 con original que calza). Veredicto por inserción: IGUAL / PARECIDO / DISTINTO / FALTA / SOBRA; la lista FALTA agrupada por etiqueta es el trabajo pendiente del diccionario. Descarta los documentos anteriores al último cambio de la ficha de la empresa (Comercial MP cambió de representante el 26-oct: Lidia Valenzuela → Carolina Gonzalez; sin ese filtro todo parece error).
**Arreglado (general):** «LICITACIÓN PÚBLICA ID:» / «ID Nº» (5 formularios de 1180885-8-LP26 sin ID); «Osorno, ___ de 2026» (un solo blanco = día y mes); «Cédula Nacional Identidad N°» sin «de»; «…de la ciudad de ___» (ciudad de la empresa); comuna derivada de «…, Comuna Talagante» ya no repite «Comuna». Regresión: 400 .docx HEAD vs disco, 44 párrafos distintos, ninguno peor (varios "Ciudad y fecha ___" pasan a llenarse).
**Hallazgos sin arreglar:** (1) la CIUDAD de las fórmulas «En ___, a…» salía o no según la corrida porque comuna/dirección de la unidad compradora solo venían de la llamada LIVE a MP (429). **Arreglado (misma noche):** `anexos-datos.ts` guarda cada respuesta buena en la tabla `licitacion_unidad_cache` (se crea sola, sin migración, como anexos_feedback) y la usa cuando MP no responde; probado con ticket roto: sin copia → vacío, con copia → «Constitución». Una licitación se calienta la primera vez que MP responde bien; las demás siguen dependiendo de MP hasta entonces. (2) La fecha usa el cierre de la licitación, no hoy (por diseño): en documentos viejos sale «agosto». (3) SÍ/NO, certificados y «Nombre: Cargo: Teléfono:» del emisor de un certificado quedan al humano. (4) Dato de la ficha: Comercial MP guarda el email como ventas1@… y el banco como Mercado Pago; el equipo escribió ventas@… y Banco de Chile (cuenta 134426105) — confirmar cuál es el vigente. (5) Con tan pocos pares comparables (22 tras el filtro) la métrica es orientativa; mejorará al subir más .docx corregidos.

## 2026-10-29 (tarde) — 2827-102-LE26: nombre de la licitación y de la empresa en blanco (generado desde Pre-postulación)
Generar desde Pre-postulación › Anexos a generar usa el mismo `/api/anexos/generar`. Regenerados los 5 anexos separados (docs 31467-31472) con el motor del disco:
- Anexo 1 (y 1B): «Nombre Licitación» es un título centrado sin dos puntos ni raya → no era casilla. `detectarCamposConDosPuntos` acepta, sin dos puntos, SOLO «Nombre (de la) Licitación/Proceso/Proyecto» exacto.
- Anexo 3: «I.-IDENTIFICACION DEL PROYECTO:» ahora lleva el nombre (patrón de `licitacion_nombre`, con numeral romano opcional; «II.- …DEL PROPONENTE» sigue sin tocarse porque es título de sección).
- Anexo 5: «de la Empresa proponente ___» (razón social) y «Dirección Comercial ___» (dirección) ya salen del diccionario, sin depender de la IA.
**Pendiente / ojo:** Anexo 5 trae el año **2025 impreso** («____2025»): día y mes quedan a mano a propósito (rellenarlos daría una fecha de 2025). `En___ a ___` (sin espacio tras «En») no calza `RE_ANTES_DIA`. Anexo 4 «Línea N°» sigue al humano. No se vio en la plataforma ni se corrió el banco de 400 .docx (suite 1657/1657, tsc limpio). Hoja en blanco al final de 1-3 y firma pisando texto: sin tocar.

## 2026-10-29 — PENDIENTE: la vista previa de «Separar anexos» debe ser una miniatura como se ve en Word
El dueño vio el modal `VistaPreviaSeparacion` (lista de títulos y líneas en texto) y pidió otra cosa:
**ver cada anexo como miniatura de página, tal cual se ve en el Word**, antes de guardar. No hecho.
Idea: `soloVer` arma cada fragmento .docx → conversor-doc (LibreOffice, `convertirDocxAPdf` en
`anexos-doc-legacy.ts`, igual que `app/api/anexos/vista-previa-pdf`) → imagen de la 1.ª página
(`pdfjs-dist`, ya instalado) → el modal las muestra con título, caja y «Guardar»; el texto queda como
detalle plegable. Ojo con el tiempo (una conversión por anexo): hacerlas en paralelo y con tope.
Anexos que dejó el dueño para ver cómo se llenan (2827-102-LE26, PDF generados el 29-oct 11:39 en
`C:\Users\droku\Downloads\ANEXO_Anexo 1…5*.pdf`). Lo visto, por revisar:
- Hoja final en blanco con solo el escudo en Anexos 1, 2 y 3.
- Anexo 3: «Nombre y firma» se va a la página 2; la raya de «en palabras» se parte y deja «__»;
  nombre/RUT del representante salen con letra más grande que el resto.
- Anexo 2: la firma pisa el final del último punto. Anexo 1: la firma queda bajo la tabla, no en su celda.
- Anexo 5: «En Constitución a 29 día del mes de octubre **2025**» — año 2025 (hoy es 2026): ver si viene fijo
  en la plantilla o lo escribe el motor; si es el motor, es un dato equivocado.
- Anexo 4: «Línea N°» queda vacío (se deja a la persona).

## 2026-10-29 — Formulario económico de 2827-102-LE26: casillas vacías, RUT en el nombre, firma ×5
Caso real: 2827-102-LE26, `ANEXOS.docx` (doc 30926), Anexo 3 «FORMULARIO PROPUESTA ECONÓMICA» y
Anexo 4 (tabla de precios). Todo general; reglas en `docs/anexos-motor-reglas.md`.
- `3.-NOMBRE DEL REPRESENTANTE LEGAL:` / `4.-R.U.T. …:` + raya se tomaban como leyenda de firma
  (dicen «representante legal») y bajo la raya del nombre salía el RUT. `esLeyendaDeFirmaConRaya`
  (anexos-detectar): con dos puntos y sin «firma» es un campo. Además la viñeta pegada («3.-NOMBRE»)
  no se quitaba en `normalizarEtiqueta`: ahora sí, solo para números.
- Nombre del firmante 5 veces: el mismo pie salía como 5 lugares de firma. `unaFirmaPorBloque`.
- Valor total (con IVA), en palabras y plazo vacíos: el monto único y el plazo del Auditor solo
  miraban celdas de tabla. `resolverMontoYPlazoInline` (anexos-rellenar) los resuelve como raya en
  prosa; «sin tabla de ítems» se mira por anexo; `montoEnPalabras` nuevo (anexos-monto-oferta).
- «LICITACION ID____» sin dos puntos: etiqueta que abre el párrafo, último recurso.
- Pie «Valor total / Neto / Con Iva»: «Neto» suelto no era pie y el neto caía en «Valor total».
**Regla / decisión:** el 19% por defecto (dueño, 26-oct) ahora vale también para el monto único
(celda y raya), no solo el pie de tabla.
**Verificado:** documento real → nombre y RUT del representante, $24.255.757 con IVA, el mismo monto
en palabras, plazo «30 dias», LICITACION ID, Neto 20.382.989 / Con Iva 24.255.757, firmante una vez;
pantalla igual al Word; XML válido. Comparación determinista HEAD-previo (d07b23b) vs disco en 400
.docx: cambian 67; revisados — 19 celdas numeradas que ahora calzan, rayas que pasan de vacío a su
dato (ciudad, comuna y fecha, ID, nombre/RUT del representante), lugares de firma duplicados que
desaparecen, y 4 etiquetas con dos puntos que dejaron de ser firma (1754-55-LE26, 1216060-2-LP26,
2827-102-LE26) — mejoras. Se corrigieron en el camino dos retrocesos que mostró la comparación
(«Quien suscribe (razón social)» y el pie «raya / FIRMA / raya / NOMBRE» de 1057499-59-LE26). Suite
1641/1641, tsc limpio. El banco con IA (`anexos-banco.mts`) no se usó para comparar: solo 3 documentos.
**Ojo:** el commit 1bd999d del dueño se llevó una versión intermedia de esto; lo del disco la completa.
**Pendiente:** el motor de IA de respaldo (`anexos-ia-motor.ts`) no recibió estas reglas (son de
detección y deterministas). «Línea N° ___» del Anexo 4 queda al humano (el anexo cubre las 2 líneas).
No visto en la plataforma.

## 2026-10-28 — Separar anexos: título repetido, económicos sin clasificar y vista previa
Caso real: 2827-102-LE26 (barredoras), `ANEXOS.docx` (doc 30926): salían 7 trozos en vez de 6 y
los dos económicos en «Anexos Oferente».
- «ANEXO N.º 4» escrito dos veces seguidas con solo vacíos entre medio: se cortaba en ambos y el
  primero salía como un archivo con solo el título. `detectarFormularios` junta dos títulos
  seguidos cuando el segundo es el primero (o el primero + subtítulo) y no hay texto entre ellos.
  «FORMULARIO N°1 - A» / «- B» siguen siendo dos.
- Anexo 3: el subtítulo «FORMULARIO PROPUESTA ECONÓMICA» va en una tabla-recuadro con estilo
  «Título 1»; la búsqueda de subtítulo se cortaba en las tablas. Ahora toma el primer párrafo de
  la tabla solo si tiene estilo de título de Word (`RE_ESTILO_TITULO`).
- Anexo 4: «con iva» se suma a las palabras económicas (empataba con «representante legal»).
- Vista previa: «Separar» ya no guarda de una. `POST /api/anexos/separar` con `soloVer` corta en
  memoria y devuelve cada anexo con su texto; el modal `VistaPreviaSeparacion` (Documentos) deja
  ver el texto completo, cambiar la caja y desmarcar anexos, y al guardar manda `ajustes` por
  posición. Avisa en ámbar los anexos de ≤2 líneas (corte falso probable) y los sin clasificar.
**Ojo:** el commit d07b23b del dueño se llevó una primera versión a medias de este arreglo (juntaba
de más: «Formulario Nº1A»/«Nº1B» de 1057922-25-LE26 por comparar solo el número, y un `<w:t>`
vacío contaba como texto). La versión del disco lo corrige; comparar el banco contra eb38d86.
**Verificado:** documento real → 6 anexos, cada uno de su título a su firma, 3 y 4 económicos.
Banco de 400 .docx contra eb38d86 con `--fragmentos`: cambian 3, todos mejoras (2827-102-LE26 y los
anexos 1 y 3 de 3253-91-LE26, que ahora llevan su subtítulo). Suite 1634/1634, tsc limpio.
No se vio el modal en el navegador (la app local pide sesión contra la BD real).
**Pendiente:** el relleno del económico se arregló el 29-oct (entrada de arriba). Siguen abiertos:
la línea 2 ($609.989 vs $774.687) se diagnosticó el 29-oct (ver `costeo.md`). Las notas internas de la ficha técnica L1 se arreglaron el
29-oct (ver `auditor.md`). En la BD no hay anexos separados de 2827-102-LE26 todavía: separar de
nuevo una vez desplegado.

## 2026-10-28 — Separar anexos: cada anexo terminaba con el título del siguiente
Caso real: 3712-74-LP26 (Los Vilos), `anexos-editablles.docx`, 7 anexos; mismo formato en
3712-76-LE26. La detección estaba bien; el armado no: el título va en una tabla cuyo 1.er párrafo
está vacío, ese párrafo caía en el rango del anexo anterior y la tabla entera entraba en los DOS
fragmentos. No lo causó el cambio del 27-oct. En `dividirPorFormularios` (`tituloAbreLaTabla`), una
tabla cuyo primer texto es el título del anexo siguiente queda solo en el siguiente. El banco ahora
acepta `--fragmentos` (compara con qué texto empieza y termina cada fragmento): sin eso este error no
se veía, porque el banco solo comparaba los cortes de `detectarFormularios`.
**Clasificación (mismo día, pedido del dueño):** «ANEXO N°3 ACEPTACIÓN DE LAS CONDICIONES… Y DE LAS
BASES ADMINISTRATIVAS» salía económico: las frases clave («aceptacion de condiciones») no toleraban
el artículo tras «de», el título no decidía y el cuerpo menciona la «Oferta Económica». Ahora toda
frase clave acepta «de la/las/el/los» (`armarPatron`). El banco `--fragmentos` muestra también la
categoría de cada fragmento.
**Verificado:** documento real → 7 anexos, cada uno de su título a «Los Vilos, __ de __ 2026.», 1 hoja
cada uno en Word (el 6, 2 hojas por su tabla de 39 filas); Anexo 3 administrativo. Banco `--fragmentos`
800 .docx vs HEAD: 22 cambian, todos mejoras — mismo error de tabla-membrete en 3712-74-LP26,
3712-76-LE26, 2288-33-LP26 (Canela), 1057448-45-LP26 y 1057448-49-LE26 (Iquique), 3480-21-LE26; y
4 categorías de sin_clasificar a administrativo (incl. 985737-16-LE26 «Declaración Aceptación de las
Bases»). Suite 1619/1619, tsc limpio. No visto en el navegador ni en el VPS.
**Pendiente:** en la BD siguen los separados viejos de esas licitaciones (en 3712-74-LP26, ids
30999–31004 y el del Anexo 7): hay que volver a separar una vez desplegado.

## 2026-10-28 — «Rellenar anexo» ya no está en Documentos
El dueño decidió que los anexos se rellenan y se cargan SOLO desde el Auditor (Auditor → Anexos,
«Generar anexo» en cada punto). En `DocumentosSection` se quitaron el botón «Rellenar anexo» (Word,
PDF y Excel económico), «Generar todos» y «Enviar al Auditor Técnico». El motor no cambió: los
modales `AnexoRellenoModal` / `AnexoRellenoExcelModal` siguen en uso desde el Auditor. Donde una nota
de abajo diga «abrir Rellenar anexo», hacerlo desde el Auditor.

## 2026-10-27 — Anexos 3 (técnico) y 4 (económico) de 4022-19-LE26 salían casi vacíos
Caso real: Municipalidad de Putre, `Anexo 3 - Oferta Técnica.docx` y `Anexo 4 - Oferta Económica.docx`
(mismo formato en 4022-16-LE26). El dueño pidió «que me genere el anexo técnico» y revisar el económico.
**Económico — neto / IVA / total apilados en UNA celda.** La celda «Precio Total» trae los rótulos
«Valor neto», «Impuesto IVA», «Valor Total» uno debajo del otro, sin casilla al lado: ningún patrón
los veía y el neto terminaba en la celda «Descripción» de la izquierda. Ahora cada rótulo es su
casilla (`detectarPieApiladoEnCelda`, `anexos-detectar.ts`) y se escribe al final de su línea con
el costeo (`rolesPieApilado` / `resolverPieApilado`, `anexos-monto-oferta.ts`): neto, IVA 19% (o la
tasa que declare el rótulo) y neto + IVA. Solo sin tabla de ítems; el IVA «(si aplicará)» o cualquier
texto ajeno en la celda descarta la regla. La pantalla muestra los tres valores (`segmentosInline`).
**Técnico — tabla PRODUCTO | ESPECIFICACIÓN | CANTIDAD toda en blanco.** El producto i del costeo va en
la fila i (`anexos-oferta-tecnica-tabla.ts`), con el nombre limpio (sin el «- Modelo» repetido que
guarda el costeo). **Regla / decisión:** esta tabla se llena desde el COSTEO aunque la línea del
Auditor no esté aprobada (el dueño: «termínalos todos», 27-oct). ESPECIFICACIÓN queda pendiente (el
costeo no guarda especificaciones); con más productos que filas, o si cualquier fila trae texto, no
se escribe nada.
**NO se cambió «Nombre» suelto:** en un bloque «Nombre / RUT / Dirección / Email» sigue quedando
pendiente con las dos sugerencias (representante legal por defecto, razón social a un clic), que es
la decisión explícita del dueño del 1-sep-2026 (capa 2b). Ojo: el RUT del mismo bloque sale con el de
la empresa, así que si elige el representante queda nombre de persona con RUT de empresa.
**Pendiente:** decidir si, cuando el bloque trae Dirección/Email de la empresa, el valor por defecto
de «Nombre» debería ser la razón social. «Plazo de entrega» y «Vigencia de la oferta» quedan en blanco
(el plazo está PENDIENTE en el Auditor; la vigencia no se toma de las bases).
**Verificado:** docx reales de la BD con costeo, bases y Auditor reales: económico $8.267.078 / IVA
$1.570.745 / total $9.837.823; técnico 7 productos con su cantidad. Barrido de 800 .docx reales: la
regla solo dispara en los anexos de Putre. Suite 1602/1602, tsc limpio. No visto en el navegador ni
generado de nuevo en la plataforma: hay que abrir «Rellenar anexo» en 4022-19-LE26 una vez desplegado.

## 2026-10-27 — Separar anexos cortaba en «LICITACIÓN PÚBLICA» (8 trozos en vez de 5)
Caso real: 4022-19-LE26 (Municipalidad de Putre), `ANEXOS_ELECTRIC_DOMIC_4022-19-LE26.docx`; mismo
formato en 4022-16-LE26.
Títulos «ANEXO ADMINISTRATIVO 1», «ANEXO TÉCNICO 3», «ANEXO  5» (número sin N°) no se reconocían y
el respaldo cortaba en el membrete «LICITACIÓN PÚBLICA», 2-3 líneas tarde: el título de cada anexo
quedaba al final del anterior, archivos «LICITACIÓN_PÚBLICA_N», hojas en blanco. En
`app/lib/anexos-dividir.ts`: décima forma de título (número sin N°, solo párrafos sueltos), la
séptima forma sube por todo el bloque de título (y no toma la 2ª línea de una firma, «LEGAL»), el
membrete repetido no sirve de subtítulo, y cada fragmento sale sin saltos de página en los bordes
ni relleno vacío al final (deja 2 vacíos para la fecha). Skill nueva `separar-anexos` y banco
`scripts/anexos-banco-division.mts`.
**Regla / decisión:** cualquier cambio en la separación se pasa por el banco de separación y se
revisa cada documento que cambia (skill `separar-anexos`).
**Verificado:** documento real → 5 anexos, cada uno de su título a su fecha, 1 hoja cada uno en
Word, categoría correcta y `generarAnexoFinal` con los mismos campos llenos. Banco de 400 .docx
reales vs HEAD: 45 cambian, revisados — anexos nuevos bien separados (2713-187-LP26,
812799-55-LE26, 856-26-LR26, 2661-45-LR26 Anexo 2) y cortes falsos que desaparecen; ningún anexo
real perdido. No se probó en el navegador ni en el VPS.
**Pendiente:** en la BD siguen los anexos mal separados de 4022-19-LE26 (`LICITACIÓN_PÚBLICA*.docx`
y los generados desde ellos en Documentos Propios): hay que volver a separar una vez desplegado.
Cortes raros que ya existían y siguen (3789-40-LE26 «, ___ DE 2026», 45-52-LE26 «RUT»,
1057429-98-LE26 «O»): no tocados.

## 2026-10-27 — La fecha salía centrada encima de la firma
Caso real: 1414396-26-LP26, Anexo N°5 (oferta económica).
El Word trae «Fecha:» + párrafo vacío CENTRADO + raya de firma. El patrón 1
(`detectarCandidatosCeldaCrudos`, `app/lib/anexos-detectar.ts`) tomaba el vacío centrado como
casilla. Ahora, si el rótulo termina en «:» y el vacío de abajo tiene otra alineación, lo toma el
patrón de dos puntos y queda «Fecha: 27 de octubre de 2026».
**Verificado:** docx real + test nuevo; suite 1542/1542. No visto en navegador.

## 2026-10-27 — «Total Neto» repetido en la columna Producto del pie
Caso real: 1414396-26-LP26, Anexo N°5.
Las celdas vacías a la izquierda del rótulo del pie (sin bordes en el Word) llegaban a los
motores y alguno escribía el rótulo (probablemente el cruce con bases por IA). Ahora
`celdasDeRellenoDelPie` las saca de los candidatos ANTES de resolver, en `analizarAnexoParaUI` y
`generarAnexoFinal` (`app/lib/anexos-rellenar.ts`).
**Verificado:** docx real, y el 2026-10-27 con costeo, bases y Auditor reales de la BD: pie limpio,
línea 7 = 19.049.408, «Fecha: 28 de octubre de 2026» en la misma línea (la fecha de firma es el
día de cierre de la licitación, a propósito).

## 2026-10-26 — Anexo económico Word: totales por línea y licitaciones por línea
Caso real: 1414396-26-LP26, Anexo N°5 («Línea | Producto | Cantidad(A) | Precio Unitario(B) |
Total Neto(A*B)» + pie Total Neto / IVA / Total Bruto). Solo salía el precio unitario.
Cuatro reglas generales en `app/lib/anexos-totales-seccion.ts`:
1. Columna «total / subtotal / A*B» a la derecha del precio = cantidad × precio
   (`calcularTotalesPorLinea`). Una columna «con IVA» o «bruto» no se toca.
2. Si cada ítem del costeo encontró su línea, las líneas sin precio son líneas no ofertadas y no
   bloquean el total del pie. Si falta un ítem del costeo, el total sigue sin escribirse.
3. IVA sin porcentaje en ninguna fila → 19%. Si el documento dice otro %, manda el documento.
   «IVA (si aplicará)» lo decide el usuario.
4. Las celdas vacías a la izquierda del rótulo del pie no son casillas.
**Regla / decisión:** las cuatro las pidió el dueño; el 19% reemplaza la regla vieja de dejar el
IVA pendiente. Siempre reglas generales, nunca arreglos para una licitación.
**Verificado:** docx real: 4.762.352 × 4 = 19.049.408; IVA 3.619.388; Bruto 22.668.796.
**Pendiente:** no comparado contra otros anexos económicos del banco. El motor de Excel
(`anexos-excel-precios.ts`) tiene su propio cálculo y no se tocó.

## 2026-10-26 — «Mi representada ___ (SÍ/NO)» se llenaba con la razón social
Caso real: 1414396-26-LP26, Anexo N°3 (programa de integridad).
La regla «mi representada ___ → razón social» se comía el blanco que va antes de «(SÍ/NO)». Ahora
un blanco seguido de «(Sí/No)» nunca se autocompleta (`campoDeBlancoInline`), su etiqueta es la
pregunta de la derecha (`rotuloDeSiNo`) y queda como decisión del usuario con botones Sí / No.
De paso: «representación de ___» sin «en» delante también se llena con la razón social.
**Regla / decisión:** la respuesta SÍ/NO de integridad la elige siempre el oferente.
**Verificado:** docx real + tests.

---

## Decisiones vigentes del dueño (traspaso, ago–oct 2026)

- **Arquitectura vigente** (2026-08-17, «hazlo 100% con código»): el anexo administrativo se llena
  con `anexos-determinista.ts`. El motor IA queda de respaldo apagado (`ANEXOS_IA_RESPALDO=1`).
  La IA nunca pone el valor: el valor sale literal de la ficha.
- **Un motor separado por formato**: Word, PDF y Excel no comparten función (2026-09-04).
- **«Una sola persona»**: oferente, representante legal, encargado de la propuesta y contacto de
  la licitación son siempre la misma persona de la ficha. El ruteo por rol es respaldo, nunca
  manda sobre una etiqueta que ya resuelve sola.
- **Reglas de llenado** (2026-09-01): oferente = empresa; licitación = nombre de la licitación;
  contacto = representante; el teléfono es uno solo (`telefono1`); en un bloque «representante
  legal» el dato es de la persona salvo que la etiqueta diga oferente/empresa.
- **Todo anexo, formato o formulario va al bloque Administrativo** del Auditor, nunca se reparte
  a Técnico/Comercial por el tema del título.
- Dentro de una sección UTP omitida, los campos sueltos del «proponente» son datos de la empresa;
  solo la tabla de integrantes queda excluida. Botón «Sí nos corresponde — completar igual».
- Corregir un valor autocompletado NO siempre enseña una regla: a veces es un error puntual
  (pedido del 2026-09-01). Las reglas aprendidas son por TIPO de etiqueta, no por documento.
- «Estado civil» y datos que no existen en la ficha quedan pendientes y se llenan a mano.
- Dirección partida: si la dirección no trae «N°», calle/número quedan pendientes (no se adivina).
- Firma: posición libre sobre el PDF (como ecert); la firma sobre el económico Excel quedó para
  otra fase.
- Permisos (2026-10-05): Postulación solo admin; asistentes con costeo, auditor técnico, auditor
  de compra y anexos, sin aprobar.

## Lecciones del motor

- «Cero candidatos» es el fallo más caro: en pantalla se ve igual a «no pide nada» y el usuario no
  tiene dónde escribir a mano. Cuando un anexo sale con 0 automáticos, correr `resolverDeterminista`
  aparte.
- El reclamo «no me llena al 100%» casi siempre es de DETECCIÓN, no de resolución.
- Si una etiqueta obvia queda pendiente, mirar primero el ROTULADO (prefijo «N°», sinónimos) y
  arreglarlo en el punto único (`normalizarEtiqueta`), nunca entrada por entrada.
- Dentro de un `<w:tc>` mandan las filas, no la tipografía (centrado, largo de la etiqueta).
- Una mejora medida que da casi cero: buscar el guardarraíl que la anula.
- Los errores que importan se ven en el papel: exportar el `.docx` a PDF y mirarlo. Validar el
  `.docx` con un parser real (lxml / python-docx), no con regex propios.
- Contar `<w:drawing>` no prueba que la firma esté bien puesta (puede caer fuera del cuadro).
- En el componente de firma sobre PDF hay que medir en el navegador con mouse real
  (`elementFromPoint`, ancho antes/después); los eventos sintéticos pasan y el control igual falla.
- Medición (ago-2026): el 74% de lo que llena una persona en un anexo es contenido de oferta
  (descripción técnica, precios, plazos, marcas, checkboxes), no datos de la empresa. El techo lo
  ponen los datos que existen: el 88% de las planillas de costeo llegaban sin precios.
- `itemsPrecioDeCosteo` descarta la fila entera si no hay precio, aunque traiga descripción y
  cantidad que un anexo técnico necesita.

## Pendientes (traspaso)

- Poder VACIAR una casilla que el motor llenó solo (una corrección vacía se ignora).
- Aprender de un pendiente administrativo llenado a mano: preguntar al dueño si automático o con
  botón explícito antes de construir.
- Underline decorativo alrededor de un dato ya escrito («____Nombre____», «___12___ MESES») se
  detecta como casilla: detectado, sin tocar por decisión (toca la detección compartida).
- Pantalla para ver/curar/borrar reglas aprendidas de anexos (existe la API, falta la UI).
- `clasificarAnexo` manda «DESCRIPCIÓN TÉCNICA DE LOS PRODUCTOS» a administrativo (debería ser
  técnico).
- Firma dual oferente + evaluador en un párrafo se descarta por diseño: avisarla en cobertura.
- Tablas anidadas mal delimitadas en varias funciones de `anexos-detectar.ts` (cierran en el
  primer `</w:tbl>`); la versión correcta existe duplicada en `anexos-dividir.ts` y
  `anexos-documento-ui.ts`.
- `dividirPorFormularios` descarta lo que no es `<w:p>`/`<w:tbl>` (cuadros de texto) al separar.
- Rebuild del conversor en el VPS para las fuentes (Arial salía como DejaVu en el PDF).
- Cargo del representante de una empresa de la ficha tenía una profesión en vez del cargo: falta
  el dato real.
- `.doc` en local no se procesan sin `DOC_CONVERSOR_URL` (en el VPS sí).

## 2026-10-30 — Separar: la línea «LUGAR … DE … DEL 2026.» cortaba un anexo falso; RUT/representante en blanco (2483-265-LE26)

- **Separar** (`ANEXOS_1.DOC` de Quilicura, 5 anexos): el dueño recibió 10 archivos, 5 «Anexo N» y 5 «QUILICURA_DE_DEL_2026» con una sola línea.
  Causa: cada anexo cierra con `FIRMA…` y debajo `QUILICURA……… DE……… DEL 2026.`; la octava forma de `anexos-dividir.ts`
  (título tras un cierre) la tomó por el título del anexo siguiente. Arreglo general: una línea con relleno de puntos/rayas
  (`RE_LINEA_CON_RELLENO`) nunca es título y sigue siendo cierre. Reproducido localmente convirtiendo el .DOC con Word (COM):
  ahora 5 cortes, cada uno de título a fecha, 1 hoja cada uno (el Anexo 5 sale en 2 hojas en Word por una línea: la nota «(*)»; en
  el original cabe, con margen inferior de 21 pt — no resuelto, el .docx original separado por el conversor VPS puede diferir).
  Banco de separación (400 .docx): solo cambian 2 documentos y los dos pierden cortes falsos en líneas «EN ____, A ____ DE ____ 2026.» / «FECHA____.».
  Test en `anexos-dividir.test.mts`. Los archivos mal separados siguen en la BD: hay que volver a separar y borrar los «QUILICURA_…».
- **Relleno del Anexo 1**: tabla MEZCLADA (filas «DOMICILIO : | COMUNA :» y filas de 1 celda «RUT :», «NOMBRE REPRESENTANTE LEGAL :»).
  `indicesFilaTituloMergeada` tomaba las de 1 celda por título y el RUT, el representante y su RUT salían en blanco aunque la ficha
  los tenía. Arreglo: una fila de 1 celda que EMPIEZA nombrando un dato (`RE_FILA_UNICA_ES_CAMPO`) es campo; «DATOS DEL PROPONENTE:» sigue título.
  Verificado generando el anexo real: RUT, representante y RUT del representante se llenan. Test en `anexos-deteccion.test.mts`.
  «OFERENTE:» (razón social): era la primera fila de esa tabla, dentro de un cuadro flotante anclado en el párrafo «El arriba firmante
  declara bajo juramento:». `listarParrafos` (regex no-greedy) cortaba el ancla en el `</w:p>` de adentro y la etiqueta quedaba pegada
  a la oración. Arreglo: `Parrafo.textoCuadro` (texto del cuadro cuando el ancla trae texto propio antes) y `detectarCamposConDosPuntos`
  lo usa como etiqueta; `RE_FILA_UNICA_ES_CAMPO` también acepta «OFERENTE:»/«PROPONENTE:» a secas. Los índices de párrafo no cambian.
  Verificado generando el anexo real: sale «OFERENTE: Comercial MP SpA». Test en `anexos-deteccion.test.mts` (suite 1677/1677).
- **Anexo 4 (Programa de Integridad) y Anexo 3 (económico) de 2483-265-LE26** (ojo: el negocio 1598 tiene asignada la empresa 1, Inversiones Claro ARZ SPA):
  · Placeholders SUBRAYADOS en la oración («Yo, _nombre de representante legal o persona natural_, cédula N° _RUT_ _representante legal…_»)
    no se detectaban. `marcarPlaceholdersSubrayados` (anexos-docx.ts, corre dentro de `unificarRunsDeMarcadores`, o sea en las 3 rutas) los
    traduce a `<…>`, que el diccionario de marcadores ya resuelve. Solo si el tramo empieza por un nombre de campo y hay texto normal antes
    en el párrafo (un título subrayado no cuenta); runs subrayados separados por espacios = uno solo. «para la licitación pública para la ___»
    → nombre de la licitación (regla nueva en REGLAS_PREVIAS). Queda un « ” » de cierre suelto tras el nombre (el original trae solo la comilla de cierre).
  · Económico sin precio unitario («Cantidad | DESCRIPCIÓN | MONTO TOTAL NETO | MONTO TOTAL IVA INCLUIDO»): `calcularMontosTotalesPorLineaSinUnitario`
    (anexos-totales-seccion.ts) = cantidad × costeo, con IVA = ×(1+IVA%); una fila y un ítem se emparejan directo, con varios solo por
    parecido de descripción ≥0,6. «NOMBRE:» pelado junto a «RUT N°» pelado sin más señal = razón social (`resolverPeladaPorBloque`, regla 4).
    Verificado generando: neto 29.302.521 / con IVA 34.870.000.
  · Segunda vuelta del mismo económico (captura del dueño): «RUT N°» (sin dos puntos, en una celda) se emparejaba con el vacío de DEBAJO de la tabla
    y el RUT caía lejos de su celda → patrón 1 ya no empareja una etiqueta de celda con un vacío fuera de su tabla, y `RE_RUT_CON_NUMERO_AL_FINAL`
    hace de «RUT N°» un campo que se completa en su celda. «PLAZO DE ENTREGA ⇥ DÍAS HABILES» / «GARANTÍA …   MESES»: el hueco es tabulador o tira de
    espacios, no raya, así que no había casilla ni se podía escribir a mano → `marcarHuecosDeUnidad` (anexos-docx.ts, junto a `unificarRunsDeMarcadores`)
    lo vuelve «________». Pendiente por diseño: plazo y garantía los pone el equipo (ahora con casilla en su línea).
- Separar nunca devuelve PDF salvo un PDF ESCANEADO (se recorta el original) — la separación por título/firma es la que sirve; por página no se puede
  en Word sin maquetarlo.

## 2026-12-07 — Separar: «(NOMBRE FIRMA Y TIMBRE)» cortaba un anexo falso (2427-115-LE26)

- Municipalidad de Valparaíso, 8 anexos: salían 16 archivos. Los 8 «NOMBRE_FIRMA_Y_TIMBRE_N» traían 2 líneas (la aclaración y la
  fecha) y los anexos reales quedaban sin ellas. Causa: la octava forma (título tras un cierre) tomaba la aclaración entre paréntesis
  bajo «FIRMA…» como título. Arreglo general: una línea entera entre paréntesis sigue siendo cierre. Además «garantía adicional» = técnico.
- Verificado: 8 cortes, de título a fecha, 1 hoja cada uno (el 1-A, 2); banco de 400: cambia solo este y uno que no se divide. No se probó el relleno.
- Pendiente: desplegar, volver a separar y borrar los 8 «NOMBRE_FIRMA_Y_TIMBRE*» (siguen en la BD).

## 2026-12-07 — Prueba: ¿IA o reglas para separar? (73 .docx reales, sin cambiar el sistema)

- Muestra: Anexos Oferente originales, 40+ líneas, uno por licitación. La IA solo recibe líneas numeradas y responde dónde empieza cada anexo.
- Reglas y DeepSeek v4-flash difieren en 27; leídos uno a uno, las reglas se equivocan en 26 (anexos pegados sin separar o cortes en «NOTA:», firma,
  membrete). La IA falla en 3 (deja el membrete repetido al final del anexo anterior). Los que coinciden NO se revisaron; en uno coinciden y ambos fallan.
- DeepSeek: 1,2 s y ~US$0,0005 por documento, 0 errores. GLM flashx: 3,4 s, ~US$0,0003, 2 errores.
- Descartado: exigir que IA y reglas coincidan (frenaría 27 de 73) y bloquear piezas de ≤3 líneas (hay anexos reales así).
- Pendiente (decide el dueño): que la IA marque los cortes, el código suba el corte sobre el membrete repetido, y las reglas queden de respaldo.

## 2026-12-07 — Separar: reglas corregidas sin IA (dueño: «la idea no era gastar IA en esto»)

- Decisión del dueño: la separación NO usa IA. La prueba anterior se usó solo como lista de fallas.
- Se reconocen «ANEXO Nro.», «ANEXO ADMINISTRATIVO N°», «ANEXO 1b», títulos numerados largos en mayúsculas y «ANEXO OFERTA ECONÓMICA».
  «NOTA:», «REPRESENTANTE LEGAL», «RUT…», lugar y fecha ya no abren anexo. El membrete repetido va con su anexo (`unirEncabezadosYMembretes`).
- Corte con dudas (pieza de ≤2 líneas o con dos títulos numerados): el automático no guarda y deja aviso en el historial; la vista previa lo marca.
- Medido: de 73 documentos, mal cortados 27 → 7. Banco de 400: cambian 31.
- Quedan sin resolver: anexos sin la palabra «ANEXO» («2.- Declaración Jurada…», formatos de descargos/reposición), «ANEXO 6» dentro de una tabla
  (salta el aviso) y un primer anexo sin título (queda unido al segundo).
- Pendiente: desplegar. No se probó la pantalla en el navegador ni el relleno de los anexos nuevos.

## 2026-12-07 — Separar: títulos sin número (dueño: «que sea 0»)

- `detectarAperturas`: «ANEXO/FORMULARIO/FORMATO + título en mayúsculas», «2.-Declaración…» (solo si no hay anexos numerados) y «ANEXO 6» en tabla
  valen únicamente al empezar el documento o tras salto de página, firma o «ANEXOS»; en otro lugar son texto del anexo.
- En la muestra de 73 no quedan cortes mal conocidos (revisado el inicio y fin de cada archivo). OJO: las reglas se ajustaron con esos mismos
  documentos; no mide documentos nuevos. Banco de 400: cambian 41, sin retrocesos vistos.
- Pendiente: probar con documentos que no se hayan usado para ajustar, y desplegar.

### 7-dic-2026 — Separador probado con 40 documentos nuevos: 32 bien, 8 mal
- 40 `.docx` de `ANEXOS_OFERENTE` que no se usaron para ajustar las reglas (40+ líneas). Se juzgó leyendo los textos, sin abrir en Word y sin IA.
  No se tocó el código después de medir.
- Mal (id de `documentos_cache`):
  - Sin aviso, la separación automática guardaría archivos malos (4): 16083 (la lista inicial de formularios se corta en trozos), 17321
    (Formulario 2 pegado al 1), 17282 (la nota bajo la firma queda como anexo aparte), 9365 (un anexo partido en dos).
  - Con aviso `duda`, no se guarda solo (3): 10333 (lista de anexos cortada), 31753 (declaraciones sin separar), 11299 (trozo «EMPRESA»).
  - No separa (1): 18631 (declaraciones sin «Anexo/Formulario» ni número).
- Pendiente: corregir esos casos (decisión del dueño) y desplegar. Para volver a medir hay que usar otros documentos.

### 7-dic-2026 (tarde) — Corregidos 7 de los 8; segunda medición: 37 de 40 bien
- Reglas: la lista de anexos a presentar no se corta (`quitarListasDeAnexos`); rótulo al final del membrete; errata «FOMULARIO»; «ANEXO N.° 10»
  bajo una cantidad en tabla es un valor; la nota bajo la firma, la fecha en blanco y «EMPRESA» no son título.
- 18631 se deja sin separar: declaraciones sin número dentro de una sola tabla; cortar ahí arriesga más de lo que arregla.
- Contra la versión anterior (`66b352a9`): banco de 400 cambia 1 (mejora), muestra de 73 sin cambios.
- Segunda tanda de 40 documentos nuevos (sin tocar reglas después): 37 bien. Mal: 17212 (pie «USO EXCLUSIVO…» como anexo, sin aviso), 9599
  (título separado de su cuerpo, con aviso), 25603 (Anexo 1 partido, con aviso). Aviso de más en 16370 y 11230 (anexos reales de 2 líneas).
- Investigación web: no hay librería que lo resuelva sin estilos de título; lo publicado combina señales de formato (negrita, centrado,
  salto de página) con un set de casos etiquetados para medir, y confirmación de la persona. Pendiente de decidir si se usa el formato.
- OJO: el commit `9a0ae939` salió con una versión intermedia (una línea entre paréntesis contaba como «nunca título»); la corrección
  está sin commit.

### 9-dic-2026 — Corregidos los 3 de la segunda tanda y revisada 2427-115-LE26
- 17212 (pie «USO EXCLUSIVO…» ya no es anexo), 9599 (título con aclaración entre paréntesis se une a su membrete), 25603 (membrete en tabla
  y mismo número repetido con solo membrete entre medio: un anexo). Banco de 400 contra `66b352a9`: cambia 1 (mejora); muestra de 73: 0 cambios.
- 2427-115-LE26: el original (doc 34451) hoy sale en 8 anexos correctos, sin aviso. En producción siguen los 8 archivos «NOMBRE_FIRMA_Y_TIMBRE*»
  (ids 34532…34546 pares) de la versión vieja. Pendiente: desplegar, borrarlos y volver a pulsar «Separar anexos».
- 9-dic-2026: borrados en producción (con el visto bueno del dueño) los 8 archivos «NOMBRE_FIRMA_Y_TIMBRE*» de 2427-115-LE26 (ids 34532…34546 pares,
  con su archivo en R2 y su marca de «separado»). Quedan los 8 anexos buenos. «Anexo 7 - Garantía Adicional» quedó en la caja ANEXOS_OFERENTE
  (la versión vieja no lo clasificaba); al volver a separar con la versión nueva debería ir a técnicos.

- 2026-12-18: «Usar en anexo…» mandaba POST a `/comercial` (es PATCH) y nunca cargaba; corregido y probado. Un mismo borrador ahora se puede poner en varios puntos (PDF con varios anexos sin separar).

## 2026-12-21 — Separar PDF escaneado: «FORMATO DE …» contaba como formato y los números salían mal (3017-105-LE26)
- Los 4 formularios de Lota (1 por hoja, escaneados) salían como «FORMATO 4 …» ×3 y «FORMATO 5»: el subtítulo «FORMATO DE DECLARACIÓN JURADA» se contaba como un formato más, el nombre siempre decía «FORMATO» y el OCR leyó «FORMULARIO N°1» como 4.
- `anexos-pdf-secciones.ts`: «FORMATO» es ancla solo con su número (`formato\s*n`, «FORMATO NI» sigue valiendo); un número leído fuera de orden se deduce del anterior + 1. `nombreDeFormato` usa FORMULARIO/ANEXO/FORMATO según el título. `esArchivoDeAnexoSuelto` acepta el plural («FORMULARIOS N°2») y rechaza paquetes con varios N°.
- Probado con el PDF real en local: 4 archivos (págs 1, 2, 3, 4) con nombres FORMULARIO_1…, ANEXO_3…, ANEXO_4…, ANEXO_5…. Tests nuevos en `anexos-pdf-secciones.test.mts`. Falta: pulsar «Separar anexos» en el 1945 (escribe en producción, pendiente del OK del dueño).
- Recordatorio (regla del dueño 07-sep-2026): en Pre-postulación TODOS los anexos van en «Administrativo», sea técnico, económico o administrativo; las cajas de Documentos solo ordenan archivos.
- 2026-12-21 (cierre): «Separar» del PDF combinado de 3017-105-LE26 hecho en producción (4 archivos en Anexos Administrativos; Formas de Pago se movió a administrativo con `ajustes`). Los 4 puntos manuales vacíos que el dueño había creado a mano se eliminaron: al separar, Pre-postulación crea sola cada punto con la cita de las bases, así que no hay que agregarlos a mano. Vale para cualquier licitación una vez desplegado (el dueño sube a producción).
