# Costeo

Costeo digital del negocio (editor + burbuja flotante) y Excel de costeo (plantilla V3).
Traspasado desde la memoria personal el 2026-10-27; las fechas son de cuando se decidió.

> Historial: `docs/memoria/historial/costeo.md` (no leerlo entero: buscar con grep el código de licitación, negocio o archivo).
> «Sin commit / sin desplegar» vale solo para el día en que se escribió: comprobar con `git log`.

## 2026-12-29 — Una línea de varios productos quedaba con uno solo (564953-95-LP26, en el commit d282ee5e, sin desplegar)
La línea 7 pide 5 productos y el costeo (negocio 1955) tenía solo «Partidor suave». La IA leyó uno y le pegó las fichas de los otros 4; el lector botó la tabla de esa línea en los anexos 5 y 6 por reconocer menos del 20 % de sus filas, y no avisó cuáles faltaban.
- **Regla:** una tabla con el mismo encabezado que la anterior es otra línea del mismo formulario: se copia aunque la IA haya leído una sola fila (`mismoFormulario` en `lista-copiada.ts`).
- **Producción, corregido sin IA a pedido del dueño (12:15):** informe y costeo de 40 a 44 productos (PLC 11, regulador 12, variador 2, sensor 12), cada ficha en su producto; ningún precio, link ni fila anterior cambió. Respaldo `scripts/scratch/respaldo-564953-95-LP26-escritura.json`, script `_v564corrige.mts`.
**Verificado:** 3.043 pruebas, y antes/después sobre 698 informes de la copia local: ninguna otra lista cambia (`_cmp564.mts`).
**Falsa alarma «NO cuadra con Anexo_N6» (mismo día, sin commit ni desplegar):** con las 44 filas buenas el control seguía en rojo. En «Línea | Material | Cantidad | Descripción», `leerCeldas` (`costeo-validacion-fuentes.ts`) leía al revés y tomaba el N° de línea por cantidad. Ahora, si antes de «Cantidad» está la columna del nombre, lee en ese orden: «44 de 44» con los documentos reales. Medido en 183 de 282 costeos de la copia local: ningún otro aviso cambia (`_cmpctl.mts`).
**Pendiente:** desplegar antes de re-analizar esta licitación. «CASIO» en la calculadora sale de una foto referencial de las bases, no es exigencia.

## 2026-12-24 — En el costeo grande las alertas van en una línea, no encima de la planilla (sin commit ni desplegar)
- **Regla del dueño:** la planilla necesita el espacio; las alertas no pueden bajarla ni achicarla. En pantalla completa y burbuja grande, un aviso nuevo se suma a `resumenAvisos` (`CosteoEditorCard.tsx`), nunca como caja en la cabecera.
- Los avisos van en una línea junto a Costo/Precio total: rojo primero y color del más grave. El clic abre el detalle completo flotando sobre la planilla (Esc cierra solo ese panel). Quién más está en el costeo va al lado, en celeste. No se quitó ningún aviso. La tarjeta del panel del negocio no cambió.
- Visto en navegador con 1233623-58-LP26 (base local) a 1906, 1366, 800 y 375 px, claro y oscuro: con la ventana de 1906×857 pasó de 3 filas a la vista a 18.
- El cuadro comparativo de abajo parte abierto, fijo y completo (regla del 27-nov). Desde hoy se puede plegar a mano con «Plegar totales» (pedido del dueño): queda una línea con utilidad, margen y distancia del tope (rojo si se pasa). A 1366×768 la planilla sube de 415 a unos 560 px. No se recuerda entre aperturas.

## 2026-12-24 — El nombre del producto es siempre el del documento (sin commit ni desplegar)
- **Regla del dueño:** el nombre va tal como está escrito en las bases administrativas, técnicas o anexos; el costeo se arma después de la viabilidad comparándolos.
- `nombresDelDocumento` (`lista-copiada.ts`): busca cada nombre en todos los documentos y pone el texto escrito ahí (mismas palabras y orden). Lo que no aparece no se inventa: el informe lo avisa. No aflojar a «parecido»: cambió «Cepillo de pelo» por su descripción.
- La marca tras el nombre va solo si es literal del documento y no está ya en el nombre (`marcaQueAgrega`); antes la IA pegaba «sin marca/modelo de referencia…». Los nombres que el costeo ya tiene con una marca real detrás no se tocan.
- `corregirDesdeViabilidad` corrige el nombre aunque la fila tenga precio, salvo lo escrito a mano (`detalleBase`). Ahora también lo hace el botón «Actualizar», sin IA (`informeConNombres`).
- El control junta un anexo económico por línea cuando la línea está en el nombre del archivo.
**Medido (371 licitaciones de la copia local, 9.171 filas):** nombres iguales al documento 9.012; filas con texto pegado tras el nombre, de 2.327 a 802 (marcas literales). Quedan 159 nombres que no están escritos así en ningún documento: salen avisados (`scripts/scratch/_nombres2.mts`).
**Pendiente:** desplegar y apretar «Actualizar» y «Guardar» en el negocio 2040: simulado con producción, corrige los 2 nombres de la línea 4 y queda 80 de 80 validados.

## 2026-12-24 — El costeo lleva solo los productos (regla del dueño)
- **Regla:** en el costeo van solo los ítems que pide la licitación. El flete se cotiza aparte y los días de entrega no van. Si el equipo necesita cambiar algo del costeo, lo hace a mano: no agregarlo ni reclamarlo como faltante.
- **Aviso «La lectura de la IA y el costeo no coinciden» de 3797-59-LE26 (revisado, sin cambiar nada):** 2 nombres de la línea 4 no están como en las bases (les falta «, de preferencia»; el bicicletero dice «equivalente técnico» y no «similar calidad»). Cantidades bien.
- El control que no juntaba los anexos quedó resuelto (entrada de arriba).

## 2026-12-24 — Una línea entera ya no se pierde si la IA no la lee (3797-59-LE26, sin commit ni desplegar)
El dueño veía 4 líneas y son 5. Un análisis real (copia local, US$0,125) dio 71 productos en 2 líneas: la IA respondió `productos.items: []`, se dio por bueno y el lector de planillas juntó solo los anexos 1 y 5 (la 5 como 2). No se vio el informe de producción (túnel cerrado): el «4» exacto no está confirmado, la falla sí.
- **Regla:** si hay un formulario económico por cada línea de Mercado Público (todas, una vez cada una), la línea que la IA no leyó o numeró mal se copia de su formulario (`formulariosPorLinea` en `lista-copiada.ts`).
- La lista de productos vacía cuenta como mala respuesta y se pide de nuevo con el modelo mayor (`problemasCalidadGrupo`).
- Si va por línea y alguna queda sin productos, el informe lo avisa con su número. En la copia local saldría en 14 de 1.127 informes.
**Verificado:** el mismo análisis repetido con esa respuesta vacía guardada y sin red da 80 productos en 5 líneas (39/3/4/2/32), iguales al informe anterior. Pruebas completas y `tsc`. Un segundo análisis en vivo (US$0,094) dio las mismas 80, todas con ficha, aunque 75 solo repiten el nombre (los anexos no dicen más) y la del barniz (línea 2) trae mezcladas las pinturas; esa vez la IA leyó las 80, así que NO se ha visto con IA real el nuevo pedido tras una lista vacía.
Repetir sin gastar IA: `scripts/scratch/_v3797rep.mts` (la respuesta guardada dura 3 h).
**24-dic, producción (leído, sin escribir):** el re-análisis de las 11:03 se cortó a las 11:09 porque el servidor se reinició (coincide con el despliegue) y quedó el informe de las 09:56, hecho con la versión anterior: 32 productos de la línea 5 en la hoja LINEA2. **No desplegar con un análisis corriendo: se corta y el gasto se pierde.** Corrección en seco sin IA, con los datos reales: 39/3/4/2/32, 32 filas movidas, ningún precio cambiado (`scripts/scratch/_v3797seco.mts`). **Escrita en producción a las 11:16 con el OK del dueño** (informe y costeo del negocio 2040; respaldo `scripts/scratch/respaldo-3797-59-LE26-2026-12-24.json`, script `_v3797corrige.mts`). Falta: marcar la línea 5 en «Líneas a ofertar» si se oferta (quedó 1 y 2, elegidas cuando la 5 estaba dentro de la 2); 79 de 80 productos sin características hasta re-analizar.

## 2026-12-24 — La lista del costeo se copia de la tabla, la IA ya no la reescribe (sin commit ni desplegar)
Aprobado por el dueño («realizalo y vamos haciendo pruebas»). `app/lib/lista-copiada.ts`, conectado en `viabilidad-ia.ts` y en `cv/viabilidad-ia.ts`.
- **Regla:** nombre, cantidad y unidad salen de la fila de la tabla. La lista de la IA solo sirve para reconocer cuál es la tabla, qué columna es cada cosa y a qué línea va cada fila. Si hay tabla no corren los arreglos posteriores; si no la hay, sigue el camino de antes.
- Nada entra ni sale en silencio: el informe dice con nombre qué cantidades cambiaron, qué entró, qué salió por título o repetido y qué queda POR CONFIRMAR (lo leyó la IA y no está en la tabla: se deja en la lista).
- La columna se elige por su contenido, no por el encabezado. Manda el anexo económico; no se copia del convenio que financia ni de consumos históricos (2711-20-LP26).
- Se mantiene la extracción «LÍNEA DE PRODUCTO N°X» cuando la tabla solo nombra cada línea (2410-107-LE26: 3 filas, 36 con accesorios).
**Medido** en la copia local, sin IA, 526 listas de 3 o más productos desde el 1-oct: 366 se copian. Ganan filas que la IA había cortado: 1002588-102 (74 → 168), 1057536-159 (151 → 209), 2467-136 (116 → 194), 937232-89 (127 → 156). Donde hay una fila por línea de Mercado Público, 57 de 68 calzan en todas las cantidades.
**Verificado:** pruebas completas, `tsc` y `lista-copiada.test.mts`. NO se probó un análisis de punta a punta, porque gasta saldo de IA.
**Pendiente:**
- 160 listas sin tabla reconocida; las de PDF digital (3986-67, 1036569-22) necesitan armar las filas por coordenadas (`pdf-texto-por-filas.ts`).
- Los costeos ya guardados no cambian. 3232-54-LE26 (negocio 1526) y 997-48-LE26 (negocio 1647) siguen con cantidades malas en producción: falta el OK del dueño. El segundo no lo resuelve el lector nuevo.
- Comparar con costeos hechos a mano en Excel. Medición: `scripts/scratch/_diag-final.mts` (4 partes en paralelo).

