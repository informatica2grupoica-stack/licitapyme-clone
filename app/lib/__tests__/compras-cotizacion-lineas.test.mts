import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { lineasSinAsignar, lineasDesdeTabla, corregirAdicionalesConLineas, numeroDeTexto, numeroApareceEnTexto, normalizarLineas, proveedorDesdeTexto, esEmpresaPropia, tablaDeLineas, descuentoPctDelTexto, descuentoMontoDelTexto, descuentoGlobalPorAplicar } from '../compras-cotizacion-lineas';

// Textos REALES de las 6 cotizaciones del negocio 142 (07-oct-2026). Los PDF con texto digital se leen con el lector por filas;
// los escaneados salen del OCR.
const fx = (n: string) => readFileSync(new URL(`./fixtures/cotizaciones/${n}`, import.meta.url), 'utf8');
const PROPIAS = { nombres: ['INVERSIONES CLARO ARZ SPA', 'COMERCIAL MP SPA'], ruts: ['76.902.659-2', '78.388.175-6'] };

test('números con formato chileno, americano y de miles con coma', () => {
  assert.equal(numeroDeTexto('121.000,85'), 121000.85);
  assert.equal(numeroDeTexto('$ 329.990'), 329990);
  assert.equal(numeroDeTexto('$ 2,551,206'), 2551206);
  assert.equal(numeroDeTexto('134,5'), 134.5);
  assert.equal(numeroDeTexto('1.80'), 1.8);
  assert.equal(numeroDeTexto('abc'), null);
});

test('30464 (Electrónica Retail): el unitario final sale de total ÷ cantidad y el 10 % NO se descuenta dos veces', () => {
  const texto = fx('electronica-retail-30464.txt');
  // Lo que devolvió la IA en la prueba real: unitario BRUTO 134.445,38, 10 %, y el total ya descontado.
  const r = normalizarLineas([{ descripcion: 'MINI COMPONENTE JAZZ AUDIO DM-999', cantidad: 26, precioUnitario: 134445.38, descuentoPct: 10, total: 3146022 }], texto, 3146022);
  assert.equal(r.lineas.length, 1);
  assert.ok(Math.abs((r.lineas[0].precioUnitario as number) - 121000.85) < 0.05, `unitario final ${r.lineas[0].precioUnitario}`);
  assert.equal(r.lineas[0].total, 3146022);
  assert.equal(r.cuadra, true);
});

test('un precio de línea que no aparece en el documento (el "$109" de 121.000,85) se descarta', () => {
  const texto = fx('electronica-retail-30464.txt');
  assert.equal(numeroApareceEnTexto(109, texto), false);
  assert.equal(numeroApareceEnTexto(121000.85, texto), true);
  const r = normalizarLineas([{ descripcion: 'MINI COMPONENTE', cantidad: 26, precioUnitario: 121.00085, total: null }], texto, 3146022);
  assert.equal(r.lineas[0].precioUnitario, null);
  assert.ok(r.avisos.some(a => /no aparece/.test(a)));
});

test('399 (Impulzo): los unitarios impresos NO cuadran con sus subtotales; manda el subtotal (que suma el total con IVA) y queda un aviso', () => {
  const texto = fx('impulzo-399.txt');
  // El documento imprime "$ 329.990 × 3" pero su subtotal es $ 899.970 (= 299.990 × 3); el neto 975.555 es la suma de los subtotales.
  const r = normalizarLineas([
    { descripcion: 'Sistema de sonido Pro Bass Powerstage 215', cantidad: 3, precioUnitario: 329990, total: 899970 },
    { descripcion: 'Micrófono Inalámbrico doble Pro Bass UF 224', cantidad: 3, precioUnitario: 84990, total: 209970 },
    { descripcion: 'Cable para Parlante Speakon - Speakon de 10 Metros', cantidad: 3, precioUnitario: 16990, total: 50970 },
  ], texto, 975555);
  assert.deepEqual(r.lineas.map(l => l.precioUnitario), [299990, 69990, 16990]);
  assert.equal(r.suma, 1160910);        // = TOTAL con IVA del documento
  assert.equal(r.cuadra, true);
  assert.equal(r.base, 'bruto');         // los subtotales de línea ya incluyen IVA
  assert.equal(r.avisos.filter(a => /no cuadra con el total/.test(a)).length, 2);
  assert.match(tablaDeLineas(r.lineas), /1\. Sistema de sonido.*precio unitario 299990/);
});

