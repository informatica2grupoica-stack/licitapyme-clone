// Las fallas que dejó la prueba completa del módulo Negocio (2446-384-LE26 y 2422-194-LE26, 23-dic-2026).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calcularMulta } from '../viabilidad-v4/multa';
import { calcularMulta as calcularMultaCv } from '../cv/v4/multa';
import { lineasConTopeNeto, calcularAlertasMotorComercial, parsearCosteo } from '../motor-comercial';
import { envioDe } from '../auditor-complementos-core';
import { emparejarProductoReleido, separadorDeMilesClaro, verificarOpcion } from '../auditor-opciones-core';
import { paginasConProductos } from '../costeo-lectura-imagen';
import { validarCosteo } from '../costeo-validacion';
import { fusionarDesdeExcel } from '../costeo-editor';
import { conVariantes } from '../costeo-validacion-fuentes';
import { generarCosteoExcelDesdeEditor } from '../generar-costeo';
import { calcularFormulas } from '../costeo-editor';
import { SECCIONES_ACTIVIDAD, LABEL_SECCION } from '../actividad';

const pres = { bruto: 16_088_768, neto: 13_519_973 };
for (const [nombre, f] of [['viabilidad', calcularMulta], ['cv', calcularMultaCv]] as const) {
  test(`multa (${nombre}): el % del tope manda sobre los días que lo explican`, () => {
    const diaria = { existe: true, valor: '0.5', unidad: 'porcentaje', base_calculo: 'precio neto' };
    const tope = (t: { valor?: unknown; unidad?: string }) => f({ ...diaria, tope: t }, pres, null)!.tope_estimado;
    assert.equal(tope({ valor: '5', unidad: 'porcentaje del precio neto de los productos que no se entreguen (10 días hábiles de multa)' }), 675_999);
    assert.equal(tope({ valor: '30%', unidad: 'PESOS' }), 4_055_992);
    assert.equal(tope({ valor: '10', unidad: 'días hábiles' }), 676_000);
    assert.equal(tope({ valor: '100000', unidad: 'PESOS' }), 100_000);
    assert.equal(tope({ valor: '30%', unidad: 'de la garantía de fiel cumplimiento' }), null);
    assert.equal(f({ existe: true, valor: '1% del valor de la Orden de Compra por día de atraso', unidad: 'PESOS' }, pres, null)!.pesos_dia_estimado, 160_888);
  });
}

test('tope de la canasta: el costeo neto se compara con el tope sin IVA', () => {
  const fila = (linea: number, precio: number) => ({ hoja: 'Costeo', fila: linea, item: linea, detalle: 'x', lineaPublicada: linea, unidad: 'UN', cantidadOriginal: 1, costoUnitarioNeto: 1, costoTotalNeto: 1, precioUnitarioSinDecimales: precio, precioTotalNeto: precio });
  const lineas = [{ linea: 1, cantidad: 1, unidad: 'UN', presupuestoLinea: 11_000_000 }, { linea: 2, cantidad: 1, unidad: 'UN', presupuestoLinea: 1_888_768 }];
  const alertas = (informe: unknown) => calcularAlertasMotorComercial({ filas: [fila(1, 5_000_000), fila(2, 1_700_000)] as any, totalAnexoEconomico: null, presupuestoPublicado: 10_830_897, lineasPublicadas: lineasConTopeNeto(informe, lineas) }).map(a => a.codigo);
  assert.deepEqual(alertas({ presupuesto: { con_iva: true } }), ['SOBRE_PRESUPUESTO_LINEA']); // 1.700.000 > 1.587.200 neto
  assert.deepEqual(alertas({ presupuesto: { con_iva: false } }), []);
});

test('flete cobrado aparte: se lee aunque no traiga «$», y un plazo o una distancia no calzan', () => {
  const de = (t: string) => envioDe({ observaciones: [t] } as any);
  const fila = (l: string) => envioDe({ observaciones: ["Flete cobrado como línea aparte: cantidad 1, valor neto 90000 (hoja Cotización)."] } as any, l);
  assert.equal(fila('Casco | 16 | 96000 | 1536000\nFlete Santiago - Coquimbo | 1 | 90000 | 90000'), 90000);
  assert.equal(fila('Flete Rampla Talagante ‖ $ 1.030.653 | $ 195.824 | $ 1.226.477'), 1030653);
  assert.equal(fila('Despacho | 10 | días'), null);
  assert.equal(de("Línea 'Flete Santiago - Coquimbo' cobrada aparte por 90000, cantidad 1 (línea tras el ítem 5)."), 90_000);
  assert.equal(de('Flete Santiago - Coquimbo cobrado como línea aparte: 1 x 90000 (neto).'), 90_000);
  assert.equal(de('Flete: $ 185.000 más IVA'), 185_000);
  for (const t of ['Despacho: 10 días hábiles', 'Flete por 1200 km', 'Despacho gratis por compras desde Santiago', 'Flete por cuenta del comprador']) assert.equal(de(t), null, t);
});

