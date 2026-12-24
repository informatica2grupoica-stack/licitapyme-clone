# Negocios, radar, dashboard y gestión

Traspasado desde la memoria personal el 2026-10-27; las fechas son de cuando se decidió.

## 2026-12-24 · Reasignar mueve el mismo negocio; ya no lo parte en dos ni borra (sin commit ni desplegar)

Caso real: 759-38-LE26. Ganada a las 10:34; a las 10:38 se reasignó desde «Asignar» y el sistema desactivó el 1631 (costeo, Auditor, Compras) y creó el 2057 vacío. El Auditor quedaba en blanco.
- **Regla (el dueño dijo «Recuperar y corregir»):** reasignar cambia el responsable del MISMO negocio, con su etapa y todo su trabajo, desde el radar, el puente o la ficha. Un solo camino: `moverNegocio` (`mover-negocio.ts`).
- Si quien recibe ya tuvo esa licitación, su fila se conserva inactiva (antes la ficha la BORRABA). Si el movimiento falla, no se asigna nada.
- Una descartada que se reasigna desde el radar o el puente vuelve a «Asignado».
- `AuditorOpcionesPanel` dice por qué no cargó y ofrece «Reintentar».
**Datos (con OK del dueño, en producción):** 1631 reactivado y 2057 desactivado (no se borró). Después el dueño pidió pasarlo a Carolina Gonzalez, con campana y correo: hecho con `moverNegocio`; el 2057 quedó inactivo a nombre de Consuelo.
**Verificado:** todas las pruebas y tsc; reasignaciones reales en la base local; el aviso en pantalla (local). Con datos de producción el panel del 1631 arma 20 líneas, 15 opciones y 13 documentos.
**Pendiente:** hasta desplegar, producción sigue con la falla: no reasignar licitaciones ya trabajadas desde «Asignar».
**Multiempresa:** la búsqueda del negocio va por `cliente_id`; sin tablas nuevas.

## 2026-12-23 · Corregidas las fallas de 1274565-23-LE26 y test repetido: 201 de 201 (sin commit ni desplegar)

El dueño dijo «si es una mejora que realmente funcione, realízalas y repite el test». Mismo negocio 1994, copia aislada (borrada), sin IA.
- **Regla: la etapa se cambia por UN solo camino**, `aplicarCambioEtapa` (`negocio-etapa.ts`), sea por selector o por comentario: guarda `postulada_en`, congela, abre la pre-compra y avisa. No volver a hacer un UPDATE de `estado_pipeline` aparte. Al descartar desde un comentario, el comentario queda como motivo.
- **Regla: monto y empresa se pueden cambiar después de postular, pero queda quién y de cuánto a cuánto** (`dato_negocio` en el historial). Líneas ofertadas y compromisos quedan congelados (409).
- **Regla (el dueño dijo «sí, ciérralo»):** ver un negocio ajeno (`ver_otros_negocios`) permite comentar, pero no cambiarle la etapa: eso pide ser el asignado o `editar_otros_negocios`, igual que el selector. La fila «Pasar a etapa» no se muestra a quien no puede. Probado en la ruta con 6 casos; la fila oculta no se miró en pantalla.
- Números: monto, costeo, costo asociado y costo corregido rechazan letras y negativos, y dicen qué ítem. Documentos rechaza .exe y archivos de 0 bytes.
- `auditor_aprobar` entra a Aprobaciones, pero solo ve las opciones del Auditor.
- En celular el costeo muestra los productos (la página se desplaza). Compras dice «Falta el acta» en vez de «Sin costeo».
- **Encontrado al repetir:** el canal de avisos en vivo no se cerraba al salir de la página; por HTTP/1.1, a la séptima carga la pantalla quedaba ~50 s en «Cargando…». Se cierra en `pagehide` (`use-realtime.ts`). En licitank.cl afecta menos porque usa HTTP/2.
**Verificado:** 201 comprobaciones por API y pantalla (1366 y 390 px), tsc y 2.812 pruebas automáticas. La comparación técnica de 2 ítems se simuló (IA cortada). **Sin verificar:** lectura y comparación con IA real; los cambios de Compras en dólares de otra sesión.
**Fechas antiguas (2026-12-23, el dueño dijo «reparalas»; escrito en producción):** `postulada_en` de 1994, 1957, 1891, 1631 y 1555, con la fecha del comentario que las marcó postuladas. **Pendiente:** 598 (3682-7-LE26) no tiene de dónde sacarla. Seguirá pasando con cada una que se postule por comentario hasta desplegar.

