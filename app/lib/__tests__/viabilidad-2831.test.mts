// Errores del informe de 2831-51-LR26 (excavadora), 10-12-2026: cada caso salió mal en una corrida real.
import test from 'node:test';
import assert from 'node:assert/strict';
import { comprobarCriterios } from '@/app/lib/criterios-verificacion';
import { seccionesDeEquipos } from '@/app/lib/caracteristicas-seccion';
import { construirListaUnica, productosDentroDe, conteoCruzado } from '@/app/lib/viabilidad-v4/productos';
import { repararFirmaPorTexto } from '@/app/lib/viabilidad-v4/lectura-dirigida';
import { corregirConsejos, reubicarCitaMultaAtraso } from '@/app/lib/viabilidad-v4/coherencia';

const citar = (c: any) => ({ ...c, verificada: true });
const modelo = [
  { nombre: 'Excavadora sobre orugas', linea: 'L1', caracteristicas: ['Motor 4 cilindros'] },
  { nombre: 'Minicargador Frontal con equipamiento', linea: 'L1', caracteristicas: ['Carga 900 kg'] },
];
const planilla = [
  'Excavadora, con sus accesorios y equipamiento básico, según Términos Técnicos',
  'Minicargador Frontal, con sus accesorios y equipamiento básico, según Términos Técnicos',
  'Brazo Excavador',
].map(descripcion => ({ linea: 1, descripcion, cantidad: 1, unidad_medida: '', presupuesto_linea: null })) as any[];

test('las características pasan a las filas de la planilla aunque el nombre no sea idéntico', () => {
  const lista = construirListaUnica(planilla, modelo);
  assert.deepEqual(lista.map(x => x.caracteristicas.length), [1, 1, 0]);
});

test('los accesorios de la planilla no son un descuadre de productos', () => {
  const productos = { total_items: 2, mapa_items: [{ rol: 'principal', documento: 'F6', n_items: 2 }] };
  assert.equal(conteoCruzado(productos, 3, 1, productosDentroDe(planilla, modelo)).cuadra, true);
  assert.equal(conteoCruzado(productos, 3, 1).cuadra, false);
});

test('los dos plazos de firma se leen del texto de las bases', () => {
  const hitos = ['FIRMA_CONTRATO_PROVEEDOR', 'FIRMA_CONTRATO_ORGANISMO'].map(hito => ({ hito, estado: 'NO_INDICADO', plazo: null as number | null }));
  const texto = 'el contrato  no  podrá  suscribirse  antes  de  transcurrido  el  plazo  de  diez  (10)  días  hábiles  contados\n'
    + 'desde la notificación. Vencido  dicho  plazo,  el  proponente  adjudicado  tendrá  diez  (10)  días  hábiles  para  suscribir  el\ncontrato.';
  repararFirmaPorTexto(hitos, [{ nombre: 'bases.pdf', texto }], citar);
  assert.deepEqual(hitos.map(h => h.plazo), [10, 10]);
});

test('la multa cita la cláusula de entrega y no la de reposición', () => {
  const atraso = { valor: '0,2%', al_superar_tope: 'Se podrán aplicar multas', cita: { frase: 'Por cada día de atraso una multa de 0,2%' } };
  const texto = '1. Multa de 0,2% por día: A. Por incumplimiento de las bases. B. Por  incumplimiento del plazo ofertado para la entrega efectiva de la Excavadora.';
  assert.equal(reubicarCitaMultaAtraso(atraso, [{ nombre: 'bases.pdf', texto }], citar), true);
  assert.match(atraso.cita.frase, /plazo ofertado para la entrega/);
  assert.equal(atraso.al_superar_tope, '');
});

test('los consejos no contradicen el criterio ni las bases', () => {
  const p3 = {
    criterios_evaluacion: { criterios: [
      { tema: 'PLAZO_ENTREGA', clase: 'LEY_DEL_MINIMO', rango_admisibilidad: { max: '90 días corridos' } },
      { tema: 'GARANTIA', rango_admisibilidad: { min: '12 meses' } },
    ] },
    tarjeta_decision: {
      para_ganar: ['OFERTAR EL PLAZO MÁXIMO PERMITIDO (90 días) O MENOR'],
      no_quedes_fuera: ['FORMULARIO N°8 CON LA ALTERNATIVA A) Y EL CERTIFICADO', 'DECLARAR 36 MESES DE GARANTÍA', 'ACREDITAR LA MAYOR CANTIDAD POSIBLE DE CONTRATOS'],
    },
    acciones_y_advertencias: { acciones: [], advertencias: [{ riesgo: 'Precio por debajo del 50%', cita: { verificada: true, frase: 'ofertas de una Unión Temporal' } }] },
  };
  corregirConsejos(p3, [{ nombre: 'ttr.doc', texto: 'se considerarán válidas las siguientes alternativas:' }]);
  assert.equal(p3.tarjeta_decision.para_ganar[0], 'OFERTAR EL MENOR PLAZO DE ENTREGA QUE PUEDAS CUMPLIR (MÁXIMO 90 DÍAS CORRIDOS)');
  assert.deepEqual(p3.tarjeta_decision.no_quedes_fuera, [
    'FORMULARIO N°8 MARCANDO LA ALTERNATIVA QUE CORRESPONDA Y EL CERTIFICADO',
    'DECLARAR AL MENOS 12 MESES DE GARANTÍA (MÍNIMO PARA NO QUEDAR FUERA)',
  ]);
  assert.equal(p3.acciones_y_advertencias.advertencias[0].cita.verificada, false);
});

test('el nombre de la licitación partido en dos líneas no es la sección de un equipo', () => {
  const texto = `“Adquisición Excavadora, Remolque Cama Baja y\nMinicargador Frontal con Equipamiento”\nrequisitos de las bases\n${'Cláusula administrativa\n'.repeat(60)}`;
  assert.equal(seccionesDeEquipos(texto, ['Minicargador Frontal con equipamiento']).size, 0);
});

test('el peso final entregado como escrito se repone desde los módulos de las bases', async () => {
  const texto = 'A) MÓDULO ANEXOS TÉCNICOS: 60%\nA.1 Currículum del Proponente (20%)\nA.2 Plazo de entrega (80%)\n'
    + `${'relleno administrativo sin cifras\n'.repeat(20)}B) MÓDULO ANEXOS ECONÓMICOS: 40%\nOferta Económica (100%)`;
  const criterios = [
    { nombre: 'Currículum del Proponente', ponderacion_nominal: 12, ponderacion_efectiva: 12 },
    { nombre: 'Plazo de entrega', tema: 'PLAZO_ENTREGA', ponderacion_nominal: 48, ponderacion_efectiva: 48 },
    { nombre: 'Oferta Económica', tema: 'PRECIO', ponderacion_nominal: 40, ponderacion_efectiva: 40 },
  ];
  const r = await comprobarCriterios({ criterios }, [texto], async () => []);
  assert.equal(r.estado, 'ok');
  assert.deepEqual(criterios.map(c => c.ponderacion_nominal), [20, 80, 100]);
});
