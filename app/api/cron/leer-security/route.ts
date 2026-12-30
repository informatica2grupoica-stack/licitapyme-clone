// app/api/cron/leer-security/route.ts
// Lee Banco Security sin que nadie apriete (dueño, 30-dic-2026: 11:00, 15:00 y 18:00, lunes a viernes; ver scheduler/scheduler.mjs) y cierra
// los pagos que calzan justo (registrarSolos). Un solo ingreso por horario. Si el banco no dejó entrar, no vuelve a probar solo hasta que una
// persona lo lea bien: insistir puede bloquear la cuenta. Solo en el servidor publicado. Protección igual que los demás cron.
import { igualSecreto } from '@/app/lib/cron-secret';
import { NextRequest, NextResponse } from 'next/server';
import { mensajeSeguro } from '@/app/lib/errores-api';
import { clientesConSecurity, leerBanco, robotSecurityOcupado, securityNoDejoEntrar } from '@/app/lib/banco-movimientos';
import { registrarSolos } from '@/app/lib/compras-pagos-por-hacer';
import { publicarCambio } from '@/app/lib/sse-bus';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 120; // leer Security tarda ~25 s

export async function POST(req: NextRequest) {
  const secret = req.headers.get('x-cron-secret') || (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!igualSecreto(secret, process.env.CRON_SECRET)) return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
  if (process.env.NODE_ENV !== 'production') return NextResponse.json({ success: true, omitido: 'copia de prueba' });
  let cerrados = 0, omitidos = 0;
  const fallas: string[] = [];
  for (const clienteId of clientesConSecurity()) {
    if (robotSecurityOcupado()) { omitidos++; continue; }   // alguien lo está usando ahora: queda para el próximo horario
    try {
      if (await securityNoDejoEntrar(clienteId)) throw new Error('Security no dejó entrar al robot la última vez. Aprieta «Leer Security» o «Revisar Security» para probar de nuevo; mientras tanto no se lee solo.');
      await leerBanco(clienteId, null, true);
      cerrados += await registrarSolos(clienteId, { id: 0, nombre: null });
    } catch (e) { fallas.push(mensajeSeguro(e, 'No se pudo leer Security.')); }
  }
  if (cerrados) publicarCambio('pagos');
  if (fallas.length) return NextResponse.json({ success: false, error: fallas.join(' ') }, { status: 502 });
  return NextResponse.json({ success: true, cerrados, omitidos });
}
