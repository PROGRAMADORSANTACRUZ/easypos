import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import express from 'express';
import test from 'node:test';

process.env.DATABASE_URL ||= 'postgresql://test:test@127.0.0.1:1/test';
const { default: facturasRouter } = await import('../src/routes/facturas.js');
const { tenantStorage } = await import('../src/prisma.js');

async function entorno(t) {
  const passwordHash = await bcrypt.hash('Clave123', 4);
  const estado = {
    factura: { id: '11111111-1111-1111-1111-111111111111', total: 140000, propina: 9000, credito: false, aperturaId: 'ap1', metodoPago: 'EFE $37.000 + DTF $37.000 + QR $37.000 + TRE $38.000', prefijo: 'RM1C', numeroFactura: 145 },
    apertura: { estado: 'ABIERTA' },
    pagos: [{ facturaId: '11111111-1111-1111-1111-111111111111', formaPago: 'TRE', monto: 38000 }],
    auditoria: [],
  };
  const db = {
    factura: {
      findFirst: async () => estado.factura,
      findUniqueOrThrow: async () => ({
        companiaCodigo: '004', centroOperacionCodigo: '420', tipoDocumentoCodigo: 'FEV', numeroFactura: 145,
        metodoPago: estado.factura.metodoPago, cabecera: { total: 140000, propina: 9000, credito: false },
      }),
      update: async ({ data }) => Object.assign(estado.factura, data),
    },
    facturaCabecera: { update: async ({ data }) => { estado.cabecera = data; return data; } },
    facturaVenta: { findFirst: async () => null },
    aperturaCaja: { findUnique: async () => estado.apertura },
    usuario: {
      findFirst: async ({ where }) => (where.usuario.equals.toLowerCase() === 'admin'
        ? { id: 'adm', usuario: 'admin', activo: true, passwordHash, roles: [{ rol: { nombre: 'ADMIN', permisos: [] } }] }
        : { id: 'caj', usuario: 'cajero', activo: true, passwordHash, roles: [{ rol: { nombre: 'CAJERO', permisos: [] } }] }),
    },
    pago: {
      deleteMany: async ({ where }) => { estado.pagos = estado.pagos.filter((p) => p.facturaId !== where.facturaId); },
      create: async ({ data }) => estado.pagos.push(data),
    },
    $queryRaw: async () => ['QR', 'DTF', 'EFE', 'TRE'].map((id) => ({ id, activo: true, formaPagoDian: id === 'EFE' ? '10' : '48' })),
    auditoria: { create: async ({ data }) => { estado.auditoria.push(data); return { id: 1, createdAt: new Date() }; } },
  };
  db.$transaction = (trabajo) => trabajo(db);
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.usuario = { id: 'caj', usuario: 'cajero', centrosOperacion: [] }; tenantStorage.run(db, next); });
  app.use('/facturas', facturasRouter);
  app.use((error, _req, res, _next) => res.status(error.status || 500).json({ error: error.message }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const corregir = async (body) => {
    const r = await fetch(`http://127.0.0.1:${server.address().port}/facturas/${estado.factura.id}/pagos`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    return { status: r.status, body: await r.json() };
  };
  return { corregir, estado };
}

const pagosReales = [
  { formaPago: 'QR', monto: 40500 }, { formaPago: 'QR', monto: 76500 },
  { formaPago: 'DTF', monto: 24000 }, { formaPago: 'DTF', monto: 8000 },
];

test('corrige los medios de pago con clave de supervisor, agrupando el mismo medio y dejando auditoria', async (t) => {
  const { corregir, estado } = await entorno(t);
  const base = { pagos: pagosReales, motivo: 'Al dividir quedaron medios equivocados' };
  assert.equal((await corregir({ ...base, supervisor: { usuario: 'cajero', password: 'Clave123' } })).status, 401);
  assert.equal((await corregir({ ...base, supervisor: { usuario: 'admin', password: 'mala' } })).status, 401);
  assert.equal((await corregir({ ...base, pagos: pagosReales.slice(1), supervisor: { usuario: 'admin', password: 'Clave123' } })).status, 400);

  const ok = await corregir({ ...base, supervisor: { usuario: 'admin', password: 'Clave123' } });
  assert.equal(ok.status, 200, ok.body.error);
  assert.deepEqual(estado.pagos.map((p) => [p.formaPago, p.monto]), [['QR', 117000], ['DTF', 32000]]);
  assert.match(estado.factura.metodoPago, /^QR \$117\.000 \+ DTF \$32\.000$/);
  // Las columnas de medios de la cabecera (metodoPago1..4 / valor1..4) quedan con los medios reales.
  assert.equal(estado.cabecera.metodoPago2, 'DTF');
  assert.equal(estado.cabecera.valor2, 32000);
  assert.equal(estado.cabecera.metodoPago3, 'QR');
  assert.equal(estado.cabecera.valor3, 117000);
  assert.equal(estado.cabecera.metodoPago4, '0');
  assert.match(estado.auditoria[0].detalle, /autorizó admin/);

  estado.apertura.estado = 'CERRADA';
  assert.equal((await corregir({ ...base, supervisor: { usuario: 'admin', password: 'Clave123' } })).status, 409);
});
