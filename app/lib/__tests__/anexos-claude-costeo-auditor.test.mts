// Costeo y Auditor para el conector de Claude: margen, líneas bajas, permisos de lectura y resumen del Auditor.
//   npx tsx --test app/lib/__tests__/anexos-claude-costeo-auditor.test.mts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resumenCosteo } from '../anexos-claude-costeo-core';
import { resumenAuditor } from '../anexos-claude-auditor-core';

const fila = (o: Record<string, unknown>) => ({
  id: 'x', item: 1, lineaReal: 1, detalle: 'Producto A', unidad: 'UN', skuProveedor: '', cantidad: 10, valorConIva: 11_900,
  costoRealUnitario: null, link1: '', link2: '', link3: '', ...o,
});
const estado = (filas: unknown[], extra: Record<string, unknown> = {}) => ({
  modalidad: 'por_linea', margenVenta: 27, grupos: [{ nombre: 'LINEA1', linea: 1, ofertamos: true, filas, ...extra }],
}) as never;

test('costeo: costo = valor c/IVA ÷ 1,19 y margen sobre la venta (27 % de recargo ≈ 21,3 %)', () => {
  const r = resumenCosteo(estado([fila({})]), { verCostoReal: false });
  const l = r.lineas[0];
  assert.equal(l.costo_unitario_neto, 10_000);
  assert.equal(l.precio_unitario_venta_neto, 12_700);
  assert.equal(l.margen_sobre_venta_pct, 21.3);
  assert.equal(l.margen_bajo, false);
  assert.equal(r.totales.venta_neta, 127_000);
  assert.equal(r.totales.costo_neto, 100_000);
});

test('costeo: una línea con recargo bajo se marca como margen bajo y respeta el mínimo pedido', () => {
  const e = estado([fila({ margenVenta: 10 })]);
  assert.equal(resumenCosteo(e, { verCostoReal: false }).lineas[0].margen_bajo, true);
  assert.equal(resumenCosteo(e, { verCostoReal: false, margenMinimo: 5 }).lineas[0].margen_bajo, false);
  assert.equal(resumenCosteo(e, { verCostoReal: false }).lineas_con_margen_bajo, 1);
});

test('costeo: el costo real solo lo ve quien trabaja el costeo', () => {
  const e = estado([fila({ costoRealUnitario: 9_000 })]);
  assert.equal('costo_real_unitario_neto' in resumenCosteo(e, { verCostoReal: false }).lineas[0], false);
  assert.equal(resumenCosteo(e, { verCostoReal: true }).lineas[0].costo_real_unitario_neto, 9_000);
});

test('costeo: lo que no se oferta no entra; los costos adicionales bajan el margen total; sin precio se avisa', () => {
  const e = {
    modalidad: 'por_linea', margenVenta: 27, grupos: [
      { nombre: 'LINEA1', linea: 1, ofertamos: true, filas: [fila({}), fila({ item: 2, detalle: 'Sin precio', valorConIva: null }), fila({ item: 3, esCostoAdicional: true, costoAdicionalNeto: 20_000, detalle: 'Flete' })] },
      { nombre: 'LINEA2', linea: 2, ofertamos: false, filas: [fila({ item: 1, detalle: 'No ofertada' })] },
    ],
  } as never;
  const r = resumenCosteo(e, { verCostoReal: false });
  assert.equal(r.lineas.some(l => l.detalle === 'No ofertada'), false);
  assert.equal(r.totales.costos_adicionales_neto, 20_000);
  assert.equal(r.totales.costo_neto, 120_000);
  assert.deepEqual(r.lineas_sin_costo_cargado, ['Sin precio']);
});

