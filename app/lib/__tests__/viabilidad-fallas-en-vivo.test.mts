// Fallas vistas en el re-análisis real y en la consola del VPS el 30-nov-2026.
import test from 'node:test';
import assert from 'node:assert/strict';
import { sumarFaltantesDeTabla } from '../manifiesto-por-linea';
import { aplanarGrupos } from '../criterios-verificacion';
import { sePuedeRearmarPorLinea, fusionarConViabilidad } from '../costeo-editor-fusion';
import { CORTE_MS, cortadaPorSaldo, marcarSinSaldo, colaEnPausaPorSaldo, marcarAnalisisCaidoPorSaldo, esMensajeSinSaldo, reiniciarEstadoSaldo } from '../ia-saldo';
import { conTurno, situacionTurnos } from '../viabilidad-turnos';

const m = (linea: number, descripcion: string, cantidad: number | null) => ({ linea, descripcion, cantidad });

test('lo que la tabla de la línea 1 trae y la lista no, se suma a la línea 1', () => {
  const lista = [m(1, 'CAMIONETA 4X2', 3), m(1, 'BALIZA', 3), m(1, 'RADIO COMUNICADORES', 3), m(1, 'CÁMARA VEHICULAR', 3), m(2, 'VEHÍCULO SEDAN', 3), m(2, 'BALIZA', 3)];
  const tabla = [['BALIZA', 3], ['RADIO COMUNICADORES', 3], ['CÁMARA VEHICULAR', 3], ['BALIZA PARA MOTOCICLETA', 1], ['MALETA TRASERA', 1], ['MALETA TRASERA', 1]]
    .map(([descripcion, cantidad]) => ({ descripcion: String(descripcion), cantidad: Number(cantidad) }));
  const r = sumarFaltantesDeTabla(lista, tabla, 'EETT_LINEA_1.pdf', (descripcion, cantidad, linea) => m(linea, descripcion, cantidad));
  assert.deepEqual(r.agregados, ['BALIZA PARA MOTOCICLETA', 'MALETA TRASERA', 'MALETA TRASERA (2)']);
  assert.deepEqual(r.manifiesto.map(x => x.linea), [1, 1, 1, 1, 1, 1, 1, 2, 2]);
});

test('sin línea en el nombre del documento, o con una tabla que no es la misma lista, no se suma nada', () => {
  const lista = [m(1, 'BALIZA', 3), m(2, 'SEDAN', 3)];
  const tabla = [{ descripcion: 'Silla', cantidad: 1 }, { descripcion: 'Mesa', cantidad: 1 }, { descripcion: 'Estante', cantidad: 1 }];
  const crear = (d: string, c: number | null, l: number) => m(l, d, c);
  assert.equal(sumarFaltantesDeTabla(lista, tabla, 'bases.pdf', crear).agregados.length, 0);
  assert.equal(sumarFaltantesDeTabla(lista, tabla, 'EETT_LINEA_1.pdf', crear).agregados.length, 0);
});

test('los grupos se muestran como sus criterios; una jerarquía con nombre propio no se toca', () => {
  const sub = (nombre: string, p: number) => ({ nombre, ponderacion_efectiva: p });
  const grupo = (nombre: string, p: number, subfactores: any[]) => ({ nombre, ponderacion_nominal: p, ponderacion_efectiva: p, subfactores });
  const r = aplanarGrupos([grupo('ECONÓMICO', 50, [sub('Oferta Económica', 50)]), grupo('TÉCNICO', 47, [sub('Garantía de los vehículos', 20), sub('Plazo de Entrega', 18), sub('Integridad', 9)]), grupo('COMPLEMENTARIOS', 3, [sub('Sustentabilidad', 3)])]);
  assert.deepEqual(r.map(c => [c.ponderacion_nominal, c.tema]), [[50, 'PRECIO'], [20, 'GARANTIA'], [18, 'PLAZO_ENTREGA'], [9, 'OTRO'], [3, 'OTRO']]);
  const propia = [grupo('Calidad del servicio', 40, [sub('a', 20), sub('b', 20)])];
  assert.equal(aplanarGrupos(propia), propia);
  const noSuma = [grupo('TÉCNICO', 47, [sub('a', 20), sub('b', 20)])];
  assert.equal(aplanarGrupos(noSuma), noSuma);
});

const fila = (detalle: string, lineaReal: number | null, extra: any = {}) => ({ id: detalle + lineaReal, item: 1, detalle, lineaReal, cantidad: 3, unidad: '', skuProveedor: '', valorConIva: null, costoRealUnitario: null, link1: '', link2: '', link3: '', ...extra });
const estado = (modalidad: any, grupos: any[]) => ({ modalidad, margenVenta: 30, grupos });
const hoja = (nombre: string, linea: number | null, filas: any[]) => ({ nombre, linea, ofertamos: true, filas });
const POR_LINEA = estado('por_linea', [hoja('LINEA1', 1, [fila('Radio comunicadores', 1)]), hoja('LINEA2', 2, [fila('Radio comunicadores', 2)])]);

