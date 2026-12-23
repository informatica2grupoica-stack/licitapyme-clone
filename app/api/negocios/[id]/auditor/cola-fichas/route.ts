// app/api/negocios/[id]/auditor/cola-fichas/route.ts
// Cola de fichas técnicas del Auditor (migration-230). Mismo acceso que el resto del Auditor (contextoAuditor: sesión, permiso,
// negocio de la empresa de quien pide y asignación). El cliente sale del negocio, nunca del navegador.
//   GET  → avance de la cola de ESTE negocio (barra + lo que no terminó bien).
//   POST → { items: [{ url, nombre }] } las fichas ya subidas a Documentos › Fichas técnicas: las pone en cola y arranca el procesador.
import { NextRequest, NextResponse } from 'next/server';
import { mensajeSeguro } from '@/app/lib/errores-api';
import { contextoAuditor } from '@/app/lib/auditor-acceso';
import { auditorCongelado } from '@/app/lib/congelamiento';
import { encolarFichas, estadoCola, arrancarColaFichas } from '@/app/lib/auditor-cola-fichas';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string }> };

export async function GET(request: NextRequest, { params }: Params) {
  const c = await contextoAuditor(request, params);
  if (c instanceof NextResponse) return c;
  try {
    return NextResponse.json({ success: true, ...(await estadoCola(c.negocio.id)) });
  } catch (e) {
    console.error('[auditor/cola-fichas][GET]', String(e));
    return NextResponse.json({ error: mensajeSeguro(e, 'No se pudo leer el avance de las fichas.') }, { status: 500 });
  }
}

export async function POST(request: NextRequest, { params }: Params) {
  const c = await contextoAuditor(request, params);
  if (c instanceof NextResponse) return c;
  try {
    const congelado = await auditorCongelado(c.negocio, request.headers.get('x-user-rol'));
    if (congelado) return NextResponse.json({ error: congelado }, { status: 409 });
    const body = await request.json().catch(() => ({}));
    const items = Array.isArray(body.items) ? body.items.filter((x: any) => x && typeof x.url === 'string' && x.url) : [];
    if (!items.length) return NextResponse.json({ error: 'No hay fichas para revisar.' }, { status: 400 });
    const r = await encolarFichas(c.negocio, c.actor, items);
    if (r.encoladas > 0) arrancarColaFichas();
    return NextResponse.json({ success: true, ...r, ...(await estadoCola(c.negocio.id)) });
  } catch (e) {
    console.error('[auditor/cola-fichas][POST]', String(e));
    return NextResponse.json({ error: mensajeSeguro(e, 'No se pudieron poner las fichas en cola.') }, { status: 500 });
  }
}
