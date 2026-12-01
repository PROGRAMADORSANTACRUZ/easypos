-- HeidiSQL (PostgreSQL): respalda y vacia las facturas ELECTRONICAS (Factura / FacturaDetalle) y todo lo relacionado,
-- y deja el consecutivo de esas facturas en 15. NO toca FacturaVenta / FacturaVentaDetalle.
-- Ejecutar TODO el script (F9). Si sale un error rojo: ejecutar ROLLBACK; y no seguir.

BEGIN;

-- 0. Lo que hay antes (para comparar despues)
SELECT 'Factura' AS tabla, COUNT(*) FROM "Factura"
UNION ALL SELECT 'FacturaOperacion', COUNT(*) FROM "FacturaOperacion"
UNION ALL SELECT 'FacturaDetalle', COUNT(*) FROM "FacturaDetalle"
UNION ALL SELECT 'NotasCredito', COUNT(*) FROM "NotasCredito"
UNION ALL SELECT 'NotasDebito', COUNT(*) FROM "NotasDebito"
UNION ALL SELECT 'RetencionesFactura', COUNT(*) FROM "RetencionesFactura"
UNION ALL SELECT 'Abono (de electronicas)', COUNT(*) FROM "Abono" WHERE "facturaId" IS NOT NULL
UNION ALL SELECT 'Pagos (de electronicas)', COUNT(*) FROM "Pagos" WHERE "FacturaId" IS NOT NULL
UNION ALL SELECT 'ComisionesVendedores (de electronicas)', COUNT(*) FROM "ComisionesVendedores" WHERE "FacturaId" IS NOT NULL
UNION ALL SELECT 'EventosDIAN (de electronicas)', COUNT(*) FROM "EventosDIAN" WHERE "FacturaId" IS NOT NULL;

-- 1. Respaldo completo (tablas nuevas en la misma base; para restaurar se copian de vuelta)
CREATE TABLE "respaldo_20261130_Factura" AS SELECT * FROM "Factura";
CREATE TABLE "respaldo_20261130_FacturaOperacion" AS SELECT * FROM "FacturaOperacion";
CREATE TABLE "respaldo_20261130_FacturaDetalle" AS SELECT * FROM "FacturaDetalle";
CREATE TABLE "respaldo_20261130_NotasCredito" AS SELECT * FROM "NotasCredito";
CREATE TABLE "respaldo_20261130_NotasDebito" AS SELECT * FROM "NotasDebito";
CREATE TABLE "respaldo_20261130_RetencionesFactura" AS SELECT * FROM "RetencionesFactura";
CREATE TABLE "respaldo_20261130_Abono" AS SELECT * FROM "Abono" WHERE "facturaId" IS NOT NULL;
CREATE TABLE "respaldo_20261130_Pagos" AS SELECT * FROM "Pagos" WHERE "FacturaId" IS NOT NULL;
CREATE TABLE "respaldo_20261130_ComisionesVendedores" AS SELECT * FROM "ComisionesVendedores" WHERE "FacturaId" IS NOT NULL;
CREATE TABLE "respaldo_20261130_EventosDIAN" AS SELECT * FROM "EventosDIAN" WHERE "FacturaId" IS NOT NULL;
CREATE TABLE "respaldo_20261130_TiposDocumento" AS SELECT * FROM "TiposDocumento";

-- 2. Vaciado: primero lo que solo quedaria huerfano, luego el detalle y la cabecera
--    (borrar la cabecera "Factura" borra en cascada FacturaOperacion, notas credito/debito, retenciones y abonos)
DELETE FROM "Pagos" WHERE "FacturaId" IS NOT NULL;
DELETE FROM "ComisionesVendedores" WHERE "FacturaId" IS NOT NULL;
DELETE FROM "EventosDIAN" WHERE "FacturaId" IS NOT NULL;
DELETE FROM "FacturaDetalle";
DELETE FROM "Factura";

-- 3. Consecutivo en 15 para los tipos de documento que usaban esas facturas
UPDATE "TiposDocumento" SET "ConsProximo" = 15
WHERE "Id" IN (SELECT DISTINCT "TipoDocumentoId" FROM "respaldo_20261130_FacturaOperacion" WHERE "TipoDocumentoId" IS NOT NULL);

COMMIT;

-- 4. Verificacion: Factura, FacturaOperacion y FacturaDetalle en 0; tipos con ConsProximo = 15
SELECT 'Factura' AS tabla, COUNT(*) FROM "Factura"
UNION ALL SELECT 'FacturaOperacion', COUNT(*) FROM "FacturaOperacion"
UNION ALL SELECT 'FacturaDetalle', COUNT(*) FROM "FacturaDetalle"
UNION ALL SELECT 'respaldo Factura', COUNT(*) FROM "respaldo_20261130_Factura"
UNION ALL SELECT 'respaldo FacturaDetalle', COUNT(*) FROM "respaldo_20261130_FacturaDetalle";

SELECT "Clase", "Codigo", "Prefijo", "CompaniaCodigo", "CentroOperacionCodigo", "ConsProximo"
FROM "TiposDocumento"
WHERE "Id" IN (SELECT DISTINCT "TipoDocumentoId" FROM "respaldo_20261130_FacturaOperacion" WHERE "TipoDocumentoId" IS NOT NULL);
