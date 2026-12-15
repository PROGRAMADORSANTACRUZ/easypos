import assert from 'node:assert/strict';
import test from 'node:test';
import { codigoDianImpuesto, discriminarImpuestos } from '../src/impuestosFactura.js';

test('da el codigo DIAN del tributo para la informacion tributaria', () => {
  assert.equal(codigoDianImpuesto('IVA'), '01');
  assert.equal(codigoDianImpuesto('inc'), '04');
  assert.equal(codigoDianImpuesto('NO GRAVADO'), '');
});

test('discrimina los impuestos por tipo y tarifa con su base, y deja aparte lo no gravado', () => {
  const lineas = [
    { total: 18000, iva: 1333.33, producto: { impuesto: { tipo: 'INC', porcentaje: 8 } } },
    { total: 10800, iva: 800 }, // sin impuesto en el producto: 8% se toma como impoconsumo
    { total: 11900, iva: 1900, producto: { impuesto: { tipo: 'IVA', porcentaje: 19 } } },
    { total: 5000, iva: 0 }, // propina u otro concepto no gravado
  ];
  assert.deepEqual(discriminarImpuestos(lineas), [
    { tipo: 'INC', tarifa: 8, base: 26666.67, valor: 2133.33 },
    { tipo: 'IVA', tarifa: 19, base: 10000, valor: 1900 },
    { tipo: 'NO GRAVADO', tarifa: 0, base: 5000, valor: 0 },
  ]);
});
