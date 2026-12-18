import assert from 'node:assert/strict';
import test from 'node:test';
import { numeroInternoDistinto, numeroOficialFactura } from '../src/numeroOficial.js';

test('el numero oficial es el consecutivo que asigno Factus; el interno queda como referencia', () => {
  const aceptada = { prefijo: 'RM1C', numeroFactura: 449, numeroFactus: 'RM1C452', estadoDIAN: 'ACEPTADA' };
  assert.equal(numeroOficialFactura(aceptada), 'RM1C-452');
  assert.equal(numeroInternoDistinto(aceptada), 'RM1C-449');
});

test('sin aceptar o en pruebas (SETP) se muestra el numero del POS', () => {
  assert.equal(numeroOficialFactura({ prefijo: 'RM1C', numeroFactura: 450, estadoDIAN: 'PENDIENTE' }), 'RM1C-450');
  assert.equal(numeroOficialFactura({ prefijo: 'RM1C', numeroFactura: 7, numeroFactus: 'SETP990000003', estadoDIAN: 'ACEPTADA' }), 'RM1C-7');
  assert.equal(numeroInternoDistinto({ prefijo: 'RM1C', numeroFactura: 451, numeroFactus: 'RM1C451', estadoDIAN: 'ACEPTADA' }), null);
});
