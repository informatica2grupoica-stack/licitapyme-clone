// CASOS REALES de cotizaciones que se leyeron mal y se repararon. Cada uno queda aquí para que el sistema no vuelva a equivocarse
// en ellos cuando se toque el lector, la homologación o los adicionales. Regla: al reparar una cotización real, agregar su caso.
// (Los casos más antiguos tienen su prueba en compras-cotizacion-lineas, compras-cotizacion-lectura, compras-adicionales-ia,
//  compras-precio-vs-costeo y caracteristicas-seccion.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lineasDesdeTabla, precioPorUnidadDeProducto, conversionDesdeTexto } from '../compras-cotizacion-lineas';
import { adicionalesDesdeIA, baseDeCotizacionPorUnidad, cotizacionEsPorUnidad, baseAlReleer } from '../compras-adicionales-ia';
import { vaIncluidoEnOtro, incluidosSinSuProducto, precioEfectivo, descuentoDelPrecio, CONCEPTO_DESPACHO } from '../compras-precio-vs-costeo';

// ── 3789-30-LE26 (negocio 1089), Sinergia Trade #319, 16-nov-2026 ─────────────────────────────────────────────────────────────────────
// 30 «Set Instrumental de Podología». La cotización trae las piezas de los 30 sets (150 alicates, 90 pinzas…) y 5 % de descuento al final:
// subtotal $3.429.102,90 − 5 % = neto $3.257.647,76. Errores reparados: el alicate de cabecera contado dos veces como «producto solo»
// ($113.765 por set), el kit con base $0 tomado como «va incluido en otro producto», y cada pieza redondeada (debe quedar EXACTA, con centavos).
const TEXTO_SINERGIA = `LÍNEAS DEL DOCUMENTO (leídas y verificadas; el precio unitario ya trae el descuento de la línea):
1. Alicate recto 14 cm (±1cm) | cantidad 150 | precio unitario 5454 | total 818100
2. Pinza Anatómica 14,5 cm | cantidad 90 | precio unitario 1672 | total 150480
3. Pinza Quirúrgica 1x2 dtes | cantidad 90 | precio unitario 1168 | total 105120
4. Pinza Kelly Recta 14 cm | cantidad 30 | precio unitario 2436.97 | total 73109
5. Pinza mosquito recta 14 | cantidad 30 | precio unitario 1672.27 | total 50168
6. Mango Bisturí N°4 | cantidad 60 | precio unitario 831.93 | total 49916
7. Mango Bisturí N°3 | cantidad 60 | precio unitario 831.93 | total 49916
8. Tijera quirúrgica ROMA ROMA 14CM | cantidad 120 | precio unitario 3101 | total 372120
9. Tijera Mayo Curva 17 cm | cantidad 90 | precio unitario 3101 | total 279090
10. Tijera Mayo Recta 17 cm | cantidad 90 | precio unitario 3101 | total 279090
11. Escariador Fino 17 cm (±1 | cantidad 60 | precio unitario 1672.27 | total 100336
12. Copela ac. Inox. 9cm | cantidad 60 | precio unitario 924.37 | total 55462
13. Gubia podología (0,5 / 1MM / 2MM / 3MM) | cantidad 150 | precio unitario 1336 | total 200400
14. alicates podológico pediatrico | cantidad 60 | precio unitario 5285.72 | total 317143
15. Caja quirúrgica 17 cm x 7 | cantidad 90 | precio unitario 5873.94 | total 528655

SUB-TOTAL | $3.429.102,90
DESCUENTO 5% | $171.455,15
$3.257.647,76`;
const NETO_DOC = 3257647.76;
const SETS = 30;
const igual = (n: number) => n;   // el 5 % NO se descuenta pieza por pieza: se aplica una vez al total (migration-195)

test('3789-30-LE26 Sinergia: se leen las 15 piezas con su cantidad y precio', () => {
  const lineas = lineasDesdeTabla(TEXTO_SINERGIA);
  assert.equal(lineas.length, 15);
  assert.deepEqual([lineas[0].cantidad, lineas[0].precioUnitario], [150, 5454]);
  assert.equal(lineas[3].precioUnitario, 2436.97);                  // los decimales del documento no se pierden al leer
});

