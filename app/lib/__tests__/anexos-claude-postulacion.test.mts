// Paquete de postulación a Mercado Público para el conector de Claude.
//   npx tsx --test app/lib/__tests__/anexos-claude-postulacion.test.mts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { armarPaquete, cajaAutomatica, acortarNombreArchivo, acortarTexto, categoriaSugerida } from '../anexos-claude-postulacion-core';

const base = {
  codigo: '1434-38-LE26', nombreLicitacion: 'EQUIPAMIENTO GASTRONOMICO CASINOS DGAC RM', empresa: 'Empresa X SpA',
  etapa: 'ANEXO_LISTO', yaPostulada: false, puedeGenerarAnexos: true, causalesAbiertas: 0,
  lineas: [
    { linea: 1, hoja: 'A', detalle: 'Refrigerador vertical', unidad: 'Unidad', cantidad: 2, precio_unitario_venta_neto: 399320.4, precio_total_neto: 798641 },
    { linea: 2, hoja: 'B', detalle: 'Mesón mural 160 cm', unidad: 'Unidad', cantidad: 1, precio_unitario_venta_neto: 367490, precio_total_neto: 367490 },
  ],
  archivos: [{ nombre: 'Anexo A Económico.docx', tamanoBytes: 50_000 }, { nombre: 'Anexo B Técnico.docx', tamanoBytes: 60_000 }],
};

test('paquete completo: listo para llenar, precios netos enteros y nada que firmar', () => {
  const r = armarPaquete(base);
  assert.equal(r.listo_para_llenar, true);
  assert.deepEqual(r.falta, []);
  assert.equal(r.paso_2_oferta_economica.lineas[0].precio_unitario_neto, 399320);
  assert.equal(r.paso_2_oferta_economica.precios, 'SIEMPRE netos (sin IVA)');
  assert.match(r.declaracion_jurada, /NO la firman/);
  assert.ok(r.nunca_hacer.some(x => /Confirmar e ingresar/.test(x)));
  assert.match(r.paso_1_nombre_de_la_oferta.nombre, /1434-38-LE26/);
});

test('sin precio, sin empresa o con candado cerrado: no está listo y dice por qué', () => {
  const r = armarPaquete({ ...base, empresa: null, puedeGenerarAnexos: false, causalesAbiertas: 2,
    lineas: [{ ...base.lineas[0], precio_unitario_venta_neto: null }] });
  assert.equal(r.listo_para_llenar, false);
  assert.ok(r.falta.some(f => /empresa que postula/.test(f)));
  assert.ok(r.falta.some(f => /candado cerrado \(2 pendientes\)/.test(f)));
  assert.ok(r.falta.some(f => /mayor que 0/.test(f)));
});

test('Auditor sin usar: avisa que no se evaluó, no que está bien', () => {
  const r = armarPaquete({ ...base, puedeGenerarAnexos: null });
  assert.ok(r.avisos.some(a => /no se ha evaluado/.test(a)));
});

test('negocio ya postulado: avisa', () => {
  assert.ok(armarPaquete({ ...base, yaPostulada: true }).avisos.some(a => /ya figura postulado/.test(a)));
});

test('especificación de más de 400 caracteres se acorta y se avisa', () => {
  const r = armarPaquete({ ...base, lineas: [{ ...base.lineas[0], detalle: 'palabra '.repeat(100) }] });
  assert.ok(r.paso_2_oferta_economica.lineas[0].especificacion_proveedor.length <= 400);
  assert.ok(r.avisos.some(a => /se acortó a 400/.test(a)));
});

