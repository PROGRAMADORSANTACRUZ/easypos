import assert from 'node:assert/strict';
import test from 'node:test';
import { crearLineaPropina, CODIGO_PRODUCTO_PROPINA } from '../src/facturaLineas.js';
import { mapearItemsFactus, mapearPagosFactus } from '../src/factus.js';

test('la propina genera una linea snapshot exenta con codigo configurable', () => {
  assert.equal(CODIGO_PRODUCTO_PROPINA, String(process.env.CODIGO_PRODUCTO_PROPINA || '10600').trim() || '10600');
  assert.deepEqual(crearLineaPropina(800), {
    productoId: null,
    productoCodigo: CODIGO_PRODUCTO_PROPINA,
    productoNombre: 'Propina',
    cantidad: 1,
    unidad: 'U',
    precioUnitario: 800,
    iva: 0,
    total: 800,
  });
  assert.equal(crearLineaPropina(0), null);
});

test('Factus usa snapshots, respeta el impuesto del producto y envía propina exenta', () => {
  const items = mapearItemsFactus([
    {
      productoCodigo: '0000', productoNombre: 'Propina', cantidad: 1,
      precioUnitario: 800, iva: 0, total: 800,
    },
    {
      productoCodigo: '0004', productoNombre: 'Chuzo', cantidad: 1,
      precioUnitario: 7407.41, iva: 592.59, total: 8000,
      producto: { iva: 8, impuesto: { tipo: 'INC', codigoDIAN: '04', porcentaje: 8 } },
    },
    {
      productoCodigo: '0005', productoNombre: 'Detalle antiguo', cantidad: 1,
      precioUnitario: 21600, iva: 1728, total: 23328,
      producto: { iva: 8, impuesto: { tipo: 'INC', codigoDIAN: '04', porcentaje: 8 } },
    },
  ]);

  assert.equal(items[0].code_reference, '0000');
  assert.equal(items[0].name, 'Propina');
  assert.deepEqual(items[0].taxes, [{ code: '01', rate: '0.00', is_excluded: true }]);
  assert.equal(items[1].price, '7407.41');
  assert.deepEqual(items[1].taxes, [{ code: '04', rate: '8.00', is_excluded: false }]);
  assert.equal(items[2].price, '21600.00');
});

test('Factus recibe el impuesto que se cobro en caja aunque el maestro del producto este desalineado', () => {
  const [item] = mapearItemsFactus([{
    productoCodigo: '10625', productoNombre: 'Canasticas', cantidad: 1,
    precioUnitario: 12960, iva: 960, total: 12960,
    producto: { iva: 8, impuesto: { tipo: 'EXCLUIDO', codigoDIAN: '01', porcentaje: 0 } },
  }]);
  assert.equal(item.price, '12000.00');
  assert.deepEqual(item.taxes, [{ code: '04', rate: '8.00', is_excluded: false }]);
});

test('Factus calcula el mismo total que se cobro: la base sale del total y no del IVA redondeado a pesos', async () => {
  const { totalItemsFactus, ajustarPagosAlTotal } = await import('../src/factus.js');
  const items = mapearItemsFactus([
    { productoCodigo: '10625', productoNombre: 'Canasticas', cantidad: 1, precioUnitario: 18000, iva: 1333, total: 18000, producto: { iva: 8, impuesto: { tipo: 'INC', codigoDIAN: '04', porcentaje: 8 } } },
    { productoCodigo: '10600', productoNombre: 'Propina', cantidad: 1, precioUnitario: 1800, iva: 0, total: 1800 },
  ]);
  assert.equal(items[0].price, '16666.67');
  assert.equal(totalItemsFactus(items), 19800);
  // Con kilos pueden quedar centavos: el ultimo pago se ajusta solo si la diferencia es de hasta $1
  assert.deepEqual(ajustarPagosAlTotal([{ amount: '10000.00' }, { amount: '9800.00' }], 19800.36).map((p) => p.amount), ['10000.00', '9800.36']);
  assert.deepEqual(ajustarPagosAlTotal([{ amount: '19800.00' }], 21000).map((p) => p.amount), ['19800.00']);
});

test('el total de Factus con cantidades partidas es el mismo que calcula Factus (casos reales)', async () => {
  const { totalItemsFactus } = await import('../src/factus.js');
  const lineas = (texto) => texto.split(' ').map((linea) => {
    const [price, quantity, rate] = linea.split('x');
    return { price, quantity, taxes: [{ rate, is_excluded: rate === '0' }] };
  });
  // RM1C-1705 (cuenta dividida): antes se enviaban pagos por 49.999,98
  assert.equal(totalItemsFactus(lineas('16566.27x0.68x8 16730.30x1.01x8 5522.09x0.34x8 19787.50x0.34x8 8283.12x0.34x8 7362.80x0.34x8 4545.45x1x0')), 49999.99);
  // El impuesto sale de la base sin redondear, y no del total de la linea
  assert.equal(totalItemsFactus(lineas('153105.86x1.27x8 101273.15x0.64x8')), 280000.01);
  assert.equal(totalItemsFactus(lineas('19907.41x0.50x8 19907.41x0.50x8')), 21500);
});

test('cuenta dividida: una linea con valor y cantidad 0 se reporta con la fraccion que le corresponde', () => {
  const items = mapearItemsFactus([
    { productoCodigo: 'G1', productoNombre: 'GRANIZADO', cantidad: 0, precioUnitario: 9000, total: 4500, iva: 333.33, producto: null },
    { productoCodigo: 'A1', productoNombre: 'AGUA', cantidad: 0, precioUnitario: 6000, total: 0, iva: 0, producto: null },
  ]);
  assert.equal(items.length, 1);
  assert.equal(items[0].quantity, '0.50');
  assert.equal(Math.round(Number(items[0].quantity) * Number(items[0].price) * 1.08), 4500);
});

test('Factus distribuye pagos sobre total mas propina, incluido credito', () => {
  const contado = mapearPagosFactus(
    { total: 21600, propina: 800, metodoPago: 'EFE' },
    [{ formaPago: 'EFE', monto: 20000 }, { formaPago: 'DAT', monto: 2400 }],
    [],
  );
  assert.deepEqual(contado.map((pago) => pago.amount), ['20000.00', '2400.00']);
  assert.equal(contado.reduce((suma, pago) => suma + Number(pago.amount), 0), 22400);

  const credito = mapearPagosFactus(
    { total: 21600, propina: 800, credito: true, metodoPago: 'EFE' },
    [],
    [],
  );
  assert.deepEqual(credito.map((pago) => pago.amount), ['21600.00', '800.00']);
});