# Informe: postulación asistida y conector de Claude

Fecha: 9 de diciembre de 2026 · Estado: en desarrollo, sin desplegar

## 1. La idea

LICITANK ya prepara casi todo lo que exige una oferta: costeo, cotizaciones, Auditor técnico, ficha de la empresa y anexos llenados. Lo que hoy se hace a mano es el último tramo: entrar a Mercado Público, cargar la oferta y subir los documentos.

Proponemos cerrar ese círculo con dos piezas que se apoyan una en la otra:

1. **Postulación asistida.** LICITANK deja lista la oferta con sus propios datos (precios del costeo, anexos firmados, documentos de la empresa) y la persona revisa y confirma. El envío siempre lo decide una persona.
2. **Conector de Claude (MCP).** Cada integrante del equipo trabaja con su propia cuenta de Claude, que lee el negocio completo desde LICITANK, propone y guarda borradores. El motor de LICITANK decide qué se escribe y exige una cita de la fuente.

Nuestra ventaja frente a una herramienta que solo empareja con un catálogo es que partimos del costeo, el Auditor y el margen. La oferta sale de un precio ya validado y no de uno estimado.

## 2. Qué se hizo hoy

### 2.1 Conector de Claude: nueva herramienta `estado_negocio`

**El problema.** El conector solo veía anexos. El 4 de diciembre Claude dijo «ya no se puede postular» en un negocio que figuraba POSTULADA, porque no conocía la etapa.

**La solución.** Claude ahora puede consultar el estado completo del negocio antes de actuar:

| Dato | Para qué sirve |
|---|---|
| Etapa y fase (en preparación, postulada, con resultado, descartada) | Saber si todavía se trabaja la oferta |
| `ya_postulada` y fecha de postulación | Evitar avisos falsos |
| Fecha de cierre y horas que quedan | Priorizar, y detectar plazos vencidos |
| Encargado y empresa que postula | Saber quién responde y con qué razón social |
| Estado en Mercado Público | Contrastar con la etapa interna |
| `puede_crear_anexos` y su motivo | Respetar el candado y el congelamiento |
| `falta` | Empresa sin elegir y pendientes de Pre-postulación |
| `avisos` | Plazo vencido sin postular, negocio descartado, sin fecha de cierre |

Además, `listar_anexos` ahora entrega la etapa y si el negocio ya se postuló.

**Reglas que se respetan.** Solo lectura. Filtra por el cliente de la clave, así que no mezcla datos entre empresas. Respeta la visibilidad de la licitación de cada persona.

**Dónde está.** `app/lib/anexos-claude-mcp.ts` (herramienta), `app/lib/anexos-claude-estado-core.ts` (lógica pura) y `app/lib/__tests__/anexos-claude-estado.test.mts` (pruebas).

### 2.2 Conector de Claude: herramientas `costeo_negocio` y `auditor_negocio`

Con el estado del negocio, Claude ya sabe en qué punto está una licitación. Ahora también puede ver sus números y sus riesgos.

**`costeo_negocio`** responde preguntas de precio y margen con el costeo digital como única fuente:

- Por línea: costo neto, precio de venta neto, cantidad y margen sobre la venta.
- Totales: costo, venta, utilidad y margen del negocio, incluidos los costos adicionales.
- Alertas: líneas con margen bajo un mínimo ajustable (20 % por defecto) y líneas sin costo cargado.
- Cálculo: usa las mismas fórmulas del editor de costeo, así que Claude nunca recalcula ni inventa un precio.

**`auditor_negocio`** responde «¿qué falta para postular?» y «¿hay riesgo de inadmisibilidad?»:

- Por línea: si tiene opción de producto aprobada y si sus compromisos fueron revisados.
- Certificado de admisibilidad: exigencias que no cumplen o están pendientes, con la forma de cerrarlas.
- Compromisos técnico-administrativos aún sin confirmar.
- Documentos de la oferta que no tienen archivo cargado.
- Estado del candado de anexos.

**Cuidados que lleva incorporados:**

- Respetan los mismos permisos de las pantallas. Quien solo puede mirar el costeo no ve el costo real pagado.
- El Auditor no entrega marca ni modelo, para que Claude no los copie en un anexo.
- Si un negocio todavía no usa el Auditor, la herramienta dice «no se ha evaluado» y no «todo bien». Se detectó con un negocio real, en el que una versión inicial habría mostrado «admisibilidad limpia» sin haber revisado nada.

