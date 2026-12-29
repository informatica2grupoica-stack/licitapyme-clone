import { test } from 'node:test';
import assert from 'node:assert/strict';
import { claseConcursal, evaluarRiesgo, FUENTES, revisionObligatoria, revisionVigente, type CausaConcursal, type ColorRiesgo, type DatosRiesgo } from '../proveedor-riesgo-core';
import { leerAutorizacion } from '../proveedor-sii-dte';
import { fechaIso, filasCsv, resumirCausas } from '../proveedor-riesgo-carga';

const HOY = '2026-12-28', EMPRESA = '76.086.428-5';
const base: DatosRiesgo = { sii: { razonSocial: 'X SPA', inicio: '2010-05-01', terminoGiro: null }, causas: [], puedeFacturar: true, alDia: { sii: '2026-11-25', concursal: HOY } };
const causa = (c: Partial<CausaConcursal>): CausaConcursal => ({ rol: 'C-1-2026', tribunal: '1º Juzgado', clase: 'LIQUIDACION', procedimiento: 'P', primera: '2026-01-01', ultima: '2026-12-01', ...c });
const ver = (d: Partial<DatosRiesgo>, rut: string | null = EMPRESA) => evaluarRiesgo(rut, { ...base, ...d }, HOY);

test('empresa antigua sin problemas: verde, con la fecha de cada fuente', () => {
  const r = ver({});
  assert.equal(r.color, 'verde');
  assert.deepEqual(r.bien.map(p => [p.fuente, p.al]), [['concursal', HOY], ['factura', HOY], ['sii', '2026-11-25']]);
  assert.ok(r.bien.every(p => FUENTES[p.fuente!].url.startsWith('https://')));
});
test('liquidación y término de giro: rojo', () => {
  assert.equal(ver({ causas: [causa({})] }).color, 'rojo');
  assert.match(ver({ sii: { ...base.sii!, terminoGiro: '2025-07-10' } }).graves[0].texto, /10-07-2025/);
});
test('una demanda no es quiebra: la reciente avisa y la antigua no (Cencosud, 2020)', () => {
  assert.equal(ver({ causas: [causa({ clase: 'DEMANDA', ultima: '2026-10-01' })] }).color, 'amarillo');
  assert.equal(ver({ causas: [causa({ clase: 'DEMANDA', ultima: '2020-04-20' })] }).color, 'verde');
});
test('reorganización, empresa nueva, sin inicio o fuera de la nómina: amarillo', () => {
  assert.equal(ver({ causas: [causa({ clase: 'REORGANIZACION' })] }).color, 'amarillo');
  for (const sii of [{ ...base.sii!, inicio: '2026-07-06' }, { ...base.sii!, inicio: null }, null]) assert.equal(ver({ sii }).color, 'amarillo');
});
test('lo que no se pudo revisar nunca sale verde', () => {
  assert.equal(ver({ sii: null, alDia: { sii: null, concursal: null } }).color, 'gris');
  assert.equal(ver({ alDia: { ...base.alDia, concursal: '2026-12-10' } }).color, 'gris');
  assert.equal(ver({ alDia: { ...base.alDia, sii: '2026-01-01' } }).color, 'gris');
  for (const rut of [null, '76.086.428-4', '55.555.555-5', '11.111.111-1']) assert.equal(ver({}, rut).color, 'gris', String(rut));
});
test('una persona natural con quiebra sí sale en rojo', () => assert.equal(ver({ causas: [causa({})] }, '11.111.111-1').color, 'rojo'));
test('extranjero: no hereda el término de giro que el SII le pone al RUT genérico', () => {
  assert.equal(ver({ sii: { razonSocial: 'EXTRANJEROS SIN RUT', inicio: null, terminoGiro: '2026-01-28' } }, '55.555.555-5').color, 'gris');
});
test('la revisión de quien paga vale hasta que el proveedor empeore', () => {
  const hecha = (color: ColorRiesgo) => ({ por: 30, porNombre: 'Contador', at: '2026-12-28 10:00:00', color });
  const sano = ver({}), malo = ver({ causas: [causa({})] });
  assert.equal(revisionVigente(null, sano), false);
  assert.equal(revisionVigente(hecha('verde'), sano), true);
  assert.equal(revisionVigente(hecha('gris'), sano), true);
  assert.equal(revisionVigente(hecha('verde'), malo), false);
  assert.equal(revisionVigente(hecha('rojo'), malo), true);
});
test('revisar es obligatorio al proveedor nuevo; al de Obuma con pagos, solo si tiene algo grave', () => {
  const falta = (enObuma: boolean, pagosHechos: number, color: ColorRiesgo) => revisionObligatoria({ enObuma, pagosHechos, color });
  assert.equal(falta(true, 2, 'verde'), false);
  assert.equal(falta(true, 2, 'gris'), false);
  assert.equal(falta(true, 0, 'verde'), true);
  assert.equal(falta(false, 2, 'verde'), true);
  assert.equal(falta(true, 2, 'rojo'), true);
});

