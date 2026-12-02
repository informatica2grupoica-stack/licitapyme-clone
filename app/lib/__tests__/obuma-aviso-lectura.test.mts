// «Sincronizar con Obuma ahora» no puede decir «sincronizado» cuando Obuma no entregó todo (cupo diario, 1095439-8-LP26),
// ni borrar las facturas guardadas porque falló su lectura.
import test from 'node:test';
import assert from 'node:assert/strict';
import { avisoLecturaObuma, facturaAGuardar } from '../obuma-compras';

const CUPO = 'Error: Obuma /comprasOc.list.json: "Error 005... Bloqueo por exceder limite de consultas diario para el metodo : comprasOc.list"';

test('todo leído: sin aviso', () => {
  assert.equal(avisoLecturaObuma(null, [], [], null), undefined);
});

test('listado bloqueado por cupo', () => {
  const a = avisoLecturaObuma(CUPO, [], [], null)!;
  assert.match(a, /listado de órdenes de compra/);
  assert.match(a, /límite diario/);
});

test('líneas de una OC sin leer por otra falla', () => {
  const a = avisoLecturaObuma(null, ['4119'], [], 'TimeoutError')!;
  assert.match(a, /líneas de la OC 4119/);
  assert.match(a, /unos minutos/);
});

test('facturas sin leer: se avisa que se conservan', () => {
  assert.match(avisoLecturaObuma(null, [], ['4043'], CUPO)!, /facturas de la OC 4043; se conservan/);
});

test('si falla la lectura queda la factura guardada, y releer no borra la nota de crédito', () => {
  const previa = { tipoDcto: '33', folioDte: '82', total: 100, anulada: true } as any;
  const nueva = { tipoDcto: '33', folioDte: '82', total: 100 } as any;
  assert.equal(facturaAGuardar(undefined, previa), previa);
  assert.equal(facturaAGuardar(undefined, undefined), undefined);
  assert.equal(facturaAGuardar(nueva, previa)!.anulada, true);
  assert.equal(facturaAGuardar(nueva, undefined), nueva);
});
