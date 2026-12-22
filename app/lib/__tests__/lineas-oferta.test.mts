// Tests del SELECTOR DE LÍNEAS A OFERTAR (migración 78) y del fix de numeración del lado
// comercial que lo hace posible.
// Correr con:
//   npx tsx --test app/lib/__tests__/lineas-oferta.test.mts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  lineasDelInforme, presupuestoPorRubro, generarItemsDesdeViabilidad, filtrarPorLineasOfertadas, resumirChecklist,
  estadoDeBloque, esAlertaDeCumplimiento, type ItemGenerado,
} from '../checklist-comercial';
import { lineasTecnicasDelInforme } from '../auditor-tecnico-core';

// Manifiesto con la forma REAL que guarda viabilidad: `linea` es texto con prefijo ("L7"), y una
// misma línea puede traer varios productos (línea-paquete). Caso 986278-14-LE26 en miniatura:
// 3 líneas reales (5, 7, 9) repartidas en 6 productos.
const INFORME_POR_LINEA = {
  modalidad: { tipo: 'por_linea', estado: 'OK' },
  manifiesto_productos: [
    { linea: 'L5', descripcion: 'Escalera telescópica', cantidad: 2, unidad_medida: 'un',
      presupuesto_linea: 500000, caracteristicas: ['Altura 3,8 m'] },
    { linea: 'L7', descripcion: 'Esmeril angular', cantidad: 1, unidad_medida: 'un',
      presupuesto_linea: 900000, caracteristicas: ['Potencia 1.200 W o superior'] },
    { linea: 'L7', descripcion: 'Taladro percutor', cantidad: 1, unidad_medida: 'un',
      presupuesto_linea: 900000, caracteristicas: ['Mandril 13 mm'] },
    { linea: 'L7', descripcion: 'Careta de soldar', cantidad: 1, unidad_medida: 'un',
      presupuesto_linea: 900000, caracteristicas: ['Fotosensible'] },
    { linea: 'L9', descripcion: 'Carro de herramientas', cantidad: 1, unidad_medida: 'un',
      presupuesto_linea: 300000, caracteristicas: ['162 piezas'] },
    { linea: 'L9', descripcion: 'Foco LED trípode', cantidad: 4, unidad_medida: 'un',
      presupuesto_linea: 300000, caracteristicas: ['Inalámbrico'] },
  ],
};

// ─── NUMERACIÓN: el lado comercial tenía el MISMO bug que el técnico ──────────────────────────
// `Number("L7")` da NaN y `NaN || i+1` caía SIEMPRE al índice del array, así que 6 productos de
// 3 líneas generaban 6 precios numerados 1..6 por POSICIÓN. Sin esto el selector filtraría bien
// el bloque técnico y mal el comercial, que es peor que no filtrar: el asistente vería
// desaparecer el precio de una línea a la que SÍ se postula.
test('lineasDelInforme lee el número REAL de la línea, no la posición en el array', () => {
  assert.deepEqual(lineasDelInforme(INFORME_POR_LINEA).map(l => l.linea), [5, 7, 9]);
});

test('los dos lados (comercial y técnico) numeran IGUAL — el selector filtra por ese número', () => {
  const comercial = lineasDelInforme(INFORME_POR_LINEA).map(l => l.linea);
  const tecnico = lineasTecnicasDelInforme(INFORME_POR_LINEA).map(l => l.linea);
  assert.deepEqual(comercial, tecnico);
});

test('una línea-paquete deja UN solo precio (se cotiza una vez) pero conserva su presupuesto', () => {
  const l7 = lineasDelInforme(INFORME_POR_LINEA).find(l => l.linea === 7)!;
  assert.equal(l7.presupuestoLinea, 900000);
  assert.equal(lineasDelInforme(INFORME_POR_LINEA).filter(l => l.linea === 7).length, 1);
});

