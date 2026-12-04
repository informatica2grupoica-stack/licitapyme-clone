import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filtrarPropuestas, recolectarPendientes, construirFuentes, type Pendiente, type Fuentes } from '../anexos-claude-core';

const fuentes: Fuentes = {
  ficha: 'giro: Venta de equipos\nrazon_social: Comercial Prueba SpA',
  costeo: '1. Camilla de transporte | cantidad: 2 | precio unitario neto: 150000',
  auditor: 'Plazo de entrega: 10 días hábiles',
  bases: 'La Unidad de Abastecimiento administra el contrato. El plazo máximo de entrega es de 20 días.',
};
const pendientes: Pendiente[] = [
  { id: 'celda:1', etiqueta: 'Giro', categoria: 'perfil_empresa' },
  { id: 'celda:2', etiqueta: 'Unidad que administra', categoria: 'datos_licitacion' },
  { id: 'celda:3', etiqueta: 'Precio unitario neto' },
  { id: 'celda:4', etiqueta: 'Plazo de entrega' },
  { id: 'celda:5', etiqueta: '¿Cumple?' },
  { id: 'celda:6', etiqueta: 'Especificación ofertada' },
  { id: 'celda:7', etiqueta: 'Teléfono', categoria: 'perfil_contacto' },
];

test('Claude: solo entra lo copiado de una fuente', () => {
  const { aceptadas, rechazadas } = filtrarPropuestas([
    { id: 'celda:1', valor: 'Venta de equipos', fuente: 'ficha', cita: 'giro: Venta de equipos' },
    { id: 'celda:2', valor: 'Unidad de Abastecimiento', fuente: 'bases', cita: 'La Unidad de Abastecimiento administra el contrato' },
    { id: 'celda:3', valor: '150000', fuente: 'costeo', cita: 'precio unitario neto: 150000' },
    { id: 'celda:4', valor: '20 días', fuente: 'bases', cita: 'plazo máximo de entrega es de 20 días' },
    { id: 'celda:5', valor: 'Sí', fuente: 'auditor', cita: 'Plazo de entrega: 10 días hábiles' },
    { id: 'celda:6', valor: '20 días', fuente: 'bases', cita: 'plazo máximo de entrega es de 20 días' },
    { id: 'celda:7', valor: '+56 9 1234 5678', fuente: 'ficha', cita: 'telefono1: +56 9 1234 5678' },
    { id: 'celda:99', valor: 'x', fuente: 'ficha', cita: 'giro' },
  ], pendientes, fuentes);
  assert.deepEqual(aceptadas.map(a => a.id), ['celda:1', 'celda:2']);
  assert.equal(rechazadas.length, 5); // la casilla 99 no existe: se ignora
});

test('Claude: el plazo entra desde el Auditor y el valor debe estar en la cita', () => {
  const ok = filtrarPropuestas([{ id: 'celda:4', valor: '10 días hábiles', fuente: 'auditor', cita: 'Plazo de entrega: 10 días hábiles' }], pendientes, fuentes);
  assert.equal(ok.aceptadas.length, 1);
  const inventado = filtrarPropuestas([{ id: 'celda:4', valor: '5 días', fuente: 'auditor', cita: 'Plazo de entrega: 10 días hábiles' }], pendientes, fuentes);
  assert.equal(inventado.rechazadas[0].motivo, 'El valor no está copiado de la cita');
});