## 2026-12-23 · Prueba de uso + QA del módulo Negocio en 1274565-23-LE26 (ya trabajada): 175 de 196 (89 %)

Caso real: negocio 1994, commit 904d297f, copia aislada en Docker (borrada), sin IA. Detalle: `documentos-privados/prueba-negocio-1274565-23-LE26.md` (solo en este PC).
- **Cambiar la etapa desde un comentario** (`comentarios/route.ts`) solo cambia el estado: no guarda `postulada_en`, no congela el costeo, no abre la pre-compra y deja descartar sin motivo. Así se postuló esta licitación; 5 de las 19 postuladas están sin fecha.
- **Una opción elegida que pierde su comparación** (p. ej. al subirle otra ficha) se puede aprobar igual y el Auditor dice «ya cumplen todo» (`solicitarAprobacion` y `listasParaEnviar`).
- Quien tiene `auditor_aprobar` sin `aprobar_comercial` recibe el aviso de Aprobaciones pero no puede entrar.
- Si «Volver a leer» falla, la cotización bien leída queda como «no se pudo leer», sin productos (la opción conserva su precio).
- Postulada: el asistente aún puede cambiar monto, empresa, líneas y compromisos. Monto acepta negativos y letras (queda 0). Se aceptan .exe y archivos vacíos. En celular el costeo no muestra los productos.
**Verificado:** API y pantallas (1366 y 390 px). La comparación técnica de 2 ítems se simuló copiando otra guardada, porque la IA estaba cortada.
**Pendiente:** nada; corregido el mismo día (entrada de arriba).

## 2026-12-23 · Prueba completa del módulo Negocio en 2446-384-LE26: 168 de 191 (88 %); tras corregir la lectura, 177 (93 %); tras corregir el resto, 191

Caso real: 2446-384-LE26 (negocio 2027), en copia local del VPS (`licitank_vps` en el Docker), viabilidad con Kimi K2.6. Detalle: `documentos-privados/prueba-negocio-2446-384-LE26.md` (solo en este PC).
- **Causa principal:** el OCR perdió las especificaciones de pantalón y botas (págs. 5 y 6 del PDF) y el informe igual dice «lectura completa». De ahí: el Auditor los da por «Cumple» con 1 requisito, deja enviar a aprobar un producto SIN ficha, el certificado dice 39 de 39 y ankIA dice que las bases no piden botas sin puntera.
- Presupuesto por canasta puesto en el producto equivocado, y el costeo no alerta si una canasta se pasa (`motor-comercial.ts` solo compara por línea o total). Tope de multa: toma 5 % como 5 días.
- El Auditor acepta cambios por la API después de postular (el costeo y el Checklist sí se bloquean).
- Releer una cotización puede bloquear un producto bueno si la IA escribe distinto la marca. El flete de la cotización no se muestra.
- Menores: falsa alarma por singular/plural en el costeo; «Revisar contra la imagen» no halla las páginas; Excel exportado sin cálculos; el monto ofertado no dice neto o con IVA; etiquetas responde «guardado» sin permiso; la actividad no muestra costeo ni aprobaciones, y da 400 en 5 secciones; en Postulación, bajo «Aprobada» sale quien envió.
- **Corregido el mismo día (sin commit ni desplegar):** las 14 que quedaban, repetidas con 2422-194-LE26 (negocio 1979) y 2446-384-LE26: 191 de 191. Las otras 177 no se repitieron una por una después de estos cambios. Detalle en `costeo.md` y `auditor.md`.
- **Regla:** el monto ofertado es NETO y se compara con el presupuesto neto (dato: 90 de 103 calzan con el costeo neto). La página Postuladas todavía lo compara con el presupuesto con IVA: **pendiente**.
- La actividad registra guardar el costeo y aprobar/rechazar en el Auditor, y acepta todas las secciones. Etiquetas sin permiso: responde 403 con el motivo.
- Multa: el tope escrito en % ya no se lee como días. Los informes guardados conservan el número viejo hasta re-analizar.
**Regla / decisión:** los anexos quedan fuera de esta prueba porque el dueño los está puliendo (2026-12-23).
**Verificado:** 191 comprobaciones por la API y las pantallas (notebook y celular). **Sin verificar:** precios de mercado (falta SERPER), correos, adjudicación real, tiempo del PDF del Auditor en el servidor.
**Corregido el mismo día (sin commit ni desplegar):** la causa principal, el presupuesto por canasta y los productos duplicados al re-analizar (ver `documentos-ocr.md`, `auditor.md` y `costeo.md`). Repetido con K2.6: certificado 58 de 58 reales.
**Pendiente:** las otras 14 fallas (el dueño debe decir por dónde). Z.AI ya tiene saldo, y NO era la causa: GLM-OCR relee las págs. 5 y 6 (por PDF y como imagen) y vuelve a devolver solo la tabla chica de tallas cuando hay una tabla dentro de otra; glm-4.6v sí las lee completas (~US$0,001 por página), aunque se salta tallas y cambia alguna palabra: hay que juntar las dos lecturas.

