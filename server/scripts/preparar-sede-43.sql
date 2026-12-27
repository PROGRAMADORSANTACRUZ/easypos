-- Convierte una COPIA de la base de Malambo en la base de la sede 43 (centro 421, prefijo R43C).
-- Conserva productos, recetas, insumos, usuarios, clientes, proveedores, formas de pago, impuestos y cuentas.
-- Borra ventas, pedidos, caja, compras, movimientos e historial, y deja el inventario en 0.
-- SOLO se ejecuta en una base cuyo nombre contenga "43" (ej. pos_43): en otra da error y no cambia nada.
-- Si algo falla: ejecutar ROLLBACK;

BEGIN;

SELECT 1 / (CASE WHEN current_database() LIKE '%43%' THEN 1 ELSE 0 END) AS "Base correcta (43)";

TRUNCATE TABLE
  "Auditoria", "ReservasMesa", "MovimientosCaja", "AperturasCaja", "AsignacionesCaja", "Inventario", "MovimientoInventario",
  "BajasInventario", "Pedido", "HistorialPedidos", "VentaCongelada", "PedidoItem", "StockMesa00", "SolicitudesMovimientoMesa00",
  "PedidosMesa", "PrefacturasImpresas", "PreparacionCocina", "FacturaOperacion", "FacturaVentaOperacion", "Factura",
  "FacturaVenta", "FacturaDetalle", "FacturaVentaDetalle", "Cortesias", "CortesiasDetalle", "NotasCredito", "NotasDebito",
  "RetencionesFactura", "Compras", "ComprasDetalle", "Abono", "ComisionesVendedores", "Remisiones", "Pagos", "DivisionCuenta",
  "EventosDIAN", "LogIntegraciones", "Devoluciones", "DevolucionesDetalle", "SolicitudesCompra", "SolicitudesCompraDetalle"
RESTART IDENTITY;

-- Las impresoras de Malambo (direcciones de su red) no sirven en la 43.
DELETE FROM "Impresoras";
UPDATE "Categoria" SET "ImpresoraIp" = NULL;
UPDATE "Usuarios" SET "EstacionCocinaId" = NULL;

UPDATE "InventarioItem" SET "stock" = 0;
UPDATE "InventarioItemsBodegas" SET "Stock" = 0;

UPDATE "Mesa" SET "estado" = 'LIBRE', "reservaNombre" = NULL, "reservaTelefono" = NULL, "reservaFechaHora" = NULL,
  "reservaPersonas" = NULL, "reservaNotas" = NULL, "reservaItems" = NULL, "reservaClienteId" = NULL;

-- Centro de operacion 421 (se crea copiando los datos del 420) y el 420 queda inactivo en esta base.
INSERT INTO "CentrosOperaciones" ("Codigo", "Descripcion", "Estado", "Regional", "Nombre", "CompaniaCodigo")
SELECT '421', 'ASADOS SANTACRUZ 43', 'Activo', "Regional", 'ASADOS SANTACRUZ 43', "CompaniaCodigo"
FROM "CentrosOperaciones" WHERE "Codigo" = '420'
ON CONFLICT ("Codigo") DO UPDATE SET "Estado" = 'Activo';

INSERT INTO "UsuarioCentrosOperaciones" ("UsuarioId", "CentroOperacionCodigo")
SELECT "UsuarioId", '421' FROM "UsuarioCentrosOperaciones" WHERE "CentroOperacionCodigo" = '420'
ON CONFLICT DO NOTHING;
DELETE FROM "UsuarioCentrosOperaciones" WHERE "CentroOperacionCodigo" = '420';

-- Tipos de documento: pasan al 421 con consecutivo desde el inicio. La factura electronica queda R43C, SIN resolucion
-- (se escribe en Parametros > Tipos de documentos con los datos de la DIAN de la 43).
UPDATE "TiposDocumento" SET "CentroOperacionCodigo" = '421', "Prefijo" = replace("Prefijo", '420', '421')
WHERE "CentroOperacionCodigo" = '420';
UPDATE "TiposDocumento" SET "ConsProximo" = COALESCE("ConsInicial", 1) WHERE "CentroOperacionCodigo" = '421';
UPDATE "TiposDocumento" SET "Prefijo" = 'R43C', "ConsInicial" = 1, "ConsProximo" = 1,
  "NroResolucion" = NULL, "FechaResolucion" = NULL, "FechaResolucionVcto" = NULL
WHERE "CentroOperacionCodigo" = '421' AND "Clase" = 'FACTURA ELECTRONICA DE VENTA';

UPDATE "ImpuestosCuentasCentro" SET "CentroOperacionCodigo" = '421' WHERE "CentroOperacionCodigo" = '420';
UPDATE "CentrosOperaciones" SET "Estado" = 'Inactivo' WHERE "Codigo" = '420';

UPDATE "Empresa" SET "NombreComercial" = 'ASADOS SANTACRUZ 43', "Direccion" = NULL, "Telefono" = NULL;

COMMIT;

-- Verificacion
SELECT "Clase", "Prefijo", "CentroOperacionCodigo", "ConsProximo" FROM "TiposDocumento" ORDER BY "Clase";
SELECT (SELECT COUNT(*) FROM "Factura") AS facturas, (SELECT COUNT(*) FROM "Pedido") AS pedidos,
       (SELECT COUNT(*) FROM "Producto") AS productos, (SELECT COALESCE(SUM("stock"), 0) FROM "InventarioItem") AS stock;