## 2026-12-24 — Diagnóstico: por qué el costeo digital falla donde el manual no (solo lectura, sin cambios de código)
Pedido del dueño. Medido en la copia local del VPS, sin IA, con los informes desde el 1-oct: 339 listas de 8 o más productos; en 232 la lista final la escribió la IA.
Contra los documentos: de las 232, 27 cuadran, 84 difieren y 121 no se pueden comprobar; de las 96 copiadas de una tabla, 47 / 42 / 7. Ojo: el control usa el mismo lector que las tablas y da algunas falsas alarmas; no es una revisión a mano.
- Causa: el documento se aplana a texto, la IA reescribe la lista y al menos 8 pasos de `viabilidad-ia.ts` la reemplazan o corrigen.
- El lector no usa `colspan` (2427-109-LE26 no se lee); el PDF digital de las bases no se arma por filas (3986-67, 1036569-22); 3797-59-LE26 trae un anexo por línea y solo junta 2 de 5.
- Errores guardados: 3232-54-LE26 (negocio 1526) tiene 5 cantidades 10 veces menores (1.500 → 150); 997-48-LE26 (negocio 1647) dice 1.000 y se piden 8; el informe de 3695-41-LE26 tiene 156 cantidades × 100 («17.00» → 1700). El lector actual ya lee bien 3232-54 y 3695-41.
**Resuelto** en la entrada de arriba. Medición: `scripts/scratch/_diag-costeo-origen.mts`.

## 2026-12-23 — El control no da falsas alarmas por plural, y el Excel exportado vuelve completo (2446-384-LE26 y 2422-194-LE26, sin commit ni desplegar)
- **Regla:** el nombre se sigue marcando ante cualquier diferencia con el documento (18-dic). Única salvedad: singular/plural cuando OTRA parte de los documentos lo escribe literal como en el costeo (`conVariantes`: las bases dicen «CASCO PARA MOTORISTA» y el formulario «CASCOS PARA MOTORISTAS»). En 282 costeos reales cambian 4 avisos de 100.
- Lo que leyó la IA no se da por faltante si está en el costeo con igual cantidad y solo cambia el plural o «par de».
- Exportar escribe también los resultados de las fórmulas, así se puede importar sin abrirlo en Excel. Al importar, los productos con el mismo nombre se distinguen por el complemento («Cotizado: …»): en 2422-194 vuelven 216 de 216 precios (antes 211).
- El tope por canasta se compara neto en los tres lugares que recalculan (`lineasConTopeNeto`); dos lo comparaban con IVA y no avisaban.
- «Revisar con la imagen» encuentra las hojas con un producto por página. Sin hojas escaneadas responde que no hace falta (2422-194).
**Verificado:** en la app con la copia del VPS y pruebas `fallas-negocio-2446.test.mts`.

## 2026-12-23 — Re-analizar no duplica productos si cambian el plural y la línea (2446-384-LE26, sin commit ni desplegar)
«PANTALON PARA MOTORISTAS» línea 2 pasó a «PANTALÓN PARA MOTORISTA - Clover ADV» línea 1 y el costeo quedó con 7 productos en vez de 5. Ahora `puntajeReescrito` los une y conserva los precios. Entre líneas distintas exige misma cantidad, nombre de 2 palabras o más, marca que no se contradiga y un solo candidato; si no, no adivina.

## Decisiones vigentes del dueño

- **El precio web se busca en todo el comercio, no solo en las grandes cadenas** (2026-12-22): gana el más
  barato que cumpla las bases y que esté en la Región Metropolitana o despache a Santiago. Antes de usarlo,
  abrir la ficha y revisar: IVA (hay tiendas que publican neto), stock ≥ cantidad pedida y que la ficha cumpla
  (hay madera con «seco» en el nombre y más de 30 % de humedad en la ficha).
- **Se leen TODAS las fuentes y se elige por AUTORIDAD del documento, nunca por cantidad de
  filas** (2026-08-24). El anexo económico manda sobre el listado. Si dos documentos no coinciden
  en el conteo, el informe pasa a REVISION_HUMANA (regla V-15): cuando los papeles se contradicen
  no hay arreglo honesto por código. Nunca inventar productos.
- **Tres ejes separados** (hallazgo de CA, 2026-07-21): a quién se adjudica (global / por línea),
  cómo se cotiza (suma alzada / precios unitarios) y cómo se evalúa. No mezclarlos.
- **Link del producto obligatorio** para guardar un ítem que ya tiene precio (2026-09-04); no se
  exige al esqueleto sin precio.
- El costeo se abre como **burbuja flotante** que sobrevive a toda la app.
- **Margen en cascada** fila → hoja → global (el Excel del asistente lleva margen por fila).
- El precio del checklist comercial se resincroniza con el costeo en cada guardado: el costeo
  manda; aprobar el punto es el único freno.
- **El presupuesto de las licitaciones viene POR LÍNEA y CON IVA**: compararlo contra el costeo
  neto sin dividir por 1,19 regala un 19% de tope.
- `estructura_costeo = 'por_categoria'` solo cuando el parser determinista detectó rubros reales
  en la planilla, nunca por categorías que inventa la IA.
- El cuadro comparativo de totales que el comercial armaba a mano al pie del Excel vive en el
  editor, uno por línea.
- «Regenerar costeo» reusa el informe guardado y no gasta IA; con el filtro de criterios ya no hace
  falta re-analizar para limpiar filas de criterios de evaluación.
- El parser lee cualquier planilla (no solo la V3 propia); antes daba $0 en silencio.
- Exportar Excel usa la misma plantilla V3 que el automático.

## Reglas para trabajar aquí

- Si dicen «el costeo no se guarda», mirar primero la BD (`scripts/scratch/_costeo-guardado.mts`)
  y el GET antes de tocar el PUT: en oct-2026 era la pestaña mostrando una copia vieja (el estado
  vive duplicado en pestaña y burbuja; escuchar el evento `costeo-guardado`).
- Antes de concluir que un arreglo «no funcionó», comparar `viabilidad_licitacion.updated_at` con
  la hora del deploy: hacer commit y push no despliega, falta `deploy.sh` en el VPS.
- El `gold.json` puede traer correcciones viejas que confundían «se evaluará por línea» con
  adjudicación por línea: releerlas con ojo crítico.

## Pendientes conocidos

- Extraer especificaciones desde el link del costeo: bloqueado por decisión del dueño (la ficha
  está en el PDF que linkea la tienda, no en el HTML; haría falta un 4º origen + migración).
- `tipoCosteo` se deriva todavía de `como_se_adjudica`; reconectarlo de forma independiente.
- Negocio 427 (1173418-1-LE26, otro responsable) sin costeo ni decisión de líneas; la línea 3
  (perdida) no tiene hoja — si «Actualizar» trae filas de L3 hay que apagarla.
- Botón «Generar costeo» visible aunque no exista uno previo (sugerido).

## Reglas que salieron de entradas archivadas

La más nueva manda. Si una contradice «Decisiones vigentes» o una entrada de más abajo, mandan esas.