test('sin número de línea reconocible se cae a la posición (no se inventa un número)', () => {
  const sinLinea = { modalidad: { tipo: 'por_linea' }, manifiesto_productos: [{ descripcion: 'A' }, { descripcion: 'B' }] };
  assert.deepEqual(lineasDelInforme(sinLinea).map(l => l.linea), [1, 2]);
});

// ─── FILTRO POR LÍNEAS OFERTADAS ──────────────────────────────────────────────────────────────
const item = (over: Partial<ItemGenerado>): ItemGenerado => ({
  bloque: 'TECNICO', tipo: 'linea_tecnica', titulo: 'x', descripcion: null,
  criticidad: 'PUNTAJE_CONDICIONANTE', ponderacion: null, fuenteCita: null, origen: 'viabilidad',
  claveOrigen: 'x', generable: false, lineaNumero: null, orden: 0, ...over,
});

test('sin decisión guardada (null) se genera TODO, igual que antes de la migración 78', () => {
  const items = [item({ lineaNumero: 1 }), item({ lineaNumero: 2 })];
  assert.equal(filtrarPorLineasOfertadas(items, null).length, 2);
  assert.equal(filtrarPorLineasOfertadas(items, undefined).length, 2);
});

// Fail-open deliberado: una lista vacía solo puede venir de un bug o de datos corruptos, y ahí
// preferimos generar de más antes que dejar el checklist en blanco sin que nadie lo pidiera.
test('una lista VACÍA no borra el checklist: se trata como "sin decisión"', () => {
  const items = [item({ lineaNumero: 1 }), item({ lineaNumero: 2 })];
  assert.equal(filtrarPorLineasOfertadas(items, []).length, 2);
});

test('con decisión, solo sobreviven las líneas ofertadas', () => {
  const items = [item({ lineaNumero: 5 }), item({ lineaNumero: 7 }), item({ lineaNumero: 9 })];
  assert.deepEqual(filtrarPorLineasOfertadas(items, [7]).map(i => i.lineaNumero), [7]);
});

test('los ítems SIN línea (anexos, plazo, precio total) nunca se filtran', () => {
  const items = [
    item({ lineaNumero: null, bloque: 'ADMINISTRATIVO', tipo: 'documento', claveOrigen: 'anexo:a' }),
    item({ lineaNumero: 2 }),
  ];
  const out = filtrarPorLineasOfertadas(items, [7]);
  assert.equal(out.length, 1);
  assert.equal(out[0].claveOrigen, 'anexo:a');
});

// ─── INTEGRACIÓN: el caso real que motivó todo ────────────────────────────────────────────────
// Se postula solo a la línea 7. Antes salían las 3 líneas técnicas y los 3 precios.
test('generarItemsDesdeViabilidad con [7]: solo la línea 7 genera trabajo técnico y comercial', () => {
  const items = generarItemsDesdeViabilidad(INFORME_POR_LINEA, [7]);
  const tecnicas = items.filter(i => i.tipo === 'linea_tecnica');
  const precios = items.filter(i => i.tipo === 'precio');
  assert.deepEqual(tecnicas.map(i => i.lineaNumero), [7]);
  assert.deepEqual(precios.map(i => i.lineaNumero), [7]);
});

test('el mismo informe SIN decisión sigue generando las 3 líneas (no hay regresión)', () => {
  const items = generarItemsDesdeViabilidad(INFORME_POR_LINEA);
  assert.deepEqual(items.filter(i => i.tipo === 'linea_tecnica').map(i => i.lineaNumero), [5, 7, 9]);
  assert.deepEqual(items.filter(i => i.tipo === 'precio').map(i => i.lineaNumero), [5, 7, 9]);
});

test('los anexos administrativos se generan igual, se oferte la línea que se oferte', () => {
  const conAnexos = {
    ...INFORME_POR_LINEA,
    requisitos_admisibilidad: { orden_anexos_propios: [{ que_crear: 'Anexo N°1 - Identificación del oferente' }] },
  };
  const soloUna = generarItemsDesdeViabilidad(conAnexos, [7]).filter(i => i.bloque === 'ADMINISTRATIVO');
  const todas = generarItemsDesdeViabilidad(conAnexos).filter(i => i.bloque === 'ADMINISTRATIVO');
  assert.equal(soloUna.length, todas.length);
  assert.ok(soloUna.length > 0);
});

