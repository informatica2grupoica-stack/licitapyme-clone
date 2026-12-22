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
- IA: la viabilidad y el Auditor van con Kimi primero (viabilidad desde el 2026-12-22, ver
  `viabilidad.md`); el OCR va con Z.AI (GLM-OCR). Gemini solo como último respaldo tras `geminiHabilitado()`. El OCR de PDF con GLM necesita URL pública (R2), nunca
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
