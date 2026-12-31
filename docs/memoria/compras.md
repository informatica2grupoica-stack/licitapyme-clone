# Compras

Pantalla principal: `/compras/[negocioId]` (`ComprasChrome.tsx`). Traspasado desde la memoria
personal el 2026-10-27; las fechas son de cuando se decidió.

> Historial: `docs/memoria/historial/compras.md` (no leerlo entero: buscar con grep el código de licitación, negocio o archivo).
> «Sin commit / sin desplegar» vale solo para el día en que se escribió: comprobar con `git log`.

## 2026-12-31 · La tabla de una OC emitida es un reflejo de Obuma, línea por línea (sin commit ni desplegar, sin migración)

**Decisión del dueño:** con «Actualizar desde Obuma» la orden se tiene que ver igual que en Obuma. Antes, una línea de 2 rotomartillos salía en dos filas de 1.
- **Regla:** cada fila es una línea de Obuma, con su nombre, SKU, cantidad, precio y orden (`lineasOc`, reemplaza a `lineasSueltas`; `lineasParaTarjeta` devuelve `porLinea`). Debajo dice qué productos de la licitación cubre. El total es la suma de esas líneas.
- Un producto de la tarjeta que no esté en ninguna línea sale al final, con aviso, y no suma (hoy ninguno). Siguen los avisos «se piden: N», «cotización: $X» y «También está en la OC X». Las tarjetas «Sin emitir» y las OC hechas directo en Obuma no cambian.
- **Verificado:** en las 125 OC emitidas, con datos reales en solo lectura, las líneas son las mismas que en Obuma; batería completa y tipos; tabla de la 4187 vista a 1366, y sin desborde a 800 y 375. No visto con sesión real.
**Multiempresa:** regla común, sin datos de empresa en el código.

## 2026-12-31 · Avisos al elegir, aprobar y emitir: «Ya va en otra orden» (sin commit ni desplegar, sin migración)

**Decisión del dueño:** el sistema deja seguir con la licitación y da alertas. **Regla:** estos avisos nunca impiden elegir, aprobar ni emitir.
- **Ya va en otra orden:** un producto de la compra elegida que está en una OC vigente (no anulada) de OTRO proveedor. Sale al elegir la compra, en «Aprobación y SKU», en la revisión antes de emitir y en la tabla de la OC. `productosEnOtraOc` (`compras-en-otra-oc-core.ts`, puro) y `productosYaEnOtraOc` (`compras-oc-obuma.ts`, solo lee la base, no gasta cupo de Obuma).
- **Fuera de esta compra:** en «Aprobación y SKU», los productos sin proveedor elegido (1356: la placa compactadora). Al elegir ya se avisaba.
- OC emitida por Licitank: se reconoce por el producto. OC hecha en Obuma: por el SKU, si no es genérico ni lo comparten dos productos. El proveedor se compara por RUT; si falta uno, por el nombre aunque venga cortado o con una letra distinta (308: Dercomaq, Henan Saloni).
- **Verificado:** tipos, batería completa, y las compras elegidas reales en solo lectura: avisan 2 (1356: sierra, OC 4187; 142: aire acondicionado de Fuenzaclima, OC 3962 de Climatec). Pantallas con los datos de 1356, a 1366; el aviso de aprobación también a 375. No visto con sesión real.
**Multiempresa:** regla común, sin datos de empresa en el código.

## 2026-12-31 · OC 4187 (727202-72-LP26, negocio 1356): la tarjeta no cuadraba con Obuma (sin commit ni desplegar, sin migración)

**Decisión del dueño:** lo que está en Obuma es lo que corresponde (2 rotomartillos, $810.165 neto).
**Causa:** en una OC emitida, precio y subtotal salían de Obuma y la CANTIDAD de la compra elegida (1 × $42.008 = $84.016). Una línea elegida después con otro proveedor (730, a REPRESENTACIONES VAL) no se mostraba ni se sumaba (total $695.081).
- `lineasParaTarjeta` (`compras-oc-lineas-core.ts`): cantidad, precio, subtotal y SKU salen de la misma línea de Obuma; si la compra pide otra cantidad, dice «se piden: N». Las líneas sin producto en la tarjeta salen al final (`lineasSueltas`), con aviso si el producto ya está en otra OC. **Regla:** el total de la tarjeta es el de la orden.
- `repartirLineasOc`: si los productos son idénticos (SKU de la línea y misma cantidad), entran los que alcanzan y queda pendiente solo lo que falta. Antes quedaban todos pendientes. También suma si la línea sube después.
- **Verificado:** 3.167 pruebas y tipos; las 125 OC emitidas, con datos reales en solo lectura, suman igual que Obuma (antes 122); tabla vista a 1366 con los datos de la 4187.
**Pendiente:** desplegada y actualizada la 4187 (31-dic): queda «Sin emitir» 1 rotomartillo (1152, APR La Calera). «Eliminar» no lo saca y está bien: las bases piden 3 (Punta Azul, La Calera y el último APR; el 1152 se agregó el 11-dic porque faltaba) y la OC trae 2. Falta que el dueño decida: agregarlo a la 4187 o comprarlo en otra parte. La sierra inalámbrica (730, se pide 1) está en la 4187 ($115.084) y en la 4188 ($330.076, ya pagada). **Decisión del dueño (31-dic):** la placa compactadora (790) ya no se compra a MARSELLA. Ya no está en la OC de Obuma ni en la compra elegida; falta otro proveedor (la de MARSELLA era una Lifan a $538.287 neto; ojo: los $148.655 de venta son iguales en todas las filas por ser suma alzada, no son el precio de la placa, y su SKU 6026434286 sigue guardado en el producto).
**Multiempresa:** regla común, sin datos de empresa en el código.

## 2026-12-31 · «Mandar a pago» ordenado y sin razón del pago (sin commit ni desplegar, sin migración)

**Decisión del dueño:** la razón del pago no se usa: no se pide al mandar ni se muestra en ninguna parte (orden, «Pagos por hacer», buscador). No volver a proponerla. La columna `razon` sigue en la base con las antiguas; las nuevas quedan vacías.
- **Ventana, en este orden:** proveedor y lo que hay que mirar (bloqueo, avisos, riesgo rojo o amarillo) → total, ya pagado y falta, con barra → cada pago hecho (fecha, banco, N° de transacción, monto) → cuánto mandar → cuenta → lo que está bien del proveedor. Dice «Llegará a «Pagos por hacer»».
- **Regla:** cada pago sale una sola vez. Una transferencia del banco con la misma fecha y monto que un pago de la orden no se repite; las demás van en «Últimas transferencias a este proveedor por otros pagos». El asunto solo se escribe si no nombra la orden (`leerNota`).
- Quién mandó el pago y sus archivos se siguen viendo. Admin y usuario normal ven lo mismo, salvo el detalle de la revisión del proveedor.
- **Verificado:** batería completa (3.164), rutas reales en la base local (`_prueba-propios.mts`) y pantalla con datos de ejemplo de la OC 4168: 1366 (admin y usuario normal), 800 con problemas y 375 oscuro; «Pagos por hacer» a 1800. El dueño la vio con su sesión y la aprobó.

## 2026-12-30 · Pagos por hacer: lista de licitaciones, pantalla por licitación y ventana por OC (sin commit ni desplegar, sin migración)

**Decisión del dueño (aprobó la maqueta):** todo vive dentro de su licitación y **nada se despliega hacia abajo**. `/compras/pagos` = una tarjeta por licitación, 4 por línea (pedido del dueño; menos en paneles angostos); `?licitacion=<negocio>&ver=subir|proceso|pagado|sin` = su pantalla; cada OC abre una ventana. Se fueron las pestañas Por revisar / En el banco / Cerrados: ahora son los cuadros **Por subir, En proceso de pago, Pagado y Sin mandar a pago**.
- **Regla (`cuadros-pago-core.ts`):** una orden sale en cada cuadro donde tiene plata, para que la lista sume el monto del cuadro. Pagada a medias sale en «Pagado» (en parte) y en «Sin mandar a pago». Un pago rechazado vuelve a «Sin mandar a pago», con su motivo. Quien ve solo sus pagos ve los de otros como «Lo mandó otra persona», sin abrirlos.
- **Qué licitaciones salen (decisión del dueño):** solo las que tienen alguna OC mandada a pago desde LICITANK, no todas las que tienen OC (hoy 3 de 60). Las cerradas siguen 30 días (`DIAS_CERRADAS`).
- **Lo que está en rojo se lee en la lista de licitaciones** (p. ej. pagado y con plata esperando firma), sin entrar.
- Los avisos y los enlaces desde la orden abren la licitación y el cuadro que corresponde. Subido el último pago, pasa a «En proceso de pago».
- Archivos: `AvanceLicitacion.tsx`, `VistaPagos.tsx`, `page.tsx`. No cambian datos, permisos ni validaciones.

**Verificado:** pruebas (3.155); con datos reales de las 3 licitaciones en una página temporal, a 1366 y 800 (claro) y 375 (oscuro): cifras, ventanas encima de otras y Escape. **Sin ver:** con sesión real, el robot, y subir, rechazar o registrar de verdad.

## 2026-12-30 · Cada asistente sube al banco los pagos que manda; ya no pasan por John (sin commit ni desplegar, sin migración)

**Decisión del dueño:** el asistente que manda el pago hace todo hasta dejarlo en el banco; el jefe lo sigue autorizando ahí. **Una cuenta nueva no necesita un administrador:** la corrobora el mismo asistente y deja un comentario de respaldo (mínimo 10 letras). Sin comentario no se sube, ni con el robot ni con la extensión.
- **Permiso nuevo `compras_pagar_propios`** («Subir sus propios pagos»), en `alcancePagos` (`api-auth.ts`): `todos` (administradores y `compras_pagar`), `propios` o ninguno. `compras_pagar` ahora se llama «Subir los pagos de todos». Con «propios» no se ven ni tocan los pagos de otros (`exigirPropios`, también en la extensión), ni se rechaza, ni se registra o quita un pago a mano.
- **En la orden:** el botón dice «Pagar» y lleva a «Pagos por hacer». No se avisa «nuevo pago por subir»; las alertas en rojo siguen. Sin el permiso, todo sigue como antes («Mandar a pago»).
- **Cuenta nueva** = nunca se vio un pago a esa cuenta (`cuentaNueva` y paso `corroborar` en `pauta-pago-core.ts`). Vale para cualquiera que suba. Se guarda en `revision_json.confirmada` y sirve para los próximos pagos a esa cuenta mientras no aparezca otro aviso. A extranjeros no se les pide: no se sabe a qué cuenta se les pagó.
- **Aviso al jefe** al subir: dice si la cuenta es nueva, quién la corroboró y su comentario, si se aclaró una duda del banco y qué quedó sin revisar (`paraElJefe`).
- **Retirar** ya no se puede si el pago se llenó o se vio en el banco: lo rechaza un administrador.
- **Verificado:** `scripts/scratch/_prueba-propios.mts` (rutas reales, base local, dos asistentes, 42 casos), toda la batería y la pantalla con el perfil de prueba (1366 y 375 px, claro). **Sin probar** en los bancos reales ni con una sesión real.
- **Comparten el usuario del banco y se turnan** (dueño, 2026-12-30): no pueden entrar las dos al mismo tiempo. Cada una con SU sesión de Licitank en su Chrome: la extensión muestra los pagos de esa sesión. La que entra y lee el banco pone al día los pagos de las dos; el pago queda subido a nombre de quien lo llenó, o de quien lo mandó si se escribió a mano (`quienCargo` en `banco-estado-cargadas.ts`). Prueba: `scripts/scratch/_prueba-turnos.mts`.
- **Pendiente:** publicar; marcar el permiso en Usuarios a **Carolina Sepulveda y Maria Elena, solo ellas dos (decisión del dueño, 2026-12-30)**, y después quitarle a John «Subir los pagos de todos»; confirmar que el usuario del banco que comparten prepare y no autorice, e instalar la extensión en los dos Chrome. Security usa el robot, con la cuenta del servidor.
- **Multiempresa:** todo por `cliente_id` y por permiso, sin nombres en el código.

## 2026-12-30 · Ver todo el ciclo del pago en solo lectura (en el commit 84f75e05, sin migración)
**Decisión del dueño:** Carla Campos (Auditor de Compras) «no manda pagos, solo lectura: puede ver todo el ciclo pero no realizar acciones».
**Regla:** casilla nueva `compras_pagos_ver`, «Ver pagos y conciliación (solo lectura)», en Usuarios → Permisos → Compras. Vale aunque tenga todo Compras y «Administración»; si además puede subir pagos, manda ese permiso.
- **Ve:** «Pagos por hacer» (los de todos), Conciliación y, en cada licitación, el estado de lo mandado, los pagos hechos y lo que calza en el banco.
- **No hace:** mandar a pago, retirar, subir, rechazar, registrar, buscar o repartir en el banco, enviar lecturas de BancoEstado ni marcar hitos de pago. Sin botones, y el servidor lo rechaza (`soloVePagos` en `api-auth.ts`, aparte de `alcancePagos`; en pantalla, `soloMiraPagos`).
- El resto de su perfil (SKU, OC, logística, entrega, cierre) no cambia. No hay que encenderle «Sin pagos».
- Quien solo mira ve la cuenta del proveedor sin haber leído el banco antes: ese freno es para quien paga.
**Verificado:** pruebas; rutas reales en la base local con los permisos de Carla (todas las acciones rechazadas, ningún pago cambió; sin la casilla, todo sigue como antes): `scripts/scratch/_prueba-solo-ver.mts`; las dos pantallas con datos locales a 1366. **Sin ver:** su sesión real.
**Casilla encendida a Carla (31) en producción el 30-dic-2026**, a pedido del dueño; lo demás de su perfil igual (respaldo `scripts/scratch/perfil-31-prod-*.json`).
**Decisión del dueño:** sigue pudiendo editar proveedores, también su cuenta bancaria («no, déjalo»). No volver a proponerlo.

## 2026-12-30 · Alerta de pago en rojo, y empresa de menos de 1 año en rojo «En revisión» (sin commit ni desplegar, sin migración)

**Regla (dueño, «entre más alertas mejor»):** un pago en rojo se avisa siempre. Rojo = quiebra, término de giro, no puede facturar, cuenta de otro RUT, u otra cuenta en la cotización sin pago previo. La empresa de menos de 1 año pasa de amarillo a **rojo, «En revisión»**; un administrador la sigue autorizando con motivo.
- `avisos-pago-rojo.ts`: avisa al mandar el pago y cada 20 minutos (cron `compras-asignacion`, de 8 a 21 h), por si se pone rojo después. También los ya subidos: «que el jefe no lo apruebe hasta revisarlo».
- Llega a los administradores, a quien paga, a quien lo subió y a quien lo mandó, por campana, ventanita, teléfono, correo y WhatsApp. Una vez por motivo y cuenta (`revision_json.avisoRojo`).
- `pauta-pago-core.ts`: `rojos` = solo lo que lo deja en rojo; `textoRojo` = la frase del aviso.
- **Verificado:** pruebas; los 8 pagos abiertos reales con la escritura bloqueada (hoy ninguno en rojo) y los mismos con otro RUT simulado. **Sin ver:** la pantalla con sesión real, ni un aviso enviado de verdad.

## 2026-12-30 · Pagos por hacer agrupado por licitación y proyecto, con su avance (sin commit ni desplegar, sin migración)
**Pedido del dueño:** ver la licitación, su proyecto, el avance de lo pagado y la lista de pagos de esa licitación. Cada licitación es una sección: código con enlace, proyecto de Obuma (`compras_reparto_administrativo.carpeta_proyecto_id`), % pagado y barra (pagado · en el banco sin realizar · por revisar · sin mandar a pago). «Ver órdenes y pagos» abre todas sus OC con cada pago hecho. (Reemplazado el mismo día: ya no se despliega, ver arriba.)
**Cómo se calcula:** `avance-pagos-core.ts` con `estadoPagoOc` (la regla de siempre), sobre TODAS las OC de la licitación, no solo lo de esta pantalla. Con IVA. Las cuatro partes suman lo que se debe; lo pagado de más, lo pagado en órdenes que no cuentan y las OC sin total se avisan aparte. Los filtros cambian los pagos que se ven, no el avance. Una licitación aparece solo si tiene algún pago en la pestaña.
**Verificado:** 6 pruebas nuevas; cifras cruzadas con la base del VPS (727202-72-LP26: $70.544.963 de $115.070.246, 61 %); visto con esos datos a 1366 y 800 (claro) y 375 (oscuro) en una página temporal. **Pendiente:** verlo con sesión real y que el dueño lo apruebe. Multiempresa: parte de las solicitudes del cliente, sin datos escritos en el código.

## 2026-12-30 · Pagos por hacer: el pago se lee por etapas (sin commit ni desplegar, sin migración)

**Pedido del dueño:** ver el pago por etapa en vez de tres bloques que repetían la misma transferencia.
- «En qué va el pago»: **Falta subir → Subido, pendiente → Realizado**, cada una con su monto; juntas suman el pago. Un pago devuelto sale «Rechazado», con su motivo. Reemplaza «Subido a…», «Vistos en el banco» y «En Security».
- `etapas-pago-core.ts` junta «Estado de transferencias» con los movimientos leídos: cada transferencia sale una vez, con sus dos números. Una pendiente pasa a realizada solo si los movimientos se leyeron después. No cambia ninguna regla de pago.
- Lo que escribió quien lo subió se muestra, salvo que solo repita números que ya están en la lista.
- **Verificado:** pruebas; los 16 pagos reales, solo leyendo, suman y calzan con «Falta cargar»; pantalla con datos disfrazados (1627, 1366, 800, 375 px y oscuro). Sin ver con sesión real.
- **«Rechazar» (decisión del dueño):** un administrador, o quien sube los pagos de todos, rechaza con motivo lo que mandó un asistente; a él le llega el aviso y tiene que **mandarlo de nuevo**. Es lo que antes decía «Devolver» (en la base sigue `DEVUELTO`). En la OC se ve «Rechazada, hay que mandarla de nuevo», con el motivo y el botón «Mandar de nuevo». Lo rechazado no cuenta para el saldo ni para el tope del primer pago.
- **Transferencias rechazadas en el banco: no se detectan (decisión del dueño).** Por lo general se eliminan en el banco. Security muestra «Eliminadas» y «Expiradas», y `leerCargadas` las descarta.
- Lo del rechazo se vio en pantalla con datos inventados; no se rechazó ni reenvió un pago de verdad.

## 2026-12-30 · Pagos por hacer: «Falta revisar» (sin commit ni desplegar, sin migración)

**Regla (dueño):** las señales de riesgo de la factura NO bloquean el pago, pero alguien tiene que verificarlas.
- El pago queda amarillo («Falta revisar: posible factura repetida») hasta que alguien aprieta «Ya lo revisé». Queda quién y cuándo (`revision_json.verificado`); si aparece otra señal, se pide de nuevo. Se puede subir igual: la ventana de subir y la extensión solo lo recuerdan.
- Señales (`revision-pago-core.ts`): sin factura · facturas que suman más que la orden · otra factura del proveedor casi igual (±1 % o $100, 30 días, sin contar anuladas ni las de otra orden) · otro pago casi igual por otra orden · folio menor que 50, fuera de orden o con salto · cambió el número de la dirección entre facturas.
- Solo se muestran, sin pedir revisión: el giro de su última factura y hasta cuándo se puede reclamar (8 días corridos).
- Lee la copia de Obuma (`revision-pago.ts`): sin IA y sin cupo. Si no se puede leer, lo dice; nunca queda verde por una falla.
- Ya existían y siguen igual: proveedor nuevo, cambio de cuenta, y lo que sí frena (cuenta de otro RUT, quiebra, término de giro).
- **Medido solo leyendo:** habría avisado en 39 de 348 OC facturadas desde marzo (sin contar cambio de dirección ni «sin factura»).
- **Verificado:** pruebas, pantalla con datos disfrazados (1366, 800, 375 px y oscuro) y guardado con la escritura interceptada. NO se ha guardado una revisión real.
- **Quedó fuera:** F29, F22 y anotaciones del SII (no hay fuente automática); representante legal; recepción conforme (casi nadie la anota: 3 productos «En bodega»). **Pagos partidos bajo un monto de doble firma: no aplica (dueño, 30-dic-2026).** No hay doble aprobación por monto: el asistente manda el pago desde la OC y él mismo lo sube al banco (desde el 30-dic-2026; antes, John) y el jefe lo autoriza ahí, sea del monto que sea.

## 2026-12-30 · Proveedores: «Completar datos» (sin commit ni desplegar)

**Regla (dueño):** se proponen las cuentas ya pagadas, las de cotizaciones y el contacto de cotizaciones y facturas; solo se llenan vacíos y nada se guarda sin que una persona lo acepte.
- Botón en Proveedores → `/compras/proveedores/completar`, con cuatro pestañas: «Ya les pagamos» (se guardan juntas; si hay varias cuentas, se elige), «En su cotización» (de a una, comparando con el PDF), «Contacto» y «Por pedir».
- Usa `banco_cuenta_pagada` y las cotizaciones ya leídas: no gasta IA ni consulta a Obuma. `completar-proveedores-core.ts` arma la propuesta; el servidor la rearma al guardar y no pisa un dato existente. Queda en el historial de dónde salió.
- **Contacto desde facturas:** correo y teléfono de la última factura de cada proveedor (XML ya guardado, sin cupo de Obuma; unos 5 s la primera vez, después en memoria). Los correos que parecen del contador salen sin marcar.
- **Relleno = vacío** (`esRelleno`: «xxxxxx», «a@a.cl», «SIN CONTACTO», «000000»). Se puede reemplazar, y al sincronizar Obuma ya no lo vuelve a escribir. Un dato real mal escrito («ventas.empresa.cl») no se toca: se corrige a mano.
- Sin tipo de cuenta se acepta solo si ya se le transfirió. Extranjeros, RUT inválido y nuestras empresas no llevan propuesta de cuenta.
- La lista de Proveedores cuenta como «con cuenta» solo la que tiene número, en Obuma o en LICITANK. Sincronizar con Obuma ya no borra el contacto cuando Obuma no lo trae.
- **Verificado:** guardado, permisos, dos personas a la vez y pantalla (1366, 800 y 375 px) contra la base local con cuentas inventadas. En producción solo se leyó: **no se ha guardado ningún dato real**. Al 2026-12-30 hay 197 cuentas y 139 contactos por aceptar.
- **Pendiente:** 302 proveedores sin cuenta en ninguna parte (119 con compras del último año). Falta decidir si se les pide con un correo preparado.

## 2026-12-30 · Pagos por hacer: semáforo rojo, amarillo y verde (sin commit ni desplegar)

**Regla (dueño):** rojo = no pasa · amarillo = le falta algo · verde = todo comprobado y listo para subir. Decir en pocas palabras qué falta, sin detalles. Lo amarillo NO bloquea, salvo una cuenta nueva sin corroborar (ver la entrada de arriba).
- «Listos para subir» trae solo verdes; lo amarillo va en «Les falta algo» («Falta confirmar la cuenta», «Falta el correo del proveedor», «Falta elegir el banco»). El color va en el texto y en un punto más grande, también en el título del grupo.
- `pauta-pago-core.ts`: `falta` es la frase corta; `motivosPropios` deja fuera los genéricos (primera compra, cuenta sin pagos, no está en Obuma, revisión incompleta). Quien no es admin ve solo los propios, p. ej. «Antes se le pagó a otra cuenta…»; el admin los ve todos. La extensión dice lo mismo.
- Al anotar con quién se habló, el pago pasa a verde. No pasar las pruebas ahora es rojo (antes negro). Falta la cuenta: amarillo. Falta autorizar: rojo, «En revisión» (cambiado el mismo día).
- **Visto** en local con pagos reales a 1366, 800 y 375 px, y en oscuro; perfil no admin, confirmado y rojo simulados en el navegador, sin guardar.

## Decisiones vigentes del dueño

- **Una sola pantalla con stepper** (2026-09-11, tras 5 vueltas). No volver a páginas por
  submódulo. Costeo y Auditoría van juntos.
- **No reordenar las secciones** (pedido 2026-09-17): Gantt primero, luego resumen ejecutivo, OC y
  flujo. Lo que molestaba era el tamaño, no el orden: compactar, nunca mover. Cambiar el tope de la
  pantalla requiere su OK.
- **Banner «Siguiente paso»** decide UN pendiente por urgencia (`compras-siguiente-paso.ts`).
  Todo tiene que entenderse «hasta por un niño».
