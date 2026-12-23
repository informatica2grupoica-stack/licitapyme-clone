// app/api/admin/gasto-ia/saldos/route.ts
// GET — saldo que queda en cada cuenta de IA y para cuántos días alcanza al ritmo de los últimos 7 días. Permiso soporte_tecnico.
// Multiempresa: las cuentas de IA son de la plataforma (Grupo ICA), así que otra empresa no ve estos saldos.
import { NextRequest, NextResponse } from 'next/server';
import pool from '@/app/lib/db';
import { tienePermiso } from '@/app/lib/api-auth';
import { CLIENTE_ICA, clienteDeHeader } from '@/app/lib/tenant';
import { ahoraChileSQL } from '@/app/lib/tz';
import { saldosDeIA } from '@/app/lib/ia-saldos-proveedor';

export async function GET(req: NextRequest) {
  if (!(await tienePermiso(req, 'soporte_tecnico'))) return NextResponse.json({ error: 'Sin permisos de administrador' }, { status: 403 });
  if (clienteDeHeader(req) !== CLIENTE_ICA) return NextResponse.json({ success: true, saldos: [] });
  try {
    // El gasto de todas las empresas: la cuenta es una sola.
    const [saldos, [gasto]] = await Promise.all([
      saldosDeIA(),
      pool.query(`SELECT proveedor, SUM(costo_usd) / 7 por_dia FROM ia_uso WHERE created_at >= DATE_SUB(?, INTERVAL 7 DAY) GROUP BY proveedor`, [ahoraChileSQL()]) as any,
    ]);
    const porDia = new Map((gasto as any[]).map(g => [String(g.proveedor), Number(g.por_dia)]));
    return NextResponse.json({ success: true, saldos: saldos.map(s => ({ ...s, porDiaUSD: porDia.get(s.proveedor) ?? 0 })) });
  } catch (e) {
    console.error('[gasto-ia][saldos]', String(e).slice(0, 200));
    return NextResponse.json({ error: 'No se pudieron consultar los saldos.' }, { status: 500 });
  }
}
