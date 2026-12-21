// app/api/cron/auditor-cola-fichas/route.ts — mueve la cola de fichas técnicas del Auditor (migration-230).
// La llama el scheduler cada 2 min: retoma lo que quedó a medias si la app se reinició o se cerró la pestaña. Cada pasada toma trabajo
// nuevo hasta ~3 min y deja el avance guardado en la base. Responde { pendientes } para que el scheduler sepa si hay que dar otra pasada.
// Protección igual que los demás cron: Bearer <CRON_SECRET> · x-cron-secret.
import { igualSecreto } from '@/app/lib/cron-secret';
import { NextRequest, NextResponse } from 'next/server';
import { procesarColaFichas } from '@/app/lib/auditor-cola-fichas';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

function autorizado(req: NextRequest): boolean {
  const secret = req.headers.get('x-cron-secret') || (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  return igualSecreto(secret, process.env.CRON_SECRET);
}

export async function POST(req: NextRequest) {
  if (!autorizado(req)) return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
  const r = await procesarColaFichas();
  return NextResponse.json({ success: true, ...r, completado: r.pendientes === 0 });
}
