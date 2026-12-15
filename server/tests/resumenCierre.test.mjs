import assert from 'node:assert/strict';
import test from 'node:test';
import { aplicarCruces, armarResumenCierre, facturasDelMedio } from '../src/routes/aperturas.js';
import { htmlTirillaCierre } from '../../client/src/tirillaCierreHtml.js';

const apertura = {
  numeroCierre: 7, estado: 'CERRADA', valorInicial: 100000, valorEsperado: 150000, valorContado: 149000, diferencia: -1000,
  fechaApertura: '2026-12-09T12:00:00Z', fechaCierre: '2026-12-09T23:30:00Z', caja: { nombre: 'Caja 1' }, usuario: { nombre: 'Ana Pérez', usuario: 'ana' },
};
const cuadre = {
  totalVentas: 95000, totalPropinas: 0, totalEfectivo: 50000, totalIngresos: 0, totalEgresos: 0, totalRecogidas: 0, valorEsperado: 150000,
  desglosePagos: [{ metodo: 'EFE', monto: 50000 }, { metodo: 'CREDITO', monto: 30000 }, { metodo: 'QR', monto: 15000 }],
  medios: [{ id: 'EFE', nombre: 'Efectivo' }, { id: 'QR', nombre: 'QR Bancolombia' }],
};

test('el resumen del cierre separa contado y credito, suma descuentos y ordena los mas vendidos', () => {
  const r = armarResumenCierre({
    apertura,
    cuadre,
    documentos: [
      { credito: false, total: 50000, prefijo: 'FE', numeroFactura: 11 },
      { credito: true, total: 30000, prefijo: 'FE', numeroFactura: 12 },
      { credito: false, total: 15000, prefijo: 'FE', numeroFactura: 10 },
    ],
    detalles: [
      { productoCodigo: 'A1', productoNombre: 'AGUACATE', unidad: 'KG', cantidad: 0.25, total: 3250, descuento: 0 },
      { productoCodigo: 'A1', productoNombre: 'AGUACATE', unidad: 'KG', cantidad: 1.5, total: 19500, descuento: 0 },
      { productoCodigo: 'C2', productoNombre: 'COCA COLA', unidad: 'U', cantidad: 3, total: 10000, descuento: 2000, promocion: '3x2' },
      { productoCodigo: 'P3', productoNombre: 'PAN', unidad: 'U', cantidad: 10, total: 62250, descuento: 500, promocion: '3x2' },
    ],
    devoluciones: [{ prefijo: 'DV', numero: 3, total: 5000, facturaPrefijo: 'FE', facturaNumero: 11 }],
  });
  assert.equal(r.numeroCierre, 7);
  assert.equal(r.cajero, 'Ana Pérez');
  assert.deepEqual(r.facturas.contado, { cantidad: 2, total: 65000 });
  assert.deepEqual(r.facturas.credito, { cantidad: 1, total: 30000 });
  assert.deepEqual(r.facturas.rangos, [{ prefijo: 'FE', desde: 10, hasta: 12, cantidad: 3 }]);
  assert.deepEqual(r.formasPago.map((p) => p.nombre), ['Efectivo', 'Crédito', 'QR Bancolombia']);
  assert.deepEqual(r.descuentos, { total: 2500, porPromocion: [{ nombre: '3x2', valor: 2500 }] });
  assert.deepEqual(r.masVendidos.map((p) => [p.nombre, p.cantidad, p.valor]), [['PAN', 10, 62250], ['AGUACATE', 1.75, 22750], ['COCA COLA', 3, 10000]]);
  assert.deepEqual(r.devoluciones, { cantidad: 1, total: 5000, lista: [{ documento: 'DV-3', factura: 'FE-11', total: 5000 }] });

  const html = htmlTirillaCierre(r, { empresa: { nombreComercial: 'MI NEGOCIO', nit: '900' } });
  for (const texto of ['CIERRE DE CAJA N.º 000007', 'ANA PÉREZ', 'A crédito (1)', 'QR Bancolombia', 'DV-3', 'PAN', 'Faltante']) {
    assert.ok(html.includes(texto), `falta "${texto}" en la tirilla`);
  }

  const conPropinas = htmlTirillaCierre({
    ...r, totalPropinas: 6000,
    formasPago: [{ metodo: 'EFE', nombre: 'Efectivo', monto: 55000, propina: 5000 }, { metodo: 'QR', nombre: 'QR Bancolombia', monto: 16000, propina: 1000 }],
  });
  assert.ok(conPropinas.includes('Total propinas'), 'falta el total de propinas en la tirilla');
});

