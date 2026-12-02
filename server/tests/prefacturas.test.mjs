import assert from 'node:assert/strict';
import test from 'node:test';

process.env.JWT_SECRET ||= 'prueba-prefacturas';
process.env.DATABASE_URL ||= 'postgresql://test:test@127.0.0.1:1/test';
const { default: prefacturasRouter } = await import('../src/routes/prefacturas.js');
const { default: reportesRouter } = await import('../src/routes/reportes.js');
const { tenantStorage } = await import('../src/prisma.js');

const manejador = (router, metodo, ruta) => router.stack.find((capa) => capa.route?.path === ruta && capa.route.methods[metodo]).route.stack[0].handle;
function llamar(db, handler, { body = {}, query = {}, permisos = [] } = {}) {
  return new Promise((resolve, reject) => {
    const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(b) { resolve({ status: this.statusCode, body: b }); } };
    const req = { body, query, params: {}, headers: {}, usuario: { id: 'u1', nombre: 'Mesera Ana', permisos } };
    tenantStorage.run(db, () => handler(req, res, reject));
  });
}

test('cada prefactura impresa queda registrada y el reporte muestra en que termino el pedido', async () => {
  const registros = [];
  const db = {
    pedido: {
      findUnique: async ({ where }) => (where.id === 7 ? { id: 7, tipo: 'MESA', mesa: { numero: 4 }, mesera: { nombre: 'ANA' } } : null),
      findMany: async () => [{ id: 7, estado: 'FACTURADO', facturas: [], facturasVenta: [{ prefijo: 'RM1C', numeroFactura: 21 }] }],
    },
    prefacturaImpresa: {
      create: async ({ data }) => { const fila = { consecutivo: registros.length + 1, fecha: new Date('2026-12-02T15:00:00Z'), ...data }; registros.push(fila); return fila; },
      findMany: async () => [...registros].reverse(),
    },
  };
  const registrar = manejador(prefacturasRouter, 'post', '/');
  const datos = { pedidoId: 7, origen: 'MESERA', productos: '2x Costilla', subtotal: 50000, descuento: 0, propina: 5000, total: 55000 };
  assert.equal((await llamar(db, registrar, { body: datos, permisos: ['pedidos.ver'] })).status, 403);
  const primera = await llamar(db, registrar, { body: datos, permisos: ['pedidos.prefactura'] });
  assert.equal(primera.status, 201);
  assert.equal(primera.body.consecutivo, 1);
  assert.equal((await llamar(db, registrar, { body: { ...datos, origen: 'CAJA' }, permisos: ['facturas.ver'] })).status, 201);
  assert.equal((await llamar(db, registrar, { body: { ...datos, pedidoId: 99 }, permisos: ['facturas.ver'] })).status, 404);
  assert.deepEqual([registros[0].mesaNumero, registros[0].meseraNombre, registros[0].usuarioNombre, registros[0].total], [4, 'ANA', 'Mesera Ana', 55000]);

  const reporte = await llamar(db, manejador(reportesRouter, 'get', '/prefacturas'), { query: { desde: '2026-12-02', hasta: '2026-12-02' } });
  assert.equal(reporte.status, 200);
  assert.deepEqual(reporte.body.map((fila) => [fila.consecutivo, fila.origen, fila.estadoPedido, fila.facturas, fila.impresionesPedido]), [
    [2, 'CAJA', 'FACTURADO', ['RM1C21'], 2],
    [1, 'MESERA', 'FACTURADO', ['RM1C21'], 2],
  ]);
});
