// app/api/licitacion-viabilidad-ia/[codigo]/pasos/route.ts
// GET → qué pestañas de la Viabilidad ya vio QUIEN PREGUNTA (barra de avance de «Decidir»). Se marcan con POST /api/actividad.
import { NextRequest, NextResponse } from 'next/server';
import { getAuthedUser, puedeVerLicitacion } from '@/app/lib/api-auth';
import { mensajeSeguro } from '@/app/lib/errores-api';
import { PASOS_VIABILIDAD, seccionDePaso } from '@/app/lib/viabilidad-pasos';
import { seccionesVistas } from '@/app/lib/viabilidad-vista';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest, { params }: { params: Promise<{ codigo: string }> }) {
  const usuario = await getAuthedUser(request);
  if (!usuario) return NextResponse.json({ error: 'No autenticado' }, { status: 401 });
  const codigo = decodeURIComponent((await params).codigo);
  if (!(await puedeVerLicitacion(request, codigo))) return NextResponse.json({ error: 'Sin acceso a esta licitación' }, { status: 403 });
  try {
    const vistas = new Set(await seccionesVistas(usuario.id, codigo));
    return NextResponse.json({ vistos: PASOS_VIABILIDAD.filter(p => vistas.has(seccionDePaso(p.id))).map(p => p.id) });
  } catch (e) {
    return NextResponse.json({ error: mensajeSeguro(e, 'No se pudo leer el avance.') }, { status: 500 });
  }
}
