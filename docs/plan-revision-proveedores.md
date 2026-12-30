# Plan: revisar al proveedor antes de pagarle (nuestro propio «Sheriff»)

Estado (28-dic-2026): hecho y probado en local, **sin desplegar**; migration-235 aplicada en producción con OK del dueño (tablas vacías, falta la primera carga). Pedido del dueño: algo como thesheriff.cl, gratis, solo para proveedores y antes de pagar.

## Cómo quedó
**Lo revisa quien sube el pago al banco (John), no el asistente** (dueño, 28-dic-2026). «Mandar a pago» no cambió.
**Regla del dueño (2026-12-29, local, sin desplegar):** proveedor que está en Obuma y ya tiene pagos registrados en LICITANK → se paga directo, revisarlo es opcional. Nuevo (sin pagos o fuera de Obuma) → revisión obligatoria antes de elegir banco y subir. Agregado nuestro: con algo grave (quiebra, término de giro) se revisa siempre. `revisionObligatoria` en `proveedor-riesgo-core.ts`; `faltaRevisar` lo decide el servidor. Haberle comprado antes en Obuma sin un pago registrado cuenta como nuevo.

1. En «Pagos por hacer», cada pago muestra lo que dicen el SII y el Boletín Concursal del proveedor.
2. Aprieta **«Revisé al proveedor»**; si hay algo grave, el botón dice «Lo revisé, pagar igual». Quedan su nombre, la fecha y el color que vio (`revision_json.revisado`).
3. Recién ahí aparecen los datos para transferir y se puede marcar «Subido al banco». El servidor también lo exige.
4. Cada dato muestra su fuente oficial, la fecha y un enlace «Comprobar» (`FUENTES` en `proveedor-riesgo-core.ts`). Debajo se avisa que esos registros no prueban que quien cobra sea esa empresa ni que la cuenta sea suya, y qué confirmar (pedido del dueño, para no pagarle a una empresa falsa).
5. Si el proveedor empeora después (entra en quiebra), hay que revisarlo de nuevo.

La extensión de BancoEstado sigue mostrando el pago, con el aviso «Falta revisar al proveedor». En **Proveedores** hay además «Revisar un RUT», para mirar cualquiera antes de comprarle.

Código: reglas en `proveedor-riesgo-core.ts`, lectura en `proveedor-riesgo.ts`, descarga en `proveedor-riesgo-carga.ts`, cron `/api/cron/riesgo-proveedores` (04:40). Prueba con todo el catálogo: `scripts/probar-riesgo-proveedores.mts`.

## Fuentes, comprobadas el 28-dic-2026

### Automáticas
| Fuente | Qué dice | Qué se comprobó |
|---|---|---|
| **Boletín Concursal** (Superintendencia de Insolvencia) | Quiebra (liquidación), reorganización, renegociación: rol, tribunal, RUT, fecha | Botón oficial de descarga CSV/JSON, sin clave ni captcha. Más de 60 MB y 266.000 publicaciones; no se leyó hasta el final. Dice traer los procedimientos **vigentes** de la ley 20.720 |
| **SII, nómina de razón social** | Razón social, inicio de actividades, término de giro | ZIP de 54 MB, sin clave. Actualizado en noviembre de 2026. Solo empresas (personas jurídicas) |
| **SII, nómina de empresas 2025** | Tramo de ventas, trabajadores, capital propio (positivo o negativo), rubro, comuna | ZIP de 49 MB; columnas vistas. Es una foto anual |
| **SII, actividades y direcciones** | Giros vigentes; direcciones vigentes y antiguas | ZIP de 41 y 99 MB; columnas vistas. Opcional |
| **Mercado Público** | Si el RUT es proveedor del Estado | API que LICITANK ya usa (`BuscarProveedor`); gasta 1 consulta del cupo |
| **Datos propios** | Compras anteriores, facturas recibidas, cuenta a nombre de otro RUT | Ya están en LICITANK |

### Con una persona (tienen captcha)
El captcha lo resuelve siempre la persona. No se salta, ni con programas ni con servicios pagados: el portal lo pone justamente para impedir la consulta automática.

