// BANDEJA DEL EM · respaldo de una opción en aprobación (7-dic-2026): lo que el encargado necesita ver ANTES de aprobar sin entrar al Auditor
// (precio y captura, fichas, cada requisito con su origen y lo confirmado a mano). Puro: sale del mismo panel del Auditor del negocio.
import type { OpcionDTO, LineaAuditorDTO } from '@/app/lib/auditor-opciones';
import type { RespaldoCelda } from '@/app/lib/auditor-comparador-v3';

export interface RequisitoRespaldoEM {
  n: number; requisito: string; ofrecemos: string; cumple: boolean; puedeDejarnosFuera: boolean;
  origen: string; cita: string; confirmadoPor: string | null; motivo: string | null; complementos: RespaldoCelda[];
}
export interface RespaldoOpcionEM {
  cantidad: number | null; ventaUnitaria: number | null; margenPct: number | null;
  precio: { tipo: 'link' | 'documento' | 'manual'; nombre: string; url: string | null; monto: number | null; iva: string; fecha: string | null; capturaId: number | null } | null;
  fichas: Array<{ nombre: string; url: string }>;
  sumados: Array<{ nombre: string; monto: number }>;
  alertas: string[];
  requisitos: RequisitoRespaldoEM[];
}

const ORIGEN: Record<string, string> = { FICHA: 'Ficha o cotización', FICHA_WEB: 'Página web', CONFIRMACION_INFORMAL: 'Confirmación informal' };
const dominio = (url: string) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return url; } };

export function respaldoDeOpcion(o: OpcionDTO, l: Pick<LineaAuditorDTO, 'cantidad' | 'precioVentaUnitario'>): RespaldoOpcionEM {
  const vigentes = o.respaldos.filter(r => r.vigente);
  const deCosto = vigentes.filter(r => r.tipo !== 'ficha_tecnica').reverse();
  const sostiene = deCosto.find(r => r.sostieneCosto) ?? deCosto[0] ?? null;
  const captura = sostiene?.tipo === 'link_web' ? o.capturas.find(c => c.respaldoId === sostiene.id) ?? null : null;
  const corr = o.correccionCosto;
  const monto = corr?.precio ?? sostiene?.precioDeclarado ?? o.precioBase ?? null;
  const iva = corr?.iva ?? sostiene?.precioIva ?? '';
  const url = sostiene ? sostiene.url ?? sostiene.documentoUrl : null;
  const precio: RespaldoOpcionEM['precio'] = sostiene
    ? { tipo: sostiene.tipo === 'link_web' ? 'link' : 'documento', nombre: sostiene.tipo === 'link_web' && sostiene.url ? dominio(sostiene.url) : sostiene.documentoNombre ?? 'Cotización',
        url, monto, iva, fecha: captura?.capturadoAt || sostiene.cargadoAt || null, capturaId: captura?.hayImagen ? captura.id : null }
    : corr ? { tipo: 'manual', nombre: 'Precio ingresado a mano', url: null, monto, iva, fecha: corr.at, capturaId: null } : null;

  const alertas = [
    ...(o.verificacion?.alertas ?? []).filter(a => a.nivel !== 'info').map(a => a.mensaje),
    ...(o.tecnico.resultado?.alertas ?? []).filter(a => a.nivel !== 'info').map(a => a.texto),
    ...(corr ? [`Precio corregido a mano por ${corr.por}: ${corr.motivo}`] : []),
    ...(captura?.agotado ? ['La página del proveedor decía «agotado».'] : []),
    ...(precio?.tipo !== 'manual' && !vigentes.some(r => r.tipo === 'ficha_tecnica') ? ['No hay ficha técnica adjunta.'] : []),
  ];

  const requisitos = (o.tecnico.resultado?.filas ?? []).map(f => {
    const p = f.partes?.[0];
    const estado = f.estadoCelda ?? (f.veredicto === 'CUMPLE' ? 'CUMPLE' : 'FALTA_DATO');
    return {
      n: f.n, requisito: f.requeridoTexto, ofrecemos: f.confirmada?.valor || p?.ofertadoValor || '',
      cumple: estado === 'CUMPLE' || estado === 'SOBRECUMPLE', puedeDejarnosFuera: !!f.rojo,
      origen: f.confirmada ? 'Confirmado a mano' : ORIGEN[p?.origen ?? ''] ?? 'Documento', cita: p?.citaOriginal ?? '',
      confirmadoPor: f.confirmada?.por ?? null, motivo: f.confirmada?.motivo ?? null, complementos: o.tecnico.respaldosCelda?.[f.n] ?? [],
    };
  });

  const venta = l.precioVentaUnitario, costo = o.verificacion?.costoNetoUnitario ?? null;
  return {
    cantidad: l.cantidad, ventaUnitaria: venta,
    margenPct: venta && costo != null ? Math.round((1 - costo / venta) * 1000) / 10 : null,
    precio,
    fichas: vigentes.filter(r => r.tipo === 'ficha_tecnica' && r.documentoUrl).map(r => ({ nombre: r.documentoNombre ?? 'Ficha técnica', url: r.documentoUrl! })),
    sumados: o.complementos.map(c => ({ nombre: c.nombre, monto: c.porUnidad })),
    alertas, requisitos,
  };
}

/** Lo que el encargado debe mirar sí o sí: confirmado a mano, sin cumplir o con complemento adjunto. */
export const pideRevision = (r: RequisitoRespaldoEM): boolean => !!r.confirmadoPor || !r.cumple || r.complementos.length > 0;