test('17697 (ROHE): dos líneas; el proveedor sale del membrete aunque la IA no lo entregue', () => {
  const texto = fx('rohe-17697.txt');
  const r = normalizarLineas([
    { descripcion: 'TELÓN CON TRÍPODE PREMIUM', cantidad: 1, precioUnitario: 65000, total: 65000 },
    { descripcion: 'TELÓN DE PROYECCIÓN MOTORIZADO ESSENTIAL LINE 112"', cantidad: 12, precioUnitario: 113439, total: 1361268 },
  ], texto, 1426268);
  assert.equal(r.cuadra, true);
  const p = proveedorDesdeTexto(texto, PROPIAS);
  assert.equal(p?.nombre, 'ROHE STORE SPA');
  assert.match(p?.rut || '', /77\.085\.964-6/);
});

test('959 (Horizontal): números con coma de miles', () => {
  const texto = fx('horizontal-959.txt');
  const r = normalizarLineas([{ descripcion: 'Canon Eos Rebel T7', cantidad: 6, precioUnitario: 425201, total: 2551206 }], texto, 2551206);
  assert.equal(r.cuadra, true);
  assert.equal(proveedorDesdeTexto(texto, PROPIAS)?.nombre, 'HORIZONTAL SPA');
});

test('1552047 (imagen): "Empresa: INVERSIONES CLARO" es el CLIENTE; el proveedor es el de los datos de facturación', () => {
  const texto = fx('ricardo-rodriguez-1552047-ocr.txt');
  assert.equal(esEmpresaPropia('INVERSIONES CLARO ARZ SPA', '76902659-2', PROPIAS), true);
  assert.equal(esEmpresaPropia('Comercial MP SpA', null, PROPIAS), true);
  assert.equal(esEmpresaPropia('RICARDO RODRIGUEZ Y CIA. LTDA.', '89.912.300-K', PROPIAS), false);
  const p = proveedorDesdeTexto(texto, PROPIAS);
  assert.match(p?.nombre || '', /RICARDO RODRIGUEZ Y CIA/i);
  assert.equal((p?.rut || '').replace(/\./g, ''), '89912300-K');
});

test('622 (Hoffens): el número de la cotización no es el proveedor; vale «Empresa:» con su RUT', () => {
  const enc = (empresa: string, rut: string) => `COTIZACIÓN\nN°: COT-HOFFENS-1112\nFecha: 11 de diciembre de 2026\nEmpresa: ${empresa} RUT: ${rut}\nCliente: ____`;
  assert.deepEqual(proveedorDesdeTexto(enc('Hoffens', '96.548.020-K'), PROPIAS), { nombre: 'Hoffens', rut: '96.548.020-K' });
  assert.equal(proveedorDesdeTexto(enc('INVERSIONES CLARO ARZ SPA', '76.902.659-2'), PROPIAS), null);   // ahí va el cliente
  assert.equal(proveedorDesdeTexto('COTIZACIÓN\nEmpresa: Hoffens\nCliente: ____', PROPIAS), null);      // sin RUT no se adivina
});

test('nunca devuelve una empresa propia como proveedor', () => {
  assert.equal(proveedorDesdeTexto('COTIZACIÓN\nINVERSIONES CLARO ARZ SPA\nR.U.T: 76.902.659-2\n', PROPIAS), null);
});

