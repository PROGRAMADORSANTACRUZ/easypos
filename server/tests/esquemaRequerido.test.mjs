import assert from 'node:assert/strict';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { asegurarEsquema, sentenciasSql } from '../src/esquemaRequerido.js';

// Cabecera, operacion y detalle de facturas con las columnas reales que usan las migraciones garantizadas.
const tablasFacturas = ['Factura', 'FacturaVenta'].map((cabecera) => {
  const detalle = `${cabecera}Detalle`;
  return `CREATE TABLE "${cabecera}" ("CompaniaCodigo" TEXT, "CentroOperacionCodigo" TEXT, "TipoDocumento" TEXT, "Prefijo" TEXT,
      "fecha" TIMESTAMP, "numero" INT, "NumeroDocumentoCliente" TEXT, "NombreCliente" TEXT, "SucursalCliente" TEXT,
      "DireccionCliente" TEXT, "Subtotal" FLOAT, "impuestoPct" FLOAT, "IVA" FLOAT, "TotalConsumo" FLOAT, "Total" FLOAT,
      "Propina" FLOAT, "metodopago1" TEXT, "valor1" DECIMAL(18,2), "Usuario" TEXT,
      PRIMARY KEY ("CompaniaCodigo", "CentroOperacionCodigo", "TipoDocumento", "numero"));
    CREATE TABLE "${cabecera}Operacion" ("CompaniaCodigo" TEXT, "CentroOperacionCodigo" TEXT, "TipoDocumento" TEXT, "numero" INT,
      UNIQUE ("CompaniaCodigo", "CentroOperacionCodigo", "TipoDocumento", "numero"));
    CREATE TABLE "${detalle}" ("Id" UUID PRIMARY KEY, "CompaniaCodigo" TEXT, "CentroOperacionCodigo" TEXT, "TipoDocumento" TEXT,
      "numero" INT, "CodigoProducto" TEXT, "NombreProducto" TEXT, "Cantidad" FLOAT, "Unidad" TEXT, "PrecioUnitario" FLOAT,
      "IVA" FLOAT, "Total" FLOAT, "fecha" TIMESTAMP, "usuario" TEXT, "Bodega" UUID, "ProductoId" UUID,
      CONSTRAINT "${detalle}_documento_fkey" FOREIGN KEY ("CompaniaCodigo", "CentroOperacionCodigo", "TipoDocumento", "numero")
        REFERENCES "${cabecera}Operacion"("CompaniaCodigo", "CentroOperacionCodigo", "TipoDocumento", "numero"));`;
}).join('\n');

test('separa el SQL de una migracion en sentencias sin comentarios', () => {
  assert.deepEqual(sentenciasSql('-- comentario\nCREATE TABLE a (x INT);\n\nINSERT INTO a VALUES (1);\n'), ['CREATE TABLE a (x INT)', 'INSERT INTO a VALUES (1)']);
});