**Ejemplo con datos reales (base local, negocio 1426039-8-LE26):** 31 líneas, venta de $53.696.693, costo de $44.494.605 y margen de 17,1 %. Las 31 líneas quedan bajo el 20 %.

### 2.3 Conector de Claude: herramienta `historial_resultados`

Para ofertar mejor hay que aprender de lo ya ocurrido. Esta herramienta le da a Claude la memoria de resultados de la empresa, tomada del acta de adjudicación de Mercado Público que LICITANK ya guarda. No hace consultas nuevas a Mercado Público.

- **Panorama:** ganadas, perdidas y efectividad, en total y por empresa que postula. Monto ganado y monto adjudicado a terceros.
- **Competencia:** quién nos ganó más veces y por cuánto, con las licitaciones donde ocurrió.
- **Dónde perdemos:** organismos y productos con más pérdidas, y el precio unitario mediano que ganó en cada producto.
- **Detalle de una licitación:** quién ganó cada línea, a qué precio, cuántos oferentes hubo y el acta. Sirve para responder «¿por qué perdimos?».
- **Filtros:** por organismo y por cantidad de resultados.

**Cuidados incorporados:**

- Cada persona ve solo los negocios que le corresponden. Administradores y perfiles con acceso amplio ven todos los de la empresa.
- No compara el monto total ofertado contra el adjudicado cuando la licitación tenía varias líneas, porque daría una conclusión falsa. Se detectó con un caso real, en que un primer cálculo decía «22,9 % más barato» comparando contra tres líneas juntas.
- Claude recibe la instrucción de no inventar precios de la competencia que no estén en el acta.

**Ejemplo con datos reales (base local):** 292 licitaciones resueltas, 76 ganadas y 216 perdidas, con efectividad de 26 % y 233 competidores distintos.

### 2.4 Verificación

- 29 pruebas automáticas aprobadas. Cubren, entre otras, el caso de un negocio POSTULADA, el congelamiento, la empresa sin elegir, los plazos vencidos, el cálculo del margen, los permisos del costo real, el Auditor sin uso y el historial con licitaciones de varias líneas.
- El chequeo de tipos no muestra errores en los archivos del conector.
- Costeo, Auditor e historial se leyeron con datos reales en la base local.
- **No se probó todavía desde claude.ai.** Falta desplegar y probar con un negocio postulado y uno en preparación.

### 2.5 Postulación asistida: levantamiento

- Mercado Público **no tiene una API oficial para ofertar**. La única vía es operar su formulario web con la sesión de la persona.
- El inicio de sesión (Clave Única) lo hace siempre la persona. LICITANK nunca guarda ni escribe esa clave.
- Con la sesión de la persona ya iniciada, se recorrió el formulario real de la licitación 4642-116-LE26 hasta el paso 3, sin enviar ni borrar nada. Quedó un borrador de prueba «PRUEBA - NO ENVIAR» (precio $1, texto «PRUEBA»), que se elimina a mano.

**El formulario «Realizar Oferta» tiene 5 secciones** (Salir / Guardar / Siguiente):

| Paso | Qué pide | ¿Lo puede llenar LICITANK? |
|---|---|---|
| 1. Nombre de la oferta | Nombre (obligatorio, máx. 255), descripción (editor de texto enriquecido), proveedor individual o UTP | Sí |
| 2. Oferta económica | Por línea: «Sí oferto / No oferto», especificación del proveedor (obligatoria, máx. 400 caracteres) y precio unitario (obligatorio, mayor que 0, en pesos chilenos). La cantidad ofertada viene fija | Sí, con costeo y Auditor |
| 3. Documentación anexa | Archivos administrativos, técnicos y económicos (máx. 20 MB c/u, nombre de hasta 70 caracteres) y la **declaración jurada** | Los archivos sí; la declaración no |
| 4. Confirmar e ingresar | Es el acto de enviar | No |
| 5. Comprobante | Número de la oferta | Se lee, no se escribe |

**La declaración jurada.** «Declarar y firmar» no firma al pulsarlo: abre una pantalla con selector de Representante Legal (lista del SII, «Otro RUT», «Extranjero sin RUT»), 11 casillas que se marcan a mano, una casilla final de veracidad con aviso de perjurio (art. 210 del Código Penal) y dos botones que se habilitan al completar todo: «ClaveÚnica» y «Firmar sin Clave Única». Firmarla es un acto personal del representante legal. LICITANK no lo hace.

