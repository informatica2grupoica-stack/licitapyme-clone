// app/api/compras/proyectos-obuma/exportar/route.ts
// GET — Excel con TODOS los datos de la pantalla "Proyectos (Obuma)": una fila por proyecto/centro
// de costo (hoja "Proyectos") y una fila por orden de compra (hoja "Órdenes de compra"), con link
// directo al documento en Obuma. Reusa el mismo listarProyectosObuma() de la pantalla — mismos
// datos, misma caché de 5 min.
import { mensajeSeguro } from '@/app/lib/errores-api';
import { NextRequest, NextResponse } from 'next/server';
import ExcelJS from 'exceljs';
import pool from '@/app/lib/db';
import { permisosCrudosDeUsuario } from '@/app/lib/api-auth';
import { FORMATO_FECHA_EXCEL } from '@/app/lib/exportar-fechas';
import { listarProyectosObuma } from '@/app/lib/compras-proyectos-obuma';
import { ESTADOS_PROYECTO_OBUMA } from '@/app/lib/obuma';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const CONTENT_TYPE_XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const urlOcEnObuma = (compraOcId: string) => `https://app.obuma.cl/obuma2.0/mod-compras/oc/iframe-main.php?id=${compraOcId}`;

// "2026-08-10 12:00:00" / "2026-08-10" → fecha de Excel (el día tal cual viene de Obuma, sin corrimiento
// de zona horaria). Vacío o '0000-00-00' → celda vacía. Se muestra dd-mm-aaaa con FORMATO_FECHA_EXCEL.
function diaObuma(v: string | Date | null | undefined): Date | '' {
  if (!v) return '';
  const m = (v instanceof Date ? v.toISOString() : String(v)).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m || m[1] === '0000') return '';
  return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
}

// Fecha del ACTA de adjudicación por código de licitación (solo procesos ya adjudicados: en
// Desierta/Revocada ese campo del cache no significa nada). Tolerante: sin la tabla, columna vacía.
async function fechasAdjudicacion(codigos: string[]): Promise<Map<string, Date>> {
  const mapa = new Map<string, Date>();
  if (!codigos.length) return mapa;
  try {
    const [rows] = await pool.query(
      `SELECT licitacion_codigo, fecha_adjudicacion FROM adjudicacion_cache
        WHERE es_adjudicada = 1 AND fecha_adjudicacion IS NOT NULL AND licitacion_codigo IN (${codigos.map(() => '?').join(',')})`,
      codigos);
    for (const r of rows as any[]) {
      const d = new Date(r.fecha_adjudicacion);
      if (!Number.isNaN(d.getTime())) {
        // Día calendario de Chile (la fecha viene como instante; en UTC podría caer un día antes/después).
        const iso = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santiago', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
        mapa.set(r.licitacion_codigo, diaObuma(iso) as Date);
      }
    }
  } catch (e) {
    console.warn('[compras/proyectos-obuma/exportar] fechas de adjudicación no disponibles:', String(e).slice(0, 150));
  }
  return mapa;
}

function getUser(req: NextRequest) {
  const id = req.headers.get('x-user-id');
  return { id: id ? parseInt(id) : null };
}

async function puedeVer(userId: number): Promise<boolean> {
  const p = await permisosCrudosDeUsuario(userId);
  return !!(p.compras_todo || p.compras || p.aprobar_comercial || p.compras_ver || p.compras_auditor);
}

