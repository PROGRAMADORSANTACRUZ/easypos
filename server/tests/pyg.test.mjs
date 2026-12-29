import assert from 'node:assert/strict';
import test from 'node:test';
import { calcularPyG } from '../../client/src/pygCalculos.js';

process.env.DATABASE_URL ||= 'postgresql://test:test@127.0.0.1:1/test';
const { agruparEgresos, limpiarDatos, mesAnterior, rangoMes } = await import('../src/routes/pyg.js');

test('P&G: costo por inventarios y compras, gastos digitados mas egresos de caja', () => {
  const automatico = {
    ventas: 1000, devoluciones: 100, compras: 200,
    egresosCosto: [{ concepto: 'Insumos', total: 50 }], egresosGasto: [{ concepto: 'Domicilios', total: 30 }],
  };
  const pyg = calcularPyG(automatico, { inventarioInicial: 100, comprasFuera: 40, inventarioFinal: 90, nomina: 120, gastosFinancieros: 10, impuestoRenta: 20 });
  const valor = (concepto) => pyg.lineas.find((l) => l.concepto === concepto).valor;
  assert.equal(valor('Ventas netas'), 900);
  assert.equal(valor('Total costo de ventas'), 300);
  assert.equal(valor('UTILIDAD BRUTA'), 600);
  assert.equal(valor('Total gastos de operación'), 150);
  assert.equal(valor('UTILIDAD OPERACIONAL'), 450);
  assert.equal(pyg.utilidadNeta, 420);
  assert.deepEqual(pyg.avisos, []);
  assert.equal(calcularPyG(automatico, {}).avisos.length, 2);
});

test('P&G: meses de Colombia, egresos por tipo de cuenta y valores validos', () => {
  assert.equal(mesAnterior('2027-01'), '2026-12');
  assert.deepEqual(rangoMes('2026-12'), { gte: new Date('2026-12-01T05:00:00Z'), lt: new Date('2027-01-01T05:00:00Z') });
  assert.deepEqual(agruparEgresos([
    { monto: 10, cuentaContable: { nombre: 'Fletes', tipo: 'GASTO' } },
    { monto: 5, cuentaContable: { nombre: 'Fletes', tipo: 'GASTO' } },
    { monto: 7, cuentaContable: { nombre: 'Carne', tipo: 'COSTO' } },
  ]), { egresosGasto: [{ concepto: 'Fletes', total: 15 }], egresosCosto: [{ concepto: 'Carne', total: 7 }] });
  assert.deepEqual(limpiarDatos({ nomina: '1500', arriendo: '', otro: 9 }), { nomina: 1500 });
  assert.throws(() => limpiarDatos({ nomina: -1 }), /mayores o iguales a cero/);
});
