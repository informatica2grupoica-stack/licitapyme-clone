# Chat IA (ankIA): burbuja, un chat por menú y chat general

## 2026-12-29 — Paso «Cotizar» del asistente: costeo de una vez, pareos y orden (local, sin desplegar)

Pedido del dueño («Sí, las tres»). Se ve arriba de la conversación, en `CotizarAsistente.tsx`:
- **Orden** (`negocio-siguiente-paso.ts`, vale también para la franja): unir → confirmar ítem → pasar precios cotizados al costeo → subir cotizaciones (con «Poner precios a mano» al lado) → recién ahí «Ponle costo». Un rechazo va antes que una duda si ya está todo cotizado.
- **Pareos**: «Sí», «Cambiar» (buscador de ítems) o «No va en ninguno». Van todos los dudosos, también los que no tienen propuesta. Usa `asignar_producto` e `ignorar_producto` del Auditor.
- **Costeo de una vez**: solo productos SIN costo que ya tienen cotización. Con dos cotizaciones y ninguna elegida, pregunta. Un solo guardado, con confirmación; no pisa un costo que otro puso mientras tanto (`conPreciosDeCotizaciones`). Requiere el permiso del costeo.
- **Qué parte desmarcado** (`avisosDePrecio`): lo que hace dudar del precio (envase o cantidad, otro producto, varios precios, no cumple, plazo). Flete, stock, marca y datos del proveedor no se muestran ahí. Vencida y «leída parcialmente» se muestran, pero no desmarcan.
- **Moneda**: «$ (código de moneda no declarado)» ahora se lee como pesos (`moneda-texto.ts`); bloqueaba precios de 564953-95-LP26. Ahí quedan 2 productos cuya cotización no dice si el precio lleva IVA: no se supone.
- **Probado** con escrituras bloqueadas: 10 vigentes, y 45 licitaciones con el costo borrado solo en memoria (707 productos, 329 marcados, 200 con más de una cotización, 0 diferencias de conteo). En navegador con una página temporal: 1 pareo y 29 precios en un solo guardado, interceptado. Visto en escritorio claro; a 375 px sin desborde medido, **sin captura en celular ni en oscuro**.
- **Falta:** verlo dentro del asistente real y hacer el primer guardado de verdad.
- **Multiempresa:** usa las rutas y permisos de siempre; nada de ICA escrito en el código.

## 2026-12-29 — El asistente quedó encendido en producción, con permiso para quienes hacen licitaciones
- El código subió con el commit 1e08cea9. Encendido el 29-dic a las 12:20 (`ASISTENTE_HAIKU=1` en el .env del VPS); sin esa línea responde Kimi.
- **Regla del dueño (29-dic):** el asistente lo tienen los perfiles que hacen licitaciones (Fernanda, Lenia, Nicolás, Felipe), cada uno ve SOLO lo suyo; solo un admin ve todo.
- **Huecos cerrados (desplegado, d282ee5e):** (1) los antecedentes traían costos y proveedores de otros perfiles → `postuladasPara`; (2) el permiso `chat_licitacion` abre también el chat de cada menú, y ahí las tablas con `cliente_id` no se recortaban por persona (comentarios, historial, Obuma, cancelaciones) → `filtrosDeAcceso`; (3) los recuerdos siguen sirviendo a todos, pero sin decir de quién ni de qué licitación → `sinOrigenAjeno`.
- Permiso `chat_licitacion` dado a los cuatro el 29-dic, después de desplegar. A quien se le dé, además se le abre el chat de cada menú.
- Costo de la regla: cada perfil aprende solo de sus propias postuladas (0 a 4 hoy); un admin, de las 334.
- **Multiempresa:** el recorte sirve igual para cualquier cliente. Pruebas: `chat-perfiles.test.mts`.
- Sirve en licitaciones ya comenzadas: calcula el paso con lo que ya está guardado. En postuladas o cerradas solo responde preguntas.

## 2026-12-28 — El asistente con licitaciones de muchos productos (local, sin desplegar)
- **Problema:** `comparar_cotizaciones` se cortaba en 60.000 letras sin avisar. 2422-194-LE26 (237 productos) eran unas 220.000: veía cerca de un cuarto. El panel mostraba solo 6 productos sin decirlo.
- **Ahora:** con más de 20 productos o 40 cotizaciones recibe un renglón de TODOS, agrupados por lo que les falta (`resumenPorGrupos`), y pide el detalle por ítem, hasta 5 por vez. Si algo no cabe, lo dice. También trae qué proveedores no dicen el plazo y en qué ítems.
- **Panel:** muestra 6, primero los listos, con el conteo del total. Sin ver en navegador.
- **Probado** con 4 licitaciones reales de 30 a 237 productos, solo lectura: 10 a 23 s y menos de US$ 0,013 por pregunta.
- «Formalizada» es cotización formal SIN aprobar; lo aprobado es solo `aprobada`.
- La pauta con lo aprobado para «Generar con Claude» ya está construida: ver [anexos.md](anexos.md).
- **Multiempresa:** general, filtrado por la empresa de la sesión.

