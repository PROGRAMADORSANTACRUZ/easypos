import assert from 'node:assert/strict';
import test from 'node:test';

process.env.JWT_SECRET ||= 'prueba-productos';
process.env.DATABASE_URL ||= 'postgresql://test:test@127.0.0.1:1/test';
const { default: router } = await import('../src/routes/productos.js');
const { tenantStorage } = await import('../src/prisma.js');

const manejador = (metodo, ruta) => router.stack.find((capa) => capa.route?.path === ruta && capa.route.methods[metodo]).route.stack[0].handle;

function llamar(db, metodo, ruta, { params = {}, body = {} } = {}) {
  return new Promise((resolve, reject) => {
    const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(b) { resolve({ status: this.statusCode, body: b }); } };
    const req = { params, body, headers: {}, usuario: { id: 'u1', permisos: [] } };
    tenantStorage.run(db, () => manejador(metodo, ruta)(req, res, reject));
  });
}

test('un codigo de barras solo puede pertenecer a un producto', async () => {
  const productos = [{ id: 'p1', nombre: 'COCA COLA 400', codigoBarras: '7702535011111' }];
  const db = {
    producto: {
      findFirst: async ({ where }) => productos.find((p) => p.codigoBarras === where.codigoBarras && (!where.id?.not || p.id !== where.id.not)) || null,
      create: async ({ data }) => { const p = { id: 'p2', ...data, componentes: [] }; productos.push(p); return p; },
    },
    auditoria: { create: async () => ({}) },
  };
  const repetido = await llamar(db, 'post', '/', { body: { nombre: 'Otra', precio: 1000, codigoBarras: ' 7702535011111 ' } });
  assert.equal(repetido.status, 409);
  assert.match(repetido.body.error, /COCA COLA 400/);
  const nuevo = await llamar(db, 'post', '/', { body: { nombre: 'Agua', precio: 1000, codigoBarras: '7702535022222' } });
  assert.equal(nuevo.status, 201);
  // Al editar, el producto puede conservar su propio codigo
  const propio = await llamar(db, 'put', '/:id', { params: { id: 'p1' }, body: { codigoBarras: '7702535011111' } }).catch((e) => e);
  assert.notEqual(propio?.status, 409);
});
