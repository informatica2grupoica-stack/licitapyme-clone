# Multiempresa: informe vivo para vender LICITANK a otras empresas

Documento de trabajo **compartido entre sesiones**. Cada sesión que avance en multiempresa:
1. lee este archivo entero antes de empezar,
2. marca lo que terminó en el **Plan por etapas** (`[x]` + fecha) y corrige las cifras del **Inventario** si cambiaron,
3. agrega una entrada en la **Bitácora** (arriba de todo, formato de la skill `memoria-proyecto`),
4. si deja algo para que lo haga el dueño (desplegar, migración en el VPS), lo pone en **Lo que tiene que hacer el dueño**.

Reglas técnicas: skill `multiempresa-escalable` (`.claude/skills/multiempresa-escalable/SKILL.md`). Historia anterior
(rama `multicliente-mismo-sistema`, plan comercial, Ley 21.719): sección «Multi-cliente» de [infra.md](infra.md).

---

> Historial: `docs/memoria/historial/multiempresa.md` (no leerlo entero: buscar con grep el código de licitación, negocio o archivo).
> «Sin commit / sin desplegar» vale solo para el día en que se escribió: comprobar con `git log`.

## Lo que tiene que hacer el dueño (pendiente)

**En este orden** (el clasificador de Claude bloquea las migraciones en producción; a veces deja pasar una con OK explícito):
- [x] 2026-11-09 (dueño) **1. migration-185 en el VPS, ANTES de desplegar** (agrega columnas/tabla, no borra nada): `node scripts/aplicar-migration-185.mjs --produccion`.
  Si se despliega sin ella, el gasto de IA se sigue guardando (sin la empresa) pero **/admin/clientes da error** (lee los topes).
- [x] 2026-11-09 (dueño, commit 69897c0 «empresas», contenedores arriba 20:43) **2. Commit + `deploy.sh`.** Lleva: pool 8→20 / cola 24→200 y caché del dashboard (ya en `master`), refresco por empresa (Etapa 0) y el medidor (Etapa 1).
- [x] 2026-11-09 migration-183 aplicada en el VPS (Claude, con OK del dueño; 2 índices creados).
- [x] 2026-11-09 módulos del cliente 2 limpiados en el VPS → `["radar","negocios","viabilidad"]`. Valor anterior, por si se quiere volver: `["radar","negocios","ia_chat","anexos","competencia","auditor","compras","costeo","viabilidad"]`.
**Etapa 2 (2026-11-10), en este orden:**
- [x] 2026-11-10 (dueño; revisado por Claude: 1 línea, 32 bytes) **A. Clave de cifrado** en el `.env` del VPS (y en `.env.local` del PC si se prueba ahí). Se genera una vez y **no se cambia** (si se pierde o cambia, las cuentas guardadas no se pueden leer y cada empresa las tiene que volver a escribir):
  `INTEGRACIONES_CLAVE=<salida de: openssl rand -base64 32>`. Sin ella todo sigue funcionando como hoy, pero nadie puede guardar cuentas propias.
- [x] 2026-11-10 (Claude, a pedido del dueño; tabla verificada, 0 filas) **B. migration-186 en el VPS** (tabla nueva `cliente_integracion`): `node scripts/aplicar-migration-186.mjs --produccion`.
- [x] 2026-11-10 (dueño, commit d5af273; revisado: clave en el contenedor y build con integraciones) **C. Commit + `deploy.sh`.**
- [ ] **D. Deploy de la baja de empresa (Etapa 4)**: commit + `deploy.sh` (sin migración).
- [ ] **E. Fase A (2026-11-10):** `node scripts/aplicar-migration-189.mjs --produccion` (RUT único por cliente; agrega un índice y quita otro, no borra datos) y luego commit + `deploy.sh`.
- [ ] **G. Alta por RUT en cola (2026-11-18):** `node scripts/aplicar-migration-197.mjs --produccion` (agrega 2 columnas, 1 índice y 2 tablas; no borra) **antes** del deploy; después commit + `deploy.sh` (también reinicia el scheduler, que trae el job nuevo).
- [ ] **F. Planes (2026-11-18):** commit + `deploy.sh` (sin migración). Después, en /admin/clientes, elegir Básico o Pro para los clientes 2 y 4.
- [ ] Revisar los topes por defecto que dejó la migration-185 a los clientes que no son ICA: **10 USD de IA al mes y 500 consultas a MP al día**. Se cambian en /admin/clientes (vacío = sin tope). Es decisión comercial del dueño.