## 2026-12-23 · Guía del negocio: presupuesto del Auditor y anexos que están en Documentos (el dueño dijo «sí, las dos»; sin commit ni desplegar)

- **Presupuesto:** la guía usa el mismo del Auditor (`presupuestoNeto`): el escrito por línea en el costeo o, si no está completo, el total de la licitación. Solo dice «dentro» si están todos los precios y se oferta todo; si faltan precios o se oferta una parte, lo dice y no suma (`compararPresupuesto`, puro).
- **`presupuestoNeto` ya no arma el Resumen Ejecutivo de Compras:** ese resumen consulta contactos a Mercado Público (3 intentos de 8 s) y abrir el Auditor de los 8 negocios en proceso medidos tardaba ~28 s. Ahora lee solo la base (`presupuestoNetoDeLicitacion`, `informe-viabilidad.ts`). **No volver a llamar el resumen desde pantallas de lectura.**
- **Anexos:** cuenta también el archivo de Documentos propios con el MISMO número o letra de anexo (`anexosEnDocumentos`, `anexos-traer.ts`); nunca por palabras sueltas, y entre «Formato 9» y «ANEXO N° 9» exige además una palabra en común. Se muestra «en Documentos: archivo» y, antes de postular, pide confirmarlos. No los une a la lista: eso sigue siendo «Traer desde Documentos». No reconoce un solo PDF con varios anexos ni archivos sin número.
- `anexos-match.ts`: la «s» de «ANEXOS_…» ya no se lee como «Anexo S».
- **Multiempresa:** informe y documentos se leen por empresa (`leerInformeViabilidad`, `codigoDocsDeNegocio`).
- Verificado: tsc, 2.710 pruebas; emparejador corrido con archivos de producción (6 postuladas o posibles adjudicadas pasan de 3 a 37 anexos reconocidos) y presupuesto calculado a mano en 27 negocios (26 con presupuesto, ninguno lo pasa). **Sin probar:** la ruta nueva contra la base real.

## 2026-12-23 · Barra de carga en los 5 pasos de la guía del negocio (el dueño dijo «sí, a los cuatro»; en producción desde el 23-dic, commit d797446c)

- **Qué cuenta cada barra** (`barrasNegocio`, puro; datos de GET `/api/negocios/[id]/avance`): Cotizar = productos con costo Y cotización · Aprobar = aprobados · Anexos = documentos de la oferta con archivo o aprobados, y no observados · Postular = lista final (productos, presupuesto, anexos, garantía de seriedad si está entre los documentos, cierre).
- **Regla:** lo marcado «No oferto» en el Auditor NO se cuenta (antes sí, y el paso nunca se completaba). Si todo está aprobado pero el Auditor no deja seguir (global con ítems fuera), se muestra su mismo mensaje (`evaluarAvance`).
- Con todos los anexos listos pasa solo al paso 5, aunque la etapa siga en «En proceso». «Marcar como postulada» abre la ventana de siempre (monto y empresa) y también se ofrece si ya cerró, por si la subieron a tiempo.
- Color: rojo si cierra hoy o mañana, ya cerró o el precio pasa el presupuesto; ámbar a 2–3 días. Cada paso se puede pulsar para ver qué lleva.
- El motivo del rechazo solo lo ve quien tiene permiso del Auditor. La firma de cada anexo no queda registrada como dato: no se puede avisar «falta firmar».
- El conteo se refresca con `DATOS_NUEVOS` (`pedir-json.ts`), al volver a la ventana y al cambiar de sección.
- **Multiempresa:** solo datos del negocio (la ruta ya valida empresa y acceso); nada de ICA.
- Verificado: tsc, batería completa de pruebas y el componente real con datos inventados (~1090 y 800 px, claro y oscuro). **Visto en producción (23-dic, solo mirando, ~758 px claro):** los conteos calzan con el Auditor en 9 de 9 negocios comparados y los 5 pasos abren su detalle.
- Lo que se vio con datos reales (presupuesto casi nunca escrito en el costeo; anexos que quedan solo en Documentos) se corrigió en la entrada de arriba.

