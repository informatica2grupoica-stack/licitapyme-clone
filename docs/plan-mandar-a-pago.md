# Plan: «Mandar a pago» en cada OC

Estado: etapas 1 y 2 hechas en local, sin desplegar; la unión con el banco de la etapa 3 quedó incluida en la 2 (28-dic-2026). Lo vigente está en `docs/memoria/compras.md`. Pedido del dueño: el asistente de compras manda a pago una o varias OC (completas o con abono); los administradores y John González (contador) aprueban, pagan en el banco y suben el respaldo. Se parte por la Etapa 1, y el dueño la prueba con su perfil de administrador.

**Cambio del 30-dic-2026:** lo sube al banco el mismo asistente que lo manda (`compras_pagar_propios`); John deja de ser un paso. Manda lo escrito en `docs/memoria/compras.md`.

## Cómo está hoy (revisado en código y base, solo lectura)
- Cada OC tiene «Registrar pago» (`app/negocios/[id]/RepartoAdminCard.tsx`): anota un pago **ya hecho**, con comprobante. No existe un paso previo de «hay que pagar esto».
- La tarjeta de la OC está escrita dos veces en ese archivo: OC con tarjeta de proveedor, y `listaPagos` (OC propias y hechas directo en Obuma). El botón va en las dos.
- El permiso `compras_administracion` **no separa** a quien pide de quien paga: lo tienen John (30), Carolina Sepulveda (21), Maria Elena Álvarez (20) y Carla Campos (31). Hace falta uno nuevo.
- Proveedores activos: 609; 523 enlazados a Obuma, 401 con compras anteriores y solo unos 120 con N° de cuenta (casi todos leídos de Obuma). En la mayoría habrá que pedir los datos bancarios.

## El recorrido
**Por revisar → Subido al banco → Pagado** (corregido por el dueño el 28-dic-2026: John NO paga; sube el pago al banco y el jefe entra a su cuenta y lo realiza). «Subido» no es pagado: la OC sigue con saldo y no se registra ningún pago hasta que el jefe lo hace. Salidas: **Devuelto** (con motivo; el asistente corrige y reenvía) y **Anulado** (lo retira quien lo pidió, mientras no esté aprobado).

LICITANK no transfiere plata: la transferencia la hace la persona en el banco.

## Etapa 1 — Asistente de compras (primero)
1. **Botón «Mandar a pago» en cada OC** con saldo. No sale si está pagada, anulada, anotada como gasto extra o ya cubierta por otra solicitud.
2. **Una o varias:** casilla en cada OC y barra «Mandar 3 a pago · $X». Es un solo envío, pero cada OC queda como solicitud propia, para poder aprobar una y devolver otra. En esta etapa, las OC son de la misma licitación.
3. **Formulario por OC:**
   - *Pago completo*: el monto es el saldo y no se edita.
   - *Abono*: monto obligatorio, mayor que cero y menor que el saldo.
   - *Razón*: obligatoria siempre. Adjunto opcional (cotización, factura, correo del proveedor).
   - Montos **con IVA** y rotulados así, porque es lo que se transfiere.
4. **Revisión del proveedor**, a la vista antes de enviar:

   | Revisión | Si falla |
   |---|---|
   | RUT con dígito verificador correcto | No deja enviar |
   | Es el mismo proveedor de la OC | No deja enviar |
   | Existe en Obuma o en el catálogo | Avisa y pide confirmar |
   | Le compramos antes: cuántas OC, monto, última fecha | Avisa «Primera compra a este proveedor» |
   | Tiene datos bancarios | Avisa «Faltan datos para transferir» |

   Usa los datos de Obuma ya guardados; solo consulta en vivo si el RUT no está (cupo diario). Los extranjeros comparten RUT genérico: se revisan por su ficha de Obuma.
5. **Estado en la OC:** «Por aprobar $X, lo pidió Carolina el 28-dic», «Devuelto: motivo», «Pagado».
6. **Contra pagos dobles:** saldo disponible = total a pagar − pagado − solicitudes abiertas. Se calcula en el servidor, dentro de una transacción.
7. **Aviso** en la campana a quienes pueden pagar.

