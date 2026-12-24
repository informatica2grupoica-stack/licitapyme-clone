// app/lib/ia-saldo.ts
// LA CUENTA DE IA SIN SALDO. Caso real (27 al 30-nov-2026): Z.AI quedó sin saldo y nadie se enteró; los análisis
// fallaban tras 15 minutos, la cola decía «Gemini no respondió» y, ya recargada la cuenta, el OCR siguió apagado hasta
// reiniciar la aplicación. Reglas:
//  · el corte («no insistir con esta cuenta») CADUCA solo: a los 5 minutos se vuelve a probar, sin reiniciar nada;
//  · el equipo dueño de la plataforma recibe un aviso (máximo uno cada 6 horas);
//  · si un ANÁLISIS se cae por falta de saldo, las colas esperan en vez de quemar intentos.
// El estado vive en globalThis: Next puede cargar el módulo más de una vez en el mismo proceso.

export const CORTE_MS = 5 * 60_000;
const PAUSA_COLA_MS = 10 * 60_000;
const AVISO_CADA_MS = 6 * 60 * 60_000;

export const MENSAJE_SIN_SALDO = 'La cuenta de IA (GLM / Z.AI) está sin saldo y ningún respaldo respondió. Hay que recargarla en z.ai; al recargar, vuelve a intentar (no hace falta reiniciar).';

/** 'texto' y 'ocr' son de GLM (Z.AI); 'claude' lee las cotizaciones y fichas de Negocios y Compras. */
type Cuenta = 'texto' | 'ocr' | 'claude';
interface Estado { corte: Partial<Record<Cuenta, number>>; analisisCaido: number; aviso: number; avisoClaude?: number }
const g = globalThis as unknown as { __iaSaldo?: Estado };
const estado: Estado = g.__iaSaldo ?? (g.__iaSaldo = { corte: {}, analisisCaido: 0, aviso: 0 });

export const esMensajeSinSaldo = (s: string) => /"?code"?\D{0,4}1113|insufficient balance|no resource package|sin saldo|please recharge|credit balance is too low/i.test(s || '');

/** ¿Hay que saltarse esta cuenta ahora mismo? Pasados 5 minutos vuelve a ser false y se prueba otra vez. */
export function cortadaPorSaldo(cuenta: Cuenta, ahora = Date.now()): boolean {
  const t = estado.corte[cuenta];
  return t != null && ahora - t < CORTE_MS;
}

export function marcarSinSaldo(cuenta: Cuenta, ahora = Date.now()): void {
  estado.corte[cuenta] = ahora;
  const reloj = cuenta === 'claude' ? 'avisoClaude' : 'aviso';
  if (ahora - (estado[reloj] ?? 0) < AVISO_CADA_MS) return;
  estado[reloj] = ahora;
  void avisarSinSaldo(cuenta);
}

export function marcarAnalisisCaidoPorSaldo(ahora = Date.now()): void { estado.analisisCaido = ahora; }

/** ¿Un análisis se cayó por saldo hace poco? Las colas esperan mientras sea así. */
export function colaEnPausaPorSaldo(ahora = Date.now()): boolean {
  return estado.analisisCaido > 0 && ahora - estado.analisisCaido < PAUSA_COLA_MS;
}

/** Solo para las pruebas. */
export function reiniciarEstadoSaldo(): void { estado.corte = {}; estado.analisisCaido = 0; estado.aviso = estado.avisoClaude = Date.now(); }

// La cuenta de IA es de la plataforma (de Grupo ICA): el aviso va solo a sus superadministradores, nunca a otra empresa.
async function avisarSinSaldo(cuenta: Cuenta): Promise<void> {
  try {
    const { default: pool } = await import('@/app/lib/db');
    const { registrarEvento } = await import('@/app/lib/historial');
    const { CLIENTE_ICA } = await import('@/app/lib/tenant');
    const [rows] = await pool.query('SELECT id FROM usuarios WHERE es_superadmin = 1 AND activo = TRUE AND COALESCE(cliente_id, 1) = ?', [CLIENTE_ICA]);
    for (const u of rows as Array<{ id: number }>) {
      await registrarEvento({ tipo: 'IA_SIN_SALDO', usuarioId: u.id, actorNombre: 'Sistema', mensaje: cuenta === 'claude'
        ? 'La cuenta de Claude (API) está sin saldo. Recárgala en platform.claude.com: mientras tanto las cotizaciones y fichas se leen con Kimi o GLM, que salen más caros.'
        : 'La cuenta de IA GLM (Z.AI) está sin saldo. Recárgala en z.ai: los análisis y la lectura de documentos pueden fallar o salir más caros.' });
    }
  } catch (e) {
    console.error('[ia-saldo] no se pudo avisar la falta de saldo:', String(e).slice(0, 160));
  }
}