- **Compras audita PRECIO, no ficha técnica** (2026-10-06). La cotización se compara contra el
  costo ESTIMADO del costeo. El comparador técnico de fichas es otro documento. Aparte de eso, desde el
  2026-12-21 cada producto necesita ficha técnica o especificación a mano para mandar a aprobar.
- **Compra rápida** (tienda, sin cotización; migr. 151/152): la aprueba el jefe en la misma fila;
  salta compuertas 1 y 2 solo por producto. **No se exime de lo técnico**: siguen las reglas de
  ficha (sin ficha → Revisar) (2026-10-22).
- **Los 45 negocios ADJUDICADA antiguos** quedaron fuera al arrancar (2026-09-04); después se
  cargaron 44 con fecha real + «cierre legado» (migr. 107).
- **Obuma:** desde LICITANK se crean SKU, OC y notas de venta, siempre revisadas y confirmadas por una persona, nunca solas
  (2026-12-04; reemplaza «registro pasivo» del 2026-09-09). No integrar más sin pedido.
  Crear SKU u OC en Obuma escribe en el ERP real: pedir OK antes de probarlo.
- **Separar Compras como producto aparte**: pospuesto (2026-09-11), sigue dentro del proyecto.
- Vigencia vencida de una cotización SÍ alerta; un descuento por pago contado se aplica como
  descuento normal (2026-10-07). **Servicios con precio (instalación, armado, puesta en marcha,
  capacitación) SÍ van como adicionales** del producto (cambió el 2026-10-29; antes se ignoraban).
  **Si el servicio lleva SKU propio** (la instalación de 1202333-67-LE26), no es adicional: se crea
  en Productos con «Comprar una parte aparte» y la cotización le asigna su línea (probado con la IA:
  2/2 la puso como producto a $400.000). Así tiene su SKU y su línea en la OC. Hecho en el 708 el
  29-oct a pedido del dueño: parte 513 «Instalación» 1 UND, cotización 211 re-homologada (basurero
  $143.516,58 + instalación $400.000, sin adicional).
  El flete sigue aparte (`flete_monto`).
- Descuento global de una cotización solo se aplica con prueba en el documento
  (`descuentoGlobalPorAplicar`, 2026-10-21).
- Línea perdida en el acta → subestado `NO_ADJUDICADA` automático. Ante la duda NO se marca:
  esconder una línea ganada es peor que mostrar una perdida (2026-10-06).
- Tareas Sí/No van con botones, no desplegable (migr. 120); más campos = migración nueva.
- «Datos para facturar» salen del acta desde el día 1; la OC solo completa lo que falta.
- La vista mensual se ancla en `ganado_at` (fecha real de adjudicación).
- El auditor de cotizaciones no puede dar «CUMPLE» sin cita literal verificada por código.
- **2026-10-30 · Perfil «Auditor de Compras»** (permiso `compras_auditor`; se aplica con un botón en Editar permisos → Compras,
  que además marca `solo_compras`). Opera Compras DESDE que la compra está aprobada (compra directa o cuadro): SKU, OC,
  logística, entrega, cierre; ve Proveedores, Proyectos, OC y Fleteros (esos catálogos en solo lectura). NO ve Tareas ni
  Tareas ni Costeo y auditoría (pestañas ocultas, el servidor las niega: los GET usan
  `puedeVerPreAprobacion` y las escrituras `puedeOperarPreAprobacion`, ninguno deja pasar al Auditor; ambos en `/api/compras/[negocioId]/route.ts`).
  Para ver los archivos de cotizaciones y fichas tiene la tarjeta `DocumentosCompraCard` en la pestaña Documentos (ruta `documentos-compra`, solo archivos, sin precios).
  «Compra aprobada» = cuadro (`compras_aprobacion` COMPRA) **o** compra directa (`compras_compra_rapida` APROBADA): al
  principio solo se contaba el cuadro y el Auditor no veía los negocios con solo compra directa. Solo lista/abre negocios con la COMPRA aprobada
  (`negociosConCompraAprobada`, `esAuditorAcotado` en `compras.ts`). No aprueba (eso sigue siendo del jefe de ventas) ni
  ve el dashboard de Compras. **Pendiente:** probarlo con un usuario real (no se creó ninguno).
- **2026-11-06 · Auditor de Compras ve el costeo (solo lectura)** (pedido del dueño): `esVisorCompras` en `costeo-editor/route.ts` ahora incluye `compras_auditor`; el botón «Ver costeo» de Compras ya no da 403. Sigue sin editar (no es operador: PUT/PATCH niegan, editor congelado). Cotizaciones y fichas ya le llegan por `DocumentosCompraCard` (`documentos-compra`, pestaña Documentos): leen `compras_cotizacion.archivo_url/ficha_tecnica_url` y `auditor_respaldo` ficha_tecnica; no probado con usuario real. tsc limpio, sin desplegar.
- **Comparar precios: línea sin cotización muestra su costeo en rojo** donde iba «Mejor + %», y
  bajo «Por proveedor» va un resumen contra lo costeado: cotizadas a su MEJOR precio (no la
  elegida) + sin cotizar a lo costeado = total nuevo, y el margen a favor o sobrecosto en $ y %
  (`ComparadorPrecios.tsx`, pedido en el negocio 1008, 2026-10-27; visto en el 1008: 9 cotizadas + 7 sin cotizar, margen a favor $984.797 · 6,6 %).
- **2026-10-27 · Margen del costeo inicial vs margen con las cotizaciones** (Carolina, que supervisa Compras, no quedó
  conforme con ese resumen de costos): lo reemplaza `MargenCosteoVsCotizaciones.tsx` (cálculo puro y testeado en
  `compras-margen-vs-costeo.ts`; el precio de venta por producto sale de `ventaPorProducto`, en la ruta `cotizaciones`).
  Misma venta neta (precio de venta del costeo × cantidad, sin IVA) en los dos lados; costo inicial = lo costeado; costo con
  cotizaciones = MEJOR cotización neta de cada línea (las sin cotizar siguen al costo costeado). Muestra margen en pesos,
  **margen sobre la venta** (margen ÷ venta) y **recargo sobre el costo** (margen ÷ costo, el «margen» con que el costeo arma
  el precio), con la diferencia en pesos y en puntos; el desglose cotizadas/sin cotizar; y el detalle línea por línea con
  proveedor. Avisa que es provisional mientras queden líneas sin cotizar y cuántas líneas bajan el margen. Las líneas sin
  precio de venta o sin costo costeado no entran y se cuentan aparte. **Visto con datos reales del 1008:** venta neta
  $18.382.127; costo $14.932.691 → $13.947.894; margen $3.449.436 (18,8 %) → $4.434.233 (24,1 %), +5,3 pts; recargo 23,1 % →
  31,8 %; 1 línea baja el margen. **Pendiente:** verlo dentro de la pantalla de Compras (solo se vio el componente suelto).
  Ajuste del dueño (mismo día): letra más grande; una frase de conclusión arriba («el margen sube de 18,8 % a 24,1 %…»); lo
  relevante en negrita y color (verde = mejora, rojo = baja, con flecha ▲/▼ y signo); el detalle por línea queda CERRADO por
  defecto («Ver detalle por línea») y, abierto, marca en rojo las líneas que bajan el margen, en verde las que lo mejoran y en
  gris las sin cotizar, con el cambio en puntos y en pesos.
  Posible siguiente paso: un segundo escenario «con lo que ya se eligió comprar» (hoy es siempre la mejor cotización).

## Reglas para trabajar aquí

- **Nunca probar acciones que invalidan aprobaciones** (partes, cotizaciones, escenario,
  renuncias) en un negocio con compra aprobada (§10.5). Pasó el 2026-10-21 en el negocio 1191 y
  hubo que restaurarlo. Usar un negocio sin aprobar o restaurar al terminar.
- No meter ítems de Compras en `editorAFilasCosteo`: contaminan anexo, motor y cobertura.
- Velocidad: cada consulta a la BD cuesta ~180 ms; lo que mata es la consulta en serie. Correr
  `_medir-compras-rutas.mts` antes y después; nunca `await` en serie de lecturas independientes;
  no más de ~8 consultas a la vez.
- La lentitud al leer cotizaciones/fichas es la IA (Kimi con respaldo GLM-5.2 desde el 2026-12-04), no R2/BD. `flashx` se descartó en
  A/B (lee mal). Cambiar de modelo solo con A/B aprobado por el dueño.
- Antes de crear una migración, `ls docs | grep migration-` para ver el número libre (en oct-2026
  se pisó un script de otra migración).
- Datos de prueba se marcan «PRUEBA QA»; nunca registrar hechos inventados en tareas.
- Tutoriales en video viven FUERA del repo.

## Pendientes conocidos

- **3789-30-LE26 (1089), revisado el 2026-12-28 solo leyendo:** OC, facturas y pagos cuadran. 4 biombos, 4 mesas, 4 aspiradores, 4 lámparas y 4 bolsos son
  correctos: las bases piden 2 por unidad y son 2 unidades. Por confirmar: el pago de la OC 4081 (factura del 18-nov) quedó enlazado a un débito Copec del 21-dic;
  faltan $10.200 en Gastos extra; el costeo quedó con margen 27 % y se ofertó con 34 %; 6 pagos salieron de Mercado Pago, que no está cargado en Bancos.
- Sin probar de punta a punta: aprobar compra/margen, crear SKU, OC en Obuma, hitos, entrega,
  acta y postventa; registrar un pago real con varios comprobantes (POST a R2).
- Lento: escenarios (relee productos/cotizaciones 5 veces por request), productos (~2,3 s por
  `marcarCompradosConOc` en cada GET), auditor-costeo. Idea: caché por request.
- «Auditar todo» puede colgarse en una línea (sin timeout del lote).
- Detectar la subida duplicada del mismo documento de cotización.
- Negocios 217, 979 y 1154 tienen grupos de productos repetidos: revisar con
  `scripts/fusionar-productos-duplicados.mts` en modo simulación antes de fusionar.
- Gastos de la tarjeta Gastos: ¿neto o con IVA? y posible doble conteo con Importación.
- Cruce Obuma ↔ `experiencia_caso` (alimenta `/memoria`) sin construir.

## Reglas que salieron de entradas archivadas

La más nueva manda. Si una contradice «Decisiones vigentes» o una entrada de más abajo, mandan esas.

