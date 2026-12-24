// «Actualizar» del costeo digital contra la viabilidad re-analizada — caso real 3712-74-LP26
// (27-oct-2026): el costeo guardado traía «1.5 hp» y «20.000(Lt)»; la viabilidad nueva los escribe
// «1,5 hp» y «20,000(Lt)», y «Actualizar» los agregaba otra vez como productos nuevos.
// Correr con:
//   npx tsx --test app/lib/__tests__/costeo-editor-fusion-viabilidad.test.mts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fusionarConViabilidad, filasQueViabilidadYaNoTrae, quitarFilasQueViabilidadYaNoTrae, corregirDesdeViabilidad, ordenarComoViabilidad, resumenCambiosCosteo, type EstadoCosteoEditor, type FilaEditorCosteo } from '../costeo-editor';

const fila = (detalle: string, cantidad: number): FilaEditorCosteo => ({
  id: detalle, item: 1, lineaReal: null, detalle, unidad: 'UN', skuProveedor: '',
  cantidad, valorConIva: null, costoRealUnitario: null, link1: '', link2: '', link3: '',
});
const estado = (filas: FilaEditorCosteo[]): EstadoCosteoEditor =>
  ({ modalidad: 'suma_alzada', margenVenta: 27, grupos: [{ nombre: 'Costeo', linea: null, ofertamos: true, filas }] });

test('3712-74-LP26: coma o punto decimal y &quot; no duplican el producto', () => {
  const guardado = estado([
    fila('Bomba sumergible de agotamiento monofásica 1.5 hp-750 l/m', 9),
    fila('Estanque de agua vertical estándar 20.000(Lt)', 1),
    fila('Llave collar He-He 1/2"', 36),
  ]);
  const fresco = estado([
    fila('Bomba sumergible de agotamiento monofásica 1,5 hp-750 l/m', 9),
    fila('Estanque de agua vertical estándar 20,000(Lt)', 1),
    fila('Llave collar He-He 1/2&quot;', 36),
  ]);
  const r = fusionarConViabilidad(guardado, fresco);
  assert.equal(r.agregados, 0);
  assert.equal(r.estado.grupos[0].filas.length, 3);
});

test('re-análisis que cambia plurales y números de línea no duplica productos (2446-384-LE26)', () => {
  const f = (detalle: string, lineaReal: number, valorConIva: number | null = null) => ({ ...fila(detalle, 16), lineaReal, valorConIva });
  const r = fusionarConViabilidad(
    estado([f('JOFA PARA MOTORISTA - Jofa bionic', 1), f('PANTALON PARA MOTORISTAS', 2, 90000), f('PAR DE GUANTES PARA MOTORISTA - Alpinestars', 3), f('PAR DE BOTAS PARA MOTORISTAS', 4, 80000)]),
    estado([f('JOFA PARA MOTORISTA - Jofa bionic', 1), f('PAR DE GUANTES PARA MOTORISTA - Alpinestars', 1), f('PANTALÓN PARA MOTORISTA - Clover ADV o equivalente', 1), f('BOTAS PARA MOTORISTA - Dagoway tipo Corcoran', 2)]),
  );
  assert.equal(r.agregados, 0);
  assert.deepEqual(r.estado.grupos.flatMap(g => g.filas).map(x => [x.lineaReal, x.valorConIva]), [[1, null], [1, 90000], [1, null], [2, 80000]], 'conserva los precios y toma la línea nueva');
});

test('en otra línea y con dos candidatos iguales no se adivina', () => {
  const f = (detalle: string, lineaReal: number) => ({ ...fila(detalle, 30), lineaReal });
  assert.equal(fusionarConViabilidad(estado([f('Sillas escolares', 1)]), estado([f('Silla escolar - roja', 2), f('Silla escolar - azul', 3)])).agregados, 2);
});

test('mismo nombre con otra marca o medida sigue siendo otra fila', () => {
  assert.equal(fusionarConViabilidad(estado([fila('Mesa - madera', 5)]), estado([fila('Mesas - metal', 5)])).agregados, 1);
  assert.equal(fusionarConViabilidad(estado([fila('Tubo 4 mm', 5)]), estado([fila('Tubos 6 mm', 5)])).agregados, 1);
});

test('medidas distintas siguen siendo productos distintos', () => {
  const r = fusionarConViabilidad(
    estado([fila('Copla de reparación PVC C-10 DN 63', 20)]),
    estado([fila('Copla de reparación PVC C-10 DN 75', 20), fila('Bomba 1,5 hp', 1)]),
  );
  assert.equal(r.agregados, 2);
});

