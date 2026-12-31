// app/api/compras/pagos-por-hacer/route.ts
// «Pagos por hacer»: GET = lo mandado a pago en todas las licitaciones (?contar=1 = solo cuántos esperan revisión; ?cuenta=id = la cuenta que trae una cotización de ese proveedor); POST (formulario) accion = banco | elegirCuenta | cuenta | completar | confirmada | verificar | autorizar | robot | revisarBanco | leerAlAbrir | previas | subir | revisado | duda | liberar | registrar | devolver | pagado.
// Administradores y `compras_pagar`: los pagos de todos. `compras_pagar_propios`: solo los que esa persona mandó, sin rechazar ni registrar a mano. `compras_pagos_ver`: ve los de todos y no puede hacer nada (el POST lo rechaza). No paga: el administrador realiza el pago en su banco (robot = lo deja en Security esperando aprobación).
import { NextRequest, NextResponse } from 'next/server';
import { mensajeSeguro } from '@/app/lib/errores-api';
import { alcancePagos, soloVePagos } from '@/app/lib/api-auth';
import { clienteDeHeader } from '@/app/lib/tenant';
import { subirDocumentoR2 } from '@/app/lib/r2';
import { errorDeArchivoSubido } from '@/app/lib/subidas';
import { parsearMontoCL } from '@/app/lib/numeros';
import { leerAlAbrir, revisarSecurity, revisionSecurity, subirConRobot } from '@/app/lib/compras-robot-security';
import { aclararDuda, completarDatosDePago, contarPorRevisar, cuentaPropuestaDe, decidirPrevias, devolver, elegirBanco, elegirCuenta, guardarCuenta, liberar, autorizar, confirmarLlamada, marcarVerificado, listarPorHacer, marcarPagado, paraActor, exigirPropios, registrarDelBanco, declararRevisado, sinFuentes, subirAlBanco } from '@/app/lib/compras-pagos-por-hacer';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 120;

async function acceso(request: NextRequest) {
  const userId = parseInt(request.headers.get('x-user-id') ?? '', 10), clienteId = clienteDeHeader(request);
  if (!userId || !clienteId) return { error: NextResponse.json({ error: 'No autenticado' }, { status: 401 }) };
  const rol = request.headers.get('x-user-rol'), alcance = await alcancePagos(userId, rol), soloVer = !alcance && await soloVePagos(userId, rol);
  if (!alcance && !soloVer)
    return { error: NextResponse.json({ error: 'No tienes permiso para ver los pagos por hacer. Pídeselo a un administrador.' }, { status: 403 }) };
  const admin = rol === 'admin', actor = { id: userId, nombre: request.headers.get('x-user-nombre'), propios: alcance === 'propios' };
  // De dónde sale cada dato del proveedor lo ven solo los administradores.
  const lista = async () => { const pagos = paraActor(await listarPorHacer(clienteId, actor), userId); return admin ? pagos : sinFuentes(pagos); };
  return { clienteId, admin, soloVer, lista, actor };
}