## 2026-12-22 · No se pasa a «En proceso» sin ver TODA la viabilidad (pedido del dueño; en producción desde el 23-dic)

- **Regla del dueño:** hay que abrir las 6 pestañas de Viabilidad (¿Conviene?, Requisitos, Cómo ganar, Qué cotizar, Plazos y multa, Preparar). «Decidir» se llena como barra de carga (n de 6) y, completa, ofrece ahí mismo «Seguir: pasar a «En proceso»» o «Descartar».
- **Se quitó el paso «Costear»** de la guía: quedan 5 (Decidir, Cotizar, Aprobar, Anexos, Postular). Ponerle costo a los productos se pide dentro de «Cotizar»; el módulo Costeo no cambió.
- Cuenta por PERSONA (quien decide debe haberla visto), en el historial (`actividad_usuario`, secciones `viab_*`; sin migración). Lista única en `viabilidad-pasos.ts`; bloqueo real en `bloqueoEnProceso` (`viabilidad-vista.ts`), usado por el PATCH del negocio y por los comentarios con etapa, que antes se saltaban hasta la exigencia de tener informe.
- Solo al salir de «Asignado»; volver a «En proceso» desde una etapa posterior no lo pide. Informes antiguos (sin v4): basta con abrir Viabilidad. Descartar se puede siempre. Los negocios que ya están en «Asignado» parten en 0 de 6.
- **Ojo:** elegir en el selector una etapa más adelante (Pre-postulación, Visado…) desde «Asignado» no pide la revisión; por decidir con el dueño.
- **Multiempresa:** la exigencia rige solo donde está la viabilidad de ICA (`usaViabilidadDeICA`), igual que antes; otro cliente ve los 5 pasos sin barra.
- Verificado: tsc, 1.421 pruebas y pantalla local con datos inventados (1366 claro y oscuro). Sin probar contra la base real (túnel cerrado).

## 2026-12-17 · Reporte 45: «Asignado» incluye licitaciones cerradas (diagnóstico, sin código)

- Producción: 66 de los negocios en Asignado/En proceso/Pre-postulación ya cerraron (62 de cuentas desactivadas). El pipeline no avanza solo; el cron solo marca el estado de MP.
- Propuesto: etapa calculada «Cerró sin postular» (sin escribir datos). Además: mediana de triage sin redondear, «Perdida» 240 incluye 21 desiertas/revocadas/cerradas, la cuenta free demo entra en las métricas. El dueño aprobó: HECHO en código (etapa «Cerró sin postular», desiertas/revocadas fuera de Perdida, casilla «No contar en las métricas», desactivados plegados, triage redondeado). DESPLEGADO y revisado en producción el 2026-12-17: casilla marcada en free demo (id 36), reporte 45 cerrado. Pendiente: el negocio 732 (4895-21-LE25) sale «Cerró sin postular» pero MP dice que la ganamos; RESUELTO: el 2026-12-17 se pasó a Ganada a pedido del dueño «sin alertas» (UPDATE directo en la BD; no abrió Entrega ni Compras, porque cambiar la etapa desde la pantalla avisa por correo y campana).

## 2026-12-17 · Reasignar a cualquier perfil

- Regla del dueño: quien tiene «Reasignar negocios» (Felipe) reasigna a CUALQUIER perfil, aunque no lo vea en la carga.
- Antes el botón de la ficha y /api/usuarios eran solo de admin pese a la casilla. Corregido (sin commit ni desplegar; sin ver en pantalla).
- El Puente sigue mostrando solo los perfiles visibles (consultado al dueño).


## 2026-12-17 · Jefe de área: ver solo algunos perfiles

