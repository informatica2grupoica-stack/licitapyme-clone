import test from 'node:test';
import assert from 'node:assert/strict';
import { proveedorDesdeCorreo } from '../compras-cotizacion-lineas';

const propias = { nombres: ['INVERSIONES CLARO ARZ SPA', 'Comercial MP SpA'], ruts: ['76.902.659-2', '78.388.175-6'] } as any;
const catalogo = [{ nombre: 'IMEGA VENTUS SPA', rut: '99.522.260-4' }, { nombre: 'MAIGAS COMERCIAL SA', rut: '1-9' }];
const texto = 'INVERSIONES CLARO ARZ SPA Carolina Sepúlveda carolina.sepulveda@sociedadcomercialmp.cl Presupuesto creado por: Neyxis neyxis.barazarte@imegaventus.cl';

test('759-30-LE26: sin membrete, el correo imegaventus.cl identifica a IMEGA VENTUS SPA', () => {
  assert.deepEqual(proveedorDesdeCorreo(texto, propias, catalogo), { nombre: 'IMEGA VENTUS SPA', rut: '99.522.260-4' });
});
test('correo propio o gratuito no identifica a nadie', () => {
  assert.equal(proveedorDesdeCorreo('a@sociedadcomercialmp.cl b@gmail.com', propias, catalogo), null);
});
test('dominio sin proveedor registrado → null', () => {
  assert.equal(proveedorDesdeCorreo('x@thomas.cl', propias, catalogo), null);
});