test('3712-74-LP26: propone quitar pauta, plazo y copias; deja una fila por producto', () => {
  const guardado = estado([
    fila('Electrofusionadora 20-160 mm Rango de operación: 20 a 160 mm.', 4),
    fila('X1', 30),
    fila('“Prevención apoyo para equipos Servicios sanitarios rurales 2026”', 120),
    fila('Electrofusionadora 20-160 mm', 4),
    fila('Bomba sumergible de agotamiento monofásica 1.5 hp-750 l/m', 9),
    fila('Bomba sumergible de agotamiento monofásica 1,5 hp-750 l/m', 9),
  ]);
  const fresco = estado([
    fila('Electrofusionadora 20-160 mm', 4),
    fila('Bomba sumergible de agotamiento monofásica 1,5 hp-750 l/m', 9),
  ]);
  const r = filasQueViabilidadYaNoTrae(guardado, fresco);
  assert.deepEqual(r.quitables.map(f => f.detalle), [
    // Gana la coincidencia EXACTA («Electrofusionadora 20-160 mm»), no la primera de la hoja: sale la que trae texto de más.
    'Electrofusionadora 20-160 mm Rango de operación: 20 a 160 mm.', 'X1', '“Prevención apoyo para equipos Servicios sanitarios rurales 2026”',
    'Bomba sumergible de agotamiento monofásica 1,5 hp-750 l/m',
  ]);
  assert.equal(r.trabajadas, 0);
});

test('nunca propone quitar filas con precio, link, SKU o costo real, ni costos adicionales o de Compras', () => {
  const guardado = estado([
    { ...fila('Con precio', 1), valorConIva: 1000 },
    { ...fila('Con link', 1), link2: 'https://tienda.cl/x' },
    { ...fila('Con SKU', 1), skuProveedor: 'ABC-1' },
    { ...fila('Con costo real', 1), costoRealUnitario: 500 },
    { ...fila('Flete', 1), esCostoAdicional: true },
    { ...fila('Agregado por Compras', 1), agregadoPorCompras: true },
    fila('', 1),
    fila('Sin nada', 1),
  ]);
  const r = filasQueViabilidadYaNoTrae(guardado, estado([]));
  assert.deepEqual(r.quitables.map(f => f.detalle), ['Sin nada']);
  assert.equal(r.trabajadas, 4);
});

test('la fila trabajada se queda con el producto y la copia vacía es la que sale', () => {
  const guardado = estado([fila('Pala metálica punta de huevo', 18), { ...fila('Pala metálica punta de huevo', 18), valorConIva: 9990 }]);
  const r = filasQueViabilidadYaNoTrae(guardado, estado([fila('Pala metálica punta de huevo', 18)]));
  assert.equal(r.quitables.length, 1);
  assert.equal(r.quitables[0].valorConIva, null);
});

// Re-análisis que actualiza solo el costeo (decisión del dueño, 28-oct-2026): corrige nombre y cantidad
// que vinieron del documento, sin pisar lo que alguien cambió a mano ni precios/links.
test('re-análisis: corrige la forma del nombre (&quot;) y la cantidad que nadie tocó', () => {
  const anterior = estado([fila('Manguera Espiralada 2&quot;x50(m)', 9), fila('Pozometro 50(m)', 9)]);
  const guardada = { ...fila('Manguera Espiralada 2&quot;x50(m)', 9), valorConIva: 223990, link1: 'https://x' };
  const actual = estado([guardada, fila('Pozometro 50(m)', 9)]);
  const nuevo = estado([fila('Manguera Espiralada 2"x50(m)', 9), fila('Pozometro 50(m)', 12)]);
  const r = corregirDesdeViabilidad(actual, nuevo, anterior);
  const [m, p] = r.estado.grupos[0].filas;
  assert.equal(r.corregidos, 2);
  assert.equal(m.detalle, 'Manguera Espiralada 2"x50(m)');
  assert.equal(m.valorConIva, 223990);
  assert.equal(m.link1, 'https://x');
  assert.equal(p.cantidad, 12);
});

test('re-análisis: una cantidad cambiada a mano no se pisa', () => {
  const r = corregirDesdeViabilidad(
    estado([fila('Pozometro 50(m)', 10)]), estado([fila('Pozometro 50(m)', 12)]), estado([fila('Pozometro 50(m)', 9)]));
  assert.equal(r.corregidos, 0);
  assert.equal(r.estado.grupos[0].filas[0].cantidad, 10);
});

test('re-análisis: el detalle complementado a mano conserva el complemento', () => {
  const editada = { ...fila('Electrofusionadora 20-160mm Potencia: 2,5 kW', 4), detalleBase: 'Electrofusionadora 20-160mm' };
  const r = corregirDesdeViabilidad(
    estado([editada]), estado([fila('Electrofusionadora 20-160mm Ref. X', 4)]), estado([fila('Electrofusionadora 20-160mm', 4)]));
  assert.equal(r.estado.grupos[0].filas[0].detalle, 'Electrofusionadora 20-160mm Ref. X Potencia: 2,5 kW');
  assert.equal(r.estado.grupos[0].filas[0].detalleBase, 'Electrofusionadora 20-160mm Ref. X');
});