- 2026-11-27 · **Regla (pedido del dueño, pantallas chicas):** en pantalla completa/burbuja grande el cuadro comparativo queda fijo abajo con TODOS sus datos y bloques, solo achicado (dueño: «no me saques cosas, solo que lo achiques»; una primera versión que resumía filas fue rechazada), y la planilla toma todo el alto que sobra (sin mínimo de 65 vh ni scroll del contenedor; reemplaza la entrada de abajo). El aviso «se modificó la cantidad» ya no es cartel rojo arriba: es una etiqueta chica junto a «Costeo · código», con el detalle en el globo y clic al Registro (reemplaza el cartel del 2026-11-25). La tarjeta apilada del panel del negocio no cambió. tsc OK; sin ver en navegador (pide inicio de sesión), sin desplegar.
- 2026-11-25 · **Regla:** si al guardar el costeo (PUT) cambia la `cantidad` de un ítem que ya estaba guardado (se empareja por `id`; agregar/quitar ítems y costos adicionales no cuentan; sin guardado previo no se compara), `avisarCambioDeCantidad` (`costeo-aviso-cantidad.ts`) manda un aviso SOLO por campana a los admin activos de la misma empresa del negocio (menos quien lo hizo; tipo `COSTEO_CANTIDAD_MODIFICADA`) y deja una marca sin destinatario (`COSTEO_CANTIDAD_MARCA`, en `historial_eventos`, fuera del Historial de admin y de las campanas). El editor la lee en el GET (`alertaCantidad`) y muestra arriba un cartel ROJO con quién, día, hora y los ítems (`CosteoEditorCard.tsx`). Se queda hasta el próximo cambio; no es parte del «Registro de cambios».
- 2026-10-28 · **Regla (dueño, 2446-307-LE26):** después de un re-análisis, las filas de cada hoja del costeo quedan en el mismo orden que la lista del informe (que sale del anexo económico, aquí el Formulario N°4 con 44 ítems). Antes, los productos que agregaba el re-análisis quedaban al final. `ordenarComoViabilidad` (`costeo-editor.ts`) se llama en `actualizarCosteosTrasReanalisis` después de fusionar y corregir: solo cambia el orden y el número de ítem. Una fila que no viene del documento (a mano, de Compras, costo adicional) sigue detrás de la fila que hoy tiene antes. El botón «Actualizar» del editor NO ordena (no se pidió). **Verificado:** test nuevo; sobre el costeo desordenado real de 2446-307 (respaldo) deja las 44 filas igual que el anexo; tests 1.624/1.624; tsc. **Pendiente:** desplegar (junto con los arreglos de viabilidad del mismo día).
- 2026-10-28 · **Decisión del dueño (mismo día):** el anexo ECONÓMICO ya no se genera desde el bloque Comercial del Checklist (se hace en Pre-postulación › Anexos a generar). `InformacionComercialSection.tsx` deja solo el botón del anexo técnico.
- 2026-10-28 · **Regla / decisión (dueño, 2026-10-28, a raíz de 3712-74-LP26):** al terminar un (re)análisis, el costeo digital guardado de cada negocio de esa licitación se pone al día solo: agrega productos nuevos y reubica líneas (lo mismo que «Actualizar») y corrige NOMBRE y CANTIDAD de las filas existentes si el documento cambió. Solo se pisa lo que vino del documento y nadie tocó: la fila tiene aún el valor del informe ANTERIOR; las diferencias de forma («&quot;», coma/punto) se corrigen siempre; un detalle complementado a mano (`detalleBase`) cambia solo su parte original. Nunca borra filas ni toca precio, links, SKU, costo real ni recargos; las filas que la viabilidad ya no trae se siguen quitando con «Actualizar». No toca un negocio congelado (postulado), no crea versión y queda en el registro de cambios del editor (`COSTEO_ACTUALIZADO_VIABILIDAD`). El presupuesto de la hoja ya era automático salvo que alguien lo haya escrito a mano (ese manda). Código: `corregirDesdeViabilidad` (`costeo-editor.ts`), `actualizarCosteosTrasReanalisis` (`costeo-editor-reanalisis.ts`), llamado al final de `analizarYGuardarViabilidadIAImpl` (`viabilidad-ia.ts`; la copia `cv/` no toca el costeo). Como cambia `actualizado_at`, una pestaña del editor abierta desde antes recibe el aviso de conflicto al guardar. El cruce de nombres (`mismoProducto`, en `costeo-editor.ts` y su copia de `CosteoEditorCard.tsx`) ahora tolera espacios, signos, «½”» = «1/2"» y hasta 2 letras de errata si los NÚMEROS son iguales («DN 63» ≠ «DN 75»): antes «Actualizar» agregaba copias. Caso 3712-74-LP26 (negocio 1511): el costeo había llegado a 62 filas (23 copias sin precio de «Actualizar»). Re-analizado el 28-oct: el manifiesto ahora sale del anexo editable (.dotx), con los nombres limpios (portátil, demoledor, Clorimetro); costeo aplicado a 39 filas, todas con precio y link, 23 copias quitadas, 16 nombres corregidos (script `scripts/scratch/_3712_aplicar_costeo.mts`, respaldos en el scratchpad de la sesión). Nivel de viabilidad MUY_ALTO.
- 2026-10-27 · **Regla / decisión (dueño, 2026-10-27):** el filtro es solo de vista. Los totales de la hoja y el cuadro comparativo siguen sumando TODAS las filas; no se guarda, no cambia el orden real de los ítems, el anexo ni el Excel exportado, y no marca el costeo como modificado. Se ata a la hoja activa (al cambiar de hoja no aplica). Como en Excel, el filtro es una foto: una fila editada que deja de calzar no se esconde mientras se escribe y una fila agregada se ve al final; «Volver a aplicar» rehace la foto. Cada fila se sigue editando con su índice real en la hoja (`filasVista` guarda `fi`); el número de fila queda el real, en azul con filtro.
- 2026-10-27 · **Regla / decisión (dueño, 2026-10-27):** «Actualizar» avisa las filas que la viabilidad ya no trae y deja quitarlas con confirmación, SOLO las que no tienen precio, link, SKU ni costo real (`filasQueViabilidadYaNoTrae`, copia en `CosteoEditorCard.tsx`; lista en el diálogo vía `lista` de `useConfirm`). Cuenta como «no trae» también la copia de más: cada producto de la viabilidad cubre una sola fila y la trabajada elige primero. Nunca toca costos adicionales, filas de Compras ni filas en blanco. Se quitan en pantalla; quedan al guardar.
- 2026-10-27 · línea). **Decisión (dueño):** la columna es el número de ítem dentro de la hoja (1, 2, 3…, solo lectura, se renumera sola); las líneas de la licitación se ven en las hojas de abajo. `lineaReal` sigue guardada (cruza con el Auditor y reparte hojas) y sale en el tooltip del número; ya no se edita a mano desde la grilla. `CosteoEditorCard.tsx`. **Verificado:** `tsc` limpio; sin ver en navegador.

## 2026-12-22 (mañana) — Costeo con precios web de Santiago (2422-194-LE26, guardado en producción)
- 214 de 237 ítems con precio de tienda (Sodimac, Easy, Construplaza, Casa Musa, Prodalam, Dartel; todos tratados como IVA incluido); 23 «Por cotizar» porque nada en la web cumple. Costo neto $23.483.805 contra presupuesto neto $27.899.160.
- **El 20 % de margen no cabe** a precio de tienda: el máximo es 15,8 % sin contar los 23 que faltan ni el flete. Quedó en 15,2 % para no pasar el presupuesto.
- Links de Sodimac: algunos productos no abren por `/product/<código>/` (mandan a la portada); sirve `/search?Ntt=<código>`.
- **Pendiente:** ficha técnica desde el link (`costeo-ficha-producto.ts`): en Easy, Construplaza, Casa Musa, Prodalam y Dartel sale sin especificaciones aunque la tienda las publica (VTEX: `/api/catalog_system/pub/products/search/<ruta>`; Easy: `__NEXT_DATA__`).

## 2026-12-22 — Costeo con precios web y re-análisis sin duplicados (1274285-66-L126, sin commit ni desplegar)
- Re-analizar la viabilidad agregaba 31 filas repetidas a un costeo ya valorizado (el nombre nuevo traía la medida). `paresPorPosicion` (costeo-editor-fusion.ts) reconoce la misma lista en el mismo orden; solo actúa si calzan TODAS las filas.
- Control: 131 avisos falsos por nombres con medida de la tabla técnica (`conMedidas`) y por m² ≠ m2. Queda «85 de 85».
- Presupuesto repartido por rubro (Ferretería / Jardinería): ese monto ya no se toma como tope de una línea; se muestra una nota con el tope de cada parte.
- Con 8 o más hojas de una sola fila, el costeo abre en «Todas juntas».
- Dato de la prueba: a precio de tienda (IVA incl.) la oferta entra en presupuesto con cerca de 2 % de margen y sin la línea 28; no cumple el mínimo de 20 %. Hace falta precio mayorista.

## 2026-12-21 — Costeo sin IA: misma regla de línea/global e ítems repartidos en varios documentos (sin commit ni desplegar)
- Regla del dueño (28-oct, recordada hoy): 1 línea en Mercado Público = global; con más, deciden las bases. El respaldo sin IA no la usaba (miraba la numeración de la tabla); ahora usa `modalidad-costeo.ts`, con la misma función de la viabilidad. Si no queda claro lo dice en el aviso.
- Los ítems pueden venir repartidos entre bases administrativas, técnicas y anexos: `validarCosteo` ahora suma los documentos chicos que calzan casi enteros (2736-11-LE26: de 36 alarmas falsas a 1 real; en el resto de las 59 locales no cambió nada).
- Sin una tabla clara, la lista que DOS documentos traen igual vale más que Mercado Público (4844-24-LE26: 5 de 5; 545774-22-LE26: 5 en vez de 1). Si otro documento trae productos distintos se avisa, no se agregan solos (3000-17-LE26 trae los mismos con otro nombre y se duplicarían).

## 2026-12-21 — Si la IA falla, el costeo se arma con código (sin commit ni desplegar)
- Pedido del dueño: si la IA no puede y el texto ya está leído, que lo resuelva el código. `costeo-lista-sin-ia.ts`: anexo económico o tabla de las bases (la más larga) → líneas de Mercado Público. Solo cuando el último análisis quedó en error o el informe no trae productos; sin viabilidad corrida sigue sin haber costeo. No se guarda solo y sale con aviso ámbar «Lista armada sin IA».
- Medido contra 25 informes locales (la referencia es el informe de la IA, no una lista revisada a mano): igual en las tablas claras (1274285-66 85/85, 3477-112 58/58, 986278-14 28/28, 1754-65 26/26); malo en 1180747-16 (0 de 13) y 1002588-102 (8 de 74); 7 u 8 sin lista (bases en prosa). Por eso es propuesta por revisar, nunca «verificado».
- Causa de fondo de los costeos malos: no es la lectura, es el armado de la lista (la IA la escribe entera y varias reglas la reemplazan). PENDIENTE: banco de ~10 licitaciones con lista revisada a mano y cruce fila por fila antes de guardar.

## 2026-12-21 — REGLA del dueño: el control del costeo SOLO AVISA, nunca bloquea (sin commit ni desplegar)
- Todo es real: ítems, cantidades y unidades salen de los documentos, solo ítems (nada de rótulos de formularios). El control contra los documentos es una verificación que alerta; no debe impedir exportar ni enviar a aprobar.
- `controlDeCosteo` devuelve `permitido: true` siempre; el `estado` (diferencias / por_confirmar) sigue pintando el aviso rojo/ámbar. El botón «confirmar» pasó a «dejar constancia» (opcional). Exportar Excel ya no se deshabilita.
- Falso aviso 1994: la tabla de integrantes de la UTP (Calidad / Apoderado UTP / Miembro UTP) se leía como productos; ahora son rótulos no-producto. Pendiente (ofrecido, sin respuesta): que el control compare solo contra el anexo económico/bases con columna de cantidad.

## 2026-12-21 — 1994: la matriz de cumplimiento se leía como 4 productos más (sin commit ni desplegar)
- Síntoma: el costeo de 1274565-23-LE26 mostraba 8 filas; las últimas 4 («Sistema de amplificación integrado…», «Configuración acústica…», «Una entrada independiente…», «Mecanismos de fijación…») son requisitos del Anexo 9, no productos. La viabilidad traía bien los 4 reales (anexo económico de 4 ítems).
- Causa: el lector de último recurso (`parsearItemizadoPdf`) leyó la matriz «N° | Requisito | Cumple | Valor | Pág.» con cantidad = n° + 1 (2,3,4,5); con los 4 reales llegó a 8 y pasó el piso. `cantidadEsElCorrelativo` no actuaba por tener menos de 6 filas.
- Arreglo: con 4 o 5 filas, el segmento se descarta si TODAS las cantidades calzan exacto con el correlativo (o correlativo+1). Sin planilla, manda la lectura del modelo (4 ítems). Prueba de regresión en planilla-costeo-parser.test.mts. Falta desplegar y re-analizar el 1994.