test('nombre de archivo > 70 conserva la extensión; dos nombres que quedan iguales se avisan', () => {
  const largo = `${'A'.repeat(80)}.docx`;
  assert.ok(acortarNombreArchivo(largo).length <= 70);
  assert.ok(acortarNombreArchivo(largo).endsWith('.docx'));
  const r = armarPaquete({ ...base, archivos: [{ nombre: `${'B'.repeat(90)}1.docx` }, { nombre: `${'B'.repeat(90)}2.docx` }] });
  assert.ok(r.paso_3_documentacion_anexa.archivos.every(a => a.problemas.some(p => /queda igual a otro/.test(p))));
});

test('archivo de más de 20 MB se marca; Word/Excel avisa del formato', () => {
  const r = armarPaquete({ ...base, archivos: [{ nombre: 'Anexo grande.pdf', tamanoBytes: 21 * 1024 * 1024 }, { nombre: 'Anexo A.docx' }] });
  assert.ok(r.paso_3_documentacion_anexa.archivos[0].problemas.some(p => /20 MB/.test(p)));
  assert.ok(r.avisos.some(a => /no son PDF/.test(a)));
});

test('categoría: solo si el nombre lo dice; si no, null', () => {
  assert.equal(categoriaSugerida('Anexo N°3 Oferta Económica.docx'), 'economico');
  assert.equal(categoriaSugerida('Ficha técnica mesón.pdf'), 'tecnico');
  assert.equal(categoriaSugerida('Declaración jurada simple.docx'), 'administrativo');
  assert.equal(categoriaSugerida('Anexo G.docx'), null);
});

test('archivos de la lista de Postulación: el bloque manda sobre el nombre; sin aprobar y faltantes se dicen', () => {
  const r = armarPaquete({
    ...base,
    archivos: [
      { nombre: 'Anexo G.pdf', bloque: 'TECNICO', documento: 'Anexo G', estado: 'CARGADO' },
      { nombre: 'Anexo A.pdf', bloque: 'COMERCIAL', documento: 'Anexo A', estado: 'APROBADO' },
    ],
    documentosSinArchivo: ['Anexo B', 'Anexo C'],
  });
  const [g, a] = r.paso_3_documentacion_anexa.archivos;
  assert.equal(g.categoria_sugerida, 'tecnico');
  assert.ok(g.problemas.some(p => /no está aprobado/.test(p)));
  assert.equal(a.categoria_sugerida, 'economico');
  assert.equal(a.problemas.length, 0);
  assert.equal(r.listo_para_llenar, false);
  assert.ok(r.falta.some(f => /«Anexo B»/.test(f)) && r.falta.some(f => /«Anexo C»/.test(f)));
});

test('las hojas que no se ofertan salen para marcarlas «No oferto»', () => {
  const r = armarPaquete({ ...base, hojasNoOfertadas: ['LINEA3', 'LINEA4'] });
  assert.deepEqual(r.paso_2_oferta_economica.lineas_que_se_marcan_no_oferto, [{ hoja: 'LINEA3', linea_mercado_publico: 3, si_oferto: false }, { hoja: 'LINEA4', linea_mercado_publico: 4, si_oferto: false }]);
});

test('acortarTexto no corta si cabe', () => {
  assert.equal(acortarTexto('  hola   mundo ', 20), 'hola mundo');
});

test('varios productos en la misma línea se suman en UN precio y se avisa (formulario: un precio por línea)', () => {
  const r = armarPaquete({ ...base, lineas: [
    { linea: 2, hoja: 'LINEA2', detalle: 'Mesón mural', unidad: 'unidad', cantidad: 1, precio_unitario_venta_neto: 100000, precio_total_neto: 100000 },
    { linea: 2, hoja: 'LINEA2', detalle: 'Mesón neutro', unidad: 'unidad', cantidad: 2, precio_unitario_venta_neto: 50000, precio_total_neto: 100000 },
  ] });
  const ls = r.paso_2_oferta_economica.lineas;
  assert.equal(ls.length, 1);
  assert.equal(ls[0].precio_unitario_neto, 200000);
  assert.equal(ls[0].cantidad, 1);
  assert.equal(ls[0].unidad, 'Global');
  assert.equal(ls[0].especificacion_proveedor, 'Mesón mural + Mesón neutro');
  assert.ok(r.avisos.some(a => /reúne 2 productos/.test(a)));
  assert.equal(r.listo_para_llenar, true);
});