test('Claude: SÍ/NO y declaraciones con sustento; «cumple», montos y datos inventados no', () => {
  const lista: Pendiente[] = [
    { id: 'celda:1', etiqueta: '¿Cuenta con programa de integridad?', categoria: 'decision_del_usuario' },
    { id: 'checkbox:AA', etiqueta: 'Persona', categoria: 'decision_del_usuario', opciones: [{ id: 'P1', etiqueta: 'Natural' }, { id: 'P2', etiqueta: 'Jurídica' }] },
    { id: 'celda:5', etiqueta: '¿Cumple?' },
    { id: 'celda:3', etiqueta: 'Precio unitario neto' },
    { id: 'celda:7', etiqueta: 'Teléfono', categoria: 'perfil_contacto' },
    { id: 'celda:8', etiqueta: 'Código de ética', categoria: 'decision_del_usuario' },
  ];
  const { aceptadas, rechazadas } = filtrarPropuestas([
    { id: 'celda:1', valor: 'SI', fuente: 'decision', cita: 'La empresa tiene cargado el documento Programa de Integridad' },
    { id: 'checkbox:AA', valor: 'Jurídica', fuente: 'decision', cita: 'La ficha dice que la razón social es una SpA' },
    { id: 'celda:5', valor: 'SI', fuente: 'decision', cita: 'Me parece que el producto sirve para lo pedido' },
    { id: 'celda:3', valor: '999', fuente: 'decision', cita: 'Estimo que este precio es competitivo' },
    { id: 'celda:7', valor: '+56 9 1111 1111', fuente: 'decision', cita: 'Supongo que este es el teléfono de la empresa' },
    { id: 'celda:8', valor: 'Código de Ética 2025', fuente: 'documento', documento_id: '9', cita: 'aprobado el Código de Ética 2025 por el directorio' },
  ], lista, { ...fuentes, documentos: { '9': 'Se deja constancia de haber aprobado el Código de Ética 2025 por el directorio.' } });
  assert.deepEqual(aceptadas.map(a => [a.id, a.valor]), [['celda:1', 'SI'], ['checkbox:AA', 'P2'], ['celda:8', 'Código de Ética 2025']]);
  assert.equal(rechazadas.length, 3);
});

test('Claude: lo que respondió la persona entra, y la firma sale solo si se pide', async () => {
  const { respuestasDeFirma } = await import('../anexos-claude-core');
  const r = filtrarPropuestas([{ id: 'celda:5', valor: 'Cumple', fuente: 'persona', cita: 'sí cumple' }], pendientes, fuentes);
  assert.equal(r.aceptadas.length, 1);
  assert.deepEqual(respuestasDeFirma([{ id: 'firma:4', porDefecto: 'ambas' }]), { 'firma:4': 'ambas', firmaEnWord: '1' });
  assert.deepEqual(respuestasDeFirma([]), {});
});

test('Claude: junta casillas sueltas, rayas y celdas de tabla sin repetir', () => {
  const p = recolectarPendientes({
    pendientesCelda: [{ id: 'celda:1', etiqueta: 'Giro' }],
    pendientesInline: [{ id: 'inline:2:0', contexto: 'RUT ____' }],
    tablas: [{ filas: [[{ texto: 'Producto' }, { texto: 'Marca' }], [{ texto: 'Camilla' }, { texto: '', input: { id: 'celda:8' } }]] }],
  });
  assert.deepEqual(p.map(x => x.id), ['celda:1', 'inline:2:0', 'celda:8']);
  assert.equal(p[2].etiqueta, 'Marca · Camilla');
});

test('Claude: no salen cuentas bancarias ni imágenes de firma', () => {
  const f = construirFuentes({ razon_social: 'X', banco_numero: '123456', firma_url: 'https://x' } as unknown as Parameters<typeof construirFuentes>[0], [], { lineasTecnicas: [], itemsComerciales: [] }, '');
  assert.equal(f.ficha, 'razon_social: X');
});

test('proyecto de claude.ai: solo se acepta el enlace de un proyecto', async () => {
  const { idDeProyecto } = await import('../anexos-claude-core');
  const id = '01a2425a-5f03-73b1-aef2-446b14831c58';
  assert.equal(idDeProyecto(` https://claude.ai/project/${id} `), id);
  assert.equal(idDeProyecto(`https://claude.ai/chat/${id}`), null);
  assert.equal(idDeProyecto(`https://otro.cl/project/${id}`), null);
  assert.equal(idDeProyecto('https://claude.ai/project/abc&q=x'), null);
});

test('documentos de la empresa: los bancarios no salen hacia Claude', async () => {
  const { esDocumentoBancario } = await import('../anexos-claude-core');
  for (const n of ['Certificado bancario', 'certificado_Banco_Estado.pdf', 'Datos cuenta corriente']) assert.equal(esDocumentoBancario(n), true, n);
  for (const n of ['Programa de Integridad', 'Certificado ChileProveedores', 'Experiencia banca municipal']) assert.equal(esDocumentoBancario(n), false, n);
});
