import assert from 'node:assert/strict';
import test from 'node:test';
import { armarLineasSolicitud, bodegasDeTipo, normalizarBodegas } from '../src/solicitudesCompraNucleo.js';

const insumos = new Map([
  [7, { id: 7, codigo: '8011', nombre: 'AGUACATE', unidad: 'KG', siesaId: '123', siesaIdUnidadOrden: 'KLS' }],
  [8, { id: 8, codigo: '8031', nombre: 'AREPA PARA LECHONA', unidad: 'U' }],
]);
const bodegas = [{ codigo: '42001', nombre: 'Principal' }, { codigo: '42002', nombre: 'Cocina' }];

test('arma las lineas con referencia, bodega, motivo 01 por defecto, unidad de compra y cantidad', () => {
  const lineas = armarLineasSolicitud([
    { itemId: 7, bodegaCodigo: '42002', cantidad: '12,5', notas: ' maduro ' },
    { itemId: 8, bodegaCodigo: '42001', motivo: '05', cantidad: 100 },
  ], { bodegas, insumos });
  assert.deepEqual(lineas.map((l) => [l.linea, l.referencia, l.descripcion, l.bodegaCodigo, l.bodegaNombre, l.motivo, l.unidadMedida, l.cantidadSolicitada, l.notas, l.siesaItemId]), [
    [1, '8011', 'AGUACATE', '42002', 'Cocina', '01', 'KLS', 12.5, 'maduro', '123'],
    [2, '8031', 'AREPA PARA LECHONA', '42001', 'Principal', '05', 'U', 100, null, null],
  ]);
});

test('rechaza solicitudes sin items, sin bodegas configuradas, con bodega ajena o cantidad invalida', () => {
  assert.throws(() => armarLineasSolicitud([], { bodegas, insumos }), /al menos una referencia/);
  assert.throws(() => armarLineasSolicitud([{ itemId: 7, bodegaCodigo: '42001', cantidad: 1 }], { bodegas: [], insumos }), /Configura las bodegas/);
  assert.throws(() => armarLineasSolicitud([{ itemId: 7, bodegaCodigo: '99999', cantidad: 1 }], { bodegas, insumos }), /bodega/);
  assert.throws(() => armarLineasSolicitud([{ itemId: 7, bodegaCodigo: '42001', cantidad: 0 }], { bodegas, insumos }), /mayor que cero/);
  assert.throws(() => armarLineasSolicitud([{ itemId: 99, bodegaCodigo: '42001', cantidad: 1 }], { bodegas, insumos }), /referencia válida/);
});

test('las bodegas del tipo de documento se normalizan y no se repiten', () => {
  assert.deepEqual(normalizarBodegas([{ codigo: ' 42001 ', nombre: 'Principal' }, { codigo: '42001', nombre: 'Otra' }, { codigo: '', nombre: 'x' }]), [{ codigo: '42001', nombre: 'Principal' }]);
  assert.equal(normalizarBodegas([]), null);
  assert.equal(normalizarBodegas(undefined), undefined);
  assert.deepEqual(bodegasDeTipo({ bodegas: ['42003 - Bar'] }), [{ codigo: '42003', nombre: 'Bar' }]);
});
