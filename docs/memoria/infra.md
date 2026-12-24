# Infraestructura, stack, seguridad y multi-cliente

> Historial: `docs/memoria/historial/infra.md` (no leerlo entero: buscar con grep el código de licitación, negocio o archivo).
> «Sin commit / sin desplegar» vale solo para el día en que se escribió: comprobar con `git log`.

## Estado vigente

- **OJO: el PC trabaja contra la BD de PRODUCCIÓN** (túnel 3307, desde el 2026-12-10). Guardar, aprobar o borrar desde
  `localhost` cambia datos reales: al revisar pantallas, solo mirar. Reemplaza las reglas anteriores de usar el Docker 3308.
- **Conexiones a MySQL: tope 100.** Un solo grupo por proceso, también en producción (`db.ts`, prueba `db-pool-unico.test.mts`; arreglado y
  desplegado el 2026-12-22, 30 conexiones medidas en el VPS). Antes cada copia compilada abría el suyo: 60 en el VPS con `DB_POOL_LIMIT=30` (3 copias, hasta 90). Medido
  con la app compilada y una base falsa: 60 → 30. Lo que pasa de 30 espera en fila (`DB_QUEUE_LIMIT`, 200); si falta velocidad, subir
  `DB_POOL_LIMIT` a 40-50, no el tope de MySQL. Nunca llamar `pool.end()` desde la app: cerraría el grupo de todos. Cada servidor local por túnel suma
  20, y un túnel cortado los deja colgados en el VPS hasta cerrar esa sesión ssh. Al llegar al tope fallan las consultas nuevas y varias
  pantallas de Compras muestran vacío en vez del error.
- **Purga automática activa en producción** desde el 2026-11-17 (`PURGA_ACTIVA=1`, detalle en el historial).
- **Producción en el VPS chileno** (reemplazó al notebook). El dominio `licitank.cl` apunta al VPS
  (2026-10-22). Deploy: el dueño corre `deploy.sh` en el VPS; hacer commit y push NO despliega.
- **BD movida de Bluehost al VPS** (2026-10-22, corte hecho): MySQL 8 en Docker (`DB_HOST=db`).
  Bluehost quedó como respaldo nocturno: se sobreescribe cada noche.
- **Todo dato se escribe en la BD del VPS.** Antes de correr un script que ESCRIBA desde el PC,
  comprobar a qué BD apunta (`SELECT @@hostname`: el VPS responde con el id del contenedor Docker).
  Desde el PC se llega por túnel SSH al puerto 3307. Desde el 2026-10-27 el PC del dueño tiene una
  llave SSH autorizada en el VPS: el túnel se abre sin contraseña con
  `ssh -N -o BatchMode=yes -o ServerAliveInterval=30 -o ExitOnForwardFailure=yes -L 3307:127.0.0.1:3306 <usuario>@<vps>`
  (datos en el comentario de `DB_HOST` en `.env.local`). Consultas de solo lectura:
  `npx tsx scripts/scratch/bd.mts "SELECT …"`. Escribir en producción requiere el OK del dueño.
- Los scripts que leen `.env.local` deben ignorar el comentario `# …` al final de la línea.
- Al 2026-10-27 todas las migraciones del repo están aplicadas en el VPS
  (`node scripts/scratch/chequear-migraciones.mjs` no reporta faltantes).
- IA (2026-12-24): cotizaciones, fichas y su pareo van con Claude Haiku → Kimi → GLM (`lector-claude.ts`, ver `compras.md`);
  la viabilidad con GLM → Kimi (`viabilidad.md`); el comparador ficha ↔ bases con Claude Sonnet → Kimi y el auditor de costos con Claude Haiku → Kimi (`auditor.md`). El OCR va con Z.AI (GLM-OCR). Gemini solo como último respaldo tras `geminiHabilitado()`. El OCR de PDF con GLM necesita URL pública (R2), nunca
  base64. Document AI se probó y se descartó: no reactivar sin pedido. `getGemini()` en realidad
  apunta a DeepSeek (`model: 'deepseek-chat'`). `soloGlm` en `crearChatIA` evita caer a DeepSeek.
