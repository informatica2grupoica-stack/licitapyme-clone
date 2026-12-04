import { test } from 'node:test';
import assert from 'node:assert/strict';
const m: any = await import('../compras-proveedor-propuesta-core');
const { verificarCampos, proveedoresParecidos, frenosProveedor, CAMPOS_VACIOS } = m.default ?? m;

const texto = `ACME SALUD LTDA\nRUT: 76.576.352-5  Giro: Venta de insumos\nAv. Siempre Viva 742, Temuco\nContacto: María Soto  Fono +56 9 8765 4321  ventas@acmesalud.cl
Señores: MI EMPRESA SPA  RUT 77.926.760-1  compras@miempresa.cl\nBanco Estado Cta Corriente 123-45-678`;
const propios = { ruts: ['77.926.760-1'], nombres: ['MI EMPRESA SPA'], correos: ['ana@miempresa.cl'] };

test('solo se acepta lo escrito en el documento', () => {
  const c = verificarCampos({ rut: '76.576.352-5', razonSocial: 'ACME SALUD LTDA', contacto: 'Pedro Inventado', telefono: '+56 9 8765 4321', email: 'ventas@acmesalud.cl', nroCuenta: '999999999', comuna: 'Temuco' }, texto, propios);
  assert.equal(c.rut, '76.576.352-5'); assert.equal(c.telefono, '+56 9 8765 4321'); assert.equal(c.email, 'ventas@acmesalud.cl'); assert.equal(c.comuna, 'Temuco');
  assert.equal(c.contacto, ''); assert.equal(c.nroCuenta, '');
});

test('nunca toma nuestros datos como del proveedor', () => {
  const c = verificarCampos({ rut: '77.926.760-1', razonSocial: 'MI EMPRESA SPA', email: 'compras@miempresa.cl' }, texto, propios);
  assert.deepEqual([c.rut, c.razonSocial, c.email], ['', '', '']);
});

test('parecidos por las palabras que distinguen, no por las genéricas', () => {
  const cat = [{ rut: '1', razonSocial: 'RICARDO RODRIGUEZ Y CUA LTDA' }, { rut: '2', razonSocial: 'DISTRIBUIDORA DE PRODUCTOS MEDICOS ALFA LTDA' }];
  assert.deepEqual(proveedoresParecidos('Ricardo Rodriguez y Cia. Ltda.', cat).map((p: any) => p.rut), ['1']);
  assert.deepEqual(proveedoresParecidos('DISTRIBUIDORA DE PRODUCTOS MEDICOS MEGAMED LIMITADA', cat), []);
});

test('no deja crear sin los obligatorios, con cuenta sin confirmar o parecidos sin revisar', () => {
  const base = { ...CAMPOS_VACIOS, rut: '76.576.352-5', razonSocial: 'ACME', contacto: 'M', telefono: '987654321', email: 'a@b.cl' };
  assert.deepEqual(frenosProveedor(base, { hayParecidos: false, ningunoEsElMismo: false, cuentaConfirmada: false }), []);
  assert.deepEqual(frenosProveedor({ ...base, rut: '76.576.352-1', contacto: '', nroCuenta: '12345' }, { hayParecidos: true, ningunoEsElMismo: false, cuentaConfirmada: false }),
    ['El RUT no es válido', 'Falta el contacto', 'Confirma o borra la cuenta bancaria', 'Revisa los proveedores parecidos']);
});

test('una palabra genérica de tienda no hace parecidos', () => {
  assert.equal(proveedoresParecidos('MEDICAL STORE CALIPER', [{ rut: '1-9', razonSocial: 'KO STORE SPA' }]).length, 0);
});
