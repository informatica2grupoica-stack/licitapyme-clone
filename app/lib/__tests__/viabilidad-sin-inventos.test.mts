// Casos reales del 30-nov-2026: 3920-26-LR26 y 324-57-LP26 (criterios inventados, línea perdida, total de una sola línea).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { verificarPonderaciones, comprobarCriterios, seccionDePonderaciones, traePautaDeEvaluacion } from '../criterios-verificacion';
import { pareceTablaDeRequisitos, lineasEsperadas, completarLineas, comprobarProducto } from '../manifiesto-por-linea';
import { parsearPlanillaCosteo } from '../planilla-costeo-parser';
import { totalQueEsUnaSolaLinea } from '../viabilidad-v4/presupuesto';

const BASES_3920 = `## 12.3. DE LA EVALUACION
Factores:
<table border="1"><tr><td>ITEM</td><td>PORCENTAJE</td></tr><tr><td>A.- OFERTA ECONOMICA</td><td>35%</td></tr><tr><td>B.- SERVICIOS ADICIONALES SIN COSTO</td><td>20%</td></tr><tr><td>C.- SERVICIO TÉCNICO Y DE REPUESTOS</td><td>20%</td></tr><tr><td>D.- EXPERIENCIA</td><td>10%</td></tr><tr><td>E.- PLAZO DE ENTREGA</td><td>5%</td></tr><tr><td>F.- PROGRAMA DE INTEGRIDAD</td><td>5%</td></tr><tr><td>G.- CUMPLIMIENTO DE REQUISITOS FORMALES</td><td>5%</td></tr><tr><td>TOTAL</td><td>100%</td></tr></table>`;

const crit = (nombre: string, n: number, tema = 'OTRO') => ({ nombre, tema, ponderacion_nominal: n, ponderacion_efectiva: n, forma_aplicacion: 'x 0,40' });
const INVENTADOS = [crit('Oferta Económica', 40, 'PRECIO'), crit('Garantía Técnica', 15, 'GARANTIA'), crit('Plazo de Entrega', 30, 'PLAZO_ENTREGA'),
  crit('Experiencia en contratos similares', 10), crit('Requisitos Formales', 3), crit('Integridad', 2)];
const REALES = [['Oferta Económica', 35, 'PRECIO'], ['Servicios Adicionales sin Costo', 20, 'OTRO'], ['Servicio Técnico y de Repuestos', 20, 'OTRO'],
  ['Experiencia', 10, 'OTRO'], ['Plazo de Entrega', 5, 'PLAZO_ENTREGA'], ['Programa de Integridad', 5, 'OTRO'], ['Cumplimiento de Requisitos Formales', 5, 'OTRO']] as const;

test('las ponderaciones del ejemplo no pasan; las de las bases sí', () => {
  assert.equal(verificarPonderaciones(INVENTADOS, [BASES_3920]).ok, false);
  assert.equal(verificarPonderaciones(REALES.map(([n, p, t]) => crit(n, p, t)), [BASES_3920]).ok, true);
});

test('tabla sin «%» y un «<» suelto antes no borran la pauta', () => {
  const t = 'Entrega < 5 días.\nCRITERIOS DE EVALUACIÓN PUNTAJE\nOferta Económica 60\nPlazo de Entrega 25\nGarantía del producto 15\n> fin';
  assert.equal(verificarPonderaciones([crit('Oferta Económica', 60, 'PRECIO'), crit('Plazo de Entrega', 25, 'PLAZO_ENTREGA'), crit('Garantía del producto', 15, 'GARANTIA')], [t]).ok, true);
});

test('con relectura comprobada se reemplaza la lista y no se arrastra nada de la inventada', async () => {
  const r = await comprobarCriterios({ criterios: INVENTADOS }, [BASES_3920], async () =>
    REALES.map(([nombre, ponderacion_pct, tema]) => ({ nombre, ponderacion_pct, tema })));
  assert.equal(r.estado, 'releido');
  assert.deepEqual(r.criterios_evaluacion.criterios.map((c: any) => c.ponderacion_nominal), [35, 20, 20, 10, 5, 5, 5]);
  assert.ok(r.criterios_evaluacion.criterios.every((c: any) => c.forma_aplicacion === ''));
});

