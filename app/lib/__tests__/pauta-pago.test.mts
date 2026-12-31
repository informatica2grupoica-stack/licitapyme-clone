import test from 'node:test';
import assert from 'node:assert/strict';
import { motivosPropios, evaluarPauta, textoRojo, type Confirmada } from '../pauta-pago-core';
import type { Punto, Riesgo } from '../proveedor-riesgo-core';
import type { ValidacionCuenta } from '../validar-cuenta-core';

type D = Parameters<typeof evaluarPauta>[0];
const p = (corto: string, nueva?: true): Punto => ({ texto: `${corto} (según el SII)`, corto, ...(nueva && { nueva }) });
const riesgo = (x: Partial<Riesgo> = {}): Riesgo => ({ color: 'verde', graves: [], alertas: [], sinRevisar: [], bien: [], razonSocial: null, ...x });
const cuenta = (color: 'rojo' | 'amarillo' | 'verde', corto = 'Cuenta por confirmar'): ValidacionCuenta => ({ color, puntos: [{ color, texto: 'largo', corto }], contacto: null, telefono: '22 333 4444', correo: null, pagada: color === 'verde' });
const base: D = { riesgo: riesgo(), validacion: cuenta('verde'), enObuma: true, compras: 3, extranjero: false, cuenta: '123-456', confirmadas: [], autorizada: null };
const ver = (x: Partial<D> = {}) => evaluarPauta({ ...base, ...x });
const llamada = (motivos: string[], c = '123456'): Confirmada => ({ por: 30, porNombre: 'Contador', at: '2026-12-29 10:00:00', con: 'Marcela', cuenta: c, motivos });
const autorizada = { por: 1, porNombre: 'Admin', at: '2026-12-29 10:00:00', motivo: 'lo conocemos' };