- Pedido del dueño: el jefe de los de gestión debe poder filtrar por perfil en la carga de trabajo, sin ver a Asesor ni a Carolina González.
- Hecho: en Administrar usuarios → Permisos, bajo «Ver licitaciones de otros perfiles», lista «Ver solo estos perfiles» (`permisos.perfiles_visibles`, sin migración; vacío = todos; no aplica a rol admin). Filtra Negocios, carga, detalle, dashboard, Postuladas y Puente. La tarjeta de carga y el filtro «Perfiles» ya no son solo de admin.
- No filtra: Descartadas, Analizadas, Historial, chat general, panorama de «Dashboard de administrador» (no darle esos permisos). «Mi equipo» (empresas-cliente) borraría la lista al guardar.
- Desplegado; el 2026-12-17 Felipe Moreno (id 40) quedó en producción con Nicolás Gómez, Eduardo Soriano y Fernanda Alarcon (área Gestion). Al entrar una persona nueva a Gestión hay que marcarla a mano. Tiene además «Ver Descartadas», que muestra las de todos (consultado al dueño).

## 2026-12-10 (4) — Las observadas SÍ pasan por el prefiltro (tsc ok; sin desplegar ni ver en pantalla)
**Pedido del dueño:** «Observadas» debe tener el prefiltro igual que «Licitaciones». Reemplaza lo anterior de que no pasaban.
**Cómo:** se quitó `sqlNoSoloObservada` del cron de prefiltro, de «Actualizar» y de admin; la pestaña muestra sus KPIs y filtros. Las 50 pendientes se pasaron a mano contra producción: 3 PASA, 47 EXCLUIDO. Hasta desplegar, las observadas nuevas no se prefiltran solas.
**Ojo:** al tener decisión PASA, una observada con documentos entra a la viabilidad de oficio (`cron/viabilidad`), como cualquiera del radar.
**3791-108-LP26** (mismo día): devuelta al radar sin negocio, documentos ni viabilidad; copia en `scripts/scratch/respaldo-3791-108-LP26/`.

## 2026-12-10 (3) — Observadas en UN solo lugar, con las mismas herramientas (desplegado el 10-dic, commit 89f356d2)
**Regla del dueño:** las observadas no se mezclan con «Licitaciones» y deben poder hacerse con ellas las mismas cosas (puente, asignar, descartar, filtros, Excel).
**Cómo:** toda licitación de comprador observado (aunque calce palabra clave) va solo en la pestaña «Observadas», que usa el mismo panel que «Licitaciones» con sus propios filtros (sin tipo ni prefiltro) y selector de organismo. El dashboard no las cuenta. Reemplaza lo anterior de que las que calzaban palabra clave salían en ambas.

## 2026-12-10 (2) — Observadas: TODA la Región de Aysén (desplegado el 10-dic, commit 89f356d2)
**Regla del dueño:** no son solo los tres organismos: todo comprador de esa región o provincia (municipios, colegios, salud, etc.) va a «Observadas».
**Cómo:** fila `R:ays` («Resto región Aysén») en `organismos_observados`; se reconoce por la región del caché y, si la licitación aún no está en él, por la unidad de compra (80 % o más de su historial en la región). Se cargaron 56 nuevas (72 observadas en total).
**Pendiente:** ver la primera captura automática del servidor tras el despliegue. Una unidad de compra nueva entra cuando el caché la enriquece.

## 2026-12-10 — Organismos observados: pestaña «Observadas» del radar (desplegado en 0eda9209; migration-223 APLICADA en producción el 2026-12-10 y primera captura hecha: 6 abiertas, 1 ya descartada; falta ver la primera corrida del intake en el servidor)
**Pedido del dueño:** todo lo que publiquen GORE Aysén (7085), Muni Coyhaique (7071) y Muni Aysén (100049) entra al radar con etiqueta, saltándose palabras clave, negativas, prefiltro y filtros de tipo/estado. Pestaña aparte (elegida por él).
**Cómo:** `app/lib/radar-observados.ts` lo corre el intake sobre el listado de abiertas ya descargado y reconoce cada organismo por el prefijo del código (unidad de compra; las nuevas se aprenden solas con la consulta del día). Consultar `CodigoOrganismo` día por día se probó y se descartó: varios segundos por consulta.
**Reglas:** alerta sin palabra clave (`match_fuente=organismo`, una por admin). Si además calza una palabra, aparece también en «Licitaciones». Las solo observadas no cuentan en el radar general ni en el dashboard, no pasan por prefiltro ni viabilidad de oficio, y sí van en el correo/WhatsApp del radar. Borrada a mano no vuelve. Compra Ágil queda fuera.
**Multiempresa:** la lista es por cliente (`organismos_observados`); falta una pantalla para que cada empresa elija los suyos (hoy solo ICA, sembrado en la migración).

