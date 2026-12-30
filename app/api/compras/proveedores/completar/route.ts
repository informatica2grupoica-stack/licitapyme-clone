// app/api/compras/proveedores/completar/route.ts
// GET: qué se le puede completar a cada proveedor. POST: guarda lo que la persona aceptó (solo llena vacíos).
import { NextRequest, NextResponse } from 'next/server';
import { permisosCrudosDeUsuario } from '@/app/lib/api-auth';
import { CLIENTE_ICA, clienteDeHeader } from '@/app/lib/tenant';
import { guardarAceptados, MAX_POR_ENVIO, propuestasDeProveedores } from '@/app/lib/completar-proveedores';
import type { Aceptado, CampoContacto } from '@/app/lib/completar-proveedores-core';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Mismo permiso que editar una ficha de proveedor. `compras_proveedor` todavía no separa por cliente: solo Grupo ICA. */
async function revisar(req: NextRequest): Promise<{ clienteId: number; actor: { id: number; nombre: string | null } } | NextResponse> {
  const id = parseInt(req.headers.get('x-user-id') ?? '', 10), clienteId = clienteDeHeader(req);
  if (!id) return NextResponse.json({ error: 'No autenticado' }, { status: 401 });
  const p = await permisosCrudosDeUsuario(id);
  if (clienteId !== CLIENTE_ICA || !(p.compras_todo || p.compras || p.aprobar_comercial)) return NextResponse.json({ error: 'Sin acceso.' }, { status: 403 });
  return { clienteId, actor: { id, nombre: req.headers.get('x-user-nombre') } };
}

export async function GET(request: NextRequest) {
  try {
    const a = await revisar(request);
    if (a instanceof NextResponse) return a;
    return NextResponse.json({ success: true, ...await propuestasDeProveedores(a.clienteId) });
  } catch (error) {
    console.error('[compras/proveedores/completar][GET]', String(error));
    return NextResponse.json({ error: 'No se pudo buscar lo que falta en las fichas.' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const a = await revisar(request);
    if (a instanceof NextResponse) return a;
    const body = await request.json().catch(() => null);
    const texto = (v: unknown) => typeof v === 'string' && v.trim() ? v : undefined;
    const aceptados: Aceptado[] = (Array.isArray(body?.aceptados) ? body.aceptados as Aceptado[] : []).filter(x => Number.isInteger(x?.id))
      .map(x => ({ id: x.id, numero: texto(x.numero), banco: texto(x.banco), tipo: texto(x.tipo),
        contacto: Object.fromEntries((['correo', 'telefono', 'contactoNombre'] as CampoContacto[]).map(c => [c, texto(x.contacto?.[c])])) }));
    if (!aceptados.length) return NextResponse.json({ error: 'Elige al menos un proveedor.' }, { status: 400 });
    if (aceptados.length > MAX_POR_ENVIO) return NextResponse.json({ error: `Guarda hasta ${MAX_POR_ENVIO} a la vez.` }, { status: 400 });
    const resultado = await guardarAceptados(a.clienteId, aceptados, a.actor);
    return NextResponse.json({ success: true, ...resultado, ...await propuestasDeProveedores(a.clienteId) });
  } catch (error) {
    console.error('[compras/proveedores/completar][POST]', String(error));
    return NextResponse.json({ error: 'No se pudo guardar. Actualiza la página para ver qué quedó.' }, { status: 500 });
  }
}