---

## Plan por etapas

### Etapa 0 — Ordenar la casa (que lo vendido aguante)
- [x] 2026-11-09 — «Actualizar estados» de Negocios refresca solo la empresa de quien lo aprieta (antes, un usuario del cliente 2 sondeaba los 141 códigos de todos; ahora 14).
- [x] 2026-11-09 — Desplegado por el dueño (commit 69897c0).
- [x] 2026-11-09 — migration-183 aplicada en el VPS.
- [x] 2026-11-09 — `clientes.modulos` del cliente 2 limpiado (antes tenía Costeo, Auditor, Compras… marcados; el día que se activaran le quedaban encendidos sin que nadie lo decidiera).
- [x] 2026-11-09 — Rutas públicas (login, cron) ya no dejan pasar headers de identidad (`x-user-*`, `x-cliente-id`) mandados por el navegador (`proxy.ts`).

### Etapa 1 — El medidor (cuánto cuesta cada cliente)
- [x] 2026-11-09 — `ia_uso.cliente_id` (migration-185; `ia-uso.ts` lo toma de `medidor-cliente.ts`). Sin petición (cron, scheduler) = 1.
- [x] 2026-11-09 — `mp_api_uso_cliente` (consultas por día y empresa) + tope diario por empresa (`clientes.tope_mp_diario`), cortado en `mercado-publico.ts` antes de salir a internet.
- [x] 2026-11-09 — Tope de IA mensual en USD por empresa (`clientes.tope_ia_usd_mes`) en `crearChatIA`, para todo (no solo Viabilidad). Consumo y topes editables en `/admin/clientes`.
- [ ] El OCR (visión/PDF) y `analizarLicitacionConGemini` no pasan por `crearChatIA`: se anotan, pero el tope no los corta.
- [ ] Lo que corre en crons para todas las empresas (intake del Radar, estados) queda anotado a 1 (ICA). Repartirlo si se cobra por consumo.
- [ ] Ver /admin/clientes en el navegador con la sesión del superusuario (la migración ya está en el VPS; falta mirarlo).
- [ ] Ver el medidor anotando a una empresa que no sea ICA (al 2026-11-09 los clientes 2 y 4 no habían usado nada después del deploy).

### Etapa 2 — Cuentas propias por cliente
- [x] 2026-11-10 — Ticket de Mercado Público por cliente, cifrado (`cliente_integracion`, migration-186). Con ticket propio: sus consultas van con SU ticket, sin tope de LICITANK y sin gastar la cuota compartida (sí se anotan a la empresa). Sin ticket: el compartido con el tope diario del plan. ICA: siempre el de `.env`.
- [x] 2026-11-10 — Correo de envío por cliente (cualquier SMTP: Google Workspace, Microsoft 365, Brevo, Resend, SES, hosting). Conectado en «Enviar al proveedor» (OC): con cuenta propia sale desde ella; sin cuenta, otra empresa recibe «Configúralo en Mi empresa → Integraciones»; ICA sigue con `.env`.
- [x] 2026-11-10 — Pantalla «Integraciones» en `/mi-empresa` (solo el admin de una empresa-cliente): agregar / cambiar / quitar; se prueba antes de guardar (ticket contra la API de MP; correo con `verify()` del SMTP). Las claves no vuelven al navegador.
- [ ] Decisión del dueño: ¿obligar ticket propio a los clientes nuevos (sin ticket → sin consultas en vivo a MP)? Hoy se dejó «compartido con tope» para no cortar a los clientes 2 y 4.
- [ ] Los avisos de la plataforma (alertas, recuperar clave, resultados) siguen saliendo por la cuenta de `.env`, que es una casilla de ICA (y está comprometida, ver infra.md 2026-11-06). Para vender: casilla propia de LICITANK con dominio verificado (SPF/DKIM/DMARC), p. ej. avisos@licitank.cl en Brevo o Resend.
- [ ] Obuma opcional: lo que dependa de Obuma tiene camino propio o se oculta para el cliente que no lo usa.

