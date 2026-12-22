import assert from 'node:assert/strict';
import test from 'node:test';

process.env.DATABASE_URL ||= 'postgresql://test:test@127.0.0.1:1/test';
const { aceptadaEnDian, fechaDianFactura, fechaValidacionDian, textoRangos } = await import('../src/routes/reportes.js');

test('fecha DIAN: la del envio aceptado a Factus; sin envio, la de validacion; si no, la de venta', () => {
  const vendida = new Date('2026-12-15T18:17:41Z');
  const enviada = new Date('2026-12-17T21:32:27Z');
  const factura = { id: 'a1b2c3d4-0000-4000-8000-000000000001', createdAt: vendida, fechaAceptacion: null };
  assert.equal(fechaDianFactura(factura, new Map([['a1b2c3d4', enviada]])), enviada);
  assert.equal(fechaDianFactura({ ...factura, fechaAceptacion: '17-12-2026 04:32:27 PM' }, new Map()).toISOString(), '2026-12-17T21:32:27.000Z');
  assert.equal(fechaDianFactura(factura, new Map()), vendida);
});

test('lee la fecha de validacion de Factus en hora de Colombia', () => {
  assert.equal(fechaValidacionDian('2026-12-17 16:32:27').toISOString(), '2026-12-17T21:32:27.000Z');
  assert.equal(fechaValidacionDian('17/12/2026 12:05:00 AM').toISOString(), '2026-12-17T05:05:00.000Z');
  assert.equal(fechaValidacionDian(''), null);
});

test('solo cuentan para la DIAN las aceptadas en produccion', () => {
  assert.equal(aceptadaEnDian({ estadoDIAN: 'ACEPTADA', numeroFactus: 'RM1C443' }), true);
  assert.equal(aceptadaEnDian({ estadoDIAN: 'ACEPTADA', numeroFactus: 'SETP990000003' }), false);
  assert.equal(aceptadaEnDian({ estadoDIAN: 'ERROR', numeroFactus: null }), false);
});

test('el rango del dia muestra los bloques de consecutivos que tiene (no solo primera-ultima)', () => {
  const numeros = [...Array.from({ length: 109 }, (_, i) => 102 + i), 441, 442, 443];
  assert.equal(textoRangos(new Map([['RM1C', numeros]])), 'RM1C 102-210, 441-443');
  assert.equal(textoRangos(new Map([['RM1C', [5, 6, 7]], ['FV', [10]]])), 'FV 10 · RM1C 5-7');
});