test('verde: antiguo, sin alertas, en Obuma y cuenta ya pagada', () => assert.deepEqual([ver().color, ver().paso, ver().motivos], ['verde', null, []]));
test('negro: ni la llamada ni la autorización lo destraban', () => {
  for (const x of [{ riesgo: riesgo({ graves: [p('Proveedor en quiebra')] }) }, { validacion: cuenta('rojo', 'La cuenta es de otro RUT') }]) {
    const r = ver({ ...x, autorizada, confirmadas: [llamada(['Proveedor en quiebra', 'La cuenta es de otro RUT', 'Cuenta sin pagos anteriores'])] });
    assert.equal(r.color, 'negro'); assert.equal(r.paso, 'corregir');
  }
});
test('menos de 1 año: autoriza un administrador y se puede subir', () => {
  const nueva = { riesgo: riesgo({ graves: [p('Empresa de menos de 1 año', true)] }) };
  assert.equal(ver(nueva).paso, 'autorizar');
  assert.equal(ver({ ...nueva, autorizada }).paso, null);
  const r = ver({ ...nueva, autorizada, confirmadas: [llamada(['Empresa de menos de 1 año'])] });
  assert.equal(r.paso, null); assert.equal(r.color, 'negro');
  assert.equal(ver({ riesgo: riesgo({ graves: [p('Empresa de menos de 1 año', true), p('Empresa cerrada')] }), autorizada }).paso, 'corregir');
});
test('alerta: dice solo lo que deja el pago en rojo', () => {
  const nueva = { riesgo: riesgo({ graves: [p('Empresa de menos de 1 año', true)] }), compras: 0 };
  assert.deepEqual(ver({ compras: 0 }).rojos, []);
  assert.deepEqual(ver(nueva).rojos, ['Empresa de menos de 1 año']);
  assert.match(textoRojo(ver(nueva), null), /en revisión: empresa de menos de 1 año\. .*administrador lo autorice/);
  assert.deepEqual(ver({ ...nueva, autorizada }).rojos, [], 'autorizado: ya no se avisa');
  const mala = ver({ ...nueva, validacion: cuenta('rojo', 'La cuenta es de otro RUT') });
  assert.deepEqual(mala.rojos, ['La cuenta es de otro RUT', 'Empresa de menos de 1 año']);
  assert.match(textoRojo(mala, null), /la cuenta es de otro RUT; empresa de menos de 1 año\. .*hasta corregirlo/);
  assert.match(textoRojo(mala, 'Security'), /Ya está subido a Security: que el administrador no lo apruebe/);
});
test('amarillo: avisa qué falta comprobar, pero no frena el pago', () => {
  for (const x of [{ enObuma: false }, { compras: 0 }, { riesgo: riesgo({ sinRevisar: [p('Factura sin revisar')] }) }]) {
    assert.equal(ver(x).color, 'amarillo'); assert.equal(ver(x).paso, null); assert.equal(ver(x).porComprobar, true);
  }
  assert.equal(ver({ cuenta: null, validacion: null }).paso, 'cuenta');
});
test('si antes se le pagó a otra cuenta, lo dice y hay que corroborar esta', () => { const r = ver({ validacion: cuenta('amarillo', 'Antes se le pagó a otra cuenta, terminada en 9955') }); assert.ok(r.motivos.includes('Antes se le pagó a otra cuenta, terminada en 9955')); assert.equal(r.paso, 'corroborar'); });
test('cuenta nueva: no se sube hasta que alguien la corrobora con un comentario', () => {
  const x = { validacion: cuenta('amarillo') }, r = ver(x);
  assert.deepEqual([r.paso, r.cuentaNueva, r.porComprobar, r.color, r.rojos], ['corroborar', true, true, 'amarillo', []]);
  const hecha = ver({ ...x, confirmadas: [llamada(r.motivos)] });
  assert.deepEqual([hecha.paso, hecha.cuentaNueva, hecha.falta], [null, true, null], 'corroborada: se sube, y sigue diciendo que es nueva');
  assert.equal(ver({ ...x, cuenta: '999', confirmadas: [llamada(r.motivos)] }).paso, 'corroborar', 'vale solo para esa cuenta');
  assert.equal(ver().cuentaNueva, false, 'ya se le pagó a esa cuenta');
  assert.equal(ver({ ...x, riesgo: riesgo({ graves: [p('Empresa de menos de 1 año', true)] }) }).paso, 'autorizar', 'primero autoriza el administrador');
  assert.deepEqual([ver({ validacion: null, extranjero: true }).paso, ver({ validacion: null, extranjero: true }).cuentaNueva], [null, false], 'extranjero: como antes');
});
test('la llamada vale para esa cuenta y mientras no aparezca algo nuevo', () => {
  const x = { validacion: cuenta('amarillo'), confirmadas: [llamada(['Cuenta sin pagos anteriores'])] };
  assert.equal(ver(x).porComprobar, false);
  assert.equal(ver({ ...x, cuenta: '999' }).porComprobar, true);
  assert.equal(ver({ ...x, enObuma: false }).porComprobar, true);
  assert.equal(ver({ ...x, riesgo: riesgo({ sinRevisar: [p('Factura sin revisar')] }) }).porComprobar, false, 'una falla del momento no obliga a llamar otra vez');
});
test('lo que se muestra no dice la fuente', () => assert.doesNotMatch(JSON.stringify(ver({ riesgo: riesgo({ graves: [p('Proveedor en quiebra')] }) })), /SII/));

test('dice en pocas palabras qué falta, y nada cuando está todo comprobado', () => {
  assert.equal(ver().falta, null);
  const x = { validacion: cuenta('amarillo'), compras: 0 };
  assert.equal(ver(x).falta, 'Cuenta nueva: falta corroborarla');
  assert.equal(ver({ ...x, confirmadas: [llamada(ver(x).motivos)] }).falta, null);
  assert.equal(ver({ enObuma: false }).falta, 'Falta confirmar al proveedor');
  assert.deepEqual(motivosPropios([...ver(x).motivos, 'Antes se le pagó a otra cuenta, terminada en 9955']).filter(m => m !== 'Cuenta por confirmar'), ['Antes se le pagó a otra cuenta, terminada en 9955']);
});