## 2026-12-28 — Plazos bien leídos y prueba a ciegas en 10 postuladas (local, sin desplegar)
- **Plazo:** `plazoDeCotizacion` entiende días, horas, semanas, meses e «inmediata»; `plazoExcedido` compara también máximos en esas unidades. Si el máximo cambia por línea usa el más largo (solo avisa cuando es seguro). «10 o más» es un tramo de puntaje, no un tope.
- **Sin plazo ya no «cumple todo»:** la mayoría de las cotizaciones no lo dice. No la descarta: pantalla y asistente piden confirmarlo (`sinPlazo`).
- **Sin ficha no queda fuera por sí sola** si la propia cotización ya muestra que cumple (clavos, perfiles, modelo exacto). Antes el asistente y la pantalla se contradecían.
- También: ve las fichas subidas sin asignar, a igual modelo e iguales faltas prefiere la más barata, el antecedente trae de qué era la licitación, y no ofrece dejar notas ni enviar correos.
- **Prueba a ciegas** (sin mostrarle lo elegido ni el costeo): eligió la misma que el equipo en 7 de 10. En UPS (2446-330) y carro (1271359-92) señaló la que figura en nuestra ficha u oferta técnica. En 2723-79 rechazó a Altin por 25 días hábiles con máximo 20: nuestra oferta dice 15. Tras los ajustes se repitieron 5 de los 10.
- **Límite:** es una muestra chica y con un producto por licitación. En 3978-14 halló que el catálogo da 6 meses de garantía y las bases exigen 12: el Auditor lo había dado por cumplido.
- **Multiempresa:** sirve igual para cualquier cliente. Los textos nuevos de la pantalla no se han visto en navegador.

## 2026-12-28 — El asistente aprende de las correcciones, etapa 3 (local, sin desplegar; tabla creada en producción)
- Si la persona lo corrige o le cuenta algo útil para otras licitaciones, el asistente propone una frase (`proponer_recuerdo`). **Nunca la guarda solo:** la persona la puede corregir y pulsa «Recordar» o «No guardar».
- Lo recordado vale para toda la empresa y entra en cada pregunta (los 60 más nuevos), con quién lo dijo, cuándo y en qué licitación. Mandan las bases. «Recuerdos», al pie del panel, los lista; borra quien lo enseñó o un administrador (queda el rastro).
- No acepta montos ni datos bancarios (`reglaValida`), porque lo lee también quien no ve costos. Un externo no ve ni enseña.
- Archivos: `asistente-recuerdos.ts`, ruta `chat-proyecto/recuerdos`, `RecuerdosAsistente.tsx`. No se mezcla con `claude_notas`, que son reglas para llenar anexos.
- **Tabla:** `asistente_recuerdo` creada vacía en producción el 28-dic (migración **234**), con el sí del dueño.
- **Error al crearla:** otra sesión usó también el número 233 y reemplazó `aplicar-migration-233.mjs`; al ejecutarlo sin releerlo se creó en producción `compras_solicitud_pago` («Mandar a pago»), vacía. Resuelto el mismo día: el dueño aprobó dejarla y se puso al día. Antes de ejecutar una migración, releer el archivo en el mismo momento y revisar que el número esté libre.
- **Probado:** 9 de 9 preguntas con Haiku (propone cuando corresponde, calla ante preguntas, precios y decisiones de hoy, no repite lo que ya sabe); pantalla en Chrome a 1568 px, claro y oscuro, con respuestas simuladas. Vista también a 1366 px (oscuro) y 375 px (claro). **Probado en la base real el 28-dic:** guardar (no duplica, rechaza montos), usarlo desde otra licitación citando quién lo dijo, y borrarlo; queda la fila 1 marcada como borrada. A veces dice «lo anoté» antes de que la persona confirme.
- **Multiempresa:** `cliente_id` sale de la sesión y va en cada consulta.

## 2026-12-28 — Cada persona ve solo su conversación (local, sin desplegar)
- **Decisión del dueño (28-dic):** la conversación de una licitación deja de ser compartida, también para los administradores. Motivo: una respuesta con costos la podía leer alguien sin permiso del Auditor.
- `obtenerHistorial` exige el `usuarioId` y filtra por `chat_licitacion.usuario_id` (burbuja, ficha, chat por documento y los demás chats). Sin migración: cada persona conserva sus mensajes antiguos.
- El asistente tampoco usa lo que preguntó otra persona. Lo que aprende sale de las postuladas, no de las conversaciones.
- **Probado (solo lectura):** en las conversaciones que estaban mezcladas, cada persona recibe solo lo suyo y no se pierde ningún mensaje.
- El dueño pidió no tocar las actas por ahora.