- 2026-12-04 · **Decisión del dueño** («Sí, ármalo»): después de la aprobación, SKU → proveedores que no están en Obuma → órdenes, con asistencia y sin crear nada solo.
- 2026-12-04 · **Decisión del dueño** («Sí, ármala»): las OC llegan armadas, pero nada se emite sin revisarlas, marcarlas y confirmar. Enviar al proveedor sigue aparte.
- 2026-12-04 · **Regla del dueño:** si el producto cotizado tiene marca, modelo y medidas, van en el SKU.
- 2026-12-04 · **Regla del dueño:** antes de crear un SKU debe tener todas las verificaciones para no duplicar; si ya hay algo igual, usar ese. Recién después se ve la OC.
- 2026-12-04 · **Decisión del dueño** (hay saldo: US$128,64 el 4-dic): reemplaza «GLM-5.2 primero» del 25-nov. Constante `KIMI_CON_RESPALDO_GLM` (`gemini.ts`; se quitó `respaldoKimi`): lectura de cotizaciones, homologación, pareo global, clasificar características, comparar fichas (`MOTOR_FICHAS`, Compras y Comercial) y producto de referencia. Cotizaciones (lectura, homologación, pareo) con razonamiento `low`; fichas y referencia con el de siempre (`high`). Topes 180 s + 100 s de respaldo (pareo 420 + 180). No se tocó: «Comparar» de Compras (ya era Kimi → GLM-5.2 → DeepSeek), Auditor, `auditor-compras.ts`, entrega-lectura, aprobaciones, anexos ni viabilidad.
- 2026-12-03 · **Regla:** un producto cuyo SKU solo está en OC anuladas de su licitación (ni en otra vigente de Obuma, ni emitido desde Licitank, ni OC propia, ni compra rápida aprobada) vuelve a «Pendiente» (`compras-oc-anuladas-core.ts`).
- 2026-12-03 · **Regla:** el encargado manda una cotización a aprobar; el jefe de ventas aprueba o rechaza sus productos mirando el margen proyectado de TODO el proyecto (lo elegido a precio de cotización, el resto a costeo). Con eso + SKU sale la OC de esa cotización sin esperar la compra completa. Si el margen proyectado queda bajo 20 %, no se puede calcular o está rechazado, hay que aprobar la compuerta de margen aparte (con motivo). El servidor lo exige (`compras-oc-cotizacion-core.ts`, `porCotizacion`).
- 2026-12-03 · **Reglas:** se puede cubrir MENOS de lo pedido (no se supone el precio de lo que falta), nunca más; la OC sale con una línea por precio distinto; si las líneas no suman lo que se compra, **no se puede emitir** la OC de ese producto (se avisa en «Crear OC»). El reparto vale solo mientras el precio base sea el promedio de sus líneas: si alguien edita el precio, reasigna o relee, se ignora. Aviso «El documento cotiza 100 de 150» en ofertas sin reparto (estimado de las líneas leídas).
- 2026-12-02 · **Regla del dueño (2-dic): en la OC van DOS líneas**, 145 × $46.490 y 5 × $50.988 (`lineasPorTramo` + `partirEnTramos` en `compras-oc-obuma.ts`; al emitir y al «agregar a la OC»; `items_json` queda con dos entradas del mismo `productoId`). Va en una línea si cambió la cantidad a comprar, se editó/redondeó la diferencia o la cotización tiene descuento sobre el total. La OC propia (Comercial MP) no cambia. Pruebas y tsc ok; en git (`c603776a`); sin ver las dos líneas en pantalla ni emitir en Obuma.
- 2026-12-02 · **Regla:** lo que FALTA algo va primero y en naranjo claro (`orange-50`); lo completo va al final en verde claro (`emerald-50`). Orden dentro de Órdenes y facturas: 1) sin OC por crear, 2) con OC pero falta factura o pago, 3) todo al día (OC anulada/con nota de crédito cuenta como cerrada).
- 2026-12-02 · 4. **Decisiones/ideas abiertas:** contador confirma el tratamiento del impuesto adicional; mensaje a Obuma sobre ese impuesto (borrador en la conversación, sin enviar); aviso «Pagado de más» (propuesto, sin programar); etapas 2 a 5 del plan `docs/plan-obuma-a-la-par.md` sin empezar (primero las 5 decisiones del dueño).
- 2026-12-01 · **Regla del dueño:** si Kimi falla (saldo, tiempo u otra cosa) comparan GLM-5.2 y si no DeepSeek, y se dice por qué falló. Solo en Compras (`conRespaldo`); el Auditor sigue solo con Kimi. Código: `comparador-respaldo-core.ts`. Kimi ahora tiene 180 s (antes 240; 14 de 53 lecturas buenas tardaron más, así que esas pasarán al respaldo) y el total queda bajo 285 s. Se guarda el modelo real en `motor`.
- 2026-12-01 · **Regla del dueño:** el asistente de compra edita como quiera lo de cada oferta (agregar, cambiar, quitar) para calzar con la cotización; asignar debe ser fácil desde la misma cotización.
- 2026-12-01 · **Regla del dueño:** un set NUNCA se arma solo; se PREGUNTA y se dan opciones (con sobrante · por pieza · no es set), y hay armado a mano y «Deshacer». Se quitó la conversión automática de «pack de N unidades».
- 2026-12-01 · **Reglas:** gasto de proyecto = `compras-gasto-proyecto-core.ts` (anuladas incluidas, sin documentos sin cuenta contable ni guías, tipos 0/35/38/39 por total). Cruce producto–OC: primero SKU si lo lleva un solo producto (`compras-cruce-sku-core.ts`). OC pagada = pago total/saldo Y la plata alcanza, tolerancia $100 (`compras-pagos-oc-core.ts`). Monto de la tarjeta = OC actual en Obuma. Kit (mayoría sin costeo propio) = comparar solo el total.
- 2026-12-01 · **REGLA (dueño, 1-dic): el acta se imprime en UNA hoja.** Acta y certificado salen en CARTA (antes A4). Causa de la 2.ª hoja con 1 artículo: `.acta` con `height:100%` + 8 px de relleno sin `border-box`. Además `ajustarCadaHoja` (`generar-informe.ts`) saca filas en blanco y, si aún no cabe, achica el acta entera (con muchos artículos la letra queda chica). Probado con PDF de datos inventados: 1, 13 largos y 45 artículos = 1 hoja; certificado de 2 personas = 2. Las plantillas del editor siguen en A4 (posiciones fijas).
- 2026-11-30 · **Decisión del dueño:** las etiquetas salen de las notas de venta que el equipo YA hace a mano en Obuma (sirve para entregas parciales: 1422051-16-LP26 tiene 5 notas, 977-981, por $13,7M de $25,1M neto de la OC); el borrador propio de la Fase 1 queda aparte (los negocios viejos, como el 315, tienen productos sin SKU ni precio y no sirven de base).
- 2026-11-30 · **Regla nueva** (`desenlazarOcSinCodigo`, `obuma-compras.ts`; test `obuma-oc-desenlazar.test.mts` ok; sin commit ni desplegar): la sync desenlaza una OC guardada solo si en Obuma quedó SIN referencia, la observación y el centro de costo no la relacionan y no la emitió Licitank; si falla la lectura de centros/proyectos no desenlaza nada. El botón del negocio consulta una por una las que no vengan en las 500 últimas; el cron solo mira las que sí vienen.
- 2026-11-30 · **Decisiones del dueño (30-nov):** (1) si falta el proyecto de Obuma, se BLOQUEA duro emitir OC (tarea «Proyecto de Obuma obligatorio al iniciar Compras», propuesta como tarjeta; sin construir). (2) La 4020 pertenece a PR-171. **Hecho con OK del dueño (30-nov, «sácala de 183 y déjala donde va»):** en producción la 4020 pasó de 1095439-8-LP26 (308) a 1043-8-LE26 (313, PR-171), con la referencia actual de Obuma «PR-171 BARREDORA ANGULAR» (UPDATE de 1 fila en `obuma_compras`). Respaldo de la fila anterior en la carpeta de notas de la sesión (`respaldo-fila-4020.json`). Ojo: el 313 está PAGADA y ahora suma $225.000 neto más; falta mirar su pantalla. Si Logística la vuelve a mover en Obuma, la sync no la desenlaza sola (referencia no vacía).
- 2026-11-26 · **Decisión del dueño:** las OC de combustible en Obuma se hacen como la OC 4058: línea 1 afecta (combustible) + línea 2 «IMPUESTO ESPECIFICO» exenta con el monto en el precio. Las 6 OC ya facturadas NO se tocaron en Obuma.
- 2026-11-25 · **Regla del dueño:** nada inventado, nunca. Cuatro lecturas de `compras-dashboard.ts` (relojes vencidos, sin fijar, incidencias abiertas, cierre legado) tenían `.catch(() => null)` y, si fallaban, la tarjeta mostraba 0 como si fuera verdad; ahora el error sube y la ruta responde «no se pudo cargar». Todas corren bien hoy: 32 negocios vivos (10 urgentes), 2 relojes vencidos, 30 sin reloj fijado, 2 incidencias, 33 entregadas / 11 no realizadas (legado), 22 con OC / 10 sin OC, 980 tareas. La tarjeta de resultado económico sigue ocultándose si no se puede calcular (no inventa).
- 2026-11-24 · **Regla del dueño (pisa la de Comercial MP «sin factura en Obuma → Entregada»):** lo que él confirma a mano manda. **Canceladas:** 1114-12-LE26, 5586-59-LE26, 2446-134-LE26 (motivo genérico «lo indicó el dueño 24-nov»; si quiere otro texto, editarlo). **Cerradas (facturadas de MP, facturas fuera de este Obuma, sin cargar en Licitank):** 1271359-92, 3477-80, 1801-10, 1471-8, 1274907-15. **Vuelven a En proceso:** Quintero 1202333-67-LE26 y Mañihuales 1095439-8-LP26 (se quitó el Entregada que había puesto yo por las guías de Obuma). **Siguen Entregadas:** Paillaco 3789-30-LE26, Hualpén 4152-22-LE26, Coquimbo 2446-240-LE26. Ya estaban Cerradas: 387-55, 2705-38, 539119-61, 5394-9. **Estados ahora:** Abierta 4, En proceso 20, Entregada 8, Cerrada 15, Pagada 18, Cancelada 15 (80). **Pendiente:** el dueño citó «2446-137-LE26» como cerrada: ese código NO existe en Licitank (¿era otro?).
- 2026-11-24 · **Regla del dueño:** lo ya terminado no debe gastar consultas de la API de Obuma (tope diario POR MÉTODO: `comprasOc.listItems`, `proveedores.findById`, `compras.list`). Solo se actualiza con el botón «Sincronizar con Obuma ahora» de ese negocio. **Entregada sigue entrando** (Entregada ≠ cerrada). En Obuma las facturas casi no traen pago registrado (ventas: 780 de 1.000 con `venta_total_pagado` = 0), por eso se usa el estado de Compras y no el pago de Obuma.
- 2026-11-24 · **Regla del dueño:** de Comercial MP, los proyectos que están en Obuma con factura (o pagada) quedan Cerrada (Pagada si está cobrada); si NO tienen factura quedan **Entregada**. La vuelta a Cerrada de las 10 (entrada de abajo) fue un error mío y se corrigió. **La factura de MP en Obuma se busca por el CENTRO DE COSTO del proyecto** (`ventas.list` trae `venta_centro_costo`; `contabilidadCentrosDeCostos.list` trae `rel_proyecto_id` = `proyecto_id` interno, NO el folio): así aparecieron F1814 (539119-61, #184), F1811 (5394-9, #176) y F1832 (387-55, #198) —todas sin pagar— que la búsqueda por referencia a la OC no veía; también F1815 ($6.873.622, sin pagar) en 1346279-6-LE26 (proyecto #181), que está **Cancelada** en Licitank (por revisar). Ningún proyecto de MP en Obuma tiene `proyecto_facturado` ni monto facturado. **Aplicado:** cargadas F1814 y F1811 (539119-61 y 5394-9 quedan Cerrada, sin cobro); 8 pasaron Cerrada → Entregada (1274907-15, 5586-59, 1801-10, 1471-8, 1271359-92, 2446-134, 1114-12, 3477-80); 2705-38 sigue Cerrada (tiene F-23/F-24 de Comercial MP cargadas a mano). **Estados ahora:** Cerrada 10, Pagada 18, En proceso 18, Entregada 18, Cancelada 12, Abierta 7. **Pendiente:** cobro de F1811, F1814, F1832 y F1815; ver si 1346279-6 debe seguir Cancelada.
- 2026-11-24 · **Regla del dueño:** que cada licitación quede en el estado que dicen sus documentos en Obuma: factura pagada → **Pagada**; factura sin pagar → **Cerrada**; guía de despacho sin factura → **Entregada**; sin guía ni factura → **En proceso** (si estaba más adelante; una Abierta no se toca). Las Canceladas (12) y las pre-compras (3) no se tocan.
- 2026-11-24 · **Regla:** Cerrada con factura pagada en Obuma → factura cargada a Licitank (PDF+XML, origen OBUMA, tarea «Factura y cierre» hecha) + fecha de cobro real de «Cobros Realizados» + estado **Pagada**. Cerrada con factura sin pagar → factura cargada y sigue Cerrada. Cerrada sin factura → **Entregada** (`quitarCierreLegado` + evento en el historial).
- 2026-11-24 · **REGLAS DEL DUEÑO (24-nov):** (1) NUNCA borrar un proveedor de Licitank sin su autorización expresa (los 26 borrados hoy fueron autorizados por «si no estaban en Obuma, elimínalos» y no tenían cotizaciones ni OC; los 52 restantes NO se borran). (2) Un proveedor sin RUT no entra al catálogo: `obtenerOCrearProveedor` devuelve `null` y la cotización se guarda igual con su nombre, sin ficha.
- 2026-11-23 · **Regla del dueño:** factura subida a mano (Comercial MP, o de Inversiones Claro si la sube una persona) → se ve el PDF. Factura traída desde Obuma → visor tipo factura dibujado con el XML (+ botones PDF y XML).
- 2026-11-23 · **Regla del dueño:** «Entregada» NO es cerrada; la licitación se cierra (pestaña Cerradas) cuando está **facturada al cliente y pagada**. El encargado, antes de hacer cualquier cosa (tareas, cotizar, aprobar, OC), está OBLIGADO a pasarla de Abierta a **En proceso**. Cancelar exige escribir el motivo (mín. 15 caracteres). Entregada y Pagada se cambian a mano con confirmación (avisa si faltan productos entregados o la factura de venta); un paso a la vez.
- 2026-11-23 · **Regla del dueño:** el aviso solo sale si la OC existente (referencia u observación) nombra el código de ESTA licitación; una OC sin ese código nunca es «posible duplicado», aunque comparta palabras. Por eso se escribe el código en la referencia de las OC hechas a mano.
- 2026-11-23 · **Regla del dueño:** Alexis Tobar (1), Asesor (7), Carolina Gonzalez (12) y Perfil Compras (17) NO deben tener negocios ni tareas en Compras; los encargados son Carolina Sepulveda (21) y Maria Elena Álvarez (20), que van como pareja (principal + co-encargada) en cada negocio.
- 2026-11-23 · **Regla:** para quitar a «Asesor», «Maria Elena», etc. de la lista basta desmarcar el permiso en su perfil (en la BD local tienen `compras` marcado: Alexis, Asesor, Carolina Gonzalez, Perfil Compras (prueba), Maria Elena, Carolina Sepulveda; Admin Comercial MP no).
- 2026-11-23 · **Regla del dueño (23-nov):** el modal es un PASO OBLIGATORIO: al entrar a la ficha de un negocio ganado sin encargado se abre solo, sin X ni Cancelar (solo «Volver a Compras»), hasta asignar; sin encargado no hay tareas. Solo para quien puede asignar (`esJefeDeVentas`). `Modal` ganó la prop `sinCerrar`; el modal se pinta en el body (el @container de la ficha atrapaba al `fixed`).
- 2026-11-23 · **Reglas:** sin acta o sin poder cruzar, no se toca el total (no se inventa); filas sin número de línea se avisan en el tooltip. Gastos extra siguen dentro del total.
- 2026-11-20 · **Decisión del dueño:** cada carga pasa por el mismo camino del flete (servicio → compra rápida → aprobación del jefe de ventas → SKU → OC). Cargas siempre con factura y vehículo = camioneta (IVA recuperable); combustible sin licitación va a «RP» en Obuma (fuera de Licitank).
- 2026-11-19 · **Decisión del dueño:** la descripción del producto NO se saca de la licitación ni de las specs: **la escribe el encargado de compras** en el formulario de crear SKU (paso 6, «Descripción del producto», opcional). Va como `producto_descripcion` en `productos.create.json` y de ahí a cada línea de las OC que emite Licitank (`descripcionesProductosObuma` la lee del producto de Obuma al emitir; si no hay, la línea va sin descripción). Sin migración: la fuente de verdad es el producto de Obuma (así también sirve al «usar un SKU existente»). `textoSeguroObuma` quita apóstrofes (Obuma los rompe).
- 2026-11-18 · **Regla:** subir el acta firmada cierra la tarea `acta_entrega_firmada`; subir la guía firmada cierra `despacho_mercaderia` + `entrega_cliente` y pasa los productos a ENTREGADO (solo entrega TOTAL), igual que la firma tecleada. Con acta Y guía (escaneo o firma a mano) el ciclo se cierra; si se quita un escaneo y deja de estar completo, se reabre (las tareas ya cerradas NO se reabren). La capacitación solo se guarda.
- 2026-11-18 · **Regla nueva:** si la cotización trae especificaciones, esos productos TAMBIÉN pasan a Fichas técnicas, con el proveedor de la cotización. Un producto cuenta como ficha con 3+ características técnicas (`MIN_ESPECIFICACIONES`; las condiciones comerciales leídas como «característica» —precio, plazo, garantía, validez, pago— no cuentan); los que solo traen descripción y precio quedan «no_es_ficha» (sirven para el precio). Sin marca ni modelo, el nombre del producto hace de identidad (no pide confirmar). Si el proveedor no se pudo leer, la ficha queda SIN proveedor (no se adivina).
- 2026-11-16 · **Reglas:** el precio que se pasa es `verificacion.costoNetoUnitario` (neto, incluye los complementos que el Auditor sumó). No se ofrece si el precio viene de un link web, no hay archivo o el Auditor no pudo calcular el neto (se dice por qué). Un mismo documento con varias opciones del MISMO producto: solo la elegida/primera se puede pasar. «Elegida» = opción definitiva, en aprobación o aprobada.
- 2026-11-16 · **REGLA (general):** un KIT = base $0 + TODAS sus piezas como componentes (ya no «producto solo» = la primera pieza). Vale para la cotización de UN set (Megamed #278, regla del 06-11) y ahora también para la del LOTE completo cuando el producto no tiene línea propia en el documento y el precio de cabecera coincide con una pieza (`baseDeCotizacionPorUnidad` devuelve base 0; condición nueva en `homologar…` de `compras-auditor.ts`).
- 2026-11-16 · **DECISIÓN FINAL (16-11, dueño): «tiene que ser siempre lo que dice la cotización; si no necesita redondeo no se lo hagamos».** Se quitó el redondeo hacia arriba (`pesoArriba` eliminado): la lectura automática guarda cada pieza EXACTA con centavos (`aCentavos`), igual que lo escrito a mano. Con el redondeo, Sinergia daba $3.258.270 contra $3.257.647,76 del documento. tsc ok, 1831 tests ok. **FALTA DESPLEGAR** esta versión: la que está en licitank.cl todavía redondea hacia arriba.
- 2026-11-16 · **«Que el sistema aprenda» (pedido del dueño 16-11, con el PDF de Sinergia):** (1) prueba permanente `app/lib/__tests__/compras-casos-reales-cotizaciones.test.mts` (corre con `npm run test:viabilidad`): Sinergia #319 desde el texto real del documento hasta $108.609/set, y la conversión metro/kilo de 2736-44. **REGLA: cada cotización real que se repare se agrega ahí** (los casos anteriores ya tienen prueba en compras-cotizacion-lineas, -lectura, adicionales-ia, precio-vs-costeo, caracteristicas-seccion). (2) Prompt `SYS_HOMOLOGACION`: regla «KIT / SET ARMADO CON PIEZAS» (todas las piezas a adicionales, producto en 0); si la IA no la sigue, el código igual deja el kit en base $0. (3) El PDF quedó en el banco del lector como `Q13_kit_lote_descuento_global_sinergia.pdf` (scripts/scratch/qa-compras-1113, solo en este PC: carpeta ignorada por git). 1831 tests ok, tsc ok, sin desplegar.
- 2026-11-13 · **Regla del dueño (13-nov): la guía lleva el PRECIO DE VENTA, no el de compra.** Sale de `compras_producto.monto_unitario` (costeo/acta, el mismo que se manda al crear el SKU), vinculado a la línea de la OC por `compras_sku.obuma_producto_id` o `obuma_codigo_comercial`. El precio de compra queda solo como referencia gris. Si un producto no tiene precio en el costeo se escribe a mano en el borrador (nunca pisa al costeo) y no se puede crear hasta completarlo. Siempre se ve un **borrador** antes («Ver borrador»); el botón crear vive dentro del borrador y queda apagado con explicación mientras `creacionHabilitada` (GET = `OBUMA_SIMULAR=1`) sea falso, en vez de tirar el error. Probado en solo lectura con OC 4054 (negocio 1525): rollo nylon venta $215.701 vs compra $140.000. tsc ok; pantalla NO vista en navegador; sin desplegar.
- 2026-11-13 · Caso 4152-22-LE26 (256): vende Comercial MP (OC MP a 78.388.175-6, guía 32), pero todo lo compró Inversiones Claro en Obuma (3811, 4049, 4050, 4053, 4061). **Decisiones del dueño:** (1) Comercial MP emite OC interna a Claro **al costo** ($4.053.669) y Claro le factura; (2) Licitank muestra el **costo real del grupo** (lo pagado a proveedores externos): la OC interna NO se suma otra vez. Regla en código: `netoRespaldoInterno` = líneas de una OC propia cuyo proveedor es una empresa de la tabla `empresas` y cuyo producto ya está emparejado con una OC externa de Obuma (`emparejarPlanConObuma`); ese neto se resta en `gastadoNeto` (costo real) y en «Por orden de compra»/«OC emitidas» del Comparativo, con la etiqueta «respaldo interno, $X no suma». Si el producto no tiene OC externa (979, vacuolavadora del stock de Claro) la OC propia sigue siendo el costo. Negocio 256 quedó con empresa Comercial MP (antes sin empresa: la tarjeta de OC propia no salía). **Emitir la OC interna recién después de desplegar**: con el código viejo el costo real se duplica (~$8,1M).
- 2026-11-13 · **Cotización elegida = OC (13-11, autorizado por el dueño, escrito en la BD del VPS en una transacción):** precio aprobado del rodillo $3.487.153 → $3.300.400 en `compras_compra_rapida` (producto 471), `compras_cotizacion` COT285, `compras_escenario` 92 (elegido; 82/85/86 quedan como historial) y `compras_aprobacion` COMPRA/MARGEN ($4.053.669, 80 %); evento en historial. **Regla del dueño:** lo costeado/aprobado debe ser igual a las OC, sin variación. Arreglos (8) `emparejarPlanConObuma` (compras-sku-obuma.ts) usa `cantidadNegocio` («Para este negocio») para emparejar y deja fuera las líneas en 0 (el rodillo salía «sin OC» porque la línea decía 2); `resumenComparativoCompra`: obumaNeto con las unidades del negocio, el cuadre con Obuma explica las unidades de stock (antes «+$3.641.845 sin explicar», ahora cuadra), sin costeo digital un solo aviso en vez de «venta $0 no calza» + «5 sin precio de venta», y «proveedor distinto» no salta si el nombre es el mismo (NINGBO creado dos veces en Obuma). Probado contra la BD real; 42 pruebas ok. Datos de Obuma (API `ventas.list.json`, centro de costo 24232): nota de venta 1000 y guía 1912 del 09-11-2026, $20.300.000 neto, aceptada SII, destino Municipalidad de Hualpén, Av. Colón 7948, chofer Diego Figueroa Ortega 18.077.005-4, placa KVGL-64; sin factura todavía. Registradas en Entrega y acta (13-11): rodillo y sonda pasaron solos a «Listo para entrega». Pendiente de programa: tareas sin opción «No aplica»; el resumen toma mal el hito/plazo del reloj (decreto, 1 día). Los productos en «Comprado» con verificación conforme se ponen al día solos al registrar la guía (no bloquea).
- 2026-11-12 · **Regla / decisión (dueño):** si la cotización viene con flete, el flete va al ítem (más intuitivo); se ve desglosado en «Qué incluye este precio». Reemplaza la regla del 1120 de dejar el flete aparte. **REEMPLAZADA el 2026-12-28: el flete va aparte, con casilla** (ver esa entrada); esta sigue valiendo solo para las cotizaciones de antes.
- 2026-11-12 · **Regla / decisión (dueño):** el SKU 100 genérico de transporte se puede seguir usando en Obuma; un SKU genérico de servicio nunca identifica una OC: el cruce va por proveedor (RUT / id Obuma / razón social) o por SKU propio del proyecto.
- 2026-11-12 · **Regla / decisión (dueño):** el costo real es lo que se compró (OC/factura), no lo que se cotizó; la cotización es solo respaldo mientras falten OC.
- 2026-11-12 · **Regla / decisión (dueño):** nunca retrocede (salvo OC anulada); salta estados si el hecho llega antes; los pasos logísticos solo mueven productos ya comprados y nunca servicios; solo en entrega TOTAL; el selector manual sigue; los pagos al proveedor NO son condición de estado. Cada avance deja evento `COMPRAS_SUBESTADO_AUTO` en el historial.
- 2026-11-11 · **Regla / decisión:** los gastos internos (horas extra, colación, salidas, limpieza) van cada uno separado con su propia categoría (pedido del dueño). Se registran por el total pagado.
- 2026-11-10 · **13.ª pasada (11-nov, 2736-44-LE26) — compra de cantidad distinta de la vendida, sin tocar el costeo (tsc ok; plan probado en solo lectura contra el VPS; SIN desplegar; NO se ejecutó «Cargar al costeo»):** el costeo no puede cambiar su cantidad (cambiaría la oferta) y su «Costo total REAL» = costo unitario real × cantidad VENDIDA; al traspasar solo viajaba el precio unitario, por eso zinc 5V (compran 10 de 50) y zinc acanalado (compran 170 de 50, decisión del dueño: se compran 170) salían mal. Regla (`planTrasladoCompraAlCosteo`): solo cuando Compras cambió la cantidad con observación (migration-179): se carga el costo por UNIDAD VENDIDA. Compra de MÁS → el sobrante va a stock, el costo es el precio de lo comprado (zinc acanalado queda $10.500 × 50 = $525.000; sobran 120 = $1.260.000 en stock, no se cargan). Compra de MENOS → el faltante sale de stock valorado a lo COSTEADO, promedio ponderado (zinc 5V: (10 × $7.800 + 40 × $5.830) ÷ 50 = $6.224 → total real $311.200). La tabla «Cargarla al costeo» muestra la cuenta bajo cada línea. **Decisiones tomadas por defecto, por confirmar con el dueño:** stock valorado a lo costeado (no al costo con que se compró) y sobrante fuera del margen de esta licitación. Pendiente: dónde ver el stock sobrante (hoy solo aparece en la nota).
- 2026-11-05 · (mismo día) **Regla nueva (pedido del dueño):** al crear el SKU en Obuma, si el producto **no está en ningún escenario de compra** (no se cotizó, ej. Vacuolavadora DB51 en 979) el precio de costo neto **se escribe a mano** en el paso 5 (antes decía «Falta elegir el escenario» y no dejaba crear). Si hay escenario, manda el escenario y no se ofrece el campo. Se confirma igual en el paso 6 («Confirmo que este costo puesto a mano…»). Servidor (`crearSku` en `compras-aprobaciones.ts`, campo `costoManual` en la ruta `sku`): sin escenario y sin costo manual → error; con escenario y costo manual sin `costoEsperado` → rechaza («ya tiene costo en el escenario, vuelve a abrir»). El evento `COMPRAS_SKU_CREADO` dice «Costo puesto a mano: $X» y guarda `costo_manual` en metadata. El costo manual NO se guarda en el escenario ni en el costeo (solo va a Obuma). tsc ok; sin probar contra la BD ni creando un producto real en Obuma.
- 2026-11-19 · **Regla de presión PN:** `conflictosMedibles` ordena PN: una presión MAYOR a la pedida es «superior» (PN16 por PN10: se asigna con aviso «trae más de lo pedido»); una MENOR solo se avisa. Probé hacerla grave (PN10 por PN16 se descarta) y bajó la coincidencia con el Excel del 1356 de 82 a 78 % (gemini) y de 76 a 72 % (glm): el equipo compró válvulas PN10 donde se pedía PN16. Quedó solo la parte «mayor sirve». El caso r118 (copla 110: IA asignó INGAP PN10 y no vio Dicran PN16) lo resuelve el panel a mano, no la regla.

## 2026-12-29 · «Actualizar a los precios de hoy» en la compra elegida (con commit; la corrección del margen viejo, sin commit)
Caso 727202-72-LP26 (1356): el medidor LXSW-15E (cot. 469) bajó de $160.000 a $80.000 × 12 al quitar un adicional, y «mandar a aprobar» siguió en $104.011.452 en vez de $103.051.452.
- **Regla del dueño:** la compra es SIEMPRE lo que la persona eligió. Nada de cambiar un proveedor, ni por un momento, para forzar un recálculo: «aquí corre dinero, no se puede inventar nada».
- **Causa:** la compra elegida guarda la foto de los precios (`compras_escenario`) y se aprueba con esa foto. `ArmarCompra.tsx` solo miraba si cambió el proveedor, no el precio: escondía el botón y no había cómo refrescarla.
- **Hecho:** si son los mismos proveedores pero el total de hoy difiere del guardado en más de $1, «Tu compra» muestra los dos totales y el botón. Vuelve a guardar la misma selección con los precios de hoy; no aprueba ni envía nada, y si estaba aprobada hay que aprobarla de nuevo.
- **También en «Aprobación y SKU»** (`PrecioDeHoy` en `ArmarCompra.tsx`): es donde se manda y donde se nota. Al reenviar una compra pendiente que cambió, viaja también el margen (`PrecioYMargen.tsx`); antes iba solo el precio y el margen quedaba viejo.
- **Margen viejo** (1356, visto por el dueño): la tarjeta mostraba el % enviado (44,9) junto a la ganancia de hoy ($85.591.743, que da 45,4 %). Ahora, si el margen pendiente difiere del de hoy en más de 0,1 puntos (tolerancia del servidor), muestra el de hoy, avisa y ofrece reenviarlo, aunque el precio ya esté al día.
- **Decisión del dueño:** avisar y poder actualizar, sin bloquear. No quiere bloqueos nuevos. Cambiar la regla de productos «sin marca» se habló y quedó fuera.
- **Límite:** compara el total: si un precio sube y otro baja lo mismo, no avisa.
- **Verificado:** pruebas completas bien; visto con la base local (1356 traía el mismo caso, por $144) a 1211 y 800 px, claro y oscuro. Al apretarlo, con el guardado bloqueado, envió los 146 productos con la misma cotización. Falta verlo guardar de verdad.

## 2026-12-30 · Lectura reciente antes de subir a mano, y aviso si no aparece en 1 día (en código, sin commit ni desplegar)
**Pedido del dueño:** «Pido lectura reciente del banco y aviso si un pago subido no aparece en 1 día».
- **Lectura:** vale 60 minutos (`LECTURA_VIGENTE_MIN`). Sin ella, «Pagos por hacer» no muestra los datos para copiar ni «Llenar en Security», y `porSubirEn` manda `leer: true` sin cuenta a la extensión. El robot no la necesita. BancoEstado solo se lee con la extensión; Security, con «Leer Security» (acción `leerBanco`).
- **Salida para no quedar trabado:** si el banco no se puede leer (BancoEstado siempre; Security solo si no hay robot o falló), se declara «Miré en el banco y este pago no está hecho» (acción `revisado`, `revision_json.revisadoEnBanco`). Vale lo mismo que una lectura y queda el nombre.
- **«Marcar subido» NO exige lectura** a propósito: se aprieta después de cargar.
- **1 día sin verse** (`sinAparecer`): aviso en la tarjeta y UN aviso por subida (`avisarSinAparecer`, en el cron `compras-asignacion`, cada 20 min; marca `revision_json.avisoSinVer` = hora de subida). Solo dice «no aparece» si el banco se leyó después de cumplir el día; si no, dice que falta leerlo.
- Una pasada de BancoEstado que solo trajo compras con débito se guarda como «Solo compras: …» y no cuenta como lectura.
- **Al publicar:** recargar la extensión (0.13.0). La anterior muestra «Falta la cuenta bancaria» junto al aviso correcto. El primer cron avisa por los que ya lleven 1 día (4157, 4179, 4183 si siguen subidos).
- **Sin probar:** «Leer Security» y «Seguir con mi nombre» guardando de verdad, la extensión en el banco y el envío real del aviso.

## 2026-12-30 · «Visto en el banco» y no duplicar subidas ni pagos (en código, sin commit ni desplegar)
**Regla del dueño:** el dato tiene que ser correcto; no se puede duplicar una subida ni un pago. Aquí SÍ se frena.
- **«Visto en el banco»** sale solo de transferencias leídas (`banco_movimiento`) unidas al pago y que suman lo mismo; nunca del texto de una persona. Si no, «Sin ver en el banco», con la hora de la última lectura. Reglas: `pago-en-banco-core.ts`; base: `pago-en-banco.ts`.
- **Ya salió y falta registrarlo:** transferencia libre, al mismo RUT, cuyo asunto nombra la OC. Frena subir (a mano, robot y extensión) y anotar a mano, también en la licitación. Se registra con «Registrar pago», que usa `confirmarPropuesta`. **Los de Security se registran y cierran solos** (dueño, 2026-12-30; `registrarSolos`, después de «Leer Security» o «Buscar pagos»): RUT, solo esa OC, suma justa de lo que falta, un solo pago abierto de la orden y sin parecidas (`seRegistraSolo`). BancoEstado también, cuando la extensión manda su lectura (ver bancos.md). Lo dudoso sigue con el clic. Solo en el servidor publicado; en una copia de prueba no registra. **Lectura sola de Security** (dueño, 2026-12-30): 11:00, 15:00 y 18:00, lunes a viernes (`jobLeerSecurity` → `/api/cron/leer-security`), un ingreso por horario y sin reintentos; avisa a los administradores a la primera falla. Si el banco no dejó entrar (`no_entro`/`desafio`), no insiste hasta que una persona lo lea bien. «Revisar Security» lee también la cartola en el mismo ingreso y cierra pagos. Al publicar hay que reconstruir también el contenedor `scheduler`: ahí vive el horario. Probado con banco simulado y base local (`scripts/scratch/pp-cierre.mts`); sin probar en el banco real, sobre todo pasar de «Estado de transferencias» a «Cartola» en la misma sesión.
- **Solo avisa:** mismo RUT y monto sin nombrar la OC, a otro RUT, o una OC sin total.
- **N° de operación:** no se acepta uno que ya esté en otro pago. Se toma el primero de cada línea (lo pegado de Security trae después la cuenta de origen). Dos pagos iguales el mismo día piden el N°.
- **Confirmar desde el banco lo ya anotado a mano** se rechaza si pasa del total o si varias suman lo mismo: hay que quitar primero el de a mano.
- **Candado por OC** (`conCandadoOc`) entre anotar a mano, confirmar y repartir.
- **Límite:** una transferencia hecha después de la última lectura no se ve; solo el robot mira Security en el momento.
**Verificado:** pruebas, tipos y los pagos reales con escrituras bloqueadas. Sin probar: registrar de verdad.
**Pendiente:** 42 pagos antiguos sin transferencia unida ($141.584.266): Mercado Pago, efectivo, exterior u otros; falta su comprobante.

## 2026-12-30 · Revisión del proveedor al mandar el pago, y tope del primer pago (en código, sin commit ni desplegar)
**Decisión del dueño:** quien manda el pago también ve si el proveedor es nuevo y su revisión automática (quiebra, SII, factura electrónica). Reemplaza «la revisión la hace quien sube el pago, no el asistente» (2026-12-28). Y en la primera compra no se paga el total, salvo que quepa en el tope del banco.
- **Topes de la primera transferencia a una cuenta nueva:** Security $2.000.000, BancoEstado $1.000.000; el resto 24 horas después (publicado por cada banco, visto el 2026-12-29). Están en `BANCOS_PAGO.primera`. Reemplaza «no se avisa del límite a destinatarios nuevos».
- **«Mandar a pago»:** proveedor nuevo = sin compras en Obuma, sin pagos en LICITANK y sin transferencias en los bancos (`conocidoDe`). Su primer pago va hasta $2.000.000, sumando todas sus órdenes y lo ya mandado (`excedePrimerPago`, lo exige el servidor). El resto se manda después de que ese se pague. A extranjeros no se aplica.
- **Quiebra o menos de 1 año:** ahí solo avisa; lo que frena sigue en «Pagos por hacer». Las fuentes las ve solo el administrador.
- **«Pagos por hacer» y extensión:** cuenta nueva se mira por banco y por cuenta (`nuevaEn`): conocida en Security puede ser nueva en BancoEstado. Avisa y parte el monto con la primera transferencia hasta el tope. El robot de Security no carga más de $2.000.000 a una cuenta nueva (antes era solo una propuesta).
- **Límite:** BancoEstado solo se leyó desde el 31-12-2025; una cuenta pagada antes desde ahí sale como nueva.
**Verificado:** pruebas, tipos, la 1356 contra la base real sin escribir (OC 4186 EMESA: rechaza $5.988.702 y acepta $2.000.000) y pantalla local como administrador. Sin ver: el perfil del asistente, el robot y la extensión en el banco.

## 2026-12-30 · Elegir a qué cuenta va cada pago (en código, sin commit ni desplegar)
**Decisión del dueño:** si un proveedor tiene más de una cuenta, en «Pagos por hacer» se elige entre las cuentas a las que ya se le transfirió. Solo avisa, no frena, y la ficha no cambia.
- **Dónde queda:** `revision_json.cuentaElegida` del pago (sin migración). Vale solo para ese pago. Elegir la de la ficha borra la elección. El servidor solo acepta cuentas de `banco_cuenta_pagada` de ese RUT.
- **Se aplica en un solo punto:** `armar()` cambia `proveedor.banco`, así que la usan la pantalla, la extensión, el robot y las revisiones.
- **Aviso:** «La última transferencia fue a otra cuenta, terminada en…» cuando la del pago ya se usó, pero otra es más nueva. El mismo día no avisa: no se sabe cuál fue después.
- **No se cambia** con una transferencia ya cargada en Security ni en «En el banco»: hay que devolver el pago.
- **Límite:** lo leído de la cartola de Security no trae el tipo de cuenta. Si se elige una de esas, dice «Sin tipo: pídelo» y el robot se detiene; se carga a mano.
**Verificado:** pruebas, tipos, recorrido con pagos reales y escrituras interceptadas, y pantalla local como administrador con una segunda cuenta de prueba. Hoy ningún pago abierto tiene dos cuentas usadas. Sin ver: guardarlo de verdad, el perfil del contador, el robot y la extensión en el banco.

## 2026-12-30 · La llamada al proveedor ya no frena el pago (en código, sin commit ni desplegar)
**Decisión del dueño:** no quiere bloqueos por tener que llamar («no me contesta»); quiere verificaciones. Reemplaza el «amarillo = hay que llamar» del 2026-12-29.
- **Amarillo se puede subir:** dice qué no se pudo comprobar. Anotar con quién se habló es opcional y quita el aviso. Se sacó el paso `confirmar`; ahora es `porComprobar` (`pauta-pago-core.ts`).
- **Siguen frenando:** negro (quiebra, término de giro, no puede facturar, cuenta de otro RUT u otra cuenta en la cotización sin pago previo), menos de 1 año sin autorización de un administrador, y falta la cuenta.
- **«Ya le hemos transferido N veces»:** sale de `banco_movimiento` de los dos bancos por RUT (`pagosEnBancos`), aunque el pago no esté registrado en LICITANK. Con eso ya no es «Primera compra».
- **Verde también por BancoEstado:** antes solo contaba Security. Si siempre se pagó a OTRA cuenta, avisa «Antes se le pagó a otra cuenta, terminada en…» (no frena).
- **Falta la cuenta:** se propone primero la cuenta a la que el banco ya transfirió; si no hay, la de la cotización (`proponerPagada`). Igual que antes, hay que marcar «Revisé la cuenta».
**Verificado:** pruebas, tipos, los 10 pagos abiertos contra la base real en solo lectura y la pantalla local como administrador. Sin ver: el aviso de cuenta propuesta en pantalla, el perfil del contador y producción.

## 2026-12-28 · John revisa al proveedor antes de subir el pago (sin commit ni desplegar)
Un «Sheriff» propio y gratis: «Pagos por hacer» muestra si el proveedor está en quiebra o con término de giro (Boletín Concursal y nómina del SII, descargas oficiales). Detalle, colores y límites en `docs/plan-revision-proveedores.md`. En Proveedores hay «Revisar un RUT».
**Regla / decisión (dueño):** la revisión la hace quien sube el pago al banco, no el asistente: «Mandar a pago» no la pide. Sin «Revisé al proveedor» no se ven los datos para transferir ni se puede marcar subido. Lo que no se pudo revisar sale gris, nunca verde.
**Verificado:** 2.885 RUT del catálogo local (27 rojos, 14 amarillos) contra un cruce independiente; recorrido completo en navegador con la base local como administrador (OC 3772, y el saldo de $4.912.191 de la OC 4166 con dos abonos previos); toda la batería de pruebas. NO visto con el perfil de John, en la extensión de BancoEstado ni en producción; el cron no se ha corrido.
**Producción:** migration-235 aplicada (tablas vacías). **Pendiente:** deploy y primera carga. **Factura electrónica:** se le pregunta al SII en vivo; empresa que no puede emitirla sale roja, persona natural amarilla. El dueño dejó fuera las multas laborales y pidió que cada dato diga su fuente y qué tan confiable es. DICRAN (OC 4166) no tiene cuenta bancaria guardada. **Mirar DERCOMAQ (96.545.450-0):** el SII le registra término de giro el 10-07-2025 y la OC 3772 es de junio de 2026.
**Multiempresa:** `ref_*` son datos públicos sin cliente; las personas naturales del Boletín se filtran con `compras_proveedor`, que es solo de ICA.

## 2026-12-28 · «Pagos por hacer», etapa 2: subir al banco y pagado (sin commit ni desplegar)
Pedido del dueño: el contador NO paga; revisa y **sube** el pago al banco, y el jefe entra a su cuenta y lo realiza. Pantalla `/compras/pagos` (`VistaPagos.tsx`), `compras-pagos-por-hacer.ts`, ruta `/api/compras/pagos-por-hacer`.
**Regla / decisión:**
- Estados: POR_REVISAR → SUBIDO → PAGADO; salidas DEVUELTO (con motivo) y ANULADO. **Subido no es pagado:** no registra pago ni baja el saldo de la OC, pero no se puede volver a mandar.
- Solo administradores y quien tenga `compras_pagar` («Subir pagos al banco») revisan, suben, devuelven, y registran o quitan pagos a mano. Los asistentes ya no tienen «Registrar pago» ni «Quitar» (la ruta también lo exige). «Buscar pagos» sigue igual para ellos: solo anota transferencias que el banco ya hizo.
- **Banco de cada pago:** quien revisa elige Security o BancoEstado (`banco`, en la migration-233). Sin banco no se puede marcar subido; ya subido no se cambia (hay que devolverlo). Define los tramos, el filtro por banco y el aviso al jefe.
- PAGADO nunca se marca directo: `ajustarSolicitudes` (`compras-solicitud-cierre.ts`) reparte los pagos de la OC al registrar o quitar uno. Solo cuentan pagos hechos y anotados después de mandar la solicitud. En varias transferencias queda abierta hasta la última.
- LICITANK no entra al banco a transferir. Tramos de 7 MM (Security) y 5 MM (BancoEstado): son los máximos vistos en pagos reales, falta confirmarlos con el banco. Asunto sugerido «OC 4169 PR 214», que «Buscar pagos» reconoce.
- Comprobante en texto: adjunto con url `texto:` (no es un enlace).
**Verificado:** 19 pruebas de reglas; rutas reales contra la BD local (permisos, otra empresa, dos personas a la vez, pago en partes, quitar pago, cierre con transferencias simuladas del banco) y pantalla local. NO verificado: adjuntos (local escribe en el R2 real) ni sesión real del contador.
**2026-12-29 (local, sin desplegar):** en la OC, junto a «Mandada a pago», quien puede pagar ve «Revisar el pago» (o «Ver en Pagos por hacer» si ya está subido). El dueño mandó $1.000 de la OC 4166 en producción y no encontraba dónde revisarlo.
**Regla del dueño (2026-12-29, local, sin desplegar):** proveedor que está en Obuma y ya tiene pagos registrados en LICITANK → se paga directo, revisarlo es opcional. Nuevo (sin pagos o fuera de Obuma) → revisión obligatoria antes de elegir banco y subir. Agregado nuestro: con algo grave (quiebra, término de giro) se revisa siempre. `revisionObligatoria` en `proveedor-riesgo-core.ts`; `faltaRevisar` lo decide el servidor. Haberle comprado antes en Obuma sin un pago registrado cuenta como nuevo.
**La cuenta llega completa a John (regla del dueño, 2026-12-30; local, sin commit, sin migración):** «Mandar a pago» muestra la cuenta entera (`ResumenCuenta` en `CamposCuenta.tsx`) y **sin correo no se manda**. El correo se puede cambiar ahí;
el banco y el tipo se piden solo si faltan; el N° de cuenta no se cambia ahí (se corrige en Proveedores). Reglas en `completarDatos` (core, con prueba); se guarda en la ficha con su historial. A los extranjeros no se les exige. Al 2026-12-30, 139 de 145 cuentas usaban el correo comercial de la ficha.
Visto con OC reales a 1366 sin enviar; guardado probado solo en la base local. **También desde «Pagos por hacer» (mismo día, local):** «Completar datos» / «Cambiar correo» en el pago abierto (acción `completar`, `completarDatosDePago`; mismo permiso que pagar). Mismas reglas: banco y tipo solo si están vacíos, el N° nunca. Si para ese pago se eligió otra cuenta, solo cambia el correo.
No se puede mientras el robot carga. A extranjeros no se les ofrece. La lista cerrada dice «Falta el correo del proveedor»; avisa, no frena. Probado en la base local (permiso, otra empresa, cuenta cambiada) y visto a 1366 y 375. Sin probar: el caso de otra cuenta elegida.

**Cuenta que falta (pedido del dueño, 2026-12-29; local, sin desplegar):** en «Pagos por hacer», si el proveedor no tiene cuenta, «Ingresar cuenta» la guarda en `compras_proveedor` (columnas propias; la API de Obuma no guarda cuentas y la sincronización no las pisa). `guardarCuenta`: solo completa, nunca reemplaza (eso se corrige en Proveedores); deja en el historial quién la puso y los 4 últimos números. Avisa si el RUT del titular es otro. **Decisión del dueño (2026-12-29): el módulo Compras NO se vende, es solo para Grupo ICA.** Por eso el catálogo `compras_proveedor` sin `cliente_id` no es un pendiente; lo que importa es que ninguna otra empresa tenga el módulo.
**La cuenta la escribe quien manda el pago, y avisos (pedido del dueño, 2026-12-29; en código, sin commit ni desplegar, sin migración):**
- «Mandar a pago» **exige** la cuenta si el proveedor no tiene (menos a los extranjeros). Se guarda en su ficha con `completarCuenta` (la misma que usa «Ingresar cuenta»); con varias OC del mismo RUT se escribe una vez. Titular con otro RUT: hay que marcar la casilla. Nunca reemplaza una cuenta que ya existe.
- Quien paga ve «Cuenta nueva: la escribió X…, confírmala» (`cuentaEscritaPor` en `revision_json`); también en la extensión.
- Avisos (`avisarPago`): **al mandar** → administradores y quien tenga `compras_pagar`; **al subir** → esos mismos y quien pidió el pago; devuelto y pagado → quien lo pidió. Salen en la campana, en una ventanita (`AvisoComprasModal`, título según `metadata.paso`) y en el teléfono. **A quien hace la acción no se le avisa.**
- **La cuenta sale propuesta desde las cotizaciones ya leídas (pedido del dueño, 2026-12-29; sin desplegar, sin migración ni IA):** `cuenta-cotizacion.ts` busca el RUT exacto en `auditor_extraccion` (de cualquier licitación del mismo cliente) y «Mandar a pago» la muestra llena, con enlace al PDF. **Regla: nunca se guarda sola**; hay que marcar «Revisé la cuenta», y cambiar un dato desmarca la casilla. Dos cuentas en el mismo texto → no se propone; banco o tipo dudoso → en blanco; otra cotización con otra cuenta → aviso. Copia local: 26 proveedores sin cuenta la tendrían. De los que ya tenían, en 6 de 27 la cotización traía otra distinta. Visto en pantalla con la OC 4157. También en «Ingresar cuenta» de «Pagos por hacer» (`?cuenta=id`), para los pagos mandados antes de este cambio (sin desplegar). **Visto en Security (2026-12-29, solo lectura):** la grilla de «Cartola de transferencias» trae `CuentaDestino`, `MailDestino`, `RutCreador` y `RutAprobador` (no el tipo de cuenta). **Pendiente de construir (pedido por el dueño):** guardar la cuenta de cada transferencia leída y proponerla; necesita tabla nueva, con su OK para la base real.
- **Quién carga en Security (decisión del dueño, 2026-12-29): el contador, para que el jefe firme.** En 26 de 30 transferencias de diciembre creador y aprobador eran la misma persona, en 4 no: quien tiene poder de firma probablemente la deja hecha al confirmar. Sin confirmar todavía qué ve el contador en el paso 2.
- **También por correo y WhatsApp (pedido del dueño, 2026-12-29; sin desplegar, sin migración):** `avisarPagoFuera` (`compras-pago-canales.ts`) manda los cuatro pasos a las mismas personas, por detrás. WhatsApp usa la cola de siempre: alerta `pago` («Pagos a proveedores» en Admin > Usuarios), **encendida por defecto**; exige celular en el perfil. El correo no se apaga. Probado en local con correo y WhatsApp falsos (`scripts/scratch/pp-canales.mts`); envío real sin ver.
- El menú «Pagos por hacer» muestra cuántos esperan revisión (`?contar=1`).
- Verificado en la base local: rechazos, destinatarios de cada aviso (`scripts/scratch/pp-avisos.mts`) y pantallas con el asistente y el contador de prueba. Sin ver en producción.
**«Llenar» en Security (pedido del dueño, 2026-12-29; extensión 0.9.0, sin desplegar):** `extension-bancoestado/security.js` muestra dentro de «Transferir en línea a terceros» los pagos asignados a Security y llena el paso 1, una parte a la vez. **Regla: nunca aprieta Continuar, Pagar ni Enviar.** (El robot del servidor carga aparte, con otra regla: ver «Subir a Security».) Marca las partes llenadas hoy en ese computador para no repetirlas. La lista viene de `por-subir?banco=security`; con un servidor sin actualizar no muestra nada. Probado en una copia local del formulario con las librerías del banco (`scripts/scratch/pp-security-simulado.mjs`); **sin probar en el banco real.**
**Botón «Llenar en Security» en «Pagos por hacer» (pedido del dueño, 2026-12-29; extensión 0.10.0, sin desplegar):** Licitank pasa solo el número del pago a la extensión (`licitank.js`); esta abre Security o usa la pestaña abierta, espera que la persona ingrese (15 min), abre el formulario (`security-ir.js`) y llena la siguiente parte pendiente. Con la extensión no se usa la clave del servidor (sí con «Subir a Security», abajo). Chrome no deja que una extensión active enlaces «javascript:»: por eso `security-ir.js` va en world MAIN. Probado con la extensión instalada en un Chrome aparte y páginas simuladas (`scripts/scratch/pp-security-e2e.mjs`, 8 de 8); sin probar en el banco real.
**«Subir a Security» con el robot del servidor (decisión del dueño, 2026-12-29: «solo vamos a subir el pago, no pagar; eso lo hace otra persona desde el banco»; sin desplegar, sin migración):** botón por pago en «Pagos por hacer» → `compras-robot-security.ts` → `subirTransferencias` (`banco-security.ts`), con la misma cuenta y candado de la lectura de transferencias. Llena, comprueba cada campo, pasa al paso 2 y compara cuenta y monto.
- **Regla: solo aprieta el botón final si dice «Enviar a aprobación» o «Enviar a pago»** (este último desde el 2026-12-31: queda «Pendiente de Pago», no sale plata; ver `bancos.md`). Con «Pagar», clave dinámica visible o cualquier aviso del banco, se detiene sin enviar y lo dice en la tarjeta.
- **Regla: nunca repetir a ciegas.** Cada parte se anota ENVIANDO antes de enviarla (`revision_json.robot`). Lo que ya está en el banco no se ofrece en la extensión.
- **Revisa el banco antes y después de cargar (pedido del dueño, 2026-12-29; sin desplegar, sin migración):** lee «Estado de transferencias» (`leerCargadas`: todas las pendientes de 150 días y las pagadas de 60) y cruza por RUT + número de OC (`conciliar`). Carga solo lo que falta. Si sobra, si hay una sin OC, si hay otro pago abierto de la misma OC o si no puede leer la lista, no carga nada. Queda en `revision_json.enBanco` y se ve en la tarjeta, transferencia por transferencia.
- **Monto editable al subir (pedido del dueño, 2026-12-29; sin desplegar, sin migración):** «Subir a Security» pregunta cuánto cargar ahora. Si a ese proveedor nunca se le ha pagado, propone $2.000.000 (tope de Security para la primera transferencia a una cuenta nueva, `PRIMERA_TRANSFERENCIA_SECURITY`): es una propuesta, no bloquea. Nunca carga más de lo que falta. Si queda saldo, el pago sigue en «Por revisar» con «Subir el resto» y se avisa a quienes pagan. LICITANK no sabe cuándo vence el plazo del banco: lo decide la persona.
- **«Subir el resto» también en «En el banco» (pedido del dueño, 2026-12-29; sin desplegar, sin migración):** si «Revisar Security» vio que a un pago ya marcado subido le falta una parte, el robot puede cargarla. Sigue «En el banco» con quien lo subió, se suman los N° nuevos al texto y se avisa. Completo o con de más, no hay botón y el servidor lo rechaza.
- **Correo del proveedor obligatorio para Security (2026-12-29; sin desplegar, sin migración):** el banco real rechazó la OC 4189: con comentario exige el e-mail del destinatario, y el comentario no se puede quitar porque lleva la OC con que se cruza todo. Se escribe en «Subir a Security» y queda en `compras_proveedor.correo_pagos`; si está vacío se propone el `correo` de contacto de la ficha.
- **¿La cuenta es del proveedor? (pedido del dueño, 2026-12-29; sin desplegar; migration-236 ya creada en la base real el 29-dic, vacía):** `validar-cuenta-core.ts` cruza en cada pago abierto el RUT de la OC, el titular de la ficha, el nombre en el SII y en su última factura (XML en S3, sin cupo), las cuentas de sus cotizaciones ya leídas (sin IA) y las ya pagadas en Security.
  - **Verde** = el banco ya transfirió a esa cuenta con ese RUT. **Amarillo** = nada la contradice, falta confirmarla. **Rojo** = otro RUT, u otra cuenta en la cotización sin pago previo.
  - **Regla: en rojo no se sube** (desde la pauta de abajo se llama «negro»; ni robot, ni extensión, ni «Marcar subido»). No hay botón para saltárselo: se corrige la ficha. Una cotización que calza NO deja en verde, porque se puede falsificar.
  - El teléfono para confirmar sale de la factura, nunca del mensaje donde llegó la cuenta. Las facturas casi nunca traen la cuenta (4 de 200 XML).
  - **Historial `banco_cuenta_pagada`:** lo llena «Revisar Security» (hasta 60 cuentas nuevas por vez, 175 días) y cada subida. Sin la tabla todo funciona, pero nada queda en verde. BancoEstado: falta mirar si su lista de beneficiarios muestra la cuenta completa.
  - **Fuentes de cuentas, medidas en la base real (2026-12-29, solo lectura):** `proveedores.list` ya trae banco, tipo y N° de cuenta, y LICITANK los copia en `compras_proveedor.obuma_*` al apretar «Sincronizar con Obuma» (no hay cron): 782 de 2.965 con cuenta; de los 439 con compras en el último año, 122. Obuma no dice el RUT del titular. 103 proveedores traen cuenta en su cotización: 28 también están en Obuma y 22 calzan. De 15 RUT mandados a pago, 5 tienen cuenta en Obuma. La validación aún no muestra la cuenta de Obuma como fuente aparte. **Pauta negro / amarillo / verde propuesta al dueño, sin decidir ni programar.**
  - **Por decidir:** facturas cedidas a factoring (se paga a otro RUT, hoy quedaría en negro) y la prueba de $1.
- **Pauta para subir un pago (decisión del dueño, 2026-12-29; probada en local, sin commit ni desplegar):** `pauta-pago-core.ts` junta proveedor y cuenta en UN color; manda el peor. Reemplaza «Revisé al proveedor» y la regla «si está en Obuma y ya se le pagó, va directo».
  - **Negro, no se sube:** quiebra, término de giro, empresa que no puede facturar, cuenta de otro RUT, u otra cuenta en la cotización sin pago previo. Nadie lo salta: se corrige. **Menos de 1 año** también es negro, pero un administrador lo autoriza con motivo (vale solo para ese pago) y después igual se llama.
  - **(Reemplazado el 2026-12-30: ya no hay que llamar, solo avisa.)** **Amarillo, hay que llamar:** no está en Obuma, primera compra (ni en Obuma ni en LICITANK), cuenta sin pago visto en Security, algo no se pudo revisar, extranjero. Queda quién llamó y con quién habló (`revision_json.confirmada`). Sirve para sus próximos pagos mientras no cambie la cuenta ni aparezca un motivo nuevo.
  - **Verde:** más de 1 año, sin alertas, en Obuma y cuenta ya pagada a ese RUT.
  - **Quién ve las fuentes:** solo `rol = admin` (Alexis y Asesor). El contador recibe frases cortas; se quitan en el servidor (`sinFuentes`, `resumirRiesgo`), también en «Revisar un RUT» y en la extensión. Desde el 2026-12-30 (local) quien no es admin tampoco ve qué se revisó: si está bien, solo «No aparecen problemas legales» en verde suave (`ResultadoRiesgo`); si hay algo malo o sin revisar, lo ve en frases cortas.
  - **Cuentas de Obuma:** el cron `obuma-espejo` las copia a las fichas cada día (`copiarCuentasDeObuma`; a lo más 1 consulta, y solo si algo cambió). Que calce con Obuma no la deja en verde.
- **Carolina González sin pagos (decisión del dueño, 2026-12-29; aplicado en la base real el 2026-12-30, después del despliegue):** pasa de admin a perfil normal con todo habilitado menos pagos; él la ajusta después. Casilla nueva `compras_sin_pagos`: no manda a pago, no busca pagos en el banco, no ve «Pagos por hacer» ni Conciliación (esta última por `compras_administracion` apagado). En una licitación sigue viendo cuánto se ha pagado de cada OC.
  - **Ajuste 2026-12-30 (OK del dueño, aplicado en producción a las 16:05):** no veía todo porque quedó marcado «Encerrar en Compras» junto con «Auditor de Compras». Decidido: **como un admin, sin pagos**, y sigue como «usuario». Encierro apagado; Radar, Dashboard de administrador y Corregir viabilidad encendidos; ve a todos los perfiles; cuenta en las métricas; «Subir pagos al banco» y «Administración» apagados. Respaldo: `scripts/scratch/perfil-12-prod-1798657519988.json`. Sin ver con su sesión. «Órdenes de compra» ahora sale en el menú de todo «usuario» de Compras, con la misma regla de la página (`AppLayout.tsx`, OK del dueño; commit 4188c9eb, desplegado el 2026-12-30 a las 16:13, sin ver en pantalla).
  - **2026-12-30, 16:11 (OK del dueño, en producción):** a las 16:07 el perfil se guardó de nuevo y quedó con los pagos abiertos; se volvió a bloquear («Sin pagos» encendido, «Administración» apagado). De ese guardado se dejó igual: ve solo 6 perfiles y tiene Reglas de la IA. Respaldo: `scripts/scratch/perfil-12-prod-1798657876196.json`.
  - **Decisión final del dueño (2026-12-30): Carolina González es administradora en todo, pero no ve los pagos.** Reemplaza lo de «usuario». La casilla «Sin pagos» ahora vale también para un admin (`sinPagos`, `alcancePagos`, `permisosDeUsuario` en `api-auth.ts`): sin «Pagos por hacer», Conciliación, mandar a pago, buscar en el banco ni avisos de pago. Se marca en Usuarios, también a un admin. En una licitación sigue viendo cuánto se pagó de cada OC. Prueba: `sin-pagos-admin.test.mts`. **Sin commit ni desplegar. Pendiente, en este orden:** desplegar y RECIÉN DESPUÉS pasar al usuario 12 a `rol = admin` (antes, el código viejo le abriría los pagos).
  - **Sus WhatsApp no cambian** (es la jefa de los asistentes): van por `avisos_admin`, que antes el código de WhatsApp no miraba. Por eso **primero se despliega y después se cambia el perfil**: `node scripts/perfil-sin-pagos.mjs --usuario=12 --produccion` (simula; con `--aplicar` guarda y deja respaldo).
  - Deja de recibir en la campana: fallas de automatizaciones, errores reportados y tickets de soporte. Con `admin_usuarios` podría volver a darse los pagos: avisado al dueño.
- **«Revisar Security»** (botón en «Pagos por hacer»): solo mira y actualiza todos los pagos abiertos; el que está completo en el banco pasa solo a «En el banco», con el nombre de quien lo cargó.
- **Por qué:** el 2026-12-29 la OC 4157 tenía sus 3 transferencias pendientes desde el 24-12 y se cargaron 2 más a mano; la OC 4172 tenía además un abono pendiente viejo. En el banco una transferencia pendiente puede quedar semanas sin que nadie la vea. Lo que sobra lo elimina una persona en Security; el robot nunca elimina.
- Solo parte en el servidor publicado, por clic de quien tiene `compras_pagar`. Todas confirmadas → «En el banco» con avisos. Reglas puras y pruebas: `compras-robot-security-core.ts`.
- **Probado** contra un banco simulado (9 casos, `scripts/scratch/pp-robot-e2e.mts`) y la base local. **En el banco real (2026-12-29, OC 4172):** el usuario del servidor sí tiene «Enviar a aprobación»; la primera de 4 quedó confirmada y se cortó antes de llenar la segunda, porque repetir «Transferencias» recarga el menú. Arreglado (ese menú se aprieta una sola vez y el formulario tiene que verse estable), reproducido y probado en el simulado; **sin desplegar**.

**Qué pasa en el paso 2 de Security (leído en el código público de la página, 2026-12-29; no visto en pantalla):** el botón depende del rol del usuario: Apoderado = «Pagar» con clave dinámica; Controller = «Enviar a pago»; Usuario = «Enviar a aprobación». La extensión avisa cuál es. Falta saber el rol del contador. Comentario: máximo 70 caracteres. Security pasará a BICE: ahí hay que rehacerlo; el dueño lo pidió igual.
**Recorrido de Banco Security Empresas (mirado en Chrome con el dueño, 2026-12-29; solo paso 1 de 3, sin llenar ni enviar):** Transferencias → Transferir en línea a terceros. Orden de los campos: cuenta de origen, monto, cuentas guardadas (opcional), nombre, RUT, N° de cuenta (solo números), banco, tipo de cuenta (Ahorro / Corriente / Vista), e-mail (opcional), comentario (sale en comprobante y cartola: ahí va el asunto de la OC), «Guardar esta cuenta» (un alias; en blanco no guarda). El destinatario nuevo se escribe en la misma transferencia, no hay inscripción previa en este paso. Topes publicados: 7.000.000 por transferencia a otros bancos; diario 50.000.000 (Clave Dinámica o Security PASS) o 500.000.000 (Firma Electrónica); primera transferencia a destinatario nuevo de otro banco 2.000.000 (100.000 en prepago y similares), máximo 5 diarias a nuevos, 24 h después sube al máximo. Transferencias Masivas (nómina hasta 500 registros, 5.000.000 por registro): el banco muestra la oferta con «Quiero que me contacten»; parece no contratada. **El sitio anuncia el paso a Banco BICE «próximamente»: no construir una extensión para Security sin saber la fecha.** Sin ver: pasos 2 y 3, y si el pago queda pendiente para que lo autorice otra persona.
**Datos del pago en el orden de Security (2026-12-29; visto en local, sin desplegar):** «Pagos por hacer» muestra monto, nombre, RUT, N° de cuenta (sin puntos ni guiones), banco, tipo, e-mail (correo de pagos) y comentario. **Regla del dueño: no poner topes**; a veces pagan más de 5.000.000. Se copia el monto completo y la división por banco queda solo como ayuda debajo. No se avisa del límite de 2.000.000 a destinatarios nuevos.
**Recorrido de BancoEstado Empresas (mirado en Chrome con el dueño, 2026-12-29; sin llenar, aceptar ni enviar):** Transferencias → Preparar (1 Ingreso, 2 Confirmación, 3 Comprobante). Campos: cuenta de origen, beneficiario (se busca por alias, nombre o RUT; tiene que estar creado), monto, concepto (lista, opcional), mensaje al beneficiario (250 caracteres: ahí va el asunto de la OC). Topes: 5.000.000 por transferencia a terceros; la cuenta mostraba 15.000.000 diario. **Queda esperando firmas; si no se completan, el banco la elimina a los 5 días corridos.** Proveedor nuevo: «Nuevo Beneficiario» → Agenda, pestañas Activados / Por Activar / Crear Beneficiario (alias, RUT, tipo de cuenta que depende del banco, hasta 3 correos; el aviso tapaba la mitad derecha del formulario). Condiciones a nuevos: primera transferencia hasta 1.000.000, segunda después de 24 h, 2.000.000 diarios en total. Pestaña «Importar»: archivo de hasta 30 registros, con enlace «Formato de Importación» (no abierto). También existe «Transferencia Express», sin ver. Sin ver: pasos 2 y 3, y quién firma.
**Decisión del dueño (2026-12-29): los pagos se cargan de a uno; NO se construye el archivo para «Importar».** Se usa Preparar → Digitar, copiando desde la extensión o «Pagos por hacer». El formato queda abajo solo como referencia.
**Archivo de «Importar» de BancoEstado (formato y ejemplo del banco, 2026-12-29):** CSV con «;», primera fila con títulos, máximo 30 transferencias. Columnas: Tipo de Cuenta Origen (3; CCT corriente, CTV chequera electrónica) · Cuenta Origen (15) · Codigo Banco Destino (4, numérico; el ejemplo va sin ceros: 9, 12, 14) · Tipo de Cuenta Destino (CCT, CTV, AHO, CRUT) · Cuenta Destino (18, numérico) · Rut Beneficiario (10, con dígito, sin puntos ni guion) · Nombre Beneficiario (50, opcional, sin Ñ ni acentos) · Monto (11) · Concepto (20, opcional) · Mensaje a Beneficiario (250, opcional: asunto de la OC) · Email 1, 2 y 3 (80, solo cuentas propias). El ejemplo es ASCII. Bancos: 1 Chile, 9 Internacional, 12 BancoEstado, 14 Scotiabank-Desarrollo, 16 BCI/Mach, 27 CorpBanca, 28 BICE, 31 HSBC, 37 Santander, 39 Itaú, 41 JP Morgan, 45 MUFG, 49 Security, 51 Falabella, 53 Ripley/Chek, 55 Consorcio, 62 Tanner, 63 Tenpo, 504 BBVA, 672 Coopeuch/Dale, 697 La Polar Prepago, 699 Tricot Prepago, 729 Prepago Los Héroes, 730 Prepago Tenpo, 732 Tapp Caja Los Andes, 738 Global66, 739 And Co., 741 Copec Pay, 743 Prex, 744 SumUp, 746 Fintual, 747 Metro Muv, 764 Fintoc, 875 Mercado Pago. Sin saber: si acepta beneficiarios no creados en la agenda.
**Pendiente al publicar, en este orden:** ~~migration-233 en producción~~ (hecha el 2026-12-28 con el OK del dueño: la tabla existía en su versión antigua, vacía, y se puso al día) → desplegar → marcar «Subir pagos al banco» al contador (sin eso pierde «Registrar pago»). Después: archivo de nómina para el banco, si se consigue la plantilla.
**Multiempresa:** todo por `cliente_id`; sin nombres de personas en el código.

## 2026-12-28 · La OC dice cuánto falta y sale «Pagada» aunque se pague entera con abonos (sin commit ni desplegar)
Pedido del dueño, mirando 727202-72-LP26. «Con anticipo» pasa a «Con abonos: faltan $X» (`RepartoAdminCard.tsx`).
**Regla / decisión:** una OC con solo anticipos está PAGADA cuando suman el TOTAL de la OC (tolerancia $100), no lo facturado: puede venir otra factura (`estadoPagoOc`). La usan también los pendientes y el conteo de OC pagadas.
**Verificado:** pruebas y pantalla local. En datos reales (solo lectura) había 18 OC con solo anticipos y ninguna cambia a «Pagada».
**Ojo:** la OC 4167 parecía pagada entera por la copia local vieja; en la real su total subió de $6.505.184 a $7.171.419 después de emitirla y faltan $666.235. Antes de decir que una OC está pagada, mirar el total real.
**Multiempresa:** regla pura, sin datos de empresa.

## 2026-12-28 · «Mandar a pago» en cada OC, etapa 1: el asistente de compras (sin commit ni desplegar)
Pedido del dueño: el asistente manda a pago una o varias OC, completas o con abono (monto y razón); los administradores y John González aprueban, pagan en el banco y suben respaldo. Plan por etapas: `docs/plan-mandar-a-pago.md`.
Hecho: botón y casillas en las dos listas de OC (`MandarAPago.tsx`, usado desde `RepartoAdminCard.tsx`), ruta `solicitudes-pago`, tabla `compras_solicitud_pago` (migration-233), reglas en `compras-solicitud-pago-core.ts`. Solo pide: no registra pagos.
**Regla / decisión:** saldo por pedir = total − pagado − ya mandado, calculado en el servidor con el negocio bloqueado; montos CON IVA (es lo que se transfiere). RUT malo o distinto al de la ficha no deja enviar; proveedor fuera de Obuma o cuenta de otro RUT pide confirmar; primera compra, sin cuenta o sin factura solo avisa. El proveedor sale de la OC, la persona no lo escribe.
**Verificado:** 13 pruebas de reglas, rutas reales contra la BD local (979: permisos, otra empresa, varias OC, dos personas a la vez) y pantalla local en claro, oscuro, 1366 y 375 px. NO verificado: subir un adjunto (local escribe en el R2 real) ni con la sesión de un asistente.
**Pendiente:** ver la etapa 2, arriba.
**Multiempresa:** todo por `cliente_id`; los avisos de Compras siguen siendo solo de ICA (`aviso-frontera.ts`).

## 2026-12-28 · «Eliminar» una orden pendiente que ya se compró en otra OC (sin commit ni desplegar)
Caso: 727202-72-LP26 (negocio 1356). Seguían «Sin emitir» 757 (HOFFENS) y 740, 753, 783 (PROTECNICA), pero en Obuma se habían sumado a la línea del producto igual: 757 en la 706 (600 m, OC 4167); 740 en la 717, 753 en la 722 y 783 en la 711 (OC 4169).
**Causa de los «duplicados»:** no los creó el paso de SKU: son renglones distintos del costeo desde el 16-nov (2 bombas para 2 lugares). Al crear los SKU cada renglón recibió el suyo aunque fuera el mismo producto.
**Hecho:** si el proveedor ya tiene una OC emitida, su tarjeta pendiente trae «Eliminar» (`EliminarOcPendienteModal.tsx`, `sacarPendientesYaIncluidos`, `ubicarYaIncluidos`). Muestra en qué línea va cada producto y al confirmar lo une a ella (`unidoA`) y queda «Comprado». No escribe en Obuma ni borra el producto.
**Regla:** solo se elimina lo que a la OC le sobra sobre lo pedido; si no sobra, no deja y lo explica (sin eso se perdería un producto sin comprar).
**Verificado:** pruebas nuevas y la función real con datos de producción, escrituras interceptadas: desaparecen las dos tarjetas y los totales de las OC no cambian. NO visto en navegador.
**Pendiente:** el dueño debe pulsar «Eliminar» en las dos tarjetas (no se tocaron datos); el 740 (30 HP) tiene el SKU de la bomba de 15 HP (6026434258).

## 2026-12-28 · Las OC hechas en Obuma se ven siempre, aunque la compra no esté aprobada (sin commit ni desplegar)
Sin la compra aprobada, «Órdenes y facturas» escondía todas las OC; y con ella, las de un proveedor fuera de la compra elegida. Eran 150 de 317 OC, en 27 negocios (315, 571, 86…). En la base no faltaba ninguna ni había repetidas.
Ahora salen en «Órdenes hechas directo en Obuma», con «Ver OC», factura y «Registrar pago» (`RepartoAdminCard.tsx`, `ocsSinTarjeta` en `compras-pagos-oc-core.ts`). La que ya está en una tarjeta de proveedor no se repite.
**Regla (dueño, 28-dic):** toda OC de Obuma se ve en su licitación de Compras para registrar el pago, haya pasado o no por la aprobación. Emitir OC nuevas sigue exigiendo aprobación.
- Una OC ya anotada como gasto extra (2736-44-LE26: 4088 a 4092) sale con esa etiqueta y sin botón de pago. Anuladas, de garantía y sin efecto siguen fuera.
**Verificado:** tsc, pruebas y datos reales (cada OC sale una sola vez). Sin ver en pantalla (pide sesión).
**Readjudicadas:** la 1271359-92-R126 es la 1271359-92-LE26 (negocio 415, ya en Compras). Sus 6 OC (3977 a 3980, 3985, 4013; $14.090.586 con IVA) no calzaban por el código; `mencionaLicitacion` (`obuma-compras.ts`) ahora acepta el R1xx del mismo año. Con OK del dueño se cargaron en producción (3985 estaba guardada como R126). No abrir un negocio aparte.
**Pendiente:** OC 3924 ($2.045.610) no entra a 1596-16-LP26 (negocio 795): el proyecto 189 de Obuma dice «LP16»; se corrige en Obuma. OC 3715 (3510-18-LP26, negocio 653 PERDIDA) es una garantía de FINFAST: queda fuera.

## 2026-12-28 · Formato fijo de Claude: probado y QUITADO; proveedor y vigencia corregidos (sin commit ni desplegar)
- **No volver a poner formato fijo (`output_config.format`) al leer cotizaciones.** Probado con la API real (Vicuña 617, 622 y 402, US$0,008): cortó 2 descripciones en la comilla de pulgada (`Manguera de 1/2", unidades de 100 m` → `Manguera de 1/2`), sin aviso. Sin él, 0 de 89 respuestas guardadas venían mal armadas. El dueño pidió quitarlo.
- **Proveedor:** «N°: COT-HOFFENS-1112» ya no se toma como nombre. `proveedorDesdeTexto` acepta «Empresa: X» solo si tiene un RUT al lado y no es empresa nuestra (ahí a veces va el cliente).
- **Vigencia:** «válida por 7 días hábiles» salta fines de semana y feriados (`sumarDias` de `compras-plan.ts`). Sin «hábiles» siguen siendo corridos.
- Las cotizaciones ya guardadas no cambian solas.
**Verificado:** pruebas nuevas y comparación antes/después con los documentos de Vicuña, sin gastar IA.
**Prueba real ya sin formato (617, 622 y 402, US$0,009):** 45 de 45 líneas con cantidad, precio y total correctos, descripciones con pulgadas completas, «Hoffens» y vigencia 2-dic bien.
**Flete de la 622 corregido:** la IA sí lo leía ($268.980), pero `fleteMontoConfiable` lo comparaba con el total en US$ (4.880) y lo botaba por disparatado; ahora compara con el total en pesos. Dónde va ese flete: ver «Flete aparte» (28-dic, más abajo).
**Nota contradictoria corregida:** «no se asigna como proveedor» ya no queda en notas si el proveedor quedó puesto (`DUDA_DEL_EMISOR`), y las instrucciones a la IA aceptan «Empresa» con RUT como emisor si no es nuestra ni hay otro. Probado con Claude simulado; las instrucciones nuevas, sin lectura real.
**Pendiente:** la 402 lee «Victoria» por «Vicuña» (letra encimada).

## 2026-12-24 · 1356: «No encuentro cotizaciones de ese proveedor» al emitir la OC de DIMACO (arreglado, sin commit ni desplegar)

- **Causa:** al editar la cotización 407 para ponerle el RUT, tomó el nombre del catálogo («DIMACO SAC») y la compra elegida siguió diciendo
  «DIMACO SpA.». La OC cruza por nombre: quedaba sin RUT ni cotización, y escribir el RUT a mano tampoco servía.
- **Arreglo:** `proveedoresParaOrdenCompra` usa el nombre de hoy de la cotización elegida (`proveedoresRenombrados`, por el id de la clave) si el nombre
  guardado ya no es de ninguna cotización; una OC emitida con el nombre viejo sigue contando. `actualizarCotizacion` también renombra en la compra
  elegida (`renombrarEnCompraElegida`), salvo que otra cotización use todavía el nombre anterior.
- **Pendiente:** ver la OC de DIMACO en pantalla después de desplegar (no se emitió nada).

## 2026-12-23 · Dólares en una cotización (entera o mezclada con pesos): el sistema PREGUNTA; y precio por metro contra tira o rollo (sin commit ni desplegar)
**Regla del dueño:** «los dólares, que pregunte si los cambia a peso o no». El sistema no convierte dólares solo.
- **Mezcla** = unas líneas con US$ y otras con $ en el mismo documento (`marcarLineasEnDolares`, `compras-cotizacion-dolares-core.ts`). La cotización queda en CLP y esas líneas se guardan en la tabla como «precio unitario US$ 3.3674»: `lineasDesdeTabla` les deja precio y total en **null** (`precioUsd` aparte), así ninguna pantalla ni cálculo las toma por pesos.
- Su producto queda asignado **sin precio** y con el aviso «En dólares: US$ 168,37 por unidad…» (`detalle_desviacion`; de ahí sale el monto al confirmar). El auditor de precio se lo salta para no pisar el aviso.
- **Pregunta** (`PreguntaDolares.tsx`: arriba de la lista de cotizaciones, al subir varias y en el detalle). Sí → dólar del día, convierte tabla, texto y productos, reparte el flete de nuevo, anula aprobaciones y agenda el pareo. No → queda en dólares, fuera de la comparación, y se puede cambiar después. Ruta `cotizaciones/[id]/dolares`.
- **Entera en dólares: también pregunta** (dueño, 23-dic: «Sí, que pregunte»). Pendiente = `moneda='USD'` sin `tipo_cambio_usado` (`dolaresPorConfirmar`): no gasta IA, no entra al pareo ni a la comparación, no se puede asignar a mano, y editar sus datos no la convierte. Sí → dólar del día y recién ahí se asigna a los productos (`convertirPrimeraVez`); poner el valor a mano con «Cambiar» también cuenta como sí. No → queda en dólares y se puede cambiar en el detalle. El flete en dólares espera en `notas` («Flete en dólares: US$ X») porque `flete_monto` es siempre pesos.
- Se siguen convirtiendo solos: los **euros**, la **compra directa** y cambiar a mano la moneda de una cotización ya guardada de pesos a dólares («Editar datos» lo avisa).
- **Tira o rollo:** si la cantidad de la línea es justo cantidad del producto × metros del envase (240 = 40 × 6; 300 = 3 × 100) se multiplica sin preguntar (`conversionPorCantidadExacta`). Si no calza justo sigue en «Por decidir». `reparacionesDeUnidad` ya no deshace esa conversión por culpa de otra línea con el mismo precio (era la causa del Dicran 45003).
- Solo vale para cotizaciones que se lean desde ahora; lo ya guardado no cambia.
**Verificado (entera en dólares):** 2.815 pruebas pasan y el banco da igual; en la base local (846, 847, 848) y en Chrome se probó «Sí», «No», «No» y después «Sí», con flete, y la pregunta en la carga de varias (con la lectura del archivo simulada). Sin probar con un PDF en dólares nuevo leído de punta a punta.
**Verificado (mezcla):** 2.812 pruebas pasan (10 nuevas), tipos sin errores y el banco de cotizaciones da igual que antes. Vicuña cargada otra vez en el Docker (negocio local 2040): cots. 617 y 663 quedan con el precio aprobado y la 622 pregunta; en Chrome se probó «No», y después «Pasar a pesos» desde el detalle (dólar $1.010,87: US$ 168,37 → $170.200). El pareo contra lo aprobado casi no cambia (110 → 111 de 146).
**Ojo:** la lectura redondea el unitario a 2 decimales (US$ 0,3164 → 0,32); en dólares se toma el monto exacto impreso en el documento. `listarCotizaciones` nunca traía `notas` (error anterior a esto): al agregarlas vuelven a verse en la lista la pregunta del IVA sin confirmar y la de ficha técnica, que estaban ocultas.

## 2026-12-23 · Prueba del pareo con Claude (solo en la base local de Docker; no se cambió código de la app)
Caso: copia «PRUEBA QA» de 1426039-8-LE26 (31 ítems; negocios locales 2037 Haiku y 2038 Sonnet) con 5 cotizaciones inventadas: 85 líneas, 27 trampas
(más baratas que no cumplen), una escaneada, IVA incluido, descuento global, flete y pack. Pauta escrita antes de correr. Todo en `scripts/scratch/claude-pareo/` (ignorada por git).
- **Resultado:** lectura 85/85 los dos. Pareo: Haiku 5.5 84/85 líneas y 30/31 ítems (US$0,04 las 5 cotizaciones); Sonnet 5.6 83/85 y 29/31 (US$0,56). Sus fallas salieron con confianza «revisar».
- **Lo guardado fue peor que lo que dijo la IA** (Haiku 55 de 66 precios bien, Sonnet 54 de 65), y casi con los mismos errores en los dos modelos, por la plataforma:
  1. `auditarCotizacion` reescribe `cumple` y `detalle_desviacion` mirando solo el precio (regla del 2026-10-06): la IA dijo «cotizan CON asa y se pide sin asa» y quedó «CUMPLE», como la mejor cotización.
  2. El pareo automático no quita lo que puso la primera lectura, aunque él mismo lo deje como sobrante (solo «Corregir pareo» quita, y solo por medida, familia o modelo).
  3. Fundas, sábanas, cojines y repuestos se suman como adicionales al precio del producto (5 casos).
  4. «Butaca lactancia» = silla de amamantamiento: la IA acertó y el control por parecido de texto la descartó.
**Verificado:** pantalla local de Compras en Chrome y corrección contra la pauta. NO se comparó con Kimi en estas mismas cotizaciones; una sola corrida por modelo.
**Pendiente:** que el dueño decida si se conserva el aviso de la IA junto al del precio, y si Claude entra como motor del pareo.
**Segunda prueba, mismo día: 727202-72-LP26 (Vicuña, 146 productos) cargada de nuevo con Haiku** (copia local, negocio 2039; producción no se tocó). 82 archivos distintos de 85, 455 líneas: US$0,50 y ~20 min.
- Contra la compra APROBADA de cada producto: 110 iguales, 1 en dólares guardado como pesos, 4 con el mismo proveedor y precio en otra versión, 1 en que la IA leyó mejor (cot. 402: el papel dice «precios con IVA» y está como neto). En 18 el equipo eligió otra marca, modelo o tipo y la IA no lo propuso; 10 líneas quedaron sin poner; 2 con precio por metro en vez de por tira o rollo.
- Falla de lectura: la cot. 622 (Hoffens) trae los precios en US$, la IA devolvió moneda vacía y quedó en pesos (US$2,33 → $2,33) en 14 asignaciones, todas como «CUMPLE». Tres cotizaciones quedaron sin nombre de proveedor. Causa: ese PDF mezcla tuberías en US$ con PVC, llaves y flete en pesos, y la cotización admite una sola moneda. En la copia del 1356 real (22-dic) está en USD, así que lo que venía en pesos quedó × 1.024 (llave de paso $1.771 → $1.813.770): 5 productos por corregir.
- En esta licitación casi todos los productos se comparan contra el mismo costeo unitario ($121.849), así que «Cumple» por precio no dice nada. Pasa también en el 1356. Causa sin revisar.
**Pendiente:** en el sistema real, corregir a mano los 5 productos en pesos de la cot. 622 y revisar el IVA de la 402 (lo decide el dueño). Sonnet no se corrió en este caso. Lo de la moneda y la tira o rollo se arregló: ver la entrada siguiente.

## 2026-12-24 · Cotizaciones y fichas con Claude, y carga masiva que no deja nada sin leer (sin desplegar)
**Decisión del dueño (24-dic):** «pasemos las cotizaciones y fichas a API de Claude en Negocio y Compra» y «la carga masiva tiene que ser pausada para que se puedan leer bien y no deje nada sin leer».
- **Claude encendido por defecto** si hay `ANTHROPIC_API_KEY` (`LECTOR_DOCUMENTOS=kimi` lo apaga): cotizaciones, fichas, ficha → producto, pareo de cotizaciones (esfuerzo `medium`) y hojas escaneadas de Compras y Auditor. Si falla o se queda sin saldo, sigue Kimi → GLM y se avisa (`ia-saldo.ts`, cuenta `claude`).
- **La comparación ficha ↔ bases pasó a Claude Sonnet el mismo día** (ver `auditor.md`; el auditor de costos, a Haiku). Haiku y Sonnet dieron «cumple» a una llave de latón donde pedían bronce: ahora lo frena el código.
- **Carga masiva** (`CotizacionesMasivas.tsx`, reglas en `carga-masiva-core.ts`): una sola cola de a 2, hasta 150 archivos; lo que falla se reintenta solo una vez tras 15 s; lo que igual no se lee queda «Sin leer» con el motivo y «Leer de nuevo»; lo que no se puede subir también sale en la lista. Si se cortó la conexión, el archivo ya guardado se reconoce y no se sube dos veces. El pareo espera a que terminen las lecturas en curso (`conLecturaEnCurso`; vive en la memoria del servidor).
- **«Leer de nuevo»** ahora relee el archivo si no había líneas o quedó a medias, y completa proveedor, precio, moneda e IVA cuando nunca se había leído. No toca lo que escribió una persona. Los euros se convierten o quedan sin convertir, nunca como pesos. Un documento sin ningún precio también sale «Sin leer».
- **Cotizaciones largas:** van enteras a la IA (200.000 caracteres, antes 40.000) y si la respuesta llega cortada se piden las líneas que faltan. Si no se completa, dice «Lectura incompleta». Tope para guardar en Compras: 60.000 bytes; si la tabla no cabe, se avisa.
- **Negocios y fichas de Compras:** el mismo reintento, una vez y de a una.
- **Celular:** los botones del encabezado de Compras ya no se enciman con las fechas.
- **Verificado:** suite completa, tipos, «Leer de nuevo» en la base local con IA falsa (pesos con IVA, euros, dólares y archivo que no abre), y la carga simulada en el navegador con respuestas falsas (Compras 1356 a 1366 y 375 px; Negocios 751 a 1366 px). **NO probado:** una lectura real con Claude desde la app (gasta saldo; pedir el OK) ni modo oscuro.
**Multiempresa:** la llave de Claude es una sola (.env); falta una por cliente.
**Pendiente:** cargar saldo en Claude y poner `ANTHROPIC_API_KEY` en el VPS antes de desplegar; mirar las primeras lecturas y el gasto.

## 2026-12-24 · Regla del dueño: de una cotización no se esconde nada (sin commit ni desplegar)
«No debe esconder precios ni nada»: toda línea leída tiene que verse, esté en un ítem, sin asignar o sin precio.
- **Error antiguo corregido** (`compras-cotizacion-lineas.ts`): la expresión que reconoce «se guardaron en neto (÷ 1,19)» había perdido las barras y nunca calzaba, así que el IVA no se consideraba al comparar; también el desempate por números (3" y 4").
- `ListaCotizaciones.tsx`: el descuento general también cuenta al comparar (una silla adulto figuraba como la de párvulo, 772); las cotizaciones en dólares también listan sus líneas sin asignar y muestran sus montos en dólares; la segunda opción del mismo proveedor dice de qué ítem es opción; si el precio guardado no es el de la línea, lo dice; las líneas sin precio se avisan en la fila, también en celular.
- `AuditorOpcionesPanel.tsx` (Negocios): la fila avisa «N sin precio» y ya no oculta «no va» cuando hay otras sin ítem.
- **Medido:** 477 cotizaciones, 2.277 líneas de 25 negocios: 0 quedan como asignadas con un precio distinto sin decirlo. Prueba: `cotizacion-nada-oculto.test.mts`.
- **Visto en pantalla** con la base local, modo claro (Compras 2041 y 1356 a 1366 y 375 px; Negocios 751 a 1366 px). En celular el aviso y el proveedor salían cortados: ahora el proveedor ocupa su propia línea. **Sin ver:** modo oscuro.
**Multiempresa:** sin datos de empresa; todo parte del negocio.

## 2026-12-24 · Un ítem con varias cotizaciones: se guardan todas las que sirven (sin commit ni desplegar)
El dueño avisó que un ítem puede tener más de una cotización. El pareo guardaba solo la principal de cada producto y botaba las alternativas ya validadas; en la copia de Vicuña (2041) faltaban 102 de los 492 precios que dejó el equipo.
- `compras-pareo-completar-core.ts` ahora también agrega: **OTRA_OPCION** (la alternativa validada por el pareo, la más barata de cada cotización) y **MISMA_OFERTA** (otra cotización trae el mismo modelo que el ítem ya tiene). Quedan como «revisar», nunca reemplazan un precio.
- **Medido sin IA:** repitiendo un pareo con respuestas guardadas (2040), de 34 alternativas que se botaban 15 son iguales a las del equipo, 8 con otro precio y 11 que el equipo no tiene. MISMA_OFERTA tapando precios conocidos en una copia (43 negocios): 170 iguales, 15 distintos, 39 que no estaban. En la copia de Vicuña se pasa de 390 a 414 de los 492 precios del equipo; los otros 78 son casi todos equivalentes elegidos por una persona.
- **Verificado:** suite completa (2.840) y tipos. Límite: una cotización guarda UN precio por ítem; si trae dos modelos para el mismo ítem, queda uno. Una máquina usada como equivalente de varios ítems distintos sigue siendo a mano.
**Multiempresa:** todo parte del negocio.

## 2026-12-24 · Fichas y cotizaciones que se resuelven solas (sin commit ni desplegar)
Pedido del dueño: «que se automatice… que el asistente o perfil tenga que hacer lo menos posible pero con un buen resultado». Todo esto es código, sin IA ni gasto extra.
- **La ficha va donde se cotizó** (`fichas-por-cotizacion-core.ts`, `fichas-por-cotizacion.ts`, `ubicarFichas` en `compras-fichas.ts`): si un proveedor cotizó ese modelo (o casi el mismo nombre) para un producto, la ficha queda en ese producto y en TODOS donde se cotizó. Corre antes de la IA al subir una ficha y otra vez después de cada pareo (la cotización puede llegar después). Si la IA duda pero coincide con lo cotizado, también se asigna.
- **Reglas:** asignar no es aprobar (falta comparar con las bases y que apruebe una persona). No se asigna con medida menor u otro material. Lo que una persona quitó o movió no vuelve solo. No toca productos aprobados o comprados.
- **Pareo** (`compras-pareo-completar-core.ts`): después de la IA agrega el precio a los ítems con el MISMO texto en las bases, y al producto cuyo modelo trae una sola línea. Solo agrega: no cambia ni quita, no toca cotizaciones que repartió una persona ni pares marcados «No sirve». Dos precios para el mismo texto = no elige.
- **«Por decidir»:** «Misma línea» solo se pregunta si calzan medida y material; no se ofrece lo que vale menos del 10 % del mejor precio, ni kits de repuesto, ni dosificadora por sumergible; parecido mínimo 0,3 (era 0,25). Una respuesta vale para todos los ítems iguales. Lo que ya no se pregunta sigue en la cotización como línea sin asignar.
- **Medido contra lo que dejó el equipo:** fichas, 23 licitaciones: de 448 encuentra destino para 219 y acierta en 212. Precios, 30 negocios, escondiendo lo guardado: mismo modelo 190 iguales y 1 distinto; ítem repetido 107 iguales y 3 distintos. Los umbrales se ajustaron con esas mismas licitaciones: en nuevas puede bajar. Vicuña (2041): fichas pendientes de 220 a 63; «Por decidir» de 57 a 16; precios nuevos solo 2 (el pareo ya tenía 137 de 146 con precio).
- **Verificado:** 2.835 pruebas (`pareo-automatico.test.mts`), tipos sin errores; `ubicarFichas` corrida de verdad en la copia local y repetida (la segunda no agrega nada). NO visto en pantalla ni en producción; el completado del pareo se probó sin la corrida completa con IA.
**Multiempresa:** todo parte del negocio; no hay datos de empresa en el código.
**Pendiente:** las fichas asignadas solas todavía se comparan con las bases con el botón (esa parte usa IA). Lo medido antes con Haiku sigue pendiente de repetir (pedir el OK).

## 2026-12-24 · Lector con Claude Haiku (se construyó APAGADO; ENCENDIDO el mismo día, ver la entrada de arriba), respuesta corta con semáforo y memoria del equipo (sin commit ni desplegar)
Lo aprobó el dueño el 23-dic. Se construyó sin gastar saldo de IA.
- **Lector** (`lector-claude.ts`): cotizaciones (`compras-cotizacion-ocr.ts`), fichas (`auditor-lector.ts`) y ficha → producto (`auditor-sugerir-linea.ts`). Se enciende con `LECTOR_DOCUMENTOS=claude` y `ANTHROPIC_API_KEY`. Si Claude falla, sigue Kimi. El pareo, el auditor de costos y el comparador con las bases NO cambiaron.
- **Respuesta corta** (`respuesta-corta-core.ts`): amarillo «Revisa» o rojo «No conviene», una frase, la página de la ficha y lo ya decidido. Nunca verde. El rojo lo pone el código: medida menor, bronce/latón, otra familia, o ya descartado para algo parecido. «Asignar las sugeridas» se salta los rojos.
- **Memoria del equipo** (`memoria-equipo-core.ts`, `memoria-equipo.ts`): junta compras elegidas, opciones aprobadas o descartadas con motivo, correcciones de IVA o precio y «Por decidir». **Regla: solo sugiere, nunca asigna ni aprueba**; con el lector de Claude, una ficha con antecedente baja de «alta» a «media». «No usar más» la oculta en toda la empresa (tabla `memoria_equipo_oculta`, se crea sola).
- Semáforo y memoria funcionan con Kimi y sin IA: aparecen al desplegar, aunque el lector siga apagado.
- **Medido con Vicuña (negocio 2041, sin IA, ocultando la propia Vicuña):** de 87 fichas que usa el equipo, 33 solas + 29 bien sugeridas (antes 27) + 25 sin encontrar. **La memoria casi no subió el acierto**: su aporte es mostrar el antecedente. El semáforo atajó 8 coplas de 20 a 90 mm sugeridas con «confianza alta» para la de 110 mm.
- Pruebas: 2.826 pasan, tipos sin errores. `chequear-aislamiento` marca 2 problemas ajenos a esto (`soporte_mensajes` y `GET /api/soporte/tickets/[id]`).
**Multiempresa:** la memoria se lee y se oculta por `cliente_id` del negocio. La llave de Claude es una sola (.env), falta una por cliente.
**Pendiente:** probar con la API real el lector ya conectado (nunca se ha llamado desde la app); repetir ficha → producto con la memoria (costó US$0,12 sin ella; pedir el OK antes); actualizar la copia de Vicuña; comparar con otras 2 o 3 licitaciones; una sola lectura para Negocios, Auditor y Compras (hoy cada uno lee por su lado); la pantalla propia del Auditor no muestra el semáforo.
## 2026-12-23 · Vicuña COMPLETA con Claude Haiku: cotizaciones + fichas + comparación con las bases (prueba local, sin cambiar código)
Pedido del dueño: ver el gasto real. Se mandó el PDF o la foto ORIGINAL a la API (más el texto). Copia local, negocio 2041; producción solo se leyó. Archivos en `scripts/scratch/claude-vicuna-completa/` (ignorada por git).
- **Costo real de la licitación: US$1,51.** Leer 83 cotizaciones 0,16 (0,002 c/u) · leer 106 fichas distintas 0,76 (0,007 c/u) · ficha → producto 0,12 · comparar 40 productos con las bases 0,09 · pareo 0,39 (medido en la corrida anterior de hoy, negocio 2040; no se repitió). Lo mismo con Kimi: US$14 a 18 (calculado, no medido).
- **La prueba gastó US$1,81**: US$0,35 se botaron porque el puente dejó pasar el auditor de costos (GLM, tope de 12.000 tokens) y Haiku se cortaba; US$0,3 en releer cotizaciones buscando características, que quedó a medias por el tope.
- **Cotizaciones:** 83/83 leídas, 455 líneas, 77 cuadran con el total impreso (las otras 6 no se pudieron comprobar), ninguna sin proveedor. Pareo: 111 de 146 igual a lo aprobado.
- **Fichas:** 106/106 leídas, pero 3 quedaron cortadas por largas. De las 87 que usa el equipo: 33 asignadas bien solas, 27 bien sugeridas, 27 sin encontrar (7 por venir como cotización o sin marca; 1 quedó puesta en otro producto).
- **Bases:** 162 de 168 respuestas iguales a las de hoy (138 son «falta dato»). Error serio: dio CUMPLE a una llave de latón donde piden bronce; en otra igual lo detectó y hoy figura como que cumple.
- **Para construirlo:** esfuerzo `low` y 32.000 tokens de salida al leer; `medium` se cortaba. La cuenta de Claude permite 80.000 tokens de salida por minuto: con más de ~8 llamadas a la vez rechaza (429).
- **Al mes (proyección con las llamadas de 30 días):** lectura, pareo, asignar fichas y comparador ≈ US$20 contra US$181 hoy. Reemplaza la estimación anterior de US$7,5. Sin contar `auditor.costo` ni `auditor.compras`, que no están probados con Haiku.
**Referencia (lo dijo el dueño, 23-dic):** Vicuña (727202-72-LP26) es la licitación para medir la lectura con Haiku, por ser de las más grandes en ítems (146). Sigue en trabajo: antes de volver a medir, actualizar la copia local con lo último que decidió el equipo (producción solo se lee; la copia llega al 21 o 22-dic). Comparar también con otras 2 o 3 licitaciones.
**Resuelto:** el dueño aprobó construirlo; ver la entrada del 24-dic.
## 2026-12-23 · El pareo pagaba la misma pregunta a la IA hasta 14 veces al día (arreglado, sin commit ni desplegar)
Caso real: 727202-72-LP26 (negocio 1356, 86 cotizaciones). Cada cotización subida rehacía el pareo de TODO el negocio (~108 llamadas a K3). En 30 días Compras
gastó US$64 en K3; unos US$37 parecen repetidos (mismo tamaño de pregunta el mismo día: es una estimación).
Ahora `compras-pareo-memoria.ts` reutiliza la respuesta si la pregunta es idéntica (texto completo). Pregunta de nuevo si cambia cualquier dato, si el pareo insiste por
una línea que la IA no nombró, o con el botón «Corregir pareo». Vive en el proceso: al reiniciar o desplegar, la primera corrida se paga entera.
**Verificado:** contando llamadas con los datos reales y la IA simulada, una cotización más pasa de 108 a 1 (1356), de 77 a 1-2 (751) y de 41 a 1 (772). Pruebas en `compras-pareo-memoria.test.mts`. NO visto en producción.
**Pendiente:** mirar `ia_uso` una semana después de desplegar. Eliminar una cotización antigua cambia la numeración de las líneas y obliga a preguntar de nuevo.
**Multiempresa:** la clave es la pregunta completa, no se cruzan datos entre clientes.

## 2026-12-23 · OC 4138 (1191688-50-LE26, negocio 296): cambiar el PRODUCTO de una línea en Obuma no se reflejaba (arreglado, sin commit ni desplegar)

**Causa:** el calzado (265) se emitió con el SKU de la careta (6026767216, el mismo del producto 263). En Obuma le pusieron «CALZADO DE SEGURIDAD VARIOS» (60264231414). Al «Actualizar desde Obuma» no calzaba ni el nombre ni el SKU: la línea quedó sin producto, el calzado volvió a «Pendiente» y la tarjeta siguió mostrando el SKU viejo (sale de `compras_sku`).
**Hecho** (`compras-oc-lineas-core.ts`, `compras-oc-obuma.ts`):
- Una línea que no es de ningún producto conocido se asigna al que quedó sin línea si calzan justo cantidad y precio (uno solo, o varios que suman la línea). Si hay dos lecturas posibles, no se adivina. Recupera también los que ya se habían soltado.
- Al actualizar, el SKU del producto en Licitank (`compras_sku`) pasa a ser el de la orden y queda en el historial («SKU cambiado: A → B»). No se toca si la línea junta varios productos.
- «Sincronizar con Obuma» también detecta que cambió solo el producto (antes comparaba solo total, cantidades y precios).
**Verificado:** 2.745 pruebas y tsc ok; función real con datos de producción en solo lectura (escrituras interceptadas) en la 4138 y la 4170; en las otras OC nacionales vigentes no cambia nada. No visto en navegador.
**Pendiente:**
- 4138: corregida a mano en producción el 23-dic con OK del dueño (SKU 60264231414, línea enlazada al 265, «Comprado», evento 59527). Respaldo: `scripts/scratch/respaldo-oc4138-antes.json`.
- Desplegado el 23-dic 12:24 (commit dadf3f15). 4138 y 4170 revisadas en la BD: ok. La 4170 (1356) se actualizó con el botón a las 13:42 y los seis pozómetros de 100 m (714, 743, 765, 787, 1154, 1156) quedaron «Comprado». Como van juntos en una línea, cinco conservan su SKU anterior (743, 765, 1154, 1156: 6026427209; 787: 6026427218) y la orden usa 6026427211: por decidir si se igualan.
- 4138: Obuma sigue con 150 unidades ($8.298.465, ya pagados), pero la factura 3831702 es por $6.583.449 = 119 unidades. Faltan 31 ($1.715.016 con IVA): confirmar si viene otra factura o si hay que bajar la cantidad.
**Multiempresa:** regla común, sin datos de empresa en el código.

## 2026-12-22 · Editar y eliminar un SKU ya creado (probado en Obuma real; desplegado el 23-dic, commit d797446c)
«Deshacer SKU» dejaba el producto activo en Obuma y no se podía editar. Ahora cada fila de la tabla de SKU tiene «Editar» (`EditarSkuModal.tsx`) y «Eliminar» (`compras-sku-editar.ts`, `actualizarProductoObuma` en `obuma.ts`).
**Decisión (dueño):** al eliminar, el SKU sale de Licitank y se DESACTIVA en Obuma (su API no borra productos ni cambia el código).
**Reglas:**
- Con una OC vigente de la licitación (emitida por Licitank, OC propia o hecha a mano en Obuma) no se elimina. Las hechas a mano se ven según la última sincronización.
- Solo se desactiva lo que creó Licitank y nadie más usa (otra licitación, otra OC, compras o ventas en Obuma). Si no, se quita solo de esta licitación y se dice por qué.
- Editar un producto compartido pide confirmar. No se acepta un nombre que ya tenga otro producto activo.
- Primero Obuma y después Licitank: si Obuma falla, no se cambia nada. Se relee para confirmar y se avisa si Obuma cambió otro dato.
- Un producto desactivado ya no sale como duplicado ni parecido, pero su código sigue ocupado.
- Obuma ignora un `0` o un texto vacío en `productos.update`: se manda `00` y un espacio. Sin eso, «Eliminar» no desactivaba.
**Verificado (22-dic):** tsc, 2.731 pruebas y, desde la pantalla con la base local, edición y eliminación REALES en Obuma del producto de prueba TEST00009 (id 1076816): cambió solo lo pedido y quedó desactivado. Se dejó como estaba, salvo la descripción, que quedó con un espacio en vez de vacía.
**Sin comprobar:** si Obuma borra los campos que no se mandan (por eso se mandan todos). TEST00009 sirve para futuras pruebas.
**Multiempresa:** usa la cuenta de Obuma de ICA, igual que la creación de SKU.

## 2026-12-22 · «El sistema está lento»: la actividad de Compras congelaba LICITANK para todos (arreglado y desplegado el 22-dic)
**Causa:** `GET actividad` comparaba cada acción con todos los eventos específicos. Con los 10.000 registros del 1356 ocupaba el único proceso de la app ~4 s, y la ficha abierta
lo repite cada 30 s: en ese rato `/api/health` pasaba de 16 ms a 4,6 s, en cualquier pantalla. Internet, VPS y MySQL estaban bien.
**Arreglo:** `sinAccionesRepetidas` (`compras-bitacora.ts`): horas agrupadas por persona y ordenadas. Misma regla (misma persona, 20 s).
**Regla:** nada de comparar «todos contra todos» sobre el historial: un cálculo largo en una ruta frena a todos los usuarios, no solo a quien la pidió.
**Verificado:** mismo resultado en las 230 licitaciones reales con actividad (1356: 2.597 → 8,5 ms en el PC), tsc y 592 pruebas de Compras. En producción: `actividad` 4 s → 0,13-0,22 s, `/api/health` mientras corre 4,6 s → 0,02-0,05 s, ficha 1356 completa 6,8 → 2,1 s.
**Pendiente:** la ficha baja la actividad completa (casi 1 MB en el 1356) cada 30 s: pedir solo lo nuevo. `documentos-generados` quedó en ~0,8 s y no frena a los demás.
**Multiempresa:** regla común, sin datos de empresa en el código.

## 2026-12-22 · La observación de la OC la escribe solo la persona (sin commit ni desplegar)

Caso real: 5300-65-LP26, la OC salió con «Compra para licitación 5300-65-LP26 · Cotización 3 (#672)» sin que nadie lo escribiera.
Se quitó el texto automático en `emitirOrdenCompra` (`compras-oc-obuma.ts`) y se corrigió la ayuda del campo en `RepartoAdminCard.tsx`.
**Regla (dueño):** el sistema no pone nada en la observación; si queda vacía, la OC sale sin observación. El código de la licitación sigue en la referencia, que es lo que la enlaza.
**Verificado:** tsc. No se emitió una OC real en Obuma ni se vio en pantalla.

## 2026-12-22 · 727202-72-LP26 (1356): «Tu compra» sin cuadro, «Calculando…» y marcas que se pierden (arreglado y desplegado el 22-dic)

**Causas y reglas:**
- **Sin cuadro:** la tuerca 692 ($0, incluida en el perno) solo está en la cotización #371 de DICRAN y el perno pasó a la #617. Regla: «va incluido» vale si al mismo PROVEEDOR se le compra algo con precio, aunque sea con otra cotización (`incluidosSinSuProducto`, `compras-precio-vs-costeo.ts`).
- **«Calculando…»:** `por-decidir` ocupaba el servidor ~8 s leyendo los mismos textos por cada línea × producto. Ahora se recuerda lo leído (`compras-cotizacion-emparejar.ts`; lo devuelto se comparte, no modificarlo). Medido: 7,3 s → 0,6 s, mismos 23 casos. La pantalla recalcula solo si cambian las marcas, las cotizaciones o los productos.
- **Marcas perdidas:** `AuditorComprasCard` guardaba la compra elegida encima del borrador compartido ANTES de leerlo, si la lectura tardaba. Regla: no se guarda nada hasta haber leído el borrador; si la lectura falla, se reintenta cada 5 s.
- **Avisos falsos:** `POST escenarios` solo calcula y va SIN bitácora ni aviso; elegir es `PATCH`. Quedan los antiguos (7.102 registros y 4.256 avisos al medirlo): no se borraron.
- **«Compara los precios»** nunca se marcaba hecho (venía fijo en no). Ahora: hecho si hay compra elegida o si todos los productos tienen proveedor.
**Verificado:** tsc, 950 pruebas de Compras y Auditor, y pantalla local con las escrituras bloqueadas (borrador lento y con falla: cuadro de $103.605.360, sin guardados antes de leer).
**Estado del negocio:** cotizado y elegido 146/146; COMPRA y MARGEN APROBADAS otra vez por Alexis el 22-dic 16:19, por $103.729.693 (la había deshecho a las 15:51); 6 OC emitidas, 82 productos COMPRADO y 64 sin OC.
**Pendiente:**
- A las 16:11 el borrador de Carolina (12:34) quedó reemplazado por la compra elegida, con la sesión de Alexis en producción; calza con esa falla. Se perdieron 15 productos de DICRAN marcados en la #617 (2 % más barata, −$124.189): 685-691, 715, 727, 746, 748, 798, 815, 816, 818. NO se restauró, y la compra ya se aprobó con los precios de la #371: marcarlos y volver a elegir puede reabrir la aprobación (decide el dueño). La OC 4166 ya salió con precios de la #617.
- Tope de 100 conexiones: causa y arreglo propuesto en `infra.md`.
- Lento sin tocar: `escenarios` GET (4,6 MB). `actividad` se arregló el mismo día (entrada de arriba).
**Multiempresa:** reglas comunes, sin datos de empresa en el código.

## 2026-12-22 · OC 4169 (727202-72-LP26, negocio 1356): «Sincronizar con Obuma ahora» no actualizaba la OC emitida (arreglado, sin commit ni desplegar)

**Causa:** hay dos copias de la OC. El botón del Comparativo renovaba `obuma_compras`, pero no `compras_orden_compra_obuma` (lo que emitió Licitank). La 4169 se modificó desde Licitank con cantidad 1000 en tres líneas (neto $4.127 millones) y se corrigió en Obuma juntando repetidos (717+740, 722+753, 711+783): 20 líneas, $25.179.705. Al usar «Actualizar desde Obuma» (11:35), 740, 753 y 783 volvieron a «Pendiente» y se podían comprar dos veces.
**Hecho:**
- `actualizarOcsEmitidas` (`compras-oc-obuma.ts`): los botones «Sincronizar con Obuma» también dejan al día las OC emitidas que quedaron distintas (total o unidades por precio). Se salta anuladas e INTERNACIONALES.
- `repartirLineasOc` (`compras-oc-lineas-core.ts`): si la línea de Obuma creció justo en la cantidad de otro producto del mismo proveedor y precio, los dos siguen en la OC (`unidoA` en `items_json`). Si no calza exacto o hay dos lecturas posibles, no se junta. Recupera también los que ya habían vuelto a «Pendiente». La tarjeta y el Comparativo muestran a cada producto su parte de la línea.
- «Modificar OC» pide confirmar si una cantidad sube 10 veces o más (desde 100 unidades) o si el neto pasa del triple.
**Verificado:** 568 tests y tsc ok; funciones reales sobre la BD de producción en solo lectura (escrituras interceptadas): la 4169 queda con sus 23 productos comprados y $25.179.705. No visto en navegador.
**Efecto al desplegar:** el botón también corregirá, en su negocio, las OC 3996, 3998 (1191), 4003 (609), 4032 (1350), 4064, 4068, 4072 (1089) y 4150 (996), que hoy difieren de Obuma.
**Pendiente:** (a) desplegar y pulsar «Actualizar desde Obuma» en la 4169; hasta entonces NO emitir otra OC a PROTECNICA por 740, 753 y 783 ($4.988.897 neto); (b) NO usar «Actualizar desde Obuma» en la OC 4071 (1137): es internacional con montos en pesos y `sincronizarOcDesdeObuma` los multiplica por el tipo de cambio ($7.180 millones); «Modificar OC» hace lo mismo. Corrección: multiplicar solo si la moneda de la OC no es pesos (`rel_moneda_id` 1 = CLP). El dueño decidió dejarlo para cuando llegue el momento (22-dic); (c) el producto 740 (SS642) tiene el SKU de la SS 624/22 (6026434258).

## 2026-12-22 · «Esta pantalla no pudo mostrarse» (React #310) en «Compra y logística» (sin commit ni desplegar)

**Causa:** en `RepartoAdminCard.tsx` el `useState` de «Traer de Obuma» quedó después del `if (loading) return`. Al terminar de cargar, React veía un hook de más y se caía la ficha completa. Le pasa a cualquier negocio al abrir ese paso (o el de Obuma), no solo al 1928. `tsc` no lo detecta; la regla `react-hooks/rules-of-hooks` de ESLint sí.
**Arreglo:** el `useState` subió junto a los demás. Visto en local (negocio 1928, BD Docker); la regla quedó limpia en `app/compras`, `app/negocios` y `app/components`.

## 2026-12-21 · Acciones masivas en Fichas técnicas (sin commit)

Al marcar productos aparece una barra: **Sí cumple / No cumple / Quitar respuesta** (solo aplica a genéricos; los de ficha obligatoria se dejan igual y se avisa cuántos), **Marcar genérico / Exigir ficha**, **Comparar con las bases**, crear incidencias. «No cumple» pide confirmación. «Marcar todos» marca solo los que se ven (según filtro o búsqueda). La ruta acepta `productoCompraIds` (hasta 500) en `exigencia` y `cumple_generico`. En productos específicos sin ficha, «No tengo la ficha: completarla a mano» pasa a botón principal. Visto en local (barra con 141 marcados); no se pulsaron las acciones masivas. Pendiente: «Máquina de electrofusión» aparece como genérica, la heurística es floja con maquinaria.

## 2026-12-21 · «Leer todo el proyecto» (Fichas técnicas) (sin commit)

**Problema (negocio 1356, 141 productos):** solo 6 cumplían, 34 con ficha sin comparar, 97 sin ficha. Causas: nada leía solo (había que marcar a mano en «Traer del proyecto», que solo ofrece PDF/PNG/JPG y esconde nombres con «cotiz/anexo»), la cola de lectura vivía en el navegador, las cotizaciones con datos técnicos pasaban por un filtro de texto, y nadie comparaba tras asignar.
**Hecho:** botón «Leer todo el proyecto» → `compras-lectura-proyecto.ts` corre en el SERVIDOR (2 en paralelo): lee las cotizaciones del negocio sin el filtro por texto (`fichasDesdeCotizacion forzar`) y los documentos del proyecto (PDF, imagen, Word, Excel, texto; salvo bases/anexos/comprobantes/garantías…), asigna, y después compara contra las bases los productos con ficha sin comparar (tope 80). Avance en pantalla (`?lectura=1`, cada 3 s) con resumen final y errores. Lo ya leído no se relee. La IA que ubica la línea recibe ahora hasta 520 caracteres del detalle de la línea (antes 260).
**Límite conocido:** el avance vive en la memoria del proceso: si el servidor se reinicia hay que volver a pulsar (retoma lo que falta). Probado en local sobre la 1356 (lee, asigna, muestra avance). Sin migración.

## 2026-12-21 · Fichas técnicas: «Fichas subidas» y «Por asignar» compactas (sin commit)

**Pedido del dueño:** las fichas se veían muy grandes y asignarlas era tedioso (50 filas iguales de «PERFECO · COT PETROFLEX»).
**Hecho:** «Fichas subidas» pasó a lista densa de una línea (ver / descargar / eliminar con ícono; con más de 6, desplegable con scroll). «Por asignar» agrupa por documento, trae la sugerencia ya puesta con un solo botón «Asignar», buscador de producto escribiendo (lo sugerido primero), «Asignar las sugeridas (N)» y «Descartar las que no calzan (N)» (con confirmación; solo documentos sin ninguna sugerencia). Cada ficha muestra sus características (`detalle`) para distinguir las que llegan con el mismo nombre.
**Por qué no se emparejan solas:** son cotizaciones de precio con productos genéricos («Manguera PERFECO», solo diámetro y presión); el sistema solo asigna con confianza ALTA y aquí ninguna línea calza con seguridad. No se cambió ese criterio a propósito: asignar a ciegas contaminaría el costeo.
**Mejora 21-dic:** la sugerencia por nombre ahora suma las características de la ficha (diámetro, presión…) pero solo entre líneas que ya comparten una palabra del nombre (sin eso daba falsos positivos: cable de 50 m ↔ llave de 50 N). Sigue siendo solo sugerencia.
**Genéricos con «Sí, cumple / No cumple» (21-dic):** en un producto genérico una persona responde directo si cumple lo que piden las bases (sin ficha ni especificación escrita); «Sí» deja pasar, «No» bloquea. Queda registrado quién y cuándo (evento `generico_cumple` en auditor_evento, sin migración). Subir ficha sigue disponible. Para productos con «ficha obligatoria» el Sí/No no cuenta.
**Visto:** negocio 1356 (local, BD Docker) a 1366 y 800 px; oscuro solo parcialmente. Sin probar el clic de Asignar ni Descartar (no se tocan datos).

## 2026-12-21 · Rechazar y deshacer precio y margen desde la tabla de aprobación (sin commit, pantalla sin ver)
La barra de cierre de «Qué se va a aprobar» solo tenía «Aprobar la compra completa y el margen». Ahora el jefe de ventas también ve «Rechazar precio y margen» (pide motivo; rechaza la compra y el margen pendiente juntos) y, ya aprobada, «Deshacer aprobación» (vuelve ambos a pendiente). La ruta `PATCH aprobaciones` con `DESHACER` ahora acepta `tipos` (antes solo `tipo`). Archivos: `TablaAprobacionCompra.tsx`, `AprobacionesCompraCard.tsx`, `aprobaciones/route.ts`. tsc limpio; sin probar en pantalla.

## 2026-12-21 · Ficha técnica o especificación a mano, obligatoria para mandar a aprobar

**Pedido del dueño:** los productos genéricos (brocas, discos de corte: las bases solo piden medidas) se resuelven con una especificación escrita a mano; los específicos necesitan ficha técnica sí o sí; sin una u otra no se puede mandar a aprobar.
**Hecho (código, sin commit ni desplegar):** `compras-exigencia-ficha.ts` (puro, 7 pruebas): sugiere FICHA o ESPECIFICACION según los requisitos de las bases (genérico solo con ≤ 4 requisitos y ninguno de marca, modelo, norma, potencia, controlador, capacidad…; sin requisitos = ficha) y da el veredicto. migration-229 (3 columnas en `compras_producto`; **aplicada en producción el 2026-12-22 con OK del dueño**, `scripts/aplicar-migration-229.mjs`; sin ella todo sigue como antes con la sugerencia). `panelFichas` trae `exigencia` y `faltaParaAprobar`; acción `exigencia` en `/api/compras/[id]/fichas`. Bloqueo SIN excepción en `proponerAprobacionCompra` y `enviarCotizacionAAprobacion` (`bloqueosDeFicha`); la tabla de aprobación pasa «sin ficha» de Revisar a No pasa. Pantalla (`FichasTecnicasCard.tsx`): etiqueta de tipo, «Listo/Falta», cuadro «Falta para mandar a aprobar», selector del tipo y «Completar a mano» con una casilla por requisito de las bases.
**Verificado:** tsc, 504 pruebas de compras, y en el servidor local (puerto 3100, BD Docker, `NEXT_DIST_DIR=.next-docker`) el negocio 891: etiquetas, cambio de tipo guardado, formulario y bloqueo al proponer (400 con el aviso). **No verificado:** guardar la especificación (R2 apagado en local) ni en producción.
**Pendiente:** definir quién puede cambiar el tipo (hoy cualquiera que opere Compras), si aplica igual a compras rápidas y OC propias, y revisar con casos reales que la sugerencia no deje genéricos equipos que necesitan ficha.

## 2026-12-21 — Admin salta el bloqueo de ficha al mandar a aprobar
Pedido del dueño (1356): un admin puede mandar a aprobar aunque falte ficha/especificación o haya validaciones pendientes (sin pedir motivo). Queda anotado en `detalle.validacionesPendientes` de la compuerta. Aplica a `proponerAprobacionCompra` y `enviarCotizacionAAprobacion` (parámetro `esAdmin`). Siguen pidiendo motivo: exceso de presupuesto y margen bajo el mínimo. La ficha obligatoria sigue sin excepción para no-admin. Sin commit ni desplegar; tsc ok.

## 2026-12-18 · Lectura de cotizaciones compartida entre Compras y Negocio

**Pedido del dueño:** que las cotizaciones se lean en todos los formatos y no fallen, en Compras y en Negocio a la vez.
**Hecho (código, sin commit ni desplegar):** `lectura-archivo.ts` (archivo → texto, una sola capa: PDF, imagen, Word con encabezado y fotos pegadas,
Excel/ODS, CSV, texto, HTML, RTF, PowerPoint, correo .eml con adjuntos, ZIP; .msg/.rar/.heic dicen qué hacer) y `lectura-verificar.ts`
(precios que no están en el documento + una segunda pasada de IA). Compras: tope de texto 12.000 → 40.000, el motivo del fallo se ve en pantalla y en las notas,
y se quitaron los nombres de empresas escritos en el prompt. Sin proveedor externo nuevo ni dependencias nuevas.
**Mismo día, segunda tanda:** fotos y escaneos se leen primero con VISIÓN (Kimi K2.6, `lectura-vision.ts`, máx. 8 páginas; GLM-OCR y Tesseract de respaldo):
en una foto de una cotización nuestra GLM-OCR leyó «6.000,000» por «6.000.000» y las sumas seguían cuadrando. Páginas con imagen: se revisan 60 y se leen 12, con aviso si quedan.
Herramienta de pruebas sin guardar: `npx tsx scripts/probar-lectura.mts --negocio|--compras|--carpeta=…`.
**Pruebas en Negocio con la BD (18-dic, sin guardar):** 4/4 documentos que fallaban y conservan archivo ahora se leen (otros 4: archivo vacío o borrado; los fallos viejos eran del proveedor de IA);
11/11 PDF digitales ya leídos dan los mismos ítems y suma; 7 escaneos/imágenes: precios idénticos, y en 2 fichas HDPE salen todas las filas de la tabla (verificado contra el original) más un ítem general.
**5 cotizaciones ficticias de 1548962-3-LE26** (`scripts/banco-lectura/generar-pruebas.mts` + `leer-pruebas.mts`): Compras 30/30 precios; Negocio 29/30, arreglados en código el
precio de cantidad 1 con descuento, el flete sin «$» y «Validez: 10 días». **Descuento global en Negocio (regla del dueño): lo decide quien cotiza, por ítem o para toda la cotización**; sin decidir, el costo va sin
descontar y la tarjeta muestra «Decidir» (`descuentoGlobalDe`, evento `descuento_global` en `auditor_evento`, sin migración). No visto en pantalla.
En la prueba en pantalla (local) el Excel volvió al precio de lista: la IA varía las etiquetas («actual» al de lista, total de línea dentro del detalle).
Arreglado en `elegirPrecio`: con cantidad y total de línea rige el unitario que multiplicado da el total. Para subir archivos en local hay que tener las
claves R2 (en `.env.development.local` van vacías a propósito).
Negocio → Auditor avisa arriba del resumen **qué ítems faltan por cotizar** (clic = ir a la línea); pedido del dueño 18-dic.
El resumen del Auditor muestra **total cotizado** (lo más barato de cada línea) además del **total comparado**; el presupuesto se compara solo cuando está completo.
**Regla del dueño (18-dic): en el Auditor de Negocio cada renglón es un «ítem», no una «línea»** (línea = la de las bases, que agrupa ítems). Textos
visibles cambiados en panel y mensajes; identificadores y columnas siguen diciendo linea. Costeo y Compras no se tocaron.
**Una línea de las bases se oferta entera o no se oferta**: el resumen del Auditor muestra cada línea (cotizados, costeo, cotizado, estado) y
`evaluarAvance` no deja pasar a Pre-postulación una línea con parte de sus ítems sacados.
El resumen del Auditor dice cada cifra en palabras del dueño (paga hasta / tu precio de venta / tu costo según el costeo / lo que cobran
los proveedores, comparado con el costeo de ESOS mismos ítems). Se quitó «total comparado»: no se entendía.
Compras con 25 cotizaciones reales (18-dic, sin guardar): el precio principal coincidió con el guardado en todas las que lo tenían, salvo una
captura de Mercado Libre que tomaba el precio tachado; arreglado (`precioRebajado`: con «N% OFF» rige el vigente).
La carga masiva de Compras acepta los mismos formatos que el lector (antes omitía Word/Excel/texto). En la asignación, la línea con nombre
idéntico al ítem manda su precio (dos toldos casi iguales quedaban con uno solo). Datos de prueba en el negocio 582 (8 cotizaciones ficticias,
ids 654-661): BORRAR al terminar las pruebas.
Regla: una línea que se llama exactamente como un ítem y no alcanza en cantidad no le pone precio a otro ítem distinto (queda la pregunta en las
notas). NO ampliarla a parecido aproximado: medido en scripts/banco-cotizaciones se pierden precios buenos (el proveedor cotiza 1 y vale para varios).
Banco al 18-dic: 417/446 bien (93,5 %; sin 1356 95,3 %), aprobadas 55/58, 12 precio mal, 17 faltan. Correr evaluar.mts --ia antes y después de tocar el pareo.
Revisión de los 29 fallos: arreglados capacidad en litros (va la que alcanza) y equipo en $0 con su plata como adicional. Varias «esperadas» del
banco (nivel PLATA) están mal: guardan el total de 4 unidades como unitario. SIN DECIDIR (dueño): rollo cotizado por metro, ¿precio por rollo =
$/m × metros del rollo (hoy, $136.000) o total de la línea ÷ rollos pedidos ($140.000, lo que aprobó el equipo en 2736-44)?
«Por decidir» suma dos dudas: MISMA_LINEA (un nombre contenido en el otro) y POR_METRO (rollo: total ÷ rollos o precio × largo). Así quedó resuelta la regla del rollo: decide quien cotiza.
**Pendiente:** probar Compras con documentos reales y ambas en pantalla; falta el banco de medición de lectura (Word, Excel, fotos, escaneos con respuesta correcta)
y correr `scripts/banco-cotizaciones` antes de desplegar. Ideas sin hacer: modelo con visión de respaldo, partir documentos de más de 40.000 caracteres, HEIC y .msg.

## 2026-12-17 — OC internacional de 2378-117-LP26 (negocio 1385): el proveedor con RUT genérico SIGUE sin solución (solo lectura, sin código)
- La API de Obuma sigue eligiendo por RUT: según la copia, la OC 4154 (16-dic, RanSun) quedó a nombre de OMAR MARTIN. Tras emitir hay que cambiar el proveedor a mano en Obuma.
- `OBUMA_WEB_RUT` / `OBUMA_WEB_CLAVE` faltaban en producción; el dueño las agregó el 17-dic y el contenedor las tomó (app sana). Falta probar «crear proveedor extranjero» desde Licitank (primera prueba: Dihua).
- Pendiente: Hangzhou Dihua (USD 1.119,50) no está en Obuma ni se emitió su OC. El transporte de USD 1.800 que nombra la aprobación no está en el costo aprobado (margen 32,7 % → 27,6 % si se suma).

## 2026-12-17 (tarde) — Precio a un lado, margen al otro, dos clics (commit 38e4ff80, desplegado; vista en producción sin apretar botones)
- **Regla del dueño:** nada de «Paso A / Paso B». `PrecioYMargen.tsx` (reemplaza a `PasosConjuntos.tsx`) muestra precio y margen lado a lado; un clic envía ambos y otro los aprueba.
- Se quitó la casilla «Revisé el detalle» (el detalle queda en «Ver detalle»). El motivo sigue obligatorio solo cuando la regla lo pide (margen < 20 %, sobre presupuesto o validaciones sin hacer).

## 2026-12-17 — Compra y margen se envían y se aprueban de una vez (commit 3dd38f5e, desplegado según el dueño; pantalla y avisos sin probar)
- **Regla del dueño:** no se envía ni se aprueba una por una. `PasosConjuntos.tsx` (vista «por proveedor») tiene un solo envío y una sola decisión para
  las dos; «Aprobar la compra completa» de la tabla también aprueba el margen pendiente. En la base siguen siendo dos compuertas (deshacer es por tarjeta).
- Si una ya está aprobada o el margen reabre solo, el botón va solo por la que falta. Sin escenario elegido no se envía la compra.
- **Un solo aviso** (pedido del dueño, mismo día): la pantalla manda `tipos: [...]` en una llamada y el servidor avisa una vez al jefe (al enviar) y al
  encargado (al decidir: campana + un correo). Si la segunda compuerta falla, el aviso va solo por la que quedó hecha.

## 2026-12-16 — Revisión de la cotización Garoen en 5300-65-LP26 (negocio 1240, cot. #635): pendiente
- El documento es neto **$47.600.000** (lista 54.628.200 − 7.028.200; con IVA 56.644.000). Al subirla quedó en $47.597.551; después se editó a mano
  poniendo 56.644.000 (con IVA) y sin descuento, y el producto quedó en $54.628.200. Solo se revisó (lectura en producción); dato sin corregir.
- Fallos vistos en código, sin arreglar: (1) descuento en monto se pasa a % con 2 decimales (−$2.449); (2) `vigenciaDelTexto` no lee
  «Validez de la Oferta: 18-12-2026»; (3) al editar la cabecera quitando el descuento, el precio del producto no la sigue.
- **Arreglado el mismo día (sin commit ni desplegar; pantalla sin ver):** los 3 fallos, y regla del dueño: **la cotización avisa que trae descuento y si
  está aplicado o no**, con botones «Aplicar descuento» / «No aplicarlo» (`compras-descuento-core.ts`, ruta `cotizaciones/[id]/descuento`). Solo avisa si las
  cifras del documento lo prueban. 401 cotizaciones reales: 10 con descuento, 8 aplicado, 2 NO (#214 negocio 1333 y #635). **migration-226 APLICADA en
  producción** el 2026-12-16 con OK del dueño (montos sin cambios).
- **Desplegado y re-subida la de Garoen (#639 reemplaza a #635):** total $47.600.000 y vigencia 18-12-2026 bien, pero el producto quedó a lista
  ($54.628.200) y el aviso decía «aplicado». La IA puso unitario de lista + total descontado, sin cantidad. Corregido en `normalizarLineas` y en
  `compras-descuento-core.ts`.
- **Cierre 2026-12-16 (desplegado, visto en producción):** re-subida (#640) se leyó bien: TRACTOR $47.600.000, compra $64.225.000 (margen 42,8 %).
  Compra aprobada por el dueño; margen enviado al jefe de ventas. Queda sin resolver: flete sin confirmar y VOLTEADORA (Elitex) con pérdida (−17,1 %).
- **Pendiente (fichas dentro de la cotización):** la de Garoen trae la ficha en la página 2 como IMAGEN y el sistema no la leyó («solo trae marca, modelo y
  año»). Subida a mano como JPG: de 3 a 10 de 24 requisitos.
- **Arreglado en código (2026-12-16, sin commit ni desplegar):** `pdf-paginas-imagen.ts` pasa por OCR las páginas con una imagen grande; lo usan el Lector
  (`transcribirDocumento`) y el filtro automático de fichas (`fichasDesdeCotizacion`). Probado con el PDF real (Tesseract local). Las cotizaciones leídas
  antes conservan su lectura guardada: ahí la ficha se sube a mano.
- **OC 4155 (Garoen) dice «SIN CABINA»** y las bases piden cabina cerrada con aire: avisado al dueño.

## 2026-12-14 — RanSun (importación, 2495-17-B226): «crear proveedor» desde Licitank NO lo creó en Obuma (solo lectura, sin cambios de código)
- El 11-dic «Asesor» lo creó desde Licitank con RUT 55.555.555-5. La ficha local 2971 «Ransun Heavy Industry Technology (Shanghai)» quedó enlazada al id Obuma 204875, que es XIAMEN WEIYOU (ficha 536). En Obuma no existe ningún RanSun por nombre.
- Causa probable: `proveedores.create` con un RUT ya registrado devuelve el id existente y `crearProveedorObuma` no compara la razón social.
- Además la tarjeta (`RepartoAdminCard`, `verificarTodosProveedores`/`verificarProveedor`) consulta solo por RUT, sin nombre: con RUT genérico siempre dice «no está».
- La proforma trae US$710 de transporte interno (Xuzhou–Qingdao) que la OC propuesta ($10.681.886 = US$9.720) no incluye.
- Pendiente (a decisión del dueño): crear RanSun a mano en Obuma; comparar razón social tras crear; enviar `nombre` y mostrar `ElegirExtranjero` en la tarjeta; desenlazar la ficha 2971 del id 204875.
- Arreglado el mismo día (tsc ok, 51 pruebas de Obuma ok; SIN ver en pantalla ni desplegar): la tarjeta consulta el proveedor por RUT **y nombre**; con RUT genérico y «no está» muestra `ElegirExtranjero` y un campo «nombre exacto en Obuma» (para el recién creado: la lista sale del espejo, que se actualiza a diario); `crearProveedorObuma` con RUT genérico relee por id y falla si el nombre no coincide. Falta: crear RanSun a mano y en el VPS `UPDATE compras_proveedor SET obuma_proveedor_id = NULL WHERE id = 2971 AND obuma_proveedor_id = '204875';`.
- 14-dic: en producción (BD del VPS por túnel) se soltó el enlace de la ficha 2971 (RanSun) con el id 204875 (1 fila; la 536 Xiamen intacta). RanSun aún sin crear en Obuma: el formulario exige contacto y teléfono, que la proforma no trae; la ficha local tiene además otro nombre («Ransun Heavy Industry Technology (Shanghai)»).
- 14-dic (cierre): RanSun creado en Obuma como «RanSun Industry Co., Limited» (extranjero, 55.555.555-5) y enlazado en el negocio 996 con «Buscar por nombre»; la tarjeta ya deja crear la OC. **Pendiente:** contacto («POR COMPLETAR») y teléfono («000000000») en la ficha de Obuma son provisorios; confirmar la razón social antes del anticipo (la ficha del 11-dic decía «Ransun Heavy Industry Technology (Shanghai)»). La OC no se ha emitido; tras emitirla, cambiar a mano el proveedor en Obuma a RanSun.

## 2026-12-14 — Lista de extranjeros en vivo (`proveedoresConRutGenerico`, `compras-proveedores.ts`)
- «Elegir entre N extranjeros» salía del espejo (diario): el creado hoy no aparecía (19 vs 20 en Obuma). Ahora se lee de Obuma en vivo y el espejo queda de respaldo. PanTai no existe en Obuma al 14-dic: hay que crearlo a mano allí (con RUT 55.555.555-5 la creación desde Licitank no funciona, ver RanSun). SIN ver en pantalla, sin commit ni desplegar.
- Mismo día: `ElegirExtranjero` busca por una parte del nombre y tiene «Actualizar lista»; se quitó el campo «nombre exacto en Obuma» de la tarjeta (pedido del dueño: no obligar a recordar el nombre). La copia de proveedores de producción se actualizó a mano (19→20). Sin ver en pantalla.
- En modo pruebas (`OBUMA_MODO=pruebas`, el local) la lista de extranjeros usa la copia: las respuestas de Obuma están grabadas y son viejas. Visto en localhost (negocio 994): 20, «ran» encuentra RanSun.

## 2026-12-14 — Pantai (negocio 994): segunda vez que «crear proveedor» con RUT 55.555.555-5 no crea en Obuma
- La API devolvió el id de RanSun; el freno de `crearProveedorObuma` lo detectó. Con RUT genérico hay que crear a mano en la web de Obuma. Pendiente: crear «Shenzhen Pantai Precision Instruments Co., Ltd.» y que Licitank deje de ofrecer el botón de crear para extranjeros.
- Resuelto el mismo día: Pantai creado en la web de Obuma (id 205562, con contacto, correo, cuenta y SWIFT en observación); copia de producción actualizada. Programado `obuma-web-proveedor.ts`: los extranjeros se crean desde Licitank por el formulario web (`proveedor-nuevo_cl1.php?rut=Extranjero`, usa `OBUMA_WEB_RUT/CLAVE`). tsc y 91 pruebas ok; el botón de Licitank SIN probar de punta a punta (probar con el próximo extranjero, fuera de modo pruebas), sin commit ni desplegar. Multiempresa: el acceso web es el de ICA.
- 2026-12-14: Pantai quedó 4 veces en Obuma (205562-205565). Buena: 205562 (OC 4152). Las otras 3 quedaron inactivas (Obuma no ofrece eliminar proveedores en la web). Causa no confirmada: las copias aparecieron 1-2 min después del primer guardado; posible reenvío de la página proveedor-nuevo-ok.php (no recargarla).

## 2026-12-11 — OC con el nombre del SKU de Obuma, no el de la licitación (2495-17-B226, OC 4148) (tsc ok; SIN probar con una OC real; sin commit ni desplegar)
- Problema: la OC salía con «Trompo para sal» aunque el SKU en Obuma se llama «ABONADORA DF-650P». Causa: la línea mandaba `it.descripcion` (texto de la licitación) como `producto_nombre`.
- Regla: la línea de la OC (al emitir y al agregar líneas en «Modificar OC») lleva el NOMBRE del producto en Obuma; si no se puede leer, el de la licitación. `datosProductosObuma` en `obuma.ts`.
- Pendiente: las OC ya emitidas (4148 y hermanas) siguen con el nombre viejo; corregir con «Modificar OC» o a mano en Obuma. El emparejamiento de «Actualizar desde Obuma» pierde el punto por nombre, pero sigue calzando por código, cantidad y precio.
- Reparación de OC ya emitidas (mismo día): botón «Usar el nombre del SKU en las líneas» en «Modificar OC» → `renombrarLineasOcConSku` (`compras-oc-obuma.ts`, acción `usarNombresSku` en `orden-compra-obuma/modificar`). Reenvía la OC completa a Obuma (como «Modificar OC») cambiando solo el nombre de las líneas con SKU; no toca flete ni líneas sin SKU; si nada cambia no escribe. Sin probar con una OC real ni en pantalla; sin commit ni desplegar.
- Tarjeta de OC (`RepartoAdminCard`): la columna «Producto» muestra el nombre del SKU en Obuma (`nombreSku`, puesto por `GET orden-compra-obuma` desde el catálogo en caché, tope 3 s) y debajo «En la licitación: …». Si el catálogo no llega, queda el nombre de la licitación. La OC en Obuma ya iba con el nombre del SKU (la 4148 se reparó en producción). Sin probar en pantalla; sin commit ni desplegar.

## 2026-12-10 — «Compara y elige»: productos numerados (en código; sin commit ni desplegar)

- Pedido del dueño: cada fila lleva su número (el de la lista completa; no cambia al buscar).

## 2026-12-10 — Tipo de cambio visible y editable por cotización (en código; sin commit ni desplegar; pantalla sin ver)

- Pedido del dueño (611669-17-LE26, PanTai en USD): ver con qué dólar se calculó y poder cambiarlo.
- Detalle de la cotización → «Tipo de cambio»: «1 USD = $X», día y fuente («Puesto a mano» si no es el de ningún día guardado) y «Cambiar».
- `cambiarTipoCambio` (compras-auditor.ts), `PUT …/cotizaciones/[id]/tipo-cambio`: recalcula cabecera, flete, precios por producto, extras, líneas y sets; anula aprobaciones. Frena valores a más del doble o menos de la mitad.
- Regla: «Editar datos» ya no reemplaza el tipo de cambio guardado por el de hoy.
- Arreglado de paso en «Editar datos»: en moneda extranjera el flete se volvía a multiplicar, y un precio con decimales (1187.5) se leía 11875. Cotizaciones ya editadas antes podrían tener esos montos inflados: no se revisaron.
- Probado contra la BD local de Docker (fila temporal); `tsc` sin errores.

## RELEVO SKU Y OC (2026-12-07): empieza aquí
Pedido del dueño: QA completo de la creación automática de SKU y OC, sin duplicar en Obuma, simple de usar; se retoma desde otra cuenta.

**En GitHub (commit `04129f4c`):** candados para no duplicar SKU ni OC, no enlazar un SKU al producto de otro, aviso si la OC puede haberse creado sin respuesta, avisos de proveedor claros y freno a nombres casi iguales.
**También en GitHub (commits `4316a81e` y `fac5b3fb`) y desplegado según el dueño (2026-12-07):** propuesta de SKU a ~15 s, revisión de nombres de 155 a 36 s, lista compacta y nombre con varias líneas. Las notas de abajo que dicen «sin commit ni despliegue» quedaron atrasadas.
**Estado:** tsc limpio y 2358 pruebas bien. **Comprobado en licitank.cl (2026-12-07, sin crear nada):** la propuesta del 751 ya responde con el cambio (88 filas, 8 con varias líneas al mismo precio; bandeja bien) y la pantalla desplegada trae los textos nuevos. La lista no se vio abierta en producción: el 751 no tiene compra aprobada allá (0 de 88).

**Nombre con varias líneas al mismo precio (arreglado 2026-12-07, aprobado por el dueño):** se usa la que más palabras comparte con el producto (`laQueCalza`, también al crear de a uno); si empatan o ninguna calza, las tres primeras. «Marcar las completas» se salta toda fila con varias líneas, que sale en «Con aviso» y muestra las otras en el detalle. En el 751 la bandeja ya sale «BANDEJA METALICA 20X10 SOLO» (`scripts/scratch/qa-sku-varias-lineas.mts`). **Visto en pantalla (local, 1366 px):** 7 filas con varias líneas, las 7 con aviso, en «Con aviso» y 0 marcadas por «Marcar las completas» (42 de 88 marcadas; no se creó nada). **Caso que sigue mal:** «SET EXTRACCION IMPLANTE» (751) se propone como «SET INSERCION IMPLANTE» porque su cotización asignada no trae extracción de implante; queda avisado y sin marcar: revisar el pareo. Una revisión guardada en el navegador conserva el nombre viejo hasta «Volver a proponer».

**Pendiente:**
0. **Revisado en producción el 2026-12-07 (solo lectura), negocio 891 (759-30-LE26, cocina):** 10 OC emitidas desde Licitank (4123-4128, 4130, 4141-4143), las mismas 10 que Obuma tiene con ese código, todas con folio: la emisión real SÍ funciona (el punto 1 de abajo quedó atrasado). Por revisar con el equipo: OC 4124 (IMAHE) marcada pagada por $7.114.647 y sus facturas suman $6.222.109 (faltan $892.538). Impuesto específico de las bencinas: el dueño dice que ya lo están trabajando (no tocar desde esta tarea): la tarjeta de la OC 4143 (combustible) no muestra la línea de impuesto específico y su total neto ($26.005) no cuadra con el monto ($46.036).
1. Nunca se emitió una OC real (sin autorización): no se sabe qué responde Obuma al crearla. Candidato propuesto (2026-12-07, falta que el dueño confirme que la compra va): negocio 994 (611669-17-LE26, luminancímetros), compra y margen aprobados, con proyecto Obuma, sin SKU ni OC; PanTai (3 unidades, USD) y Ferrecert (calibración, sin RUT). Alternativa: 1240 (falta aprobar margen). Dueño confirmó la compra de PanTai; antes de crear se vio: (a) **fallo:** la ficha de PanTai tiene el RUT de Comercial MP (el comprador de la proforma) y `proponerProveedor` no descarta los RUT propios que vienen de la ficha o cotización (sin arreglar); (b) los SKU ya existen en Obuma sin enlazar (6026427207 luminancímetro, 6026438206 calibración): usar esos, no crear; (c) proforma US$11.800 = 3 × 3.900 + envío 240 − descuento 140. **Prueba en producción detenida (2026-12-07, con OK del dueño):** hecho en el 994: vinculado PR-195 y enlazado el SKU 6026427207 (nada creado en Obuma; sin proveedor ni OC). **Fallos que la frenan, sin arreglar:** (1) `proponerProveedor` propone el RUT propio guardado en ficha/cotización; (2) un RUT ya guardado no se puede corregir desde Proveedores (`guardarRutDeProveedorYVerificar` solo llena vacíos); (3) `registrarProveedorCreadoEnObuma`, con el RUT genérico 55.555.555-5 y ficha local sin id, la enlaza con `proveedorPorRut` = el primer extranjero de Obuma (otro proveedor). No crear PanTai hasta arreglarlos. **Arreglados (2026-12-07; tsc y 2358 pruebas; `scripts/scratch/qa-proveedor-rut.mts` contra Docker simulado, datos restaurados; sin commit ni desplegar):** el RUT de la empresa compradora anotado como del proveedor cuenta como «sin RUT» (y se rechaza al escribirlo); el RUT se puede corregir en Proveedores mientras la ficha no esté enlazada a Obuma (se copia a sus cotizaciones); con 55.555.555-5 Obuma se consulta por NOMBRE y al crear se enlaza el id que devuelve. **Regla (dueño, 2026-12-07):** en Obuma todos los proveedores internacionales se crean con 55.555.555-5; al poner ese RUT debe salir la lista de nombres para elegir (solo OC internacionales). Esa lista existe en el formulario de cotización (`AuditorComprasCard`, no se tocó); **Agregada a «Revisar las OC» y «Proveedores por crear» (2026-12-07, aprobado; `ElegirExtranjero.tsx`; sin commit ni desplegar):** al elegir se pide confirmar, la cotización toma ese nombre y la ficha queda enlazada por el id de Obuma; si es nuevo se crea (sin país «CHILE») y queda enlazado aunque la razón social difiera del nombre de la cotización. Probado en pantalla en local simulado (994), datos restaurados; tsc y 2358 pruebas. **Desplegado (commit `21120d18`) y comprobado en licitank.cl el 2026-12-07 sin guardar nada:** en el 994 la lista trae 19 extranjeros y PanTai no está; falta el correo para crearlo. La lista muestra duplicados ya existentes en Obuma (Shandong Jiubang ×3, Ningbo Bopu ×2). **Para retomar tras desplegar:** en el 994, «Revisar las OC» → PanTai sin RUT → escribir 55.555.555-5 → no está en la lista, así que «3. Proveedores» → crearlo (falta un correo: la proforma no trae) → OC de US$11.800 (3 × 3.900 + flete 100). Paneles de compra directa, fletes y servicios consultan sin nombre: a un extranjero ya creado y sin enlazar lo dan por «no está» (crear queda frenado por el nombre).
2. El producto de prueba `QA-LICITANK-1` (id 1132982) sigue activo en el Obuma real.

**Recorrido completo en local simulado (2026-12-07, negocio 994, datos restaurados):** proyecto, SKU (1 enlazado, 1 creado), 2 proveedores (nacional y extranjero) y 2 OC (la extranjera US$11.800 exactos). Repetir OC, doble envío, SKU y proveedor con igual RUT/nombre quedan frenados. Un negocio cancelado (1110) rechaza escrituras. Arreglado (sin commit): `proveedorPorId` no veía los proveedores simulados. **Arreglados los cuatro (2026-12-07, aprobado; tsc y 2358 pruebas; desplegado en `3affa151` y visto en licitank.cl sin crear nada: la fila «calibracion» del 994 pide revisar y el 1110 cancelado no muestra avisos):** (a) si un producto de Obuma trae TODAS las palabras del nombre nuevo, la fila pide revisar aunque la IA diga que no existe (5 de 88 filas en el 751); (b) «Crear proveedor en Obuma» desde «Revisar las OC» lleva al paso «3. Proveedores», con la ficha de la cotización; (c) el resultado de una OC internacional dice «exenta de IVA» (revisado solo en código); (d) en un negocio cancelado no sale el aviso para crear SKU ni revisar OC. Sin tocar: la lista de OC emitidas sigue rotulando «con IVA» las internacionales (la tabla no guarda si es internacional). OBUMA_MODO=pruebas lee respuestas grabadas (`.obuma-grabado/`), no Obuma en vivo.

**Cómo probar:** con la BD Docker local (`licitank-dev-db`), no la del VPS (pedido del dueño), y `OBUMA_SIMULAR=1`. Negocio 751, pestaña «Aprobación y SKU» → «Revisar todos en una lista». El catálogo simulado se borra al recompilar el servidor.

## 2026-12-07 — Lista de SKU compacta (en código; vista en local a 1366 y 800 px; sin commit ni despliegue)
**Regla:** cada fila muestra producto, nombre, subcategoría, costo, venta y una línea de estado con «Ojo: …»; el resto va en «Ver detalle» (o «Ver todos los detalles»). Una fila que se edita queda abierta. Errores y «Ya existe en Obuma» siempre a la vista.
**Medido (751, 88 filas):** de 18.561 a 6.171 px (211 → 70 px por fila).
**Multiempresa:** solo pantalla.

## 2026-12-07 — Revisión «¿ya existe con otro nombre?»: de 155 s a 36 s (en código; medida en el navegador local con la IA real; sin commit ni despliegue)
**Regla:** `RevisionSkuModal` manda hasta 16 productos por vuelta, en 4 pedidos de 4 a la vez, y muestra cada resultado apenas llega (antes: 1 pedido de 4 cada vez).
**Medido (751, 58 productos, 15 pedidos):** 155 s → 36 s, 0 fallos. Si un pedido falla se detiene la revisión y se avisa, como antes.
**Pendiente:** lo largo de la lista de filas (~10.800 px).
**Multiempresa:** sin cambios de datos ni de cuentas; hasta 8 llamadas de IA simultáneas por persona (4 pedidos × 2) mientras revisa.

## 2026-12-07 — Propuesta de SKU: de ~38-67 s a ~15 s (en código; medida en local con la IA real; sin commit ni despliegue)
**Causas:** las 4 tandas de IA (22 productos, ~8 s cada una) iban una detrás de otra; y glm-4.7 a veces se come la comilla que abre un texto (`"tipo":Silla Comedor"`), lo que botaba la tanda entera y la rehacía en mitades.
**Reglas:** tandas de a 4 a la vez (`pedirPorTandas`, parámetro `aLaVez`); `reponerComillas` antes de dar una respuesta por perdida; si aun así no sirve, queda en el log cómo venía.
**Medido (751, 88 productos):** 13,6-16 s en 6 corridas, sin rehacer tandas ni rechazos por límite. Medidor: `scripts/scratch/qa-sku-propuesta-tiempos.mts`.
**Pendiente:** (la revisión «¿ya existe con otro nombre?» ya se aceleró, ver arriba).
**Multiempresa:** sin cambios de datos ni de cuentas; son 4 llamadas simultáneas por propuesta (el gasto de IA es el mismo).

## 2026-12-07 — SKU: los nombres casi iguales también se frenan (en código; probado en Docker simulado; sin commit ni despliegue)
**Regla:** mismo nombre = igual sin mirar mayúsculas, tildes, espacios ni signos (`claveNombre` en `compras-subcategoria-core.ts`), respetando medidas (1,5≠15, 1/2≠12, 5%≠5). No cubre plurales, sinónimos ni palabras en otro orden: eso queda para la revisión con IA.
**Verificado:** tsc, 2.352 pruebas, creación y verificación en el navegador local. En la foto del catálogo real (1.659) no junta ningún producto que antes se viera distinto.
**Pendiente:** lo largo de las listas (la propuesta ya se aceleró, ver arriba).
**Multiempresa:** regla común, sin datos de empresa.

## 2026-12-07 — Avisos de SKU y OC que confundían (en código; probado en Docker simulado; sin commit ni despliegue)
**Reglas:** que Obuma no conteste NO es «no está». El proveedor queda «No se pudo consultar» con «Consultar de nuevo» (no ofrece crearlo). Si Obuma no responde al crear un SKU, se dice que pudo quedar creado (ya no «caracteres raros»). Reintentar una OC emitida dice en qué OC están esos productos.
**Verificado:** tsc, 2.349 pruebas, reintento de OC y consulta de proveedor fallida (forzada) en el navegador local. Obuma responde `data: null` sin error cuando el RUT no existe.
**Multiempresa:** sin cambios de datos ni de cuentas.

## 2026-12-07 — Arreglados los 4 fallos que duplicaban o cruzaban SKU y OC (en código; probado en Docker simulado; sin commit ni despliegue)
**Reglas:**
- Una OC a la vez por negocio y un SKU a la vez por empresa (candado MySQL, `candado-bd.ts`); el segundo envío de OC se rechaza, el de SKU hace fila.
- Antes de emitir se lee Obuma (últimos 7 días): si hay una OC con igual proveedor, referencia y total que Licitank no tiene registrada, no se emite y se sincroniza. No frena si la persona ya confirmó «es otra compra» o si la orden cubre solo lo que falta. Si no se puede consultar, no se emite.
- Si Obuma no responde al emitir, se avisa que pudo quedar creada. Si la creó y no se puede releer, igual se registra (sin folio).
- «producto existe» solo se acepta si el nombre es el mismo; si es otro, error y se reintenta (no se enlaza).
**Verificado:** tsc, 2.348 pruebas (`obuma-sin-duplicados.test.mts`), Docker 751: 4 SKU simultáneos con códigos distintos, 2 OC simultáneas = 1, doble clic = 1 confirmación.
**Sin probar:** OC real en Obuma (no se sabe qué responde `comprasOc.create`).
**Pendiente:** rendimiento del QA de abajo (los puntos 5 y 6 ya están, ver arriba). Si el freno de OC salta y la tarjeta no muestra la casilla para confirmar (proveedor sin cruzar en la copia local), hay que resolverlo en Obuma.
**Multiempresa:** candado de SKU con `CLIENTE_ICA` y el de OC por negocio; Obuma sigue siendo una sola cuenta (ICA).

## 2026-12-07 — QA de SKU automático y creación de OC (el estado de ese momento, antes del arreglo)
**Comportamiento real de Obuma (probado):** `productos.create` con un código que ya existe responde `result: 0` + «producto existe. producto_id:N»: no crea, no pisa datos y no da error. `api-test1.obuma.cl` muestra los mismos datos que producción: no sirve para probar escrituras.
**Fallos, por gravedad:**
1. Dos POST simultáneos a `orden-compra-obuma` emiten DOS OC (Docker 751, simulado). La segunda queda como tarjeta sin productos y sin aviso. No hay candado y la UNIQUE se quitó (migration-196).
2. SKU cruzado: dos creaciones a la vez en la misma subcategoría piden el mismo código y la segunda queda enlazada al producto de la primera (`crearProductoObuma` acepta «producto existe»). Reproducido con Obuma falso.
3. `obuma.ts` (~991): la expresión del ID de la OC perdió las barras invertidas. Si Obuma crea la OC y Licitank falla después, no queda registro y reintentar puede crear otra (la emisión no consulta Obuma antes).
4. «Crear N SKU marcados» no se deshabilita mientras verifica: doble clic = dos confirmaciones y dos envíos.
5. El servidor solo frena el nombre idéntico («TRANSPORTE.» pasa).
6. Mensajes que confunden: reintento de OC ya emitida dice «productos que no son de este proveedor»; un timeout de Obuma dice «revisa caracteres raros»; (por código) si falla la consulta del proveedor sale «no está en Obuma».
**Rendimiento (local, modo desarrollo, 751):** propuesta de SKU 67 s (tandas de 22 y 11 de la IA fallan con «respuesta sin productos»), luego IA ~6-8 s cada 4 productos; lista de 54 filas ≈ 10.800 px; «Revisar las OC» 20 s, 18 órdenes, 0 listas. Clave repetida en `ModalidadRetiroCard.tsx` (nombre del proveedor).
**Catálogo real:** 1.659 productos, 0 códigos repetidos, 5 grupos de nombres idénticos.
**Verificado:** tsc, 2.342 pruebas, navegador local simulado, web de Obuma. Scripts: `scripts/scratch/qa-*.mts`. Datos locales restaurados; queda el usuario `qa.compras@licitank.test` en el Docker.
**Pendiente:** (1-4 ya corregidos, ver arriba); desactivar en Obuma el producto de prueba `QA-LICITANK-1` (id 1132982); OC real sin probar.

## 2026-12-07 — API Market de BancoEstado para los pagos de OC: revisado, sin código
El dueño pidió ver si sirve para traer los pagos de OC al instante. Solo se leyeron las páginas públicas; no se creó cuenta ni se vio la documentación técnica (está tras el registro).
- Hay 3 API, todas de consulta: información de cuentas, saldos y movimientos de cartola en línea (tipo débito/crédito/TEF, estado, fecha, moneda «entre otros»). **No confirmado** que traigan RUT/nombre del destinatario ni la «Descripción» (sin eso no se cruza con la OC), ni que avisen solas (no se mencionan webhooks).
- La licencia para probar es gratuita; pasar a datos reales hay que pedirlo y el banco puede rechazarlo (T&C 1.3 y 3.3). No publica precio ni requisitos de producción.
- Alternativa pagada: Fintoc dice en su documentación que entrega movimientos de BancoEstado empresas (`cl_banco_estado`); sin probar ni cotizar.
- Recomendado: seguir con el correo (entrada del 4-dic), que ya trae RUT, monto y descripción; la API queda como segunda etapa.
- **Decisión del dueño (7-dic): esperar la API.** No programar la lectura de pagos por correo por ahora. Pendiente de su lado: registrarse o preguntar al banco si una empresa puede leer su propia cuenta, si los movimientos traen RUT, nombre y glosa, y costo y plazo de producción.

## 2026-12-28 · Flete aparte, con casilla (migration-232 aplicada en producción el 28-dic; código sin commit ni desplegar)
**Regla (dueño, 28-dic):** el flete que cobra una cotización se suma al flete, nunca al precio de los productos. Reemplaza la del 2026-11-12.
- Viene marcado. Marcado suma al recuadro «Flete»; desmarcado queda a la vista con su monto y «no se suma» (lo retiramos o lo trae otro).
- Se suma ENTERO y una sola vez por cotización, aunque se le compre un solo producto. Sin elegir al proveedor, no suma.
- Va a la orden de compra como línea propia. Si ya salió en una OC de esa cotización, la segunda OC no lo cobra de nuevo.
- Con la compra ya aprobada, cambiar la casilla pide confirmar: ajusta la compra elegida y hay que aprobarla de nuevo.
- **Lo antiguo no se toca:** las cotizaciones de antes siguen con el flete repartido. Pasan a flete aparte solo al apretar «Volver a leer», y no si el negocio ya tiene compra aprobada u OC emitida.
**Dónde:** `compras_cotizacion.flete_elegido` (NULL = de antes, 1 = se compra, 0 = no). Reglas puras en `compras-flete-core.ts`; `cargarFleteAProductos` ya no reparte si hay casilla; `elegirFleteDeCotizacion` + PATCH `cotizaciones/[id]/flete`; pieza `CasillaFlete.tsx` en «Tu compra» y «Por proveedor»; «+ flete $X» bajo el precio.
**Sin la migración todo sigue repartiéndose como antes** (probado): se puede desplegar primero y migrar después con `node scripts/aplicar-migration-232.mjs --produccion`.
**Verificado:** suite completa sin fallas, tsc sin errores nuevos, recorrido de 9 pasos en la base local (`scripts/scratch/_flete_aparte.mts`) y pantalla en local. **Sin probar:** emitir una OC de verdad en Obuma y una lectura real con IA.
**Ojo (ya era así):** el revisor automático termina segundos después de subir una cotización y devuelve a pendiente la aprobación del negocio (`compras-auditoria-cotizacion.ts:378`).
**Multiempresa:** sirve para cualquier cliente; la columna cuelga de `negocios` y la ruta revisa que el negocio sea de su empresa. La OC sigue dependiendo de Obuma, como antes.