// 3712-74-LP26 (28-oct-2026): el costeo traía los nombres escritos distinto a la viabilidad (espacios,
// signos, erratas de OCR) y «Actualizar» agregó 23 copias sin precio.
test('mismo nombre con otros espacios, signos o 1-2 letras distintas no se duplica', () => {
  const guardado = estado([
    fila('Generador eléctrico diésel portátil 4 kw', 9), fila('Estanque Químitank 150 (Lt)', 9),
    fila('Suministro e Instalación Bomba SSR El Estuerzo', 1), fila('Chuzo de acero 1,6 (m)', 18),
    fila('Cono de seguridad 90cm, base pesada', 36), fila('Set llave punta corona 6" – 32"', 9),
  ]);
  const fresco = estado([
    fila('Generador eléctrico diésel partátil 4 kw', 9), fila('Estanque Quimitank 150(Lt)', 9),
    fila('Suministro e Instalación Bomba SSR El Esfuerzo', 1), fila('Chuzo de acero 1.6(m)', 18),
    fila('Cono de seguridad 90 cm. base pesada', 36), fila('Set llave punta corona 6&quot;-32&quot;', 9),
  ]);
  assert.equal(fusionarConViabilidad(guardado, fresco).agregados, 0);
});

test('mismos letras con otros números siguen siendo productos distintos', () => {
  const r = fusionarConViabilidad(
    estado([fila('Válvula Elastomérica 80(mm) PN 10', 27), fila('Union Autobloqueante 2" Fierro Fundido', 18)]),
    estado([fila('Válvula Elastomérica 50(mm) PN 10', 27), fila('Union Autobloqueante 3" Fierro Fundido', 18)]),
  );
  assert.equal(r.agregados, 2);
});

test('«½” – ¾” y 1"» es lo mismo que «1/2"-3/4" y 1"»', () => {
  const r = fusionarConViabilidad(
    estado([fila('Obturador de cañeria profesional cobre 1/2"-3/4" y 1"', 9)]),
    estado([fila('Obturador de cañeria profesional cobre ½” – ¾” y 1"', 9)]),
  );
  assert.equal(r.agregados, 0);
});

test('re-análisis: la errata de OCR se corrige con el nombre del documento si nadie lo complementó', () => {
  const guardada = { ...fila('Suministro e Instalación Bomba SSR El Estuerzo', 1), valorConIva: 2051293, link1: 'https://x' };
  const r = corregirDesdeViabilidad(estado([guardada]), estado([fila('Suministro e Instalación Bomba SSR El Esfuerzo', 1)]), null);
  assert.equal(r.estado.grupos[0].filas[0].detalle, 'Suministro e Instalación Bomba SSR El Esfuerzo');
  assert.equal(r.estado.grupos[0].filas[0].valorConIva, 2051293);
  const conComplemento = { ...guardada, detalleBase: 'Suministro e Instalación Bomba SSR El Estuerzo', detalle: 'Suministro e Instalación Bomba SSR El Estuerzo (con flete)' };
  const r2 = corregirDesdeViabilidad(estado([conComplemento]), estado([fila('Suministro e Instalación Bomba SSR El Esfuerzo', 1)]), null);
  assert.equal(r2.estado.grupos[0].filas[0].detalle, conComplemento.detalle);
});

test('2446-307-LE26: al re-analizar el costeo queda en el orden del anexo económico', () => {
  const guardado = estado([
    { ...fila('Pack de 10 un de discos de desbaste', 10), valorConIva: 4 },
    fila('Llave ajustable de 12" de acero', 2),
    { ...fila('Flete a Coquimbo', 1), esCostoAdicional: true },
    fila('Set de brocas SDS Plus, makita o equivalente', 2),
    fila('Juego de herramientas de 151 piezas', 1),
  ]);
  const fresco = estado([
    fila('Pack de 10 un de discos de desbaste', 10), fila('Set de brocas SDS Plus, makita o equivalente', 2),
    fila('Juego de herramientas de 151 piezas', 1), fila('Llave ajustable de 12" de acero', 2),
  ]);
  const r = ordenarComoViabilidad(guardado, fresco);
  assert.deepEqual(r.estado.grupos[0].filas.map(f => f.detalle), [
    'Pack de 10 un de discos de desbaste', 'Set de brocas SDS Plus, makita o equivalente',
    'Juego de herramientas de 151 piezas', 'Llave ajustable de 12" de acero', 'Flete a Coquimbo',
  ]);
  assert.deepEqual(r.estado.grupos[0].filas.map(f => f.item), [1, 2, 3, 4, 5]);
  assert.equal(r.estado.grupos[0].filas[0].valorConIva, 4);
  assert.equal(ordenarComoViabilidad(r.estado, fresco).reordenados, 0);
});

// 1028897-42-LP26 (28-oct-2026): en cada re-análisis la IA reescribía el nombre («Notebook» → «Notebook -
// Ryzen 5 3450U», «… igual o superior» → «… o superior») y el costeo agregaba una copia: la línea 3 pasó
// de 8 a 11 filas en tres re-análisis.
test('re-análisis: el nombre reescrito por la IA no agrega copia y se corrige si nadie lo tocó', () => {
  const l3 = (detalle: string, cantidad: number): FilaEditorCosteo => ({ ...fila(detalle, cantidad), lineaReal: 3 });
  const anterior = estado([l3('Notebook', 57), l3('Tablet', 35), l3('Proyector - Epson PowerLite W49 igual o superior', 10)]);
  const actual = estado([
    { ...l3('Notebook', 57), valorConIva: 450000 }, l3('Tablet', 35), l3('Proyector - Epson PowerLite W49 igual o superior', 10),
  ]);
  const nuevo = estado([l3('Notebook - Ryzen 5 3450U', 57), l3('Tablet - Dimensity 6300', 35), l3('Proyector - Epson PowerLite W49 o superior', 10)]);
  const f = fusionarConViabilidad(actual, nuevo);
  assert.equal(f.agregados, 0);
  const c = corregirDesdeViabilidad(f.estado, nuevo, anterior);
  assert.deepEqual(c.estado.grupos[0].filas.map(x => x.detalle), [
    'Notebook - Ryzen 5 3450U', 'Tablet - Dimensity 6300', 'Proyector - Epson PowerLite W49 o superior',
  ]);
  assert.equal(c.estado.grupos[0].filas[0].valorConIva, 450000);
  assert.equal(filasQueViabilidadYaNoTrae(actual, nuevo).quitables.length, 0);
});