- `gemini.ts` es server-only (`node:async_hooks`): un módulo «universal» que lo arrastre rompe el
  build si lo importa un Client Component.
- **Una sola conexión SSE en toda la app** (`app/lib/use-realtime.ts`, singleton): un
  EventSource por componente agotaba las 6 conexiones de Chrome y colgaba la app. Para que todos
  vean cambios en vivo hay que publicar con `publicarCambio`.
- La API de Mercado Público devuelve flags como texto («1»/«0»): comparar con `Number(x) === 1`.
- Solo el admin crea perfiles (sin auto-registro); recuperación de contraseña por correo.
- Login blindado contra fuerza bruta en MySQL (sin Redis).
- Interruptor de «modo manual» pausa toda la automatización del front.

## Reglas para trabajar aquí

- Scripts de diagnóstico van en `scripts/scratch/` (ignorada): uno suelto en `scripts/` rompe el
  `next build` del VPS. Correr `tsc` antes de dar algo por listo.
- Migraciones: las aplica el dueño o un script `scripts/aplicar-migration-N.mjs`; revisar el
  número libre antes de crear una. Comparar migraciones contra la BD real:
  `node scripts/scratch/chequear-migraciones.mjs`.
- `.env` del VPS no está en git.

## Multi-cliente (vender Radar + Negocios a otras empresas)

- 2026-11-09 — El estado y el plan de multiempresa se llevan en [multiempresa.md](multiempresa.md) (informe vivo, por etapas). Lo nuevo va allá.

- 2026-11-06 — Pedido del dueño: todo lo nuevo tiene que servir para venderlo a otras empresas. Skill `multiempresa-escalable` (`.claude/skills/multiempresa-escalable/SKILL.md`), citada en `AGENTS.md`: cliente vs razón social, `cliente_id` desde la sesión, anti-IDOR, nada de RUT/razón social/logo en el código, cuentas externas (correo, Obuma, WhatsApp, IA) detrás de una función que recibe el cliente, crons y límites por cliente, línea «Multiempresa:» en cada entrada de memoria. Primera aplicación: «Enviar al proveedor» (Compras).

- Desarrollo SOLO en BD local Docker (puerto 3308); nada en producción.
- Decisión del dueño (2026-10-23): «lo nuestro no se toca ni modifica». Rama
  `multicliente-mismo-sistema`: mismo sistema, módulos por empresa, aislamiento probado 80/80 en
  el espejo.
- Antes de producción: aplicar migraciones 167→168→169 ANTES del código; marcar `es_superadmin=1`
  al dueño; clasificar rutas nuevas en `modulos.ts`; un módulo nuevo para clientes necesita
  `cliente_id` en sus tablas primero.
- Plan comercial v3 (`documentos-privados/docs/plan-integral-lanzamiento-comercial-licitank.pdf`, solo en el PC): planes Individual,
  Equipo y Premium; alta por RUT. Ley 21.719 de datos personales rige desde el 2026-12-01; límites
  de la API de MP (1 ticket por persona, 10.000 consultas/día). Todo lo legal lo valida un abogado.
- Evaluar empresa nueva por RUT (sugerencias en `/mi-empresa` al primer ingreso): subido, falta
  deploy y prueba en producción.

## Pendientes conocidos

- Seguridad: rotar `CRON_SECRET` y otros secretos; bucket R2 privado + URLs firmadas;
  revocación de sesiones al cambiar clave; `?secret=` en query de cron; `timingSafeEqual`; 2FA.
- BD del VPS con binlog apagado (sin recuperación a un punto) y sin prueba de restauración;
  respaldo nocturno sin cifrar (por verificar).
- Node 20 → 22 antes de ene-2027; desconectar 2 proyectos Vercel que quedaron.
- Charset: al 2026-10-27 solo `actividad_usuario_bkp` (respaldo) y `documentos_origen_manual`
  siguen en utf8mb3; el resto ya es utf8mb4.
- Rol `externo` (la migración ya está aplicada): crear uno de prueba y verificar que no ve lo que
  no tiene asignado.
- Caché de lecturas del radar (Redis/Upstash disponible) para bajar latencia.

## Reglas que salieron de entradas archivadas

La más nueva manda. Si una contradice «Decisiones vigentes» o una entrada de más abajo, mandan esas.