// ─── AVANCE Y ESTADO DEL BLOQUE: las líneas técnicas ya no cuentan (27-oct-2026) ───────────────
// Salieron del Checklist por decisión del dueño: su comparación, firma y aprobación son del Auditor (compra y técnico). Antes
// una línea fuera de la oferta o sin validar frenaba el avance y el bloque técnico; ahora ninguna línea técnica pesa acá.
test('una línea técnica no cuenta en el avance, esté como esté', () => {
  const resumen = resumirChecklist([
    { estado: 'APROBADO', criticidad: 'ADMISIBILIDAD_DURA', tipo: 'linea_tecnica', ofertamos: true },
    { estado: 'PENDIENTE', criticidad: 'ADMISIBILIDAD_DURA', tipo: 'linea_tecnica', ofertamos: false },
    { estado: 'PENDIENTE', criticidad: 'ADMISIBILIDAD_DURA', tipo: 'linea_tecnica', ofertamos: null },
  ]);
  assert.equal(resumen.total, 0);
  assert.equal(resumen.pendientes, 0);
  assert.equal(resumen.bloqueantesPendientes, 0);
});

test('lo que no es línea técnica sigue contando: un precio y una alerta de admisibilidad', () => {
  const resumen = resumirChecklist([
    { estado: 'PENDIENTE', criticidad: 'ADMISIBILIDAD_DURA', tipo: 'linea_tecnica', ofertamos: null },
    { estado: 'PENDIENTE', criticidad: 'ADMISIBILIDAD_DURA', tipo: 'precio', ofertamos: true },
    { estado: 'PENDIENTE', criticidad: 'ADMISIBILIDAD_DURA', tipo: 'dato', ofertamos: null },
  ]);
  assert.equal(resumen.total, 2);
  assert.equal(resumen.bloqueantesPendientes, 2);
});

test('el comportamiento viejo se mantiene: un precio no ofertado tampoco cuenta', () => {
  const resumen = resumirChecklist([
    { estado: 'PENDIENTE', criticidad: 'ADMISIBILIDAD_DURA', tipo: 'precio', ofertamos: false },
  ]);
  assert.equal(resumen.pendientes, 0);
});

test('estadoDeBloque: un bloque técnico que solo tiene líneas queda SIN_ITEMS (nada que aprobar)', () => {
  assert.equal(estadoDeBloque([
    { estado: 'PENDIENTE', tipo: 'linea_tecnica', ofertamos: true, clave_origen: 'tecnico:linea:7' },
    { estado: 'CARGADO', tipo: 'linea_tecnica', ofertamos: null, clave_origen: 'tecnico:linea:2' },
  ]), 'SIN_ITEMS');
});

test('estadoDeBloque: con un documento técnico además de las líneas, manda el documento', () => {
  assert.equal(estadoDeBloque([
    { estado: 'PENDIENTE', tipo: 'linea_tecnica', ofertamos: true, clave_origen: 'tecnico:linea:7' },
    { estado: 'APROBADO', tipo: 'documento', ofertamos: null, clave_origen: 'criterio:experiencia' },
  ]), 'APROBADO');
  assert.equal(estadoDeBloque([
    { estado: 'APROBADO', tipo: 'linea_tecnica', ofertamos: true, clave_origen: 'tecnico:linea:7' },
    { estado: 'CARGADO', tipo: 'documento', ofertamos: null, clave_origen: 'criterio:experiencia' },
  ]), 'POR_APROBAR');
});