test('si la relectura tampoco se puede comprobar, no se muestra ningún porcentaje', async () => {
  const r = await comprobarCriterios({ criterios: INVENTADOS }, [BASES_3920], async () => [{ nombre: 'Precio', ponderacion_pct: 70 }, { nombre: 'Plazo', ponderacion_pct: 30 }]);
  assert.equal(r.estado, 'sin_respaldo');
  assert.deepEqual(r.criterios_evaluacion.criterios, []);
  assert.equal(r.criterios_evaluacion.suma_valida, false);
});

test('un solo criterio sin respaldo: se oculta solo ese número', async () => {
  const lista = [...REALES.slice(0, 6).map(([n, p, t]) => crit(n, p, t)), crit('Sello verde', 17)];
  const r = await comprobarCriterios({ criterios: lista }, ['sin titulo: ' + BASES_3920.replace(/EVALUACION/g, '')], async () => []);
  assert.equal(r.estado, 'sin_respaldo');
  assert.equal(r.criterios_evaluacion.criterios[0].ponderacion_nominal, 35);
  assert.equal(r.criterios_evaluacion.criterios[6].ponderacion_nominal, 0);
  assert.equal(r.criterios_evaluacion.criterios[6].ponderacion_sin_respaldo, 17);
});

test('la pauta se reconoce y se recorta para releerla', () => {
  assert.equal(traePautaDeEvaluacion(BASES_3920), true);
  assert.ok(seccionDePonderaciones(['relleno '.repeat(3000) + BASES_3920])?.includes('SERVICIOS ADICIONALES'));
});

test('ningún prompt trae ponderaciones de ejemplo', () => {
  for (const f of ['../viabilidad-v4/prompt-v4.ts', '../cv/v4/prompt-v4.ts', '../viabilidad-ia.ts', '../cv/viabilidad-ia.ts']) {
    const s = readFileSync(new URL(f, import.meta.url), 'utf8');
    assert.doesNotMatch(s, /ECON[ÓO]MICA \d+ PTOS|x 100 x 0,\d\d|"ponderacion_pct":\d/, f);
  }
});

test('mismo nombre con otra ficha son dos productos', () => {
  const fila = (n: string, c: number, f: string) => `<tr><td>${n}</td><td>${c}</td><td>${f}</td></tr>`;
  const ficha32 = 'Capacidad 32 litros o superior, material PP inyectado en alta presión, base universal con llaves';
  const ficha55 = 'Capacidad 55 litros o superior, polímero de alta resistencia, sistema de cierre seguro y llaves';
  const filas = ['Baliza', 'Casco', 'Parrilla', 'Brandeo', 'Radio', 'Cámara', 'Foco'].map(n => fila(n, 1, 'según norma'));
  const texto = `<table><tr><td>Producto</td><td>Cantidad</td><td>especificaciones</td></tr>${filas.join('')}${fila('Maleta trasera', 1, ficha32)}${fila('Maleta trasera', 1, ficha55)}${fila('Maleta trasera', 1, ficha55)}</table>`;
  const r = parsearPlanillaCosteo([{ nombre: 'EETT_LINEA_1.pdf', texto }]);
  assert.equal(r?.items.filter(i => i.descripcion === 'Maleta trasera').length, 2);
});

test('una tabla de requisitos técnicos no es una lista de productos', () => {
  const requisitos = ['Peso En el rango entre los 9.096 kg a los 10.248 kg', 'Piso Espesor mínimo 8 mm', 'Peso eje delantero Mínimo 3.400 Kg.',
    'Estructura de puerta Espesor Mínimo 6 mm', 'Neumáticos técnicamente similar o superior', 'Angulación máxima de la hoja', 'Transceptor base']
    .map(descripcion => ({ descripcion }));
  assert.equal(pareceTablaDeRequisitos(requisitos), true);
  assert.equal(pareceTablaDeRequisitos(['Baliza', 'Radio comunicador', 'Casco', 'Maleta 32 litros o superior', 'Brandeo'].map(descripcion => ({ descripcion }))), false);
});

