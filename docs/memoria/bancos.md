# Bancos — saldos y movimientos

## 2026-12-11 (4) — BICE Connect descartado por caro; prueba de ingreso automático a Security
**Decisión del dueño:** no usar la API de BICE (muy cara); la clave de Security puede quedar en el `.env` (`SECURITY_RUT`, `SECURITY_CLAVE`).
Se escribió `scripts/banco-security-prueba.mts`: navegador visible SIN plugin stealth, un solo intento, solo lee «Saldos y movimientos» y cierra sesión; no guarda nada. Lo corre el dueño en su PC.
**Regla:** si el reCAPTCHA rechaza o desafía al navegador automático, no se intenta pasarlo (ni stealth ni resolvedores): se va a cartola por correo o a un agregador.
**Verificado:** compila (tsc). NO se ha corrido contra el banco.
**Pendiente:** resultado de la prueba; si entra, el botón «Buscar pagos» corre en el VPS con la clave en su `.env`.

## 2026-12-11 (3) — Lo que pide el dueño: botón «Buscar pagos» en las OC, sin clave cada vez
**Decisión del dueño:** el botón «Buscar pagos», donde están las OC de la licitación, debe traer los pagos del banco y hacer el match con cada OC sin que nadie escriba la clave del banco al apretarlo (no quiere que el equipo tenga la clave). No hace falta que sea en tiempo real. Se usan las dos cuentas (BancoEstado y Security); las pruebas parten con Security. Por eso la extensión que lee tras el ingreso de una persona no le sirve como camino principal.
Vías que cumplen eso:
- **BICE Connect** (Security ahora es BICE; `empresas.bancosecurity.cl/security-hub` redirige a `banco.bice.cl/empresas/bice-connect`): APIs oficiales para empresas, entre ellas «Conciliación y Recaudación», con sandbox y portal de desarrolladores (beta) con registro. No se vio la documentación (tras el registro) ni si trae movimientos de la cuenta corriente propia; el PDF «Especificación Técnica API Security HUB V1.8» ya no existe (404).
- **Fintoc**: su documentación lista movimientos de empresas de Banco Security (`cl_banco_security`, portal empresas, 12 meses, cuenta corriente y vista en CLP). Sin probar ni cotizar. La clave queda en Fintoc, no en el equipo.
- **BancoEstado**: API Market (ver compras.md, 2026-12-07).
**Pendiente:** el dueño pide asesoría de BICE Connect o se registra en el sandbox; el botón y el match se pueden programar antes, independientes de la fuente.

## 2026-12-11 (2) — Security protege el ingreso con reCAPTCHA de Google: robot propio descartado
El formulario de ingreso (`/empresas/ingreso-clientes/`, form `ident`, campos `lrut` y `lpass`) carga reCAPTCHA de Google (`recaptcha/api.js`). Al dueño no le mostró desafío (es invisible: califica si quien entra parece persona). El dueño confirmó que entra solo con RUT y clave, sin SMS ni token, y que el acceso tiene una sola empresa (Inversiones Claro); «Transferir» pide autorización aparte.
Dentro, los movimientos están en el marco `mainFrame` → `central`, tabla `#movimientos-cuenta` (celdas `data-date`, `data-description`, `data-document`, cargo, abono, `data-saldo`; 20 filas visibles, más con `CartolaLineaVerTodosMovimientos`); cerrar sesión: `/empresas/login/salir_menu.asp`.
**Regla / decisión:** no se programa un robot que entre solo a un ingreso con reCAPTCHA (sería pasar por encima de una barra contra robots puesta por el banco). Caminos propuestos: extensión de Chrome que lee la cartola cuando una persona ya entró (como `extension-mp/`), cartola diaria por correo pedida al ejecutivo, subir el XLS a mano o un agregador (Fintoc). Falta la decisión del dueño.

## 2026-12-11 — Conector de bancos: plan y portal de Banco Security revisado (sin código)
Idea del dueño: traer saldos y movimientos como Emisso (un robot entra al portal con un usuario de consulta, guarda una copia y LICITANK lee esa copia). Bancos: Security y BancoEstado por robot; Mercado Pago por su API oficial.
Portal de Security revisado en Chrome con la sesión que abrió el dueño (solo lectura, nada descargado ni tocado):
- Entrada en `empresas.bancosecurity.cl` → «Ingresar»; dentro, `www.bancosecurity.cl/empresas/login/aceptado.asp` (página con marcos, menú izquierdo).
- «Cuenta corriente → Saldos y movimientos» abre `/ConvivenciaEmpresas/Cartola/Home/CartolaOrSaldoCuentaCorriente`; los movimientos llegan por un `POST /ConvivenciaEmpresas/Cartola/Home/CartolaLinea` (el robot puede leer eso en vez de la pantalla). Botones de descarga PDF, XLS y TXT.
- Trae saldo contable, provisorio, retenciones y disponible, totales de cargos y abonos, y por movimiento fecha, descripción (incluye banco y nombre del destinatario de la transferencia), N.º de documento, cargo, abono y saldo. La descripción sirve para cruzar pagos de OC.
- La sesión era de la empresa Inversiones Claro (con opción «Cambiar» de empresa) y el usuario tenía botones de transferir: NO era un usuario solo de consulta.
**Regla / decisión:** las claves de banco nunca se pasan por el chat; en el prototipo van en `.env.local` y después cifradas con `cifrar()` (`integraciones-cliente.ts`). El robot usa un usuario solo de consulta, entra pocas veces al día desde el VPS, no reintenta la clave si falla y no se salta segundo factor ni CAPTCHA. Plan por etapas: prototipo Security en el PC → tablas y pantalla de claves → cron en el VPS → BancoEstado → pantalla y cruce con «Pagos por OC».
**Pendiente:** el plan del robot quedó superado por la entrada de arriba (reCAPTCHA). Revisar BancoEstado; para BancoEstado sigue en pie esperar su API Market (ver compras.md, 2026-12-07).
