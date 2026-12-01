// app/api/cron/guias-obuma/route.ts
// Cron horario (horario laboral): trae las guías de despacho de Obuma a su negocio (app/lib/compras-guias-auto.ts). Sin IA.
// body.simular = true solo lee y dice qué guía iría a qué negocio. Protección igual que los demás cron.
import { igualSecreto } from '@/app/lib/cron-secret';
import { NextRequest, NextResponse } from 'next/server';
import { cargarGuiasAutomaticamente } from '@/app/lib/compras-guias-auto';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

function autorizado(req: NextRequest): boolean {
  if (process.env.VERCEL && req.headers.get('x-vercel-cron') === '1') return true;
  const secret = req.headers.get('x-cron-secret') || (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  return igualSecreto(secret, process.env.CRON_SECRET);
}

export async function POST(req: NextRequest) {
  if (!autorizado(req)) return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
  const body = await req.json().catch(() => ({}));
  try {
    const r = await cargarGuiasAutomaticamente(body?.simular === true);
    console.log(`[cron/guias-obuma] ${r.negociosConGuias}/${r.negocios} negocios con guías · ${r.actualizados.length} con guías nuevas · ${r.sinLicitacion.length} sin licitación · ${r.negociosPendientes} para la próxima · ${r.errores} errores`);
    return NextResponse.json({ success: true, ...r });
  } catch (e) {
    console.error('[cron/guias-obuma] ERROR:', String(e).slice(0, 300));
    return NextResponse.json({ error: 'No se pudieron traer las guías de Obuma.' }, { status: 500 });
  }
}
