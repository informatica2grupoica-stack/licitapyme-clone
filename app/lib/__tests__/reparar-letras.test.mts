// Letras rotas de los PDF: casos reales de las bases leídas (22-dic-2026).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { repararLetras } from '../reparar-letras';

test('letras de Windows leídas como Mac (1057922-28-LP26, 3477-112-LE26, 2057-5-LE26)', () => {
  assert.equal(repararLetras('La licitaciÛn p ̇blica se podr· adjudicar sÛlo a un proveedor por cada Ìtem, seg ̇n el artÌculo N∞ 19 del aÒo.\nT...CNICA, LICITACI”N P⁄BLICA, P¡GINA, CARACTERÕSTICAS, ESPA—OL. øSe podr·?'),
    'La licitación pública se podrá adjudicar sólo a un proveedor por cada ítem, según el artículo N° 19 del año.\nTÉCNICA, LICITACIÓN PÚBLICA, PÁGINA, CARACTERÍSTICAS, ESPAÑOL. ¿Se podrá?');
});
test('fórmulas y UTF-8 mal leído', () => {
  assert.equal(repararLetras('\ud443\ud462\ud45b\ud461\ud44e\ud457\ud452 = 60'), 'Puntaje = 60');
  assert.equal(repararLetras('ANEXO_NÂ°_04 licitaciÃ³n'), 'ANEXO_N°_04 licitación');
});
test('un texto sano no cambia ni una letra', () => {
  for (const t of ['· Guantes talla M\n· Mascarillas — caja de 50 “desechables”… 3∕4', 'TALLAS S·M·L — ÁREA “ÚTIL”: 20 m²', 'Marca Lancôme, modelo Û-200, São Paulo', ''])
    assert.equal(repararLetras(t), t);
});
test('en un documento roto, el renglón que venía sano queda igual', () => {
  const sano = 'Timbre electrónico · Dirección de Salud — “Copia”';
  assert.equal(repararLetras('evaluaciÛn, garantÌa y resoluciÛn\n' + sano), 'evaluación, garantía y resolución\n' + sano);
});