## 2026-12-21 — Lista igualada al anexo: la lectura de la IA y sus unidades ya no cuentan (sin commit ni desplegar)
- Tras el 2.º re-análisis el control seguía rojo con 17 avisos «IA»: `p3.lectura_modelo` guardaba la lista cruda del modelo (168 ítems, con las bases técnicas mezcladas) y se comparaba contra el costeo. Ahora, si la lista se igualó al anexo económico (`alineadoAlAnexo`), `lectura_modelo` queda vacía y no se copian las unidades del modelo (`conUnidadDelModelo`); el control compara directo contra el documento. Tercer re-análisis del 1912 (14:44): «Validado: 102 de 102», Exportar Excel habilitado. Cambios en `viabilidad-ia.ts` y `cv/viabilidad-ia.ts`.
- Ojo: el re-análisis cambia de una corrida a otra los «requisitos que pueden dejar fuera» (15, 7, 16 en tres corridas del 1912): la IA no es determinista en esa parte.
- Efecto lateral visto: la decisión de líneas del 1912 (`negocio_lineas_oferta`) quedó con las 8 líneas en «ofertamos» a las 14:36; antes la Línea 1 estaba apagada. Pendiente de confirmar con el dueño si se restaura.

## 2026-12-21 — 1912 re-analizado con el código nuevo: costeo limpio
- Segundo re-análisis (14:29): lista de 102 productos = los 102 del anexo 7; el costeo del editor se regeneró (102 filas) y el control da «Validado: 102 de 102» sin avisos. El «Kit Válvula» partido ya no está (queda el del anexo, entero). Las unidades `servicio` de los 8 «Traslado» se dejaron como estaban por decisión del dueño. Sigue con 1 fila con precio.

## 2026-12-21 — REGLA del dueño: la unidad es solo la que dicen los documentos (sin commit ni desplegar)
- «Las unidades de kg, unidad, saco, rollo siempre tiene que ser lo que piden en las bases; no ponemos lo que queramos; no modificamos nada.» El control YA NO compara la unidad contra la lectura de la IA (en el 1912 daba 37 avisos falsos: la IA infería Saco/Caja/Bolsa/Bidón sin que el anexo traiga unidad); sí contra documentos y contra la imagen del PDF. Al igualar la lista al anexo (`alinearConAnexo`) la unidad queda la del anexo o vacía, nunca la de la IA. Tests actualizados (galón ahora se prueba contra documento).
- PENDIENTE: la unidad que el modelo pone en el manifiesto cuando NO es inferida (costeo-editor.ts:84) no se verifica contra el texto; revisar si alguna licitación trae unidades inventadas por ese camino.

## 2026-12-21 — El costeo toma SOLO la lista del anexo económico (sin commit ni desplegar)
- Pedido del dueño: el costeo a veces trae cosas que no son de la licitación. Causa: la lista sale de la IA, que mezcla las bases técnicas (agrega especificaciones a los nombres, parte un producto en tres, duplica). En 1430525-7-LP26 el parser de planilla leyó la tabla equivocada (8 rubros) y la IA ganó.
- Ahora, en viabilidad (`app/lib/viabilidad-ia.ts` y `cv/viabilidad-ia.ts`), si la lista viene del modelo y el anexo económico se lee con claridad (`listaDelAnexoEconomico`, ≥8 productos) y es la misma lista (≥70 % calza), `alinearConAnexo` deja nombre y cantidad del anexo, conserva línea y datos de la IA, saca lo que no está en el anexo y agrega lo que falta; avisa en «a revisar». Lo que la IA tiene y el anexo escribe tal cual pero el lector no leyó («2 tiras») se queda. Si no es la misma lista, no toca nada.
- Probado en solo lectura con 70 viabilidades de producción: 17 con anexo legible, 6 ya iguales, 8 cambian (2675-169-LE26 le faltaban 9 productos), 3 no se tocan. Aplica a viabilidades NUEVAS: las ya hechas (ej. negocio 1912) siguen con su lista hasta re-analizar.
- Probado en vivo (21-dic, local contra producción): re-análisis del 1912 → lista de 103 productos contra 102 del anexo 7 (antes 105 con 22 nombres/cantidades distintos); el costeo del editor se regeneró con esa lista. Quedaron 2 avisos: la marca tras « - » del anexo («… avellana - Coimsa») se contaba como nombre distinto (ya corregido en el validador) y 1 fila «Kit Válvula…» que la IA partió del producto del anexo (ya corregido en `alinearConAnexo`, pero ese análisis se hizo antes: borrar la fila o re-analizar tras el deploy).
- Límites conocidos: el lector del anexo no entiende unidades como «tiras» o «juegos» en la celda de cantidad; si el nombre del anexo trae código («MOB-01 Silla…») el costeo lo lleva.

## 2026-12-21 — Alerta del control en un modal y falsos «FALTA» del cuadro de rubros (sin commit ni desplegar)
- La alerta roja del control ya no ocupa media pantalla: arriba queda UNA línea con el título y «Ver detalle y confirmar»; la lista de avisos, «Revisar contra la imagen del PDF» y la confirmación con motivo están en un modal (CosteoEditorCard.tsx, `verDetalleControl`).
- 1430525-7-LP26 (negocio 1912) tras re-análisis: 21 «FALTA». 7 eran falsos: el anexo 7 trae al final un cuadro resumen de rubros («2 Materiales eléctricos … 8 Sanitario») y se leía el N° de rubro como cantidad. Ahora `sinNumeracionFinal` (costeo-validacion-fuentes.ts) descarta 5 o más cantidades seguidas de a una al final. Test nuevo.
- Los 14 restantes son REALES: el re-análisis reescribió nombres del costeo con datos de las bases técnicas (agrega «mm», «de 12” y 40 dientes», «de 90 L»…) y no son el nombre del anexo; además «Disco para banco de trabajo» pide 10 y el costeo tiene 3+3+3, y «Automatico diferencial trifasico (15)» está como dos monofásicos (15 y 10). PENDIENTE: decidir si el costeo usa el nombre del anexo (regla del dueño) y corregir esas filas.

## 2026-12-18 — Prueba con 10 licitaciones nuevas: 4 listas malas (PENDIENTE, sin arreglar)
Comparadas a mano contra las bases. Bien: 2410-125-L126, 3017-112-L126, 1057417-293-LE26, 2363-12-L126 (121), 1026727-19-LE26, 1230848-85-L126 (este solo tras relanzar: la primera vez bajó los documentos y no los leyó ni registró fallo). Mal:
- 1274285-66-L126: 71 de 78 sin cantidad (venían como «60 Mts.», «2 Tiras»); 78 filas contra 80 del lector por código, que sí traía las cantidades.
- 1057489-392-LE26: CE322A dos veces y falta CF413A MAGENTA (mismo total, 78, y conteo_cruzado «cuadra»). El lector por código estaba bien; el validador sí lo detecta.
- 1093303-7-LE26: 9 de 17 cantidades en 1 (la demanda anual dice 2 a 10). El validador no lee ninguna tabla y no avisa.
- 4469-279-L126: 6 filas, las bases tienen 5 (pantalla repetida, sin cantidad).
Siguiente: en viabilidad, preferir la lista del lector por código cuando difiere de la IA, aunque tengan el mismo número de filas.

## 2026-12-18 — Anexo de reparto por colegio metía productos falsos (1414396-34-LE26, sin commit ni desplegar)
Las bases piden 6 productos ×79; la viabilidad daba 22 filas (colegios y direcciones como productos) y el control decía «cuadra» porque leía la misma tabla. Ahora, si la lista ya se leyó, las tablas con RBD / Unidad educativa / Establecimiento se saltan. Re-analizada en la app: 6 de 6 cuadran. Comparado en 214 licitaciones: ninguna otra cambia. Sigue: el control da «cuadra» si lee las mismas filas que el costeo, aunque estén mal.

## 2026-12-18 — Regla del dueño: nombre, unidad y cantidad del costeo siempre correctos (sin commit ni desplegar)
Hecho: galón y sus escrituras (gal, gln, galones), «uni» y plurales cuentan como la misma unidad; «GL» ya no pasa por «unidad» en la lectura por IA ni por imagen; la tabla de las bases lee «20 galones». El dueño pidió endurecer el nombre: ahora cualquier diferencia con el documento se marca «NOMBRE:» y bloquea exportar/aprobar hasta corregir o confirmar (se perdonan mayúsculas, tildes, puntuación, rubro antepuesto y lo que va tras « - »). En 86 costeos: 22 nombres marcados de 1768 filas y 3 pasan de cuadra a diferencias. Pendiente: 48 de 86 costeos no se pueden verificar contra documentos (quedan bloqueados para exportar y aprobar hasta que alguien confirme); Compras no se bloquea.

## 2026-12-18 — Revisión en producción (solo lectura) de cantidades en 86 costeos abiertos
No apareció el patrón de «1.000 → 1». El dueño confirmó que estos tres ya los conocían: están bien y no hay nada pendiente. 2446-240 (línea 2: costeo 1, bases y adjudicación 2), 2736-44 (zinc acanalado 3,66: costeo 50, bases 200) y 1278-28 (costeo 94 = bases; adjudicación y OC por 106).

## 2026-12-18 — Prueba de principio a fin del llenado del costeo y arreglos (sin commit ni desplegar)

Pedido del dueño: que las filas no fallen al llenar. Arreglado: (1) cantidad «1.000» se guardaba como **1**; (2) la rueda del ratón cambiaba la cantidad; (3) al insertar dígitos en medio de un monto el cursor saltaba al final; (4) Tab abría el aviso de fórmula (ahora salta «Costo total» y «Precio venta»); (5) Separar/Unir de la pantalla perdía el margen de la hoja (ahora hay una sola copia en `costeo-editor-fusion.ts`); (6) Unir borraba las hojas no ofertadas sin preguntar; (7) «Agregar fila» no hacía nada tras unir; (8) vaciar el margen de arriba lo dejaba en 0 %; (9) filas manuales en rojo desde la 2.ª letra; (10) link sin «https://» abría una página de la app; (11) costo adicional pedía link y su casilla desaparecía al corregirla; (12) borrar/foto por posición → por `id`. Números en `app/lib/costeo-numeros.ts`; las casillas numéricas son de texto a propósito: no volver a `type="number"`.