export async function GET(request: NextRequest) {
  try {
    const a = await acceso(request);
    if ('error' in a) return a.error;
    if (request.nextUrl.searchParams.get('contar')) return NextResponse.json({ success: true, porRevisar: await contarPorRevisar(a.clienteId, a.actor) });
    const cuenta = Number(request.nextUrl.searchParams.get('cuenta'));
    if (cuenta > 0) await exigirPropios(a.clienteId, [cuenta], a.actor);
    if (cuenta > 0) return NextResponse.json({ success: true, propuesta: await cuentaPropuestaDe(a.clienteId, cuenta) });
    const pagos = await a.lista(), r = revisionSecurity(a.clienteId);
    return NextResponse.json({ success: true, pagos, revision: r && { ...r, previas: r.previas?.filter(x => pagos.some(p => p.id === x.id)) } });
  } catch (error) {
    console.error('[compras/pagos-por-hacer][GET]', String(error).slice(0, 300));
    return NextResponse.json({ error: 'No se pudieron cargar los pagos por hacer.' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const a = await acceso(request);
    if ('error' in a) return a.error;
    if (a.soloVer) return NextResponse.json({ error: 'Tu perfil ve los pagos en solo lectura.' }, { status: 403 });
    const form = await request.formData();
    const ids = [...new Set(String(form.get('ids') ?? '').split(',').map(Number).filter(n => Number.isInteger(n) && n > 0))].slice(0, 100);
    const texto = String(form.get('texto') ?? '');
    const files = (form.getAll('archivo') as File[]).filter(f => f && typeof f !== 'string' && f.size > 0);
    if (files.length > 10) return NextResponse.json({ error: 'Máximo 10 archivos.' }, { status: 400 });
    for (const f of files) { const e = errorDeArchivoSubido(f); if (e) return NextResponse.json({ error: e }, { status: 400 }); }
    const subir = () => Promise.all(files.map(async f => ({ url: await subirDocumentoR2(`compras/pagos-por-hacer/${a.clienteId}`, f.name, Buffer.from(await f.arrayBuffer()), f.type), nombre: f.name })));
    const accion = form.get('accion');
    if (a.actor.propios && (accion === 'devolver' || accion === 'pagado')) return NextResponse.json({ error: 'Eso lo hace un administrador.' }, { status: 403 });
    await exigirPropios(a.clienteId, ids, a.actor);
    if (accion === 'banco') await elegirBanco(a.clienteId, ids, form.get('banco'), a.actor);
    else if (accion === 'elegirCuenta') await elegirCuenta(a.clienteId, ids[0] ?? 0, String(form.get('numero') ?? ''), a.actor);
    else if (accion === 'cuenta') {
      const c = (k: string) => String(form.get(k) ?? '');
      await guardarCuenta(a.clienteId, ids[0] ?? 0, { banco: c('banco'), tipo: c('tipo'), numero: c('numero'), titular: c('titular'), rutTitular: c('rutTitular'), correo: c('correo') }, a.actor);
    } else if (accion === 'completar') await completarDatosDePago(a.clienteId, ids[0] ?? 0, { banco: String(form.get('banco') ?? ''), tipo: String(form.get('tipo') ?? ''), correo: String(form.get('correo') ?? '') }, String(form.get('visto') ?? ''), a.actor);
    else if (accion === 'confirmada') await confirmarLlamada(a.clienteId, ids[0] ?? 0, texto, String(form.get('visto') ?? ''), a.actor);
    else if (accion === 'verificar') await marcarVerificado(a.clienteId, ids[0] ?? 0, String(form.get('avisos') ?? '').split(','), a.actor);
    else if (accion === 'autorizar') {
      if (!a.admin) return NextResponse.json({ error: 'Solo un administrador puede autorizarlo.' }, { status: 403 });
      await autorizar(a.clienteId, ids[0] ?? 0, texto, a.actor);
    }
    else if (accion === 'robot') await subirConRobot(a.clienteId, ids[0] ?? 0, parsearMontoCL(String(form.get('monto') ?? '')), String(form.get('correo') ?? ''), a.actor);   // sigue en segundo plano
    else if (accion === 'revisarBanco') await revisarSecurity(a.clienteId, a.actor);
    else if (accion === 'leerAlAbrir') await leerAlAbrir(a.clienteId, a.actor);
    else if (accion === 'previas') await decidirPrevias(a.clienteId, ids[0] ?? 0, form.get('son'), String(form.get('visto') ?? '').split(',').filter(Boolean), a.actor, String(form.get('usar') ?? ''));
    else if (accion === 'subir') await subirAlBanco(a.clienteId, ids, texto, subir, files.length > 0, a.actor);
    else if (accion === 'revisado') await declararRevisado(a.clienteId, ids[0] ?? 0, a.actor);
    else if (accion === 'duda') await aclararDuda(a.clienteId, ids[0] ?? 0, String(form.get('visto') ?? ''), a.actor);
    else if (accion === 'liberar') await liberar(a.clienteId, ids[0] ?? 0, a.actor);
    else if (accion === 'registrar') await registrarDelBanco(a.clienteId, ids[0] ?? 0, a.actor);
    else if (accion === 'devolver') await devolver(a.clienteId, ids, texto, a.actor);
    else if (accion === 'pagado') await marcarPagado(a.clienteId, ids[0] ?? 0, { monto: parsearMontoCL(String(form.get('monto') ?? '')), fecha: String(form.get('fecha') ?? ''), texto }, subir, files.length > 0, a.actor);
    else return NextResponse.json({ error: 'Acción desconocida.' }, { status: 400 });
    return NextResponse.json({ success: true, pagos: await a.lista() });
  } catch (error: any) {
    console.error('[compras/pagos-por-hacer][POST]', String(error).slice(0, 300));
    return NextResponse.json({ error: mensajeSeguro(error, 'No se pudo guardar.') }, { status: 400 });
  }
}
