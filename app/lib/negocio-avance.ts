// app/lib/negocio-avance.ts
// En qué va un negocio (productos con costo, cotización y aprobación; documentos de la oferta). Lo usan la franja «Siguiente paso»
// (GET /api/negocios/[id]/avance) y el asistente de la licitación, para que digan lo mismo. Nunca montos.
// Quien llama ya comprobó que el negocio es de la empresa de la persona y que puede verlo.
import type { RowDataPacket } from 'mysql2';
import { codigoDocsDeNegocio } from '@/app/lib/tenant';
import pool from '@/app/lib/db';
import { permisosCrudosDeUsuario } from '@/app/lib/api-auth';
import { cargarEstadoCosteo, cotizadosSinItem, lineasAuditables, nombreProductoDeLinea } from '@/app/lib/auditor-opciones';
import { plegarElecciones } from '@/app/lib/auditor-eleccion';
import { claveReqLinea, contarRequisitosPorLinea } from '@/app/lib/auditor-tecnico-v2';
import { seAsignaSola } from '@/app/lib/auditor-sugerir-linea';
import { evaluarAvance } from '@/app/lib/auditor-opciones-core';
import { estadosDeLineas } from '@/app/lib/auditor-lineas';
import { documentosDeLaOferta } from '@/app/lib/auditor-prepostulacion';
import { presupuestoNeto } from '@/app/lib/auditor-compras';
import { anexosEnDocumentos, documentosPropiosDeOferta, esDocumentoSuelto, type DocPropio } from '@/app/lib/anexos-traer';
import { compararPresupuesto, type AvanceNegocio } from '@/app/lib/negocio-siguiente-paso';