**Detalles técnicos que condicionan el diseño:**
- El formulario vive dentro de `Portal/Modules/Menu/Menu.aspx`, en un marco incrustado. El árbol de la página no lo expone, así que hay que operarlo por posición en pantalla.
- Es un sitio ASP.NET WebForms con direcciones cifradas por sesión (`qs=`): no se pueden armar a mano.
- Camino de entrada: Licitaciones → Búsqueda de Licitaciones para Ofertar → buscar por ID → icono «Ofertas» → «Ingresar Nueva Oferta».
- Pasos 4 y 5 aún no vistos, porque exigen la declaración firmada.

## 3. Cómo se vería la postulación asistida

### 3.1 Qué vías hay y cuál conviene

| Vía | Problema |
|---|---|
| API oficial de Mercado Público | No existe para ofertar, solo para consultar |
| Navegador en el servidor | Obliga a guardar la Clave Única o la sesión; riesgoso al vender a otras empresas; puede detectarse como bot |
| Claude in Chrome (la prueba de hoy) | Sirve para probar. Es lento, gasta tokens en cada postulación y cada cliente tendría que tenerlo |
| **Extensión propia de LICITANK** | Hay que construirla y mantenerla, pero corre en el Chrome de la persona con su sesión y recibe los datos ya listos |

**Decisión propuesta: extensión propia.** La sesión y la Clave Única siguen en manos de la persona.

### 3.2 Flujo

1. La persona pulsa «Postular en Mercado Público» en el negocio, cuando el Auditor y los anexos están listos.
2. LICITANK entrega a la extensión un paquete: nombre y descripción de la oferta, líneas (sí/no oferto, especificación, precio neto del costeo) y los archivos ya generados, con nombres acortados a 70 caracteres.
3. La persona entra a Mercado Público con su sesión, abre la licitación y pulsa Ofertar. La extensión detecta el formulario y llena los pasos 1, 2 y 3 y sube los archivos.
4. **La extensión se detiene antes de la declaración jurada.** El representante la firma, confirma y envía.
5. Con el comprobante, LICITANK marca el negocio como POSTULADA y guarda el número de oferta.

### 3.3 Reglas de diseño

- **Nunca envía.** La extensión no pulsa «Declarar y firmar», ninguno de los botones de firma ni «Confirmar e ingresar».
- **Verifica lo escrito.** Al terminar cada paso compara lo que quedó en pantalla con lo que mandó LICITANK (texto y precios) y solo entonces avisa «listo». Si algo no coincide, se detiene y lo dice.
- **Líneas que no se ofertan.** Marca «No oferto» solo donde LICITANK lo indica.
- **Precio neto (decidido por el dueño, 2026-12-09).** Los precios que se postulan a Mercado Público siempre son netos. La extensión escribe el precio unitario neto del costeo, sin IVA.
- **Sin datos sensibles guardados.** La extensión no almacena la Clave Única, el RUT de la persona ni las casillas de la declaración.
- **Multiempresa.** Cada empresa-cliente usa su propia sesión de Mercado Público y su propio paquete, nunca una cuenta compartida.
- **Frágil por naturaleza.** Si Mercado Público cambia el formulario, la extensión debe detenerse con un aviso claro y no escribir a ciegas.

## 4. Siguientes pasos, uno a uno

| Paso | Qué | Depende de |
|---|---|---|
| 1 | Desplegar y probar las cuatro herramientas nuevas en claude.ai (`estado_negocio`, `costeo_negocio`, `auditor_negocio`, `historial_resultados`) | Aprobación para desplegar |
| 2 | Comparar el costeo con el **tope de presupuesto** de cada línea | — |
| 3 | Comparar **nuestros precios por línea contra los del ganador** en las licitaciones perdidas | Los precios postulados son netos (decidido); falta confirmar que `monto_ofertado` también lo sea |
| 4 | Recorrer el formulario real de Mercado Público (**hecho hasta el paso 3**; faltan los pasos 4 y 5) | Una declaración firmada de verdad, o el manual de ChileCompra |
| 5 | Construir la extensión de llenado (paso 3 de esta sección: pasos 1 a 3 del formulario, sin firmar ni enviar) | Aprobación del diseño del punto 3 |
| 6 | Conexión del conector por inicio de sesión (OAuth) en vez de clave | Decisión del dueño |

## 5. Multiempresa

- `estado_negocio` ya sirve para otro cliente: filtra por cliente y no tiene datos de empresa escritos en el código.
- El conector sigue limitado al cliente de Grupo ICA, como se decidió. Para venderlo falta separar los anexos por cliente y nombrar a Anthropic en `/privacidad`.
- La postulación asistida deberá usar las credenciales de Mercado Público de cada empresa, nunca una cuenta compartida.

