# Plan: LICITANK a la par con Obuma

Fecha: 2026-12-01. Estado: **etapas 0 y 1 hechas; las etapas 2 a 5 sin aprobar y sin código.** Caso de origen: 3789-30-LE26
(negocio 1089, proyecto Obuma 210).

## 1. Qué se quiere

1. Las cifras de LICITANK son las mismas que las de Obuma, o se ve por qué no.
2. Lo que se hace en Obuma aparece en LICITANK sin esperar al día siguiente.
3. Cada negocio dice qué pasó, qué está mal, dónde se corrige y cómo.
4. No se cierra una compra con descuadres sin que alguien lo justifique.

**Lo que no se puede prometer:** que sea al instante (la especificación de la API no trae avisos
automáticos de cambios, así que LICITANK debe preguntar), que LICITANK impida un error hecho
dentro de Obuma, ni que nunca más haya errores. Sí se puede detectarlos pronto y antes del cierre.

## 2. Diagnóstico

### 2.1 Proyecto 210, visto en la web de Obuma el 2026-12-01

Obuma mostraba facturas $11.806.647 + gastos $90.000 = **$11.896.647**. LICITANK mostraba $9.252.197.

| Causa | Monto |
|---|---|
| Se descarta la factura anulada 81227 de PTM, pero se resta igual su nota de crédito 9068 | $2.630.080 |
| Los gastos propios se toman sin «IVA» (total ÷ 1,19); Obuma los cuenta por el total | $14.370 |

Más tarde ese mismo día la ficha pasó a $11.906.847 (+$10.200). La diferencia calza con un
documento nuevo de $10.200 ($8.571 en LICITANK), sin confirmarlo en la web.

El impuesto a la gasolina ($13.257) **no** es descuadre: Obuma tampoco lo suma al proyecto.

### 2.2 Otros errores vistos en el mismo negocio

| Error | Causa probable |
|---|---|
| Biombo, mesa auxiliar y accesorios salen «sin OC» | `emparejarPlanConObuma` cruza por cantidad y precio, no por SKU (Obuma 4 u., LICITANK 1; accesorios $679.832 vs $500.000) |
| «11 de 11 pagadas» con $214.000 sin registrar en la OC 4069 | No compara lo pagado con el total de la OC. En la copia de Obuma del 25-nov la factura 1205 figura pagada |
| OC 4068 muestra $1.406.000 y es $1.770.801 | La tarjeta usa el monto guardado al emitir |
| «Cuadra» ofrece registrar gastos que ya están en Gastos extra | El cuadre no mira `compras_gasto` |
| «Costo estimado (ficha)» | Rótulo equivocado: en el 210 coincide con el gasto total |
| Ahorros por producto sin sentido (−88 %) | Kit: solo 2 de 14 ítems tienen venta y costo |

### 2.3 Por qué vuelve a pasar

- **Tres copias de Obuma con edades distintas:** `obuma_compras` (OC; cron 07:45 y botón),
  `obuma_proyectos_snapshot` (se renueva si tiene más de 30 min **y alguien entra**; mientras tanto
  muestra la anterior) y `obuma_registro` (07:55). Las guías van cada hora (08:20 a 20:20, lun–sáb).
- **No hay un control** que compare el resultado de LICITANK con el de Obuma.
- **Las pruebas no usan casos completos reales** del cálculo del proyecto.

### 2.4 Lo que no se sabía antes de la etapa 0 (resuelto en parte: ver etapa 0, que reemplaza esto y la causa «gastos sin IVA» de 2.1)

Se comparó el «Costo» de la ficha de 177 proyectos: el cálculo actual calzaba en 34 y las
correcciones en 97–99. **Esa prueba no sirve para aprobar la regla:** mezcló la copia de proyectos
del día con documentos del 25-nov (en el #182 el cálculo actual calza y el «corregido» suma
$54,8 M de más). Además, el resumen de Obuma suma **facturas + gastos + insumos + horas
(timesheet)** y LICITANK no lee los dos últimos. La etapa 0 repite la prueba con una sola lectura.

## 3. Etapas

Orden: 0 → 1 → 2 → 3 → 4 → 5. Cada una se despliega y se revisa por separado.
Tamaño: chico / mediano / grande (relativo).