## 2026-12-28 — El asistente recuerda cómo terminó cada postulación, etapa 2 (local, sin desplegar)
- **Qué agrega:** quién ganó, a cuánto, en qué lugar quedamos por precio, la oferta más baja, si la ganadora era la más barata y si nos rechazaron en la apertura. Más un balance: de 65 perdidas comparables, en 16 ganó la más barata y en 20 la nuestra era más barata que la ganadora.
- **Sin tabla nueva:** se arma al leer desde `oferta_competencia` y `adjudicacion_cache` (`comoQuedamos`, `balancePerdidas`). Así siempre es el último resultado que trajo Mercado Público.
- Entran también las postuladas antiguas sin costeo, con el precio adjudicado por línea: de 123 a 334 licitaciones. Se descarta el precio repetido en 3 líneas o más (2585-28-LE26 puso $12.972 a todo).
- El lugar por precio solo se da si se adjudicó como una línea y el monto calza con una oferta completa.
- **Error visto y corregido:** dijo que la 759-30-LE26 la «ganó otra» y la ganamos nosotros. Ahora el dato dice `quien_gano: NOSOTROS`; 7 de 7 respuestas bien.
- **Perfiles:** aprende de las postuladas de TODOS los encargados. Las ve un admin o quien tenga «Auditor Técnico» o «Auditor de Compra» (11 de 14 activos); sin ese permiso responde que no puede (probado), y un externo nunca (no probado: no hay uno activo). Incluye licitaciones de otros encargados, aunque la persona no pueda abrirlas. La conversación ahora es de cada persona (ver arriba).
- **Pendiente:** el motivo escrito en el acta. Solo 12 de 248 perdidas tienen el acta leída; hay que bajarlas de Mercado Público y leerlas, y las escaneadas gastan saldo de IA. Esperar el sí del dueño.
- **Multiempresa:** «nuestra oferta» se reconoce por el RUT de las empresas del cliente, no por un nombre fijo; el cliente 2 recibe 0.

## 2026-12-28 — El asistente aprende de lo que se postuló, etapa 1 (local, sin desplegar)
- **Regla del dueño:** aprende solo de las licitaciones que se POSTULARON y solo de lo del Auditor (es el asistente del negocio, no el de Compras). Quedan fuera las descartadas, las que siguen en preparación, y lo que se agregó después del cierre u `origen = 'compras'`.
- **Cómo quedó:** `antecedentes.ts` (BD, solo lee, sin IA, caché de 10 min por cliente) + `antecedentes-core.ts` (parecidos e historial, con pruebas). Entra POSTULADA, POSIBLE_ADJ, ADJUDICADA y PERDIDA; DESIERTA y REVOCADA solo con monto ofertado. Hoy: 123 licitaciones, 1.615 productos, 514 cotizaciones.
- Se actualiza solo: al pasar un negocio a postulado, o al saberse si se ganó, entra o cambia sin que nadie haga nada.
- Los antecedentes van dentro de `comparar_cotizaciones`. Como herramienta aparte Haiku no la pedía (0 de 2). La herramienta `antecedentes` quedó para preguntar por otro producto.
- **Reglas:** es una pista, mandan las bases; cita la licitación y cómo terminó; no dice que se ganó o perdió POR el precio (la causa no se guarda); un caso no es tendencia. Un externo no los ve, y se exige el permiso del Auditor.
- **Errores vistos y corregidos:** «Abrazadera para tubo» traía una tijera corta tubo (ahora el producto principal debe ser el mismo); comparaba totales de licitaciones adjudicadas por varias líneas (ya no se entregan).
- **Límites:** encuentra parecido en una parte de los ítems (2 de 5, 78 de 237, 12 de 58 y 14 de 30 en 4 licitaciones abiertas) y todavía puede traer alguno flojo («Madera 3x3» con «Marquesa madera»). No trae el detalle de qué requisito falló en cada ficha. Falta el botón «No usar más» para estos antecedentes. Haiku a veces dice que una cotización «cumple todo» aunque le falte el plazo.
- **Pendiente (esperan el sí del dueño):** etapa 3 (hecha, ver arriba).
- **Multiempresa:** todo se filtra por `cliente_id`; el cliente 2 recibe 0 antecedentes (probado).

