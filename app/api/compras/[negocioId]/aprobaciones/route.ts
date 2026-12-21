// app/api/compras/[negocioId]/aprobaciones/route.ts
// Compuertas de aprobación (spec §10): Compuerta 1 (compra) y Compuerta 2 (margen), separadas e
// independientes. GET lee el estado de ambas + el margen calculado en vivo. POST propone una
// (encargado). PATCH resuelve una (solo jefe de ventas — §10.2/§10.3: "la aprueba el jefe de ventas").
import { mensajeSeguro } from '@/app/lib/errores-api';
import { conBitacoraCompras } from '@/app/lib/compras-bitacora';
import { NextRequest, NextResponse } from 'next/server';
import { obtenerAsignacion } from '@/app/lib/compras';
import { validacionesPendientesCompra,
  obtenerAprobaciones, calcularMargenPrevisto, calcularPresupuestoCompra, obtenerEscenarioElegido,
  proponerAprobaciones,
  resolverAprobaciones, deshacerAprobacion, retirarAprobacion, type TipoAprobacion, type DecisionAprobacion,
} from '@/app/lib/compras-aprobaciones';
import { puedeOperarCompras, puedeVerCompras } from '@/app/api/compras/[negocioId]/route';
import { permisosCrudosDeUsuario } from '@/app/lib/api-auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ negocioId: string }> };

function getUser(req: NextRequest) {
  const id = req.headers.get('x-user-id');
  const rol = req.headers.get('x-user-rol');
  const nombre = req.headers.get('x-user-nombre');
  return { id: id ? parseInt(id) : null, rol, nombre };
}

// "Ser admin" ya no alcanza solo (pedido explícito, 10-sep-2026 — ver el comentario largo en
// app/api/compras/[negocioId]/route.ts): se lee con `permisosCrudosDeUsuario` para que
// `aprobar_comercial` no se auto-otorgue por ser admin. Las compuertas (y su detalle «Paso B») las resuelven y ven SOLO
// los admin y el jefe de ventas/asesor (`aprobar_comercial`); `compras_todo` en un no-admin ya NO alcanza (pedido explícito, 20-oct-2026).
async function esJefeDeVentas(userId: number, rol: string | null): Promise<boolean> {
  if (rol === 'admin') return true;
  const p = await permisosCrudosDeUsuario(userId);
  return !!p.aprobar_comercial;
}

export async function GET(request: NextRequest, { params }: Params) {
  const { id: userId, rol } = getUser(request);
  if (!userId) return NextResponse.json({ error: 'No autenticado' }, { status: 401 });
  const { negocioId } = await params;
  const id = parseInt(negocioId);
  if (!Number.isFinite(id)) return NextResponse.json({ error: 'negocioId inválido' }, { status: 400 });

  try {
    const asignacion = await obtenerAsignacion(id);
    if (!asignacion) return NextResponse.json({ error: 'Compras no está abierto para este negocio.' }, { status: 404 });
    // GET amplio: RepartoAdminCard (administración) necesita saber si la Compuerta 1 ya se aprobó
    // para decidir si se muestra — proponer/resolver una compuerta sigue siendo del encargado.
    if (!(await puedeVerCompras(userId, rol, asignacion.asignadoA, asignacion.coencargados)))
      return NextResponse.json({ error: 'Sin acceso.' }, { status: 403 });

    const [aprobaciones, margen, presupuesto, escenarioElegido, jefe, validacionesPendientes] = await Promise.all([
      obtenerAprobaciones(id), calcularMargenPrevisto(id), calcularPresupuestoCompra(id), obtenerEscenarioElegido(id), esJefeDeVentas(userId, rol), validacionesPendientesCompra(id),
    ]);
    // Pedido explícito del usuario (11-sep-2026): la Compuerta 1 "Pendiente" mostraba el snapshot
    // CONGELADO al proponerse (spec §10.2), que puede haber quedado viejo si después se eligió otro
    // escenario (§10.5 invalida el estado, pero nunca reescribe ese snapshot). Se manda el escenario
    // elegido EN VIVO aparte para que la pantalla pueda avisar "esto está desactualizado" en vez de
    // mostrar el número viejo como si fuera el vigente.
    return NextResponse.json({
      success: true, ...aprobaciones, margenActual: margen, presupuestoActual: presupuesto, validacionesPendientes,
      escenarioElegidoActual: escenarioElegido ? { tipo: escenarioElegido.tipo, costoTotal: Number(escenarioElegido.costo_total), elegidoPorNombre: escenarioElegido.elegido_por_nombre ?? null, elegidoAt: escenarioElegido.elegido_at ?? null } : null,
      esJefeDeVentas: jefe,
      puedeDeshacer: jefe,
    });
  } catch (error) {
    console.error('[compras/aprobaciones][GET]', String(error));
    return NextResponse.json({ error: 'No se pudieron cargar las aprobaciones.' }, { status: 500 });
  }
}