### Etapa 0 — Medir antes de tocar (chico) · HECHA el 2026-12-01 (salvo lo marcado)

- [x] Una lectura de Obuma (proyectos 221, centros 235, compras 17.355, gastos 3.703; 24
      consultas) y comparación de todos los proyectos. `comprasGastos` ya viene entero dentro de
      `compras` (3.703 de 3.703): no hace falta leerlo.
- [x] Causas agrupadas y 11 proyectos vistos en la web (210, 74, 159, 164, 170, 182, 183, 186,
      189, 206, 219).
- [x] Revisados los 37 que no calzaban (ver abajo); quedan 18 cerrados sin cuadrar con la regla.
- [x] `id_dcto_desde` sirve en `compras.list` (dos pruebas: 20 y 300 documentos, 0 faltantes;
      incluye el id pedido). Solo trae documentos nuevos, no cambios en antiguos.
- [ ] Medir el cupo de un día completo normal (a esta hora `compras.list` llevaba 277 de 1.500).

#### Regla del gasto de un proyecto (reproduce el «Facturas + Gastos» de Obuma)

Sumar los documentos de `compras.list` cuyo centro de costo es del proyecto:

1. Solo los que tienen cuenta contable (`compra_concepto_gasto` distinto de 0). Sin cuenta,
   Obuma no los suma (ahí caen también las declaraciones de importación, tipo 914).
2. Sin las guías (tipo 52).
3. **Con** las anuladas: su nota de crédito las compensa.
4. La nota de crédito (61) resta.
5. Tipos 0 (gasto sin documento), 35 y 39 (boletas) y 38 (boleta exenta): por el **total**. El
   resto: neto + exento. (Boletas agregadas al revisar los 37.)
6. No incluye insumos ni horas (timesheet), que Obuma suma aparte y esta lectura no trae.

#### Resultado

| | Calzan al peso (de 177 con costo en la ficha) |
|---|---|
| Cálculo actual de LICITANK | 34 |
| Regla nueva | 136 |
| Regla nueva, con las fichas que Obuma recalculó al abrirlas | **140** |
| De esos, proyectos no cerrados | **23 de 23** |

Qué pesa cada parte (sobre los 136): sin sumar anuladas, 112; sin excluir guías, 132; tipo 0 por
neto, 51. Con la regla nueva cambiaría la cifra que muestra LICITANK en 138 de 221 proyectos.

Los 37 que no calzan están todos cerrados: 20 con la ficha mayor (en el #74 son $210.000 de
horas, visto en la web; en el resto no está comprobado), 8 por menos de $5.000, 5 que calzan solo
hasta cierta fecha (probable ficha atrasada), 2 con costo en la ficha y sin documentos, y 2 con
documentos de más sin explicar.

#### Revisión de los 37 (mismo día) · resultado vigente: **159 de 177**, y **22 de 22** no cerrados con costo

La tabla de arriba es anterior a esta revisión. Con las boletas por el total se resolvieron 16 sin
abrir nada. Con OK del dueño se abrieron 4 en la web: #163, #141 y #135 muestran exactamente lo
que da la regla (fichas atrasadas) y #14 es facturas $1.639.221 + **horas** $1.791.599 = ficha.

| Quedan 18, todos cerrados | N° | Proyectos |
|---|---|---|
| Horas (timesheet), visto en la web | 2 | #74, #14 |
| Ficha mayor que facturas y gastos; probable horas o insumos, sin ver | 10 | #2, 3, 4, 8, 9, 10, 11, 12, 13, 73 |
| Con costo y sin documentos; sin ver | 2 | #6, #16 |
| Ficha menor; probable atrasada, sin ver | 4 | #33, 65, 66, 161 |

Fichas que Obuma recalculó en total al abrirlas (comprobado releyendo la lista): #135
10.448.104 → 15.405.664; #141 15.806.950 → 16.462.387; #163 8.070.268 → 8.179.512; más las 4 de
abajo. Ninguna otra cambió. El #14 no cambió.

No se encontró en el índice de la API un método para leer las horas de un proyecto.

#### El «Costo» de la ficha puede estar atrasado