| Fuente | Qué dice |
|---|---|
| **SII, situación tributaria de terceros** | Estado al día y alerta de comportamiento tributario irregular. Es el complemento más valioso: las nóminas pueden tener semanas o meses de atraso |
| **Poder Judicial, consulta de causas** | Demandas civiles, cobranzas y juicios laborales |

### Lo que el mismo proveedor puede mandar, gratis
Para anticipos grandes: **carpeta tributaria**, **informe de deudas de la CMF** y **certificado de antecedentes laborales y previsionales**. Los saca el proveedor con su clave. Reemplazan buena parte de lo que cobra un informe comercial.

### Fuera, por ahora
- **Morosidad comercial (Dicom y similares), protestos, socios y mallas societarias:** no encontramos una fuente gratuita y legal por RUT. Es lo que Sheriff sigue teniendo y nosotros no.
- **Registro de Empresas y Sociedades:** *corregido el 30-dic-2026:* sí se puede descargar, desde datos.gob.cl (ver «Lo que usa Sheriff»).
- **Inhabilitados de ChileCompra:** su página dice «última actualización 19/03/2020».
- **Dirección del Trabajo:** publica listados semestrales en PDF de condenas antisindicales. Aporta poco al riesgo de un pago.

## Los colores
| Color | Cuándo |
|---|---|
| **Rojo** | En liquidación (quiebra), con término de giro, o empresa que hoy no puede emitir factura electrónica |
| **Amarillo** | En reorganización; persona natural sin factura electrónica (puede que solo dé boletas de honorarios); un acreedor pidió su quiebra en el último año; empresa de menos de 1 año; sin inicio de actividades o fuera de la nómina del SII |
| **Verde** | Se revisó y no apareció nada |
| **Gris** | No se pudo revisar: persona natural, extranjero, RUT inválido, el SII no respondió, o datos vencidos (Boletín más de 7 días, SII más de 200). **Nunca se muestra como verde** |

Los avisos que ya existían (primera compra, sin factura, cuenta de otro RUT) siguen igual.

### Qué salió con los proveedores reales (2.885 RUT distintos de la copia local)
27 rojos (13 en liquidación, 14 con término de giro), 14 amarillos, 2.376 verdes y 468 grises (463 personas naturales).
- **Una demanda no es una quiebra:** Cencosud aparece por una de 2020. «Liquidación forzosa» a secas es solo la demanda.
- **El término de giro puede ser una fusión** (Banco Security): hay que mirarlo, no descartarlo solo.
- **El capital propio negativo no sirve de alerta:** lo tienen 465 de 2.345. Por eso no se usa la nómina de empresas 2025.

## Más fuentes gratis, probadas el 28-dic-2026
**Decisión del dueño:** se agrega solo la factura electrónica del SII (hecha: `proveedor-sii-dte.ts`, en vivo, guarda la respuesta 6 horas; si el SII falla sale gris y no insiste por 1 minuto). Las multas quedan fuera.

| Fuente | Qué agrega | Cómo | Resultado con nuestros proveedores |
|---|---|---|---|
| **SII, factura electrónica** (`palena.sii.cl/cvc_cgi/dte/ee_empresa_rut`) | Si hoy puede emitir factura, por RUT. Sirve también para personas naturales | Consulta en vivo por POST, sin captcha, menos de 1 s | 15 de 15 con término de giro: no emiten. 45 de 45 empresas vigentes: sí. 23 de 25 personas naturales: sí |
| **Dirección del Trabajo, multas** (`…api.dirtrab.cl/api/ConsultaMultas/multas/full`) | Multas firmes, motivo, fecha y si están pagadas | Lista completa: 395.936 multas, 121 MB, unos 32 s | 135 empresas con multas en cobranza de 2025 en adelante; 14 de ellas por no pagar sueldos o cotizaciones |
| **SMA, registro de sanciones** (`snifa.sma.gob.cl/RegistroPublico`) | Multas ambientales | Página con unas 1.200 filas, sin RUT a la vista | Aporta poco: habría que cruzar por nombre |

**Tener multas no es señal por sí solo:** Sodimac, Falabella y Cruz Verde tienen muchas. La lista de la DT sale de la dirección que usa su propia página, no de una API documentada: puede cambiar.