## 2026-11-25 — Usuarios desactivados: NO borrarlos (tsc ok; sin ver en navegador; sin desplegar)
**Pregunta del dueño:** hay muchas cuentas que ya no están (desactivadas, no borradas); ¿borrarlas mancha el análisis?
**Hallazgo (BD real, solo lectura):** 14 desactivadas tienen 778 de los 1.649 negocios activos. `negocios.asignado_a` es `ON DELETE CASCADE` (migration-3; también favoritos, alertas, análisis y comentarios): **borrar un usuario borra sus negocios** y el dashboard perdería casi la mitad del historial. Regla: desactivar sí, borrar no.
**Cómo quedó:** el dashboard sigue contando su historial (es real); en «Seguimiento por perfil» llevan la etiqueta «Desactivado» y la tarjeta de usuarios dice «N desactivados (su historial se conserva)».
**Regla del dueño (misma tarde): el dashboard solo muestra datos reales, NUNCA inventados.** Antes, si una consulta fallaba, `q()` devolvía `[]` y la pantalla mostraba un 0 que parecía verdad; ahora el error sube y sale «no se pudo cargar» (`api/dashboard` y `api/dashboard/analitica`). «Últimos accesos» lista solo cuentas activas. Las consultas se corrieron contra la BD real (solo lectura) y todas funcionan: radar 710 activas, 109 sin asignar, 57 con viabilidad, prefiltro 272/63/375, 1.624 negocios activos. La pantalla no tiene cifras fijas ni de ejemplo.
**Decisión:** las cuentas desactivadas NO se borran.
**Pendiente:** si se quiere borrar de verdad, primero reasignar sus negocios a un usuario «Histórico» o cambiar la FK a SET NULL (migración, con OK del dueño).

## 2026-11-25 — Radar y Puente muestran comuna, organismo y presupuesto (tsc ok; SIN probar con datos ni en navegador; migration-206 APLICADA en producción el 2026-11-25; sin desplegar)
**Pedido del dueño:** que cada licitación diga de dónde es (si es de Angol, «Angol») y muestre el presupuesto; el asesor mandó una captura del radar donde casi ninguna fila traía comprador ni monto.
**Causa:** las alertas nacen del listado de Mercado Público, que no trae organismo/región/monto (solo el detalle); `corregirCamposDesdeDetalle` solo corrige la fecha. La comuna (`ComunaUnidad`) no se guardaba en ninguna tabla.
**Cómo quedó:** `app/lib/licitacion-ubicacion.ts` completa organismo, región, monto y comuna desde `licitaciones_cache` en `/api/alertas` y `/api/puente` (solo rellena lo vacío); el caché guarda la comuna aparte y sin romper si falta la columna (`migration-206-licitaciones-comuna.sql`); fila del radar: «Organismo · Comuna» + «Sin presupuesto» si no hay monto; Puente: comuna, región bajo el nombre.
**Ajuste (misma tarde):** en el Puente 4 de 6 códigos NO estaban en el caché (sin organismo ni monto): ahora el GET del puente trae hasta 12 faltantes del detalle de MP y los guarda; sin monto publicado usa el presupuesto neto de las bases (`viabilidad_licitacion.nivel_presupuesto_neto`).
**Pendiente:** desplegar; la comuna solo llega a licitaciones que se vuelvan a enriquecer (las ya cacheadas la traen vacía hasta entonces); las que no están en el caché siguen sin esos datos.

## 2026-11-25 — Buscador sin límites, como Mercado Público (tsc ok; SIN probar en navegador ni con datos; sin desplegar)
**Decisión del dueño:** el buscador tiene que ser igual al de Mercado Público, sin limitaciones; sale del menú lateral (queda la caja «Buscar licitaciones ⌘K» de arriba, que lleva a `/`); todos los filtros deben funcionar. Caso: 2495-17-B226 llegaba por la API y el buscador no la encontraba.
**Causa:** (1) el detector de código exigía letras+2 dígitos y «B226» (privada B2 + año 26) no calzaba; (2) el universo era solo `estado=activas` y los filtros de región, organismo y monto se aplicaban sobre el listado crudo de la API, que no trae esos campos (daban 0 resultados); Cerradas/Adjudicadas no existían.
**Cómo quedó:** `app/lib/busqueda-sin-limites.ts` busca en TODO `licitaciones_cache` con los filtros en SQL (estado, tipo, región, organismo, monto, fecha de cierre y de publicación — inclusive el día final); la API en vivo solo dice qué sigue Publicada (si no responde, se busca solo en el caché). Código completo → API y, si falla, caché; código parcial («2495-17») → LIKE. Por defecto el estado es Publicada (como MP); desmarcarlo busca en todos.
**Pendiente:** probar con datos reales (túnel SSH 3307 cerrado en esta sesión); las abiertas recién publicadas que el caché no tiene solo se encuentran por título y sin filtros de región/organismo/monto; el caché de una licitación cerrada hace días puede traer estado atrasado.