Probado contra Docker local: 420 operaciones con teclado real y 3 guardados sin diferencias, dos usuarios a la vez, Compras, filtros, exportar/importar; 50.000 mezclas al azar. 2.609 de 2.611 pruebas (las 2 que fallan son las de radar y factura-xml, ya conocidas). Para probar sin tocar el VPS con el dev del dueño arriba: copiar el proyecto a una carpeta temporal y levantar otro `next dev --webpack` con `DB_PORT=3308` por variables de entorno (entrar por 127.0.0.1 con `allowedDevOrigins`).

**Pendiente:** costeos ya guardados pueden tener cantidades mal por (1) o (2) (sin revisar en producción); reimportar un Excel exportado sin abrirlo antes en Excel trae links pero no precios (fórmulas sin resultado); foto de ítem y ficha desde link sin probar (R2 apagado).

## 2026-12-18 — Segunda lectura del costeo sobre la imagen del PDF (pedida y aprobada; sin commit ni desplegar)

Botón «Revisar contra la imagen del PDF» en el aviso del costeo (`costeo-lectura-imagen.ts`, Kimi): mira solo páginas escaneadas cuyo texto trae productos del costeo (máx. 8), guarda la lectura en `historial_eventos` (COSTEO_LECTURA_IMAGEN) y solo AVISA; nunca cambia filas. Manual, no automática. 3477-112: 4 páginas, ~US$0,02, ~35 s. Falsas alarmas vistas y corregidas: inventó «POLIETILENO» en una fila cortada (ahora se le pide [ilegible]) y el OCR de ttr lee «¾» como «3%» (ya cruza). Probado con datos reales y pruebas; **la pantalla no se ha visto**. Multiempresa: documentos filtrados por cliente; la cuenta de IA es la de `.env`. Probado con un solo documento.

## 2026-12-18 — Fracciones mal leídas («GRAVILLA ¾» → «%»): aviso nuevo en el control (sin commit ni desplegar)

3477-112: el OCR del PDF escaneado leyó ¾ como % en gravilla y clavo terrano; el control cruza contra ese mismo texto, así que no podía verlo. Ahora un «%» sin número delante sale como «REVISA» (bloquea exportar hasta corregir o confirmar) y la fila corregida (¾ o 3/4) sigue cruzando. Las 58 filas se compararon contra la imagen del PDF: solo esas dos; los nombres ya los había corregido Alexis. **Límite:** otros errores de OCR que no dejen rastro solo se ven mirando la imagen (segunda lectura con visión: ofrecida, sin decidir). Pruebas: 2 fallos en el total (guardia del radar, factura-xml), de otros módulos.

## 2026-12-18 — 3477-112-LE26 (negocio 1957): unidades corregidas a mano en producción

El costeo salía todo en «UN» porque su informe es del 17-dic 16:27, anterior al arreglo del lector de unidades (ya desplegado, commit 17b64730). Con pedido del dueño se cambiaron solo las unidades de 32 filas (BOLSA, TINETA(4GL), GL, LT, CAJA, KG, M3, GALON), según la columna FORMATO de las bases; precios y cantidades intactos. **Pendiente:** otros costeos creados antes de ese despliegue pueden tener el mismo problema (sin revisar).

## 2026-12-17 — Dos personas en el mismo costeo: se ve quién está y ya no se rechaza el guardado

**Reporte:** asistente llenó valores y links un buen rato y no pudo guardar («copia vieja»): otra persona había guardado entremedio.

**Hecho (en los commits d91dc550 y 8c11d631 del dueño; despliegue sin confirmar):** (1) aviso «N personas en este costeo» (latido cada 15 s, `costeo-presencia.ts`, en memoria; ruta `costeo-editor/presencia`); sin cambios propios, la pantalla trae sola lo que guardó otro. (2) Al guardar se juntan los dos trabajos casilla por casilla (`costeo-editor-mezcla.ts`: base / mío / otro); si ambos cambiaron la misma casilla queda el último en guardar y se le avisa con el valor del otro. Guardados en cola por negocio. Probado en pantalla contra Docker local con dos usuarios; 132 tests de costeo.

**Límite:** una pantalla abierta antes del despliegue sigue recibiendo «copia vieja» (no manda `base`): abrir el costeo en otra pestaña y traspasar lo escrito antes de recargar.

## 2026-12-17 — Arreglado: rubro delante del nombre (sin commit ni desplegar)

El costeo de 1844 nombraba «MOBILIARIO: …» y el control no cruzaba nada (0/30, sin validar). `validarCosteo` prueba además el nombre sin el rubro, si lo comparten 3 filas o más. De 36 costeos con cierre desde 01-11 solo cambia 1844: diferencias 28/30, mesa de centro 2 contra 1, y «comedor mesa Eames» sin las «4 sillas blancas» en el nombre.

## 2026-12-17 — Revisión tras desplegar (d5d967fc): 10 costeos abiertos

Verificados: 1927, 1945, 1775, 1986. Por confirmar, comparados a mano: 1961, 1962, 1932, 1926 bien; **1844** tiene «mesa de centro» en 2 y las bases/anexo piden 1. Diferencias: **1912** (bases contra Anexo 7: diferencial monofásico 25A×15 + 32A×10 contra «trifásico»×15; discos de banco 3+3+3 contra 10; «aceite de cadena 10 L» extra en el anexo). Nada se corrigió en producción.

## 2026-12-17 — Arreglado: planillas y unidades (hallazgos de la medición; sin commit ni desplegar)

Lector (`planilla-costeo-parser.ts`): «producto ofertado» ya no es la columna de descripción; «FORMATO»/«U.M.» es la unidad; hojas «LÍNEA N» que parten en 1 son líneas aunque la segunda sea corta; `conUnidadDelModelo` (los dos motores) conserva la unidad de la IA si el lector no la trae. Control (`costeo-validacion-fuentes.ts`): la columna ÍTEM solo es nombre si no hay otra, lee «Implemento», celdas CSV de varias líneas. Comprobado en Docker: 1754 re-analizado = 26/26 cantidades y unidades bien (Post-it 80), 2 líneas; 3477 58/58 con unidades; 2929 cuadra 3/3. En 21 costeos abiertos el control da lo mismo que antes; banco 16/16. Queda: 1754 sale en rojo por 4 lecturas malas de la IA (hay que confirmarlo a mano); 3477 marca 2 faltantes falsos (gravilla/clavo «3/4»); la prensa de 2743 sigue en 1 sin aviso cuando las bases la dejan en blanco. Motor de empresas-cliente (cv) sin probar.

## 2026-12-17 — Medición con 5 licitaciones nuevas, en Docker (VPS solo lectura)

Lista sacada a mano de las bases antes de analizar (2929-27-LE26, 3477-112-LE26, 1754-65-LE26, 2743-55-LE26, 3986-60-LP26). 103 líneas reales = 103 del costeo (0 faltan, 0 sobran). Cantidad mala: 1 (1754 Post-it 80 → 1: la IA corrió formato/cantidad una fila; el Excel del anexo tenía 80). Cantidad supuesta: prensa de 2743 (las bases la dejan en blanco, el costeo puso 1 sin avisar). Unidad mala: 35 (32 en 3477: el lector de tablas reemplaza la lista de la IA y pierde la unidad, queda «UN»; 3 en 1754). Control: 0 verificados, 4 sin validar, 1 diferencias (falsa en las 2 «faltan»: gravilla/clavo terrano, el texto del decreto pierde el «3/4»). Ninguno saldría exportado sin que alguien lo confirme. Causas vistas en el código: `leerColumnas` toma la columna «ITEM» como nombre en planillas con «DETALLE DEL PRODUCTO» y no reconoce el encabezado «Implemento». Gasto IA ≈ US$0,15. SIN arreglar. 5 es una muestra chica.

## 2026-12-17 — Etapa 2: cita de las bases por línea (sin commit ni desplegar)

Panel «De dónde sale cada cantidad» en el costeo (`CitasCantidad.tsx`, reutiliza el visor de la viabilidad). La cita solo vale si dice la misma cantidad que el costeo; «sin cita» avisa pero no bloquea por sí solo. Probado con datos reales (1945: 88/88, 1775: 208/208, 1912: 88/104); pantalla y visor SIN ver (piden sesión). Falta etapa 4 (barrido diario).

## 2026-12-17 — Etapas 1 y 3 del plan de cantidades exactas (sin commit ni desplegar)

Etapa 1: el control del costeo lee «1000 mt.» en tablas y cruza además con la lectura original de la IA (`lectura_modelo` en el informe; informes viejos usan `manifiesto_productos`, que a veces es copia del lector de código, así que ahí no es independiente). La IA solo objeta, nunca verifica. En 10 negocios abiertos con costeo: 0 objeciones. Etapa 3: `scripts/banco-costeos/correr.mts` (16 casos, 416 ítems; solo 633-90-LP26 revisado a mano). Correrlo antes y después de tocar el lector. Falta: revisar a mano los otros 15, ver la tarjeta en pantalla, etapas 2 y 4.

## 2026-12-17 — Plan propuesto para cantidades e ítems exactos (sin aprobar)

Regla del dueño: costeos sin errores de cantidad ni de ítems. Hallazgo (leyendo el código): la validación (`costeo-validacion-fuentes.ts`) usa el mismo `parsearPlanillaCosteo` que puede haber errado, y `leerColumnas` salta las celdas «1000 mt.». Etapas propuestas: 1) reforzar el control (lecturas independientes, discrepancia bloquea, incluir la viabilidad); 2) cita literal por línea; 3) banco de licitaciones revisadas a mano; 4) barrido diario de negocios abiertos.

## 2026-12-17 — Arreglado: cantidad «1000 mt.» leída como 100 (633-90-LP26, negocio 1927)

En `planilla-costeo-parser.ts` (~línea 1357) la expresión de la celda CANT toma solo 3 dígitos si el número viene sin punto de miles: «1000 mt.» → 100 + «0 mt.», «1500» → 150. Reproducido con el lector real sobre las bases. La viabilidad IA tenía 1000. ARREGLADO el mismo día con prueba (sin commit ni desplegar). Comparado antiguo vs nuevo en 78 negocios abiertos: cambian 1927 (cable 100 → 1000; el costeo ya decía 1000) y 1979 (2422-194-LE26, descartada: 125 → 1250 y 138 → 1380). No se revisaron licitaciones cerradas.