### Etapa 3 — Abrir módulos, uno por uno (orden propuesto)
Para cada módulo: tablas con dueño → todas sus rutas con chequeo de cliente → datos de ICA fuera del código → prueba de aislamiento en la BD local (3308) con un usuario del cliente 2 → recién ahí se suma a `MODULOS_ACTIVABLES`.
- [x] Costeo — 2026-11-10: activable (rutas con dueño, lee viabilidad de la empresa, documentos por empresa); falta prueba visual con un cliente real (`checklist_comercial*`, `negocio_costeo_editor`, `negocio_lineas_oferta`; 10 rutas `/api/negocios/[id]/comercial/*`).
- [ ] Auditor (`auditor_*`; rutas `/api/negocios/[id]/auditor*` y `prepostulacion`).
- [ ] Anexos (`empresa_documentos`, `empresa_firmas`, motor `anexos-*.ts` con datos de ICA escritos).
- **No va (decisión del dueño, 2026-12-29): Compras no se vende, es solo para Grupo ICA.** Era: Compras (el más grande: 90 rutas, proveedores, historial OC, Obuma, OC propia de Comercial MP).

### Etapa 4 — Legal y alta sin intervención (en paralelo)
- [x] 2026-11-10 — Baja de una empresa (`app/lib/borrar-cliente.ts`): vista previa, exportar todo en JSON (sin claves ni credenciales) y borrar en una transacción. En `/admin/clientes`, solo con la empresa SUSPENDIDA y escribiendo su nombre exacto. Tablas descubiertas solas (cliente_id / negocio_id / empresa_id / usuario_id); `ia_uso` se anonimiza, `mp_api_uso_cliente` se conserva, la ficha queda «BAJA» sin RUT ni contacto, bitácora con una línea del borrado.
- [x] 2026-11-10 — Archivos en R2 de la empresa: se juntan las URLs de R2 de todas sus filas (también dentro de JSON) y, después de borrar los datos, se borra solo lo que ya no aparece en ninguna columna de archivos (`%url%`, `%archivo%`, `%adjunto%`, `%link%`) de la BD. Las keys van por código de licitación, no por empresa: un archivo que usa otra fila (p. ej. ICA) se deja. Resultado en la bitácora (`borrado_archivos`). Límite conocido: una URL que otra empresa guardó solo dentro de un JSON de una columna con otro nombre no se detecta (poco probable: cada subida lleva un timestamp único).
- [ ] Que la propia empresa pueda pedir su exportación desde «Mi empresa» (hoy la hace el superusuario).
- [ ] Contrato, política de privacidad y registro de tratamiento: los redacta un abogado.
- [ ] Alta sola: formulario → cliente + admin + evaluación por RUT en cola (hoy corre dentro del proceso de la app; si se reinicia, se corta).

---

## Bitácora

## Reglas que salieron de entradas archivadas

La más nueva manda. Si una contradice «Decisiones vigentes» o una entrada de más abajo, mandan esas.