## 2026-12-28 — El asistente espera, avisa, deja elegir y lleva el precio al costeo (local, sin desplegar)
- **Regla del dueño:** el asistente recomienda qué mandar a aprobar según las bases; la persona elige y confirma. No recomienda a secas una cotización que todavía no cumple: dice «Ninguna cotización cumple todo todavía» y qué falta.
- Mientras el Auditor lee o compara, el paso es «Estoy leyendo y comparando», sin botones. Al terminar escribe solo el resumen (sin IA), o avisa si el panel está cerrado. El trabajo pendiente lo da `negocio-avance.ts` (`trabajando`).
- «Tus cotizaciones» (`CotizacionesAsistente.tsx`): ficha, veredicto, precio neto y margen (rojo bajo 20 %), con «Usar esta» para elegir.
- Si la elegida tiene otro precio que el costeo: «Llevar este precio al costeo». Muestra costo, venta y margen antes de confirmar y guarda una versión nueva por la ruta de siempre (`conPrecioDeCotizacion` + PUT de costeo-editor: permisos, choque de versiones e historial iguales).
- **Probado con las escrituras bloqueadas:** la espera, el aviso y lo que se enviaría al costeo ($6.900.000 neto = $8.211.000 con IVA). **Probado de verdad (28-dic, 3 fichas):** esperó, avisó solo y recomendó Uno, dejando fuera a Dos por plazo. También se eligió Uno y se llevó su precio al costeo (de $4.529.412 a $6.900.000 neto, venta $8.763.000, margen 21,3 %); el resto del costeo no cambió. Con todo listo el paso dice «Manda a aprobar la de…». No se envió a aprobar.
- La franja «Siguiente paso» del Resumen no trae este detalle por cotización; remite al asistente.
- Multiempresa: sirve igual para cualquier cliente; el recargo y el presupuesto salen del costeo del negocio.

## 2026-12-28 — El asistente compara las cotizaciones y recomienda una (local, sin desplegar)
- Herramienta `comparar_cotizaciones` (`asistente-licitacion.ts`): por producto, proveedor, neto, plazo, ficha, qué no cumple y qué falta. Pide el permiso del Auditor. La persona marca la elegida; el asistente no.
- **Error visto en la prueba:** recomendó un contenedor con tablero de 12 puestos cuando piden 24, aunque tenía la lista de exigencias que el Auditor no comparó. Se corrigió entregando el texto de las fichas junto a esa lista. Con el cambio acertó 2 de 2 preguntas; es Haiku y puede volver a fallar, así que la decisión sigue siendo de la persona.
- Costo: unos US$0,005 por pregunta.

## 2026-12-28 — Asistente que guía la licitación (etapa 1 construida en local, sin desplegar)
- **Decisión del dueño (28-dic):** el asistente de la licitación va con **Claude Haiku 5.5**. Los demás chatbots siguen en Kimi. Etapa 1 = leer, decir qué sigue y responder; NO cambia nada del negocio.
- **Cómo quedó:** `asistente-licitacion.ts` (bucle de Haiku) + `asistente-licitacion-core.ts` (fuentes, búsqueda, revisión de montos; con pruebas). Herramientas: `buscar` y `leer` por partes sobre documentos y análisis (la viabilidad va por sección, sin cortar), y `costeo_negocio`, `auditor_negocio`, `listar_empresas` de `anexos-claude-mcp.ts`, que respetan permisos. El paso y las cuentas los calcula el sistema: `negocio-avance.ts` (sacado de la ruta `avance`, la usan los dos).
- **Pantalla (rehecha el 28-dic: el dueño la vio «con el front antiguo»):** dentro de un negocio ya no es la burbuja: botón «Asistente» en todas las pestañas y panel fijo a la derecha con los 5 pasos, «Lo que sigue» con su botón y la conversación. El clip (y el botón «Subir cotizaciones») adjunta cotizaciones y fichas juntas: evento `lk:subir-al-auditor` → página → `AuditorOpcionesPanel`, que las separa por el nombre con el código de siempre. La franja «Siguiente paso» conserva su campo para preguntar. En los demás menús la burbuja sigue igual. Ruta `chat-proyecto` (`?soloPaso=1` = solo el paso, sin IA). Si Haiku falla, responde Kimi como antes.
- **Encendido:** solo en local. En producción sigue Kimi hasta poner `ASISTENTE_HAIKU=1` en el .env del VPS (el campo de la franja sí aparece al desplegar).
- **Error medido y su arreglo:** Haiku le puso a la línea 4 el presupuesto de la línea 1. Ahora, si la respuesta trae montos, el sistema le muestra cada monto junto al texto de donde salió y la reescribe: con el error puesto a propósito lo corrigió 8 de 8 veces. No revisa plazos ni requisitos: eso sigue dependiendo de la cita.
- **Costo real:** US$0,001 a 0,014 por pregunta (casi siempre 0,002 a 0,005), 4 a 28 segundos. Toda la prueba: unos US$0,12.
- **Probado con la 2793-185-LE26 (28-dic, solo lectura):** 7 preguntas, US$0,024. Al preguntar si conviene no nombraba el plazo máximo de 5 días hábiles; se agregó una regla y al repetir la pregunta una vez ya lo nombra, aunque como pérdida de puntos. No conoce la regla del dueño de ir con Comercial MP cuando no piden experiencia (etapa 2).
- **Pendiente:** etapas 2 a 4 (preguntar y guardar decisiones; proponer acciones con botón; aprender y «¿seguimos en lo de ayer?») esperan el sí del dueño.
- **Multiempresa:** todo se lee filtrado por la empresa de la persona; la llave de Claude es una sola (.env), con el tope mensual por cliente. Sin probar con otra empresa.

