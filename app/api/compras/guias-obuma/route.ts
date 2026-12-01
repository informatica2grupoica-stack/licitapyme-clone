// app/api/compras/guias-obuma/route.ts
// «Guías sin licitación»: GET = lo que dejó la última revisión automática + negocios que pueden recibir guías (no consulta Obuma).
// POST {folio, accion: 'asignar', negocioId} = la guía queda en ese negocio · {folio, accion: 'descartar'} = no es de ninguna licitación.
// Mismo círculo de acceso que Notas de venta; solo la empresa-cliente con cuenta de Obuma (el cliente sale de la sesión).
import { NextRequest, NextResponse } from 'next/server';
import { permisosDeUsuario } from '@/app/lib/api-auth';
import { clienteDeHeader } from '@/app/lib/tenant';
import { ajustarGuia, guiasPropiasDelNegocio, sumarGuiasAlNegocio, CLIENTE_CON_OBUMA } from '@/app/lib/compras-guia-despacho-obuma';
import { bandejaDeGuias, negociosQueRecibenGuias } from '@/app/lib/compras-guias-auto';
import { mensajeSeguro } from '@/app/lib/errores-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function acceso(request: NextRequest, escribe: boolean) {
  const userId = request.headers.get('x-user-id') ? parseInt(request.headers.get('x-user-id')!) : null;
  const rol = request.headers.get('x-user-rol');
  if (!userId) return { error: NextResponse.json({ error: 'No autenticado' }, { status: 401 }) };
  if (clienteDeHeader(request) !== CLIENTE_CON_OBUMA) return { error: NextResponse.json({ error: 'Sin acceso.' }, { status: 403 }) };
  if (rol !== 'admin') {
    const p = await permisosDeUsuario(userId, rol);
    const puede = escribe ? p.compras || p.aprobar_comercial : p.compras || p.aprobar_comercial || p.compras_ver || p.compras_auditor;
    if (!puede) return { error: NextResponse.json({ error: 'Sin acceso.' }, { status: 403 }) };
  }
  return { userId };
}

export async function GET(request: NextRequest) {
  try {
    const a = await acceso(request, false);
    if ('error' in a) return a.error;
    const [bandeja, negocios] = await Promise.all([bandejaDeGuias(), negociosQueRecibenGuias()]);
    return NextResponse.json({ success: true, ...bandeja, negocios });
  } catch (error) {
    console.error('[compras/guias-obuma][GET]', String(error));
    return NextResponse.json({ error: mensajeSeguro(error, 'No se pudieron cargar las guías.') }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const a = await acceso(request, true);
    if ('error' in a) return a.error;
    const body = await request.json().catch(() => ({}));
    const folio = String(body?.folio || '').trim();
    const { guias } = await bandejaDeGuias();
    if (!guias.some(g => g.folio === folio)) return NextResponse.json({ error: 'Esa guía ya no está en la bandeja. Actualiza la página.' }, { status: 404 });
    if (body?.accion === 'descartar') {
      await ajustarGuia(folio, 0, 'EXCLUIDA', a.userId);
      return NextResponse.json({ success: true });
    }
    if (body?.accion !== 'asignar') return NextResponse.json({ error: 'Acción no válida.' }, { status: 400 });
    const destino = (await negociosQueRecibenGuias()).find(n => n.negocioId === Number(body?.negocioId));
    if (!destino) return NextResponse.json({ error: 'Ese negocio no puede recibir guías.' }, { status: 404 });
    await ajustarGuia(folio, destino.negocioId, 'ASIGNADA', a.userId);
    // Se trae al tiro para que aparezca en el negocio; si Obuma falla, la asignación queda y entra en la próxima revisión.
    const traida = await guiasPropiasDelNegocio(destino.negocioId)
      .then(propias => sumarGuiasAlNegocio(destino.negocioId, propias, { quedan: 15 }))
      .then(() => true)
      .catch(e => { console.warn('[compras/guias-obuma] asignada pero no traída:', String(e).slice(0, 200)); return false; });
    return NextResponse.json({ success: true, traida });
  } catch (error) {
    console.error('[compras/guias-obuma][POST]', String(error));
    return NextResponse.json({ error: mensajeSeguro(error, 'No se pudo guardar el cambio.') }, { status: 500 });
  }
}
