import assert from 'node:assert/strict';
import test from 'node:test';

process.env.DATABASE_URL ||= 'postgresql://test:test@127.0.0.1:1/test';
const { sedeSegunCentros } = await import('../src/sedes.js');

test('la sede sale del centro del usuario; quien tiene varias debe elegir', () => {
  const s43 = { id: 's43', slug: 'sede-421' };
  assert.deepEqual(sedeSegunCentros(['420'], [s43]), { sede: null });
  assert.deepEqual(sedeSegunCentros(['421'], [s43]), { sede: s43 });
  assert.deepEqual(sedeSegunCentros(['420', '421'], [s43]), { opciones: [s43], principal: true });
  const s422 = { id: 's22', slug: 'sede-422' };
  assert.deepEqual(sedeSegunCentros(['421', '422'], [s43, s422]), { opciones: [s43, s422], principal: false });
});