## 2026-12-17 — Medición de 30 licitaciones (copia Docker, producción solo lectura)
- 27 se pudieron juzgar: **17 sin errores de líneas, cantidades ni unidades (63 %)**. La meta es > 90 %.
- Con error: 5196-12 (29 de 46 líneas), 3000-17 (31 de 38), 2713-60 (78 donde hay 39), 3565-51 (3 repetidas), 4236-19 (una repetida en vez de clavos 2 1/2"), 2793-117 (2 filas basura de los criterios de evaluación, **salió en verde**), 1057509-299 (faltan 2), 5282-26 (el informe no se guardó), 377-53 (1 línea de más, sin confirmar), 2755-28 (unidades caja/m → UN).
- Sin juzgar: 1110404-295 (anexos contradictorios), 3328-64 y 4474-7 (sin lista en texto legible).
- Pendiente: diagnosticar las causas (líneas repetidas y líneas perdidas son lo más repetido) y medir de nuevo con licitaciones nuevas.
- Límite del método: comparación automática por nombre contra listas sacadas a mano de los textos; las diferencias de líneas no se revisaron todas una por una; no se revisaron los nombres recortados.

## 2026-12-16 — REGLA: un costeo nunca puede tener errores sin que se vea
**Dueño:** ni productos de menos ni de más; un costeo malo hace que el trabajador cotice mal.
**Hecho (código, sin commit ni desplegar):** (1) `viabilidad-v4/tandas.ts`: con 10+ líneas de MP la lista de productos se pide en tandas (máx. 6) para que no se corte; (2) `costeo-integridad.ts` + aviso arriba del costeo («COSTEO INCOMPLETO» en rojo / «Revisa» en ámbar): líneas de MP sin productos, lista cortada o menos filas que lo declarado, sin cantidad, repetidas. No bloquea guardar ni exportar. Pantalla sin ver (pide login). La copia `app/lib/cv/viabilidad-ia.ts` (empresas-cliente) no tiene las tandas.
**Validación automática contra bases y anexo (hecha, sin desplegar, pantalla sin ver):** `costeo-validacion-fuentes.ts` lee producto+cantidad de los documentos sin IA (tablas de Word, fichas «(590 unidades)», planillas; nunca Excel de costeo) y `costeo-validacion.ts` cruza: verde «Validado N de N», rojo (falta / cantidad / no está en el documento) o gris «Sin validar». En 80 costeos vivos: 13 cuadran, 6 con diferencias, **61 sin validar** (formatos aún no leídos). Diferencias para revisar: 1078177-35 (IVA, GARANTIA cargados como productos), 2378-117, 2675-154, 3328-82, 3489-29, 3573-45 (alguna puede ser del lector).
**Prueba de lectura con IA (16-dic, 5 costeos sin validar, glm-4.7-flashx, solo scratch, nada en el sistema):** barata (2–38 mil tokens de entrada por costeo, centavos de dólar) pero NO confiable: ninguno quedó validado; 3017-105 y 3510-26 dan «diferencias» falsas (nombres reescritos en el costeo, dos documentos con nombres distintos). No ponerla así. Se vio que hay tablas HTML (OCR, cantidad ANTES del nombre) y CSV (anexo de 1548962-3) que el lector fijo no lee: ese es el siguiente paso, sin costo.
**Estados y bloqueo (16-dic, pedido del dueño; sin desplegar, pantalla sin ver):** verificado / confirmado / diferencias / por confirmar (`costeo-validacion.ts` controlDeCosteo, `costeo-control.ts`). Sin verificar ni confirmar NO se exporta el Excel ni se pasa a aprobación en el Auditor. Confirmar = una persona con costeo_editor («Lo comparé con las bases»), con motivo si hay diferencias; queda en historial_eventos (COSTEO_CONFIRMADO) y se anula si cambian productos, cantidades, unidades, líneas o documentos. La validación usa TODOS los documentos: cantidad, unidad (solo donde el lector la saca) y contradicciones entre documentos (1171317-108: cemento 104 vs 1040). 33 costeos con cierre desde 01-12: 7 verificados, 24 por confirmar, 2 diferencias. Falta: más formatos de tabla, topes de precio, generar el costeo desde la tabla.
**Más formatos de tabla (16-dic):** lector por columnas (HTML de escaneados, «|», CSV), «CANT · UNIDAD · DETALLE», tabla repetida no suma productos. Sobre todos los costeos activos: verificados 38→44, por confirmar 180→166, diferencias 39→46; con cierre desde 01-12: 8 verificados, 23 por confirmar, 3 diferencias. Rinde poco: lo que queda es sobre todo texto suelto de PDF; el cambio de fondo sigue siendo generar el costeo desde la tabla. Hallazgo real: 3232-54 (descartada) tiene 5 cantidades distintas al anexo (150 por 1.500).
**Pendiente de decisión del dueño:** generar el costeo copiando la tabla del Word/Excel original, no la redacción de la IA. Diseño en `docs/diseno-costeo-desde-tabla.md` (sin código; parte midiendo 30 licitaciones).
**1002584 (negocio 1775) CORREGIDO y verificado:** 208 productos en 21 líneas, cruzado contra el Anexo 7 (códigos EQP-L01..L11 = líneas 1–11, EQU-L01..L10 = líneas 12–21): 0 faltan, 0 sobran, 0 cantidades distintas. L5 = 4 kits (reemplazan 105 componentes). Queda aviso ámbar «208 de 213» (conteo declarado por las tandas, poco fiable).
**Aprendido:** una tanda puede contestar a medias sin cortarse (L1–L7 trajo solo L1 y L2) → ahora una línea sin productos en la tanda repite con modelo mayor; el re-análisis ya no borra solo una línea entera que no vino; ítems sin línea no se triplican.
**Siguiente paso propuesto:** cruzar automáticamente todo costeo contra el anexo económico de las bases (es la fuente que no depende de la IA).
**Barrido de 79 costeos vivos:** en rojo 1002584 y 1002588-102-LP26 (POSTULADA: faltan 46 de 91 líneas); 15 más piden revisar.

## 2026-12-15 (2) — 1002584-15-LR26 (negocio 1775, cierra 17-dic 17:00): costeo con 5 de 21 líneas (revisión, sin cambios en datos ni código)
**Pedido del dueño:** revisar qué se hizo mal, si afecta a otras y cómo evitarlo.
**Hallazgo:** el costeo (versión 1, Carolina, 15-dic, sin precios) tiene 5 hojas y 78 ítems; las bases tienen 21 líneas y 242 productos. La viabilidad del 18-nov salió con la respuesta de la IA cortada y reparada (V-18 error, `_json_reparado`) y solo quedaron las líneas L1–L5 en `manifiesto_productos` (L6–L21 = instrumentos, artes, deporte, computación, etc.; presupuesto total $414M con IVA, excluyente por línea). El aviso rojo «Faltan N ítems» NO sonó porque `itemsEsperadosDelInforme` compara contra el manifiesto ya cortado (78), no contra lo que el informe declara (`productos.total_items` 242, `conteo_cruzado.api_lineas` 21).
**Otras:** vigentes con el mismo patrón: 1002588-102-LP26 (POSTULADA: declarado 247, lista 74, 7 filas en el costeo, V-18; ya enviada, ver qué se ofertó), 1548962-3-LE26 (38 declarados, 30; ya anotado) y 3510-26-LP26 (24 vs 22). El resto del barrido son negocios cerrados.
**Re-análisis hecho (dueño dijo «sí», 15-dic, ~US$0,56, 18 min):** la IA vuelve a cortar el grupo «productos» (tope de 48.000 tokens de salida, `finish=length`, 208 productos): quedó 155 de 208 (L1–L13 y 2 de L14; faltan L15–L21). El costeo se actualizó solo (14 hojas, 155 ítems, sin precios que perder; L5 bajó de 47 a 4 filas = los 4 kits, las piezas sueltas eran de la Física). Hubo otra corrida a las 19:52 (no mía). **Causa raíz:** lista de productos en una sola llamada; falta partirla en tandas por líneas (L1–7, L8–14, L15–21) en `viabilidad-ia.ts` (propuesto, sin hacer).
**Pendiente (esperando OK del dueño):** ~~re-analizar la viabilidad de 1775~~ (hecho, incompleto) y «Actualizar» el costeo (agrega líneas, no toca precios); arreglar el aviso para comparar contra lo declarado y las líneas de la API; bloquear el primer guardado cuando hay V-18/V-21.

## 2026-12-15 — 1171317-108-LE26 (negocio 1931): costeo en hojas A y B + pestaña «Todas juntas»
**Pedido del dueño:** costeo con los productos del presupuesto A y del B separados y rotulados, y poder ver A y B juntos (mejora).
**Causa de lo mal pescado:** las bases traen dos presupuestos con productos repetidos y cantidades distintas. Al re-analizar, `corregirDesdeViabilidad` tomaba siempre la primera copia del mismo nombre en la misma línea y le pisaba a 5 filas de B el nombre y la cantidad de A (perfil 8 mm 150 en vez de 218, madera verde 15 en vez de 485, disco 10/25, anticorrosivo 15/35, diluyente 15/35). Reproducido en test. Además 4 rótulos («B) PRESUPUESTO…», «DESCRIPCION», «PRESUPUESTO TOTAL (A + B)», firma) entraron como productos.
**Hecho (código, sin commit ni desplegar):** `mismoProductoEnSuLinea` elige la copia con la misma cantidad; `separarPorSecciones`/`seccionesDelCosteo` en `costeo-editor-fusion.ts` (corta por rótulos «B) …», lo anterior es la A); en `CosteoEditorCard.tsx` aviso «Separar por sección» y pestaña «Todas juntas» (rótulo por hoja, total y cuadro de todas contra el presupuesto de la licitación, solo lectura; sin agregar filas en esa vista). 29 tests nuevos/existentes de fusión y 107 de costeo pasan; `tsc` sin errores propios. **Pantalla sin ver** (pide login).
**Hecho (producción, con pedido del dueño):** `scripts/scratch/_1171317-separar-ab.mts --aplicar`: hojas «A · Cancha de rugby» (15) y «B · Sede social Lomas de Oriente 1» (23), 5 filas corregidas con las cantidades de las bases, 3 rótulos quitados, modalidad por_categoria. Sin precios.
**Corregido después (mismo día, sin commit ni desplegar):** (1) `viabilidad.ts` ya no toma por neto un monto con «impuestos incluidos» (antes solo veía «IVA incluido») y rotula `presupuesto_display` «con IVA (neto …)». El cuadro del costeo NO estaba mal: lee el informe v3 (neto $18.067.227); lo que mostraba «$21.500.000 neto» era el bloque antiguo. (2) `esFilaNoProducto` descarta «DESCRIPCION», «PRESUPUESTO TOTAL…» y la firma; los rótulos «A)/B) PRESUPUESTO…» se dejan a propósito (sirven de corte para «Separar por sección») y `itemsEsperadosDelInforme` no los cuenta (si no, el aviso «Faltan N ítems» sonaba de más). Datos de 1931 corregidos en producción sin IA (`scripts/scratch/_1171317-corregir-viabilidad.mts`): presupuesto 18.067.227 neto, manifiesto 42 → 39. Tests: 108 de costeo y 291 de viabilidad/planilla pasan.
**Topes por hoja cargados (producción, `scripts/scratch/_1171317-topes-ab.mts`):** A $5.671.238 y B $15.828.762 con IVA (neto $4.765.746 y $13.301.481; suman el neto del informe, $18.067.227); cada cuadro compara contra el suyo.
**Pendiente:** los puntos del presupuesto (14) de la viabilidad antigua no se recalcularon (haría falta re-analizar); la lista antigua `desglose.lineas.items` de 1931 conserva rótulos (el costeo no la usa). En «Todas juntas», los filtros de columna usan el margen general (distinto solo si una hoja tiene margen propio).