test('las líneas esperadas salen del presupuesto o de los nombres de documento', () => {
  assert.deepEqual(lineasEsperadas([], ['EETT_LINEA_1.pdf', 'EETT_LINEA_2.pdf', 'bases.pdf']), [1, 2]);
  assert.deepEqual(lineasEsperadas([1, 2], ['ET.pdf']), [1, 2]);
  assert.deepEqual(lineasEsperadas([1], ['linea de base.pdf']), []);
});

test('un producto solo entra si está copiado de las bases; la cantidad que no está queda vacía', () => {
  const planos = ['Se solicita la adquisición de 03 autos tipo sedan nuevos, sin uso'];
  const frase = 'Se solicita la adquisición de 03 autos tipo sedan nuevos';
  assert.equal(comprobarProducto({ linea: 2, nombre: 'Auto tipo sedan', cantidad: 3, frase }, planos)?.cantidad, 3);
  // La IA dice 8 pero la frase dice «03»: vale lo escrito. Sin cantidad escrita, queda vacía.
  assert.equal(comprobarProducto({ linea: 2, nombre: 'Auto tipo sedan', cantidad: 8, frase }, planos)?.cantidad, 3);
  assert.equal(comprobarProducto({ linea: 2, nombre: 'Auto tipo sedan', cantidad: 8, frase: 'autos tipo sedan nuevos, sin uso' }, planos)?.cantidad, null);
  assert.equal(comprobarProducto({ linea: 2, nombre: 'Dron de vigilancia', cantidad: 1, frase: 'adquisición de 1 dron' }, planos), null);
});

test('si falta la línea 2 se lee por línea y lo no comprobado se descarta', async () => {
  const docs = ['Línea 1: 3 BALIZA. Línea 2: Se solicita la adquisición de 03 autos tipo sedan nuevos.'];
  const r = await completarLineas([{ linea: 1, descripcion: 'BALIZA' }], [1, 2], docs, async () => [
    { linea: 2, nombre: 'Auto tipo sedan', cantidad: 3, frase: '03 autos tipo sedan nuevos' },
    { linea: 2, nombre: 'Lancha', cantidad: 1, frase: '1 lancha de rescate' },
  ], p => ({ linea: p.linea, descripcion: p.nombre }));
  assert.deepEqual(r.manifiesto.map(m => `${m.linea}:${m.descripcion}`), ['1:BALIZA', '2:Auto tipo sedan']);
  assert.deepEqual(r.faltan, []);
  assert.deepEqual(r.descartados, ['Lancha']);
});

test('el monto de una sola línea no es el total', () => {
  const l = (n: number, m: number) => ({ numero: n, linea: `L${n}`, monto_pesos: m }) as any;
  assert.equal(totalQueEsUnaSolaLinea(73_616_000, [l(1, 73_616_000), l(2, 50_682_039)]), 124_298_039);
  assert.equal(totalQueEsUnaSolaLinea(866_444_000, [l(1, 522_286_000), l(2, 344_158_000)]), null);
  assert.equal(totalQueEsUnaSolaLinea(5_000_000, [l(1, 5_000_000), l(2, 5_000_000)]), null);
});

test('un «7» suelto del OCR no descarta el producto; lo que ya estaba en la línea no se pierde', async () => {
  const docs = ['2. Camión Tolva tipo 1\n7 Cantidad: Una unidad', 'BALIZA 3 Largo mínimo. Línea 1: camioneta 4x2 nueva. Línea 2: auto sedan nuevo.'];
  assert.equal(comprobarProducto({ linea: 1, nombre: 'Camión Tolva tipo 1', cantidad: null, frase: '2. Camión Tolva tipo 1 Cantidad: Una unidad' }, docs)?.cantidad, 1);
  const r = await completarLineas([{ linea: 1, descripcion: 'BALIZA', cantidad: 3 } as any], [1, 2], docs, async () => [
    { linea: 1, nombre: 'Camioneta 4x2', cantidad: null, frase: 'camioneta 4x2 nueva' },
    { linea: 2, nombre: 'Auto sedan', cantidad: null, frase: 'auto sedan nuevo' },
  ], p => ({ linea: p.linea, descripcion: p.nombre }) as any);
  assert.deepEqual(r.manifiesto.map(m => m.descripcion), ['Camioneta 4x2', 'BALIZA', 'Auto sedan']);
});
