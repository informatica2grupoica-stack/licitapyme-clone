# Configurar «Entrar con Google» (lo hace el dueño, una sola vez)

LICITANK usa un único cliente OAuth de Google para el login de todas las empresas. Google nunca crea cuentas: solo deja entrar a quien ya tiene usuario activo con ese mismo correo.

1. Entrar a https://console.cloud.google.com con la cuenta de Google de la empresa dueña del sistema y crear (o elegir) un proyecto, por ejemplo «LICITANK».
2. **APIs y servicios → Pantalla de consentimiento de OAuth**: tipo «Externo», nombre «LICITANK», correo de soporte, dominio de la app (`licitank.cl`) y enlaces a `/privacidad` y `/terminos`. Los permisos que se piden son solo `openid`, `email` y `profile` (no hace falta verificación de Google). Publicar la app («En producción»); en modo «Prueba» solo entran los correos que se agreguen como usuarios de prueba.
3. **Credenciales → Crear credenciales → ID de cliente de OAuth → Aplicación web**. En «URI de redireccionamiento autorizados» poner exactamente:
   - `https://licitank.cl/api/auth/google/callback` (producción; la misma dirección que `NEXT_PUBLIC_APP_URL`)
   - `http://localhost:3000/api/auth/google/callback` (solo si se quiere probar en un PC)
4. Copiar el ID de cliente y la clave secreta al `.env` del servidor (nunca al repositorio):
   ```
   GOOGLE_CLIENT_ID=...apps.googleusercontent.com
   GOOGLE_CLIENT_SECRET=...
   ```
5. Reiniciar la app. En `/login` aparece «Continuar con Google». Se puede comprobar con `GET /api/auth/google/config` → `{"habilitado":true}`.

La primera vez que alguien entra con Google se fija su cuenta de Google a su usuario; si cambia de cuenta de Google hay que limpiar `usuarios.google_sub` de esa persona (hoy a mano en la base).
