import test from 'node:test';
import { porUnidadDePieza } from '../auditor-piezas';
import assert from 'node:assert/strict';
import { sugerenciasDeComplementos, plegarComplementos, sumaPorUnidad, esPropiaEmpresa, limpiarProveedorPropio, proveedorQueFalta, instalacionDe, envioDe } from '../auditor-complementos-core';

// Extracción real (recortada) de «Cotizacion_783881756 ultima con bandeja.pdf» — 1414396-26-LP26, línea 7 (horno Unox), 26-oct-2026.
const salida: any = {
  proveedor: { razon_social: { valor: 'Comercial Mp Spa', cita: 'encabezado' }, rut: { valor: '78.388.175-6', cita: 'encabezado' }, comuna: { valor: 'Talagante', cita: '' } },
  productos: [
    { producto: { tipo: 'Horno convector', marca: 'Unox', modelo: 'Bakerlux Shop.Pro Touch Rossella - Wifi' }, comercial: { iva: 'no_declarado', precios: [
      { valor: '$3.142.840', condicion: 'actual' }, { valor: '$91.142', condicion: 'otro', detalle_condicion: 'instalación' }, { valor: '$3.233.982', condicion: 'otro', detalle_condicion: 'precio total del ítem (cantidad 1, incluye instalación)' }],
      condiciones_generales: [{ texto: 'cantidad cotizada: 1' }] } },
    { producto: { tipo: 'Sistema de osmosis inversa', modelo: 'para modelo Bakerlux shop pro' }, comercial: { iva: 'no_declarado', precios: [
      { valor: '$320.000', condicion: 'actual' }, { valor: '$9.280', condicion: 'otro', detalle_condicion: 'instalación' }], condiciones_generales: [{ texto: 'cantidad cotizada: 1' }] } },
    { producto: { tipo: 'Enchufe', modelo: 'macho volante 5x16A Trifásico' }, comercial: { iva: 'no_declarado', precios: [{ valor: '$12.500', condicion: 'actual' }], condiciones_generales: [{ texto: 'cantidad cotizada: 1' }] } },
    { producto: { tipo: 'Bandeja', marca: 'Unox', modelo: 'Bake 60x40 cms' }, comercial: { iva: 'no_declarado', precios: [
      { valor: '$41.742', condicion: 'actual' }, { valor: '$166.968', condicion: 'otro', detalle_condicion: 'precio total del ítem (cantidad 4)' }], condiciones_generales: [{ texto: 'cantidad cotizada: 4' }] } },
  ],
  observaciones: ['Envío cobrado como línea aparte: $210.745 (cita: línea \'Envío\' bajo la tabla de ítems). No se indica a qué ítem corresponde.'],
};
const data = { salida, texto: '' };

test('instalación y envío se leen de donde los deja el Lector', () => {
  assert.equal(instalacionDe(salida, 0), 91_142);
  assert.equal(instalacionDe(salida, 1), 9_280);
  assert.equal(instalacionDe(salida, 2), null);
  assert.equal(envioDe(salida), 210_745);
});

test('sugerencias para el horno: su instalación, los otros productos (con su instalación y cantidad) y el envío', () => {
  const s = sugerenciasDeComplementos(data, 0);
  const por = Object.fromEntries(s.map(x => [x.clave, x.porUnidad]));
  assert.deepEqual(por, { 'i:0': 91_142, 'p:1': 329_280, 'p:2': 12_500, 'p:3': 166_968, 'e:envio': 210_745 });
  // Todo junto + el horno = el subtotal neto del documento.
  assert.equal(3_142_840 + Object.values(por).reduce((a, b) => a + b, 0), 3_953_475);
});

test('lo ya sumado no se vuelve a ofrecer', () => {
  assert.deepEqual(sugerenciasDeComplementos(data, 0, new Set(['p:1', 'e:envio'])).map(x => x.clave), ['i:0', 'p:2', 'p:3']);
});

test('con varias unidades del principal en la cotización, lo demás se reparte entre ellas', () => {
  const dos = JSON.parse(JSON.stringify(salida));
  dos.productos[0].comercial.condiciones_generales = [{ texto: 'cantidad cotizada: 2' }];
  const por = Object.fromEntries(sugerenciasDeComplementos({ salida: dos, texto: '' }, 0).map(x => [x.clave, x.porUnidad]));
  assert.equal(por['p:3'], 83_484);      // 4 bandejas para 2 hornos = 2 por horno
  assert.equal(por['e:envio'], 105_373); // envío repartido
});

test('plegar eventos: poner, reemplazar y quitar; la suma por unidad', () => {
  const cs = plegarComplementos([
    { accion: 'poner', clave: 'p:1', porUnidad: 329_280 }, { accion: 'poner', clave: 'p:3', porUnidad: 166_968 },
    { accion: 'quitar', clave: 'p:1' }, { accion: 'poner', clave: 'e:envio', porUnidad: 210_745 },
  ] as any);
  assert.deepEqual(cs.map(c => c.clave), ['p:3', 'e:envio']);
  assert.equal(sumaPorUnidad(cs), 377_713);
});

