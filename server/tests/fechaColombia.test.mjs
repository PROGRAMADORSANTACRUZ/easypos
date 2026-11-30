import assert from 'node:assert/strict';
import test from 'node:test';
import { rangoDiasColombia } from '../src/fechaColombia.js';

test('el rango de dias va de la medianoche de Colombia del desde a la del dia siguiente al hasta', () => {
  assert.equal(rangoDiasColombia('', ''), undefined);
  const { gte, lt } = rangoDiasColombia('2026-11-30', '2026-11-30');
  assert.equal(gte.toISOString(), '2026-11-30T05:00:00.000Z');
  assert.equal(lt.toISOString(), '2026-12-01T05:00:00.000Z');
  assert.deepEqual(Object.keys(rangoDiasColombia('2026-11-01', undefined)), ['gte']);
  assert.deepEqual(Object.keys(rangoDiasColombia(undefined, '2026-11-01')), ['lt']);
});

test('rechaza fechas mal escritas o un desde posterior al hasta', () => {
  for (const [desde, hasta] of [['2026-02-30', ''], ['30/11/2026', ''], ['2026-12-01', '2026-11-30']]) {
    assert.throws(() => rangoDiasColombia(desde, hasta), (error) => error.status === 400);
  }
});