test('nombre reescrito con otra cantidad, otra línea u otra medida sigue siendo otro producto', () => {
  const en = (linea: number, detalle: string, cantidad: number): FilaEditorCosteo => ({ ...fila(detalle, cantidad), lineaReal: linea });
  assert.equal(fusionarConViabilidad(estado([en(1, 'Notebook', 57)]), estado([en(1, 'Notebook - Ryzen 5', 20)])).agregados, 1);
  assert.equal(fusionarConViabilidad(estado([en(1, 'Notebook', 57)]), estado([en(2, 'Notebook - Ryzen 5', 57)])).agregados, 1);
  assert.equal(fusionarConViabilidad(estado([en(1, 'Basurero acero inox con tapa 16 lt', 1)]), estado([en(1, 'Basurero acero inox con tapa 12 lt', 1)])).agregados, 1);
  assert.equal(fusionarConViabilidad(estado([en(1, 'Silla escolar', 30)]), estado([en(1, 'Mesa escolar', 30)])).agregados, 1);
});

test('701426-14 / 1002588-102: palabras reordenadas o nombre corto vs largo no duplican', () => {
  const r = fusionarConViabilidad(
    estado([fila('SET TASAS DE LOZA 12 BLANCO', 2), fila('TACA TACA', 4)]),
    estado([fila('SET 12 TAZAS DE LOZA 12 BLANCO', 2), fila('TACA TACA MEDIDAS: LARGO 145 MM, ANCHO 93 CMS', 4)]),
  );
  assert.equal(r.agregados, 0);
});

test('701426-14: «set de vasos» y «set de copas» con el mismo número no se confunden', () => {
  assert.equal(fusionarConViabilidad(estado([fila('SET VASOS CORTOS 12 VIDRIO', 3)]), estado([fila('SET COPAS 12 DE AGUA VIDRIO 390 ML.', 3)])).agregados, 1);
});

// 2827-102-LE26 (28-oct-2026): las dos líneas de la viabilidad se llaman igual («Barredora de suelos», el nombre
// genérico de Mercado Público). El re-análisis tomaba la primera y movía la barredora manual de LINEA2 a LINEA1,
// donde la hoja tenía recargo 0 %: el precio de venta bajaba en silencio de $774.687 a $609.989.
test('dos líneas con el mismo nombre: la fila no se cambia de línea ni de hoja (regresión 2827-102-LE26)', () => {
  const conLinea = (detalle: string, lineaReal: number): FilaEditorCosteo => ({ ...fila(detalle, 1), lineaReal });
  const guardado: EstadoCosteoEditor = { modalidad: 'por_linea', margenVenta: 27, grupos: [
    { nombre: 'LINEA1', linea: 1, ofertamos: true, margenVenta: 0, filas: [{ ...conLinea('Barredora mecánica eléctrica para limpieza urbana', 1), margenVenta: 17 }] },
    { nombre: 'LINEA2', linea: 2, ofertamos: true, filas: [conLinea('Barredora de suelos manual - sin especificaciones adicionales', 2)] },
  ] };
  const fresco: EstadoCosteoEditor = { modalidad: 'por_linea', margenVenta: 27, grupos: [
    { nombre: 'LINEA1', linea: 1, ofertamos: true, filas: [conLinea('Barredora de suelos', 1)] },
    { nombre: 'LINEA2', linea: 2, ofertamos: true, filas: [conLinea('Barredora de suelos', 2)] },
  ] };
  const r = fusionarConViabilidad(guardado, fresco);
  assert.equal(r.reclasificados, 0);
  assert.deepEqual(r.estado.grupos.map(g => [g.nombre, g.filas.map(f => f.lineaReal)]), [['LINEA1', [1]], ['LINEA2', [2]]]);
  // Un producto que la viabilidad trae SOLO en otra línea sí se mueve (la reclasificación de siempre).
  const movido = fusionarConViabilidad(guardado, { ...fresco, grupos: [fresco.grupos[0]] });
  assert.equal(movido.reclasificados, 1);
});

