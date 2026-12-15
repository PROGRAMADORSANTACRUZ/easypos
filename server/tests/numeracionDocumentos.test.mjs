import test from 'node:test';
import assert from 'node:assert/strict';
import { reservarNumeroDocumento } from '../src/numeracionDocumentos.js';

function crearTx(tipoDocumento) {
  const llamadas = {};
  return {
    llamadas,
    tipoDocumento: {
      async findFirst(argumentos) {
        llamadas.busqueda = argumentos;
        return tipoDocumento;
      },
      async updateMany(argumentos) {
        llamadas.actualizacion = argumentos;
        return { count: 1 };
      },
    },
  };
}

test('reserva numeración solo para compañía y centro solicitados', async () => {
  const tx = crearTx({
    id: 'tipo-006-606',
    clase: 'FACTURA DE VENTA (NO ELECTRONICA)',
    esElectronico: false,
    codigo: 'FEV',
    prefijo: 'RM1C',
    consInicial: 1,
    consFinal: 100,
    consProximo: 9,
    companiaCodigo: '006',
    centroOperacionCodigo: '606',
  });
  const reserva = await reservarNumeroDocumento(tx, 'FACTURA DE VENTA (NO ELECTRONICA)', {
    companiaCodigo: '006',
    centroOperacionCodigo: '606',
  });
  assert.deepEqual(tx.llamadas.busqueda.where, {
    clase: 'FACTURA DE VENTA (NO ELECTRONICA)',
    esElectronico: false,
    activo: true,
    companiaCodigo: '006',
    centroOperacionCodigo: '606',
  });
  assert.equal(reserva.prefijo, 'RM1C');
  assert.equal(reserva.consecutivo, 9);
  assert.equal(reserva.tipoDocumento, 'FEV');
  assert.equal(reserva.numero, 9);
  assert.equal(reserva.companiaCodigo, '006');
  assert.equal(reserva.centroOperacionCodigo, '606');
});

test('salta los consecutivos que ya existen cuando el Cons. próximo quedó atrás', async () => {
  const tx = crearTx({
    id: 'tipo-fev', codigo: 'FEV', prefijo: 'RM1C', consInicial: 1, consFinal: 500, consProximo: 203,
    companiaCodigo: '006', centroOperacionCodigo: '606',
  });
  const usados = new Set([203, 204]);
  const reserva = await reservarNumeroDocumento(tx, 'FACTURA ELECTRONICA DE VENTA', {
    companiaCodigo: '006', centroOperacionCodigo: '606', ocupado: async (numero) => usados.has(numero),
  });
  assert.equal(reserva.consecutivo, 205);
  assert.deepEqual(tx.llamadas.actualizacion, { where: { id: 'tipo-fev', consProximo: 203 }, data: { consProximo: 206 } });
});

test('rechaza facturar si el centro no tiene un tipo documental configurado', async () => {
  const tx = crearTx(null);
  await assert.rejects(
    reservarNumeroDocumento(tx, 'FACTURA ELECTRONICA DE VENTA', { companiaCodigo: '004', centroOperacionCodigo: '401' }),
    (error) => error.status === 409 && /compañía 004 y el centro 401/.test(error.message),
  );
});

test('exige compañía y centro antes de reservar cualquier consecutivo', async () => {
  const tx = crearTx(null);
  await assert.rejects(
    reservarNumeroDocumento(tx, 'FACTURA ELECTRONICA DE VENTA'),
    (error) => error.status === 400,
  );
});