test('factura electrónica: empresa que no puede, rojo; persona, amarillo; sin respuesta del SII, gris', () => {
  assert.match(ver({}).bien.map(p => p.texto).join(' '), /Puede emitir factura electrónica/);
  assert.equal(ver({ puedeFacturar: false }).color, 'rojo');
  assert.equal(ver({ puedeFacturar: false }, '11.111.111-1').color, 'amarillo');
  assert.equal(ver({ puedeFacturar: null }).color, 'gris');
});
test('lee la respuesta del SII', () => {
  const pagina = (...filas: string[][]) => `<table>${[['C&oacute;digo', 'Descripci&oacute;n', 'Autorizado', 'Desautorizado'], ...filas].map(f => `<tr>\n${f.map(c => `<td width="10"><font class="texto">  ${c}  </font></td>`).join('\n')}</tr>`).join('')}</table>`;
  assert.equal(leerAutorizacion(pagina(['33', 'FACTURA ELECTRONICA', '29-09-2020', '&nbsp;'])), true);
  assert.equal(leerAutorizacion(pagina(['34', 'FACTURA EXENTA', '29-09-2020', '&nbsp;'])), true);
  assert.equal(leerAutorizacion(pagina(['33', 'FACTURA ELECTRONICA', '29-09-2020', '01-02-2026'])), false);
  assert.equal(leerAutorizacion(pagina(['39', 'BOLETA ELECTRONICA', '29-09-2020', '&nbsp;'])), false);
  assert.equal(leerAutorizacion('El rut que ha ingresado, no corresponde a una empresa autorizada a emitir Facturas'), false);
  assert.equal(leerAutorizacion('<html>En mantención</html>'), null);
});
test('clase según lo que escribe el Boletín', () => {
  assert.equal(claseConcursal('Liquidación forzosa', 'Demanda de liquidación forzosa'), 'DEMANDA');
  assert.equal(claseConcursal('Liquidación forzosa', 'Resolución de Liquidación'), 'LIQUIDACION');
  assert.equal(claseConcursal('Liquidación voluntaria simplificada - Empresa Deudora', 'Mero trámite'), 'LIQUIDACION');
  assert.equal(claseConcursal('Reorganización de la Empresa Deudora', 'Mero trámite'), 'REORGANIZACION');
  assert.equal(claseConcursal('Insolvencia Transfronteriza - Empresa Deudora', ''), 'OTRO');
});
test('CSV: saltos de línea y comas dentro de comillas, aunque el corte caiga en medio', async () => {
  async function* partes() { yield 'a,"b,\n'; yield 'c"\r\n"d"'; yield ',e\n'; }
  const out: string[][] = [];
  for await (const f of filasCsv(partes())) out.push(f);
  assert.deepEqual(out, [['a', 'b,\nc'], ['d', 'e']]);
});
test('junta las publicaciones de una causa y descarta personas que no son proveedores', async () => {
  const cab = ['Rol', 'Procedimiento Concursal', 'Deudor', 'RUT', 'V', 'Nombre', 'Tribunal', 'Fecha'];
  async function* filas() {
    yield cab;
    yield ['C-1', 'Liquidación forzosa', 'X', '76086428-5', '', 'Demanda de liquidación forzosa', 'T', '01/02/2026'];
    yield ['C-1', 'Liquidación forzosa - Empresa Deudora', 'X', '76086428-5', '', 'Mero trámite', 'T', '05/06/2026'];
    yield ['C-2', 'Liquidación voluntaria - Persona Deudora', 'Y', '11111111-1', '', 'Mero trámite', 'T', '05/06/2026'];
  }
  const r = await resumirCausas(filas(), () => false);
  assert.equal(r.length, 1);
  assert.deepEqual([r[0].rut, r[0].clase, r[0].primera, r[0].ultima], [76086428, 'LIQUIDACION', '2026-02-01', '2026-06-05']);
  await assert.rejects(resumirCausas((async function* () { yield ['otra']; })(), () => true), /cambió las columnas/);
});
test('fechas de las dos fuentes', () => assert.deepEqual([fechaIso('29-07-2026'), fechaIso('20/10/2014'), fechaIso(''), fechaIso(undefined)], ['2026-07-29', '2014-10-20', null, null]));
