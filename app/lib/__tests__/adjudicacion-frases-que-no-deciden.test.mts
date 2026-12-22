// Frases reales que decidían mal «por línea o global» (revisión de 660 informes, 21-dic-2026) y la raya de firma de los PDF.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as ica from '../viabilidad-v4/adjudicacion';
import * as cv from '../cv/v4/adjudicacion';
import { esRayaDeFirma } from '../anexos-pdf-rellenar';
import { modalidadSinIA } from '../modalidad-costeo';

type Ev = [ica.TipoEvidencia, string, string?];
const decide = (evs: Ev[], api = 5) => [ica, cv].map(m => m.decidirAdjudicacion(m.marcarEvidenciasQueCuentan(
  evs.map(([tipo, frase, semantica]) => ({ tipo, origen: 'modelo' as const, cita: { documento: '', numeral: '', frase, verificada: true, semantica } }))), api).resultado);
const espera = (evs: Ev[], r: ica.ResultadoAdj, api?: number) => assert.deepEqual(decide(evs, api), [r, r], evs.map(e => e[1]).join(' | '));

test('declarar desierta TODA la licitación no la vuelve por línea; una línea sí', () => {
  espera([['DESIERTA_POR_LINEA', 'facultad del municipio de declarar desierta la licitación']], 'NO_CLARO');
  espera([['DESIERTA_POR_LINEA', 'En caso de que ninguna línea alcance dicha puntuación, será declarada desierta']], 'POR_LINEAS');
});

test('«al oferente de mayor puntaje» no dice que sea todo a uno; «un solo proveedor», «simple» y «global» sí', () => {
  espera([['ADJUDICA_GLOBAL', 'Se adjudicará al oferente que obtenga el mayor puntaje en la evaluación de las propuestas']], 'NO_CLARO');
  for (const f of ['La presente licitación será adjudicada a un solo proveedor', 'Se adjudicará a un sólo proveedor.', 'La licitación será de tipo Simple, es decir, se adjudicará a un oferente',
    'Se realizará mediante adjudicación global', 'Se adjudicará por el total – 5 ítems en total.', 'SE ADJUDICARA AL OFERENTE, QUE OFERTE LA TOTALIDAD DE LO REQUERIDOS', 'Tipo de Adjudicación Un adjudicado, sin emisión automática']) espera([['ADJUDICA_GLOBAL', f]], 'GLOBAL');
});

test('totalidad dentro de una línea, o de papeles, no obliga a ofertar todas las líneas', () => {
  const porLinea: Ev = ['OFERTA_POR_BIEN', 'podrán ofertar una o más líneas'];
  espera([porLinea, ['COTIZAR_TOTALIDAD', 'No se aceptarán ofertas parciales dentro de una línea, las que serán declaradas inadmisibles']], 'POR_LINEAS');
  espera([porLinea, ['COTIZAR_TOTALIDAD', 'Cuando una línea de licitación contenga más de un (1) insumo, el proveedor deberá ofertar la totalidad de los insumos incluidos en esta.']], 'POR_LINEAS');
  espera([['COTIZAR_TOTALIDAD', 'las ofertas que no cumplan con la totalidad de las especificaciones requeridas serán desestimadas']], 'NO_CLARO');
  espera([['COTIZAR_TOTALIDAD', 'inadmisibles aquellas ofertas que no consideren la cantidad total de productos que componen la licitación']], 'GLOBAL');
  espera([['COTIZAR_TOTALIDAD', 'los oferentes deberán ofertar la totalidad de productos requeridos']], 'GLOBAL');
});

test('«se adjudicará cada ítem» y «adjudicación múltiple» deciden aunque la IA las rechace; negadas no', () => {
  espera([['ADJUDICA_POR_LINEA', 'Se adjudicará cada ítem al proponente que presente la mejor alternativa', 'NO']], 'POR_LINEAS');
  espera([['ADJUDICA_POR_LINEA', 'bajo la modalidad de Adjudicación multiple', 'NO']], 'POR_LINEAS');
  espera([['ADJUDICA_POR_LINEA', 'No se adjudicará por línea', 'NO']], 'NO_CLARO');
  espera([['ADJUDICA_GLOBAL', 'Cada grupo se adjudicará íntegramente a un solo oferente'], ['OFERTA_POR_BIEN', 'ofertas por uno o ambos grupos']], 'POR_LINEAS');
  espera([['TOTAL_O_PARCIAL', 'El adjudicatario podrá subcontratar parcialmente la ejecución del contrato']], 'NO_CLARO');
});

