import { test } from 'node:test';
import assert from 'node:assert/strict';
import { claveNombre, indexar, verificarNombre } from '@/app/lib/compras-subcategoria-core';

test('diferencias de escritura son el mismo nombre', () => {
  for (const [a, b] of [['TRANSPORTE', 'Transporte.'], ['ALCOHOL GEL 100ML', 'alcohol gel 100 ml'], ['PERNO M-8', 'PERNO M8'], ['CABLE 1,5 MM', 'CABLE 1.5MM'],
    ['CAMILLA GINECOLÓGICA', 'CAMILLA  GINECOLOGICA'], ['TUBO 1/2"', 'TUBO 1 / 2'], ['(BALANZA) - ADULTO', 'BALANZA ADULTO']]) assert.equal(claveNombre(a), claveNombre(b), `${a} ~ ${b}`);
});

test('medidas o productos distintos no se juntan', () => {
  for (const [a, b] of [['CABLE 1,5 MM', 'CABLE 15 MM'], ['TUBO 1/2', 'TUBO 12'], ['TUBO 1 1/2', 'TUBO 11/2'], ['ALCOHOL 70%', 'ALCOHOL 70'], ['CONDENSADOR 10 µF', 'CONDENSADOR 10 F'],
    ['GUANTE TALLA S', 'GUANTE TALLA M'], ['CAJA 10X20', 'CAJA 102 X 0'], ['CODO ½', 'CODO']]) assert.notEqual(claveNombre(a), claveNombre(b), `${a} ≠ ${b}`);
});

test('la verificación avisa el producto que ya existe aunque cambie un signo', () => {
  const indice = indexar([{ id: '1', nombre: 'TRANSPORTE', codigo: '101', subcategoriaId: '1' }]);
  assert.equal(verificarNombre('Transporte.', indice).igual?.codigo, '101');
});