export async function avanceDeNegocio(negocioId: number, codigo: string, u: { id: number; rol: string }): Promise<AvanceNegocio> {
  const estado = await cargarEstadoCosteo(negocioId);
  const todas = lineasAuditables(estado);
  const [estadosLinea, documentos, permisos, tope, [propios], [ops], [enUso], sinItem, [marcas], [enCola], [sinLeer], requisitos] = await Promise.all([
    estadosDeLineas(negocioId),
    documentosDeLaOferta(negocioId),
    u.rol === 'admin' ? null : permisosCrudosDeUsuario(u.id),
    estado ? presupuestoNeto(negocioId, estado) : null,
    codigoDocsDeNegocio(negocioId, codigo).then(cod => pool.query<RowDataPacket[]>(
      `SELECT id, documento_nombre, documento_url_local, categoria, subcategoria FROM documentos_cache WHERE licitacion_codigo = ? AND categoria = 'DOCUMENTOS_PROPIOS' ORDER BY id`, [cod])),
    pool.query<RowDataPacket[]>(
      `SELECT o.id, o.fila_id, o.estado, o.via, o.proveedor_razon_social AS proveedor,
              (SELECT r.documento_nombre FROM auditor_respaldo r WHERE r.opcion_id = o.id AND r.vigente = 1 AND r.tipo <> 'ficha_tecnica' ORDER BY r.id DESC LIMIT 1) AS documento,
              EXISTS (SELECT 1 FROM auditor_respaldo r WHERE r.opcion_id = o.id AND r.vigente = 1 AND r.tipo IN ('ficha_tecnica', 'link_web')) AS ficha,
              (SELECT t.estado_tecnico FROM auditor_verificacion_tecnica t WHERE t.opcion_id = o.id AND t.pasada = 'L1' ORDER BY t.id DESC LIMIT 1) AS tecnico,
              (SELECT e.tipo FROM auditor_evento e WHERE e.opcion_id = o.id AND e.tipo IN ('aprobacion_solicitada', 'aprobada', 'rechazada') ORDER BY e.id DESC LIMIT 1) AS ultimo,
              (SELECT e.detalle FROM auditor_evento e WHERE e.opcion_id = o.id AND e.tipo = 'rechazada' ORDER BY e.id DESC LIMIT 1) AS motivo
         FROM auditor_opcion o WHERE o.negocio_id = ? AND o.estado <> 'descartada' ORDER BY o.actualizado_at DESC`, [negocioId]),
    pool.query<RowDataPacket[]>(`SELECT documento_url FROM auditor_respaldo WHERE negocio_id = ? AND vigente = 1 AND documento_url IS NOT NULL`, [negocioId]),
    cotizadosSinItem(negocioId),
    pool.query<RowDataPacket[]>(`SELECT opcion_id AS opcionId, detalle FROM auditor_evento WHERE negocio_id = ? AND tipo = 'elegida' ORDER BY id`, [negocioId]),
    // Lo que se está leyendo o comparando. Con tope de tiempo: un archivo pegado no puede dejar al asistente esperando para siempre.
    pool.query<RowDataPacket[]>(
      `SELECT documento_url FROM auditor_cola_ficha WHERE negocio_id = ? AND estado NOT IN ('LISTA', 'SIN_ASIGNAR', 'ERROR') AND updated_at >= NOW() - INTERVAL 30 MINUTE`, [negocioId]),
    codigoDocsDeNegocio(negocioId, codigo).then(cod => pool.query<RowDataPacket[]>(
      `SELECT d.id FROM documentos_cache d WHERE d.licitacion_codigo = ? AND d.subcategoria = 'cotizaciones' AND d.documento_url_local IS NOT NULL AND d.created_at >= NOW() - INTERVAL 10 MINUTE
          AND NOT EXISTS (SELECT 1 FROM auditor_extraccion x WHERE x.negocio_id = ? AND x.documento_url = d.documento_url_local)`, [cod, negocioId])),
    contarRequisitosPorLinea(negocioId, codigo, todas.map(l => ({ lineaReal: l.lineaReal, producto: nombreProductoDeLinea(l.detalle), repetida: l.repetida, cantidad: l.cantidad }))),
  ]);
  const fichasEnUso = new Set(enUso.map(r => r.documento_url));
  const opciones = new Map<string, RowDataPacket[]>();
  for (const o of ops) opciones.set(String(o.fila_id), [...(opciones.get(String(o.fila_id)) ?? []), o]);
  const con = (filaId: string, ...estados: string[]) => (opciones.get(filaId) ?? []).some(o => estados.includes(o.estado));
  // Lo marcado «No oferto» en el Auditor no se cuenta: si no, las barras nunca se llenan.
  const lineas = todas.filter(l => !estadosLinea.get(l.id)?.noOfertada);
  const sinAprobar = lineas.filter(l => !con(l.id, 'aprobada'));
  // Rechazada = lo último que pasó con una opción fue el rechazo y nadie eligió ni mandó otra en su lugar.
  const rechazos = sinAprobar.filter(l => !con(l.id, 'definitiva', 'en_aprobacion')).flatMap(l => (opciones.get(l.id) ?? []).filter(o => o.ultimo === 'rechazada').slice(0, 1));
  const elegidas = plegarElecciones(marcas as Array<{ opcionId: number; detalle: string | null }>);
  const sinElegir = sinAprobar.filter(l => {
    const ops = opciones.get(l.id) ?? [];
    return ops.length > 1 && !con(l.id, 'definitiva', 'en_aprobacion') && !ops.some(o => o.id === elegidas.get(l.id));
  });
  const solas = sinItem.filter(c => seAsignaSola(c, todas.length));
  // Cada cotización necesita su ficha, si las bases piden algo y ninguna cumple todavía. Con una ya elegida, solo importa la de esa.
  const porFicha = sinAprobar.filter(l => l.lineaReal != null && requisitos.get(claveReqLinea(l.lineaReal, nombreProductoDeLinea(l.detalle), l.repetida)) && !con(l.id, 'definitiva', 'en_aprobacion')).map(l => {
    const ops = (opciones.get(l.id) ?? []).filter(o => o.via !== 'liviana');
    const elegida = ops.filter(o => o.id === elegidas.get(l.id));
    return ops.some(o => o.tecnico === 'CUMPLE') ? [] : elegida.length ? elegida : ops;
  }).filter(ops => ops.some(o => !o.ficha));
  const sinFicha = porFicha.flat().filter(o => !o.ficha);
  const urlsDocs = new Set(propios.map(d => d.documento_url_local));
  const auditor = evaluarAvance({
    modalidad: estado?.modalidad ?? null,
    lineas: todas.map(l => ({ filaId: l.id, item: l.item, lineaReal: l.lineaReal, noOfertada: !!estadosLinea.get(l.id)?.noOfertada, tieneAprobada: con(l.id, 'aprobada') })),
  });
  const venta = (ls: typeof lineas) => ls.reduce((s, l) => s + (l.precioVentaUnitario ?? 0) * (l.cantidad ?? 0), 0);
  const grupos = estado?.grupos ?? [];
  const presupuesto = compararPresupuesto({
    tope: tope?.neto ?? null, venta: venta(lineas), sinPrecio: lineas.filter(l => !l.precioVentaUnitario).length,
    lineaPasa: grupos.some(g => {
      if (g.ofertamos === false || !g.presupuestoNeto) return false;
      const ids = new Set(g.filas.map(f => f.id));
      return venta(lineas.filter(l => ids.has(l.id))) > g.presupuestoNeto;
    }),
    // Con el presupuesto escrito por línea, el tope ya es solo el de las líneas que se ofertan.
    parcial: tope?.nivel === 'proyecto' && (grupos.some(g => g.ofertamos === false) || lineas.length < todas.length),
  });
  const conArchivo = (d: typeof documentos[number]) => d.documentos.length > 0 || d.estado === 'APROBADO';
  // Muchos anexos se hacen fuera y quedan solo en Documentos: se reconocen por su número.
  const urls = new Set(documentos.flatMap(d => d.documentos.map(x => x.url)));
  const enDocumentos = anexosEnDocumentos(documentosPropiosDeOferta(propios as DocPropio[]).filter(d => esDocumentoSuelto(d, urls)), documentos.filter(d => !conArchivo(d)).map(d => ({ id: d.itemId, titulo: d.titulo })));
  const nombres = (ls: typeof lineas) => ls.slice(0, 40).map(l => `${l.item} ${l.detalle ?? ''}`.trim().slice(0, 120));
  return {
    pendientes: { sinCosto: nombres(lineas.filter(l => !l.costoRegistradoNeto)), sinCotizacion: nombres(lineas.filter(l => !opciones.has(l.id))), sinAprobar: nombres(sinAprobar), sinFicha: sinFicha.slice(0, 40).map(o => String(o.proveedor || (o.documento ? `«${o.documento}»` : 'proveedor sin nombre'))) },
    productos: lineas.length,
    sinCosto: lineas.filter(l => !l.costoRegistradoNeto).length,
    sinCotizacion: lineas.filter(l => !opciones.has(l.id)).length,
    sinAprobar: sinAprobar.length,
    sinFicha: sinFicha.length, cotizaciones: porFicha.flat().length,
    trabajando: enCola.filter(f => urlsDocs.has(f.documento_url)).length + sinLeer.length,
    porUnir: sinAprobar.length ? solas.length : 0,
    porConfirmar: sinItem.filter(c => c.filaId).length - solas.length,
    cotizadosSinCosto: lineas.filter(l => !l.costoRegistradoNeto && opciones.has(l.id)).length,
    sinElegir: sinElegir.length,
    fichasSueltas: propios.filter(d => d.subcategoria === 'fichas_tecnicas' && !fichasEnUso.has(d.documento_url_local)).length,
    cotizados: lineas.filter(l => l.costoRegistradoNeto && opciones.has(l.id)).length,
    presupuesto,
    enAprobacion: sinAprobar.filter(l => con(l.id, 'en_aprobacion')).length,
    rechazados: rechazos.length,
    motivoRechazo: !permisos || permisos.auditor_compra || permisos.auditor_tecnico ? rechazos[0]?.motivo ?? null : null,
    aviso: todas.length && !sinAprobar.length && !auditor.puede ? auditor.mensaje : null,
    anexos: documentos.map(d => ({ titulo: d.titulo, listo: d.estado !== 'OBSERVADO' && (conArchivo(d) || enDocumentos.has(d.itemId)), observado: d.estado === 'OBSERVADO', archivo: enDocumentos.get(d.itemId) })),
  };
}