test('el costeo de una hoja que nadie trabajó se rearma al pasar a por línea; con un precio, no', () => {
  assert.equal(sePuedeRearmarPorLinea(estado('suma_alzada', [hoja('Costeo', null, [fila('Radio comunicadores', 1)])]), POR_LINEA), true);
  assert.equal(sePuedeRearmarPorLinea(estado('suma_alzada', [hoja('Costeo', null, [fila('Radio comunicadores', 1, { valorConIva: 1000 })])]), POR_LINEA), false);
  assert.equal(sePuedeRearmarPorLinea(estado('suma_alzada', [hoja('Costeo', null, [fila('Flete', null)])]), POR_LINEA), false);
  assert.equal(sePuedeRearmarPorLinea(POR_LINEA, POR_LINEA), false);
});

test('el mismo nombre en dos líneas son dos filas del costeo', () => {
  const r = fusionarConViabilidad(estado('por_linea', [hoja('LINEA1', 1, [fila('Radio comunicadores', 1)])]), POR_LINEA);
  assert.equal(r.agregados, 1);
  assert.deepEqual(r.estado.grupos.map(g => g.filas.length), [1, 1]);
});

test('el corte por falta de saldo caduca solo', () => {
  reiniciarEstadoSaldo();
  marcarSinSaldo('ocr', 1000);
  assert.equal(cortadaPorSaldo('ocr', 1000 + CORTE_MS - 1), true);
  assert.equal(cortadaPorSaldo('ocr', 1000 + CORTE_MS), false);
  assert.equal(cortadaPorSaldo('texto', 1001), false);
  assert.equal(colaEnPausaPorSaldo(5000), false);
  marcarAnalisisCaidoPorSaldo(5000);
  assert.equal(colaEnPausaPorSaldo(5001), true);
  assert.equal(colaEnPausaPorSaldo(5000 + 11 * 60_000), false);
  assert.equal(esMensajeSinSaldo('429 Insufficient balance or no resource package. Please recharge.'), true);
  assert.equal(esMensajeSinSaldo('429 rate limit'), false);
  reiniciarEstadoSaldo();
});

test('turnos: tope general, una empresa no ocupa todo, entra primero la que menos tiene y no hay doble fila', async () => {
  const antes = process.env.VIABILIDAD_MAX_SIMULTANEAS;
  process.env.VIABILIDAD_MAX_SIMULTANEAS = '3';
  const partidos: string[] = [];
  const abiertos = new Map<string, () => void>();
  const pausa = () => new Promise(r => setTimeout(r, 5));
  const lanzar = (cod: string, cliente: number) => conTurno(cod, cliente, () => conTurno(cod, cliente, () => new Promise<void>(fin => { partidos.push(cod); abiertos.set(cod, fin); })));
  const todos = [lanzar('A1', 5), lanzar('A2', 5), lanzar('A3', 5), lanzar('A4', 5)];
  await pausa();
  assert.deepEqual(partidos, ['A1', 'A2']); // un cliente deja un turno libre
  todos.push(lanzar('B1', 2));
  await pausa();
  assert.deepEqual(partidos, ['A1', 'A2', 'B1']);
  todos.push(lanzar('C1', 3));
  await pausa();
  abiertos.get('A1')!(); await pausa();
  assert.deepEqual(partidos.slice(3), ['C1']); // la 3 no tenía nada corriendo: pasa antes que A3, que llegó antes
  for (let i = 0; i < 8; i++) { for (const f of abiertos.values()) f(); await pausa(); }
  await Promise.all(todos);
  assert.equal(partidos.length, 6);
  assert.deepEqual(situacionTurnos(), { corriendo: 0, esperando: 0, maximo: 3 });
  // Grupo ICA (empresa 1, la plataforma) sí puede usar los 3 turnos
  partidos.length = 0;
  const ica = ['I1', 'I2', 'I3', 'I4'].map(c => lanzar(c, 1));
  await pausa();
  assert.deepEqual(partidos, ['I1', 'I2', 'I3']);
  for (let i = 0; i < 8; i++) { for (const f of abiertos.values()) f(); await pausa(); }
  await Promise.all(ica);
  // un análisis que falla también suelta su turno
  await assert.rejects(conTurno('X', 1, async () => { throw new Error('x'); }));
  assert.equal(situacionTurnos().corriendo, 0);
  if (antes === undefined) delete process.env.VIABILIDAD_MAX_SIMULTANEAS; else process.env.VIABILIDAD_MAX_SIMULTANEAS = antes;
});