### Antecedentes del pedido
- **Pedido:** un asistente que lea todo lo de la licitación (documentos, viabilidad, costeo y lo que se vaya guardando), sugiera qué hacer, haga preguntas para resolver dudas y permita ir siguiendo.
- **Ya existe:** `construirContextoProyecto` (chat-licitacion.ts) lee la BD en cada pregunta; `siguientePasoNegocio` + `GuiaNegocio.tsx` calculan el paso; el bucle de Claude con herramientas está en `anexos-claude-api.ts` / `anexos-claude-mcp.ts`.
- **Falla medida (solo lectura):** el bloque de viabilidad se corta a 40.000 letras y 693 de 717 informes desde octubre son más largos (mediana 83.000): el chat ve cerca de la mitad. Costeos cortados: 6 de 288.
- **Propuesta:** el paso lo decide el código; Claude lo explica, pregunta y consulta por herramientas (sin cortar). Lo que escriba en la base va como propuesta con botón y lo confirma la persona.
- **Modelo económico (aprobado para el asistente):** Claude Haiku 5.5 para conversar y guiar; Sonnet 5.6 solo para comparar ficha contra bases (Haiku dio CUMPLE a un latón donde pedían bronce). El chat con Kimi K2.6 costó US$0,0284 por pregunta (626 en 45 días, ~28.000 tokens de entrada); con esos tokens Haiku daría ~US$0,003. Ojo: sobre 100.000 tokens de entrada Haiku cobra 5 veces más, así que debe buscar por herramientas y no recibir todos los documentos.
- **Licitación de prueba:** 2793-185-LE26 (negocio 2071, contenedor modular, Huechuraba), pasada a free demo el 28-dic por pedido del dueño, directo en la BD, sin correo ni campana. Reemplaza a la 2056 y la 2021, que el dueño dijo que no harían. Ese perfil no tiene viabilidad automática: hay que apretar «Analizar».

## 2026-11-17 — Un chatbot por menú, general solo en Dashboard, separado por empresa

**Decisión del dueño:** el chat general (todas las licitaciones) vive SOLO en el Dashboard; cada otro menú
(Negocios, Aprobaciones, Postuladas, Ganadas/Perdidas, Compras, Proyectos, OC, Entregas, Proveedores, Fleteros,
Radar, Buscador, Puente, Analizadas, Descartadas, Análisis, Historial, Mi empresa, Gasto de IA, Errores) tiene
el suyo, con los datos de ese menú. Dentro de una licitación (`/negocios/<id>`, `/licitacion/<código>`) sigue el
chat de esa licitación (documentos + análisis). Un menú sin chat propio no muestra la burbuja. Responde como
persona del equipo (español chileno, ankIA), no como robot. «Consulta a la IA» es un ADICIONAL para otras
empresas: no viene de inicio.

**Dónde está:**
- `app/lib/chat-secciones.ts` — registro de secciones (ruta, tablas, qué mira, preguntas de ejemplo). Agregar un
  menú = una entrada ahí.
- `app/lib/chat-global.ts` — motor SELECT de solo lectura. Las secciones arman su esquema desde la base real
  (`INFORMATION_SCHEMA`), sin columnas sensibles (`usuarios` solo como vista reducida). Cada tabla se lee ya
  filtrada: por empresa (`cliente_id`, o `negocio_id` → negocios de la empresa) y, en perfiles normales, solo lo
  asignado a ellos. Tabla que no se puede separar por empresa → no se entrega a ninguna empresa-cliente.
- `app/api/chat-seccion/route.ts` (permiso `chat_licitacion`), `chat-global` (permiso `chat_global`, solo
  Dashboard), `chat-proyecto` y `licitacion/[codigo]/chat` (por licitación).