- 2026-11-10 · 4. **Decisiones del dueño abiertas:** ¿exigir ticket propio a clientes nuevos? · casilla propia de LICITANK (avisos@licitank.cl con SPF/DKIM/DMARC) · topes por defecto (10 USD / 500 consultas).
- 2026-11-27 · **Regla:** pedir después «olvidé mi contraseña» anula el enlace de bienvenida (un enlace vivo por persona).
- 2026-11-27 · **Regla:** lo automático no restringe: tampoco las «reglas propias» que redacta la IA (probado: escribió «postular solo si el comprador es educacional»).
- 2026-11-27 · **Regla:** reemplaza «cualquier texto sirve» (y el pendiente de (30)): `tieneRespaldoLink` acepta un link o un comentario de 5+ caracteres («a», «—», «mail» ya no). Aplica a todos, ICA incluida; el costo real de Compras no se tocó.
- 2026-11-27 · **Regla:** ante la duda el radar deja pasar; una palabra completa en el título pasa siempre.
- 2026-11-27 · **Regla:** lo que se configura solo nunca RESTRINGE: regiones y montos del perfil quedan vacíos (4 de 7 alertas superaban el «monto máximo» sacado de las OC).
- 2026-11-27 · **Regla:** toda ruta nueva que cambie una clave llama a `cerrarSesionesDeUsuario`; los tokens se crean solo en `auth.ts`.
- 2026-11-27 · **Regla:** todo lo que el servidor abra porque lo escribió una persona usa `fetchSeguro`, el proxy o `destinoSmtpPermitido`. `salida-segura.test.mts` vigila los archivos del Auditor.
- 2026-11-27 · **Regla:** si se agrega un proveedor que reciba datos, actualizar esos cuatro textos. OCR.space no se listó: solo se llama dentro del respaldo Gemini apagado (`GEMINI_HABILITADO=1`); si se prende, hay que listarlo.
- 2026-11-27 · **Regla:** son borradores técnicos, NO asesoría legal; no firmar ni publicar sin abogado. Las páginas públicas `/privacidad` y `/terminos` ya existían (siguen como borrador).
- 2026-11-27 · **Decisión del dueño:** el correo de la plataforma sigue siendo el de notificaciones actual (SMTP de ICA); `docs/guia-correo-licitank.md` queda como opcional.
- 2026-11-26 · **Decisión de diseño: solo se MIDE, no se topa.** El tope mensual por empresa (`verificarTopeIA`) sigue solo en `crearChatIA`. Cortar el OCR por tope podría dejar un documento sin texto en `documentos_cache` (compartido) y volverlo ilegible para todas las empresas. Si se quiere topar el OCR, hay que hacerlo en el punto de entrada de la petición del usuario (antes de lanzar la lectura), nunca dentro del OCR. **Los topes por defecto de las empresas (US$10/mes) ahora SÍ cuentan el OCR** porque suman `ia_uso` del mes: conviene mirar cuánto pesa antes de vender.
- 2026-11-26 · **Decisión del dueño:** que cada empresa ponga su teléfono escaneando el QR. **Lo que ya existía:** el envío ya era por empresa (`instanciaEmisor(clienteId)` = `emisor-c<id>`; cola, tope diario y drenado por empresa; ICA = `emisor-ica`); lo que faltaba era la pantalla, porque `/admin/whatsapp` y `/api/admin/whatsapp` son `interno` (cerradas a las empresas-cliente). **Hecho:** tarjeta «Avisos por WhatsApp» en Mi empresa (`WhatsappEmpresa.tsx`, solo admin de empresa-cliente) sobre `/api/mi-empresa/whatsapp` (GET estado + número + cuántas personas del equipo tienen celular, POST QR, PUT prueba al celular del admin, DELETE desvincular); la empresa sale de la sesión. **Protecciones:** un QR por empresa cada 20 s (`whatsapp-empresa.ts`: cada pedido borra y recrea la instancia en Evolution, que comparten todas las empresas); los avisos pendientes de más de 48 h se descartan en `drenarCola` (si una empresa vincula tarde, no le llegan avisos viejos de golpe). Cada persona agrega su celular en Mi perfil; qué avisos recibe cada perfil sigue el valor por defecto de su rol. tsc limpio, 2.050 tests (3 nuevos), chequeo de aislamiento en producción sin problemas (102 rutas).
- 2026-11-26 · **Qué hay:** en Mi empresa, el admin de una empresa-cliente ve «Tus datos» → «Descargar mis datos» (`ExportarDatosEmpresa.tsx`) → `GET /api/mi-empresa/exportar` → JSON con todas las filas de SU empresa (misma `exportarCliente` de la baja de empresa; sin `password_hash`, tokens ni `datos_cifrados`). **Reglas:** solo el admin; la empresa sale de la sesión; Grupo ICA no aplica; una exportación cada 10 minutos por empresa (turno reservado en `clientes_bitacora`, acción `exportar_propio`, que además deja constancia de quién y cuándo). La guardia `adminDeCliente` quedó en `app/lib/admin-empresa.ts` (la usa también `/api/mi-empresa/integraciones`).
- 2026-11-26 · **Decisión del dueño:** solicitud con aprobación (no prueba gratis automática ni link de invitación). **Flujo:** `/registro` (pública) → `POST /api/registro` guarda una fila PENDIENTE en `cliente_solicitud` (sin cuenta, sin gasto de MP ni IA) → un admin de LICITANK la ve en `/admin/solicitudes` (botón «Solicitudes de alta (n)» en /admin/clientes) → **Aprobar** (elige plan, usuarios máx., vencimiento) crea la empresa, su admin, su razón social y encola la evaluación por RUT, y muestra la **clave temporal UNA vez** (el admin de LICITANK se la entrega; el sistema no manda correo porque el SMTP actual no entrega en Gmail) / **Rechazar** (motivo; se borran teléfono y mensaje).
- 2026-11-26 · **REGLA DEL DUEÑO: «las fugas no pueden suceder».** Defensa en profundidad agregada (sin desplegar): (1) `app/lib/aviso-frontera.ts` + `registrarEvento`: ningún aviso con destinatario se entrega (campana, tiempo real ni push) si es COMPRAS_/ENTREGA_ hacia otra empresa que ICA, o si la empresa del destinatario no tiene un negocio con ese código; falla CERRADO (ante error de lectura no avisa) y deja un `console.warn`. Medido con 90 días de historial real: frena solo avisos cruzados (0 de ICA). Si un aviso legítimo no ligado a negocio lo necesita, se agrega su tipo a `TIPOS_SIN_NEGOCIO` con el motivo. (2) Guardia estática en `__tests__/aviso-frontera.test.mts`: el test falla si aparece una consulta `FROM usuarios WHERE activo = TRUE` sin `cliente_id` (ya encontró `actividad/route.ts`, rama de respaldo, corregida). WhatsApp (`whatsapp-avisos.ts`) y correo (`avisos-destinatarios.ts`) ya filtraban por `cliente_id`. 2.037 tests, tsc limpio. **Pendiente:** otros canales que no pasan por `registrarEvento` (revisar cada vez que se agregue uno) y la limpieza de datos ya filtrados (`scripts/limpiar-avisos-cruzados.mjs`).
- 2026-11-18 · **Regla del dueño: Grupo ICA («el principal») no se toca nada.** Verificado: ningún archivo de ICA cambió (`app/lib/viabilidad-ia.ts`, `viabilidad-v4/*`, `score-viabilidad.ts`, rutas `licitacion-viabilidad*`); todo está en la copia de clientes `app/lib/cv/**` (que lanza error si se usa con el cliente 1) y en archivos nuevos. Hecho: (1) **Calce con lo que la empresa vende:** `cv/viabilidad-empresa-core.ts` (puro) compara los productos de las bases con el perfil (`cliente_perfil`: productos que sí/no, rubros, monto mín/máx) por raíces de 5 letras; `calcularNivel` (copia de clientes) recibe `ctx.calce` y baja el nivel según el modo: normal −2 si no calza / −1 si calza en parte; suave −1; estricto deja el nivel en BAJO; ninguno no mira el perfil; monto fuera de lo que busca: −1 (o techo BAJO en estricto). Cada ajuste queda como paso «Calce con tu empresa» y `score.calce` guarda el detalle; el resumen dice «calza / calza en parte / no calza con lo que vendes». Sin `ctx.calce` el cálculo es idéntico al de antes. (2) **Configuración propia:** tabla `cliente_viabilidad_config` (migration-201: `minimo_neto` y `calce`); `cargarConfigViabilidad(clienteId)` de clientes = defaults ← lo de la empresa, y YA NO usa la fila 'v4' de ICA (esa es la calibración de ICA). (3) **Pantallas sin código:** Mi empresa → «Cómo se adapta la viabilidad a tu empresa» (`CriteriosViabilidad.tsx`, API `/api/mi-empresa/viabilidad`, solo admin) y ficha de /admin/clientes (PATCH `viabilidadCalce` / `viabilidadMinimoNeto`, si la empresa tiene Viabilidad). Probado en local: 8 tests nuevos, `scripts/scratch/_probar_viabilidad_empresa.mts` 12/12, 1.886 tests, tsc y aislamiento OK. NO visto en navegador ni corrido con una licitación real. Para desplegar: `node scripts/aplicar-migration-201.mjs --produccion` ANTES del deploy. Los informes ya hechos de Comercial MP no cambian solos: el nivel se recalcula al re-analizar (el botón de confirmar datos dudosos de clientes sigue sin estar disponible, ruta 501).
- 2026-11-18 · **Regla general (aplica a todo lo que se construya): lo que dependa de cómo trabaja cada empresa debe poder configurarse SIN tocar código, en dos lugares: (1) «Mi empresa» (lo cambia el admin de la empresa) y (2) la ficha de la empresa en /admin/clientes (lo cambia LICITANK). Nada de reglas por empresa escritas en el código.** Ejemplos ya hechos: etapas de avance propias (/mi-empresa), plan y adicionales (/admin/clientes).
- 2026-11-18 · **DECIDIDO (18-nov): los «criterios de evaluación» del Pro son los de la Viabilidad IA (ya existen, sin programar nada extra).** **Pendiente de decidir (sin respuesta; se sigue con la propuesta salvo que el dueño diga otra cosa):** qué hacer en el Auditor con el paso de pre-postulación (certificado/candado de anexos) cuando no hay Postulación (propuesta: ocultarlo); si Ofertas de la competencia entra en el Pro (propuesta: no por ahora).
- 2026-11-18 · **Decisión técnica (Claude):** el cruce diario de OC de MP con los negocios (`ordenes-compra.ts`) **NO se abrió** a otras empresas en esta fase: `ordenes_compra` no tiene `cliente_id` y `/api/postuladas/estado` lee `es_nuestra = 1` por código de licitación, así que si ICA y otra empresa postulan a la misma licitación, la OC de una se le mostraría a la otra. Abrirlo pide `cliente_id` en `ordenes_compra` y filtrar a todos sus lectores (≈9 archivos, varios de Compras). Queda como siguiente paso.
- 2026-11-18 · **Regla del dueño:** todas las empresas ven el MISMO front (mismas vistas); lo único que cambia es que no aparecen en los menús las cosas que su plan no trae (ocultas, no «bloqueadas»). **Básico** = Buscador, Radar, Puente, Negocios y Dashboard de su empresa; dentro del negocio NO trae Viabilidad, Resultado, Auditor ni Postulación. **Pro** = lo demás (contenido exacto por confirmar). Los admin actuales de LICITANK (Alexis y los admin del cliente 1) dan de alta y administran empresas desde la plataforma principal (/admin/clientes), sin consola aparte.
- 2026-11-10 · **Reglas que impone el servidor:** todo acotado a `cliente_id` de la sesión (un id de otra empresa, de ICA o un superusuario → 404); solo el admin de la empresa; los permisos se filtran a los módulos CONTRATADOS (`catalogoParaModulos` + `aplicarModulosDeCliente` al leer) y se descartan los inventados; nadie se cambia a sí mismo rol, permisos ni estado; la empresa no puede quedarse sin un admin activo (red de seguridad); el tope `max_usuarios` se respeta también al REACTIVAR (antes se saltaba); un correo ya usado en otra empresa da un 409 neutro; cada cambio queda en la actividad (`equipo_agregar` / `equipo_cambiar`, con la empresa).
- 2026-11-10 · **Regla del dueño (no se toca nunca):** lo que ICA usa hoy en LICITANK (incluida Comercial MP como razón social del cliente 1) NO se mueve ni se cambia. Comercial MP SpA como **cliente 4** es solo el inquilino de prueba. Toda migración deja `cliente_id = 1` en lo existente y no borra. Entre empresas se comparten las licitaciones ya leídas (abarata IA); nada privado cruza.
- 2026-11-10 · **Regla / decisión:** el dueño delegó en Claude («tú eres el ingeniero»). Primero suspender, después borrar; ICA nunca. Se conservan el costo de IA (sin nombres) y los conteos de MP para la contabilidad.
- 2026-11-10 · **Regla / decisión:** Claude dejó «sin ticket propio = compartido con tope» para no cortar a los clientes 2 y 4; si se exige ticket propio, lo decide el dueño. Avisos de la plataforma siguen por `.env`.
- 2026-11-09 · **Regla / decisión:** el dueño pidió hacer la Etapa 1. Topes por defecto propuestos por Claude (10 USD/mes, 500 consultas/día; ICA sin tope): el dueño los ajusta.
- 2026-11-09 · **Regla / decisión:** el dueño pidió un informe vivo que otras sesiones completen (este archivo) y partir por la Etapa 0.

