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
- Se dejó abierta la pantalla de Clave Única para recorrer el formulario real, sin enviar nada. **Falta que la persona inicie sesión y llegue a una oferta de prueba.**

## 3. Cómo se vería la postulación asistida

1. La persona pulsa «Preparar oferta» en el negocio.
2. LICITANK arma en segundo plano: ítems y precios del costeo, anexos firmados y documentos de la empresa.
3. Muestra un resumen: precio, descripción y adjuntos por línea, y avisa lo que falta.
4. Una extensión del navegador, con la sesión abierta por la persona, rellena el formulario de Mercado Público.
5. **La persona revisa y presiona «Enviar oferta».** El envío nunca es automático.

Antes de construirla hay que decidir, con el formulario a la vista, si basta una extensión o hay una vía más simple.

## 4. Siguientes pasos, uno a uno

| Paso | Qué | Depende de |
|---|---|---|
| 1 | Desplegar y probar las cuatro herramientas nuevas en claude.ai (`estado_negocio`, `costeo_negocio`, `auditor_negocio`, `historial_resultados`) | Aprobación para desplegar |
| 2 | Comparar el costeo con el **tope de presupuesto** de cada línea | — |
| 3 | Comparar **nuestros precios por línea contra los del ganador** en las licitaciones perdidas | Confirmar si el monto ofertado es neto |
| 4 | Recorrer el formulario real de Mercado Público | Que la persona inicie sesión |
| 5 | Diseñar y construir el llenado asistido | Paso 4 |
| 6 | Conexión del conector por inicio de sesión (OAuth) en vez de clave | Decisión del dueño |

## 5. Multiempresa

- `estado_negocio` ya sirve para otro cliente: filtra por cliente y no tiene datos de empresa escritos en el código.
- El conector sigue limitado al cliente de Grupo ICA, como se decidió. Para venderlo falta separar los anexos por cliente y nombrar a Anthropic en `/privacidad`.
- La postulación asistida deberá usar las credenciales de Mercado Público de cada empresa, nunca una cuenta compartida.

## 6. Riesgos y pendientes

- El formulario de Mercado Público puede cambiar sin aviso. La extensión necesitará mantenimiento.
- Los términos de uso de Mercado Público sobre automatizar la carga están por revisar antes de lanzar.
- Todo lo anterior está sin commit y sin desplegar.