test('el registro de cambios dice cuando una fila cambia de hoja o de línea (regresión 2827-102-LE26)', () => {
  const f = { ...fila('Barredora de suelos', 1), lineaReal: 1 };
  const antes: EstadoCosteoEditor = { modalidad: 'por_linea', margenVenta: 27, grupos: [{ nombre: 'LINEA1', linea: 1, ofertamos: true, filas: [f] }] };
  const despues: EstadoCosteoEditor = { modalidad: 'por_linea', margenVenta: 27, grupos: [
    { nombre: 'LINEA1', linea: 1, ofertamos: true, filas: [] },
    { nombre: 'LINEA2', linea: 2, ofertamos: true, filas: [{ ...f, lineaReal: 2 }] },
  ] };
  assert.deepEqual(resumenCambiosCosteo(antes, despues), ['Nueva hoja LINEA2 (1 ítem(s))', '"Barredora de suelos": hoja LINEA1 → LINEA2 · línea 1 → 2']);
});

test('resumenCambiosCosteo: anota hojas nuevas/eliminadas, detalle de ítems, links y orden', () => {
  const a = { ...fila('Horno', 1), id: 'a' }, b = { ...fila('Mesa', 2), id: 'b', link1: 'x' };
  const antes: EstadoCosteoEditor = { modalidad: 'por_linea', margenVenta: 27, grupos: [
    { nombre: 'LINEA1', linea: 1, ofertamos: true, filas: [a, b] },
    { nombre: 'LINEA2', linea: 2, ofertamos: true, filas: [] },
  ] };
  const nueva = { ...fila('Flete', 1), id: 'c', esCostoAdicional: true, costoAdicionalNeto: 5000 };
  const despues: EstadoCosteoEditor = { modalidad: 'por_linea', margenVenta: 27, grupos: [
    { nombre: 'LINEA1', linea: 1, ofertamos: true, filas: [{ ...b, link1: '', link2: 'y' }, a, nueva] },
    { nombre: 'LINEA3', linea: 3, ofertamos: true, filas: [] },
  ] };
  const r = resumenCambiosCosteo(antes, despues).join(' | ');
  for (const t of ['Nueva hoja LINEA3', 'Hoja LINEA2 eliminada', 'Agregó el ítem "Flete" (costo adicional $5.000) en LINEA1', 'link 1 quitado, link 2 agregado', 'cambió el orden']) assert.ok(r.includes(t), t + ' ← ' + r);
});

// 2410-21-LE26 (11-nov-2026): el costeo se armó con una lectura mala (inhabilidades, presupuesto pegado al
// nombre, duplicados, monturas cortadas). Al re-analizar con las 7 líneas bien leídas el costeo no cambiaba y
// «Actualizar» proponía quitar la fila LIMPIA y dejar la sucia.
const filaL = (detalle: string, cantidad: number, linea: number, extra: Partial<FilaEditorCosteo> = {}): FilaEditorCosteo =>
  ({ ...fila(detalle, cantidad), id: `${linea}-${detalle}`, lineaReal: linea, ...extra });
const hoja = (linea: number, filas: FilaEditorCosteo[]) => ({ nombre: `LINEA${linea}`, linea, ofertamos: true, filas });
const LINEAS: [string, number][] = [['Cono tonómetro compatible con equipo Perkins Clement Clarke modelo mk3', 4], ['Maleta de lentes ópticos aro plástico', 1],
  ['Montura de prueba de lentes adulto', 3], ['Montura de prueba de lentes pediátrica', 2], ['Campímetro computarizado', 1], ['Pantalla de optotipos led', 1], ['Tonómetro de rebote', 1]];
const frescoUapo = (): EstadoCosteoEditor => ({ modalidad: 'por_linea', margenVenta: 27, grupos: LINEAS.map(([d, c], i) => hoja(i + 1, [filaL(d, c, i + 1)])) });
const sucioUapo = (): EstadoCosteoEditor => ({ modalidad: 'por_linea', margenVenta: 27, grupos: [
  hoja(1, [filaL('Haber sido condenado por cualquiera de los delitos de cohecho contemplados en el título V', 2, 1), filaL('CUMPLIMIENTO DE REQUISITOS FORMALES Se evaluará según lo indicado en cláusula N°14.4.', 4, 1), filaL(LINEAS[0][0], 4, 1)]),
  hoja(2, [filaL(LINEAS[1][0], 1, 2), filaL('MONTURA DE PRUEBA DE', 3, 2), filaL('MONTURA DE PRUEBA DE', 2, 2)]),
  hoja(4, [filaL('Montura de prueba de lentes pediátrica $1.100.000', 2, 4)]),
  hoja(5, [filaL('Campímetro computarizado $32.000.000', 1, 5), filaL('Campímetro computarizado', 1, 5)]),
  hoja(6, [filaL('Pantalla de optotipos led $6.000.000', 1, 6), filaL('Pantalla de optotipos led', 1, 6)]),
  hoja(7, [filaL('Tonómetro de rebote $6.000.000', 100, 7), filaL('Tonómetro de rebote', 1, 7)]),
] });

