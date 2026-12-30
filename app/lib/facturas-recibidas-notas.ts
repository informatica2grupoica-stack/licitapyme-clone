// Qué factura afecta cada nota de crédito recibida. Obuma no lo entrega en su lista (y «compra_notacredito» de la copia no es fiable):
// lo dice el XML de la nota (<Referencia>: tipo y folio del documento, y CodRef 1 anula · 2 corrige texto · 3 corrige montos).
// El XML está en S3: no gasta llamadas a Obuma. No cambia nunca, así que se guarda en memoria del proceso.
import pool from '@/app/lib/db';
import { parsearFacturaXml } from '@/app/lib/factura-xml';

export interface NotaRecibida { id: string; folio: string; fecha: string; total: number; codigo: string | null; proveedorId: string; afectaTipo: string | null; afectaFolio: string | null }

type Referencia = { tipo: string | null; folio: string | null; codigo: string | null };
const leidas = new Map<string, Referencia>();
const A_LA_VEZ = 12;

async function referenciaDe(clave: string, url: string): Promise<Referencia> {
  const ya = leidas.get(clave);
  if (ya) return ya;
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!r.ok) return { tipo: null, folio: null, codigo: null };
    const ref = parsearFacturaXml(await r.text())?.referencias.find(x => ['33', '34', '56'].includes(x.tipoDoc));
    const salida = { tipo: ref?.tipoDoc ?? null, folio: ref?.folio ?? null, codigo: ref?.codigo ?? null };
    leidas.set(clave, salida);
    return salida;
  } catch { return { tipo: null, folio: null, codigo: null }; } // no se guarda: se reintenta en la próxima lectura
}

/** Notas de crédito emitidas desde `desde` en adelante (una nota siempre es posterior a su factura), con lo que afectan. `proveedores` = solo las de esos ids de Obuma. */
export async function notasDeCredito(clienteId: number, desde: string, proveedores?: string[]): Promise<NotaRecibida[]> {
  const [rows] = await pool.query(
    `SELECT obuma_id, folio, DATE_FORMAT(fecha, '%Y-%m-%d') AS fecha, total, contraparte_id, JSON_UNQUOTE(JSON_EXTRACT(raw_json, '$.s3_link')) AS s3
       FROM obuma_registro WHERE cliente_id = ? AND entidad = 'compra_dte' AND tipo_dcto = '61' AND fecha >= ?${proveedores ? ' AND contraparte_id IN (?)' : ''}`, [clienteId, desde, ...(proveedores ? [proveedores] : [])],
  ) as unknown as [{ obuma_id: string; folio: string; fecha: string; total: string | number | null; contraparte_id: string | null; s3: string | null }[]];
  const salida: NotaRecibida[] = [];
  for (let i = 0; i < rows.length; i += A_LA_VEZ) {
    salida.push(...await Promise.all(rows.slice(i, i + A_LA_VEZ).map(async n => {
      const ref = n.s3 && n.s3 !== 'null' ? await referenciaDe(`${clienteId}|${n.obuma_id}`, n.s3) : { tipo: null, folio: null, codigo: null };
      return { id: String(n.obuma_id), folio: String(n.folio), fecha: n.fecha, total: Number(n.total) || 0, codigo: ref.codigo, proveedorId: String(n.contraparte_id ?? ''), afectaTipo: ref.tipo, afectaFolio: ref.folio };
    })));
  }
  return salida;
}