## 2026-11-24 — «Entregas» sale del menú; el acuse de proyecto ganado se queda (tsc ok; visto en navegador; SIN desplegar)
**Decisión del dueño:** el menú «Entregas» (acuse de recibo de proyectos ganados, F.1: tablas `entrega_proyecto`/`entrega_acuse`) casi no se usaba (55 acuses pendientes, más de la mitad de cuentas de prueba) y su resumen ya está en la ficha de Compras. NO es la entrega física al cliente (eso es «Entrega y cierre» en Compras, `compras_entrega`).
**Cómo quedó:** sin ítem ni badge en `AppLayout`; el acuse sigue llegando solo por `EntregaPendienteModal` (bloqueante, ya existía; no hizo falta franja en el Dashboard ni chip en la ficha). La página `/entregas` se conserva porque el modal manda a «Ver el detalle»: ahora se llama «Acuses de recibo de proyectos ganados» y se entra desde el modal o desde el botón «Acuses de recibo» de Ganadas/Perdidas (solo admin) para ver quién falta.
**Pendiente:** limpiar los acuses de cuentas de prueba (Perfil Compras (prueba) 28, Usuario de Prueba 5): escribe en producción, solo con OK del dueño viendo las filas.

## 2026-10-27 — «¿A qué líneas vamos?» salía en licitaciones globales
Caso real: 3712-74-LP26 (negocio 1511). Banner «Esta licitación es por línea (1): falta elegir a cuáles
vamos» en una licitación de adjudicación GLOBAL con una sola línea. El selector miraba solo
`modalidad.tipo` (cómo se COTIZA), que quedó `por_linea`; elegir líneas depende de cómo se ADJUDICA.
Ahora sale solo con `hayLineasQueElegir` (`checklist-comercial.ts`): cotización por línea, 2 o más líneas
ofertables y adjudicación que no sea GLOBAL; o si ya hay una decisión guardada (para no esconder líneas
dejadas fuera). Ruta `api/negocios/[id]/lineas-oferta`.
**Verificado:** test `selector-lineas-oferta.test.mts`; barrido en la BD (solo lectura): el selector sale en
438 negocios y deja de salir en 44 (GLOBAL o una línea), 3712 incluido. Sin ver en navegador.
4697-25-LP26 (GLOBAL con la línea 1 dejada fuera) estaba mal leída: es por línea y la decisión del equipo
es válida (ver viabilidad.md, «Completar cada línea»).

## Decisiones vigentes del dueño

- **`estado_pipeline` usa ids limpios UPPER_SNAKE**; `pipeline.ts` es la fuente de verdad. Nunca
  comparar ni guardar por la etiqueta. Un estado nuevo va SOLO en `ESTADOS_PIPELINE`; los ids
  viejos viven solo en `ALIAS_LEGADO`.
- Admin = superusuario: el radar muestra todo lo de la empresa, no solo sus palabras clave.
- La tarjeta «Licitaciones en radar» del dashboard da el MISMO número que el radar (la cola
  pendiente, no el volumen ya repartido).
- `/analisis-licitacion` cuenta adjudicadas por el acta de MP, no por `estado_pipeline`.
- Aviso de cierre al 65% del plazo (piso 72 h); botón «En proceso» bloqueado sin viabilidad IA:
  nadie trabaja una licitación sin análisis.
- Descarte con motivo obligatorio y apartado Descartadas.
- **Bitácora total**: todo endpoint que modifica algo llama a `registrarActividad` (sin bloquear la
  respuesta). El historial por licitación hace dedupe diario de las acciones de «mirar» y usa hora
  chilena real.