test('al arrancar crea las tablas y permisos de impresoras y devoluciones, y se puede repetir', async () => {
  const db = new PGlite();
  await db.exec(`CREATE TABLE "Permiso" (id SERIAL PRIMARY KEY, codigo TEXT UNIQUE NOT NULL, nombre TEXT NOT NULL, modulo TEXT);
    CREATE TABLE "Rol" (id SERIAL PRIMARY KEY, nombre TEXT UNIQUE NOT NULL);
    CREATE TABLE "RolPermiso" ("rolId" INT NOT NULL, "permisoId" INT NOT NULL, PRIMARY KEY ("rolId", "permisoId"));
    CREATE TABLE "Empresa" ("Id" UUID PRIMARY KEY);
    CREATE TABLE "Promociones" ("Id" UUID PRIMARY KEY);
    CREATE TABLE "TiposDocumento" ("Id" UUID PRIMARY KEY);
    CREATE TABLE "Usuarios" ("Id" UUID PRIMARY KEY);
    CREATE TABLE "AperturasCaja" ("Id" UUID PRIMARY KEY, "Estado" TEXT, "FechaApertura" TIMESTAMP, "FechaCierre" TIMESTAMP); CREATE TABLE "VentaCongelada" ("id" UUID PRIMARY KEY); CREATE TABLE "Pedido" ("id" INT PRIMARY KEY); CREATE TABLE "PedidoItem" ("id" INT PRIMARY KEY); CREATE TABLE "Cortesias" ("Id" UUID PRIMARY KEY); CREATE TABLE "HistorialPedidos" ("accion" TEXT);
    ${tablasFacturas}
    INSERT INTO "Rol" (nombre) VALUES ('ADMIN'), ('CAJERO'), ('MESERO');
    INSERT INTO "AperturasCaja" VALUES ('00000000-0000-0000-0000-000000000002', 'CERRADA', '2026-12-02', '2026-12-02 20:00'),
      ('00000000-0000-0000-0000-000000000001', 'CERRADA', '2026-12-01', '2026-12-01 20:00'), ('00000000-0000-0000-0000-000000000003', 'ABIERTA', '2026-12-03', NULL);`);
  const cliente = { $executeRawUnsafe: (sql) => db.exec(sql) };
  const silencioso = { log() {}, error() {} };
  assert.deepEqual(await asegurarEsquema(cliente, { log: silencioso }), { listo: true, errores: [] });
  assert.deepEqual(await asegurarEsquema(cliente, { log: silencioso }), { listo: true, errores: [] });
  const tablas = await db.query(`SELECT table_name FROM information_schema.tables WHERE table_name IN ('Impresoras', 'Devoluciones', 'DevolucionesDetalle') ORDER BY 1`);
  assert.deepEqual(tablas.rows.map((r) => r.table_name), ['Devoluciones', 'DevolucionesDetalle', 'Impresoras']);
  const permisos = await db.query(`SELECT r.nombre || ':' || p.codigo AS permiso FROM "RolPermiso" rp
    JOIN "Rol" r ON r.id = rp."rolId" JOIN "Permiso" p ON p.id = rp."permisoId" ORDER BY 1`);
  assert.deepEqual(permisos.rows.map((r) => r.permiso), ['ADMIN:devoluciones.crear', 'ADMIN:devoluciones.ver', 'ADMIN:solicitudes_compra.crear', 'ADMIN:solicitudes_compra.ver', 'CAJERO:devoluciones.crear', 'CAJERO:devoluciones.ver']);
  const logo = await db.query(`SELECT column_name FROM information_schema.columns WHERE table_name = 'Empresa' AND column_name = 'Logo'`);
  assert.equal(logo.rows.length, 1);
  const modoPrueba = await db.query(`SELECT column_default FROM information_schema.columns WHERE table_name = 'TiposDocumento' AND column_name = 'ModoPrueba'`);
  assert.equal(modoPrueba.rows[0]?.column_default, 'false');
  // Los cierres anteriores quedan numerados en orden; la caja abierta no lleva numero.
  const cierres = await db.query(`SELECT "NumeroCierre" FROM "AperturasCaja" ORDER BY "FechaApertura"`);
  assert.deepEqual(cierres.rows.map((r) => r.NumeroCierre), [1, 2, null]);
  const solicitudes = await db.query(`SELECT table_name FROM information_schema.tables WHERE table_name LIKE 'SolicitudesCompra%' ORDER BY 1`);
  assert.deepEqual(solicitudes.rows.map((r) => r.table_name), ['SolicitudesCompra', 'SolicitudesCompraDetalle']);
});