test('la propia empresa como «proveedor» se reconoce por RUT o razón social, y se limpia', () => {
  const propias = [{ rut: '78.388.175-6', razon_social: 'Comercial MP SpA' }, { rut: '76.902.659-2', razon_social: 'Inversiones Claro ARZ SPA' }];
  assert.equal(esPropiaEmpresa({ rut: '783881756', razon: null }, propias), true);
  assert.equal(esPropiaEmpresa({ rut: null, razon: 'COMERCIAL MP S.p.A.' }, propias), true);
  assert.equal(esPropiaEmpresa({ rut: '76.123.456-7', razon: 'Omnitec Ltda' }, propias), false);
  const s = JSON.parse(JSON.stringify(salida));
  assert.equal(limpiarProveedorPropio(s, propias), true);
  assert.equal(s.proveedor.razon_social.valor, '');
  assert.equal(s.proveedor.rut.valor, '');
  assert.match(s.proveedor.otra_empresa_en_documento.rol, /nuestra propia empresa/);
  assert.match(s.observaciones.at(-1), /Revisa quién cotiza/);
  assert.equal(limpiarProveedorPropio(s, propias), false, 'ya limpio: no cambia de nuevo');
});

// ── Productos de OTRA cotización (accesorios de otro proveedor) ──
import { sugerenciaDeOtraCotizacion } from '../auditor-complementos-core';
const accesorios = (iva: string, cant = 2): any => ({
  salida: { proveedor: { razon_social: { valor: 'Rigging Sur', cita: '' } }, productos: [
    { producto: { tipo: 'Fly bar', modelo: 'FB-2' }, comercial: { iva, iva_texto_literal: iva === 'neto' ? 'precios neto + IVA' : iva === 'incluido' ? 'IVA incluido' : '', precios: [{ valor: '$100.000', condicion: 'actual' }], condiciones_generales: [{ texto: `cantidad cotizada: ${cant}` }] } },
  ] }, texto: '',
});

test('otra cotización con la misma base de IVA: total ÷ unidades de la principal', () => {
  const s: any = sugerenciaDeOtraCotizacion(accesorios('neto'), 77, 0, 'neto', 2, 'Rigging Sur');
  assert.equal(s.clave, 'x:77:0');
  assert.equal(s.porUnidad, 100_000);   // 2 × 100.000 repartido en 2 unidades
});

test('otra cotización NETO sumada a una principal CON IVA: se pasa a la base de la principal', () => {
  const s: any = sugerenciaDeOtraCotizacion(accesorios('neto', 1), 77, 0, 'incluido', 1);
  assert.equal(s.porUnidad, 119_000);
  const t: any = sugerenciaDeOtraCotizacion(accesorios('incluido', 1), 77, 0, 'neto', 1);
  assert.equal(t.porUnidad, 84_034);    // 100.000 / 1,19
});

test('sin IVA declarado en alguna de las dos: no se suma a ciegas', () => {
  assert.ok('error' in (sugerenciaDeOtraCotizacion(accesorios('no_declarado'), 77, 0, 'neto', 1) as any));
  assert.ok('error' in (sugerenciaDeOtraCotizacion(accesorios('neto'), 77, 0, 'no_declarado', 1) as any));
  assert.ok('error' in (sugerenciaDeOtraCotizacion(accesorios('neto'), 77, 5, 'neto', 1) as any));
});

test('lista de piezas: lo que suma por unidad es precio × cantidad comprada, repartido en las unidades del ítem', () => {
  assert.equal(porUnidadDePieza(2_513, 4, 6), 1_675);      // 4 adaptadores para 6 altavoces
  assert.equal(porUnidadDePieza(117_563, 6, 6), 117_563);  // uno por unidad: el precio completo
  assert.equal(porUnidadDePieza(10_000, 1, 0), 10_000);    // ítem sin cantidad: no divide por cero
});

// 3333-58-LE26 (24-dic-2026): la primera lectura no encontró a Tecnored y la segunda sí; las 3 opciones seguían «Sin proveedor».
test('proveedorQueFalta: al releer completa el proveedor en blanco y nunca pisa uno anotado', () => {
  const propias = [{ rut: '78.388.175-6', razon_social: 'Comercial MP SpA' }];
  const leido = { rut: '77302440-5', razon: 'Tecnored S.A.' }, completo = { rut: '77302440-5', razon: 'Tecnored S.A.' };
  assert.deepEqual(proveedorQueFalta({ rut: null, razon: null }, leido, propias), completo);
  assert.deepEqual(proveedorQueFalta({ rut: '77.302.440-5', razon: '' }, leido, propias), completo, 'mismo RUT, faltaba el nombre');
  assert.deepEqual(proveedorQueFalta({ rut: '78388175-6', razon: 'Comercial MP' }, leido, propias), completo, 'estaba anotada nuestra propia empresa');
  assert.equal(proveedorQueFalta({ rut: null, razon: 'Vitel' }, leido, propias), null, 'ya tenía proveedor');
  assert.equal(proveedorQueFalta({ rut: '76.086.428-5', razon: null }, leido, propias), null, 'RUT de otro: no se mezclan');
  assert.equal(proveedorQueFalta({ rut: null, razon: null }, { rut: '', razon: '' }, propias), null, 'la lectura nueva tampoco lo trae');
  assert.equal(proveedorQueFalta({ rut: null, razon: null }, { rut: '78.388.175-6', razon: 'Comercial MP SpA' }, propias), null, 'nunca nosotros mismos');
});