## 6. Riesgos y pendientes

- El formulario de Mercado Público puede cambiar sin aviso. La extensión necesitará mantenimiento.
- Los términos de uso de Mercado Público sobre automatizar la carga están por revisar antes de lanzar.
- En la cuenta de Inversiones Claro puede quedar un borrador de prueba en 4642-116-LE26 («PRUEBA - NO ENVIAR»), que debe eliminarse a mano.
- Los pasos 4 y 5 del formulario siguen sin verse: no se firmó ninguna declaración.
- Todo lo anterior está sin commit y sin desplegar.

## 7. Plan de la postulación asistida, de principio a fin

**Regla que no cambia en ninguna fase:** la extensión llena y sube, pero nunca firma la declaración jurada ni pulsa «Confirmar e ingresar». Los precios son siempre netos.

**Con qué se parte.** La extensión es el contenedor y los pasos 1, 2 y 3 son lo que hace por dentro, así que se construyen juntos pero en este orden: primero el paquete de datos del lado de LICITANK, luego la extensión con el paso 1, después el 2 y al final el 3. El paso 3 va al final porque es el más delicado (subir archivos).

| Fase | Qué se hace | Cómo se sabe que terminó |
|---|---|---|
| 0. Preparación | Borrar el borrador de prueba «PRUEBA - NO ENVIAR» en 4642-116-LE26 (a mano); elegir una licitación real abierta con un negocio ya costeado, que sirva de caso de prueba | Cuenta limpia y negocio de prueba elegido |
| 1. Paquete de datos (LICITANK) | Ruta que arma el paquete de un negocio: ID, empresa que postula, nombre y descripción de la oferta, líneas (sí/no oferto, especificación ≤ 400 caracteres, precio unitario neto) y archivos por categoría (administrativos, técnicos, económicos) con nombres ≤ 70 caracteres y ≤ 20 MB. Avisa lo que falta y no entrega nada si el Auditor no lo permite. Solo lectura, separado por cliente, con permisos de la pantalla | Pruebas automáticas y un paquete real leído en el Docker local |
| 2. Extensión mínima | Se instala en Chrome, entra a LICITANK con la cuenta de la persona, trae el paquete y detecta si hay un formulario de oferta abierto de esa licitación. No escribe nada | Detecta bien el formulario y rechaza uno de otra licitación |
| 3. Paso 1 del formulario | Escribe nombre y descripción, proveedor individual, y verifica lo escrito | Coincide con el paquete en una oferta de prueba |
| 4. Paso 2 del formulario | Por línea: sí/no oferto, especificación y precio neto; verifica cada campo y que los totales cuadren con el costeo | Coincide en todas las líneas; con una línea de menos, se detiene |
| 5. Paso 3 del formulario | Sube los archivos a su categoría y verifica nombre, tamaño y cantidad. Se detiene antes de la declaración jurada | Los archivos aparecen en «Todos los archivos agregados» |
| 6. Botón y registro en LICITANK | Botón «Postular en Mercado Público» en el negocio, con resumen de lo que se enviará; se guarda quién preparó la oferta, cuándo y con qué paquete | Queda registrado en la bitácora del negocio |
| 7. Pasos 4 y 5 | Con la primera declaración firmada de verdad por el representante, ver cómo son «Confirmar e ingresar» y el comprobante; la extensión lee el número de oferta y LICITANK marca POSTULADA | Una postulación real de punta a punta, hecha por una persona |
| 8. Multiempresa | Cada empresa-cliente usa su sesión y su paquete; extensión publicada para que otros la instalen; falta revisar con el abogado los términos de Mercado Público sobre automatizar | Dos empresas distintas postulando sin mezclar datos |

**Pruebas.** Cada fase se prueba primero en una oferta de prueba que nunca se firma ni se envía. La postulación real solo ocurre en la fase 7, y la decide una persona.

**Lo que puede salir mal y cómo se cubre**
- Mercado Público cambia el formulario: la extensión se detiene con aviso en vez de escribir a ciegas.
- Subir archivos desde una extensión puede ser bloqueado por el navegador: se prueba en la fase 5 con un archivo chico antes de seguir.
- Nombres de archivo de más de 70 caracteres: LICITANK los acorta y avisa cuál cambió.
- Un paquete desactualizado: el paquete lleva fecha y la extensión rechaza uno viejo si el costeo cambió.