No sirvieron: datos.gob.cl (nada útil por RUT), la página antigua de multas de la DT (responde «En construcción») y ChileCompra (no apareció un listado vigente de inhabilitados). El Poder Judicial y Dicom siguen fuera.

## Lo que usa Sheriff y cómo llegar a cada fuente (investigado el 30-dic-2026, nada construido)
- **Sheriff no saca todo de páginas públicas:** tiene un convenio con el SII (Resolución Ex. 25, 19-feb-2026) que le entrega cada mes archivos con socios que son empresas, régimen, si declara F29/F22, folios autorizados y direcciones. El SII lo firmó con Sheriff como distribuidora de información comercial (Ley 20.575). También vende su propia API (docs.thesheriff.cl), precio por cotización.
- **Se puede automatizar gratis, probado:** Registro de Empresas y Sociedades en datos.gob.cl (CSV por año desde 2013, licencia Creative Commons; el de 2026 trae 202.820 constituciones al 30-nov con RUT, fecha, tipo, capital y comuna; **no** trae socios, administradores ni modificaciones); lista consolidada de la ONU (XML) y lista OFAC (CSV). Las dos listas no traen RUT chileno: se cruzan por nombre y una coincidencia la mira una persona.
- **Rechazan programas o lo prohíben:** Diario Oficial (403; se consulta por fecha o CVE), Poder Judicial (sus condiciones prohíben el tratamiento masivo sin autorización), Google Noticias (robots.txt).
- **Solo con el proveedor:** carpeta tributaria, informe de deudas CMF y REDEC (piden su consentimiento), F30 de la Dirección del Trabajo.
- **Pagado:** morosidad y protestos (Boletín Comercial, Equifax, Sheriff); certificados del Conservador.
- **Sin confirmar:** si la consulta de deuda previsional de la Superintendencia de Pensiones sirve por RUT de empresa; si la prórroga de la Ley 21.719 (Boletín 18.623-07) llegó a ser ley antes del 1-dic-2026.

## Falta
1. **Producción** (con OK del dueño): deploy de app y scheduler, y la primera carga. Ocupa unos 260 MB en la base; no usa archivos temporales. La primera carga del SII tardó unos minutos en local.
2. **Vigilancia:** aviso en la campana si un proveedor con una OC pendiente quiebra o cierra.
3. **Consulta asistida:** guardar el resultado del SII al día y de los juicios. Hoy solo hay enlaces; el captcha lo resuelve la persona.
4. **Cuenta bancaria cambiada desde el último pago:** hoy no se guarda el historial de la cuenta, así que no se puede avisar.

## Cuidados
- **«Gratis» incluye mantenerlo:** no se paga por consulta, pero ocupa espacio en el servidor y hay que arreglarlo si un portal cambia. Antes de desplegar, mirar el espacio del VPS.
- **Boletín Concursal:** ofrece la descarga, pero su `robots.txt` pide no recorrer el sitio con robots. Se baja solo el archivo oficial, una vez al día, sin recorrer páginas. Conviene escribirles para confirmarlo.
- **Personas naturales (Ley 21.719):** el Boletín trae muchas. Se guardan solo empresas y los RUT que ya son proveedores nuestros. Los juicios de una persona no se guardan en detalle. Lo valida un abogado.
- **No es un certificado:** un verde significa «no apareció en estas fuentes», no «es seguro».
- **Multiempresa:** las tablas `ref_*` son datos públicos compartidos; la revisión de cada pago queda en su solicitud, por `cliente_id`. Pendiente: las personas naturales se filtran con el catálogo de ICA.

## Decisión pendiente del dueño
- **Anticipos grandes:** ¿se le piden al proveedor la carpeta tributaria y el informe CMF, y desde qué monto?

## Fuentes consultadas
- https://www.sii.cl/sobre_el_sii/nominapersonasjuridicas.html
- https://www.boletinconcursal.cl/boletin/procedimientos
- https://www2.sii.cl/stc/noauthz
- https://oficinajudicialvirtual.pjud.cl
- https://www.chilecompra.cl/proveedores-con-inhabilidades-para-contratar/
- https://thesheriff.cl/como-funciona
