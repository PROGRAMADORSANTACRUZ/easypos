import assert from 'node:assert/strict';
import test from 'node:test';
import { soloAgrega } from '../src/routes/pedidos.js';

test('en mesa ajena el reenvio solo admite productos agregados o cantidades que suben', () => {
  assert.equal(soloAgrega('+ ARROZ x1'), true);
  assert.equal(soloAgrega('+ ARROZ x1; LIMONADA 2→3'), true);
  assert.equal(soloAgrega('LIMONADA 3→2'), false);
  assert.equal(soloAgrega('+ ARROZ x1; − LIMONADA'), false);
});