## 2026-12-14 (3) — El margen de arriba es el real de la hoja, no el «margen base»
**Pedido del dueño (2908-16-LE26, negocio 729):** en la Línea 2 arriba decía 21,9 y la tabla y el cuadro 30,6.
**Hecho:** la cabecera muestra el mismo margen del cuadro (con los ítems de margen propio incluidos); se quitaron «Margen base» y el aviso duplicado de arriba. «Aplicar a todas» copia ese número y pregunta si también van los ítems con margen propio. Probado en pantalla sin guardar (30,6 arriba y abajo).

## 2026-12-14 (2) — Un solo número de margen y escribirlo deja el costeo cuadrado
**Pedido del dueño:** arriba decía 47,69 (recargo) y abajo 32,3 (margen): se confunde y cuesta cuadrar.
**Hecho:** en el costeo ya no se muestra el recargo s/costo; cabecera, columna y cuadro dicen el mismo margen s/venta (1 decimal). Al escribirlo, si hay ítems con margen propio pregunta «Aplicar a todos / Dejar el propio». Arreglado: entrar y salir del campo de arriba sin escribir dejaba el margen en 0; el registro habla de margen. Probado en pantalla sin guardar; 104 tests. **Pendiente:** commit y desplegar (licitank.cl sigue con la versión anterior).
**2495-17-B226 (negocio 996):** guardado en $107.980.000 neto (tractor $62.059.582).

## 2026-12-14 — Margen sobre la venta y precio de venta a mano (solo administradores)
**Pedido del dueño (con 2495-17-B226, negocio 996):** lo que se escribe como margen es el margen **sobre la venta** (25 = 25 % s/venta, no recargo s/costo). El precio unitario de venta se escribe a mano, solo admin, y se rellenan solos Valor c/IVA, costo unitario, costo total y totales.
**Hecho:** cabecera y columna «% margen» leen y muestran margen s/venta (lo guardado sigue siendo recargo; «x2,1» sigue sirviendo). Precio escrito: se mantiene el margen de la fila y se despeja el Valor c/IVA (reemplaza el costo que hubiera). Antes era al revés (cambiaba el margen). El bloqueo a no-admin es de pantalla. «Recargo inicial» de Mi empresa sigue sobre el costo. 104/104 tests de costeo, `tsc` limpio. El precio escrito deja el Valor c/IVA en pesos enteros cuando cuadra (`truncarPrecio` evita perder 1 peso por coma flotante).
**Probado en pantalla** (local contra la BD real, sin guardar): margen 25 y precio $12.000.000 → costo $9.000.000, c/IVA $10.710.000. **Pendiente:** desplegar y commit; sin probar con usuario no-admin.

## 2026-12-11 (2) — 727202-72-LP26 (negocio 1356, adjudicada): faltaban 5 renglones repetidos entre SSR
**Pedido del dueño:** el costeo tenía 141 ítems y el chat decía 146.
**Causa:** las Bases Técnicas traen 146 filas; faltaban 5 productos que se repiten con el mismo nombre en otro SSR: Rotomartillo (La Calera), Sierra sable (El Arenal), Pozómetro (Diaguitas), Geófono y Pozómetro (Andacollito). Dos fallas: (1) `fusionarConViabilidad` («Actualizar») en suma alzada saltaba todo producto cuyo nombre ya estaba en el costeo; con el informe actual dejaba 128 de 133. (2) La viabilidad misma deja 133 de 146 en `manifiesto_productos` (junta los repetidos; es la alerta «declaró 146 y la lista final tiene 133»). **Sin arreglar**.
**Arreglado (1):** ahora se agrega la copia N de un producto si el costeo tiene menos de N en la misma línea. «Actualizar» dos veces no duplica. Test nuevo en `costeo-editor-fusion-viabilidad.test.mts`; 100/100 tests de costeo, `tsc` limpio. La falla en `correcciones-cliente.test.mts` (radar) ya estaba antes. Sin desplegar, sin commit.
**Producción (con OK del dueño):** `scripts/scratch/_727202-agregar-5-items.mts --aplicar` insertó las 5 filas sin precio en su posición (32, 88, 104, 124, 125), quedaron 146 y calzan 1 a 1 con las bases. Evento COMPRAS_COSTEO_ACTUALIZADO y sincronización de Compras (5 productos agregados). Sin versión nueva del Motor Comercial: sin precio, el total ofertado ($188.643.195) no cambia.
**Pendiente:** cotizar y comprar esos 5 (es suma alzada: van con el mismo monto ofertado); revisar si otros negocios en suma alzada perdieron repetidos.