test('3789-30-LE26 Sinergia: kit del lote → base $0, 15 componentes por set, igual al neto del documento', () => {
  const lineas = lineasDesdeTabla(TEXTO_SINERGIA);
  const raw = lineas.map(l => ({ concepto: l.descripcion, cantidadLinea: l.cantidad, precioUnitario: l.precioUnitario }));
  assert.equal(cotizacionEsPorUnidad(raw, SETS), false);            // trae el lote completo: se divide por 30
  const adic = adicionalesDesdeIA(raw, SETS, igual);
  assert.equal(adic.length, 15);
  assert.deepEqual(adic.slice(0, 3).map(a => a.cantidad), [5, 3, 3]);
  const k = baseDeCotizacionPorUnidad(adic, 5454);                   // precio de cabecera (de lista) = el alicate
  assert.equal(k.base, 0);                                           // sin «producto solo» que repita el alicate
  assert.equal(k.adicionales.length, 15);
  const efectivo = precioEfectivo(k.base, k.adicionales, 5)!;       // lista × 0,95 UNA vez
  const exacto = NETO_DOC / SETS;                                    // $108.588,26 por set
  assert.equal(adic[0].precioUnitario, 5454);                        // las piezas quedan a precio de lista, como vienen impresas
  // Neto del lote = (suma de las líneas impresas $3.429.105) − 5 % una vez = $3.257.649,75; el documento imprime $3.257.647,76 porque su
  // subtotal ($3.429.102,90) usa decimales internos que el PDF no muestra: esos $2 no se pueden recuperar, y no se acumulan por pieza.
  assert.ok(Math.abs(efectivo * SETS - NETO_DOC) <= 3, `lote ${efectivo * SETS}`);
  assert.ok(Math.abs(efectivo - 108588.26) <= 0.1, `por set ${efectivo}`);   // antes $108.588,30 (centavos acumulados pieza por pieza)
  assert.ok(Math.abs(descuentoDelPrecio(k.base, k.adicionales, 5) - 5715.17) <= 0.01);   // la fila «Descuento 5 %» del cuadro
  assert.ok(efectivo < 113765 - 4000, 'el alicate volvió a contarse dos veces');
  // Un kit con precio no «va incluido en otro producto» (se puede elegir solo); un producto en $0 sin precio sí.
  assert.equal(vaIncluidoEnOtro({ precioBase: 0, precioUnitario: efectivo }), false);
  assert.equal(vaIncluidoEnOtro({ precioBase: 0, precioUnitario: 0 }), true);
});

// ── 2736-44-LE26 (negocio 1525), MCT cot. 621206, 10-nov-2026 ─────────────────────────────────────────────────────────────────────────
// La línea cobra por METRO y el producto se compra por ROLLO de 68 m: se guardaba $2.000 «por rollo» (98,6 % bajo lo costeado).
// Igual con clavos por KG contra caja de 25 kilos. (Texto armado con los datos de la memoria del caso, no copiado letra a letra.)
test('2736-44-LE26 MCT: precio por metro/kilo se pasa a rollo/caja solo si el factor está en el producto', () => {
  const doc = 'FOLIO INCOLORO 2 MTS X 0.20MM | 140 | MT. | $2.000\nCLAVOS VOLCANITA 1 1/4 | 25 | KG. | $3.300';
  const rollo = 'Rollo nylon transparente 0,20 mm, 68mts';
  const r = precioPorUnidadDeProducto({ unidadLinea: 'MT', precioLinea: 2000, cantidadPorUnidad: 68 }, rollo, doc);
  assert.equal(r?.precio, 136000);
  assert.equal(precioPorUnidadDeProducto({ unidadLinea: 'MT', precioLinea: 2000, cantidadPorUnidad: 50 }, rollo, doc), null);   // 50 no está en el producto
  const caja = 'Clavo volcanita, caja de 25 kilos';
  const conv = conversionDesdeTexto(3300, caja, doc);
  assert.equal(conv?.cantidadPorUnidad, 25);
  assert.equal(precioPorUnidadDeProducto(conv, caja, doc)?.precio, 82500);
});

// El despacho que cobra el proveedor aparte no lleva el descuento de los productos.
test('descuento sobre el total: el despacho del proveedor no se descuenta', () => {
  const ads = [{ concepto: 'Pieza', cantidad: 2, precioUnitario: 1000 }, { concepto: CONCEPTO_DESPACHO, cantidad: 1, precioUnitario: 500 }];
  assert.equal(precioEfectivo(0, ads, 10), 2300);                    // (2 × 1.000) × 0,90 + 500
  assert.equal(precioEfectivo(0, ads), 2500);                        // sin descuento sobre el total: como antes
  assert.equal(precioEfectivo(1000, [], 5), 950);                    // producto simple: base de lista − 5 %
});

