// app/api/radar/observados/route.ts
// Compradores observados de cada empresa (los usa la app móvil): TODO lo que publican entra al radar. Solo admin; la empresa sale de la sesión.
//   GET              → lista de la empresa  (+ ?buscar=texto → organismos de Mercado Público que coinciden)
//   POST {codigo,nombre} → observar
//   DELETE ?codigo=  → dejar de observar (lo ya capturado se queda en «Observadas»)
import { NextRequest, NextResponse } from 'next/server';
import pool from '@/app/lib/db';
import { getAuthedUser } from '@/app/lib/api-auth';
import { mensajeSeguro } from '@/app/lib/errores-api';
import { getMercadoPublicoClient } from '@/app/lib/mercado-publico';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_OBSERVADOS = 25; // cada organismo es una consulta más en la captura del radar
const sinTildes = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

async function admin(req: NextRequest) {
  const u = await getAuthedUser(req);
  if (!u?.clienteId) return { r: NextResponse.json({ error: 'No autenticado' }, { status: 401 }) };
  if (u.rol !== 'admin') return { r: NextResponse.json({ error: 'Solo administradores' }, { status: 403 }) };
  return { u };
}

export async function GET(req: NextRequest) {
  const a = await admin(req);
  if (a.r) return a.r;
  try {
    const [rows] = await pool.query(
      `SELECT codigo_organismo AS codigo, nombre FROM organismos_observados WHERE cliente_id = ? AND activo = 1 ORDER BY nombre`, [a.u.clienteId]);
    const texto = sinTildes((req.nextUrl.searchParams.get('buscar') || '').trim());
    let resultados: Array<{ codigo: string; nombre: string }> | undefined;
    if (texto.length >= 3) {
      const palabras = texto.split(/\s+/);
      resultados = (await getMercadoPublicoClient().listarCompradores())
        .filter(c => { const n = sinTildes(c.nombre); return palabras.every(p => n.includes(p)); }).slice(0, 30);
    }
    return NextResponse.json({ success: true, observados: rows, resultados, max: MAX_OBSERVADOS });
  } catch (e) {
    return NextResponse.json({ error: mensajeSeguro(e, 'No se pudieron cargar los organismos.') }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const a = await admin(req);
  if (a.r) return a.r;
  const b = await req.json().catch(() => ({}));
  const codigo = String(b.codigo ?? '').trim();
  const nombre = String(b.nombre ?? '').trim().slice(0, 120);
  if (!/^\d{1,20}$/.test(codigo) || !nombre) return NextResponse.json({ error: 'Organismo no válido' }, { status: 400 });
  try {
    const [[n]] = await pool.query(
      `SELECT COUNT(*) AS n FROM organismos_observados WHERE cliente_id = ? AND activo = 1 AND codigo_organismo <> ?`, [a.u.clienteId, codigo]) as any;
    if (Number(n.n) >= MAX_OBSERVADOS) return NextResponse.json({ error: `Máximo ${MAX_OBSERVADOS} organismos observados.` }, { status: 400 });
    await pool.query(
      `INSERT INTO organismos_observados (cliente_id, codigo_organismo, nombre, activo) VALUES (?, ?, ?, 1)
       ON DUPLICATE KEY UPDATE activo = 1, nombre = VALUES(nombre)`, [a.u.clienteId, codigo, nombre]);
    return NextResponse.json({ success: true });
  } catch (e) {
    return NextResponse.json({ error: mensajeSeguro(e, 'No se pudo guardar.') }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  const a = await admin(req);
  if (a.r) return a.r;
  try {
    await pool.query(`UPDATE organismos_observados SET activo = 0 WHERE cliente_id = ? AND codigo_organismo = ?`,
      [a.u.clienteId, req.nextUrl.searchParams.get('codigo') || '']);
    return NextResponse.json({ success: true });
  } catch (e) {
    return NextResponse.json({ error: mensajeSeguro(e, 'No se pudo quitar.') }, { status: 500 });
  }
}