## 2026-12-11 — 3017-105-LE26: links a la ficha del producto y tienda en Tienda-SKU (versión 5 guardada)
**Pedido del dueño:** el costeo de la versión 3 es lo mejor posible; en «Tienda-SKU» va el nombre de la tienda y cada link debe llevar a la ficha del producto, no a una búsqueda ni a la portada.
**Hecho:** revisados los 88 ítems; los 83 links distintos abren su ficha (comprobado uno por uno). Tiendas: Sodimac, Easy, Servimetal, Vitel Energía y Paris. Sodimac: los códigos viejos (/product/…) que caían en la portada se cambiaron por /articulo/…; Falabella, Ripley y Mercado Libre se sacaron (bloquean o son listados). Link 1 = producto; Link 2 = descripción, o la 2ª pieza cuando el ítem son varias (34 perno + tuerca + golilla, 68 tubo EMT + copla + terminal, 73 tuerca + perno).
**Cambios de precio por cambiar de producto:** terciado 18 mm vuelve a Sodimac $22.450 (Reus no tiene ficha web); gravilla y arena a $66.640/m3 (56 sacos de 18 L en Easy; a granel en zona sale más barato pero no hay ficha web); varios bajan (chapa, puntas, Legrand 2P → Bticino bipolar, repartidor, conduit RMC, luminaria Vitel). Costo neto $11.971.794 (+$97 mil).
**Ojo:** no hay en la web: tineta de esmalte en amarillo, azul, verde y negro (link al BMAC blanco, pedir color), esmalte dorado 1/4 gal (2 spray dorado), pomel 1 1/2 (pomel industrial 1"), perno 3/4 x 8 (3/4 x 5 1/2), luminaria colonial (luminaria vial 60 W 2700 K DS1), borne Viking (borne riel DIN 2,5 mm2).
**Guardado:** versión 5, sobre la versión 4 de Alexis Tobar (recargo general 27 %, terciado y pino 24 %), sin tocar sus recargos. Costo neto $11.971.794, venta neta $15.109.599 (margen 20,8 %, 33,2 % sobre el presupuesto de $11.344.538). El terciado subió a $22.450 después de que Alexis le puso 24 % pensando en $20.990.
**Versión 6 (mismo día):** el dueño pidió volver el recargo general a 33,4 %. Venta neta $15.677.925; margen total 23,6 %, no 25 %, porque terciado y pino siguen con el 24 % propio que puso Alexis (no se tocaron). 38,2 % sobre el presupuesto.
**Versión 7 (mismo día):** el dueño pidió quitar el 24 % propio de terciado y pino; todas las filas usan el 33,4 % general. Venta neta $15.967.862 ($19.001.756 con IVA), margen 25,0 %, 40,8 % sobre el presupuesto.
**Versión 8 (mismo día):** se borraron las 86 descripciones de Link 2 (el Auditor las tomaba como links; ver auditor.md); quedan 93 links, totales iguales.

## 2026-12-10 (11) — 3017-105-LE26: segunda búsqueda, sigue sin entrar en el presupuesto
**Pedido del dueño:** bajar la venta al presupuesto ($11.344.538 neto).
**Hecho:** versión 3 del costeo con 11 ítems más baratos: terciado 18 mm en Importaciones Reus ($20.990), pino 2x3 «Volumen» de Sodimac ($2.438), tinetas de esmalte sintético Brizz en Mercado Libre ($76.990, antes estimadas en $129.990), y perfiles y ángulo de Servimetal. El ítem 37 pasó a 50x20x2 mm porque 20x50x3 no se fabrica (falta confirmarlo con el organismo). Costo neto $11.874.549 y venta $15.838.092 con recargo 33,4 % (margen 25 %).
**Conclusión:** el costo solo ya supera el presupuesto (−4,7 % al tope). Para 25 % de margen dentro del presupuesto, el costo neto tendría que ser ≤ $8.508.404 (−28 % más). Con precios web no se llega; haría falta precio mayorista o no postular.

## 2026-12-10 (10) — 3017-105-LE26 (materiales Lota, negocio 1945): costeo cargado, 55 % sobre el presupuesto
**Pedido del dueño:** cotizar desde cero con precios web de la RM (acopio en Talagante) y cargar el costeo digital; **margen mínimo 25 % sobre el total de venta**.
**Hecho:** versión 2 del costeo (88 ítems; se agregó la 2ª línea «Borne Viking» ×2 que el costeo no traía), recargo 33,4 % → margen 25,0 %. Costo neto $13.204.503, venta neta $17.611.960; presupuesto $11.344.538 neto ($13,5 M con IVA). La versión 1 era un guardado vacío de Alexis Tobar a las 17:40.
**Fuentes:** Sodimac casi todo; planchas y pletina en Servimetal (precio con IVA); eléctricos Legrand en Sodimac/Falabella. 20 ítems son ESTIMADO (sin precio publicado: tinetas de esmalte, luminaria colonial, chapa SL802, repartidor 80 A, riel RUC, áridos a granel, puntas tiburón, etc.); van marcados así en Link 1.
**Ojo:** la ficha `/compras/1356` que pasó el dueño es otra licitación (727202-72-LP26). Se adjudica por línea (88 líneas en MP), contra la regla de preferir adjudicación total. Perfiles «20x50x3», «20x20x3», «20x25» y plancha 0,3 mm no son medidas comerciales: se cotizó lo más cercano. Sin flete a Lota.
**Pendiente:** que el dueño decida si oferta sobre el presupuesto, solo las líneas que dan margen, o no oferta; pedir cotización por volumen de terciado 18 mm y pino (más de un tercio del costo); confirmar los estimados.

## 2026-12-10 (9) — 3253-126-LE26 dejada en cero
**Pedido del dueño:** dejarla en el radar como nueva y borrar todo lo hecho.
**Hecho:** borrados negocio 1943, costeo, checklist, comentario, documentos, viabilidad, análisis IA, preguntas y el archivo de cotización. Se conservan historial_eventos, ia_uso y prefiltro. Las entradas anteriores de esta licitación quedan solo como antecedente.

## 2026-12-10 (8) — Búsqueda de licitaciones en el radar
**Regla del dueño:** proponer solo licitaciones fáciles de cotizar y de adjudicación total; las «por línea» no sirven.
**Hecho:** 1057390-80-LE26 (insumos TIC, por línea) devuelta al radar (negocio 1944 desactivado). 1211839-95-LE26 (máquinas de ejercicio) no se cargó.

## 2026-12-10 (7) — 3253-126-LE26 descartada por el dueño
Negocio 1943 en DESCARTADA (sin campana ni correo): margen 18,6 % sin flete, bajo el 20 %. Sin pendientes de cotización.

## 2026-12-10 (6) — 3253-126-LE26: recargo 22,9 % (decisión del dueño)
Versión 6: venta $13.810.445, bajo el tope de las bases ($13.816.784), margen 18,6 % sin flete. La app marca tope $13.732.750 (= $16.341.973 con IVA; las bases dicen $16.441.973): confirmar en Mercado Público; si manda el de la app, recargo 22,1 %.

## 2026-12-10 (5) — 3253-126-LE26: revisión contra la ficha técnica (negocio 1943)
**Regla del dueño:** cotizar exactamente lo que pide la ficha técnica, porque hay que entregar eso mismo.
**Hecho:** 7 ítems cambiados (versión 5): costo neto $11.239.864. El dueño dejó el recargo en 23,4 % (venta $13.866.946, $50.162 sobre el tope; con 22,9 % entra). Margen al tope 18,7 % sin flete.
**Ojo:** en Sodimac «Fierro A-63 12x12» no es seguro que sea estriado; abrir la ficha antes de cotizar fierro, madera, discos o barniz.

## 2026-12-10 (4) — 3253-126-LE26: segunda búsqueda de precios (negocio 1943)
**Hecho:** 6 ítems más baratos cargados (versión 3 del costeo): costo neto $11.071.392; al tope de las bases margen 19,9 % sin flete.
**Ojo:** Proexi e Intupac no indican si el precio trae IVA (a Proexi se le sumó). Ferretería El Dato y Puntomaestro sirven como fuentes nuevas.
**Pendiente:** llamar a Intupac por fierro 8 mm, cotizar flete, decidir recargo u ofertar.

## 2026-12-10 (3) — 3253-126-LE26: costeo digital cargado (negocio 1943)
**Hecho:** a pedido del dueño, con la extensión de Chrome (su sesión): 30 ítems con costo y Link 1 (versión 2). Recargo 27 % sin tocar: costo neto $11.192.704, venta $14.211.039, margen 21,2 %, sin flete.
**Ojo:** queda sobre el presupuesto. La app usa $13.732.750 neto; las bases dicen $16.441.973 con IVA ($13.816.784 neto): revisar el dato. Dentro del tope el margen baja de 20 % (menos aún con flete).
**Pendiente:** cotizar por volumen fierro y ladrillo, cotizar flete a Curanipe, decidir recargo o no ofertar.

## 2026-12-10 (2) — 3253-126-LE26 (ferretería Pelluhue, negocio 1943): precios web listos, no dan 20 %
**Aclaración del dueño:** la licitación que pidió era esta, no la de Castro.
**Resultado:** los 30 ítems con precio y link en `docs/cotizaciones/3253-126-LE26-ferreteria-pelluhue.md`. Al tope del presupuesto el margen queda bajo 20 % (más aún con flete a Curanipe). Costeo digital aún sin cargar: falta que el dueño inicie sesión en el navegador de la app.
**Pendiente:** cargar el costeo; cotizar por volumen fierro 8 mm y ladrillo; cotizar flete; decidir si se oferta.

## 2026-12-10 — 966131-82-LR26 (maquinaria Castro, negocio 1882): sin precios web válidos, costeo sin cargar
**Pedido del dueño:** buscar en la web los precios más baratos, comprar en la RM, cargarlos en el costeo digital; no cotizar bajo 20 % de margen sobre la venta (idealmente 25 % o más).
**Resultado:** 7 líneas de maquinaria pesada (M$1.823.352 con IVA). No se encontraron precios publicados de equipo nuevo que cumpla; el costeo digital NO se cargó. Costos máximos por línea, referencias y texto de cotización en `docs/cotizaciones/966131-82-LR26-maquinaria-castro.md`.
**Pendiente:** consultas hasta el 11-12; confirmar si hay certificados de venta de maquinaria a organismos de Los Lagos (sin eso es inadmisible); pedir cotizaciones a distribuidores; que el dueño decida qué líneas van.

## 2026-12-07 · Regla del dueño: margen mínimo 20 %
- Nunca se ofrece con menos de 20 % de margen, aunque el precio quede sobre el presupuesto estimado de la línea. En 1434-38-LE26 línea 1 el dueño fijó 27 % (venta neta $4.290.219 contra $3.360.000 estimado; las bases lo llaman «presupuesto estimado» y no lo listan como causal de inadmisibilidad).
- 07-dic 10:41, con OK del dueño: línea 1 pasó a costo Maigas (c/IVA $1.399.024) con 27 % y se firmó el Maigas (opción 1350; abiertos requisitos 6 ruedas regulables y 8 despacho/instalación). Venta línea 1 $4.479.228. El «Sku proveedor» del costeo sigue diciendo RAC Chile - Hyundai.

## 2026-12-04 — Cotización 1434-38-LE26 (líneas 1 y 2) y regla de qué empresa postula
**Regla del dueño:** si las bases piden experiencia, se postula con Inversiones Claro; si no la piden, con Comercial MP.
**1434-38-LE26:** las bases no puntúan experiencia (económica 60 %, plazo 34 %, administrativa 6 %) → Comercial MP. Se postulan solo líneas 1 y 2.
**Hecho:** cotización con precios web; con el OK del dueño se cargó y guardó en el costeo (04-12 16:57), recargo 27 % sin tocar. Con su OK se eligió Comercial MP en el negocio (1895).
**Regla del dueño (04-12):** esta primera cotización no puede pasar del presupuesto y el margen tiene que estar arriba del 20 %; los anexos se crean con el MCP.
**Visto el 04-12 (más tarde):** la línea 2 ya no está en 27 %: tiene recargo 199 % (cambio hecho fuera de esta conversación), venta $2.819.521 neto (tope $2.851.866); margen sumando ambas 30 %. La línea 1 sigue igual y las líneas se adjudican por separado.
**Línea 1 no cumple el margen:** al tope se necesita costo unitario ≤ $896.000 neto ($1.066.240 con IVA) para 20 % sobre venta (≤ $933.333 neto si fuera 20 % de recargo; falta confirmar cuál mide). Segunda búsqueda web (04-12): no apareció ningún equipo que cumpla a ese precio. Falta que el dueño decida: ofertar solo línea 2 o conseguir descuento. El costeo sigue como se indica abajo (no se cambió).
**Decisión del dueño (04-12):** se postulan las líneas 1 y 2 (no solo la 2); pidió buscar el refrigerador en todos los vendedores. Revisados (04-12): el más barato que parece cumplir sigue siendo el Hyundai de RAC ($1.339.990 c/IVA); Maigas FAGARFM37: La Casita $1.175.650 neto, C&G $1.449.999, Comercial Reyes $1.485.000, TMQ $1.495.000 (con stock, AISI 304), maigas.cl/Falabella desde $1.499.990; Tecnifrio sin precio. Ventus VREF-1000BEN y Bozzo no sirven (frío estático). Mercado Libre pide iniciar sesión: sin revisar. Nadie publica un precio que dé 20 %: hay que pedir cotización por 3 unidades.
**Línea 1 ajustada y guardada (04-12 17:06):** Hyundai HY1200RV de RAC Chile, $1.339.990 con IVA c/u (antes Maigas), recargo −0,6 % solo en esa línea. Venta neta $3.357.855 (tope $3.360.000), costo $3.378.126, **pérdida $20.271** antes de flete e instalación. Línea 2: venta $1.197.588, utilidad $254.604.
**Pendiente:** línea 1 pedir descuento por 3 unidades (empata a $1.120.000 neto c/u puesto e instalado; para 27 %, $881.890) y confirmar por escrito AISI 304, descongelamiento automático, 50 Hz, stock y plazo (la ficha muestra sello SEC); línea 2 confirmar acero 304 del mesón mural, ancho del carro, flete y plazos ≤ 5 días hábiles; anexos Word E, G y H (F es de persona natural; A y B son Excel y el camino Claude/MCP no los llena); falta que el dueño diga si van firmados; integridad: la ficha de Comercial MP dice SÍ, falta ver respaldos.