test('Impulzo: los adicionales (micrófono y cables) toman cantidad y precio de la línea del documento, no 1/3 por set', () => {
  const texto = fx('impulzo-399.txt');
  const norm = normalizarLineas([
    { descripcion: 'Sistema de sonido Pro Bass Powerstage 215', cantidad: 3, precioUnitario: 329990, total: 899970 },
    { descripcion: 'Micrófono Inalámbrico doble Pro Bass UF 224', cantidad: 3, precioUnitario: 84990, total: 209970 },
    { descripcion: 'Cable para Parlant Speakon - Speakon de 10 Metros', cantidad: 3, precioUnitario: 16990, total: 50970 },
  ], texto, 975555);
  const descripcionLibre = tablaDeLineas(norm.lineas) + texto;
  const leidas = lineasDesdeTabla(descripcionLibre);
  assert.equal(leidas.length, 3);
  assert.equal(leidas[1].cantidad, 3);
  // Lo que devolvió la IA: cantidad 1 y precio neto ya convertido.
  const r = corregirAdicionalesConLineas([
    { concepto: 'Micrófono Inalámbrico doble Pro Bass UF 224', cantidad: 1, precioUnitario: 58815 },
    { concepto: 'Cable para Parlant Speakon - Speakon de 10 Metros Kirlin SBCV167K-10M (2 cables)', cantidad: 1, precioUnitario: 28555 },
  ], leidas);
  const a = r.adicionales as any[];
  assert.deepEqual(a.map(x => [x.cantidadLinea, x.precioUnitario]), [[3, 69990], [3, 16990]]);
  assert.equal(r.corregidos, 2);
});

test('líneas sin asignar: el micrófono inalámbrico queda cubierto por «SET MICRÓFONO»; una línea sin dueño se avisa', () => {
  const lineas = [
    { descripcion: 'Sistema de sonido Pro Bass Powerstage 215', cantidad: 3, precioUnitario: 299990, descuentoPct: null, total: 899970 },
    { descripcion: 'Micrófono Inalámbrico doble Pro Bass UF 224', cantidad: 3, precioUnitario: 69990, descuentoPct: null, total: 209970 },
    { descripcion: 'Cable para Parlant Speakon - Speakon de 10 Metros', cantidad: 3, precioUnitario: 16990, descuentoPct: null, total: 50970 },
  ];
  assert.deepEqual(lineasSinAsignar(lineas, ['SET AMPLIFICACIÓN sistema de sonido', 'SET MICRÓFONO', 'Cable para Parlant Speakon']).length, 0);
  const sin = lineasSinAsignar(lineas, ['SET AMPLIFICACIÓN sistema de sonido']);
  assert.deepEqual(sin.map(l => l.descripcion.slice(0, 5)), ['Micró', 'Cable']);
});

import { desajustesProductoLinea, lineaDelProducto } from '../compras-cotizacion-lineas';

test('1110: talla y chasis distintos se detectan; la línea que cubre varias tallas calza', () => {
  const activa = 'Silla de Ruedas Activa 43 cm Chasis Rígido Respaldo Plegable Intco Active Roja Material Aleación Talla 43 cm Altura 48 cm';
  const quickie = 'Silla de Ruedas Eléctrica Quickie Q100R 3 un 43 cm y 1 un 45cm Ancho de asiento 42 a 54 cm (ajustable)';
  const d = desajustesProductoLinea('Silla de ruedas activa chasis plegable talla 42', activa);
  assert.equal(d.length, 2);
  assert.match(d[0], /talla 42/); assert.match(d[1], /chasis plegable/);
  assert.deepEqual(desajustesProductoLinea('Silla de ruedas eléctrica estándar talla 43 cm', quickie), []);
  assert.deepEqual(desajustesProductoLinea('Silla de ruedas eléctrica estándar talla 45 cm', quickie), []);
  assert.deepEqual(desajustesProductoLinea('Silla de ruedas eléctrica estándar talla 42 cm', quickie.replace('3 un 43 cm y 1 un 45cm', 'Talla 43')).length, 1);
  assert.deepEqual(desajustesProductoLinea('Lupa digital', 'Lupa Digital (4x a 32x)'), []);
});
test('1110: la línea del documento se elige por parecido con el producto', () => {
  const lineas = [{ descripcion: 'Lupa Digital (4x a 32x)', cantidad: 1, precioUnitario: 1, descuentoPct: null, total: 1 }, { descripcion: 'Silla de Ruedas Activa 43 cm Chasis Rígido', cantidad: 3, precioUnitario: 1, descuentoPct: null, total: 1 }];
  assert.match(lineaDelProducto('Silla de ruedas activa chasis plegable talla 42', lineas)?.descripcion || '', /Activa/);
  assert.equal(lineaDelProducto('Catre clínico eléctrico', lineas), null);
});