- 2026-11-19 · **Decidido (dueño):** n8n va **local** (su PC, Docker), no en el VPS, y NO entra al producto (ni scheduler, ni avisos a clientes, ni lógica, ni credenciales de clientes); solo flujos internos que LEEN la BD. Un primer intento lo puso como perfil en `docker-compose.yml` del VPS: se revirtió el mismo día (compose y `bd-respaldo-nocturno.sh` quedaron como en git). Avisos a clientes: propuesta aparte de webhooks salientes por empresa (sin construir).
- 2026-11-06 · **Regla:** nunca escribir claves en archivos versionados (el repo es público): solo `<placeholder>`.
- 2026-11-06 · **Regla / decisión:** no bajar el Auditor ni el prefiltro de K3 sin repetir estas pruebas. Kimi SÍ permite apagar el razonamiento: `thinking:{type:'disabled'}` con `temperature` 0.6 obligatoria (razonando, solo 1); otro valor = 400. `response_format` se sigue quitando en Kimi (claves rotas en K3).
- 2026-10-27 · **Regla:** el `TZ: America/Denver` del servicio `db` en `docker-compose.yml` se dejó a propósito (cambiarlo recrea la BD en el próximo deploy); manda el `SET PERSIST`. `ahoraChileSQL()` y la hora chilena escrita a mano siguen siendo correctas. Las fechas leídas con mysql2 desde el PC salen corridas de hora: formatearlas en SQL (`DATE_FORMAT`) para mirarlas.

## 2026-12-24 — El gasto de IA lo ve solo un admin (pedido del dueño; sin commit ni desplegar)
Qué pasaba: el botón «IA US$ …» del negocio, `/admin/gasto-ia` y sus 3 rutas se abrían también con el permiso «Soporte técnico»; el chat del menú
Gasto de IA respondía a cualquiera con `chat_licitacion`, el chat general podía leer `ia_uso`, y el costo de «Generar con Claude» viajaba al navegador aunque no se mostrara.
Qué se cambió: rutas con `esAdmin`, fuera de los permisos de `proxy.ts` y del menú, `soloAdmin` en `chat-secciones.ts`, costo solo a admin en `anexos-claude/route.ts`.
**Regla / decisión (dueño):** todo lo que muestre gasto, costo o saldo de IA es solo para el rol admin; ningún permiso lo abre. «Soporte técnico» conserva errores, correo y WhatsApp.
**Verificado:** `gasto-ia-solo-admin.test.mts`, tipos, y `proxy` y rutas reales contra la BD local con un admin y un perfil con «Soporte técnico» simulado. NO visto en navegador ni en producción.

## 2026-12-23 — Saldo de las cuentas de IA en «Gasto de IA» (pedido del dueño; sin commit ni desplegar)
Tarjeta «Saldo que queda» en `/admin/gasto-ia` (`SaldosIA.tsx`, `/api/admin/gasto-ia/saldos`, `ia-saldos-proveedor.ts`): saldo preguntado al proveedor en el momento y días que alcanza al ritmo de 7 días.
Kimi y DeepSeek lo informan; Z.AI y Claude no tienen consulta que sirva con nuestras llaves: van sin número y con enlace. Nunca se estima. El 23-dic: Kimi US$1,46, DeepSeek US$3,88.
**Decisión del dueño (23-dic):** no gastar más saldo de Kimi hasta la otra semana. No correr pruebas con Kimi; la repetición del caso P2139 (`auditor.md`) queda en pausa.
**Recarga de Kimi (saldos leídos en su API):** 4-dic 08:51 US$128,64 · 18-dic 10:02 US$56,98 · 22-dic 02:09 US$91,78 · 22-dic 08:49 US$91,43 · 23-dic 15:24 US$25,14 · 23-dic 16:57 US$1,46. Subió sin bajar antes: hubo recarga entre el 18-dic 10:02 y el 22-dic 02:09, de unos US$90 a 100. La fecha exacta solo está en su página (pide entrar).
**En qué se fue:** 22-dic US$63 registrados (~US$55 reales: el panel marca ~13 % de más); cerca de US$40 fue la prueba de 237 ítems 2422-194-LE26 en producción y US$13 la viabilidad, que ese día pasó a Kimi. El 23-dic desde las 15:24 bajó US$23,7 y la app registró US$6: el resto, unos US$18, fueron pruebas de modelos corridas desde el PC, que **no quedan en `ia_uso`**.
**Regla que deja:** antes de una prueba con IA, decir cuánto va a costar y leer el saldo antes y después; no usar licitaciones de 237 ítems para probar.
**Verificado:** visto en local a 1366 y 375 px, claro; pruebas y tipos. NO visto en modo oscuro ni en producción.
**Multiempresa:** las cuentas son de la plataforma: solo las ve el cliente ICA; el gasto diario suma todas las empresas.

