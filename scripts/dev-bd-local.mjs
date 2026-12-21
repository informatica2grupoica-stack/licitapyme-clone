// Servidor de desarrollo aparte, con la base LOCAL (Docker 3308) y su propia carpeta de compilación (.next-bd-local).
// Sirve para ver pantallas con datos locales sin tocar la base de producción ni el `next dev` que ya esté corriendo en el puerto 3000.
// Uso: node scripts/dev-bd-local.mjs [puerto]   (o la configuración «dev-bd-local» de .claude/launch.json)
import { spawn } from 'node:child_process';
const puerto = process.argv[2] || process.env.PORT || '3010';
const env = {
  ...process.env,
  NEXT_DIST_DIR: '.next-bd-local',
  DB_HOST: '127.0.0.1', DB_PORT: '3308', DB_USER: 'licitank', DB_PASSWORD: 'licitank_local', DB_NAME: 'licitank_dev',
};
const hijo = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'dev', '-p', puerto], { stdio: 'inherit', env });
hijo.on('exit', c => process.exit(c ?? 0));