## 2026-12-15 — /admin/usuarios mostraba a las personas de TODAS las empresas (corregido en código, SIN commit ni desplegar)
**Causa:** `GET /api/admin/usuarios` leía `FROM usuarios` sin `cliente_id`; `PATCH` y `DELETE` actuaban sobre cualquier id y `POST` creaba sin empresa explícita. **Arreglo:** el panel es de la empresa de quien lo abre (ICA ve solo a ICA): GET filtra por su `cliente_id`, PATCH/DELETE responden 404 si el usuario es de otra empresa, POST crea con el `cliente_id` de la sesión. Las personas de las empresas-cliente se ven en su ficha de /admin/clientes o en «Mi equipo». tsc limpio. **No** probado en pantalla ni en el servidor; si alguna persona de una empresa-cliente quedó guardada con `cliente_id = 1` seguirá saliendo en ICA (revisar datos).

## 2026-12-03 (2) — ▶ Pruebas de perfiles en pausa (el dueño pidió dejarlo aquí): empieza aquí
**Quedó en producción:** Comercial MP con tope **5** usuarios (antes 2) y un usuario de prueba activo, `prueba.gestor@comercialmp.invalid` (id 35).
**Falta:** crear y probar Consulta (que no modifique negocios ajenos), Analista y Externo; ver en pantalla Descartadas/Historial/Empresas con el Gestor; desactivar los usuarios de prueba y volver el tope a 2; decidir si «Competencia» debe verse en empresas-cliente; pendientes de seguridad y legales de la revisión del 02-dic.
**Dato de uso:** el navegador integrado de Claude bloquea los `confirm()`: «Restablecer clave» y «Desactivar» se hacen desde Chrome. Las cuentas y claves las pone el dueño.