## 2026-12-23 — Diagnóstico para bajar el gasto de IA (pedido del dueño; solo lectura, sin cambios de código)
`ia_uso`: 30 días US$318,8 en ~22.000 llamadas; diciembre al 23, US$281 (Kimi K3 US$197). El panel no descuenta la entrada en caché: puede marcar de más, falta cuadrarlo con las facturas.
- **`auditor.costo` (US$29):** corre solo, una vez por opción, y manda la cotización entera cada vez: 583 corridas para unos 115 grupos de documentos distintos. Se hizo el mismo día y se revirtió por un caso sin confirmar (ver `auditor.md`).
- **Pareo de Compras (US$64):** repetición ya arreglada en código (`compras-pareo-memoria.ts`); falta ver si está desplegada.
- **Lector (US$38) y pareo:** candidatos a modelo barato (mediciones de este mismo día, más abajo). Claude Haiku 5.5 cuesta 0,10/0,50 por millón y Sonnet 5.6 2/10 (K3: 3/15): Haiku se probó el mismo 23-dic con Vicuña completa (ver `compras.md`).
- **Comparador (US$51):** 1.587 resultados para 1.034 opciones; no se sabe cuántas repeticiones eran necesarias.
**OJO:** el 23-dic Kimi respondió 429 por saldo casi agotado.
- **Dónde ahorra el código (medido el 23-dic, 30 días de `ia_uso`):** leer Excel y Word sin IA rinde poco (72 de 978 lecturas; 633 son PDF). Rinde no repetir: llamadas del mismo tamaño el mismo día (techo, no exacto): Compras US$42, comparador 9, costo 8, lector 6, sugerir-linea 3. El chat manda ~43.000 tokens por pregunta (US$15).
- **Estado:** memoria del pareo y tarjeta de saldos en GitHub (5a2f50cc y e4ea9dfa), sin desplegar según el dueño (23-dic). `auditor.costo` agrupado: revertido hasta repetir el caso P2139.
**Pendiente (decide el dueño):** orden propuesto: 1) `auditor.costo` por cotización (revertido, falta P2139), 2) reemplazo de K2.6 antes de fin de mes, 3) lector y pareo a modelo barato, 4) probar Claude en el comparador, 5) que el conector de Claude pueda guardar viabilidad y costeo.
**Multiempresa:** la suscripción de Claude sirve solo a la persona que la usa; para clientes el camino es la API.

## 2026-12-23 — Gasto de IA por licitación (pedido del dueño)
Qué pasaba: `ia_uso` solo anotaba la licitación en la viabilidad. Del 6-oct al 23-dic, US$ 419 de US$ 599 quedaron sin licitación (Auditor US$ 285, Compras US$ 78, chat US$ 34).
Qué se cambió: `ia-uso.ts` saca la licitación de la ruta de la petición (`x-ruta`) o de la pantalla (`referer`); la cola de fichas la fija con `conUsuarioIA({ negocioId })`;
«Generar con Claude» ahora también se anota (`anexos.claude`). Se ve en la barra del negocio (botón «IA US$ …») y en `/admin/gasto-ia` → «Por licitación». Solo admin desde el 2026-12-24.
**Regla / decisión:** lo anterior NO se reparte por estimación: se probó con la bitácora contra las huellas del Auditor y Compras y coincidieron solo 54 %. Sale marcado «incompleto».
Una IA nueva que corra sin petición (cron, cola) tiene que envolverse con `conUsuarioIA({ negocioId })` o `{ licitacion }`, o su gasto queda sin licitación.
**Multiempresa:** el catastro filtra por `cliente_id` de la sesión.
**Verificado:** pruebas (`ia-uso-licitacion.test.mts`), tipos y SQL contra la BD (642 licitaciones, US$ 179,83). Visto en navegador (1366 y 375 px, claro; catastro también en oscuro). **NO probado** con una llamada real de IA.
**Pendiente:** tras desplegar, comprobar en `ia_uso` que Auditor y Compras lleguen con licitación. US$ 2,10 de «Generar con Claude» (negocio 1945) siguen solo en `claude_generacion`.

