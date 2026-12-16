import assert from 'node:assert/strict';
import test from 'node:test';
import { htmlTirillaEgreso } from '../src/tirillaEgresoHtml.js';

test('la tirilla del egreso trae usuario, monto, fecha, total del turno, motivo, concepto y cuenta', () => {
  const html = htmlTirillaEgreso({
    tipo: 'EGRESO', monto: 25000, motivo: 'Compra de hielo', fecha: '2026-12-16T18:30:00Z',
    usuario: { nombre: 'Maria Viloria', usuario: 'mariav' }, apertura: { caja: { nombre: 'Caja principal' } },
    cuentaContable: { codigo: '519530', nombre: 'Elementos de aseo y cafeteria' },
    totalTipoTurno: 40000, cantidadTipoTurno: 2,
  });
  for (const texto of ['EGRESO DE CAJA', 'MARIA VILORIA', 'Caja principal', '16/12/2026', 'Total egresos del turno (2)', 'Compra de hielo', 'Elementos de aseo y cafeteria', '519530']) {
    assert.ok(html.includes(texto), `falta "${texto}"`);
  }
  assert.match(html, /25\.000/);
  assert.match(html, /40\.000/);
});