- `app/components/ChatFlotante.tsx` — burbuja con licitank-ui (teal, atajos de preguntas por menú, tablas y
  negritas sin HTML crudo, esqueleto mientras piensa, Ctrl+J).

**Motor (2026-11-17, decisión del dueño):** TODOS los chatbots (burbuja, por menú, general, documentos, por licitación y el análisis por documento de `analizar-documento`) corren en Kimi K2.6 sin razonar (`kimi_rapido`, la versión más barata y estable que hay) y, si falla, en GLM (`glm-4.7` y su escalera; sin DeepSeek ni Gemini). Todo pasa por `app/lib/chat-ia.ts` (`crearChatIAChatbot`). Medido en 1000-12-LP26 (55k tokens de documentos): Kimi K2.6 $0,056 y 37 s contra GLM-4.7 $0,031 y 20 s; en consultas SQL por menú 3-7 s por llamada y ~$0,003. Kimi copia el marcador [[DOCUMENTO]] al citar: se le pidió citar como (nombre, pág. N).

**Multiempresa:** módulo `ia_chat` ahora está en `MODULOS_ACTIVABLES` (adicional). Cubre solo los chats; las otras
rutas de IA que colgaban de él (`licitacion-ia`, `licitacion-preguntas`, `analizar-documento`,
`buscar-productos`) pasaron a «interno» (solo ICA) porque leen sin separar por empresa. El chat de cada menú
exige además el módulo de ese menú. Historial por licitación de otra empresa va con sesión `c<N>:corpus`;
documentos con `filtroDocsVisibles`; contexto cacheado bajo `codigoAlmacenDocs`. A otra empresa se le entrega SU viabilidad (`cliente_viabilidad` y `_v4`, no la v4 de ICA) y `es_nuestra` se recalcula con los RUT de SU tabla `empresas` (en el chat de la licitación y en las consultas SQL; ICA conserva la columna grabada: 162 de 1.238 ofertas; el cliente 2 sale en 0). Los conteos de «cobertura» del chat general son solo ICA.
**Falta para otras empresas:** nada conocido en los chats; probar con un usuario real de otra empresa con `ia_chat` activado.

**Hora de cierre (2026-11-17, visto en licitank.cl):** el chat de la licitación decía 21:43 cuando la base tiene 18:43 (hora de Chile): `JSON.stringify` pasaba las fechas a UTC con «Z» y el modelo las leía tal cual (3 h de más). Ahora las fechas llegan al modelo como «AAAA-MM-DD HH:mm:ss» en hora de Chile (`jsonHoraChile` en `chat-licitacion.ts`, usado también por el chat SQL). Verificado contra 1410-37-LE26; falta desplegar.

**Cobertura de datos (2026-11-17, revisión):** se sumaron a los chats por menú las tablas que ninguno veía (checklist y auditor, costeo guardado, cotizaciones por ítem, tipo de cambio, asignaciones, apertura, documentos y garantías de las ofertas). Siguen fuera a propósito: tablas técnicas, de sesión, firmas y el ruido del Auditor (eventos, capturas, respaldos). **Huecos de datos (no del chat):** 215 documentos sin texto en negocios en curso/postulados/ganados (1.968 contando todos los activos); 5.618 licitaciones adjudicadas sin su adjudicación guardada (solo 521); ofertas de la competencia en solo 164 licitaciones y 188 negocios postulados/ganados/perdidos sin ofertas; 155 negocios activos sin viabilidad; solo 17.170 de 30.636 documentos tienen texto. Kimi mezcla voseo/vosotros: los prompts piden «tú».

**Chat General = toda la aplicación (2026-11-17, pedido del dueño):** se llama «General» (no «Dashboard») y vive solo en el Dashboard. Una llamada corta de Kimi elige los menús que toca la pregunta (`elegirMenus` en `chat-global.ts`) y se suman sus tablas a las 13 base; todo pasa por los mismos filtros de empresa y de perfil. Probado cruzando Compras y Órdenes de compra. También: botón para borrar la conversación (DELETE en las 3 rutas; borra solo los turnos de quien la borra, la de la licitación es compartida) y «Preguntas rápidas» siempre disponibles en el pie de la burbuja.

**Robustez del SQL del chat (2026-11-17, visto en licitank.cl):** «OC sin pagar» falló dos veces por columna inventada y, ya con 3 intentos, respondió «no hay» por un INNER JOIN con IS NULL (0 filas; la respuesta correcta son 28 OC). Ahora: 3 intentos; tras un error de columna se le muestran las columnas reales; un resultado de 0 filas se revisa una vez antes de decir «no hay» (pista: «sin X» = LEFT JOIN + IS NULL); la cobertura de la base solo se adjunta si la consulta toca documentos/adjudicaciones/ofertas/licitaciones. Falta desplegar y repetir en el sitio.

