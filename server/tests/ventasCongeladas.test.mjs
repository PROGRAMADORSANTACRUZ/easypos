import assert from 'node:assert/strict';
import express from 'express';
import test from 'node:test';

process.env.DATABASE_URL ||= 'postgresql://test:test@127.0.0.1:1/test';
const { default: ventasCongeladasRouter } = await import('../src/routes/ventasCongeladas.js');
const { tenantStorage } = await import('../src/prisma.js');

async function entorno(t) {
  const filas = [];
  const coincide = (fila, where) => Object.entries(where).every(([campo, valor]) => fila[campo] === valor);
  let permisosActuales = [];
  const db = {
    usuario: { findUnique: async () => ({ activo: true, roles: [{ rol: { permisos: permisosActuales.map((codigo) => ({ permiso: { codigo } })) } }] }) },
    ventaCongelada: {
      findMany: async ({ where }) => filas.filter((fila) => coincide(fila, where)),
      create: async ({ data }) => { const fila = { id: `c${filas.length + 1}`, createdAt: new Date(), datos: null, ...data }; filas.push(fila); return fila; },
      deleteMany: async ({ where }) => {
        const antes = filas.length;
        for (let i = filas.length - 1; i >= 0; i -= 1) if (coincide(filas[i], where)) filas.splice(i, 1);
        return { count: antes - filas.length };
      },
    },
  };
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.usuario = { id: 'u1', permisos: String(req.header('x-permisos') || '').split(',').filter(Boolean) };
    permisosActuales = req.usuario.permisos;
    tenantStorage.run(db, next);
  });
  app.use('/vc', ventasCongeladasRouter);
  app.use((error, _req, res, _next) => res.status(error.status || 500).json({ error: error.message }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const pedir = async (method, ruta, body, permisos) => {
    const r = await fetch(`http://127.0.0.1:${server.address().port}/vc${ruta}`, {
      method, headers: { 'Content-Type': 'application/json', 'x-permisos': permisos }, ...(body && { body: JSON.stringify(body) }),
    });
    return { status: r.status, body: r.status === 204 ? null : await r.json() };
  };
  return { pedir, filas };
}

test('congela domicilios con sus datos, separados de las ventas de caja, con permiso de domicilios', async (t) => {
  const { pedir, filas } = await entorno(t);
  const domicilio = {
    tipo: 'DOMICILIO', cliente: 'ANA', pago: 'EFE',
    items: [{ producto: { id: 'p1' }, cantidad: 2 }],
    datos: { cliente: { primerNombre: 'ANA', direccion: 'CRA 1' }, metodoPago: 'EFE', observaciones: 'timbre', ubicacion: null },
  };
  assert.equal((await pedir('POST', '/', domicilio, 'facturas.crear')).status, 403);
  const creado = await pedir('POST', '/', domicilio, 'domicilios.crear');
  assert.equal(creado.status, 201);
  assert.deepEqual(creado.body.datos.cliente, { primerNombre: 'ANA', direccion: 'CRA 1' });
  assert.equal(filas[0].tipo, 'DOMICILIO');

  // La caja no ve los domicilios congelados entre sus ventas congeladas, y viceversa.
  await pedir('POST', '/', { electronica: true, items: [{ producto: { id: 'p2' }, cantidad: 1 }] }, 'facturas.crear');
  assert.deepEqual((await pedir('GET', '/', null, 'facturas.ver')).body.map((v) => v.items[0].producto.id), ['p2']);
  assert.deepEqual((await pedir('GET', '/?tipo=DOMICILIO', null, 'domicilios.crear')).body.map((v) => v.id), [creado.body.id]);

  assert.equal((await pedir('DELETE', `/${creado.body.id}?tipo=DOMICILIO`, null, 'domicilios.crear')).status, 204);
  assert.equal(filas.length, 1);
});

test('congela la factura directa con todos sus pagos (cualquier medio), propina y sucursal', async (t) => {
  const { pedir } = await entorno(t);
  const datos = { pagos: { recibe: '', pagos: [{ formaPago: 'QR', monto: 30000 }, { formaPago: 'DTF', monto: 20000 }] }, propina: '5000', sinPropina: false, sucursal: 's1' };
  const creada = await pedir('POST', '/', { electronica: true, cliente: 'c1', pago: 'QR', items: [{ producto: { id: 'p1' }, cantidad: 1 }], datos }, 'facturas.crear');
  assert.equal(creada.status, 201);
  const lista = await pedir('GET', '/', null, 'facturas.ver');
  assert.deepEqual(lista.body[0].datos, datos);
});
