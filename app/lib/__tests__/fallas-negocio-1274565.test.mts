// Fallas de la prueba de uso del módulo Negocio (1274565-23-LE26, 23-dic-2026).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { montoOfertadoValido, cambioDeDato } from '../negocio-etapa-core';
import { lecturasVigentes } from '../auditor-lectura-vigente';
import { textoErrorIA } from '../ia-mensaje';
import { errorDeDocumentoLicitacion } from '../subidas';
import { numeroInvalidoDelCosteo, type EstadoCosteoEditor } from '../costeo-editor';

test('monto ofertado: letras y negativos se rechazan; vacío borra el monto', () => {
  assert.deepEqual(montoOfertadoValido(19732923), { monto: 19732923 });
  assert.deepEqual(montoOfertadoValido('1500'), { monto: 1500 });
  assert.deepEqual(montoOfertadoValido(null), { monto: 0 });
  assert.deepEqual(montoOfertadoValido(''), { monto: 0 });
  for (const malo of [-1000, 'abc', '12x', NaN, true, [5], {}]) assert.ok('error' in montoOfertadoValido(malo), String(malo));
});

test('cambio de monto o empresa: queda antes → después, y si ya estaba postulada', () => {
  const base = { campo: 'el monto ofertado', antes: '$100', despues: '$200', licitacion: 'X' };
  assert.equal(cambioDeDato({ ...base, despues: '$100', estado: 'POSTULADA' }), null);
  assert.deepEqual(cambioDeDato({ ...base, estado: 'EN_PROCESO' }), { yaPostulada: false, descripcion: 'Cambió el monto ofertado de "X": $100 → $200' });
  assert.deepEqual(cambioDeDato({ ...base, estado: '7POSTULADO_JV' }), { yaPostulada: true, descripcion: 'Cambió el monto ofertado de "X": $100 → $200 (ya estaba postulada)' });
});

test('una relectura que falla no tapa la lectura buena', () => {
  const filas = [
    { id: 9, documento_url: 'a', error: 'Connection error.' }, { id: 8, documento_url: 'b', error: null },
    { id: 7, documento_url: 'c', error: 'x' }, { id: 5, documento_url: 'a', error: null }, { id: 4, documento_url: 'a', error: null }, { id: 3, documento_url: 'b', error: 'vieja' },
  ];
  const v = lecturasVigentes(filas);
  assert.deepEqual([v.get('a')!.id, v.get('a')!.error, v.get('a')!.fallaPosterior], [5, null, 'Connection error.']);
  assert.deepEqual([v.get('b')!.id, v.get('b')!.fallaPosterior], [8, null]);   // la falla fue antes: no se avisa
  assert.deepEqual([v.get('c')!.id, v.get('c')!.error], [7, 'x']);             // nunca se leyó bien: se muestra el error
});

test('los errores de la IA salen en castellano y sin nombres de modelos', () => {
  for (const m of ['Connection error.', 'Kimi no pudo leerlo (Connection error.) y el respaldo GLM tampoco: glm-4.7: Connection error.', 'Request timed out.', 'timeout: stream cortado sin finish_reason',
    'Kimi no pudo leerlo (x) y el respaldo GLM lo rechazó por su filtro de contenido (falso positivo). Vuelve a intentarlo en unos minutos.', 'GLM-OCR sin saldo (1113)', 'glm-5: 500 internal'])
    assert.doesNotMatch(textoErrorIA(m), /connection|timed|timeout|kimi|glm|1113|finish/i, m);
  for (const m of ['La opción está descartada.', 'No se puede enviar a aprobar con bloqueos abiertos: V4.', 'La página no respondió (timeout).']) assert.equal(textoErrorIA(m), m);
});

test('documentos: ni programas ni archivos vacíos', () => {
  for (const n of ['bases.pdf', 'Anexo 1.DOCX', 'costeo.xlsm', 'plano.dwg', 'foto.JPG', 'todo.zip']) assert.equal(errorDeDocumentoLicitacion(n, 10), null, n);
  assert.equal(errorDeDocumentoLicitacion('OC_1_experiencia.pdf'), null);   // sin tamaño informado
  for (const n of ['virus.exe', 'x.pdf.exe', 'script.bat', 'sin-extension', 'pagina.html']) assert.match(errorDeDocumentoLicitacion(n, 10) ?? '', /formato no permitido/, n);
  assert.match(errorDeDocumentoLicitacion('bases.pdf', 0) ?? '', /vacío/);
});

test('costeo: cantidad o precio con letras o negativo dice qué ítem es', () => {
  const con = (cantidad: unknown, valorConIva: unknown) => ({ modalidad: 'suma_alzada', margenVenta: 18, grupos: [{ nombre: 'Costeo', linea: null, ofertamos: true, filas: [{ id: 'a', item: 3, detalle: 'Subwoofer', cantidad, valorConIva }] }] }) as unknown as EstadoCosteoEditor;
  assert.equal(numeroInvalidoDelCosteo(con(2, 1990.5)), null);
  assert.equal(numeroInvalidoDelCosteo(con(null, null)), null);
  assert.equal(numeroInvalidoDelCosteo(con(0, 0)), null);
  assert.match(numeroInvalidoDelCosteo(con(-2, 100)) ?? '', /Ítem 3 .*Subwoofer.*cantidad está en negativo \(-2\)/);
  assert.match(numeroInvalidoDelCosteo(con(2, -5)) ?? '', /precio con IVA está en negativo/);
  assert.match(numeroInvalidoDelCosteo(con(2, 'abc')) ?? '', /no es un número \(abc\)/);
});

test('el error de comparar con las bases también sale en español', () => {
  assert.equal(textoErrorIA('No se pudo completar la comparación técnica: Connection error.'), 'No se pudo comparar el ítem. No hay conexión con la IA en este momento. Vuelve a intentarlo en unos minutos.');
});