test('releer una cotización no bloquea la marca con una palabra de más; otra marca sí', () => {
  const codigos = (marca: string, modelo: string, leida: string, leido: string) => verificarOpcion({
    linea: { id: 'a', item: 1, detalle: 'JOFA', cantidad: 16, unidad: 'UN', costoRegistradoNeto: 100, costoEstimadoNeto: 100 } as any, lineasProyecto: [], costosAsociadosNeto: 0,
    producto: { idx: 0, nombre: 'Jofa', marca: leida, modelo: leido, sku: null, precio: 100, iva: 'neto', moneda: 'CLP', cantidadCotizada: 16, preciosMultiples: [], costosAdicionales: [] } as any,
    documento: null, proveedor: null, opcion: { marca, modelo, declarada: false }, hoyISO: '2026-12-23', estadoLink: null, capturadoAt: null,
  } as any).bloqueos.map(b => b.codigo).filter(c => c === 'V1');
  assert.deepEqual(codigos('jofa RaceGuard', 'RG-20', 'RaceGuard', 'RG-20'), []);
  assert.deepEqual(codigos('jofa RaceGuard', 'RG-20', 'jofa', 'RaceGuard RG-20'), []); // otra lectura del mismo archivo
  assert.deepEqual(codigos('jofa RaceGuard', 'RG-20', 'jofa', 'RaceGuard RG-20 negro'), []);
  // Todas las formas en que la IA puede repartir el mismo nombre entre marca y modelo.
  for (const nombre of ['jofa RaceGuard RG-20', 'jofa RaceGuard RG-20 negro', 'RaceGuard RG-20', 'RaceGuard RG-20 negro', 'jofa RG-20 negro']) {
    const w = nombre.split(' ');
    for (let i = 0; i <= w.length; i++) assert.deepEqual(codigos('jofa RaceGuard', 'RG-20', w.slice(0, i).join(' '), w.slice(i).join(' ')), [], `${w.slice(0, i).join(' ')} / ${w.slice(i).join(' ')}`);
  }
  assert.deepEqual(codigos('Bosch', 'GSB 120-LI', 'Bosch', 'GSR 120-LI'), ['V1']);
  assert.deepEqual(codigos('jofa RaceGuard', 'RG-20', 'Dagoway', 'RG-20'), ['V1']);
  assert.deepEqual(codigos('jofa RaceGuard', 'RG-20', 'jofa', 'RaceGuard RG-30'), ['V1']);
  assert.deepEqual(codigos('Volcan', 'Yeso Espuma Express', 'Volcán', ''), []); // 2422-194-LE26
  assert.deepEqual(codigos('Bosch', 'DHP453', 'Makita', 'DHP453 18V'), ['V1']);
  assert.deepEqual(codigos('Dagoway', 'RG-20', 'RaceGuard', 'RG-20'), ['V1']);
  assert.deepEqual(codigos('jofa RaceGuard', 'RG-20', 'RaceGuard', 'RG-90'), ['V1']);
});

test('páginas a mirar: una por producto con su cantidad, aunque cambie el plural', () => {
  const texto = ['[[PÁGINA 1]]', 'Adquisición de cascos y pantalones', '[[PÁGINA 5]]', 'PANTALÓN PARA MOTORISTA. Características: - Cantidad: 16 Unidades', '[[PÁGINA 6]]', 'BOTAS PARA MOTORISTA • Cantidad: 16', '[[PÁGINA 9]]', 'Las botas para motorista tendrán garantía'].join('\n');
  assert.deepEqual(paginasConProductos(texto, ['PANTALON PARA MOTORISTAS - Negro', 'BOTA PARA MOTORISTA', 'CASCO']), [5, 6]);
});

