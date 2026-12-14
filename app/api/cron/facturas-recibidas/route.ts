// app/api/cron/facturas-recibidas/route.ts
// AVISO «CAYÓ UNA FACTURA» (docs/memoria/obuma-api.md, 2026-12-14): cada 15 minutos pide a Obuma las facturas recibidas más
// nuevas (1 llamada a comprasDte.list) y manda UN correo a los administradores con las que no se habían avisado.
// La primera corrida solo las marca como vistas. Sin la tabla avisos_correo_enviados (migration-182) no envía nada: repetiría
// el mismo correo cada 15 minutos. POST {"simular": true} → devuelve lo que avisaría, sin marcar ni enviar.
// Multiempresa: la cuenta de Obuma del .env es de Grupo ICA (cliente 1); otra empresa necesitará la suya.
import { NextRequest, NextResponse } from 'next/server';
import pool from '@/app/lib/db';
import { igualSecreto } from '@/app/lib/cron-secret';
import { listarComprasDte } from '@/app/lib/obuma';
import { personasDeEmpresa, reservarCorreo } from '@/app/lib/avisos-destinatarios';
import { enviarCorreoSoporte } from '@/app/lib/email';
import { textoFacturas, TIPOS_QUE_AVISAN, type FacturaRecibida } from '@/app/lib/facturas-recibidas-core';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const CLIENTE = 1;
const PREFIJO = `factura-recibida:${CLIENTE}:`;

function autorizado(req: NextRequest): boolean {
  const secret = req.headers.get('x-cron-secret') || (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  return igualSecreto(secret, process.env.CRON_SECRET);
}

export async function POST(req: NextRequest) {
  if (!autorizado(req)) return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
  const simular = (await req.json().catch(() => ({})))?.simular === true;
  try {
    // Si la tabla no existe, esta consulta falla y no se envía nada.
    const [ya] = await pool.query(`SELECT clave FROM avisos_correo_enviados WHERE clave LIKE ?`, [`${PREFIJO}%`]) as any;
    const vistas = new Set((ya as any[]).map(r => String(r.clave)));

    const dtes = ((await listarComprasDte({ limit: 100, page: 1 })).data || []).filter(d => TIPOS_QUE_AVISAN.includes(String(d.dte_tipo)));
    const nuevas = dtes.filter(d => !vistas.has(PREFIJO + d.dte_id));

    if (!vistas.size && !simular) {
      for (const d of nuevas) await reservarCorreo(PREFIJO + d.dte_id);
      return NextResponse.json({ success: true, primeraVez: true, marcadas: nuevas.length });
    }

    const facturas: FacturaRecibida[] = [];
    for (const d of nuevas) {
      const total = Number(d.dte_total) || 0;
      // Las OC salen de la copia diaria de Obuma (obuma_registro): una OC creada hoy todavía puede no estar.
      const [ocs] = await pool.query(
        `SELECT folio FROM obuma_registro WHERE cliente_id = ? AND entidad = 'compra_oc' AND contraparte_id = ? AND ABS(total - ?) <= 100 ORDER BY fecha DESC LIMIT 3`,
        [CLIENTE, d.rel_proveedor_id, total]) as any;
      facturas.push({
        id: d.dte_id, tipo: String(d.dte_tipo), folio: d.dte_folio, proveedor: d.dte_razonsocial_emisor, rut: d.dte_rut_emisor,
        fecha: d.dte_fecha, total, registrada: Number(d.rel_compra_id) > 0, ocs: (ocs as any[]).map(o => String(o.folio)),
      });
    }
    if (simular || !facturas.length) return NextResponse.json({ success: true, simular, facturas });

    const para = (await personasDeEmpresa(CLIENTE)).filter(p => p.rol === 'admin' && p.email).map(p => p.email!);
    if (!para.length) return NextResponse.json({ success: false, error: 'No hay administradores con correo.' }, { status: 500 });

    // Se reserva antes de enviar (dos corridas a la vez no mandan dos correos); si el envío falla, se libera.
    const mias: FacturaRecibida[] = [];
    for (const f of facturas) if (await reservarCorreo(PREFIJO + f.id)) mias.push(f);
    if (!mias.length) return NextResponse.json({ success: true, avisadas: 0 });
    const { asunto, texto } = textoFacturas(mias);
    const enviado = await enviarCorreoSoporte({ to: para, asunto, titulo: asunto, texto });
    if (!enviado) await pool.query(`DELETE FROM avisos_correo_enviados WHERE clave IN (?)`, [mias.map(f => PREFIJO + f.id)]);
    return NextResponse.json({ success: enviado, avisadas: enviado ? mias.length : 0 }, { status: enviado ? 200 : 500 });
  } catch (error) {
    console.error('[cron/facturas-recibidas]', String(error).slice(0, 300));
    return NextResponse.json({ success: false, error: 'No se pudo revisar las facturas.' }, { status: 500 });
  }
}
