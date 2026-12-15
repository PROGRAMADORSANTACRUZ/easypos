import assert from 'node:assert/strict';
import test from 'node:test';
import { puedeReenviarDian } from '../src/routes/facturas.js';

test('permite enviar a la DIAN facturas en prueba, con error o aceptadas solo en el sandbox de Factus', () => {
  assert.equal(puedeReenviarDian({ estadoDIAN: 'PRUEBA' }), true);
  assert.equal(puedeReenviarDian({ estadoDIAN: 'PENDIENTE' }), true);
  assert.equal(puedeReenviarDian({ estadoDIAN: 'ERROR' }), true);
  assert.equal(puedeReenviarDian({ estadoDIAN: 'ACEPTADA', numeroFactus: 'SETP990000001' }), true);
  assert.equal(puedeReenviarDian({ estadoDIAN: 'ACEPTADA', numeroFactus: 'X1', pdfPath: 'http://app-sandbox.factus.com.co/documents/bills/abc' }), true);
  assert.equal(puedeReenviarDian({ estadoDIAN: 'ACEPTADA', numeroFactus: 'RM1C150', pdfPath: 'https://app.factus.com.co/documents/bills/abc' }), false);
  assert.equal(puedeReenviarDian({ estadoDIAN: 'NO_APLICA' }), false);
});
