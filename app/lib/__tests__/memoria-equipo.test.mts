import { test } from 'node:test';
import assert from 'node:assert/strict';
import { claveDecision, lineaPorMemoria, memoriaParaIA, mismaExigencia, mismoOfrecido, motivoUtil, precedentesDe, textoPrecedente, type DecisionEquipo } from '../memoria-equipo-core';
import { choqueDeMaterial, respuestaCorta } from '../respuesta-corta-core';

const d = (p: Partial<DecisionEquipo>): DecisionEquipo => {
  const x = { tipo: 'ACEPTADO' as const, negocioId: 1, licitacion: '100-1-LE26', pedido: 'Generador a gasolina Bauker, partida eléctrica, 6.000 W', ofrecido: 'GDA6500E Generador a gasolina Daewoo', proveedor: 'CGC SpA', motivo: null, por: null, fecha: '2026-11-10', ...p };
  return { ...x, clave: claveDecision(x.tipo, x.negocioId, x.pedido, x.ofrecido) };
};

test('63 mm y 75 mm no son la misma exigencia ni el mismo producto, en los dos sentidos', () => {
  const a = 'Tubería HDPE de 63 mm, PE100, PN10 (R/100).', b = 'Tubería HDPE de 75 mm, PE100, PN10 (R/50).';
  assert.equal(mismaExigencia(a, b), false); assert.equal(mismaExigencia(b, a), false); assert.equal(mismaExigencia(a, a), true);
  assert.equal(mismoOfrecido('Tubería HDPE 63 mm PE100 PN10', 'Tubería HDPE 75 mm PE100 PN10'), false);
});

test('el mismo modelo se reconoce aunque el nombre cambie; un nombre genérico no alcanza', () => {
  assert.equal(mismoOfrecido('GDA6500E Generador a gasolina Daewoo', 'DAEWOO GDA6500E'), true);
  assert.equal(mismoOfrecido('Medidor de agua 1/2"', 'Nereus Medidor de agua velocidad'), false);
});

test('lo decidido aparece con la licitación y la fecha, y lo más nuevo primero', () => {
  const viejo = d({ fecha: '2026-10-01', licitacion: '99-1-LE26', negocioId: 2 }), nuevo = d({});
  const r = precedentesDe({ pedido: 'Generador a gasolina partida eléctrica 6.000 W', ofrecido: 'Generador Daewoo GDA6500E' }, [viejo, nuevo]);
  assert.deepEqual(r.map(x => x.licitacion), ['100-1-LE26', '99-1-LE26']);
  assert.match(textoPrecedente(r[0]), /ya lo eligió.*100-1-LE26 \(10-11-2026\)/);
  assert.equal(precedentesDe({ pedido: 'Taladro percutor 13 mm', ofrecido: 'Generador Daewoo GDA6500E' }, [nuevo]).length, 0, 'para otra cosa no cuenta');
});

test('una corrección de IVA vale para el proveedor; una de precio, solo para ese producto', () => {
  const iva = d({ tipo: 'CORRECCION', pedido: '', ofrecido: '', proveedor: 'Hidrochile SpA', motivo: 'la cotización trae el precio con IVA' });
  const precio = d({ tipo: 'CORRECCION', ofrecido: '', proveedor: 'Hidrochile SpA', motivo: 'el precio era por rollo de 100 m', licitacion: '101-1-LE26' });
  assert.deepEqual(precedentesDe({ pedido: 'Taladro percutor', ofrecido: 'x', proveedor: 'HIDROCHILE SPA' }, [iva, precio]).map(x => x.motivo), [iva.motivo]);
  assert.equal(precedentesDe({ pedido: 'Taladro percutor', ofrecido: 'x', proveedor: 'Otra Ltda' }, [iva]).length, 0);
});

test('la memoria propone una línea solo si apunta a una', () => {
  const l = [{ filaId: 'a', detalle: 'Generador a gasolina Bauker, partida eléctrica, 6.000 W' }, { filaId: 'b', detalle: 'Taladro percutor' }];
  assert.equal(lineaPorMemoria('DAEWOO GDA6500E', l, [d({})])?.filaId, 'a');
  assert.equal(lineaPorMemoria('DAEWOO GDA6500E', [...l, { ...l[0], filaId: 'c' }], [d({})]), null, 'dos iguales: elige la persona');
  assert.equal(lineaPorMemoria('DAEWOO GDA6500E', l, [d({ tipo: 'DESCARTADO', motivo: 'no cumple la potencia' })]), null, 'un descarte no propone');
});

test('los motivos que no hablan del producto no enseñan nada', () => {
  assert.equal(motivoUtil('error'), false); assert.equal(motivoUtil('Emparejada con la línea equivocada: se quitó'), false); assert.equal(motivoUtil('auditoría (prueba) de costos'), false);
  assert.equal(motivoUtil('No cumple el caudal mínimo de las bases'), true);
});

test('semáforo: rojo solo con una razón concreta; nunca verde', () => {
  assert.equal(choqueDeMaterial('Válvula de bronce 1"', 'Válvula de latón 1"'), 'Piden bronce y ofrecen latón.');
  assert.equal(choqueDeMaterial('Válvula de bronce', 'Válvula bronce'), null);
  assert.equal(respuestaCorta({ pedido: 'Válvula de bola bronce 1"', ofrecido: 'Válvula de bola latón 1"', duda: 'x', precedentes: [] }).luz, 'rojo');
  // Vicuña: nueve fichas de coplas de 20 a 110 mm, todas sugeridas con «confianza alta» para la de 110.
  const copla = (n: string) => respuestaCorta({ pedido: 'Copla hidráulica PVC de 110 mm, largo de 60 cm.', ofrecido: `${n} caja 300 mm`, nombre: n, duda: 'x', precedentes: [] });
  assert.equal(copla('Hoffens COPLA PVC 20 MM CEMENTAR').luz, 'rojo');
  assert.equal(copla('Hoffens COPLA PVC 110 MM CEMENTAR').luz, 'amarillo');
  assert.equal(copla('Copla PVC de 20 mm a 315 mm').luz, 'amarillo', 'un catálogo con todas las medidas la cubre');
  const no = d({ tipo: 'DESCARTADO', motivo: 'No cumple el caudal', fecha: '2026-10-01' }), si = d({ fecha: '2026-12-01' });
  const base = { pedido: 'Generador a gasolina 6.000 W', ofrecido: 'Generador a gasolina Daewoo', duda: 'Otra marca' };
  assert.equal(respuestaCorta({ ...base, precedentes: [no] }).luz, 'rojo');
  assert.equal(respuestaCorta({ ...base, precedentes: [si, no] }).luz, 'amarillo', 'se aceptó después');
  assert.equal(respuestaCorta({ ...base, precedentes: [si] }).luz, 'amarillo', 'aceptado antes no aprueba ahora');
});

test('a la IA le llega solo lo que calza con lo que se le pregunta', () => {
  assert.equal(memoriaParaIA(['Taladro Bosch GSB13'], [d({})]), '');
  assert.match(memoriaParaIA(['DAEWOO GDA6500E'], [d({})]), /aceptado en 100-1-LE26/);
});
