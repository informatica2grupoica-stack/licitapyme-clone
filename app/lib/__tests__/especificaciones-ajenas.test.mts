import test from 'node:test';
import assert from 'node:assert/strict';
import { seccionesDeEquipos, esTituloDe } from '../caracteristicas-seccion';
import { productosDeItem } from '../auditor-tecnico-core';
import { verificarCaracteristicasLiterales } from '../viabilidad-v4/productos';
import { LocalizadorCitas } from '../viabilidad-v4/citas';

// 633-90-LP26: al cable se le sumaron las especificaciones de los cinco productos siguientes.
const CABLE = 'Cable eléctrico R-VK, superflex para baterías 4AWG.';
const TERMINAL = 'Terminal eléctrico para batería, ojo de 8mm, para cable de 25mm2';
const SOLAR = 'Cable solar Bipolar 2x6mm';
const TEXTO = [CABLE, 'Características técnicas:', 'Sección: 25 mm2', 'Color: negro', 'Terminal para batería, 25 mm2, ojo 8 mm.', 'Cable solar fotovoltaico, bipolar 2x6.0 mm2, XLPO.',
  'Características técnicas:', 'Materia conductor: Cobre estañado', 'Forma: Flexible y multihilado'].join('\n');

test('la sección del cable termina donde empieza el siguiente producto, aunque las bases lo escriban distinto', () => {
  const sec = seccionesDeEquipos(TEXTO, [CABLE], [CABLE, TERMINAL, SOLAR]).get(CABLE)!;
  assert.match(sec, /Color: negro/);
  assert.doesNotMatch(sec, /Terminal|estañado/);
  assert.ok(esTituloDe('Set conector MC4 simple, para conectar paneles solares.', 'Conector MC4 1500VCC, kit par (macho – hembra)'));
  assert.ok(!esTituloDe('Tipo de terminal: M8', TERMINAL));
});

test('un informe ya guardado con especificaciones de otros productos las aparta y las declara', () => {
  const informe = { productos: { items: [
    { linea: 'L1', nombre: CABLE, caracteristicas: ['Material de cubierta: PVC', 'Terminal para batería, 25 mm2, ojo 8 mm', 'Materia conductor: Cobre estañado'] },
    { linea: 'L2', nombre: TERMINAL, caracteristicas: ['Ojo de 8 mm'] },
    { linea: 'L3', nombre: SOLAR, caracteristicas: ['Materia conductor: Cobre estañado'] },
  ] } };
  const p = productosDeItem(informe, 1).productos[0];
  assert.deepEqual(p.caracteristicas, ['Material de cubierta: PVC']);
  assert.equal(p.ajenas?.length, 2);
});

test('nombrar otro producto sin arrastrar sus datos no recorta nada', () => {
  const informe = { productos: { items: [
    { linea: 'L1', nombre: 'Bote de aluminio', caracteristicas: ['Eslora 4 m', 'Motor fuera de borda de 40 HP', 'Con remos'] },
    { linea: 'L2', nombre: 'Motor fuera de borda', caracteristicas: ['Cuatro tiempos'] },
  ] } };
  assert.equal(productosDeItem(informe, 1).productos[0].caracteristicas.length, 3);
});

test('los datos cortos escritos en las bases no se descartan', () => {
  const items = [{ nombre: CABLE, caracteristicas: ['Sección: 25 mm2', 'Color: negro', 'Sección: 99 mm2'] }];
  verificarCaracteristicasLiterales(items, new LocalizadorCitas([{ nombre: 'bases.docx', texto: TEXTO }] as any));
  assert.deepEqual(items[0].caracteristicas, ['Sección: 25 mm2', 'Color: negro']);
});