- Varias firmas escaneadas por empresa; `empresas.firma_url` es espejo de la principal.
- Entrega de Proyectos (F.1): el modal de entrega pendiente es bloqueante (la salida es «Acuso
  recibo»). Facturación queda fuera: se hace en Obuma.
- Para agregar una licitación puntual al radar que no calzó ninguna palabra clave hay un script;
  se corre solo si ya se confirmó que falta.
- Entrevistas técnicas para contratar: el dominio del negocio no entra en la evaluación.

## Pendientes conocidos

- PATCH/DELETE de `/api/alertas` solo operan sobre filas propias: un admin no puede marcar/borrar
  una alerta ajena.
- Entrega de Proyectos: destinatario de logística y export a PDF/Word sin decidir.
- Batch de re-análisis del golden set con la función que GUARDA nunca se completó (jul-2026).
- Dashboard: descarte antes de asignar (nivel 0) no se representa; «Posible adjudicado»
  automático fuera de alcance.
- Refresco garantizado de «Destacadas» cada 2 h necesitaría un cron dedicado (decisión del dueño).

## Días al cierre = días de CALENDARIO en hora Chile (29-oct-2026)
- Bug: «Cierra mañana» con fecha impresa «jueves 29» (= hoy). Causa: `Math.ceil`/`Math.round` de ms/24 h (cierre hoy 20:00 visto a las 08:00 → 0,5 → «mañana»).
- Regla: contar SIEMPRE con `diasCalendarioChile()` de `app/lib/tz.ts` (0 = hoy, 1 = mañana); nunca dividir ms por 86400000. Aplicado en getDiasRestantes (licitación/Resumen), ResumenNegocio, FechasNegocio, search-engine, api/search, negocios/page. Sin verificar en navegador.
- Pendiente: fechas de otros módulos (reloj de entrega de Compras ya usa YMD; postuladas usa dayjs del navegador).

## Puente: «Repartir a» solo muestra perfiles que trabajan licitaciones (02-nov-2026)
- Bug: el Puente listaba TODOS los usuarios activos (compras, bodega, etc.). Decisión del dueño: criterio **automático por exclusión**.
- Regla: `recibeLicitaciones()` en `app/lib/puente.ts` deja fuera a rol `externo` y a quien tenga `solo_compras` o `compras_auditor`. Se aplica en `GET /api/puente` (chips) y en `contextoReparto` (simular/repartir), así un id colado no recibe nada.
- Actualización (mismo día): una admin SÍ hace licitaciones → se agregó el permiso explícito `recibe_licitaciones` (selector en /admin/usuarios, también para admins). Si está fijado manda (sí/no); si nunca se tocó vale la exclusión de arriba. Sin verificar en navegador.

## 2026-11-19 — Reasignar responsable no se aplicaba (GestionAside.tsx; tsc sin errores propios, sin ver en navegador)
Causa: el menú `Desplegable` se cerraba con el mousedown sobre una opción del `<Select>` (su lista va en un portal fuera del menú), así que el clic nunca llegaba y no salía ni error. Arreglo: `Desplegable` ignora mousedown dentro de `[role="listbox"]`. Los permisos (solo admin) no cambiaron. Pendiente: probar con un negocio real y desplegar.

## 2026-11-25 — Fila de lista del Radar ordenada (visto en navegador a 1568 px, modo claro; sin ver oscuro ni 800 px)
Las columnas se movían fila a fila (la zona de estados tenía ancho variable) y salía un «0» suelto (`tiene_documentos && …` con 0). Ahora: código | título + «Organismo · Comuna/Región» | monto (w-32) | estados en columna fija de 250 px (viabilidad/prefiltro arriba; Docs/Asignada/Puente abajo) | botones. Sin desplegar.

## Revisión de sincronización (2026-12-17, solo lectura)
- Al día: fichas MP, adjudicaciones, aperturas/ofertas, preguntas, Obuma (07:55), WhatsApp. Cruce etapa vs acta: 0 diferencias. Postuladas sin resultado: MP aún las tiene «Cerrada».
- Pegado: viabilidades con error en vigentes; puente_cola con ~123 PENDIENTE que ya no se reintentan (fuera de la ventana de reintento); documentos_descarga_cola (1.716 de junio) es resto sin uso.
- 2026-12-17: relanzadas las 4 con OK del dueño; 3 terminaron bien. 3842-45-LE26 volvió a superar el tope de 20 min en «analizando_ia» (queda el informe del 15-dic); faltan los logs del VPS.