test('lista las facturas pagadas con un medio, con lo pagado en ese medio y su parte de propina', () => {
  const formas = [{ id: 'EFE', formaPagoDian: '10-Efectivo' }, { id: 'QR' }, { id: 'TRE' }];
  const docs = [
    { id: 'a', prefijo: 'FE', numeroFactura: 5, createdAt: '2026-12-14T20:00:00Z', total: 37000, propina: 0, credito: false, pagos: [{ formaPago: 'TRE', monto: 37000 }] },
    { id: 'b', prefijo: 'FE', numeroFactura: 3, createdAt: '2026-12-14T19:00:00Z', total: 100000, propina: 10000, credito: false, metodoPago: 'QR + EFE',
      pagos: [{ formaPago: 'QR', monto: 55000 }, { formaPago: 'EFE', monto: 55000 }] },
    { id: 'c', prefijo: 'FE', numeroFactura: 4, createdAt: '2026-12-14T19:30:00Z', total: 20000, propina: 0, credito: false, metodoPago: 'EFECTIVO', pagos: [] },
  ];
  assert.deepEqual(facturasDelMedio(docs, 'TRE', formas).map((f) => [f.numero, f.monto, f.propina, f.mixto]), [['FE-5', 37000, 0, false]]);
  assert.deepEqual(facturasDelMedio(docs, 'QR', formas).map((f) => [f.numero, f.monto, f.propina, f.mixto, f.total]), [['FE-3', 55000, 5000, true, 110000]]);
  // El efectivo historico (EFECTIVO) cuenta en el unico medio de efectivo; ordenadas por hora.
  assert.deepEqual(facturasDelMedio(docs, 'EFE', formas).map((f) => [f.numero, f.monto]), [['FE-3', 55000], ['FE-4', 20000]]);
});

test('el cruce entre medios pasa lo registrado en efectivo al datafono y ajusta el efectivo esperado', () => {
  const medios = [
    { id: 'EFE', nombre: 'REC EFECTIVO', esEfectivo: true, esperado: 355200 },
    { id: 'DTF', nombre: 'DATAFONOS', esEfectivo: false, esperado: 3448100 },
    { id: 'QR', nombre: 'QR', esEfectivo: false, esperado: null },
  ];
  const r = aplicarCruces(medios, [{ desde: 'EFE', hacia: 'DTF', monto: 48090, motivo: 'venta en efectivo pagada con datafono' }]);
  assert.deepEqual(r.medios.map((m) => [m.id, m.esperado]), [['EFE', 307110], ['DTF', 3496190], ['QR', null]]);
  assert.equal(r.ajusteEfectivo, -48090);
  assert.equal(r.cruces[0].desdeNombre, 'REC EFECTIVO');
  assert.equal(medios[0].esperado, 355200); // no modifica el original
  assert.throws(() => aplicarCruces(medios, [{ desde: 'EFE', hacia: 'EFE', monto: 1, motivo: 'xxxxx' }]), /distintos/);
  assert.throws(() => aplicarCruces(medios, [{ desde: 'EFE', hacia: 'QR', monto: 1, motivo: 'xxxxx' }]), /sin esperado/);
  assert.throws(() => aplicarCruces(medios, [{ desde: 'EFE', hacia: 'DTF', monto: 1, motivo: '' }]), /motivo/);
});