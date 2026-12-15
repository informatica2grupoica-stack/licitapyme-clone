// app/api/compras/banco/bancoestado/aviso/route.ts
// POST público: la extensión de Chrome avisa por qué no pudo trabajar (docs/memoria/bancos.md, 2026-12-15). Es público a propósito: el caso más
// importante es «Licitank no te reconoce en este Chrome», donde no hay sesión. Defensas: cabecera propia, solo texto corto de campos fijos,
// tope por IP por hora y tope global por día. Si trae sesión se guarda con su empresa; si no, queda sin empresa (la ve solo quien administra la plataforma).
import { NextRequest, NextResponse } from 'next/server';
import { getSessionFromRequest } from '@/app/lib/auth-edge';
import { permitido } from '@/app/lib/api-auth';
import { ipDeRequest } from '@/app/lib/login-rate-limit';
import { clienteActual } from '@/app/lib/medidor-cliente';
import { limpiarAviso, guardarAviso } from '@/app/lib/banco-extension-avisos';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  try {
    if (request.headers.get('x-licitank-extension') !== '1') return NextResponse.json({ error: 'Pedido no reconocido.' }, { status: 400 });
    if (!await permitido(`bea:${ipDeRequest(request)}`, 20, 3600)) return NextResponse.json({ error: 'Demasiados avisos.' }, { status: 429 });
    const aviso = limpiarAviso(await request.json().catch(() => null));
    if (!aviso) return NextResponse.json({ error: 'Aviso incompleto.' }, { status: 400 });
    const sesion = await getSessionFromRequest(request).catch(() => null);
    const cliente = sesion ? await clienteActual(sesion.id).catch(() => null) : null;
    await guardarAviso(aviso, cliente, sesion?.id ?? null);
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('[compras/banco/bancoestado/aviso]', String((error as Error)?.message ?? error).slice(0, 200));
    return NextResponse.json({ error: 'No se pudo guardar el aviso.' }, { status: 500 });
  }
}
