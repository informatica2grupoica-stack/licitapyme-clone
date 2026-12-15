// app/api/cron/facturas-recibidas/route.ts
// AVISO «CAYÓ UNA FACTURA» (docs/memoria/obuma-api.md, 2026-12-14 y 2026-12-15): cada 15 minutos pide a Obuma las facturas recibidas
// MÁS NUEVAS que la última avisada (comprasDte.list con id_dcto_desde: 1 llamada liviana; probado 15-dic) y avisa a quien corresponda
// por correo y WhatsApp, con las que no se habían avisado.
// Quién recibe: la alerta «factura» de avisos-reglas.ts (administradores y equipo de Compras). Correo: a todos ellos salvo quien apagó
// «Factura recibida» en su perfil. WhatsApp: solo a quien lo activó en su perfil (viene apagado) y tiene celular válido.
// La primera corrida solo las marca como vistas. Sin la tabla avisos_correo_enviados (migration-182) no envía nada: repetiría
// el mismo correo cada 15 minutos. POST {"simular": true} → devuelve lo que avisaría, sin marcar ni enviar.
// Multiempresa: la cuenta de Obuma del .env es de Grupo ICA (cliente 1); otra empresa necesitará la suya.
import { NextRequest, NextResponse } from 'next/server';
import pool from '@/app/lib/db';
import { igualSecreto } from '@/app/lib/cron-secret';
import { listarObumaCrudo, type ObumaDte } from '@/app/lib/obuma';
import { destinatariosDe, reservarCorreo } from '@/app/lib/avisos-destinatarios';
import { enviarCorreoSoporte } from '@/app/lib/email';
import { textoFacturas, TIPOS_QUE_AVISAN, type FacturaRecibida } from '@/app/lib/facturas-recibidas-core';
import { encolarAvisoWhatsapp, prefsDe } from '@/app/lib/whatsapp-avisos';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const CLIENTE = 1;
const PREFIJO = `factura-recibida:${CLIENTE}:`;
const POR_PAGINA = 100;
const MAX_PAGINAS = 3;

function autorizado(req: NextRequest): boolean {
  const secret = req.headers.get('x-cron-secret') || (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  return igualSecreto(secret, process.env.CRON_SECRET);
}

/** Facturas recibidas más nuevas que `desdeId` (inclusive). Sin `desdeId` (primera vez) se baja solo la página más reciente. */
async function leerNuevas(desdeId: number | null): Promise<ObumaDte[]> {
  const todas: ObumaDte[] = [];
  for (let page = 1; page <= (desdeId ? MAX_PAGINAS : 1); page++) {
    const r = await listarObumaCrudo('comprasDte', { limit: POR_PAGINA, page, ...(desdeId ? { id_dcto_desde: String(desdeId) } : {}) });
    const lote = (r.data || []) as unknown as ObumaDte[];
    todas.push(...lote);
    if (lote.length < POR_PAGINA) break;
  }
  return todas.filter(d => TIPOS_QUE_AVISAN.includes(String(d.dte_tipo)));
}

export async function POST(req: NextRequest) {
  if (!autorizado(req)) return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
  const simular = (await req.json().catch(() => ({})))?.simular === true;
  try {
    // Si la tabla no existe, esta consulta falla y no se envía nada.
    const [ya] = await pool.query(`SELECT clave FROM avisos_correo_enviados WHERE clave LIKE ?`, [`${PREFIJO}%`]) as unknown as [{ clave: string }[]];
    const vistas = new Set(ya.map(r => String(r.clave)));
    // La última factura avisada: desde ahí le pedimos a Obuma solo lo más nuevo.
    const ultimoId = [...vistas].reduce((mx, c) => Math.max(mx, Number(c.slice(PREFIJO.length)) || 0), 0) || null;

    const dtes = await leerNuevas(ultimoId);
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
        [CLIENTE, d.rel_proveedor_id, total]) as unknown as [{ folio: string }[]];
      facturas.push({
        id: d.dte_id, tipo: String(d.dte_tipo), folio: d.dte_folio, proveedor: d.dte_razonsocial_emisor, rut: d.dte_rut_emisor,
        fecha: d.dte_fecha, total, registrada: Number(d.rel_compra_id) > 0, ocs: ocs.map(o => String(o.folio)),
      });
    }
    if (simular || !facturas.length) return NextResponse.json({ success: true, simular, facturas });

    // Quién recibe: administradores y Compras (alerta «factura»). Correo salvo a quien apagó el aviso; WhatsApp solo a quien lo activó.
    const audiencia = await destinatariosDe('factura', CLIENTE, []);
    const prefs = await prefsDe(audiencia.map(p => p.id));
    const para = audiencia.filter(p => p.email && prefs.get(p.id)?.factura !== false).map(p => p.email!);
    if (!audiencia.length) return NextResponse.json({ success: false, error: 'No hay administradores ni gente de Compras para avisar.' }, { status: 500 });

    // Se reserva antes de enviar (dos corridas a la vez no mandan dos avisos); si nada sale, se libera.
    const mias: FacturaRecibida[] = [];
    for (const f of facturas) if (await reservarCorreo(PREFIJO + f.id)) mias.push(f);
    if (!mias.length) return NextResponse.json({ success: true, avisadas: 0 });
    const { asunto, texto } = textoFacturas(mias);
    const correoOk = para.length ? await enviarCorreoSoporte({ to: para, asunto, titulo: asunto, texto }) : false;
    const ids = mias.map(f => Number(f.id)).filter(Number.isFinite);
    const whatsapp = await encolarAvisoWhatsapp({
      tipo: 'factura', codigo: 'facturas', nombre: null, asignadoId: null, clienteId: CLIENTE, detalle: texto,
      claveExtra: `${Math.min(...ids)}-${Math.max(...ids)}`, destinoIds: audiencia.map(p => p.id),
    });
    const enviado = correoOk || whatsapp > 0;
    if (!enviado) await pool.query(`DELETE FROM avisos_correo_enviados WHERE clave IN (?)`, [mias.map(f => PREFIJO + f.id)]);
    return NextResponse.json({ success: enviado, avisadas: enviado ? mias.length : 0, correo: correoOk ? para.length : 0, whatsapp }, { status: enviado ? 200 : 500 });
  } catch (error) {
    console.error('[cron/facturas-recibidas]', String(error).slice(0, 300));
    return NextResponse.json({ success: false, error: 'No se pudo revisar las facturas.' }, { status: 500 });
  }
}