Al abrir «Insumos/Gastos» en la web, Obuma **recalcula y guarda** el costo. Pasó con los 4 que
estaban distintos: #164 13.935.469 → 13.962.689; #189 1.834.542 → 1.907.823; #206 10.147.045 →
16.646.440; #219 624.006 → 0 (sin documentos en sus centros). Los cuatro quedaron iguales a lo que
muestra la web. Consecuencia: la ficha **no sirve por sí sola** como referencia en la etapa 5.

#### Documentos sin cuenta contable

74 documentos en 39 proyectos (sin contar tipos 914 y 52), $68,6 millones netos que Obuma no suma
en sus proyectos. En no cerrados: #164 y #186. Es una alerta nueva para el semáforo.

Datos y scripts (solo en este PC, fuera de git): `scripts/scratch/e0-obuma/`; tabla por proyecto
en `e0-tabla-proyectos.csv`.

### Etapa 1 — Cifras correctas (mediano) · HECHA el 2026-12-01: en GitHub (`67a63100`) y vista en licitank.cl

Visto solo mirando: Proyectos (PR-210), Comparativo del 1089 y «Pagada en parte» en 308, 708 y 1089.
Lo que quedó sin revisar y lo pendiente de compras está en `docs/memoria/compras.md`, relevo
«Obuma a la par».

Hechos 1.1 a 1.8. Comprobado con datos reales, con las escrituras bloqueadas:

- Proyectos: la cifra calza con la ficha en 158 de 176 y en 22 de 22 no cerrados; PR-210
  $11.906.847. (176 porque el #219 ya está en $0.) Los 18 restantes son los de la etapa 0.
- Negocio 1089: el cuadre queda en «Cuadra» (−$1), ningún producto «sin OC», biombo y mesa avisan
  4 u. contra 1, y los gastos ya anotados no se vuelven a ofrecer (sí los 2 nuevos del día).
- Cruce de productos, 44 negocios: «sin OC» baja de 10 a 4 y ninguno pierde su orden. El SKU solo
  cruza si lo lleva UN producto (negocio 708: tres compras de candados con el mismo).
- Pagos: de 72 OC que salían pagadas, 3 pasan a «en parte»: negocio 308 OC 4033 (faltan
  $1.606.500), 708 OC 4026 (faltan $17.316.473, la mitad exacta) y 1089 OC 4069 ($214.000). Falta
  que compras confirme cada una. Tolerancia: $100.
- 2.211 pruebas y `tsc` sin errores.

| N° | Cambio | Dónde |
|---|---|---|
| 1.1 | Aplicar la regla de la etapa 0: anuladas incluidas, sin documentos sin cuenta contable ni guías | `compras-proyectos-obuma.ts` |
| 1.2 | Tipo 0 por el total; los documentos que no suman se muestran aparte con el motivo | `compras-proyectos-obuma.ts` |
| 1.3 | Rótulo «Costo (ficha Obuma)» y subir `VERSION_SNAPSHOT` | misma librería y pantalla Proyectos |
| 1.4 | Cruce de productos: 1.º SKU, 2.º cantidad y precio; si el SKU calza y la cantidad o el precio no, mostrar «tiene OC, con diferencia» comparando totales | `compras-sku-obuma.ts`, comparativo y auditoría |
| 1.5 | Pagos: pagado contra total vigente de la OC; «Pagada en parte» con el saldo | `compras-pagos-oc.ts` y tarjeta |
| 1.6 | Monto de la tarjeta desde la OC actual, no el guardado al emitir | `compras-oc-obuma.ts` |
| 1.7 | El cuadre reconoce los gastos ya registrados y empareja factura anulada con su nota | `compras-resumen-comparativo.ts` |
| 1.8 | Sin costo ni venta por pieza (kits): no mostrar ahorro por producto; mostrarlo por el total | comparativo |

Revisar también quién más usa estas cifras: auditoría en PDF, `compras-obuma-cierre.ts`,
`resumen-gastos`, exportación a Excel.

**Pruebas:** el proyecto 210 como caso permanente (los datos de la lectura, guardados en la prueba;
resultado esperado = resumen de Obuma) y un caso por cada causa de la etapa 0.

**Listo cuando:** el 210 calza al peso con la web, y de la lista de la etapa 0 no queda ningún
proyecto sin calzar sin una causa anotada.

### Etapa 2 — Datos al día (grande)

**Requiere decisión:** hoy la regla del dueño es que `obuma_registro` es solo para el chat.

| N° | Cambio |
|---|---|
| 2.1 | Una sola sincronización alimenta la copia; Proyectos, Comparativo, Auditoría y la ficha leen de ahí. Se migra pantalla por pantalla, comparando resultado viejo y nuevo |
| 2.2 | Cada 30 min en horario hábil: lectura completa de compras, OC, centros y proyectos (detecta también cambios en documentos antiguos) |
| 2.3 | Si la etapa 0 aprueba `id_dcto_desde`: además, lo nuevo cada 10 min |
| 2.4 | Botón «Actualizar este negocio» y actualización al abrir una ficha con datos de más de 10 min, con una sola en curso a la vez |
| 2.5 | Cada pantalla dice «Actualizado hace X min»; en ámbar si pasa de 60 min o si falló la última |
| 2.6 | Corte preventivo: si a un método le queda poco cupo, se frena lo automático y se avisa; se reserva cupo para botones y emisión de OC |
| 2.7 | Una lectura incompleta o fallida **no reemplaza** la copia buena **ADELANTADO y programado el 2026-12-01** (`compras-copia-obuma-core.ts`; sin commit ni desplegar) |
| 2.8 | Documentos borrados en Obuma: detectarlos en la lectura completa y marcarlos, sin borrar historia |

**Cupo (estimación, por confirmar en la etapa 0):** límite de 1.500 consultas al día por método.
Una lectura completa de compras son unas 18. Cada 30 min de 08:00 a 20:00 son unas 432 al día;
cada 15 min serían unas 864, y sumadas al uso actual (561 en la medición del 24-nov, que incluía
pruebas) quedan muy cerca del tope. Pedir a Obuma que suba el límite.

Los pagos y las líneas de OC no se releen completos cada vez: pagos en modo incremental (ya
existe) y líneas y facturas solo de las OC que cambiaron (ya existe el control de «sin movimiento»).
Las compras Pagadas y Canceladas siguen fuera de las consultas automáticas por negocio; si en la
lectura completa cambia un documento suyo, se avisa y no se reabre solo.

**Listo cuando:** un cambio hecho en Obuma en horario hábil aparece en menos de 30 min (probado
con cambios reales del equipo) y el uso diario queda bajo el 80 % del cupo durante una semana.

### Etapa 3 — Semáforo guía (mediano)

Una sola librería de reglas (sin IA, con pruebas). La usan la ficha, la lista de Compras, el
cierre y el control diario. Cada alerta dice: qué pasa, cuánto afecta, dónde se corrige
(Obuma o LICITANK), pasos y enlace.

| Regla | Color | Dónde se corrige |
|---|---|---|
| Nota de crédito sin su factura en el proyecto, o factura anulada sin su nota | Rojo | Obuma |
| Factura anulada sin factura nueva y con OC vigente | Rojo | Obuma / proveedor |
| Documento de esta licitación en otro proyecto o sin centro de costo | Rojo | Obuma |
| Compra sin proyecto vinculado | Rojo | LICITANK / Obuma |
| OC sin factura | Amarillo; rojo al cerrar | Proveedor / Obuma |
| Factura en el proyecto sin OC enlazada | Amarillo | Obuma |
| Documento sin cuenta contable (Obuma no lo suma al proyecto) | Rojo | Obuma |
| Cantidad o precio de la OC distinto de lo aprobado | Amarillo | LICITANK (confirmar) u Obuma |
| Pago registrado menor o mayor que la OC | Rojo al cerrar | LICITANK |
| Gasto de Obuma que no está en Gastos extra, o repetido | Amarillo | LICITANK |
| Posible factura u OC duplicada | Rojo | Obuma |
| Datos de Obuma atrasados | Amarillo; rojo al cerrar | LICITANK (actualizar) |

- **Freno al cierre:** `cambiarEstadoCompra` (`compras-estado.ts`) no deja pasar a «Cerrada
  (facturada)» con rojos. Excepción: motivo escrito, quién y cuándo, y solo quien tenga el permiso.
  Antes hay que listar **todos** los caminos que cierran (automáticos incluidos).
- **Antes de emitir** una OC o registrar un gasto: avisar si ya existe una parecida.
- **Prevención:** emitir las OC desde LICITANK (ya llevan proyecto y SKU) y, cuando haya que
  cambiarlas en Obuma, que LICITANK pida confirmar la diferencia.

**Listo cuando:** en el 210 salen las alertas reales y ninguna falsa, y se probó con al menos
10 negocios junto a quien hace las compras.

### Etapa 4 — Historial «Qué pasó en Obuma» (mediano)

- [ ] Al sincronizar, comparar antes y después y guardar cada cambio: documento nuevo, anulado,
      borrado, cambio de monto, de estado, de proyecto, de enlace OC–factura y pagos.
- [ ] Línea de tiempo en la ficha, en lenguaje simple, con la hora de Obuma si viene y la hora en
      que LICITANK lo detectó. **No dice quién lo hizo** si la API no lo entrega.
- [ ] Aviso al encargado solo por cambios que abren o cierran una alerta, agrupados (sin repetir),
      usando el sistema de avisos que ya existe.
- [ ] La primera carga no genera historial ni avisos.

El historial empieza el día en que se active; lo anterior no se puede reconstruir completo. Dos
cambios hechos entre dos consultas se ven como uno.

### Etapa 5 — Control diario (chico)

- [ ] (La ficha puede estar atrasada: ver etapa 0; no usarla sola como referencia.)
- [ ] Cada noche: comparar el gasto calculado de cada proyecto con la ficha de Obuma (solo después
      de que la etapa 0 explique cuándo la ficha sirve de referencia).
- [ ] Pantalla «Descuadres»: negocio, monto, causa, desde cuándo y responsable.
- [ ] Avisar solo lo nuevo. Un descuadre sin causa conocida se revisa y se transforma en una
      regla y una prueba: así no vuelve sin que se note.

## 4. Multiempresa

- Tablas nuevas (historial de cambios, excepciones de cierre) con `cliente_id` e índice que empiece
  por él; el cliente sale de la sesión y cada id se valida.
- Hoy el token de Obuma es uno solo (`.env`) y varias tablas son de Grupo ICA (`obuma_compras`,
  `obuma_proyectos_snapshot` guarda una sola fila). La copia única de la etapa 2 debe quedar por
  cliente; el token por cliente es un paso aparte y se deja anotado.
- Un cliente sin Obuma no ve estas alertas ni queda frenado al cerrar.
- El cupo de consultas se cuenta por cuenta de Obuma.
- Migraciones: desde la 215 en adelante, verificando con `scripts/scratch/chequear-migraciones.mjs`.

## 5. Cómo se despliega sin romper

- Etapa 2 y 3 con interruptor para volver atrás.
- El freno al cierre parte **solo avisando** una semana; después bloquea.
- Nada de este plan escribe en Obuma. No llamar nunca los métodos GET que borran o modifican
  (`docs/obuma/GUIA-API.md`, sección 8).
- Ojo: el PC de desarrollo usa la base de datos real por el túnel; las pruebas de escritura van en
  la base local.

## 6. Riesgos

| Riesgo | Qué se hace |
|---|---|
| La regla de anuladas tiene casos que no conocemos | Etapa 0 y control diario |
| Se agota el cupo y se bloquea la emisión de OC | Contador, corte preventivo y reserva |
| Demasiadas alertas y el equipo las ignora | Pocas en rojo, agrupadas; probar con quien compra |
| El freno al cierre traba trabajo legítimo | Semana de solo aviso y excepción con motivo |
| Obuma cambia su API o se cae | Se conserva la última copia buena y se muestra su edad |

## 7. Decisiones del dueño

1. ¿La copia de Obuma pasa a alimentar las pantallas, y no solo el chat? (etapa 2)
2. ¿Cada 30 min en horario hábil es suficiente para partir? ¿Qué horario y qué días?
3. ¿El semáforo frena el cierre? ¿Quién puede saltarlo con motivo?
4. ¿Quién recibe los avisos de cambios y descuadres?
5. ¿Se pide a Obuma subir el límite y ofrecer avisos automáticos de cambios?

## 8. Pendiente de datos del caso 210 (equipo de compras)

- Confirmar si se compraron 4 biombos y 4 mesas, o 1 de cada uno.
- Revisar el comprobante de los $214.000 de la OC 4069 y registrarlo si corresponde.
- No mover nada del proyecto 210 en Obuma por la factura 81227: está bien.
