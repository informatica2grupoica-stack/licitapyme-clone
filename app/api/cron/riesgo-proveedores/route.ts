// app/api/cron/riesgo-proveedores/route.ts
// Una vez al día: deja al día el Boletín Concursal y, si el SII publicó una nómina nueva, la nómina de empresas (proveedor-riesgo-carga.ts).
// Responde al tiro y sigue trabajando: la carga del SII puede durar más que la espera del scheduler. Si una fuente falla quedan los datos
// anteriores, y la revisión deja de dar verde cuando vencen. La falla sale como error en la corrida siguiente, para que el scheduler avise.
import { NextRequest, NextResponse } from 'next/server';
import { igualSecreto } from '@/app/lib/cron-secret';
import { cargarConcursal, cargarSii } from '@/app/lib/proveedor-riesgo-carga';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

let enCurso = false, errores: string[] = [];

export async function POST(req: NextRequest) {
  const secret = req.headers.get('x-cron-secret') || (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!igualSecreto(secret, process.env.CRON_SECRET)) return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
  if (enCurso) return NextResponse.json({ success: true, enCurso: true });
  const anteriores = errores;
  enCurso = true; errores = [];
  void (async () => {
    for (const cargar of [cargarConcursal, cargarSii]) {
      try { console.log('[riesgo-proveedores]', JSON.stringify(await cargar())); }
      catch (e) { errores.push(String(e).slice(0, 200)); console.error('[riesgo-proveedores]', String(e)); }
    }
    enCurso = false;
  })();
  return anteriores.length ? NextResponse.json({ error: anteriores.join(' ') }, { status: 502 }) : NextResponse.json({ success: true, iniciado: true });
}
