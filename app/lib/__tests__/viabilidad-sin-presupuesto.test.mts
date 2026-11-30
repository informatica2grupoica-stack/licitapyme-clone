// Sin presupuesto declarado (3141-6-LE26 y 1376-22-LE26, 30-nov-2026).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { limpiarSinPresupuesto, detectarNotaDePedido, NOTA_ART_32 } from '../viabilidad-v4/presupuesto';

const portada = { frase: 'PRESUPUESTO PORTADA (API MP): reservado / no informado', numeral: 'PRESUPUESTO PORTADA (API MP)' };

test('sin total: sin ceros, nota del art. 32, cita de portada ni montos sueltos de la IA', () => {
  const inf: any = {
    presupuesto: { bruto: 0, neto: 0, caracter: 'NO_DECLARADO', nota_art_32: NOTA_ART_32, cita: portada, monto_texto: 'reservado / no informado' },
    atractivo: { presupuesto_neto: 28151.26, presupuesto_mostrar: '$33.500.000 IVA incl.', lectura_comercial: 'Suministro de planchas. El monto total es de $33.500.000 (IVA incluido). El plazo pesa 60 %.' },
  };
  assert.equal(limpiarSinPresupuesto(inf), true);
  assert.deepEqual(inf.presupuesto, { bruto: null, neto: null, caracter: 'NO_DECLARADO', monto_texto: '' });
  assert.deepEqual(inf.atractivo, { presupuesto_neto: null, presupuesto_mostrar: '', lectura_comercial: 'Suministro de planchas. El plazo pesa 60 %.' });
});

test('con presupuesto no se toca nada', () => {
  const inf: any = { presupuesto: { bruto: 5_000_000, neto: 4_201_681, nota_art_32: NOTA_ART_32 }, atractivo: { presupuesto_neto: 4_201_681 } };
  const antes = structuredClone(inf);
  assert.equal(limpiarSinPresupuesto(inf), false);
  assert.deepEqual(inf, antes);
});

test('la nota de pedido sale solo como mención', () => {
  const texto = '7.- La nota de pedido Interna N $ 004169 de fecha 20 de noviembre de 2026, de la Dirección de Desarrollo\nComunitario, por un monto de $ 33.500.000.- con imputación presupuestaria N $ 215.24.01.007; 8.- El Decreto';
  const m = detectarNotaDePedido([{ nombre: 'BASES.pdf', texto }]);
  assert.equal(m?.texto, 'Las bases mencionan una nota de pedido interna por $33.500.000; no dicen que sea el presupuesto de la licitación ni si incluye IVA.');
  assert.equal(detectarNotaDePedido([{ nombre: 'COSTEO_x.xlsx', texto }]), null);
  assert.equal(detectarNotaDePedido([{ nombre: 'B.pdf', texto: 'El presupuesto disponible es de $ 5.000.000.' }]), null);
});