import { sinComponentesDeLaLineaPropia } from '../compras-cotizacion-lineas';

test('1110: colchón y batería nombrados en la línea del catre no son adicionales con precio; un accesorio con línea propia sí', () => {
  const lineaCatre = { descripcion: 'Catre clínico eléctrico + Colchón CIC Med Home 8cm + Batería de Emergencia', cantidad: 4, precioUnitario: 618000, descuentoPct: null, total: 2472000 };
  const adic = [
    { concepto: 'Colchón CIC Med Home 8cm', cantidadLinea: 4, precioUnitario: 618000 },
    { concepto: 'Batería de Emergencia', cantidadLinea: 4, precioUnitario: 618000 },
    { concepto: 'Quemador a gas', cantidadLinea: 1, precioUnitario: 90000 },
  ];
  const r = sinComponentesDeLaLineaPropia(adic, lineaCatre) as Array<{ concepto: string }>;
  assert.deepEqual(r.map(x => x.concepto), ['Quemador a gas']);
  assert.equal(sinComponentesDeLaLineaPropia(adic, null), adic);   // sin línea del producto no se toca nada
});

test('reconciliación del neto impreso: descuento global y flete, en cualquier moneda', () => {
  const mk = (l: Array<[string, number, number, number]>) => l.map(([descripcion, cantidad, precioUnitario, total]) => ({ descripcion, cantidad, precioUnitario, total }));
  // EUR, descuento 10 % aplicado DESPUÉS de las líneas: 2 × 5.000 + 1 × 3.000 = 13.000 → neto 11.700.
  const eur = 'Pos Qty Unit Total\n1 Horno 2 5.000,00 € 10.000,00 €\n2 Mesa 1 3.000,00 € 3.000,00 €\nSubtotal 13.000,00 € Sconto 10% Netto 11.700,00 €';
  const r1 = normalizarLineas(mk([['Horno', 2, 5000, 10000], ['Mesa', 1, 3000, 3000]]), eur, 11700, { descuentoPct: 10, fleteMonto: null });
  assert.equal(r1.cuadra, true); assert.equal(r1.base, 'neto'); assert.equal(r1.ajuste, 'descuento');
  // USD, flete dentro del neto impreso: 16.000 + 1.400 = 17.400.
  const usd = 'Item Qty Unit Total Machine 1 16,000.00 16,000.00 Transportation fee by air 1,400.00 Net total 17,400.00';
  const r2 = normalizarLineas(mk([['Machine', 1, 16000, 16000]]), usd, 17400, { descuentoPct: null, fleteMonto: 1400 });
  assert.equal(r2.cuadra, true); assert.equal(r2.ajuste, 'flete');
  // CLP con IVA incluido en las líneas, descuento y flete: (119.000 × 0,95) + 11.900 = 124.950 bruto = neto 105.000 × 1,19.
  const clp = 'Producto 1 119.000 119.000 Descuento 5% Flete 11.900 Total 124.950';
  const r3 = normalizarLineas(mk([['Producto', 1, 119000, 119000]]), clp, 105000, { descuentoPct: 5, fleteMonto: 11900 });
  assert.equal(r3.cuadra, true); assert.equal(r3.base, 'bruto'); assert.equal(r3.ajuste, 'descuento+flete');
  // Sin extras, la suma simple sigue mandando y no hay "ajuste"; y lo que no cuadra con nada se avisa (no se da por bueno).
  const r4 = normalizarLineas(mk([['Horno', 2, 5000, 10000]]), eur, 10000, { descuentoPct: 10, fleteMonto: 500 });
  assert.equal(r4.cuadra, true); assert.equal(r4.ajuste, null);
  const r5 = normalizarLineas(mk([['Horno', 2, 5000, 10000]]), eur, 7777, { descuentoPct: 10, fleteMonto: 500 });
  assert.equal(r5.cuadra, false); assert.ok(r5.avisos.some(a => /no cuadra/.test(a)));
});

