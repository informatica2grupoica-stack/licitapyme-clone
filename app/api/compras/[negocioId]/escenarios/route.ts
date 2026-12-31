// app/api/compras/[negocioId]/escenarios/route.ts
// Cuadro comparativo + espacio de negociación + los 4 escenarios de compra (spec §8.7-§8.10).
// GET calcula y devuelve todo (recalcula los escenarios cada vez: son baratos, aritmética pura).
// PATCH elige uno (§8.10.4 — justificación obligatoria si no es "Más rápido").
import { mensajeSeguro } from '@/app/lib/errores-api';
import { conBitacoraCompras } from '@/app/lib/compras-bitacora';
import { NextRequest, NextResponse } from 'next/server';
import { obtenerAsignacion } from '@/app/lib/compras';
import { cuadroComparativo, detectarEspacioNegociacion, calcularEscenarios, elegirEscenario, escenarioElegidoTipo, enumerarCombinaciones, elegirCombinacion, combinacionElegidaClave, evaluarSeleccion, elegirSeleccion, seleccionDesdeClave, type TipoEscenario } from '@/app/lib/compras-auditor';
import { productosYaEnOtraOc } from '@/app/lib/compras-oc-obuma';
import { textoOtraOc } from '@/app/lib/compras-en-otra-oc-core';
import { puedeOperarPreAprobacion, puedeVerPreAprobacion } from '@/app/api/compras/[negocioId]/route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ negocioId: string }> };

function getUser(req: NextRequest) {
  const id = req.headers.get('x-user-id');
  const rol = req.headers.get('x-user-rol');
  const nombre = req.headers.get('x-user-nombre');
  return { id: id ? parseInt(id) : null, rol, nombre };
}

/** Avisos (no bloquean) de productos de la compra que ya van en una OC de otro proveedor. */
async function avisosOtraOc(negocioId: number, comb: { items: Array<{ productoId: number; descripcion: string; proveedor: string }> } | null | undefined): Promise<string[]> {
  if (!comb) return [];
  const otras = await productosYaEnOtraOc(negocioId, comb.items).catch(e => { console.warn('[compras/escenarios] aviso de otra OC:', String(e).slice(0, 150)); return new Map(); });
  return comb.items.filter(i => otras.has(i.productoId)).map(i => `«${i.descripcion.split(' - ')[0].slice(0, 70)}», elegido con ${i.proveedor}. ${textoOtraOc(otras.get(i.productoId)!)}`);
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
    if (!(await puedeVerPreAprobacion(userId, rol, asignacion.asignadoA, asignacion.coencargados)))
      return NextResponse.json({ error: 'Sin acceso.' }, { status: 403 });

    // La compra elegida hoy, armada de nuevo con los precios de ahora (para mostrarla y avisar si dejó de valer). Arranca apenas se sabe
    // cuál es, a la par del resto (antes esperaba a que terminara todo: ~1,8 s más en la 1191, 22-oct-2026).
    const claveP = combinacionElegidaClave(id);
    const [cuadro, negociacion, escenarios, elegido, combinaciones, claveElegida, elegidaEv] = await Promise.all([
      cuadroComparativo(id), detectarEspacioNegociacion(id), calcularEscenarios(id), escenarioElegidoTipo(id), enumerarCombinaciones(id), claveP,
      claveP.then(c => c ? evaluarSeleccion(id, seleccionDesdeClave(c)).catch(() => null) : null),
    ]);
    return NextResponse.json({ success: true, cuadro, negociacion, escenarios, elegidoTipo: elegido?.tipo ?? null, elegidoCostoGuardado: elegido?.costoTotal ?? null, combinaciones, combinacionElegidaClave: claveElegida,
      elegida: elegidaEv?.combinacion ?? null, yaEnOtraOc: await avisosOtraOc(id, elegidaEv?.combinacion), sinProveedor: (elegidaEv ? [...elegidaEv.faltan, ...elegidaEv.sinOferta] : []).map(f => f.descripcion.slice(0, 70)) });
  } catch (error) {
    console.error('[compras/escenarios][GET]', String(error));
    return NextResponse.json({ error: 'No se pudieron calcular los escenarios.' }, { status: 500 });
  }
}

/** Seleccion {productoId: cotizacionId} que viaja como JSON (las llaves llegan como texto). */
function leerSeleccion(raw: unknown): Record<number, number> {
  const out: Record<number, number> = {};
  if (raw && typeof raw === 'object') for (const [k, v] of Object.entries(raw as Record<string, unknown>)) { const p = Number(k), c = Number(v); if (Number.isInteger(p) && Number.isInteger(c)) out[p] = c; }
  return out;
}

// POST {seleccion} — arma la compra que se va eligiendo en la matriz y devuelve su costo, plazo, viajes y avisos (sin guardar nada).
// Va SIN bitácora: solo calcula. Con ella, cada «Calculando…» quedaba como «Eligió el escenario» y avisaba a los otros encargados.
export async function POST(request: NextRequest, { params }: Params) {
  const { id: userId, rol } = getUser(request);
  if (!userId) return NextResponse.json({ error: 'No autenticado' }, { status: 401 });
  const { negocioId } = await params;
  const id = parseInt(negocioId);
  if (!Number.isFinite(id)) return NextResponse.json({ error: 'negocioId inválido' }, { status: 400 });
  try {
    const asignacion = await obtenerAsignacion(id);
    if (!asignacion) return NextResponse.json({ error: 'Compras no está abierto para este negocio.' }, { status: 404 });
    if (!(await puedeOperarPreAprobacion(userId, rol, asignacion.asignadoA, asignacion.coencargados))) return NextResponse.json({ error: 'Sin acceso.' }, { status: 403 });
    const body = await request.json();
    const ev = await evaluarSeleccion(id, leerSeleccion(body.seleccion));
    return NextResponse.json({ success: true, ...ev, yaEnOtraOc: await avisosOtraOc(id, ev.combinacion) });
  } catch (error) {
    console.error('[compras/escenarios][POST]', String(error));
    return NextResponse.json({ error: 'No se pudo armar la compra.' }, { status: 500 });
  }
}

async function __PATCH(request: NextRequest, { params }: Params) {
  const { id: userId, rol, nombre } = getUser(request);
  if (!userId) return NextResponse.json({ error: 'No autenticado' }, { status: 401 });
  const { negocioId } = await params;
  const id = parseInt(negocioId);
  if (!Number.isFinite(id)) return NextResponse.json({ error: 'negocioId inválido' }, { status: 400 });

  try {
    const asignacion = await obtenerAsignacion(id);
    if (!asignacion) return NextResponse.json({ error: 'Compras no está abierto para este negocio.' }, { status: 404 });
    if (!(await puedeOperarPreAprobacion(userId, rol, asignacion.asignadoA, asignacion.coencargados)))
      return NextResponse.json({ error: 'Sin acceso.' }, { status: 403 });

    const body = await request.json();
    if (body.tipo === 'SELECCION') await elegirSeleccion(id, leerSeleccion(body.seleccion), body.justificacion || null, userId, nombre);
    else if (body.tipo === 'COMBINACION') await elegirCombinacion(id, String(body.clave || ''), body.justificacion || null, userId, nombre);
    else await elegirEscenario(id, body.tipo as TipoEscenario, body.justificacion || null, userId, nombre);
    return NextResponse.json({ success: true });
  } catch (error: any) {
    console.error('[compras/escenarios][PATCH]', String(error));
    return NextResponse.json({ error: mensajeSeguro(error, 'No se pudo elegir el escenario.') }, { status: 400 });
  }
}

export const PATCH = conBitacoraCompras(__PATCH, 'PATCH');