**Revisión del chat en producción (2026-11-17/18):** (1) la OC folio 815 de 2022 ($119 M, solo en `compras_historial_oc`, sin negocio) salía multiplicada por todos los negocios por un JOIN inventado: pistas de relaciones de OC + guarda que revisa un resultado de filas casi idénticas; (2) BUG PROPIO: el reemplazo de tablas por subconsultas filtradas tomaba el comienzo de otra tabla (compras_entrega → compras_entrega_punto) y rompía el SQL de Entregas: ahora el nombre debe terminar ahí; (3) Descartadas no veía los motivos (están en `negocios.descarte_motivo`; `licitaciones_descartadas.motivo` está vacío): nota en la sección; (4) lectura de ofertas: el poller solo leía negocios en POSTULADA/POSIBLE_ADJ; ahora también PERDIDA/ADJUDICADA (99 licitaciones bloqueadas por 403 del portal MP desde un PC; las lee el servidor); (5) documentos: +558 leídos gratis, +10 con OCR; lectura de propios con `scripts/scratch/_sanar_propios.mts`. Falta desplegar (2)-(4) y repetir la prueba de los 19 menús en el sitio.

**Verificado (solo lectura sobre la BD del VPS):** `scripts/scratch/_chat_probar_alcance.mts` — cliente 1 ve 1.710
negocios y el cliente 2 solo sus 14; tabla ajena, coma-join y tabla global de ICA rechazadas para otra empresa;
documentos del cliente 2 = solo los oficiales. `_chat_probar_respuesta.mts` — respuestas reales con modelo
(~10 s) en negocios y compras, ICA y cliente 2. `tsc` limpio.
**NO verificado:** la burbuja en el navegador (requiere sesión) ni un usuario real de otra empresa con el módulo
activado; no se activó `ia_chat` a ningún cliente. Sin desplegar.

**Respuestas cortas + vigentes + huecos de datos (2026-11-17, continuación):**
- Prompts (`chat-global.ts`): «carga de trabajo» cuenta solo negocios VIGENTES (ASIGNADO…POSIBLE_ADJ) y lo dice; respuestas de máx. ~150 palabras, top 10 + total + «¿quieres el listado completo?»; si hay tabla no se repite en prosa; nunca «registros/filas». Medido: «negocios por persona y etapa» bajó de 302 a 155-221 palabras (con tabla), ~18-23 s. En 1 de 3 corridas el SQL no agrupó por persona (variación de Kimi, no del cambio).
- Ofertas de la competencia (`ofertas-competencia.ts`): el poller ahora lee también negocios POSIBLE_ADJ/PERDIDA/ADJUDICADA (antes solo POSTULADA → 188 sin ofertas). El aviso al perfil sigue solo para postuladas. Desde el PC se leyeron 12 de 111; las otras 99 dan 403 (MP bloquea IP), quedaron con 1 intento sumado (tope 6) y las lee el servidor **cuando se despliegue**.
- Texto de documentos: OCR de escaneados en negocios (`_sanar_ocr_salida.txt`, 10 recuperados de 20; los 10 restantes son Word/Excel rotos, logos o QR). Documentos propios (anexos rellenados, OC), que el saneador normal excluye, con `scripts/scratch/_sanar_propios.mts --aplicar --con-ocr` (1.260 pendientes).
- **Falta:** desplegar y repetir en licitank.cl las preguntas por menú (no se probó en el sitio).