// ─── Descuento global (VENTUS EC-1214, negocio 1333, 21-oct-2026) ───────────────────────────────────────────────────────────────
// "Subtotal neto $13.149.250 · Descuento (7%) -$920.448 · Total neto $12.228.802", más una línea "Despacho RM $0".
const VENTUS_LINEAS = [
  { descripcion: 'Hervidor De Agua 20 Lt VHA-20 Ventus', cantidad: 250, precioUnitario: 52597, descuentoPct: null, total: 13149250 },
  { descripcion: 'Despacho RM', cantidad: 1, precioUnitario: 0, descuentoPct: null, total: 0 },
];

test('VENTUS: el descuento "(7%)" y su monto se leen sin IA; un "0" o un % no pasan por monto', () => {
  const texto = fx('ventus-ec1214.txt');
  assert.equal(descuentoPctDelTexto(texto), 7);
  assert.equal(descuentoMontoDelTexto(texto), 920448);
  assert.equal(descuentoPctDelTexto('Dcto. 7,5 %'), 7.5);
  assert.equal(descuentoMontoDelTexto('Descuento 10,5%'), null);
  assert.equal(descuentoMontoDelTexto(fx('electronica-retail-30464.txt')), null);   // "DESCUENTO | 0"
});

test('VENTUS: la línea "$0" de despacho no rompe la verificación y el 7 % se aplica después de las líneas', () => {
  const texto = fx('ventus-ec1214.txt');
  const r = normalizarLineas(VENTUS_LINEAS, texto, 12228802, { descuentoPct: 7 });
  assert.equal(r.lineas.length, 2);
  assert.equal(r.cuadra, true);
  assert.equal(r.ajuste, 'descuento');
  const d = descuentoGlobalPorAplicar(r, 7, null, 12228802, texto);
  assert.equal(d.pct, 7);
  assert.match(d.aviso ?? '', /7 %.*\$12\.228\.80[23]/);
  assert.deepEqual(lineasSinAsignar(r.lineas, ['TERMO HERVIDOR DE AGUA ELÉCTRICO 20LT']), []);   // el despacho gratis no es un aviso
});

test('VENTUS: aunque la IA tome el SUBTOTAL como neto y no traiga el %, el documento prueba el descuento', () => {
  const texto = fx('ventus-ec1214.txt');
  const r = normalizarLineas(VENTUS_LINEAS, texto, 13149250, { descuentoPct: descuentoPctDelTexto(texto) });
  assert.equal(descuentoGlobalPorAplicar(r, descuentoPctDelTexto(texto), null, 13149250, texto).pct, 7);
});

test('VENTUS: si solo viene el monto del descuento, se pasa a % porque subtotal − descuento = neto impreso', () => {
  const texto = fx('ventus-ec1214.txt');
  const r = normalizarLineas(VENTUS_LINEAS, texto, 12228802);
  assert.equal(descuentoGlobalPorAplicar(r, null, 920448, 12228802, texto).pct, 7);
});

test('descuento que YA viene dentro de los precios: no se aplica de nuevo', () => {
  // 30464: descuento por línea.
  const t30464 = fx('electronica-retail-30464.txt');
  const r1 = normalizarLineas([{ descripcion: 'MINI COMPONENTE JAZZ AUDIO DM-999', cantidad: 26, precioUnitario: 134445.38, descuentoPct: 10, total: 3146022 }], t30464, 3146022);
  assert.equal(descuentoGlobalPorAplicar(r1, 10, null, 3146022, t30464).pct, null);
  // Las líneas ya suman el neto impreso y el documento no imprime un monto descontado.
  const texto = 'Silla | 10 | $90.000 | $900.000\nPrecios con 10% de descuento\nTotal neto: $900.000';
  const r2 = normalizarLineas([{ descripcion: 'Silla', cantidad: 10, precioUnitario: 90000, total: 900000 }], texto, 900000);
  assert.equal(descuentoGlobalPorAplicar(r2, 10, null, 900000, texto).pct, null);
});