## 2026-12-03 — Gestor de prueba con sus permisos nuevos
Comprobado en la BD: el usuario 35 quedó con `ver_descartadas`, `ver_historial` y `config_empresa` tras volver a guardar su perfil. No visto aún en pantalla con su sesión. **Sigue:** crear Consulta, Analista y Externo; probar «solo mirar»; al final desactivarlos y volver el tope de Comercial MP a 2.

## 2026-12-02 (5) — Arreglo de perfiles (4) desplegado y reprobado con el Gestor en producción
`e6d0937f` en `origin/master` y visto en `licitank.cl`: `/equipo` carga (lista sin correos), `/mi-empresa` avisa que la configura el admin, Órdenes de compra en el menú y la API responde 200 (0 órdenes), negocio de ICA → 404 (también al intentar comentar), ajeno de su empresa pasa la regla para el Gestor, admin y Compras 403.
**Falta:** volver a elegir el perfil del Gestor y guardar (recibe Descartadas/Historial/Empresas); crear Consulta, Analista y Externo y probar el bloqueo de «solo mirar»; al terminar, desactivar usuarios de prueba y volver el tope a 2.

## 2026-12-02 (4) — Corregidos los fallos de perfiles de las empresas-cliente (en código, SIN commit ni desplegar; ICA no cambia)
**Regla:** en el negocio de OTRA persona, «ver los negocios de otras personas» es solo mirar: para modificar hace falta un permiso de trabajo (costeo, Auditor, aprobar, repartir). Lo corta `proxy.ts` para todo POST/PUT/PATCH/DELETE de `/api/negocios/<id>/…` de empresas-cliente (`accesos-cliente-core.ts`). En lo propio asignado se sigue pudiendo.
**Arreglado:** `/equipo` ya no revienta para quien no es admin; `/mi-empresa` le dice que la configura su admin; Órdenes de compra visibles a quien ve los negocios del equipo (listado, aceptación, página y menú); Gestor recibe Descartadas, Historial y Empresas (tres casillas nuevas en «Mi equipo»).
**Verificado:** tsc limpio, 2.278 tests (4 nuevos), aislamiento contra producción sin bloqueantes. **No** visto en pantalla ni en el servidor.
**Pendiente:** commit + `deploy.sh`; los usuarios ya creados conservan sus permisos viejos (en «Editar» volver a elegir el perfil y guardar); Gestor sigue sin poder editar la ficha de un negocio ajeno (`editar_otros_negocios` no se ofrece); las subidas por código fuera de `/api/negocios/<id>` no pasan por la regla de solo mirar.