### Cambios técnicos
- `docs/migration-233-solicitud-pago.sql` y su script: tabla `compras_solicitud_pago` con `cliente_id`, negocio, folio, proveedor (nombre, RUT, id), tipo (COMPLETO/ABONO), monto, razón, adjuntos, revisión del proveedor al enviar, estado, quién y cuándo en cada paso, motivo de devolución, `pago_id` y `lote`. Índice por `cliente_id, estado`.
- `app/lib/compras-solicitud-pago-core.ts` (reglas puras con pruebas) y `compras-solicitud-pago.ts` (base).
- Ruta `app/api/compras/[negocioId]/solicitudes-pago` (ver, crear una o varias, anular). Acceso con `puedeOperarReparto`, comprobando que el negocio sea de la empresa de la sesión.
- Pantalla: componente nuevo usado en las dos tarjetas; no se agranda más `RepartoAdminCard.tsx`.

### Cómo se comprueba
- Pruebas: abono igual o mayor que el saldo, dos envíos de la misma OC, varias OC con una inválida (no se guarda ninguna), RUT malo, OC anulada, negocio de otra empresa.
- En la BD local (3308), no en producción: enviar una OC completa, un abono y tres juntas.
- Después, el dueño lo prueba con su perfil.

## Etapa 2 — Administradores y John: aprobar y pagar
- Permiso nuevo `compras_pagar` («Aprobar y pagar OC»): todo administrador lo tiene; a John se le marca en Editar permisos. No va escrito el nombre de nadie en el código.
- Pantalla **Compras → Pagos por hacer**, de todas las licitaciones: licitación con link, proveedor, OC, factura, monto, razón, revisión del proveedor y datos para transferir con botón de copiar.
- Acciones: **Aprobar**, **Devolver** con motivo y **Marcar pagado**, con fecha y un respaldo: archivo **o** texto (N° de operación). Se aprueba y paga una o varias.
- «Marcar pagado» registra el pago con `registrarPagoOc`: la OC cambia sola a pagada o pagada en parte, y el asistente recibe el aviso. Hoy ese registro exige archivo; hay que admitir el respaldo en texto.

### Cómo se sube al banco (28-dic-2026; solo administradores y John revisan y suben; el jefe realiza el pago en el banco)
- Reemplaza lo de arriba: las acciones son **Subido al banco** (texto o adjunto, quién y cuándo), **Devolver** con motivo y **Pagado**. Pagado se marca cuando la transferencia aparece en «Buscar pagos», o a mano con respaldo. Al subir, aviso a los administradores: «hay N pagos por $X esperando en el banco».
- La conexión actual con los bancos es SOLO LECTURA y se mantiene así: LICITANK no entra a transferir ni guarda claves para eso. Quien aprueba lo hace en el banco con su propia clave.
- Pagos a OC ya unidos (may–dic 2026): Security 90 por $399 MM, ninguno sobre $7.000.000 y 38 de ese monto exacto; BancoEstado 322 por $458 MM, ninguno sobre $5.000.000. Parecen topes por transferencia: confirmar. La pantalla debe proponer los tramos (OC de $15.624.700 = 7 + 7 + 1,6 MM).
- Opción A: datos para copiar y tramos, transferencia a mano. Funciona sin pedir nada al banco.
- Opción B: archivo de nómina que se sube al portal y se autoriza ahí. Falta la plantilla real del banco y saber si el contrato lo incluye; no inventar el formato.
- Opción C: API de pagos de Security (existe especificación pública). El dueño ya descartó la API de BICE por cara.
- Asunto sugerido «OC 4169 PR 214»: así «Buscar pagos» lo encuentra y cierra la solicitud solo.

## Etapa 3 — Cruce con el banco
- Si «Buscar pagos» encuentra la transferencia de una solicitud, la une y la cierra, sin crear un segundo pago. Hasta entonces, un pago con respaldo en texto y el mismo pago leído del banco podrían quedar repetidos; **la Etapa 2 no se despliega sin esta protección**.
- Enviar en un lote OC de varias licitaciones, si hace falta.

## Decisiones del dueño
1. **«Registrar pago» para los asistentes.** Propuesta: cuando funcione la Etapa 2, queda solo para quien puede pagar. Si no, se podría saltar la aprobación. Ojo: Carla Campos ha registrado 61 pagos y perdería ese botón, salvo que también reciba el permiso.
2. **Aprobar y pagar.** Propuesta: John puede hacer las dos cosas, sin exigir una segunda persona.
3. **Pagar sin factura.** Propuesta: se permite, con el aviso «Todavía sin factura», porque muchos proveedores piden anticipo.

Multiempresa: todo por `cliente_id`; sin Obuma, la revisión usa el catálogo propio.
