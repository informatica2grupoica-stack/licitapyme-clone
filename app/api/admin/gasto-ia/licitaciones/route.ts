// app/api/admin/gasto-ia/licitaciones/route.ts
// GET — catastro: cuánto costó en IA cada licitación, desde que existe el registro (06-oct-2026) y separado por módulo.
// ?codigo=… → solo esa (botón «IA» de la barra del negocio). Permiso soporte_tecnico, igual que el resto de Gasto de IA.
// Multiempresa: solo el gasto de la empresa de quien consulta (dos empresas pueden trabajar la misma licitación).
import { NextRequest, NextResponse } from 'next/server';
import pool from '@/app/lib/db';
import { tienePermiso } from '@/app/lib/api-auth';
import { clienteDeHeader } from '@/app/lib/tenant';
import { obtenerTipoCambio } from '@/app/lib/tipo-cambio';

const num = (x: unknown) => Number(x ?? 0);

export async function GET(req: NextRequest) {
  if (!(await tienePermiso(req, 'soporte_tecnico'))) return NextResponse.json({ error: 'Sin permisos de administrador' }, { status: 403 });
  const clienteId = clienteDeHeader(req);
  if (!clienteId) return NextResponse.json({ error: 'No autenticado' }, { status: 401 });
  const codigo = req.nextUrl.searchParams.get('codigo');
  try {
    const [gasto] = await pool.query(
      `SELECT licitacion_codigo codigo, SUBSTRING_INDEX(modulo, '.', 1) modulo, COUNT(*) llamadas, SUM(costo_usd) costo,
              DATE_FORMAT(MIN(created_at), '%Y-%m-%d') primera, DATE_FORMAT(MAX(created_at), '%Y-%m-%d') ultima
         FROM ia_uso WHERE cliente_id = ? AND ${codigo ? 'licitacion_codigo = ?' : 'licitacion_codigo IS NOT NULL'}
        GROUP BY licitacion_codigo, SUBSTRING_INDEX(modulo, '.', 1)`, codigo ? [clienteId, codigo] : [clienteId]) as any;

    // Último día en que la mayor parte del Auditor y Compras quedó sin licitación: lo trabajado hasta ese día muestra de menos.
    const [[inc]] = await pool.query(
      `SELECT DATE_FORMAT(MAX(dia), '%Y-%m-%d') hasta FROM (
         SELECT DATE(created_at) dia FROM ia_uso
          WHERE cliente_id = ? AND (modulo LIKE 'auditor%' OR modulo LIKE 'compras%')
          GROUP BY DATE(created_at) HAVING SUM(IF(licitacion_codigo IS NULL, costo_usd, 0)) > SUM(costo_usd) / 2) d`, [clienteId]) as any;
    const incompletoHasta: string | null = inc?.hasta ?? null;

    // Un código puede tener más de un negocio (uno quitado y vuelto a asignar): manda el activo más nuevo.
    const [negocios] = await pool.query(
      `SELECT id, licitacion_codigo codigo, licitacion_nombre nombre, licitacion_organismo organismo, estado_pipeline estado
         FROM negocios WHERE cliente_id = ? AND ${codigo ? 'licitacion_codigo = ?' : 'licitacion_codigo IN (SELECT licitacion_codigo FROM ia_uso WHERE cliente_id = ?)'}
        ORDER BY activo, id`, [clienteId, codigo ?? clienteId]) as any;
    const negocioDe = new Map((negocios as any[]).map(n => [n.codigo, n]));

    const porCodigo = new Map<string, any>();
    for (const g of gasto as any[]) {
      const f = porCodigo.get(g.codigo) ?? { codigo: g.codigo, costo: 0, llamadas: 0, modulos: {}, primera: g.primera, ultima: g.ultima };
      f.costo += num(g.costo); f.llamadas += num(g.llamadas); f.modulos[g.modulo] = num(g.costo);
      if (g.primera < f.primera) f.primera = g.primera;
      if (g.ultima > f.ultima) f.ultima = g.ultima;
      porCodigo.set(g.codigo, f);
    }
    const licitaciones = [...porCodigo.values()].map(f => {
      const n = negocioDe.get(f.codigo);
      return { ...f, negocio_id: n?.id ?? null, nombre: n?.nombre ?? null, organismo: n?.organismo ?? null, estado: n?.estado ?? null,
        incompleta: !!incompletoHasta && f.primera <= incompletoHasta };
    }).sort((a, b) => b.costo - a.costo);

    const [[sin]] = await pool.query(
      `SELECT COALESCE(SUM(costo_usd), 0) total, COALESCE(SUM(IF(licitacion_codigo IS NULL, costo_usd, 0)), 0) sin_licitacion FROM ia_uso WHERE cliente_id = ?`, [clienteId]) as any;
    const dolar = await obtenerTipoCambio('USD').catch(() => null);

    return NextResponse.json({ success: true, licitaciones, incompleto_hasta: incompletoHasta,
      total: num(sin.total), sin_licitacion: num(sin.sin_licitacion), dolar: dolar?.valor ?? null });
  } catch (e) {
    return NextResponse.json({ error: String((e as Error)?.message ?? e) }, { status: 500 });
  }
}