export async function GET(request: NextRequest) {
  const { id: userId } = getUser(request);
  if (!userId) return NextResponse.json({ error: 'No autenticado' }, { status: 401 });
  if (!(await puedeVer(userId))) return NextResponse.json({ error: 'Sin acceso.' }, { status: 403 });

  try {
    const { proyectos, meta } = await listarProyectosObuma(false);
    // Un Excel con cifras en cero se confunde con uno bueno: mejor no entregarlo.
    if (meta.incompleta) return NextResponse.json({ error: 'No se pudo leer Obuma completo y no hay una copia anterior: pulsa «Actualizar» y vuelve a exportar.' }, { status: 503 });
    const fechasAdj = await fechasAdjudicacion(
      Array.from(new Set(proyectos.flatMap(p => p.negociosCoincidentes.map(n => n.licitacionCodigo)))));

    const wb = new ExcelJS.Workbook();
    wb.creator = 'Licitank';
    wb.created = new Date();

    const hojaP = wb.addWorksheet('Proyectos');
    hojaP.columns = [
      { header: 'Tiene ficha real', key: 'ficha', width: 15 },
      { header: 'Folio', key: 'folio', width: 8 },
      { header: 'Nombre / Centro de costo', key: 'nombre', width: 38 },
      { header: 'Cliente', key: 'cliente', width: 28 },
      { header: 'Referencia', key: 'referencia', width: 24 },
      { header: 'Estado', key: 'estado', width: 12 },
      { header: 'Fecha ingreso', key: 'fechaIngreso', width: 18 },
      { header: 'Fecha inicio', key: 'fechaInicio', width: 18 },
      { header: 'Fecha adjudicación (negocio)', key: 'fechaAdjudicacion', width: 22 },
      { header: 'Presupuesto', key: 'presupuesto', width: 15 },
      { header: 'Costo', key: 'costo', width: 15 },
      { header: 'Precio neto (venta)', key: 'precioNeto', width: 16 },
      { header: 'Facturado (ficha Proyecto)', key: 'facturadoMonto', width: 18 },
      { header: 'Gasto en OC (con IVA, incluye anuladas)', key: 'totalGastado', width: 20 },
      { header: 'Cantidad OC', key: 'cantidadOc', width: 12 },
      { header: 'Gasto contabilizado (facturas de compra, con IVA)', key: 'totalFacturado', width: 22 },
      { header: 'Cantidad facturas', key: 'cantidadFacturas', width: 14 },
      // Cifras netas y sin anuladas (las mismas de la pantalla), para comparar con la ficha del Proyecto, que es neta.
      { header: 'OC vigentes (neto)', key: 'ocVigentesNeto', width: 16 },
      { header: 'OC vigentes (cantidad)', key: 'ocVigentesCant', width: 12 },
      { header: 'Comprometido sin factura (neto)', key: 'ocPendientesNeto', width: 18 },
      { header: 'OC anuladas (cantidad)', key: 'ocAnuladasCant', width: 12 },
      { header: 'OC anuladas (total con IVA)', key: 'ocAnuladasTotal', width: 16 },
      { header: 'Gasto contabilizado (neto)', key: 'documentosNeto', width: 16 },
      { header: 'OC de otro centro que mencionan el proyecto (cantidad)', key: 'ocOtroCentroCant', width: 20 },
      { header: 'OC de otro centro que mencionan el proyecto (neto)', key: 'ocOtroCentroNeto', width: 20 },
      { header: 'Centros de costo', key: 'centros', width: 30 },
      { header: 'Negocio(s) nuestro(s)', key: 'negocios', width: 40 },
    ];
    hojaP.getRow(1).font = { bold: true };
    hojaP.getRow(1).alignment = { vertical: 'middle' };
    hojaP.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: hojaP.columns.length } };

    for (const p of proyectos) {
      hojaP.addRow({
        ficha: p.tieneProyectoReal ? 'Sí' : 'No',
        folio: p.folio ?? '',
        nombre: p.tieneProyectoReal ? (p.nombre || `Proyecto #${p.folio}`) : (p.centros[0]?.nombre || 'Centro de costo sin nombre'),
        cliente: p.cliente || '',
        referencia: p.referencia || '',
        estado: p.estado ? `${p.estado}` : '',
        fechaIngreso: diaObuma(p.fechaIngreso),
        fechaInicio: diaObuma(p.fechaInicio),
        // Un negocio asociado → la fecha; varios → "código: fecha" por cada uno que ya se adjudicó.
        fechaAdjudicacion: (() => {
          const con = p.negociosCoincidentes.filter(n => fechasAdj.has(n.licitacionCodigo));
          if (con.length === 1 && p.negociosCoincidentes.length === 1) return fechasAdj.get(con[0].licitacionCodigo)!;
          return con.map(n => {
            const d = fechasAdj.get(n.licitacionCodigo)!;
            return `${n.licitacionCodigo}: ${String(d.getUTCDate()).padStart(2, '0')}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${d.getUTCFullYear()}`;
          }).join(' | ');
        })(),
        presupuesto: p.presupuesto ?? '',
        costo: p.costo ?? '',
        precioNeto: p.precioNeto ?? '',
        facturadoMonto: p.facturadoMonto ?? '',
        totalGastado: p.totalGastado,
        cantidadOc: p.cantidadOc,
        totalFacturado: p.totalFacturado,
        cantidadFacturas: p.cantidadFacturas,
        ocVigentesNeto: p.ocVigentes?.neto ?? '',
        ocVigentesCant: p.ocVigentes?.cantidad ?? '',
        ocPendientesNeto: p.ocPendientes?.neto ?? '',
        ocAnuladasCant: p.ocAnuladas?.cantidad ?? '',
        ocAnuladasTotal: p.ocAnuladas?.total ?? '',
        documentosNeto: p.documentosNeto ?? '',
        ocOtroCentroCant: p.ocEnOtroCentro?.cantidad ?? 0,
        ocOtroCentroNeto: p.ocEnOtroCentro?.neto ?? 0,
        centros: p.centros.map(c => c.nombre || `(ID ${c.id})`).join(' · '),
        negocios: p.negociosCoincidentes.map(n => `${n.licitacionCodigo}${n.licitacionNombre ? ` — ${n.licitacionNombre}` : ''}`).join(' | '),
      });
    }
    for (const col of ['presupuesto', 'costo', 'precioNeto', 'facturadoMonto', 'totalGastado', 'totalFacturado', 'ocVigentesNeto', 'ocPendientesNeto', 'ocAnuladasTotal', 'documentosNeto', 'ocOtroCentroNeto']) {
      hojaP.getColumn(col).numFmt = '#,##0';
    }
    // Fechas día-mes-año (pedido del usuario 1-oct-2026); son fechas reales, así que Excel las ordena bien.
    for (const col of ['fechaIngreso', 'fechaInicio', 'fechaAdjudicacion']) {
      hojaP.getColumn(col).numFmt = FORMATO_FECHA_EXCEL;
    }

    const hojaOc = wb.addWorksheet('Órdenes de compra');
    hojaOc.columns = [
      { header: 'Proyecto / Centro de costo', key: 'proyecto', width: 38 },
      { header: 'Folio OC', key: 'folio', width: 10 },
      { header: 'Proveedor', key: 'proveedor', width: 30 },
      { header: 'RUT proveedor', key: 'rut', width: 14 },
      { header: 'Fecha', key: 'fecha', width: 14 },
      { header: 'Estado', key: 'estado', width: 14 },
      { header: 'Total', key: 'total', width: 15 },
      { header: 'Ver en Obuma', key: 'link', width: 40 },
    ];
    hojaOc.getRow(1).font = { bold: true };
    hojaOc.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: hojaOc.columns.length } };

    for (const p of proyectos) {
      const nombreProyecto = p.tieneProyectoReal ? (p.nombre || `Proyecto #${p.folio}`) : (p.centros[0]?.nombre || 'Centro de costo sin nombre');
      for (const oc of p.ocs) {
        const row = hojaOc.addRow({
          proyecto: nombreProyecto,
          folio: oc.folio || '',
          proveedor: oc.proveedorNombre || '',
          rut: oc.proveedorRut || '',
          fecha: diaObuma(oc.fecha),
          estado: oc.estado || '',
          total: oc.total,
        });
        row.getCell('link').value = { text: 'Abrir documento', hyperlink: urlOcEnObuma(oc.compraOcId) };
        row.getCell('link').font = { color: { argb: 'FF4F46E5' }, underline: true };
      }
    }
    hojaOc.getColumn('total').numFmt = '#,##0';
    hojaOc.getColumn('fecha').numFmt = FORMATO_FECHA_EXCEL;

    const buffer = await wb.xlsx.writeBuffer();
    const hoy = new Date();
    const fecha = `${String(hoy.getDate()).padStart(2, '0')}-${String(hoy.getMonth() + 1).padStart(2, '0')}-${hoy.getFullYear()}`;
    return new NextResponse(buffer, {
      headers: {
        'Content-Type': CONTENT_TYPE_XLSX,
        'Content-Disposition': `attachment; filename="proyectos-obuma-${fecha}.xlsx"`,
      },
    });
  } catch (error: any) {
    console.error('[compras/proyectos-obuma/exportar][GET]', String(error));
    return NextResponse.json({ error: mensajeSeguro(error, 'No se pudo exportar.') }, { status: 500 });
  }
}