test('una fila con su precio no es presupuesto por línea si el formulario pide un solo total', () => {
  const total: Ev = ['FORMULARIO_TOTAL', 'TOTAL FINAL (impuestos incluidos)'];
  espera([['PRESUPUESTO_POR_LINEA', 'Segadora de discos 1 $9.950.000'], total], 'NO_CLARO');
  espera([['PRESUPUESTO_POR_LINEA', 'LINEA 1 EQUIPOS $18.240.320'], total], 'POR_LINEAS');
});

test('PDF escaneado: la raya con «Firma» debajo no es un campo para llenar', () => {
  const linea = (texto: string, y0: number) => ({ texto, y0, y1: y0 + 20, x0: 100, x1: 300, palabras: [] });
  const raya = { y: 500, x0: 90, x1: 320 };
  assert.equal(esRayaDeFirma(raya, [linea('Firma del representante legal', 510)]), true);
  assert.equal(esRayaDeFirma(raya, [linea('Nombre de la empresa', 510)]), false);
  assert.equal(esRayaDeFirma(raya, [linea('Se afirmará lo declarado', 510)]), false);
});

// ── Los dos ajustes que aprobó el dueño (21-dic-2026) ──
test('totalidad de los productos + poder elegir líneas = por línea; todas LAS LÍNEAS sigue global', () => {
  const total: Ev = ['COTIZAR_TOTALIDAD', 'Los proponentes deberán ofertar la totalidad de los productos requeridos a continuación'];
  espera([total, ['ADJUDICA_POR_LINEA', 'El oferente podrá ofertar en una o más líneas definidas en las presentes bases']], 'POR_LINEAS');
  espera([total, ['ADJUDICA_POR_LINEA', 'se realizará por la línea de postulación, se podrán adjudicar a uno o dos proveedores según corresponda']], 'POR_LINEAS');
  espera([total, ['ADJUDICA_POR_LINEA', 'se evaluarán por línea de producto solicitado']], 'GLOBAL'); // evaluar por línea no es poder elegir
  espera([['COTIZAR_TOTALIDAD', 'deberán ofertar obligatoriamente por la totalidad de las líneas'], ['OFERTA_POR_BIEN', 'podrá ofertar en una o más líneas']], 'GLOBAL');
  espera([total, ['ADJUDICA_POR_LINEA', 'El oferente podrá ofertar en una o más líneas']], 'GLOBAL', 1); // 1 línea en Mercado Público sigue mandando
});

test('«total o parcialmente» de plantilla no decide sola; si nombra los bienes sí (Arica 2585-87-LE26)', () => {
  const ARICA = 'se reserva el derecho de adjudicar total o parcialmente los bienes requeridos en la presente Licitación';
  espera([['TOTAL_O_PARCIAL', ARICA]], 'POR_LINEAS');
  const generica: Ev = ['TOTAL_O_PARCIAL', 'se reserva el derecho de aceptar, total o parcialmente, cualquiera de las ofertas presentadas o rechazarlas todas'];
  espera([generica], 'NO_CLARO');
  espera([generica, ['EVALUACION_POR_ITEM', 'La evaluación se hará por línea']], 'POR_LINEAS');
  espera([generica, ['ADJUDICA_GLOBAL', 'Se adjudicará a un solo proveedor']], 'GLOBAL');
  espera([['TOTAL_O_PARCIAL', 'se reserva la facultad de adjudicar parcialmente, cantidades menores a las solicitadas para cada ítem o línea']], 'NO_CLARO');
  // el costeo sin IA también la lee
  assert.equal(modalidadSinIA([{ nombre: 'Bases.pdf', texto: `La Municipalidad ${ARICA}.` }], 2).resultado, 'POR_LINEAS');
});