## 2026-12-23 — GLM contra Kimi: cuál gasta más y cuál sirve para cada tarea
Pedido del dueño. Gasto de diciembre al 23 (`ia_uso`): Kimi ~US$227 en ~8.300 llamadas; GLM ~US$52 en ~9.300. Kimi por módulo: compras 64, comparador 52, lector 38,
costo 29, viabilidad 19, chats 13. Casos reales, sin guardar nada, costo a precio oficial (K3 3/15 · GLM-4.7 0,6/2,2 · GLM-5.4 1,4/4,4 · GLM-5.3-Flash 0,15/0,50 por millón):
- **Pareo de Compras** (40 cotizaciones, 295 precios con respuesta conocida, SIN el negocio 1356, que es el difícil): K3 `low` 96,3 % (US$0,82) · GLM-4.7 95,9 y 96,6 % (US$0,14)
  · GLM-5.4 94,2 % (US$0,97) · GLM-5.3-Flash 91,9 y 94,2 % (US$0,045). Empate K3 / GLM-4.7.
- **Lector** (16 documentos, 58 precios): K3 58/58 (US$0,59-0,74) · GLM-5.3-Flash 58/58 (US$0,03, una sola corrida) · GLM-4.7 58/58 pero falla más en el IVA (US$0,06-0,09) · GLM-5.4 perdió un producto en una de dos.
- **Comparador** (165 celdas, contra lo guardado, hecho por K3: lo favorece): K3 `high` 97 y 92 %, estado final 23 y 22 de 23 · GLM-5.4 95-96 %, final 19-20 · GLM-4.7 95 y 79 %, inestable
  · GLM-5.3-Flash 87-88 %, final 19-20: si el producto es otro (cable por parlante) responde «falta dato» en vez de «no cumple».
- **Viabilidad** (6 licitaciones de `gold.json`): empate en aciertos, K2.6 27 de 45, GLM-4.7 y Flash 26, GLM-5.4 25 (el veredicto falla en todos porque el gold es del formato viejo).
  Por licitación: K2.6 US$0,31 · GLM-4.7 US$0,14 · Flash US$0,035.
**Trampa al medir viabilidad:** los puntos de control (`viab-ckpt`, 3 h) no distinguen modelo: comparar siempre con `VIABILIDAD_CHECKPOINT=0`.
**Pendiente (decide el dueño):** pasar lector a GLM-5.3-Flash, Compras a GLM-4.7 (antes, probar el 1356) y viabilidad de K2.6 a GLM; el comparador sigue en K3 `high`. Sin probar: `auditor.costo` y chats.
Si se usa `glm-5.3-flash`, agregar su tarifa en `gemini.ts`: hoy se contaría como GLM-5. `glm-4.7-flashx` y `glm-4.5-air` ya no salen en la lista de precios de Z.AI.

## 2026-12-23 — Kimi: bajar de versión no sirve, y K2.6 se retira a fines de diciembre
El dueño pidió bajar de K3 por el gasto (30 días: K3 US$194, K2.6 US$35, según `ia_uso`). Fuente: platform.kimi.ai/docs/pricing/chat, leída hoy.
- **OJO: Kimi avisa que retira TODA la familia K2 (K2.6 incluido) a fines de diciembre de 2026.** La usan viabilidad, chatbots, lectura con visión y evaluar empresa por RUT
  (`kimi_rapido`), y es el valor por defecto de `KIMI_MODELO`. Sin K2.6 la viabilidad salta a K3 (~US$0,5-0,6 por parte).