test('Actualizar deja la fila LIMPIA y propone quitar la sucia (no al revés)', () => {
  const { quitables } = filasQueViabilidadYaNoTrae(sucioUapo(), frescoUapo());
  const nombres = quitables.map(f => f.detalle);
  assert.ok(nombres.includes('Campímetro computarizado $32.000.000') && nombres.includes('Pantalla de optotipos led $6.000.000') && nombres.includes('Tonómetro de rebote $6.000.000'));
  assert.ok(!nombres.includes('Campímetro computarizado') && !nombres.includes('Tonómetro de rebote'));
  assert.equal(nombres.filter(n => n === 'MONTURA DE PRUEBA DE').length, 2, 'un nombre cortado que calza con dos líneas no dice cuál es: se quita');
  assert.ok(!nombres.includes('Montura de prueba de lentes pediátrica $1.100.000'), 'es la única pediátrica: se queda (y se corrige el nombre)');
});

test('re-análisis: quita lo sin trabajo, agrega las monturas y deja 7 líneas limpias', () => {
  const nuevo = frescoUapo();
  const q = quitarFilasQueViabilidadYaNoTrae(sucioUapo(), nuevo);
  assert.equal(q.quitadas.length, 7);
  const f = fusionarConViabilidad(q.estado, nuevo);
  assert.equal(f.agregados, 1, 'la montura de adulto (línea 3) no existía');
  const c = corregirDesdeViabilidad(f.estado, nuevo, null);
  const filas = c.estado.grupos.flatMap(g => g.filas);
  assert.deepEqual(filas.map(x => [x.lineaReal, x.detalle, x.cantidad]).sort((a, b) => (a[0] as number) - (b[0] as number)), LINEAS.map(([d, n], i) => [i + 1, d, n]));
  assert.deepEqual(c.estado.grupos.map(g => g.linea), [1, 2, 3, 4, 5, 6, 7], 'hojas en orden de línea');
});

test('re-análisis NO quita una fila con precio, link o SKU aunque el documento ya no la traiga', () => {
  const sucio = sucioUapo();
  sucio.grupos[0].filas[0] = { ...sucio.grupos[0].filas[0], valorConIva: 15000 };
  const q = quitarFilasQueViabilidadYaNoTrae(sucio, frescoUapo());
  assert.ok(q.estado.grupos[0].filas.some(f => f.detalle.startsWith('Haber sido condenado')), 'la fila trabajada se queda');
  assert.equal(q.quitadas.length, 6);
});

test('re-análisis: una fila sin línea (agregada a mano, sin precio todavía) NO se quita sola', () => {
  const sucio = sucioUapo();
  sucio.grupos[0].filas.push({ ...fila('Fassi F95B.0.23', 3), id: 'manual', lineaReal: null });
  const auto = quitarFilasQueViabilidadYaNoTrae(sucio, frescoUapo(), { soloDelDocumento: true });
  assert.ok(auto.estado.grupos[0].filas.some(f => f.id === 'manual'), 'la fila manual se queda');
  assert.equal(auto.quitadas.length, 7);
  // «Actualizar» (pregunta antes) sí la ofrece.
  assert.ok(filasQueViabilidadYaNoTrae(sucio, frescoUapo()).quitables.some(f => f.id === 'manual'));
});

test('727202-72-LP26: el mismo producto pedido para varios SSR queda una fila por copia, y Actualizar otra vez no duplica', () => {
  const fresco = estado([
    fila('Pozómetro de 100 m.', 1), fila('Rotomartillo.Solo entrega', 1),
    fila('Pozómetro de 100 m.', 1), fila('Rotomartillo.Solo entrega', 1), fila('Pozómetro de 100 m.', 1),
  ]);
  const desdeCero = fusionarConViabilidad(estado([]), fresco);
  assert.equal(desdeCero.agregados, 5);
  const guardado = estado([fila('Pozómetro de 100 m.', 1), fila('Rotomartillo.Solo entrega', 1)]);
  const r = fusionarConViabilidad(guardado, fresco);
  assert.equal(r.agregados, 3);
  assert.equal(fusionarConViabilidad(r.estado, fresco).agregados, 0);
});

test('727202-72-LP26: el costeo avisa cuando tiene menos ítems que la lista de la viabilidad', async () => {
  const { itemsEsperadosDelInforme, itemsFaltantes } = await import('../costeo-editor-fusion');
  const informe = { manifiesto_productos: Array.from({ length: 133 }, () => ({ linea: 1 })), productos: { conteo_cruzado: { declarado: 146 } } };
  const esperados = itemsEsperadosDelInforme(informe);
  assert.deepEqual(esperados, { viabilidad: 133 });
  const filas = (n: number) => Array.from({ length: n }, (_, i) => fila(`Producto ${i}`, 1));
  assert.deepEqual(itemsFaltantes(estado(filas(120)), esperados), { tiene: 120, esperado: 133 });
  // El total declarado por la IA (146) ya no dispara el aviso: 141 filas con 133 en la lista no es falta.
  assert.equal(itemsFaltantes(estado(filas(141)), esperados), null);
  assert.equal(itemsFaltantes(estado(filas(133)), esperados), null);
  // Gastos extra y costos adicionales no cuentan como ítems de las bases.
  const conGasto = estado([...filas(132), { ...fila('Flete', 1), agregadoPorCompras: true }]);
  assert.equal(itemsFaltantes(conGasto, esperados)?.tiene, 132);
  // Con una línea apagada, manda la lista de las líneas que se ofertan.
  assert.deepEqual(itemsEsperadosDelInforme({ ...informe, manifiesto_productos: [{ linea: 1 }, { linea: 2 }] }, [2]), { viabilidad: 1 });
});