test('si un producto de la línea no tiene precio, la línea completa queda sin precio y se dice', () => {
  const r = armarPaquete({ ...base, lineas: [
    { linea: 3, hoja: 'LINEA3', detalle: 'A', unidad: 'unidad', cantidad: 1, precio_unitario_venta_neto: 100, precio_total_neto: 100 },
    { linea: 3, hoja: 'LINEA3', detalle: 'B', unidad: 'unidad', cantidad: 1, precio_unitario_venta_neto: null, precio_total_neto: null },
  ] });
  assert.equal(r.paso_2_oferta_economica.lineas[0].precio_unitario_neto, null);
  assert.ok(r.falta.some(f => /alguno de sus productos no tiene precio/.test(f)));
});

test('el paquete entrega el total de la línea y el número de línea de Mercado Público', () => {
  const r = armarPaquete({
    codigo: 'X-1-LE26', nombreLicitacion: 'Prueba', empresa: 'Empresa SpA', etapa: 'ANEXO_LISTO', yaPostulada: false,
    lineas: [
      { linea: 1, hoja: 'LINEA1', detalle: 'Refrigerador', unidad: 'unidades', cantidad: 3, precio_unitario_venta_neto: 1493076, precio_total_neto: 4479228 },
    ],
    archivos: [], hojasNoOfertadas: ['LINEA3', 'LINEA4'], puedeGenerarAnexos: true, causalesAbiertas: 0,
  });
  const l = r.paso_2_oferta_economica.lineas[0];
  assert.equal(l.linea_mercado_publico, 1);
  assert.equal(l.precio_total_neto, 4479228); // en Mercado Público la línea puede ser «1 Global»: se escribe el total
  assert.equal(l.precio_unitario_neto, 1493076);
  assert.deepEqual(r.paso_2_oferta_economica.lineas_que_se_marcan_no_oferto.map(x => x.linea_mercado_publico), [3, 4]);
  assert.match(r.paso_2_oferta_economica.como_calcular_el_precio_unitario, /Cantidad Ofertada/);
});

test('las direcciones de los archivos solo salen cuando se piden (extensión), no para Claude', () => {
  const e = {
    codigo: 'X-1-LE26', nombreLicitacion: 'Prueba', empresa: 'Empresa SpA', etapa: null, yaPostulada: false, lineas: [],
    archivos: [{ nombre: 'Anexo_E.docx', bloque: 'ADMINISTRATIVO', url: 'https://archivos.example/e.docx' }],
    puedeGenerarAnexos: true, causalesAbiertas: 0,
  };
  assert.equal((armarPaquete(e).paso_3_documentacion_anexa.archivos[0] as { url?: string }).url, undefined);
  assert.equal((armarPaquete(e, { conUrl: true }).paso_3_documentacion_anexa.archivos[0] as { url?: string }).url, 'https://archivos.example/e.docx');
});

test('caja: la oferta económica va a Económicos aunque su punto sea administrativo; lo elegido por la persona manda', () => {
  const titulo = 'Anexo A: Listado A (Formulario de Identificación del proponente y presentación de oferta económica)';
  assert.equal(cajaAutomatica(titulo, 'ADMINISTRATIVO', 'ANEXO_A.xlsx'), 'economico');
  assert.equal(cajaAutomatica('Anexo E: Declaración de integridad', 'ADMINISTRATIVO', 'ANEXO_E.pdf'), 'administrativo');
  assert.equal(cajaAutomatica('Oferta económica', 'TECNICO', 'x.pdf'), 'tecnico');
  assert.equal(cajaAutomatica(null, null, 'ficha tecnica.pdf'), 'tecnico');
});