**Prueba en licitank.cl con el dueño (2026-11-17 tarde, tras desplegar `fb49ba9`):** se compararon las cifras del chat de cada menú con las de su pantalla. Fallaban y se corrigieron en local (**falta desplegar**):
- Compras: decía «162 pendientes, ninguno vencido» (contaba el pipeline de licitaciones). Ahora compra = `compras_asignacion` (abierta = `cierre_legado IS NULL AND precompra = 0`) → 43, igual que la pantalla, y 38 con tareas vencidas. La «entrega vencida» se calcula en la pantalla y no está en la base: responde con tareas atrasadas.
- Ganadas/Perdidas: 72/221 «este año» → nota con la regla de la pantalla (LEFT JOIN `adjudicacion_cache`, `es_adjudicada = 1` o sin caché) → 74/201. «Quién nos ganó»: decía que no había dato; el ganador está en `adjudicacion_cache.lineas[i].proveedor` (JSON, MySQL 5.7 → UNION ALL de `$[0..9]`). Funciona, pero tarda ~86 s.
- Postuladas: 39 → 41 en evaluación (la pantalla suma negocios marcados PERDIDA que Mercado Público aún no adjudica).
- Órdenes de compra: 282 «último año» y «nuestras = emitidas a proveedores» → nota: `ordenes_compra` = OC de los organismos, pantalla = `es_nuestra = 1` → 267 / $5.413.588.493; las nuestras a proveedores son `compras_orden_compra_obuma` (28 sin pagar).
- General: «cuántos negocios por persona» mostraba ids o «24 negocios» (filas) → una fila por persona con total, nombre por JOIN → 9 personas, 162.
- Kimi vosea pese al prompt y escapa el peso (`\$`): `tutear()` en `chat-global.ts` corrige el texto final.
- Las notas por menú van en `notas` de `chat-secciones.ts`, con la cifra de la pantalla al 17-nov como referencia.
**Ofertas:** el poller del servidor (cron `:15` cada hora) no había leído ninguna de las 101 perdidas/ganadas pendientes a las 13:30 pese a estar desplegado (`8ec2955`); quedaron con 1 intento (el del PC). Revisar el log del scheduler en el VPS.
**Documentos propios:** OCR/lectura terminó: 1.081 de 1.092 recuperados; 11 fallan (PDF «OC_…_experiencia» de 986278-14-LE26).

**Segunda pasada en licitank.cl (2026-11-17, tras desplegar los arreglos):** Compras (43 / 38 con tareas vencidas), Postuladas (41) y la carga por persona coinciden con la pantalla. Hallazgos nuevos, corregidos en local (**falta desplegar**): (1) el historial de la conversación arrastraba cifras viejas equivocadas («162 compras») → el prompt ahora le dice que NO las copie y recalcule; (2) la llamada que arma el SQL tenía tope de 1.500 tokens y preguntas compuestas («ganamos, perdimos y quién nos ganó») se cortaban → «El modelo no devolvió JSON»; tope a 3.000 y nota de usar UNION corto (i = 0..4). «Quién nos ganó» sigue tardando ~106 s (SQL largo + reintentos): pendiente acortar. Poller de ofertas: a las 14:00 aún sin leer ninguna de las 101 pendientes → mirar log del scheduler en el VPS.

### Tercera pasada en licitank.cl (17-nov)
- Pregunta compuesta «ganamos, perdimos y quién nos ganó» ya responde (tope 3000 tokens desplegado, ~40 s), con ranking de competidores (Veloso Oliva 11).
- **Corregido (17-nov, sin desplegar):** nota con consulta exacta de conteo + UNION ALL; local da 74/201 con ranking. Antes dio 65 ganadas / 205 perdidas; la pantalla /adjudicadas da 74 / 201. En la pregunta simple sí coincide. Al mezclar conteo + competidores el modelo no sigue la nota de ADJUDICADA/PERDIDA con LEFT JOIN adjudicacion_cache. Idea: separar la pregunta en dos consultas o forzar el conteo con una consulta fija.
- **Verificado en licitank.cl (17-nov, tras deploy):** pregunta compuesta Ganadas/Perdidas = 74 / 201 + ranking (Veloso Oliva 11), igual que la pantalla. Compras = 18 abiertas / 14 con tareas atrasadas, igual que la pantalla de hoy (antes 43/38; hubo cierres). Sin «162» copiado del historial.
- **Verificado en licitank.cl (17-nov):** Órdenes de compra = 269 / $5.524.332.772 (igual a la pantalla). General: carga por persona suma 162 con nombres; «OC a proveedores sin pagar» = 30 (antes 28), con negocio y monto. Detalle menor: en OC, el chat explicó mal que es_nuestra=1 son las que emitimos a proveedores (son las de organismos); venía arrastrado del historial.
- **Poller de ofertas (17-nov, ~16h):** el servidor sí lee ahora, ~10 por hora (12 a las 15h). Pendientes bajaron de 101 a 42 (18 ADJUDICADA, 22 PERDIDA, 1 REVOCADA, 1 DESCARTADA); negocios sin ofertas 180 → 158. Terminaría en ~4 h si sigue el ritmo.
- **Voseo/aclaraciones + «emitimos a proveedores» (17-nov, sin desplegar; la aclaración se inyecta en el paso de redacción cuando el SQL usa ordenes_compra):** el chat de OC respondió «Te referís…» y preguntó en vez de responder. Ahora: prompt «no hagas preguntas de aclaración si hay suposición razonable», no mostrar nombres de columnas (es_nuestra), ordenes_compra = OC de organismos (no emitidas por nosotros), y `tutear()` suma referís/entendés/ponés/sos/avisás/cruzás/filtrás. Local: «desde 2023 hasta 2026».