// 1171317-108-LE26 (negocio 1931): dos presupuestos (A cancha de rugby, B sede social) en una lista, con productos que se
// repiten con cantidades distintas. El costeo quedó con el nombre y la cantidad de A en cinco filas de B.
const lineaUno = (detalle: string, cantidad: number | null): FilaEditorCosteo => ({ ...fila(detalle, cantidad as number), lineaReal: 1, cantidad });

test('1171317-108-LE26: el producto repetido en A y B se corrige con SU copia, no con la primera', () => {
  const guardado = estado([
    lineaUno('PERFIL ACERO CINTAC REDONDO 8MMX6M ESTRIADO', 150),
    lineaUno('PERFIL ACERO CINTAC REDONDO 8 MMX6 M ESTRIADO', 218),
    lineaUno('MADERA VERDE -2"X3"X3,2 M', 15),
    lineaUno('MADERA VERDE 2"X3"X3,2M', 485),
  ]);
  const r = corregirDesdeViabilidad(guardado, guardado, guardado);
  assert.equal(r.corregidos, 0);
  assert.deepEqual(r.estado.grupos[0].filas.map(f => f.cantidad), [150, 218, 15, 485]);
});

test('separarPorSecciones: A y B en hojas, sin los rótulos, con nombres y totales de ítems intactos', async () => {
  const { separarPorSecciones, seccionesDelCosteo } = await import('../costeo-editor-fusion');
  const e = estado([
    lineaUno('Madera impregnada', 224), lineaUno('Cemento', 297),
    lineaUno('B) PRESUPUESTO ADQUISICIÓN DE MATERIALES SEDE SOCIAL', null),
    lineaUno('Cemento', 1040), lineaUno('Perfil', 218),
  ]);
  assert.deepEqual(seccionesDelCosteo(e), ['B']);
  const r = separarPorSecciones(e, { A: 'A · Cancha', B: 'B · Sede social' });
  assert.equal(r.modalidad, 'por_categoria');
  assert.deepEqual(r.grupos.map(g => [g.nombre, g.filas.length]), [['A · Cancha', 2], ['B · Sede social', 2]]);
  assert.deepEqual(r.grupos[1].filas.map(f => [f.item, f.cantidad]), [[1, 1040], [2, 218]]);
  // Sin rótulos o con varias hojas ya hechas, no hace nada.
  assert.equal(separarPorSecciones(estado([lineaUno('Cemento', 1)])).grupos.length, 1);
  assert.equal(seccionesDelCosteo(r).length, 0);
});

test('un rótulo con cantidad o precio NO es una sección', async () => {
  const { seccionesDelCosteo } = await import('../costeo-editor-fusion');
  assert.deepEqual(seccionesDelCosteo(estado([lineaUno('B) Cemento 25 kg', 3)])), []);
  assert.deepEqual(seccionesDelCosteo(estado([lineaUno('PRESUPUESTO TOTAL (A + B)', null)])), []);
});

test('1171317-108-LE26: rótulos de la planilla (encabezado, total, firma) no son productos; los de sección no cuentan como ítems', async () => {
  const { esFilaNoProducto } = await import('../fila-no-producto');
  const { itemsEsperadosDelInforme } = await import('../costeo-editor-fusion');
  for (const t of ['DESCRIPCION', 'Descripción', 'PRESUPUESTO TOTAL (A + B)', 'Nombre y Firma del Oferente o Representante U.T.P.']) assert.equal(esFilaNoProducto(t), true, t);
  // Productos reales que usan esas palabras siguen siendo productos.
  for (const t of ['Descripción técnica de bomba', 'CEMENTO POLPAICO SACO 25 KG', 'Total station Leica', 'Firma digital token USB']) assert.equal(esFilaNoProducto(t), false, t);
  // El rótulo «B) PRESUPUESTO…» se queda (sirve de corte) pero no se cuenta como ítem esperado.
  const informe = { manifiesto_productos: [
    { linea: 1, descripcion: 'Cemento', cantidad: 297 }, { linea: 1, descripcion: 'B) PRESUPUESTO ADQUISICIÓN DE MATERIALES SEDE SOCIAL', cantidad: null },
    { linea: 1, descripcion: 'Cemento', cantidad: 1040 },
  ] };
  assert.deepEqual(itemsEsperadosDelInforme(informe), { viabilidad: 2 });
});

test('re-análisis: una línea entera que no vino NO se borra sola (1002584-15-LR26)', async () => {
  const { quitarFilasQueViabilidadYaNoTrae } = await import('../costeo-editor-fusion');
  const fila = (id: string, lineaReal: number, detalle: string) => ({ id, item: 1, lineaReal, detalle, cantidad: 1, valorConIva: null, costoRealUnitario: null, link1: '', link2: '', link3: '', skuProveedor: '', unidad: 'un' });
  const est = (filas: any[]) => ({ modalidad: 'por_linea', margenVenta: 25, grupos: [{ nombre: 'x', linea: null, ofertamos: true, filas }] }) as any;
  const actual = est([fila('a', 1, 'silla escolar'), fila('b', 1, 'fila sucia'), fila('c', 3, 'estante librero')]);
  const r = quitarFilasQueViabilidadYaNoTrae(actual, est([fila('z', 1, 'silla escolar')]), { soloDelDocumento: true });
  assert.deepEqual(r.quitadas.map(f => f.id), ['b']);
});