/** `tipos` (compra y margen juntos) o `tipo` (una sola). Vacío = inválido. */
function leerTipos(body: any): TipoAprobacion[] {
  const t: unknown[] = Array.isArray(body.tipos) ? body.tipos : [body.tipo];
  return t.every(x => x === 'COMPRA' || x === 'MARGEN') ? [...new Set(t as TipoAprobacion[])] : [];
}

async function __POST(request: NextRequest, { params }: Params) {
  const { id: userId, rol, nombre } = getUser(request);
  if (!userId) return NextResponse.json({ error: 'No autenticado' }, { status: 401 });
  const { negocioId } = await params;
  const id = parseInt(negocioId);
  if (!Number.isFinite(id)) return NextResponse.json({ error: 'negocioId inválido' }, { status: 400 });

  try {
    const asignacion = await obtenerAsignacion(id);
    if (!asignacion) return NextResponse.json({ error: 'Compras no está abierto para este negocio.' }, { status: 404 });
    if (!(await puedeOperarCompras(userId, rol, asignacion.asignadoA, asignacion.coencargados)))
      return NextResponse.json({ error: 'Sin acceso.' }, { status: 403 });

    const body = await request.json();
    const tipos = leerTipos(body);
    if (!tipos.length) return NextResponse.json({ error: 'Tipo de compuerta inválido.' }, { status: 400 });
    await proponerAprobaciones(id, tipos, body.motivo || null, userId, nombre, rol === 'admin');

    const aprobaciones = await obtenerAprobaciones(id);
    return NextResponse.json({ success: true, ...aprobaciones });
  } catch (error: any) {
    console.error('[compras/aprobaciones][POST]', String(error));
    return NextResponse.json({ error: mensajeSeguro(error, 'No se pudo proponer la aprobación.') }, { status: 400 });
  }
}

async function __PATCH(request: NextRequest, { params }: Params) {
  const { id: userId, rol, nombre } = getUser(request);
  if (!userId) return NextResponse.json({ error: 'No autenticado' }, { status: 401 });
  const { negocioId } = await params;
  const id = parseInt(negocioId);
  if (!Number.isFinite(id)) return NextResponse.json({ error: 'negocioId inválido' }, { status: 400 });

  try {
    const body = await request.json();
    // Retirar lo enviado (aún pendiente): lo hace el encargado de la compra, no hace falta ser jefe.
    if (body.decision === 'RETIRAR') {
      const asignacion = await obtenerAsignacion(id);
      if (!asignacion) return NextResponse.json({ error: 'Compras no está abierto para este negocio.' }, { status: 404 });
      if (!(await puedeOperarCompras(userId, rol, asignacion.asignadoA, asignacion.coencargados)))
        return NextResponse.json({ error: 'Sin acceso.' }, { status: 403 });
      for (const t of leerTipos(body)) await retirarAprobacion(id, t, userId, nombre);
      const aprobaciones = await obtenerAprobaciones(id);
      return NextResponse.json({ success: true, ...aprobaciones });
    }
    // Deshacer una decisión ya tomada: jefe de ventas / asesor (permisos de aprobación) y cualquier admin (pedido del usuario, 14-oct-2026).
    if (body.decision === 'DESHACER') {
      if (!(await esJefeDeVentas(userId, rol)))
        return NextResponse.json({ error: 'Solo el asesor o un admin pueden deshacer una aprobación.' }, { status: 403 });
      const aDeshacer = leerTipos(body);
      if (!aDeshacer.length) return NextResponse.json({ error: 'Tipo de compuerta inválido.' }, { status: 400 });
      for (const t of aDeshacer) await deshacerAprobacion(id, t, body.comentario || null, userId, nombre);
      const aprobaciones = await obtenerAprobaciones(id);
      return NextResponse.json({ success: true, ...aprobaciones });
    }
    if (!(await esJefeDeVentas(userId, rol)))
      return NextResponse.json({ error: 'Solo el jefe de ventas resuelve las compuertas de aprobación (spec §10.2/§10.3).' }, { status: 403 });

    const tipos = leerTipos(body);
    if (!tipos.length) return NextResponse.json({ error: 'Tipo de compuerta inválido.' }, { status: 400 });
    await resolverAprobaciones(id, tipos, body.decision as DecisionAprobacion, body.comentario || null, userId, nombre);

    const aprobaciones = await obtenerAprobaciones(id);
    return NextResponse.json({ success: true, ...aprobaciones });
  } catch (error: any) {
    console.error('[compras/aprobaciones][PATCH]', String(error));
    return NextResponse.json({ error: mensajeSeguro(error, 'No se pudo resolver la compuerta.') }, { status: 400 });
  }
}

export const POST = conBitacoraCompras(__POST, 'POST');
export const PATCH = conBitacoraCompras(__PATCH, 'PATCH');