## 2026-12-02 (3) — Prueba en producción del perfil Gestor de Comercial MP (usuario 35, solo lecturas; sin corregir nada)
**Bien:** 65 negocios, los de su empresa; negocios 1790 y 1895 de ICA → 404; `/admin/clientes` y `/compras` bloqueados; integraciones 403.
**Fallos:** (1) `/equipo` revienta («This page couldn't load», `Object.keys(undefined)` en `perfilDe`: la API no manda `permisos` a quien no es admin); no está en su menú. (2) `/api/ordenes-compra/listado` 403 y sin «Órdenes de compra» en el menú: exige permisos de Compras (cerrado a clientes), así que en una empresa-cliente solo la ve el admin aunque el plan Básico la incluye. (3) Sin Descartadas (redirige a Negocios) ni Empresas («solo para administradores»), como se vio en el código. (4) `/mi-empresa` le muestra «Configura tu empresa» aunque guardar exige admin (no se probó guardar).
**Pendiente:** corregir (decide el dueño); probar Analista, Consulta y Externo (faltan crear); al terminar, desactivar usuarios de prueba y volver el tope a 2.

## 2026-12-02 (2) — Prueba en producción con el admin de Comercial MP (solo lecturas): sin fugas en lo probado
**Probado:** 6 negocios de ICA × 7 subrutas = 42 respuestas 404; admin, compras (incluidas notas de venta y guías de Obuma), aprobaciones, entregas, Obuma y ofertas de competencia → 403; 65 negocios propios, ninguno de otra empresa; en 33 rutas no apareció «Alexis», «Carolina», «grupoica», «76.902» ni «Inversiones Claro»; 7 códigos de ICA: solo documentos oficiales (cliente 0, comprobado en la BD con los 10 de 3443-44-LP26), comentarios vacíos, viabilidad de ICA 403.
**Visto:** «Competencia» sale en el menú de Comercial MP (la página `/competencia` cuelga del módulo negocios y arma con datos propios; el comentario de planes dice que Competencia queda fuera): decidir.
**Hecho con OK del dueño:** máx. de usuarios de Comercial MP subido de 2 a **5** en producción (antes 2; volver al terminar las pruebas).
**Revisión de perfiles en código (sin probar en pantalla, sin cambios):** (1) «Consulta» promete no modificar, pero con `ver_otros_negocios` las rutas de comentarios (comenta y avanza etapa), `comercial` POST/PATCH (puntos y documentos del checklist), `lineas-oferta` PUT y `comercial/costeo` DELETE solo exigen poder VER el negocio. (2) «Gestor» ve los negocios del equipo pero `PATCH /api/negocios/<id>` de otro pide `editar_otros_negocios`, que no se ofrece; tampoco recibe `ver_descartadas`, `ver_historial` ni `config_empresa`. Corregir toca reglas que también usa ICA: decide el dueño.
**Pendiente:** crear (las agrega el dueño; Claude no pone claves en producción) 4 personas de prueba `prueba.<perfil>@comercialmp.invalid` (Gestor, Analista, Consulta, Externo); las claves las genera y guarda el dueño; al terminar, desactivarlas.

## 2026-12-02 — Revisión del estado de multiempresa (solo lectura, sin cambios de código)
**Verificado:** tsc limpio; 2.267 tests; producción: 0 asignados cruzados, 0 razones sociales cruzadas, 0 avisos y 0 acuses ajenos, 0 notas de venta en negocios de otras empresas. Aislamiento contra producción: **1 bloqueante**, `compras_nota_venta_linea` (migration-213) sin clasificar en `tablas-dueno.ts` (cuelga de `compras_nota_venta` por `nota_id`; Compras no está abierto: es clasificación, no fuga).
**Estado:** `app/lib/enlace-clave.ts` ya está en git. `docker-compose.whatsapp.yml` sigue con la misma clave de Evolution del `.env.local` (S-3). `licitank.cl` responde sin HSTS y con `X-Powered-By` (S-7). Comercial MP: Pro, activa, vence 2027-03-28, máx. 2 usuarios (1 admin activo). Cliente 2 suspendido; 5–7 son las de prueba (vencen 2026-12-11).
**Pendiente (decisión del dueño):** pruebas con perfiles en Comercial MP (subir máx. de usuarios antes).
**Después, el mismo día (con OK del dueño):** tabla clasificada como DERIVADA en `tablas-dueno.ts` (sin commit); aislamiento sin bloqueantes, tsc limpio, 2.274 tests. Pruebas con perfiles: ICA en Chrome y Comercial MP en el navegador integrado; falta que el dueño inicie sesión en ambos.