test('2906-19-LE26: la línea del propio estanque no es «sin asignar» (se compara con la descripción COMPLETA del producto)', () => {
  const lineas = lineasDesdeTabla('LÍNEAS DEL DOCUMENTO (leídas y verificadas):\n1. Estanque Vertical Extra Reforzado 15000 EVEX15000 | cantidad 4 | precio unitario 1888782.5 | total 7555130\n2. Flete | cantidad 1 | precio unitario 458600 | total 458600\n\nresto');
  const producto = 'Estanque de almacenamiento de agua (potable / no potable) - Estanque vertical extra reforzado 15.000L';
  // Cortando en « - » (como antes) la línea del estanque salía como sin asignar: sumarla duplicaba el precio.
  assert.equal(lineasSinAsignar(lineas, [producto.split(' - ')[0]]).length, 2);
  assert.deepEqual(lineasSinAsignar(lineas, [producto, producto.split(' - ')[0]]).map(l => l.descripcion), ['Flete']);
});

// QA 13-nov-2026 (scripts/scratch/qa-compras-1113): casos que el lector fallaba; quedan como regresión para todas las lecturas.
test('Q03: descuento por línea + descuento global adicional 3 % → el 3 % SÍ se aplica (totales lo prueban)', () => {
  const texto = 'FZ | Frazada polar 150x200 | 300 | $7.000 | 10% | $1.890.000\nCL | Colchón 1 plaza | 25 | $72.000 | 5% | $1.710.000\n'
    + 'Subtotal: $3.600.000\nDescuento comercial adicional 3%: -$108.000\nNeto: $3.492.000\nFlete a Los Ángeles: $85.000';
  const lineas = [
    { descripcion: 'Frazada polar 150x200', cantidad: 300, precioUnitario: 6300, descuentoPct: 10, total: 1890000 },
    { descripcion: 'Colchón 1 plaza', cantidad: 25, precioUnitario: 68400, descuentoPct: 5, total: 1710000 },
  ];
  const r = normalizarLineas(lineas, texto, 3492000, { descuentoPct: 3, fleteMonto: 85000 });
  assert.equal(r.ajuste, 'descuento');
  assert.equal(descuentoGlobalPorAplicar(r, 3, null, 3492000, texto).pct, 3);
});

test('Q03 inverso: descuento por línea que ya suma el neto → el global NO se aplica otra vez', () => {
  const texto = 'Frazada | 300 | $7.000 | 10% | $1.890.000\nNeto: $1.890.000\nDescuento 10%';
  const r = normalizarLineas([{ descripcion: 'Frazada', cantidad: 300, precioUnitario: 6300, descuentoPct: 10, total: 1890000 }], texto, 1890000, { descuentoPct: 10, fleteMonto: null });
  assert.equal(descuentoGlobalPorAplicar(r, 10, null, 1890000, texto).pct, null);
});

test('Q05 Excel: con celdas separadas por « | » cada precio aparece en el documento (en CSV «100,23.100» era un solo número)', () => {
  const texto = '2 | Set plumón 2 plazas | 100 | 23.100 | 2.310.000\n3 | Colchón | 25 | 65.990 | 1.649.750';
  assert.ok(numeroApareceEnTexto(23100, texto));
  assert.ok(numeroApareceEnTexto(65990, texto));
  assert.ok(!numeroApareceEnTexto(23100, '2,Set plumón 2 plazas,100,23.100,2.310.000'));
});

test('Q12: precio por pack de 10 NO se convierte solo (regla del dueño 1-dic-2026: se pregunta)', () => {
  const texto = 'MP-10 | Frazada polar (pack x 10 unidades) | 30 packs | $59.000 / pack | $1.770.000';
  const r = normalizarLineas([{ descripcion: 'Frazada polar (pack x 10 unidades)', cantidad: 30, unidad: 'PACKS', precioUnitario: 59000, total: 1770000 }], texto, null);
  assert.equal(r.lineas[0].cantidad, 30);
  assert.equal(r.lineas[0].precioUnitario, 59000);
  assert.equal(r.lineas[0].total, 1770000);
});