const dto = {
  migracionPendiente: false, activo: true, avance: { puede: true, mensaje: '' },
  documentosOferta: [
    { itemId: 1, bloque: 'ADMINISTRATIVO', titulo: 'Anexo 1', criticidad: 'ADMISIBILIDAD_DURA', estado: 'PENDIENTE', documentos: [] },
    { itemId: 2, bloque: 'ADMINISTRATIVO', titulo: 'Anexo 2', criticidad: '', estado: 'CARGADO', documentos: [{ id: 1, nombre: 'a.docx', url: 'u' }] },
  ],
  lineas: [{ filaId: 'f1', item: 3, detalle: 'Guantes', noOfertada: false, motivoNoOfertada: null, opcionAprobadaId: 9, producto: 'MARCA SECRETA XL', proveedor: 'Prov SA', revisada: true, revisadaAt: null, revisadaPorNombre: null, errorRevision: null }],
  items: [
    { id: 1, filaId: 'f1', origen: 'ia', materia: 'garantia', exigeBaseLiteral: '12 meses', fuenteBases: 'p.3', seCompromete: '12 meses', cuantificacion: '12 meses', criticidad: 'INADMISIBLE', costoAsociadoId: null, confirmado: false, confirmadoPorNombre: null, confirmadoAt: null, noAplica: false, nota: null, costo: null },
    { id: 2, filaId: 'f1', origen: 'ia', materia: 'plazo', exigeBaseLiteral: '10 días', fuenteBases: 'p.4', seCompromete: '10 días', cuantificacion: '', criticidad: 'ALTA', costoAsociadoId: null, confirmado: true, confirmadoPorNombre: 'Ana', confirmadoAt: null, noAplica: false, nota: null, costo: null },
  ],
  certificado: { limpio: false, total: 2, cumplidas: 1, noCumplidas: 0, pendientes: 1, lineas: [{ filaId: 'f1', linea: 3, detalle: 'Guantes', producto: 'MARCA SECRETA XL', opcionId: 9, sinOpcion: false, cumplidas: 1, noCumplidas: 0, pendientes: 1, requiereSegundaPasada: true, causales: [
    { linea: 3, filaId: 'f1', opcionId: 9, item: 1, causal: 'Talla XL', fuente: 'p.2', criticidadSospechosa: false, estado: 'PENDIENTE', motivoPendiente: 'SEGUNDA_PASADA', rutaCierre: 'Correr la segunda pasada', evidencia: '' },
    { linea: 3, filaId: 'f1', opcionId: 9, item: 2, causal: 'Sin látex', fuente: 'p.2', criticidadSospechosa: false, estado: 'CUMPLIDA', motivoPendiente: null, rutaCierre: '', evidencia: '' },
  ] }] },
  candado: { puedeGenerarAnexos: false, causales: [{ codigo: 'X', descripcion: '1 compromiso sin confirmar', rutaDesbloqueo: 'Confirmarlo en Pre-postulación' }], alertas: [{ nivel: 'amarillo', texto: 'Aviso', veces: 2 }], resumen: { confirmados: 1, abiertos: 1, noAplica: 0, total: 2 } },
  costosAsociados: { total: 0, sinEstimar: 0 },
} as never;

test('auditor: causales abiertas, compromisos sin confirmar y documentos sin archivo', () => {
  const r = resumenAuditor(dto);
  assert.equal(r.admisibilidad.causales_abiertas.length, 1);
  assert.equal(r.admisibilidad.causales_abiertas[0].como_cerrarla, 'Correr la segunda pasada');
  assert.equal(r.compromisos_tecnico_administrativos.abiertos, 1);
  assert.equal(r.compromisos_tecnico_administrativos.abiertos_detalle[0].linea, 3);
  assert.deepEqual(r.documentos_sin_archivo, ['Anexo 1']);
  assert.equal(r.candado.puede_generar_anexos, false);
  assert.equal(r.candado.alertas[0].veces, 2);
});

test('auditor: sin opciones aprobadas no dice «limpia» ni «puede»: avisa que no se ha evaluado (1426039-8-LE26)', () => {
  const r = resumenAuditor({ ...(dto as object), activo: false, certificado: { limpio: true, total: 0, cumplidas: 0, noCumplidas: 0, pendientes: 0, lineas: [] } } as never);
  assert.equal(r.admisibilidad.limpia, null);
  assert.equal(r.candado.puede_generar_anexos, null);
  assert.match(String(r.aviso), /no se ha evaluado/);
});

test('auditor: nunca entrega marca ni modelo del producto', () => {
  assert.equal(JSON.stringify(resumenAuditor(dto)).includes('MARCA SECRETA'), false);
});
