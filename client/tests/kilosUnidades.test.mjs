import assert from 'node:assert/strict';
import test from 'node:test';
import { kilosYUnidades } from '../src/bascula.js';

test('suma los kilos (KG, GR y LB convertidos) y las unidades de la factura, sin la propina', () => {
  assert.deepEqual(kilosYUnidades([
    { cantidad: 0.25, unidad: 'KG' },
    { cantidad: 350, unidad: 'GR' },
    { cantidad: 2, unidad: 'U' },
    { cantidad: 1, unidad: 'UND' },
    { cantidad: 1, unidad: 'U', esPropina: true },
  ]), { kilos: 0.6, unidades: 3 });
  assert.deepEqual(kilosYUnidades([{ cantidad: 1, unidad: 'LB' }]), { kilos: 0.454, unidades: 0 });
});
