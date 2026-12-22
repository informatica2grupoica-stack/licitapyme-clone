// app/api/cron/obuma-compras/route.ts
// Cron diario: busca en Obuma las compras que mencionan una licitación que ya ofertamos y las
// guarda. Toda la lógica vive en app/lib/obuma-compras.ts — acá solo va la autorización.
//
// POR QUÉ DIARIO Y CORTO (1 página = últimas 1000 compras, 1 consulta): comprasOc.list.json entrega más
// reciente primero, así que una compra nueva siempre aparece en las primeras páginas. No hace
// falta barrer las ~3900 compras del historial todos los días — eso lo hace el backfill inicial
// una sola vez (POST con `paginas` grande).
//
// Protección igual que los demás cron: x-vercel-cron:1 · Bearer <CRON_SECRET> · ?secret= · x-cron-secret.
// GET  → estado (cuántas compras hay guardadas y de cuándo es la última).
// POST → corre la sincronización. Body/query: { paginas?: number } (default 1 = 1000 OC, máximo 50 — el
//        backfill inicial se corrió a mano con 39, que cubre el historial completo a ago-2026).
import { conOrigenObuma } from '@/app/lib/obuma-cupo';
import { igualSecreto } from '@/app/lib/cron-secret';
import { NextRequest, NextResponse } from 'next/server';
import pool from '@/app/lib/db';
import { sincronizarComprasObuma } from '@/app/lib/obuma-compras';
import { sincronizarNegociosDeLicitaciones } from '@/app/lib/compras-oc-obuma';
import { marcarFacturasPagadasDesdeObuma } from '@/app/lib/compras-factura-venta';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

function autorizado(req: NextRequest): boolean {
  if (process.env.VERCEL && req.headers.get('x-vercel-cron') === '1') return true;
  const secret =
    req.headers.get('x-cron-secret') ||
    (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  return igualSecreto(secret, process.env.CRON_SECRET);
}

export async function GET(req: NextRequest) {
  if (!autorizado(req)) return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
  try {
    const [rows] = await pool.query(
      `SELECT COUNT(*) AS total, MAX(updated_at) AS ultima FROM obuma_compras`,
    ) as any[];
    return NextResponse.json({ total: Number(rows[0]?.total || 0), ultima: rows[0]?.ultima || null });
  } catch (e: any) {
    return NextResponse.json({ total: 0, error: e.message });
  }
}

export async function POST(req: NextRequest) {
  if (!autorizado(req)) return NextResponse.json({ error: 'No autorizado' }, { status: 401 });

  const body = await req.json().catch(() => ({}));
  const paginas = Math.min(Math.max(Number(body.paginas ?? req.nextUrl.searchParams.get('paginas')) || 1, 1), 50);

  // `rapido` (cada 5 min): solo OC nuevas o cambiadas; sin notas de crédito ni facturas de venta.
  const rapido = body.rapido === true;
  const t0 = Date.now();
  try {
    const r = await conOrigenObuma('cron', () => sincronizarComprasObuma({ paginas, rapido }));
    // Una OC que cambió en Obuma (anulada, facturada, rehecha) deja al día su negocio de Compras: Comprado/Pendiente, tarea, reparto y margen.
    const negociosSincronizados = await sincronizarNegociosDeLicitaciones(r.codigos).catch(e => { console.warn('[cron/obuma-compras] no se pudo sincronizar Compras:', String(e).slice(0, 150)); return 0; });
    // Facturas de venta que Obuma ya muestra pagadas: se marcan solas en Licitank (no llama a Obuma si no hay facturas por pagar).
    const pagadas = rapido ? { pendientes: 0, marcadas: [] } : await marcarFacturasPagadasDesdeObuma().catch(e => { console.warn('[cron/obuma-compras] no se pudieron marcar facturas pagadas:', String(e).slice(0, 150)); return { pendientes: 0, marcadas: [] as Array<{ negocioId: number; numero: string }> }; });
    if (pagadas.marcadas.length > 0) console.log(`[cron/obuma-compras] ${pagadas.marcadas.length} factura(s) de venta marcadas pagadas: ${pagadas.marcadas.map(m => m.numero).join(', ')}`);
    if (r.nuevasOActualizadas > 0) {
      console.log(`[cron/obuma-compras] ${r.nuevasOActualizadas} compra(s) nueva(s)/actualizada(s) de ${r.candidatas} candidata(s), ${r.vistas} vistas en ${r.paginasBarridas} página(s)`);
    }
    return NextResponse.json({ success: true, ...r, negociosSincronizados, facturasMarcadasPagadas: pagadas.marcadas.length, duracionMs: Date.now() - t0 });
  } catch (e: any) {
    return NextResponse.json({ success: false, error: e.message }, { status: 500 });
  }
}