test('1274285-66-L126: la misma lista con nombres más completos no duplica un costeo ya hecho', () => {
  const con = (d: string, c: number, linea: number, valor: number | null = null, id = d) => ({ ...fila(d, c), id, lineaReal: linea, valorConIva: valor });
  const viejo = estado([con('Tornillos', 100, 1, 298, 'a'), con('Tarugos', 100, 1, 43, 'b'), con('Tornillos', 100, 1, 40, 'c'), con('Tiras de perfil', 17, 1, 7390, 'd'), con('Brochas', 10, 1, null, 'e')]);
  const nuevo = estado([con('Tornillos concreto de 8"', 100, 15), con('Tarugos Fisher de 8"', 100, 16), con('Tornillos hilo grueso', 100, 17), con('Tiras de perfil: Perfil 20x20x2', 17, 4), con('Brochas de 2"', 10, 11)]);
  assert.equal(filasQueViabilidadYaNoTrae(viejo, nuevo).quitables.length, 0);
  const r = fusionarConViabilidad(viejo, nuevo);
  assert.equal(r.agregados, 0);
  const c = corregirDesdeViabilidad(r.estado, nuevo, viejo).estado.grupos[0].filas;
  assert.deepEqual(c.map(f => [f.detalle, f.valorConIva, f.lineaReal]), [['Tornillos concreto de 8"', 298, 15], ['Tarugos Fisher de 8"', 43, 16], ['Tornillos hilo grueso', 40, 17], ['Tiras de perfil: Perfil 20x20x2', 7390, 4], ['Brochas de 2"', null, 11]]);
});

test('si la lista cambió (orden, cantidad o medida), no se une por posición', () => {
  const base = [fila('Silla roja', 2), fila('Mesa', 2), fila('Copla DN 63', 2)];
  const agrega = (f: FilaEditorCosteo[]) => fusionarConViabilidad(estado(base), estado(f)).agregados;
  assert.equal(agrega([fila('Silla roja', 2), fila('Mesa plegable', 2), fila('Copla DN 75', 2)]), 1);
  assert.equal(agrega([fila('Mesa', 2), fila('Silla roja', 2), fila('Copla DN 63', 2)]), 0);
  assert.equal(agrega([fila('Silla roja', 2), fila('Escritorio', 2), fila('Copla DN 63', 2)]), 1);
});

// 3797-59-LE26 (24-dic-2026): regla del dueño, el nombre es siempre el que trae el documento.
test('el nombre que la IA escribió a su manera queda como en el documento, con o sin precio; lo escrito a mano no', () => {
  const doc = 'Basurero, de preferencia, modelo TOR, marca Novatilu, Ref. UP21PT o superior calidad';
  const guardada = { ...fila('Basurero, modelo TOR, marca Novatilu, Ref. UP21PT o superior calidad - Novatilu, Ref. UP21PT o superior calidad', 14), valorConIva: 99990, link1: 'https://x' };
  const nuevo = estado([fila(doc, 14)]);
  const r = corregirDesdeViabilidad(estado([guardada]), nuevo, null).estado.grupos[0].filas[0];
  assert.deepEqual([r.detalle, r.valorConIva, r.link1, r.cantidad], [doc, 99990, 'https://x', 14]);
  const aMano = { ...guardada, detalleBase: guardada.detalle, detalle: guardada.detalle + ' (gris)' };
  assert.equal(corregirDesdeViabilidad(estado([aMano]), nuevo, null).estado.grupos[0].filas[0].detalle, aMano.detalle);
});

test('la marca que piden las bases, tras el nombre del documento, no se quita; el relleno de la IA sí', () => {
  const una = (d: string) => corregirDesdeViabilidad(estado([{ ...fila(d, 50), valorConIva: 21306 }]), estado([fila('Barniz Roble claro', 50)]), null).estado.grupos[0].filas[0].detalle;
  assert.equal(una('Barniz Roble claro - Ceresita, Sipa, similar o superior calidad'), 'Barniz Roble claro - Ceresita, Sipa, similar o superior calidad');
  assert.equal(una('Barniz Roble claro - sin marca/modelo de referencia específico'), 'Barniz Roble claro');
});

test('dos filas que calzan con el mismo producto no quedan con el mismo nombre', () => {
  const con = (d: string) => ({ ...fila(d, 3), valorConIva: 1000 });
  const r = corregirDesdeViabilidad(estado([con('Pala metálica punta'), con('Pala metálica punta de huevo')]), estado([fila('Pala metálica punta de huevo', 3)]), null);
  assert.deepEqual(r.estado.grupos[0].filas.map(f => f.detalle), ['Pala metálica punta', 'Pala metálica punta de huevo']);
});