// 25-nov (727202-72-LP26, Emesa 51636): el PDF parte «1.750.000» en «1.750.00» y «0» en la fila de abajo; el control
// «el precio no aparece en el documento» descartaba el precio del Bosch y de la hidrolavadora, y sin todas las líneas con total
// no se podía comprobar que los precios traen IVA (suman el TOTAL EFECTIVO = neto × 1,19).
test('Emesa 51636: número partido en dos filas aparece en el documento y los precios con IVA se reconocen', () => {
  const texto = readFileSync(new URL('./fixtures/cotizaciones/emesa-51636.txt', import.meta.url), 'utf8');
  assert.equal(numeroApareceEnTexto(1662500, texto), true, 'Bosch GSH 16-28, efectivo');
  assert.equal(numeroApareceEnTexto(2365500, texto), true, 'Hidrolavadora Kaiman-R, efectivo');
  assert.equal(numeroApareceEnTexto(1750000, texto), true, 'Bosch GSH 16-28, tarjetas');
  assert.equal(numeroApareceEnTexto(1662600 * 3, texto), false, 'un número que no está sigue sin aparecer');
  const L = (descripcion: string, cantidad: number, p: number) => ({ descripcion, cantidad, precioUnitario: p, total: cantidad * p });
  const lineas = [
    L('Rotomartillo Ronix', 3, 56050), L('Sierra Sable Einhell', 3, 71250), L('Martillo Demoledor Bosch GSH 16-28', 2, 1662500),
    L('Sierra Sable Bosch', 1, 304000), L('Esmeril Angular Bosch', 1, 304000), L('Llave de Impacto Ronix', 1, 256500),
    L('Martillo Demoledor Xcort', 1, 104500), L('Martillo Demoledor Ronix', 1, 118750), L('Rotomartillo Makita', 1, 209000),
    L('Llave Stilson Truper', 1, 22325), L('Llave Francesa Truper', 1, 9500), L('Linterna Einhell', 1, 20900),
    L('Tijera de Poda Truper', 1, 16055), L('Placa Compactadora SDS', 1, 565250), L('Unidad Motriz SDS', 1, 156750),
    L('Sonda Vibratoria SDS', 1, 128250), L('Hidrolavadora Fasa Kaiman-R', 1, 2365500), L('Pala OKB', 4, 7125),
    L('Cono Señalizacion', 4, 9025), L('Chuzo Truper', 1, 33202.5), L('Cortador de Tubo', 1, 14155),
    L('Esmeril Angular Ronix', 1, 33250), L('Pico Loro Truper', 1, 6555), L('Llave Francesa Crownman', 1, 4655),
  ];
  const r = normalizarLineas(lineas, texto, 7096301);
  assert.equal(r.lineas.filter(l => l.precioUnitario == null).length, 0, 'ninguna línea se queda sin precio');
  assert.equal(r.cuadra, true);
  assert.equal(r.base, 'bruto', 'las líneas suman el TOTAL EFECTIVO (con IVA)');
});

// 26-nov (727202-72-LP26, GGH 232.462): «115 .966 CLP» (espacio antes del punto de miles) dejaba la sierra sable Makita sin precio.
test('GGH 232.462: «115 .966» se junta como 115.966 y no se tocan otros números', async () => {
  const { juntarMilesConEspacio } = await import('../compras-cotizacion-lineas');
  const t = 'DJR183Z | SIERRA SABLE 18V MAKITA ‖ UNIDAD | 1,00 | 5 | 115 .966 CLP | 115 .966';
  const j = juntarMilesConEspacio(t);
  assert.equal(j, 'DJR183Z | SIERRA SABLE 18V MAKITA ‖ UNIDAD | 1,00 | 5 | 115.966 CLP | 115.966');
  assert.equal(numeroApareceEnTexto(115966, j), true);
  assert.equal(juntarMilesConEspacio('1.234 .567 y 12,5 .300 y 2 unidades .500 m'), '1.234 .567 y 12,5 .300 y 2 unidades .500 m');
});
