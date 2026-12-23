import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import express from 'express';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

process.env.DATABASE_URL ||= 'postgresql://test:test@127.0.0.1:1/test';
const {
  default: aperturasRouter,
  consumirAutorizacionCajon,
  recogidaObligatoriaPendiente,
} = await import('../src/routes/aperturas.js');
const { tenantStorage } = await import('../src/prisma.js');

async function entorno(t) {
  const aperturas = [];
  const movimientos = [];
  const formas = [];
  const facturas = [];
  const ventas = [];
  const consultasFacturas = [];
  const db = {
    aperturaCaja: {
      create: async ({ data }) => {
        const apertura = { id: 'turno-1', estado: 'ABIERTA', ...data, caja: null, usuario: null };
        aperturas.push(apertura);
        return apertura;
      },
      findFirst: async ({ where }) => aperturas.find((apertura) => apertura.estado === where.estado && apertura.usuarioId === where.usuarioId) || null,
      findUnique: async ({ where }) => aperturas.find((apertura) => apertura.id === where.id) || { id: where.id, estado: 'ABIERTA' },
      update: async ({ where, data }) => {
        const apertura = aperturas.find((item) => item.id === where.id);
        Object.assign(apertura, data);
        return apertura;
      },
      aggregate: async () => ({ _max: { numeroCierre: aperturas.reduce((max, item) => Math.max(max, item.numeroCierre || 0), 0) || null } }),
      updateMany: async ({ where, data }) => {
        const filas = aperturas.filter((item) => item.id === where.id
          && (where.avisosRecogida?.lt === undefined || (item.avisosRecogida || 0) < where.avisosRecogida.lt));
        for (const fila of filas) {
          fila.avisosRecogida = data.avisosRecogida?.increment !== undefined
            ? (fila.avisosRecogida || 0) + data.avisosRecogida.increment : data.avisosRecogida;
        }
        return { count: filas.length };
      },
    },
    movimientoCaja: {
      create: async ({ data }) => { movimientos.push(data); return data; },
      findMany: async () => movimientos,
      aggregate: async ({ where }) => {
        const filas = movimientos.filter((m) => m.tipo === where.tipo);
        return { _sum: { monto: filas.reduce((s, m) => s + m.monto, 0) }, _count: filas.length };
      },
    },
    cuentaContable: { findUnique: async () => ({ id: 'cuenta-1', activo: true, tipo: 'GASTO' }) },
    formaPago: { findMany: async () => formas },
    factura: { findMany: async (consulta) => {
      consultasFacturas.push(consulta);
      return facturas.filter((factura) => (factura.aperturaId || 'turno-1') === consulta.where.aperturaId);
    } },
    facturaVenta: { findMany: async (consulta) => {
      consultasFacturas.push(consulta);
      return ventas.filter((factura) => (factura.aperturaId || 'turno-1') === consulta.where.aperturaId);
    } },
    usuario: { findFirst: async () => null },
    auditoria: { create: async () => ({ id: 1, createdAt: new Date() }) },
  };
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.usuario = {
      id: 'usuario-autenticado',
      usuario: 'CAJERO1',
      nombre: 'Cajero Uno',
      permisos: String(req.header('x-permisos') || '').split(',').filter(Boolean),
    };
    tenantStorage.run(db, next);
  });
  app.use('/aperturas', aperturasRouter);
  app.use((error, _req, res, _next) => res.status(error.status || 500).json({ error: error.message }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const solicitar = async (method, ruta, body, permisos = '', headers = {}) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/aperturas${ruta}`, {
      method,
      headers: { 'Content-Type': 'application/json', 'x-permisos': permisos, ...headers },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
    return { status: response.status, body: response.status === 204 ? null : await response.json() };
  };
  return { solicitar, aperturas, movimientos, formas, facturas, ventas, consultasFacturas, db };
}

test('exige credenciales de administrador para emitir autorización de apertura de cajón de un solo uso', async (t) => {
  const { solicitar, db } = await entorno(t);
  const passwordHash = await bcrypt.hash('ClaveSegura123', 4);
  const supervisor = {
    id: 'supervisor-1',
    usuario: 'SUPERVISOR',
    activo: true,
    passwordHash,
    roles: [{ rol: { nombre: 'CAJERO', permisos: [{ permiso: { codigo: 'caja.abrir' } }] } }],
  };
  db.usuario.findFirst = async () => supervisor;

  const sinPermiso = await solicitar('POST', '/autorizar-cajon', {
    usuario: 'SUPERVISOR', password: 'ClaveSegura123',
  }, 'caja.ver');
  assert.equal(sinPermiso.status, 403);

  const sinRolSupervisor = await solicitar('POST', '/autorizar-cajon', {
    usuario: 'SUPERVISOR', password: 'ClaveSegura123',
  }, 'caja.abrir');
  assert.equal(sinRolSupervisor.status, 401);

  supervisor.roles = [{ rol: { nombre: 'ADMIN', permisos: [{ permiso: { codigo: 'caja.abrir' } }] } }];
  const credencialesIncorrectas = await solicitar('POST', '/autorizar-cajon', {
    usuario: 'SUPERVISOR', password: 'incorrecta',
  }, 'caja.abrir');
  assert.equal(credencialesIncorrectas.status, 401);

  const autorizacion = await solicitar('POST', '/autorizar-cajon', {
    usuario: 'SUPERVISOR', password: 'ClaveSegura123',
  }, 'caja.abrir');
  assert.equal(autorizacion.status, 200);
  assert.match(autorizacion.body.ticket, /^[a-f0-9]{64}$/);
  assert.equal(consumirAutorizacionCajon(autorizacion.body.ticket), true);
  assert.equal(consumirAutorizacionCajon(autorizacion.body.ticket), false);
});

test('aperturas y movimientos requieren permiso y usan al usuario autenticado', async (t) => {
  const { solicitar, aperturas, movimientos } = await entorno(t);
  assert.equal((await solicitar('POST', '/', { usuarioId: 'suplantado', valorInicial: 100 }, 'caja.ver')).status, 403);

  const abierta = await solicitar('POST', '/', { usuarioId: 'suplantado', valorInicial: 100 }, 'caja.abrir');
  assert.equal(abierta.status, 201);
  assert.equal(aperturas[0].usuarioId, 'usuario-autenticado');

  const activa = await solicitar('GET', '/activa?usuarioId=suplantado', undefined, 'facturas.crear');
  assert.equal(activa.status, 200);
  assert.equal(activa.body.usuarioId, 'usuario-autenticado');

  const movimiento = await solicitar('POST', '/turno-1/movimientos', {
    tipo: 'INGRESO', monto: 25, motivo: 'Ajuste',
  }, 'caja.crear', { 'x-usuario-id': 'suplantado' });
  assert.equal(movimiento.status, 201);
  assert.equal(movimientos[0].usuarioId, 'usuario-autenticado');

  // La cajera (rol CAJERO, solo abre y cierra caja) tambien registra ingresos y egresos; un mesero no.
  assert.equal((await solicitar('POST', '/turno-1/movimientos', { tipo: 'INGRESO', monto: 5, motivo: 'Cambio' }, 'caja.abrir,caja.cerrar')).status, 201);
  assert.equal((await solicitar('POST', '/turno-1/movimientos', { tipo: 'INGRESO', monto: 5, motivo: 'Cambio' }, 'mesas.ver')).status, 403);
});

test('cuadra medios activos y guarda conteos opcionales con base y movimientos separados', async (t) => {
  const { solicitar, aperturas, movimientos, formas, facturas, ventas } = await entorno(t);
  formas.push(
    { id: 'EFE', formaPago: 'Efectivo', formaPagoDian: '10-Efectivo', activo: true },
    { id: 'QR', formaPago: 'QR', activo: true },
    { id: 'DAT', formaPago: 'Datafono', activo: true },
    { id: 'PSE', formaPago: 'PSE', activo: false },
  );
  await solicitar('POST', '/', { valorInicial: 100 }, 'caja.abrir');
  movimientos.push({ tipo: 'INGRESO', monto: 30 }, { tipo: 'EGRESO', monto: 10 });
  facturas.push({ metodoPago: 'EFE $50 + QR $20', cabecera: { total: 70, propina: 0, credito: false } });
  ventas.push({ metodoPago: 'PSE', cabecera: { total: 15, propina: 0, credito: false } });
  const previo = await solicitar('GET', '/turno-1/cuadre', undefined, 'caja.ver');
  assert.equal(previo.status, 200);
  assert.equal(previo.body.valorEsperado, 170);
  assert.deepEqual(Object.fromEntries(previo.body.medios.map((medio) => [medio.id, medio.esperado])), { DAT: 0, EFE: 40, PSE: 15, QR: 20 });

  const conteoMedios = { base: 120, medios: [
    { id: 'DAT', contado: 0 }, { id: 'EFE', contado: 55 },
    { id: 'PSE', contado: null }, { id: 'QR', contado: 19 },
  ] };
  assert.equal((await solicitar('POST', '/turno-1/cerrar', { conteoMedios: { ...conteoMedios, medios: conteoMedios.medios.slice(1) } }, 'caja.cerrar')).status, 400);
  assert.equal((await solicitar('POST', '/turno-1/cerrar', { conteoMedios: { ...conteoMedios, base: -1 } }, 'caja.cerrar')).status, 400);
  assert.equal((await solicitar('POST', '/turno-1/cerrar', { conteoMedios: { ...conteoMedios, base: 1.001 } }, 'caja.cerrar')).status, 400);
  const cierre = await solicitar('POST', '/turno-1/cerrar', { conteoMedios }, 'caja.cerrar');
  assert.equal(cierre.status, 200);
  assert.equal(aperturas[0].valorContado, 175);
  assert.equal(aperturas[0].diferencia, 5);
  assert.equal(aperturas[0].cuadreMedios.base.esperado, 130);
  assert.equal(aperturas[0].cuadreMedios.medios.find((medio) => medio.id === 'EFE').diferencia, 15);
  assert.equal(aperturas[0].cuadreMedios.medios.find((medio) => medio.id === 'QR').diferencia, -1);
  assert.equal(aperturas[0].cuadreMedios.medios.find((medio) => medio.id === 'PSE').diferencia, null);
});

test('desglosa los pagos registrados de ambas clases de factura solo para la apertura', async (t) => {
  const { solicitar, formas, facturas, ventas, consultasFacturas } = await entorno(t);
  formas.push(
    { id: 'EFE', formaPago: 'Efectivo', formaPagoDian: '10-Efectivo', activo: true },
    { id: 'DAT', formaPago: 'Datafono 1', activo: true },
    { id: 'DTF', formaPago: 'Datafono 2', activo: false },
    { id: 'QR', formaPago: 'QR', activo: true },
  );
  await solicitar('POST', '/', { valorInicial: 100 }, 'caja.abrir');
  facturas.push({
    id: 'factura-1', metodoPago: 'DAT/DTF', cabecera: { total: 100, propina: 10, credito: false },
    pagos: [{ formaPago: 'DAT', monto: 40 }, { formaPago: 'DTF', monto: 70 }],
  }, {
    id: 'otra-apertura', aperturaId: 'turno-2', metodoPago: 'EFE',
    cabecera: { total: 500, propina: 0, credito: false },
  });
  ventas.push({
    id: 'venta-1', metodoPago: 'EFE + QR', cabecera: { total: 50, propina: 5, credito: false },
    pagos: [{ formaPago: 'EFE', monto: 20 }, { formaPago: 'QR', monto: 35 }],
  }, {
    id: 'historica', metodoPago: 'QR', cabecera: { total: 10, propina: 0, credito: false }, pagos: [],
  });
  const previo = await solicitar('GET', '/turno-1/cuadre', undefined, 'caja.ver');
  assert.equal(previo.status, 200);
  assert.equal(previo.body.numFacturas, 3);
  for (const consulta of consultasFacturas) {
    assert.deepEqual(consulta.select.pagos, {
      where: { formaPago: { not: null } }, select: { formaPago: true, monto: true },
    });
  }
  assert.equal(previo.body.totalVentas, 160);
  assert.equal(previo.body.valorEsperado, 120);
  assert.deepEqual(Object.fromEntries(previo.body.desglosePagos.map((pago) => [pago.metodo, pago.monto])), {
    DTF: 70, QR: 45, DAT: 40, EFE: 20,
  });
  assert.deepEqual(Object.fromEntries(previo.body.medios.map((medio) => [medio.id, medio.esperado])), {
    DAT: 40, DTF: 70, EFE: 20, QR: 45,
  });
  assert.deepEqual(previo.body.sinAsignar, []);
  // La propina de cada factura queda repartida entre sus medios en proporcion a lo pagado con cada uno.
  assert.deepEqual(Object.fromEntries(previo.body.medios.map((medio) => [medio.id, medio.propinas])), {
    DAT: 3.64, DTF: 6.36, EFE: 1.82, QR: 3.18,
  });
});

test('rechaza el cuadre si los pagos registrados no coinciden con la factura', async (t) => {
  const { solicitar, facturas } = await entorno(t);
  await solicitar('POST', '/', { valorInicial: 100 }, 'caja.abrir');
  facturas.push({
    id: 'factura-incompleta', metodoPago: 'EFE', cabecera: { total: 100, propina: 0, credito: false },
    pagos: [{ formaPago: 'EFE', monto: 60 }],
  });
  const previo = await solicitar('GET', '/turno-1/cuadre', undefined, 'caja.ver');
  assert.equal(previo.status, 409);
  assert.match(previo.body.error, /factura-incompleta.*no coinciden/);
  assert.equal((await solicitar('POST', '/turno-1/cerrar', {}, 'caja.cerrar')).status, 409);
});

test('no inventa reparto para pagos agrupados ni total de efectivo con conteo incompleto', async (t) => {
  const { solicitar, aperturas, formas, facturas } = await entorno(t);
  formas.push(
    { id: 'EFE', formaPago: 'Efectivo', activo: true },
    { id: 'DAT', formaPago: 'Datafono 1', activo: true },
    { id: 'DTF', formaPago: 'Datafono 2', activo: true },
  );
  await solicitar('POST', '/', { valorInicial: 100 }, 'caja.abrir');
  facturas.push({ metodoPago: 'DAT/DTF', cabecera: { total: 50, propina: 0, credito: false } });
  const previo = await solicitar('GET', '/turno-1/cuadre', undefined, 'caja.ver');
  assert.equal(previo.body.medios.find((medio) => medio.id === 'DAT').esperado, null);
  assert.equal(previo.body.medios.find((medio) => medio.id === 'DTF').esperado, null);
  assert.equal(previo.body.sinAsignar[0].monto, 50);
  const cierre = await solicitar('POST', '/turno-1/cerrar', { conteoMedios: {
    base: 100, medios: [{ id: 'EFE', contado: null }, { id: 'DAT', contado: 25 }, { id: 'DTF', contado: 25 }],
  } }, 'caja.cerrar');
  assert.equal(cierre.status, 200);
  assert.equal(aperturas[0].valorContado, null);
  assert.equal(aperturas[0].cuadreMedios.medios.find((medio) => medio.id === 'DAT').diferencia, null);
});

test('el efectivo historico no se reparte si hay varios medios de efectivo', async (t) => {
  const { solicitar, aperturas, formas, facturas } = await entorno(t);
  formas.push(
    { id: 'EFE', formaPago: 'Efectivo', activo: true },
    { id: 'CAJ', formaPago: 'Otro efectivo', formaPagoDian: '10-Efectivo', activo: true },
  );
  await solicitar('POST', '/', { valorInicial: 100 }, 'caja.abrir');
  facturas.push({ metodoPago: 'EFECTIVO', cabecera: { total: 40, propina: 0, credito: false } });
  const previo = await solicitar('GET', '/turno-1/cuadre', undefined, 'caja.ver');
  assert.equal(previo.body.valorEsperado, 140);
  assert.ok(previo.body.medios.every((medio) => medio.esperado === null));
  const cierre = await solicitar('POST', '/turno-1/cerrar', { conteoMedios: {
    base: 100, medios: [{ id: 'EFE', contado: 40 }, { id: 'CAJ', contado: 0 }],
  } }, 'caja.cerrar');
  assert.equal(cierre.status, 200);
  assert.equal(aperturas[0].valorContado, null);
});

test('la migracion conserva cierres anteriores y permite guardar el cuadre', async () => {
  const { PGlite } = await import('@electric-sql/pglite');
  const db = new PGlite();
  try {
    await db.exec('CREATE TABLE "AperturasCaja" ("Id" integer PRIMARY KEY, "ValorContado" double precision); INSERT INTO "AperturasCaja" VALUES (1, 120)');
    await db.exec(await readFile(new URL('../prisma/migrations/20261112120000_cuadre_medios_pago/migration.sql', import.meta.url), 'utf8'));
    const anterior = await db.query('SELECT "ValorContado", "CuadreMedios" FROM "AperturasCaja" WHERE "Id" = 1');
    assert.deepEqual(anterior.rows[0], { ValorContado: 120, CuadreMedios: null });
    await db.query('UPDATE "AperturasCaja" SET "CuadreMedios" = $1 WHERE "Id" = 1', [JSON.stringify({ medios: [{ id: 'QR', contado: 0 }] })]);
    const guardado = await db.query('SELECT "CuadreMedios" FROM "AperturasCaja" WHERE "Id" = 1');
    assert.equal(guardado.rows[0].CuadreMedios.medios[0].contado, 0);
  } finally {
    await db.close();
  }
});

test('no permite leer o cerrar caja sin permisos correspondientes', async (t) => {
  const { solicitar } = await entorno(t);
  assert.equal((await solicitar('GET', '/', undefined, 'pedidos.ver')).status, 403);
  assert.equal((await solicitar('POST', '/turno-1/cerrar', { valorContado: 0 }, 'caja.ver')).status, 403);
});

test('avisa tres veces al llegar al tope sin la base y la recogida se lleva todo menos la base', async (t) => {
  const { solicitar, aperturas, movimientos, formas, facturas, db } = await entorno(t);
  formas.push({ id: 'EFE', formaPago: 'Efectivo', formaPagoDian: '10-Efectivo', activo: true }, { id: 'QR', formaPago: 'QR', activo: true });
  await solicitar('POST', '/', { valorInicial: 300000 }, 'caja.abrir');
  facturas.push({ metodoPago: 'EFE', cabecera: { total: 999999, propina: 0, credito: false } });
  facturas.push({ metodoPago: 'QR', cabecera: { total: 500000, propina: 0, credito: false } });
  const debajo = await solicitar('POST', '/turno-1/recogida/aviso', {}, 'facturas.crear');
  assert.equal(debajo.status, 200);
  assert.equal(debajo.body.requiere, false);
  assert.equal(aperturas[0].avisosRecogida || 0, 0);

  facturas.push({ metodoPago: 'EFE', cabecera: { total: 1, propina: 0, credito: false } });
  const estado = await solicitar('GET', '/turno-1/recogida', undefined, 'facturas.crear');
  assert.deepEqual(
    [estado.body.efectivoDisponible, estado.body.base, estado.body.tope, estado.body.requiere, estado.body.obligatorio],
    [1000000, 300000, 1000000, true, false],
  );
  const avisos = [];
  for (let i = 0; i < 4; i += 1) avisos.push((await solicitar('POST', '/turno-1/recogida/aviso', {}, 'facturas.crear')).body);
  assert.deepEqual(avisos.map((aviso) => [aviso.avisos, aviso.obligatorio]), [[1, false], [2, false], [3, true], [3, true]]);
  assert.equal(await tenantStorage.run(db, () => recogidaObligatoriaPendiente(aperturas[0])), true);

  assert.equal((await solicitar('POST', '/turno-1/recogidas', {}, 'pedidos.ver')).status, 403);
  // El monto lo fija el servidor: todo el efectivo fuera de la base, aunque el cliente envie otro valor.
  const recogida = await solicitar('POST', '/turno-1/recogidas', { monto: 1 }, 'facturas.crear');
  assert.equal(recogida.status, 201);
  assert.deepEqual([recogida.body.efectivoDisponible, recogida.body.requiere, recogida.body.avisos], [0, false, 0]);
  assert.deepEqual(
    [movimientos.at(-1).tipo, movimientos.at(-1).monto, movimientos.at(-1).cuentaContableId, movimientos.at(-1).motivo],
    ['RECOGIDA', 1000000, null, 'Recogida parcial'],
  );
  assert.equal(aperturas[0].avisosRecogida, 0);
  assert.equal(await tenantStorage.run(db, () => recogidaObligatoriaPendiente(aperturas[0])), false);
  const sinEfectivo = await solicitar('POST', '/turno-1/recogidas', {}, 'facturas.crear');
  assert.equal(sinEfectivo.status, 400);
  assert.match(sinEfectivo.body.error, /No hay efectivo/);

  facturas.push({ metodoPago: 'EFE', cabecera: { total: 2500000, propina: 0, credito: false } });
  // Recogida exacta: con $2.500.000 fuera de la base se recoge el tope y quedan $1.500.000 (sigue pidiendo otra).
  const grande = await solicitar('POST', '/turno-1/recogidas', {}, 'caja.crear');
  assert.equal(grande.status, 201);
  assert.equal(movimientos.at(-1).monto, 1000000);
  assert.deepEqual([grande.body.efectivoDisponible, grande.body.requiere], [1500000, true]);

  const cuadre = await solicitar('GET', '/turno-1/cuadre', undefined, 'caja.ver');
  assert.equal(cuadre.body.totalRecogidas, 2000000);
  assert.equal(cuadre.body.valorEsperado, 1800000);
  assert.equal(cuadre.body.medios.find((medio) => medio.id === 'EFE').esperado, 1500000);
  assert.equal(cuadre.body.medios.find((medio) => medio.id === 'QR').esperado, 500000);});
test('cruza el sobrante de datafono con el faltante de efectivo en un cierre ya hecho, con supervisor', async (t) => {
  const { solicitar, aperturas, db } = await entorno(t);
  const passwordHash = await bcrypt.hash('Clave123', 4);
  db.usuario.findFirst = async () => ({ id: 'adm', usuario: 'admin', activo: true, passwordHash, roles: [{ rol: { nombre: 'ADMIN', permisos: [] } }] });
  aperturas.push({
    id: 'turno-9', estado: 'CERRADA', numeroCierre: 9, valorInicial: 300000, totalEfectivo: 1406900,
    valorEsperado: 655200, valorContado: 606300, diferencia: -48900,
    cuadreMedios: {
      base: { esperado: 300000, contado: 300000, diferencia: 0 },
      medios: [
        { id: 'EFE', nombre: 'REC EFECTIVO', esEfectivo: true, esperado: 355200, contado: 306300, diferencia: -48900 },
        { id: 'DTF', nombre: 'DATAFONOS', esEfectivo: false, esperado: 3448100, contado: 3496190, diferencia: 48090 },
      ],
      sinAsignar: [],
    },
  });
  const cruce = { desde: 'EFE', hacia: 'DTF', monto: 48090, motivo: 'venta en efectivo pagada con datafono' };
  assert.equal((await solicitar('POST', '/turno-9/cruces', { cruce, supervisor: { usuario: 'admin', password: 'Clave123' } }, 'caja.ver')).status, 403);
  assert.equal((await solicitar('POST', '/turno-9/cruces', { cruce, supervisor: { usuario: 'admin', password: 'mala' } }, 'caja.cerrar')).status, 401);
  const ok = await solicitar('POST', '/turno-9/cruces', { cruce, supervisor: { usuario: 'admin', password: 'Clave123' } }, 'caja.cerrar');
  assert.equal(ok.status, 200);
  const cierre = aperturas.find((a) => a.id === 'turno-9');
  assert.equal(cierre.valorEsperado, 607110);
  assert.equal(cierre.diferencia, -810);
  assert.deepEqual(cierre.cuadreMedios.medios.map((m) => [m.id, m.esperado, m.diferencia]), [['EFE', 307110, -810], ['DTF', 3496190, 0]]);
  assert.equal(cierre.cuadreMedios.cruces[0].posterior, true);
  assert.equal(cierre.cuadreMedios.cruces[0].autorizadoPor, 'admin');
});