- Precios US$/M entrada/salida: K3 3/15 · K3.1 Pro 2/10 · K2.6 0,95/4 · K3.2 Flash 0,30/1,20 (nuestra cuenta NO tiene acceso: 404, se pide a ventas de Kimi).
- **Comparador**, 10 líneas reales y 165 celdas contra lo guardado: K3 `high` 97 % (US$0,78) · K3 `low` 98, 82 y 90 % en tres corridas (US$0,62) · K3 sin razonar 88 % ·
  K3.1 Pro `high` 88 % (US$0,78 y tres veces más lento) · `low` 86 % (US$0,49) · sin razonar 91 % (US$0,39). Las variantes baratas pasan incumplimientos a «falta dato».
- **Lector**, 16 documentos: K3 `low` US$0,74; K3.1 Pro US$0,61-0,68, más lento y con cortes por tiempo: escribe ~50 % más.
- K3.1 Pro solo documenta `low`, `high` y `max`: la prueba del 6-nov fue con `medium`. Sin razonar sí responde (`thinking: disabled`, temperatura 0.6).
**Regla:** el Auditor sigue en K3 `high`. Una sola corrida no basta para bajar el esfuerzo: la primera de K3 `low` salió perfecta y las otras dos no.
**Pendiente (decide el dueño):** reemplazo de K2.6 antes de fin de mes; pedir acceso a K3.2 Flash. Script: `scripts/scratch/kimi-versiones-ab.mts` (solo lectura).

## 2026-12-22 — Limpieza de lo que no se usa (pedido del dueño)
Borrado: 17 archivos de código sin uso (entre ellos `ModalAuditorLineaTecnica`, `FilaLineaTecnica`, `worker/`), la pantalla `/dev-test-firma`,
35 pruebas de logo de Claro, `scheduler/node_modules` (Docker lo instala solo), `.playwright-mcp`, prototipos de anexos y 15 dependencias
(Mantine, Supabase, Google Vision, Resend, axios, date-fns…). `postcss-preset-mantine` se queda: lo usa `postcss.config.mjs`.
**Informes, planillas y PDF reales** (26) pasaron a `documentos-privados/`, solo en el PC e ignorada por git, con la misma ruta de antes adentro.
**Regla:** un informe o Excel con montos, RUT o encargados se guarda ahí, nunca en `docs/` ni en la raíz. Siguen en el historial de git.
**No borrar:** migraciones, `viabilidad-prompt-v3-respaldo.ts` (el dueño pidió guardarlo) ni las dos copias del motor v4 (ambas en uso).
**Falta que decida el dueño:** funciones sin botón (corregir dictamen de cotización, proveedor histórico por SKU, PDF técnico de todos los ítems,
ficha técnica propia, buscador de precios, rellenar PDF escaneado), 7 rutas que solo usaban pantallas borradas, respaldos de `scripts/scratch` y 3 worktrees del 30-nov.

## 2026-12-10 — El local vuelve a la BD del VPS (3307), pedido del dueño
Reemplaza lo del 4-dic. En `.env.development.local` quedaron comentadas las líneas `DB_*` y `OBUMA_SIMULAR` (para no guardar
simulados en producción); el resto de salidas externas sigue apagado. Original en `.env.development.local.bak-docker`.
**Ojo:** guardar desde el local escribe en PRODUCCIÓN.

## 2026-12-04 — El local vuelve al Docker (copia fresca del servidor) para probar SKU sin tocar el VPS
**Pedido del dueño** (reemplaza «usar solo la BD del VPS» del 23-nov): `.env.development.local` activo otra vez (3308). Copia hecha el 4-dic (179 tablas, sin `documentos_cache` ni `*_captura`; `compras_gasto`, `compras_proveedor` y `licitaciones_cache` recreadas por columnas faltantes). Respaldo del Docker anterior: `scripts/scratch/respaldo-docker-antes/`.
Ese archivo ahora apaga lo externo: `OBUMA_MODO=pruebas` + `OBUMA_SIMULAR=1` (SKU y OC simulados, quedan solo en el Docker), sin SMTP, WhatsApp, escritura en R2, Redis ni clave web de Obuma. IA sigue real. Volver a la base real: renombrar a `.env.development.local.off` y reiniciar.
