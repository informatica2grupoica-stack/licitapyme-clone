// Respaldo de la bandeja del EM. Correr con: npx tsx --test app/lib/__tests__/auditor-bandeja-em-core.test.mts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { respaldoDeOpcion, pideRevision } from '../auditor-bandeja-em-core';

const resp = (p: any) => ({ vigente: true, sostieneCosto: false, url: null, documentoUrl: null, documentoNombre: null, precioDeclarado: null, precioIva: 'incluido', cargadoAt: '2026-12-07 10:00:00', ...p });
const fila = (p: any) => ({ n: 1, requeridoTexto: 'AISI 304', veredicto: 'CUMPLE', estadoCelda: 'CUMPLE', rojo: true, confirmada: null, partes: [{ ofertadoValor: 'AISI 304', origen: 'FICHA', citaOriginal: 'acero AISI 304' }], ...p });

test('respaldo: precio del link con su captura, fichas, margen sobre la venta y lo que pide revisión', () => {
  const r = respaldoDeOpcion({
    respaldos: [resp({ id: 1, tipo: 'link_web', url: 'https://www.lacasita.cl/p', sostieneCosto: true, precioDeclarado: 1399024 }), resp({ id: 2, tipo: 'ficha_tecnica', documentoUrl: '/f.pdf', documentoNombre: 'ficha.pdf' })],
    capturas: [{ id: 9, respaldoId: 1, hayImagen: true, capturadoAt: '2026-12-07 11:00:00' }], correccionCosto: null, complementos: [], precioBase: null,
    verificacion: { costoNetoUnitario: 1175650, alertas: [{ nivel: 'info', mensaje: 'no va' }] },
    tecnico: { resultado: { alertas: [], filas: [fila({}), fila({ n: 2, confirmada: { por: 'Ana', motivo: 'proveedor lo confirmó' } })] } },
  } as any, { cantidad: 3, precioVentaUnitario: 1493076 });
  assert.equal(r.precio?.nombre, 'lacasita.cl');
  assert.equal(r.precio?.capturaId, 9);
  assert.equal(r.margenPct, 21.3);
  assert.deepEqual(r.fichas, [{ nombre: 'ficha.pdf', url: '/f.pdf' }]);
  assert.deepEqual(r.alertas, []);
  assert.deepEqual(r.requisitos.map(pideRevision), [false, true]);
});

test('respaldo: precio corregido a mano y sin ficha se avisan', () => {
  const r = respaldoDeOpcion({
    respaldos: [resp({ id: 1, tipo: 'link_web', url: 'https://x.cl', sostieneCosto: true, precioDeclarado: 100 })], capturas: [], complementos: [], precioBase: null,
    correccionCosto: { precio: 200, iva: 'neto', motivo: 'tomó otra medida', por: 'Ana', at: '2026-12-07' }, verificacion: null, tecnico: { resultado: null },
  } as any, { cantidad: 1, precioVentaUnitario: null });
  assert.equal(r.precio?.monto, 200);
  assert.equal(r.margenPct, null);
  assert.equal(r.alertas.length, 2);
});
