// app/api/compras/[negocioId]/sincronizar-obuma/route.ts
// POST: corre YA la misma sincronización que el cron de las 07:45 (compras de Obuma ↔ licitaciones; solo lee lo nuevo o cambiado), pero solo
// para la licitación de este negocio, para no esperar al día siguiente después de corregir algo en Obuma. Solo lee de Obuma y escribe en la copia local.
import { conOrigenObuma } from '@/app/lib/obuma-cupo';
import { mensajeSeguro } from '@/app/lib/errores-api';
import { conBitacoraCompras } from '@/app/lib/compras-bitacora';
import { NextRequest, NextResponse } from 'next/server';
import { obtenerAsignacion } from '@/app/lib/compras';
import { olvidarCacheProyectos } from '@/app/lib/obuma';
import { sincronizarComprasObuma } from '@/app/lib/obuma-compras';
import { actualizarOcsEmitidas, sincronizarTrasCambioDeOc } from '@/app/lib/compras-oc-obuma';
import { listarProyectosObuma } from '@/app/lib/compras-proyectos-obuma';
import { puedeOperarCompras } from '@/app/api/compras/[negocioId]/route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 120;

type Params = { params: Promise<{ negocioId: string }> };

async function __POST(request: NextRequest, { params }: Params) {
  const userId = request.headers.get('x-user-id') ? parseInt(request.headers.get('x-user-id')!) : null;
  const rol = request.headers.get('x-user-rol');
  if (!userId) return NextResponse.json({ error: 'No autenticado' }, { status: 401 });
  const id = parseInt((await params).negocioId);
  try {
    const asignacion = await obtenerAsignacion(id);
    if (!asignacion) return NextResponse.json({ error: 'Compras no está abierto para este negocio.' }, { status: 404 });
    if (!(await puedeOperarCompras(userId, rol, asignacion.asignadoA, asignacion.coencargados))) return NextResponse.json({ error: 'Sin acceso.' }, { status: 403 });
    // `auto=1`: lo pidió una pantalla sola («Comparar» sin factura), no una persona: solo lo que cambió y respetando la reserva de cupo.
    const auto = request.nextUrl.searchParams.get('auto') === '1';
    const origen = auto ? 'pantalla' : 'boton';
    // `desde=AAAA-MM-DD`: solo el administrador; vuelve a leer líneas y facturas de las OC desde esa fecha (algo cambiado a mano en Obuma).
    const pedida = request.nextUrl.searchParams.get('desde') ?? '';
    const desde = rol === 'admin' && /^\d{4}-\d{2}-\d{2}$/.test(pedida) ? pedida : undefined;
    olvidarCacheProyectos();
    const resumen = await conOrigenObuma(origen, () => sincronizarComprasObuma({ soloCodigo: asignacion.licitacionCodigo, pantalla: auto, desde }));
    // Las OC que emitió Licitank tienen su propia copia: si en Obuma quedaron distintas, también se actualizan (OC 4169).
    const ocs = await conOrigenObuma(origen, () => actualizarOcsEmitidas(id, userId, request.headers.get('x-user-nombre')));
    if (ocs.fallidas.length) resumen.aviso = [resumen.aviso, `No se pudo actualizar la OC ${ocs.fallidas.join(', ')}: usa «Actualizar desde Obuma» en su tarjeta.`].filter(Boolean).join(' ');
    // Siempre, aunque no haya cambiado nada en Obuma: deja este negocio al día (Comprado, tarea de OC, folios del reparto, margen).
    await sincronizarTrasCambioDeOc(id);
    // El cuadre con el proyecto de Obuma lee una copia guardada (se renueva sola cada 30 min): si no se renueva aquí, tras corregir
    // algo en Obuma el Resumen seguía mostrando las OC viejas (2446-240-LE26, 26-nov-2026). Si Obuma falla, queda la copia anterior.
    try { if (!auto && (desde || resumen.nuevasOActualizadas > 0 || ocs.actualizadas.length > 0 || resumen.codigos.length > 0)) await conOrigenObuma('boton', () => listarProyectosObuma(true)); } catch (e) { console.warn('[compras/sincronizar-obuma] no se pudo renovar la copia de proyectos:', String(e).slice(0, 150)); }
    return NextResponse.json({ success: true, resumen, ocActualizadas: ocs.actualizadas });
  } catch (error: any) {
    console.error('[compras/sincronizar-obuma][POST]', String(error));
    return NextResponse.json({ error: mensajeSeguro(error, 'No se pudo sincronizar con Obuma.') }, { status: 500 });
  }
}

export const POST = conBitacoraCompras(__POST, 'POST');