// ─── ALERTAS DE CUMPLIMIENTO: qué entra al acuse de lectura ───────────────────────────────────
// Fija el alcance de la acción ACUSAR: el route la rechaza en cualquier fila que NO sea alerta,
// para que nadie pueda saltarse la doble firma de un anexo real marcándolo "visto".
test('las condiciones sin entregable son alertas (van al acuse del asistente)', () => {
  assert.ok(esAlertaDeCumplimiento({ tipo: 'dato', clave_origen: 'bloqueante:cotizar_100' }));
});

test('un anexo, un precio y una línea técnica NO son alertas: siguen con doble firma', () => {
  assert.ok(!esAlertaDeCumplimiento({ tipo: 'documento', clave_origen: 'anexo:n1' }));
  assert.ok(!esAlertaDeCumplimiento({ tipo: 'precio', clave_origen: 'precio:linea:7' }));
  assert.ok(!esAlertaDeCumplimiento({ tipo: 'linea_tecnica', clave_origen: 'tecnico:linea:7' }));
});

test('el plazo es tipo dato pero NO es alerta: se compromete y se visa como el precio', () => {
  assert.ok(!esAlertaDeCumplimiento({ tipo: 'dato', clave_origen: 'comercial:plazo_entrega' }));
});

// ─── El Checklist cuenta solo lo que se ve en su pestaña (27-oct-2026) ────────────────────────────
// Los anexos administrativos (documentos) se generan y aprueban en Pre-postulación: no entran al avance del Checklist.
// Las alertas de cumplimiento del bloque administrativo SÍ, porque se ven en la sección de alertas del Checklist.
test('el resumen del Checklist no cuenta los anexos administrativos, pero sí sus alertas', () => {
  const resumen = resumirChecklist([
    { bloque: 'ADMINISTRATIVO', estado: 'CARGADO', criticidad: 'ADMISIBILIDAD_DURA', tipo: 'documento', ofertamos: null },
    { bloque: 'ADMINISTRATIVO', estado: 'CARGADO', criticidad: 'ADMISIBILIDAD_DURA', tipo: 'documento', ofertamos: null },
    { bloque: 'ADMINISTRATIVO', estado: 'PENDIENTE', criticidad: 'ADMISIBILIDAD_DURA', tipo: 'dato', ofertamos: null, clave_origen: 'bloqueante:cotizar_100' },
    { bloque: 'COMERCIAL', estado: 'CARGADO', criticidad: 'ADMISIBILIDAD_DURA', tipo: 'precio', ofertamos: true },
    { bloque: 'COMERCIAL', estado: 'PENDIENTE', criticidad: 'ADMISIBILIDAD_DURA', tipo: 'dato', ofertamos: null, clave_origen: 'plazo' },
  ]);
  assert.equal(resumen.total, 3, 'una alerta administrativa + el precio + el plazo');
  assert.equal(resumen.porAprobar, 1, 'solo el precio: los anexos esperan en Pre-postulación');
  assert.equal(resumen.bloqueantesPendientes, 3);
});

test('1274285-66-L126: el presupuesto repartido por rubro no es el tope de las primeras líneas', () => {
  const informe = (total: number) => ({
    presupuesto: { bruto: total, por_linea: [{ cita: { frase: 'Ferretería $1.897.738' } }, { cita: { frase: 'Jardinería $4.110.994' } }] },
    manifiesto_productos: [{ linea: 1, descripcion: 'Concertina', presupuesto_linea: 1897738 }, { linea: 2, descripcion: 'Perfil', presupuesto_linea: 4110994 }, { linea: 3, descripcion: 'Ángulo', presupuesto_linea: null }],
  });
  assert.deepEqual(lineasDelInforme(informe(6008732)).map(l => l.presupuestoLinea), [null, null, null]);
  assert.equal(presupuestoPorRubro(informe(6008732)), 'Ferretería $1.897.738 · Jardinería $4.110.994');
  // Falta el monto de la línea 3 y los otros dos no suman el total: siguen siendo topes de su línea.
  assert.deepEqual(lineasDelInforme(informe(9000000)).map(l => l.presupuestoLinea), [1897738, 4110994, null]);
  assert.equal(presupuestoPorRubro(informe(9000000)), null);
});
