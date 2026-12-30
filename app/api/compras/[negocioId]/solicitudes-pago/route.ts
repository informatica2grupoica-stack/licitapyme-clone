// app/api/compras/[negocioId]/solicitudes-pago/route.ts
// «Mandar a pago» (docs/plan-mandar-a-pago.md, etapa 1): GET = solicitudes y saldo por OC (?revisar=folio,folio = además su proveedor);
// POST = mandar una o varias OC; DELETE ?id= = retirar una que nadie ha aprobado. No registra pagos.
import { mensajeSeguro } from '@/app/lib/errores-api';
import { conBitacoraCompras } from '@/app/lib/compras-bitacora';
import { NextRequest, NextResponse } from 'next/server';
import { alcancePagos, sinPagos, soloVePagos } from '@/app/lib/api-auth';
import { obtenerAsignacion } from '@/app/lib/compras';
import { puedeOperarReparto } from '@/app/api/compras/[negocioId]/reparto/route';
import { clienteDeHeader, negocioEsDeMiEmpresa } from '@/app/lib/tenant';
import { subirDocumentoR2 } from '@/app/lib/r2';
import { errorDeArchivoSubido } from '@/app/lib/subidas';
import { parsearMontoCL } from '@/app/lib/numeros';
import { avisarEnRojo } from '@/app/lib/avisos-pago-rojo';
import { anularSolicitud, crearSolicitudes, resumenSolicitudes, revisarParaMandar, type PedidoPago } from '@/app/lib/compras-solicitud-pago';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ negocioId: string }> };

/** `mira`: solo lee. Es lo único que puede un perfil de solo lectura en pagos (`soloVePagos`). */
async function acceso(request: NextRequest, negocioId: string, mira = false) {
  const userId = parseInt(request.headers.get('x-user-id') ?? ''), rol = request.headers.get('x-user-rol'), clienteId = clienteDeHeader(request);
  if (!userId || !clienteId) return { error: NextResponse.json({ error: 'No autenticado' }, { status: 401 }) };
  const id = parseInt(negocioId);
  if (!Number.isFinite(id)) return { error: NextResponse.json({ error: 'negocioId inválido' }, { status: 400 }) };
  const asignacion = await negocioEsDeMiEmpresa(request, id) ? await obtenerAsignacion(id) : null;
  if (!asignacion) return { error: NextResponse.json({ error: 'Compras no está abierto para este negocio.' }, { status: 404 }) };
  if (!(await puedeOperarReparto(userId, rol, asignacion.asignadoA, asignacion.coencargados)))
    return { error: NextResponse.json({ error: 'Sin acceso.' }, { status: 403 }) };
  if (await soloVePagos(userId, rol)) { if (!mira) return { error: NextResponse.json({ error: 'Tu perfil ve los pagos en solo lectura.' }, { status: 403 }) }; }
  else if (await sinPagos(userId)) return { error: NextResponse.json({ error: 'Tu perfil no trabaja con pagos.' }, { status: 403 }) };
  return { id, clienteId, codigo: asignacion.licitacionCodigo, actor: { id: userId, nombre: request.headers.get('x-user-nombre'), admin: rol === 'admin' } };
}

export async function GET(request: NextRequest, { params }: Params) {
  try {
    const folios = request.nextUrl.searchParams.get('revisar')?.split(',').filter(Boolean), a = await acceso(request, (await params).negocioId, !folios?.length);
    if ('error' in a) return a.error;
    if (folios?.length) return NextResponse.json({ success: true, ocs: await revisarParaMandar(a.clienteId, a.id, folios, a.actor.admin) });
    return NextResponse.json({ success: true, ...(await resumenSolicitudes(a.clienteId, a.id)) });
  } catch (error) {
    console.error('[compras/solicitudes-pago][GET]', String(error));
    return NextResponse.json({ error: 'No se pudieron cargar las solicitudes de pago.' }, { status: 500 });
  }
}

const cuentaDe = (c: Record<string, unknown>) => {
  const t = (k: string) => String(c[k] ?? '');
  return { banco: t('banco'), tipo: t('tipo'), numero: t('numero'), titular: t('titular'), rutTitular: t('rutTitular'), correo: t('correo') };
};

async function __POST(request: NextRequest, { params }: Params) {
  try {
    const a = await acceso(request, (await params).negocioId);
    if ('error' in a) return a.error;
    const form = await request.formData();
    let crudos: unknown;
    try { crudos = JSON.parse(String(form.get('pedidos') || '[]')); } catch { crudos = null; }
    if (!Array.isArray(crudos)) return NextResponse.json({ error: 'Los datos del envío no son válidos.' }, { status: 400 });
    const pedidos: PedidoPago[] = crudos.map(p => ({
      ocFolio: String(p?.ocFolio ?? '').trim(), tipo: p?.tipo, monto: parsearMontoCL(p?.monto), razon: String(p?.razon ?? ''), proveedorConfirmado: p?.proveedorConfirmado === true,
      cuenta: p?.cuenta ? cuentaDe(p.cuenta) : null,
    }));
    const archivosDe = (folio: string) => (form.getAll(`archivo:${folio}`) as File[]).filter(f => f && typeof f !== 'string' && f.size > 0);
    for (const p of pedidos) {
      const files = archivosDe(p.ocFolio);
      if (files.length > 10) return NextResponse.json({ error: 'Máximo 10 archivos por orden.' }, { status: 400 });
      for (const f of files) { const e = errorDeArchivoSubido(f); if (e) return NextResponse.json({ error: e }, { status: 400 }); }
    }
    await crearSolicitudes(a.clienteId, a.id, pedidos, folio => Promise.all(archivosDe(folio).map(async f => ({
      url: await subirDocumentoR2(`compras/${a.codigo}/solicitudes-pago`, f.name, Buffer.from(await f.arrayBuffer()), f.type), nombre: f.name,
    }))), a.actor, (await alcancePagos(a.actor.id, request.headers.get('x-user-rol'))) === 'propios');
    void avisarEnRojo(a.clienteId).catch(e => console.error('[solicitudes-pago][rojo]', String(e).slice(0, 200)));   // por detrás: si falla, la tarea programada lo avisa
    return NextResponse.json({ success: true, ...(await resumenSolicitudes(a.clienteId, a.id)) });
  } catch (error: any) {
    console.error('[compras/solicitudes-pago][POST]', String(error));
    return NextResponse.json({ error: mensajeSeguro(error, 'No se pudo mandar a pago.') }, { status: 400 });
  }
}

async function __DELETE(request: NextRequest, { params }: Params) {
  try {
    const a = await acceso(request, (await params).negocioId);
    if ('error' in a) return a.error;
    const id = parseInt(request.nextUrl.searchParams.get('id') || '');
    if (!id) return NextResponse.json({ error: 'Falta la solicitud.' }, { status: 400 });
    await anularSolicitud(a.clienteId, a.id, id, a.actor);
    return NextResponse.json({ success: true, ...(await resumenSolicitudes(a.clienteId, a.id)) });
  } catch (error: any) {
    console.error('[compras/solicitudes-pago][DELETE]', String(error));
    return NextResponse.json({ error: mensajeSeguro(error, 'No se pudo retirar la solicitud.') }, { status: 400 });
  }
}

export const POST = conBitacoraCompras(__POST, 'POST');
export const DELETE = conBitacoraCompras(__DELETE, 'DELETE');