test('copia las devoluciones ya registradas a la tabla de su factura y su detalle, una sola vez', async () => {
  const db = new PGlite();
  await db.exec(`CREATE TABLE "Permiso" (id SERIAL PRIMARY KEY, codigo TEXT UNIQUE NOT NULL, nombre TEXT NOT NULL, modulo TEXT);
    CREATE TABLE "Rol" (id SERIAL PRIMARY KEY, nombre TEXT UNIQUE NOT NULL);
    CREATE TABLE "RolPermiso" ("rolId" INT NOT NULL, "permisoId" INT NOT NULL, PRIMARY KEY ("rolId", "permisoId"));
    CREATE TABLE "Empresa" ("Id" UUID PRIMARY KEY);
    CREATE TABLE "Promociones" ("Id" UUID PRIMARY KEY);
    CREATE TABLE "TiposDocumento" ("Id" UUID PRIMARY KEY);
    CREATE TABLE "Usuarios" ("Id" UUID PRIMARY KEY);
    CREATE TABLE "AperturasCaja" ("Id" UUID PRIMARY KEY, "Estado" TEXT, "FechaApertura" TIMESTAMP, "FechaCierre" TIMESTAMP); CREATE TABLE "VentaCongelada" ("id" UUID PRIMARY KEY); CREATE TABLE "Pedido" ("id" INT PRIMARY KEY); CREATE TABLE "PedidoItem" ("id" INT PRIMARY KEY); CREATE TABLE "Cortesias" ("Id" UUID PRIMARY KEY); CREATE TABLE "HistorialPedidos" ("accion" TEXT);
    ${tablasFacturas}`);
  const cliente = { $executeRawUnsafe: (sql) => db.exec(sql) };
  const silencioso = { log() {}, error() {} };
  assert.deepEqual(await asegurarEsquema(cliente, { log: silencioso }), { listo: true, errores: [] });

  // Venta RM1C14 (FacturaVenta) con un plato con impoconsumo y la propina; se devuelve el plato.
  await db.exec(`INSERT INTO "FacturaVenta" VALUES ('004', '420', 'FEV', 'RM1C', now(), 14, '222222222222', 'CONSUMIDOR FINAL', NULL, NULL, 16667, 8, 1333, 18000, 19800, 1800, 'EFE', 19800, 'admin');
    INSERT INTO "FacturaVentaOperacion" VALUES ('004', '420', 'FEV', 14);
    INSERT INTO "FacturaVentaDetalle" ("Id", "CompaniaCodigo", "CentroOperacionCodigo", "TipoDocumento", "numero", "CodigoProducto", "Cantidad", "IVA", "Total")
      VALUES ('00000000-0000-0000-0000-0000000000a1', '004', '420', 'FEV', 14, '10625', 2, 2666, 36000);
    INSERT INTO "Devoluciones" ("Id", "CompaniaCodigo", "CentroOperacionCodigo", "TipoDocumentoCodigo", "Prefijo", "Numero", "Origen", "FacturaId",
      "FacturaTipoDocumento", "FacturaPrefijo", "FacturaNumero", "NombreCliente", "FormaPago", "Total", "Motivo", "UsuarioNombre")
      VALUES ('00000000-0000-0000-0000-0000000000d1', '004', '420', '1NE', '420E', 2, 'facturaVenta', '00000000-0000-0000-0000-0000000000f1',
      'FEV', 'RM1C', 14, 'CONSUMIDOR FINAL', 'EFE', 18000, 'prueba', 'admin');
    INSERT INTO "DevolucionesDetalle" ("Id", "DevolucionId", "FacturaDetalleId", "ProductoCodigo", "ProductoNombre", "Unidad", "Cantidad", "PrecioUnitario", "Total")
      VALUES ('00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-0000000000a1', '10625', 'CANASTICAS', 'U', 1, 18000, 18000);`);
  assert.deepEqual(await asegurarEsquema(cliente, { log: silencioso }), { listo: true, errores: [] });
  assert.deepEqual(await asegurarEsquema(cliente, { log: silencioso }), { listo: true, errores: [] });

  const cabecera = await db.query(`SELECT "Prefijo", "TotalConsumo", "IVA", "Subtotal", "metodopago1" FROM "FacturaVenta" WHERE "TipoDocumento" = '1NE'`);
  assert.deepEqual(cabecera.rows, [{ Prefijo: '420E', TotalConsumo: 18000, IVA: 1333, Subtotal: 16667, metodopago1: 'EFE' }]);
  const detalle = await db.query(`SELECT "CodigoProducto", "Cantidad", "IVA", "Total" FROM "FacturaVentaDetalle" WHERE "TipoDocumento" = '1NE'`);
  assert.deepEqual(detalle.rows, [{ CodigoProducto: '10625', Cantidad: 1, IVA: 1333, Total: 18000 }]);
  const destinos = await db.query(`SELECT conname, confrelid::regclass::text AS destino FROM pg_constraint WHERE conname LIKE '%Detalle_documento_fkey' ORDER BY 1`);
  assert.deepEqual(destinos.rows, [
    { conname: 'FacturaDetalle_documento_fkey', destino: '"Factura"' },
    { conname: 'FacturaVentaDetalle_documento_fkey', destino: '"FacturaVenta"' },
  ]);
});
