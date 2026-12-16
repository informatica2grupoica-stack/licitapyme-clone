# Diseño: generar el costeo desde la tabla de las bases

Estado: **propuesta para revisar. No hay código escrito.** Fecha: 16-12-2026.

## Problema

Hoy la lista de productos la **redacta la IA** (manifiesto de viabilidad) y el costeo se arma desde ahí.
Después intentamos comprobarla leyendo el texto plano de los documentos. Por eso hay listas cortadas, líneas
perdidas, filas como «IVA» cargadas como producto, cantidades mal (3232-54: 150 donde piden 1.500) y nombres
reescritos que no se pueden comparar.

## Idea

La lista se **copia de una tabla del archivo original** (Word o Excel). La IA no escribe nombres ni cantidades.

De 259 costeos activos: 40 tienen algún Excel entre sus documentos, 188 tienen Word (sin Excel) y 31 solo PDF.
Que exista el archivo no garantiza que la tabla de productos esté dentro: eso se mide en la etapa 0.

## Cómo funciona

1. **Sacar las tablas** de cada .xlsx y .docx, celda por celda. Así se conservan columnas y filas, que hoy se
   pierden al convertir a texto.
2. **Encontrar la de productos**: encabezado con nombre y cantidad. Si hay varias candidatas, la IA puede decir
   **cuál tabla y qué columna es cada cosa**, nunca su contenido. Si sigue en duda, elige una persona.
3. **Copiar las filas** tal cual: línea, código, nombre, unidad, cantidad, precio máximo, y de dónde salió
   (documento, hoja o tabla, fila).
4. **Cuadrar**: filas copiadas + filas descartadas = filas de la tabla. Lo descartado (totales, títulos) queda a
   la vista con su motivo. Nada desaparece en silencio.
5. **Cruzar** contra los demás documentos con la validación que ya existe (cantidades, unidades,
   contradicciones, líneas de Mercado Público).
6. La viabilidad **solo agrega** características a cada fila, en otra columna. No puede sumar, quitar ni cambiar.

## Varios respaldos (pedido del dueño, 16-12)

Ningún costeo depende de una sola fuente. Cada una se lee **por separado** y después se comparan:

| Respaldo | Qué aporta |
|---|---|
| 1. Anexo económico (Word/Excel original) | lo que hay que ofertar, con cantidad y tope |
| 2. Bases técnicas / especificaciones | productos, cantidades, unidad |
| 3. Resolución o bases administrativas | tabla repetida, presupuesto por línea |
| 4. Texto de los PDF (lectores actuales) | respaldo cuando no hay Word/Excel |
| 5. Manifiesto de la viabilidad (IA) | red de seguridad: nunca falta la lista |
| 6. Líneas de Mercado Público | que no falte ninguna línea |

Reglas al juntarlas:
- La lista es la **unión**: un producto que aparece en una sola fuente entra igual, marcado. Nada se descarta solo.
- Cada fila muestra cuántas fuentes la confirman y cuáles. Con dos que coinciden, queda verificada.
- Si difieren en cantidad o unidad, se muestran los dos valores y decide una persona.
- Si una fuente falla (archivo ilegible, IA cortada), siguen las demás y se avisa cuál falló.
- El costeo **siempre se crea**; lo que cambia es su estado.

Medido hoy sobre 259 costeos activos: todos tienen manifiesto de viabilidad, pero en **172 no se lee ningún
documento que lo respalde**, en 49 uno y en 38 dos o más. Subir esa cifra es el objetivo de la etapa 0.

## Qué ve el trabajador

En el costeo, un paso «Lista oficial»: el documento elegido, sus filas al lado de las del costeo, las
diferencias marcadas y un botón para usar esa lista. Si hay dos documentos que no coinciden, se muestran los dos.
Cada fila dice de dónde salió.

Los estados actuales se mantienen: verificado, confirmado, diferencias, por confirmar.

## Costeos que ya existen

No se reemplazan solos. Se ofrece comparar y aplicar; precios, costos y links ya cargados se conservan en las
filas que calzan, y las que no calzan se muestran antes de aplicar. Los postulados no se tocan.

## Cuando no hay tabla (solo PDF, escaneado, texto suelto)

Queda como hoy: lista de la viabilidad, estado «por confirmar». No se promete cubrir estos casos.

## Etapas

| Etapa | Qué se hace | Cambia el sistema | Sigue si… |
|---|---|---|---|
| 0 | Sacar tablas de los originales de 30 licitaciones activas y medir en cuántas sale la lista completa, revisado a mano | No | sale bien en al menos la mitad |
| 1 | Guardar las tablas y usarlas en la validación | Solo mejora «verificado» | no aparecen verificados falsos |
| 2 | Paso «Lista oficial» con aplicar a mano | Pantalla nueva | el equipo lo usa y la lista sale bien |
| 3 | Los costeos nuevos nacen desde la tabla | Creación del costeo | — |

La etapa 0 decide si vale la pena. Si sale en menos de la mitad, conviene no construir el resto.

## Riesgos

- **Tabla equivocada** (un resumen o un cuadro de criterios): se muestra el documento de origen y se cruza contra
  los otros; con dudas, no se marca verificado.
- **Celdas combinadas y tablas partidas** en Word: el cuadre del punto 4 las delata.
- **Archivos .doc y .xls antiguos**: puede que no entreguen columnas; se miden en la etapa 0.
- **Aclaraciones que cambian cantidades**: llegan como documento nuevo, anulan la confirmación y se muestran como
  contradicción. No se aplican solas.

## Datos y multiempresa

Las filas de documentos públicos son compartidas; las de documentos subidos por una empresa son solo de ella
(`cliente_id`, como `documentos_cache`). La lista elegida y quién la aplicó se guardan por negocio. La etapa 1
necesita una tabla nueva (migración).

## Decisiones tuyas

1. ¿Quién puede elegir y aplicar la lista oficial: cualquiera con permiso de costeo, o solo el jefe?
2. Si el anexo económico y las bases técnicas no coinciden, ¿cuál manda por defecto? Recomiendo **ninguno**:
   se avisa, se pregunta en el foro y una persona elige.