test('singular/plural: vale si los documentos también lo escriben así; si ninguno lo escribe, se marca', () => {
  const estado = (d: string) => ({ modalidad: 'por_linea', margenVenta: 25, grupos: [{ nombre: 'x', linea: null, filas: [{ lineaReal: 1, detalle: d, cantidad: 16, unidad: 'UN' }] }] }) as any;
  const distinto = (d: string, doc: string, bases: string) => validarCosteo(estado(d), conVariantes([{ documento: 'Oferta.xlsx', items: [{ linea: 1, nombre: doc, cantidad: 16 }] }], [{ nombre: 'Bases.pdf', texto: bases }])).nombreDistinto.length;
  assert.equal(distinto('CASCO PARA MOTORISTA', 'CASCOS PARA MOTORISTAS', 'Canasta N°3: CASCO PARA MOTORISTA. Casco integral'), 0);
  assert.equal(distinto('PANTALON PARA MOTORISTAS', 'PANTALONES PARA MOTORISTA', 'IMAGEN PANTALÓN PARA MOTORISTAS'), 0);
  assert.equal(distinto('CASCO PARA MOTORISTA', 'CASCOS PARA MOTORISTAS', 'Los cascos del motorista'), 1);
  assert.equal(distinto('RIÑON ACERO QUIRURGICO', 'RIÑON DE ACERO QUIRURGICO', 'riñon de acero quirurgico'), 1);
  const suelto = conVariantes([{ documento: 'Oferta.xlsx', items: [{ linea: 1, nombre: 'CASCOS', cantidad: 16 }] }], [{ nombre: 'Bases.pdf', texto: 'use el casco siempre' }]);
  assert.equal(suelto[0].items[0].tambien, undefined);
});

test('lectura de la IA: «BOTAS» y «PAR DE BOTAS» con la misma cantidad no es un producto que falte', () => {
  const nombres = ['JOFA PARA MOTORISTA', 'CASCO PARA MOTORISTA', 'PAR DE BOTAS PARA MOTORISTAS'];
  const estado = { modalidad: 'por_linea', margenVenta: 25, grupos: [{ nombre: 'x', linea: null, filas: nombres.map(detalle => ({ lineaReal: 1, detalle, cantidad: 16, unidad: 'UN' })) }] } as any;
  const ia = (nombre: string, cantidad: number) => validarCosteo(estado, [], [...nombres.slice(0, 2).map(n => ({ linea: 1, nombre: n, cantidad: 16 })), { linea: 1, nombre, cantidad }]).ia.length;
  assert.equal(ia('BOTAS PARA MOTORISTA', 16), 0);
  assert.equal(ia('GUANTES PARA MOTORISTA', 16), 1);
  assert.equal(ia('BOTAS PARA MOTORISTA', 8), 1);
});

test('importar: dos productos con el mismo nombre se distinguen por el complemento', () => {
  const fila = (id: string, detalle: string, complemento: string, cantidad: number) => ({ id, item: 1, lineaReal: null, detalle, complemento, unidad: 'Unidad', skuProveedor: '', cantidad, valorConIva: null, costoRealUnitario: null, link1: '', link2: '', link3: '' });
  const filas = [fila('a', 'Perno de Anclaje', 'Cotizado: Fixser 1/2 x 3 3/4', 6), fila('b', 'Perno de Anclaje', 'Cotizado: Mamut 1/2x4', 10), fila('c', 'Brocha 3 "', 'Cotizado: BROCHA HOGAR 3″', 27), fila('d', 'Sin precio', '', 1)];
  const excel = [filas[1], filas[0], filas[2]].map((f, i) => ({ hoja: 'x', fila: i + 2, detalle: `${f.detalle}\n${f.complemento}`, unidad: null, cantidad: f.cantidad, costoNeto: (i + 1) * 100, precioVenta: null, links: [], lineaPublicada: null }));
  const r = fusionarDesdeExcel({ modalidad: 'suma_alzada', margenVenta: 25, grupos: [{ nombre: 'x', linea: null, ofertamos: true, filas }] } as any, excel);
  assert.deepEqual(r.estado.grupos[0].filas.map(f => f.valorConIva), [238, 119, 357, null]);
  assert.deepEqual(r.sinPareja, []);
});

test('«$5,691» no es ambiguo si todo el documento separa los miles con coma', () => {
  const doc = 'Reduccion | 1 | $1,150 | $1,150\nTapa | 1 | $251 | $251\nYeso | 3 | $5,691 | $17,073\nTOTAL | $363,811';
  assert.equal(separadorDeMilesClaro(doc, 5691), true);
  assert.equal(separadorDeMilesClaro(doc + '\nCable | $12,5', 5691), false);   // aquí la coma también es decimal
  assert.equal(separadorDeMilesClaro('Yeso | $5,691 | $5,691', 5691), false);    // un solo monto no prueba nada
  assert.equal(separadorDeMilesClaro(doc, 569), false);
});

