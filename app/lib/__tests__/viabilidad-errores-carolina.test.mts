// Errores vistos al revisar las viabilidades de Carolina González (30-nov-2026): 2427-115, 1300-65 y 539119-105.
import test from 'node:test';
import assert from 'node:assert/strict';
import { detectarToleranciaPresupuesto, notaTolerancia, corregirTextosDeTope } from '../viabilidad-v4/presupuesto';
import { detectarTopeMultasPorcentaje, calcularMulta } from '../viabilidad-v4/multa';
import { depurarSubfactores } from '../criterios-verificacion';
import { calcularNivel } from '../score-viabilidad';
import { CONFIG_V4_DEFAULT } from '../viabilidad-v4/config';

const doc = (texto: string) => [{ nombre: 'bases.pdf', texto }];

test('«inadmisible si supera en más de 30 %» es un margen, no un tope duro', () => {
  const f = 'El presupuesto referencial es de $28.000.000.- impuestos incluidos. Aquellas ofertas que superen en más de un 30% el monto referencial señalado, serán declaradas inadmisibles.';
  assert.equal(detectarToleranciaPresupuesto(doc(f))?.pct, 30);
  assert.equal(detectarToleranciaPresupuesto(doc('c. Si la oferta excede en más de un 30% del presupuesto disponible, será rechazada.'))?.pct, 30);
  // la ampliación del contrato y un presupuesto excluyente a secas no son margen
  assert.equal(detectarToleranciaPresupuesto(doc('No podrá aumentarse el monto del contrato más allá de un 30% del monto contratado.')), null);
  assert.equal(detectarToleranciaPresupuesto(doc('Las ofertas que excedan el presupuesto disponible quedarán fuera de bases.')), null);
});

test('con margen, los textos de la IA que hablan de tope duro se quitan y queda la regla correcta', () => {
  const inf: any = { tarjeta_decision: { para_ganar: ['OFERTA EL MENOR PRECIO'], no_quedes_fuera: ['NO SUPERES EL PRESUPUESTO DISPONIBLE', 'FIRMA LOS ANEXOS'] },
    acciones_y_advertencias: { acciones: [], advertencias: [{ riesgo: 'Si la oferta excede el presupuesto queda fuera' }] } };
  corregirTextosDeTope(inf, notaTolerancia(30, 36_400_000));
  assert.equal(inf.tarjeta_decision.no_quedes_fuera.length, 2);
  assert.match(inf.tarjeta_decision.no_quedes_fuera[1], /MÁS DE 30 %.*36\.400\.000/);
  assert.deepEqual(inf.tarjeta_decision.para_ganar, ['OFERTA EL MENOR PRECIO']);
  assert.deepEqual(inf.acciones_y_advertencias.advertencias, []);
});

const informe = (lineas: number, porLinea: any[]) => ({
  adjudicacion: { resultado: 'POR_LINEAS' }, presupuesto: { bruto: 133_000_000, neto: 111_764_706, por_linea_interpretado: porLinea, cita: { verificada: true } },
  productos: { items: Array.from({ length: lineas }, (_, i) => ({ nombre: `Producto ${i + 1}`, linea: `L${i + 1}` })) },
  criterios_evaluacion: { criterios: [] }, requisitos_admisibilidad: { requisitos: [] }, exclusion: {}, plazos: {},
});

test('sin presupuesto por línea, el total no se muestra como presupuesto de cada línea (el nivel se calcula igual)', () => {
  const s = calcularNivel(informe(34, [{ numero: 1, neto: null }]), CONFIG_V4_DEFAULT, { codigo: '1300-65-LP26' });
  assert.equal(s.lineas.length, 34);
  assert.ok(s.lineas.every(l => l.presupuesto_neto === null && l.presupuesto_origen === 'TOTAL'));
  assert.equal(s.presupuesto_neto_orden, 111_764_706);
  assert.match(s.resumen_pantalla, /en total \(34 líneas sin presupuesto propio\).*34 productos/);
  assert.doesNotMatch(s.resumen_pantalla, /Línea 1/);
});

test('una sola línea sin monto propio sigue mostrando el total', () => {
  assert.equal(calcularNivel(informe(1, []), CONFIG_V4_DEFAULT, { codigo: '1-1-LP26' }).presupuesto_neto_orden, 111_764_706);
});

test('los puntajes de subcriterios que suman más que su criterio se muestran sin número', () => {
  const sub = (nombre: string, ef: number, rel = ef) => ({ nombre, ponderacion_efectiva: ef, ponderacion_relativa: rel });
  const c: any[] = [{ nombre: 'Sustentabilidad', ponderacion_efectiva: 2, subfactores: ['Gestión ambiental', 'Gestión de residuos', 'Sello Empresa Mujer', 'Sello 40 Horas'].map(n => sub(n, 1)) }];
  assert.deepEqual(depurarSubfactores(c, ['Sustentabilidad 2 puntos. Gestión ambiental, residuos, Sello Empresa Mujer y 40 horas: al menos una.']), ['Sustentabilidad']);
  assert.ok(c[0].subfactores.every((s: any) => s.ponderacion_efectiva === null));
  const bien: any[] = [{ nombre: 'Técnico', ponderacion_efectiva: 45, subfactores: [sub('Garantía', 25), sub('Plazo de entrega', 20)] }];
  assert.deepEqual(depurarSubfactores(bien, ['Garantía 25% | Plazo de entrega 20%']), []);
  assert.equal(bien[0].subfactores[0].ponderacion_efectiva, 25);
});

test('pesos «sobre 100» escritos en las bases se convierten al peso real', () => {
  const c: any[] = [{ nombre: 'Evaluación Técnica', ponderacion_efectiva: 40, subfactores: [
    { nombre: 'Garantía', ponderacion_efectiva: 60, ponderacion_relativa: 60 }, { nombre: 'Capacitación', ponderacion_efectiva: 40, ponderacion_relativa: 40 }] }];
  assert.deepEqual(depurarSubfactores(c, ['Garantía 60% \n Capacitación 40%']), []);
  assert.deepEqual(c[0].subfactores.map((s: any) => s.ponderacion_efectiva), [24, 16]);
});

test('el tope de multas en % del contrato se lee aunque haya otro tope en días', () => {
  const casos: [string, number][] = [
    ['El monto total de las multas aplicadas no podrá superar el 15% (quince por ciento) del valor total de la contratación.', 15],
    ['Las multas no podrán exceder, en su monto total al 30% del valor neto del contrato.', 30],
    ['El tope máximo para la aplicación de multas será el equivalente al 30% del monto total contratado.', 30],
  ];
  for (const [t, pct] of casos) assert.equal(detectarTopeMultasPorcentaje(doc(t))?.pct, pct, t);
  assert.equal(detectarTopeMultasPorcentaje(doc('Se aplicará una multa de 1% del valor del contrato por día de atraso.')), null);
  const base = { valor: 100_000, unidad: 'PESOS', tope: { valor: 60, unidad: 'días corridos' } };
  assert.equal(calcularMulta(base, { bruto: 85_626_843, neto: null }, null)?.tope_estimado, 6_000_000);
  assert.equal(calcularMulta({ ...base, tope_contrato: { pct: 5 } }, { bruto: 85_626_843, neto: null }, null)?.tope_estimado, 4_281_342);
});