// ── 3489-29-LP26 (negocio 751), Thiemed / Salamanca, 3-dic-2026 ───────────────────────────────────────────────────────────────────────
// Documentos que cotizan 1 o 2 sets cuando se piden varios: se repartían entre todos los sets y el precio quedaba 3 a 10 veces más bajo.
const piezas = (l: Array<[string, number, number]>) => l.map(([concepto, cantidadLinea, precioUnitario]) => ({ concepto, cantidadLinea, precioUnitario }));
const totalDe = (a: Array<{ cantidad: number; precioUnitario: number }>) => a.reduce((s, x) => s + x.cantidad * x.precioUnitario, 0);

test('3489-29 #560 taponamiento: el marcaje (5, uno por pieza) no hace pensar que es el lote de 3', () => {
  const raw = piezas([['KILLIAN SEPTUM SPECULUM', 1, 231341], ['HARTMAN NASAL FORCEPS', 1, 303391], ['PINZA BAYONETA LUCAE', 1, 43252], ['HARTMANN PINZA AURIC', 1, 253539], ['BANDEJA/INSTRUMENTOS', 1, 69927], ['MARCAJE DE INSTRUMENTAL EN CHILE', 5, 3553]]);
  assert.equal(cotizacionEsPorUnidad(raw, 3), true);
  assert.equal(totalDe(adicionalesDesdeIA(raw, 3, igual)), 919215);
});

test('3489-29 #564 Magill: 2 de cada una para 12 sets = el documento cotiza 2 sets', () => {
  const adultos = piezas([['MAGILL CATHETER FORCEPS ADULT', 2, 93621]]);
  const a = adicionalesDesdeIA(adultos, 12, igual, { producto: 'SET PINZA MAGILL ADULTO/PEDIATRICA', cantidadLineaBase: 2 });
  assert.equal(84953 + totalDe(a), 178574);
});

test('3489-29 #566 espéculos: 1 de cada uno para 10 sets = cada línea es por set', () => {
  const raw = piezas([['GRAVE ESPÉCULO PEQ.', 1, 40546], ['GRAVE ESPÉCULO MEDIO', 1, 42724], ['GRAVE ESPÉCULO LAR.', 1, 45166]]);
  assert.equal(74547 + totalDe(adicionalesDesdeIA(raw, 10, igual, { producto: 'SET ESPECULOS', cantidadLineaBase: 1 })), 202983);
});

test('pocas líneas: solo cambia si es un set y TODAS traen la misma cantidad menor que lo pedido', () => {
  const quemador = piezas([['Quemador', 1, 1000]]);
  assert.equal(adicionalesDesdeIA(quemador, 10, igual, { producto: 'HORNO ROTATORIO', cantidadLineaBase: 1 })[0].cantidad, 0.1);   // no es un set
  assert.equal(adicionalesDesdeIA(quemador, 10, igual, { producto: 'SET DE HORNO', cantidadLineaBase: 10 })[0].cantidad, 0.1);     // la base es el lote
  assert.equal(adicionalesDesdeIA(quemador, 10, igual, { producto: 'SET DE HORNO', cantidadLineaBase: null })[0].cantidad, 0.1);   // una sola línea
});

// «Volver a leer» con piezas puestas por una persona: el precio base que dejó se queda; si no, se sumaba dos veces (3489-29 #564: $263.527).
test('volver a leer no cambia la base cuando las piezas las puso una persona', () => {
  assert.equal(baseAlReleer(84953, 0, true), 0);
  assert.equal(baseAlReleer(0, 231341, true), 231341);
  assert.equal(baseAlReleer(84953, 0, false), 84953);     // sin piezas de una persona: manda la lectura nueva
  assert.equal(baseAlReleer(84953, null, true), 84953);   // no había precio: se usa el leído
  assert.equal(baseAlReleer(84953, undefined, true), 84953);
});

test('727202-72-LP26: la tuerca incluida en el perno vale aunque el perno esté en la cotización más nueva del mismo proveedor', () => {
  const tuerca = { proveedor: 'DICRAN', cotizacionId: 371, precioBase: 0, precioUnitario: 0 };
  const perno = { proveedor: 'DICRAN', cotizacionId: 617, precioBase: 735, precioUnitario: 735 };
  const ajeno = { proveedor: 'INGAP', cotizacionId: 360, precioBase: 900, precioUnitario: 900 };
  assert.deepEqual(incluidosSinSuProducto([tuerca, perno, ajeno]), []);
  assert.deepEqual(incluidosSinSuProducto([tuerca, ajeno]), [tuerca]);                    // a DICRAN no se le compra nada con precio
  assert.deepEqual(incluidosSinSuProducto([tuerca, { ...tuerca }]).length, 2);            // dos incluidos no se sostienen entre sí
});