test('releído el mismo documento, otra redacción del modelo avisa pero no bloquea', () => {
  const v1 = (previas: { marca: string; modelo: string }[]) => { const r = verificarOpcion({
    linea: { costoRegistradoNeto: 100, cantidad: 1 }, lineasProyecto: [], hoyISO: '2026-12-23', documento: null, proveedor: null, lecturasPrevias: previas,
    producto: { idx: 0, marca: 'Covisa', modelo: 'THHN 14 AWG rojo rollo 100 m', sku: '', precio: 100, iva: 'neto', preciosMultiples: [], costosAdicionales: [] },
    opcion: { marca: 'Covisa', modelo: 'THHN 14 rojo x100' },
  } as any); return [r.bloqueos.some(b => b.codigo === 'V1'), r.alertas.some(a => a.codigo === 'V1')]; };
  assert.deepEqual(v1([{ marca: 'Covisa', modelo: 'THHN 14 rojo x100' }]), [false, true]);
  assert.deepEqual(v1([{ marca: 'Covisa', modelo: '' }]), [false, true]);   // la cotización solo traía la marca; el modelo salió de la ficha
  assert.deepEqual(v1([{ marca: '', modelo: '' }]), [true, false]);
  assert.deepEqual(v1([]), [true, false]);
  assert.deepEqual(v1([{ marca: 'Covisa', modelo: 'Canaleta 40x16' }]), [true, false]);   // antes tampoco calzaba: sigue bloqueado
});

test('al releer se reconoce el producto aunque la marca y el modelo vengan repartidos distinto', () => {
  const p = (idx: number, marca: string, modelo: string, precio: number) => ({ idx, nombre: `Prenda ${marca} ${modelo}`, marca, modelo, sku: '', precio });
  const nuevos = [p(0, 'RaceGuard', 'RG-20 negro', 149900), p(1, 'UrbanGrip', 'UG-5', 52500), p(2, 'RoadStar', 'RS-500', 96000)];
  assert.equal(emparejarProductoReleido(p(7, 'jofa RaceGuard', 'RG-20', 149900), nuevos), 0);
  assert.equal(emparejarProductoReleido(p(7, 'Eco Flow', 'Inverter R32 36.000 BTUH', 721990), [p(0, 'Eco Flow', '24.000 BTUH Inverter R32', 721990)]), null);   // negocio 142
  assert.equal(emparejarProductoReleido(p(7, 'Hoffens', 'Tapa 110mm', 251), [p(0, 'Hoffens', 'Codo 110mm', 251)]), null);
  // De cualquier forma de repartirlo a cualquier otra.
  const formas = ['jofa RaceGuard RG-20', 'jofa RaceGuard RG-20 negro', 'RaceGuard RG-20 negro'].flatMap(n => { const w = n.split(' '); return w.map((_, i) => [w.slice(0, i).join(' '), w.slice(i).join(' ')]); });
  for (const [m1, d1] of formas) for (const [m2, d2] of formas) assert.equal(emparejarProductoReleido(p(7, m1, d1, 149900), [p(5, m2, d2, 149900), nuevos[1], nuevos[2]]), 5, `${m1} / ${d1} → ${m2} / ${d2}`);
  assert.equal(emparejarProductoReleido(p(7, 'RaceGuard', 'RG-20 negro', 149900), [p(3, 'jofa RaceGuard', 'RG-20', 149900)]), 3);
  assert.equal(emparejarProductoReleido(p(7, 'jofa RaceGuard', 'RG-30', 149900), nuevos), null);
});

test('el Excel exportado trae los precios calculados (sin abrirlo en Excel), con 3 y con 237 ítems', async () => {
  for (const n of [3, 237]) {
    const filas = Array.from({ length: n }, (_, i) => ({ detalle: `Producto ${i + 1}`, unidad: 'UN', sku: '', cantidad: i + 1, valorConIva: 1190 * (i + 3) + 7, recargo: 27 + (i % 4), costoRealUnitario: null, costoAdicionalNeto: null, links: ['', '', ''] }));
    const leidas = await parsearCosteo(await generarCosteoExcelDesdeEditor([{ nombre: 'Costeo', presupuestoConIva: 1e9, filas }] as any, false));
    assert.equal(leidas.length, n);
    leidas.forEach((l, i) => {
      const c = calcularFormulas(filas[i] as any, filas[i].recargo);
      assert.equal(l.precioUnitarioSinDecimales, c.precioUnitarioSinDecimales);
      assert.equal(l.precioTotalNeto, c.precioTotal);
      assert.ok(Math.abs(l.costoTotalNeto! - c.costoTotal!) < 0.01);
    });
  }
});

test('toda sección del negocio se puede registrar en la actividad', () => {
  for (const s of ['prepostulacion', 'postulacion', 'resultado', 'competencia', 'documentos_competencia', 'preguntas', 'resumen_auditor', 'auditor_anexos', 'compras'] as const) {
    assert.ok(SECCIONES_ACTIVIDAD.includes(s), s);
    assert.ok(LABEL_SECCION[s]);
  }
});
