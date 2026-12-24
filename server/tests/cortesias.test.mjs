import assert from 'node:assert/strict';
import express from 'express';
import test from 'node:test';

process.env.JWT_SECRET ||= 'prueba-cortesias';
process.env.DATABASE_URL ||= 'postgresql://test:test@127.0.0.1:1/test';
const { default: router } = await import('../src/routes/cortesias.js');
const { tenantStorage } = await import('../src/prisma.js');

async function entorno(t) {
  const pedido = {
    id: 7, mesaId: 3, estado: 'ABIERTO', inventarioDescontado: true, clienteId: null,
    items: [{ id: 1, productoId: 'p1', cantidad: 2, precioUnit: 18000, producto: { nombre: 'Canasticas', componentes: [] } }],
  };
  const mesa = { id: 3, estado: 'OCUPADA' };
  const cortesias = [];
  const eventos = [];
  const tx = {
    $queryRaw: async () => [],
    $transaction: async (fn) => fn(tx),
    pedido: {
      findUnique: async () => pedido,
      updateMany: async ({ data }) => { if (pedido.estado !== 'ABIERTO') return { count: 0 }; Object.assign(pedido, data); return { count: 1 }; },
    },
    cliente: { findUnique: async ({ where }) => (where.id === 'cli-1' ? { id: 'cli-1', nombre: 'CRISTIAN SERRANO' } : null) },
    pedidoEvento: { create: async ({ data }) => { eventos.push(data); return data; } },
    solicitudMovimientoMesa00: { count: async () => 0 },
    mesa: { update: async ({ data }) => Object.assign(mesa, data) },
    tipoDocumento: {
      findFirst: async () => ({ id: 't1', codigo: 'CORT', prefijo: 'CORT-', consInicial: 1, consFinal: 999, consProximo: 1, companiaCodigo: '004', centroOperacionCodigo: '420' }),
      updateMany: async () => ({ count: 1 }),
    },
    cortesia: {
      create: async ({ data }) => { const c = { id: 'c1', ...data, detalle: data.detalle.create }; cortesias.push(c); return c; },
      updateMany: async ({ where, data }) => {
        const c = cortesias.find((x) => x.id === where.id && x.estado === where.estado);
        if (!c) return { count: 0 };
        Object.assign(c, data);
        return { count: 1 };
      },
      findUnique: async ({ where }) => cortesias.find((x) => x.id === where.id),
    },
    auditoria: { create: async () => ({ id: 1, createdAt: new Date() }) },
  };
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    const rol = req.header('x-rol') || 'CAJERO';
    req.usuario = {
      id: 'u1', usuario: 'ANYELY', nombre: 'Anyely', roles: [rol], permisos: ['facturas.crear'],
      centrosOperacion: [{ estado: 'Activo', companiaCodigo: '004', codigo: '420' }],
    };
    tenantStorage.run(tx, next);
  });
  app.use('/cortesias', router);
  app.use((error, _req, res, _next) => res.status(error.status || 500).json({ error: error.message }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const post = async (ruta, body, rol) => {
    const respuesta = await fetch(`http://127.0.0.1:${server.address().port}/cortesias${ruta}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...(rol && { 'x-rol': rol }) }, body: JSON.stringify(body),
    });
    return { status: respuesta.status, body: await respuesta.json() };
  };
  return { post, pedido, mesa, cortesias, eventos };
}

test('cortesia desde el cobro: cierra la cuenta, libera la mesa y queda pendiente hasta que un ADMIN decida', async (t) => {
  const { post, pedido, mesa, cortesias, eventos } = await entorno(t);
  const datos = { pedidoId: 7, companiaCodigo: '004', centroOperacionCodigo: '420' };
  assert.equal((await post('/desde-pedido', datos)).status, 400); // sin motivo

  const creada = await post('/desde-pedido', { ...datos, motivo: 'Almuerzo del gerente', clienteId: 'cli-1' });
  assert.equal(creada.status, 201, creada.body.error);
  assert.deepEqual([creada.body.estado, creada.body.subtotal, creada.body.registradoPor], ['PENDIENTE', 36000, 'Anyely']);
  assert.deepEqual([creada.body.clienteId, pedido.clienteId, pedido.cliente], ['cli-1', 'cli-1', 'CRISTIAN SERRANO']);
  assert.deepEqual([pedido.estado, mesa.estado, eventos[0].accion, eventos[0].motivo], ['CORTESIA', 'LIBRE', 'CORTESIA', 'Almuerzo del gerente']);

  assert.equal((await post('/c1/decidir', { aprobar: true })).status, 403); // la cajera no aprueba
  assert.equal((await post('/c1/decidir', { aprobar: false }, 'ADMIN')).status, 400); // desaprobar exige motivo
  const rechazada = await post('/c1/decidir', { aprobar: false, motivo: 'No autorizado' }, 'ADMIN');
  assert.deepEqual([rechazada.status, cortesias[0].estado, cortesias[0].motivoDecision], [200, 'RECHAZADA', 'No autorizado']);
  assert.equal((await post('/c1/decidir', { aprobar: true }, 'ADMIN')).status, 409); // ya decidida
});
