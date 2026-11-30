-- Borra TODAS las devoluciones 1NE de la compania 004 / centro 420 (pruebas 420E1 y 420E2) y deshace lo que hicieron:
-- inventario reintegrado, egreso de caja, copia en Factura/FacturaVenta, logs de Siesa y auditoria.
-- Deja el consecutivo de DEVOLUCION de 004/420 en 1. Correr completo (una sola transaccion: si algo falla no cambia nada).

BEGIN;

CREATE TEMP TABLE dev_borrar ON COMMIT DROP AS
SELECT d."Id", d."CompaniaCodigo", d."CentroOperacionCodigo", d."TipoDocumentoCodigo", d."Numero",
  'Devolucion ' || d."Prefijo" || d."Numero" || ' de %' AS referencia
FROM "Devoluciones" d
WHERE d."CompaniaCodigo" = '004' AND d."CentroOperacionCodigo" = '420' AND d."TipoDocumentoCodigo" = '1NE';

-- Lo que se va a borrar
SELECT * FROM dev_borrar;

-- 1. Inventario: quita lo que la devolucion habia reintegrado (bodega y total del insumo)
CREATE TEMP TABLE mov_borrar ON COMMIT DROP AS
SELECT m."Id", m."ItemId", m."BodegaId", m."Cantidad"
FROM "MovimientoInventario" m
JOIN dev_borrar d ON m."DocumentoReferencia" LIKE d.referencia
WHERE m."TipoMovimiento" = 'ENTRADA';

UPDATE "InventarioItemsBodegas" b SET "Stock" = b."Stock" - t.cantidad
FROM (SELECT "ItemId", "BodegaId", SUM("Cantidad") AS cantidad FROM mov_borrar GROUP BY 1, 2) t
WHERE b."ItemId" = t."ItemId" AND b."BodegaId" = t."BodegaId";

UPDATE "InventarioItem" i SET "stock" = i."stock" - t.cantidad
FROM (SELECT "ItemId", SUM("Cantidad") AS cantidad FROM mov_borrar GROUP BY 1) t
WHERE i."id" = t."ItemId";

DELETE FROM "MovimientoInventario" WHERE "Id" IN (SELECT "Id" FROM mov_borrar);

-- 2. Caja: el egreso por la devolucion en efectivo
DELETE FROM "MovimientosCaja" c USING dev_borrar d WHERE c."Tipo" = 'EGRESO' AND c."Motivo" LIKE d.referencia;

-- 3. Copia en las tablas de facturas (detalle primero)
DELETE FROM "FacturaDetalle" f USING dev_borrar d
WHERE f."CompaniaCodigo" = d."CompaniaCodigo" AND f."CentroOperacionCodigo" = d."CentroOperacionCodigo"
  AND f."TipoDocumento" = d."TipoDocumentoCodigo" AND f."numero" = d."Numero";
DELETE FROM "Factura" f USING dev_borrar d
WHERE f."CompaniaCodigo" = d."CompaniaCodigo" AND f."CentroOperacionCodigo" = d."CentroOperacionCodigo"
  AND f."TipoDocumento" = d."TipoDocumentoCodigo" AND f."numero" = d."Numero";
DELETE FROM "FacturaVentaDetalle" f USING dev_borrar d
WHERE f."CompaniaCodigo" = d."CompaniaCodigo" AND f."CentroOperacionCodigo" = d."CentroOperacionCodigo"
  AND f."TipoDocumento" = d."TipoDocumentoCodigo" AND f."numero" = d."Numero";
DELETE FROM "FacturaVenta" f USING dev_borrar d
WHERE f."CompaniaCodigo" = d."CompaniaCodigo" AND f."CentroOperacionCodigo" = d."CentroOperacionCodigo"
  AND f."TipoDocumento" = d."TipoDocumentoCodigo" AND f."numero" = d."Numero";

-- 4. Logs de Siesa y auditoria de esas devoluciones
DELETE FROM "LogIntegraciones" l USING dev_borrar d WHERE l."Tipo" = 'DEVOLUCION:' || d."Id";
DELETE FROM "Auditoria" a USING dev_borrar d WHERE a."entidad" = 'devolucion' AND a."entidadId" = d."Id"::text;

-- 5. Las devoluciones (su detalle se borra en cascada)
DELETE FROM "DevolucionesDetalle" WHERE "DevolucionId" IN (SELECT "Id" FROM dev_borrar);
DELETE FROM "Devoluciones" WHERE "Id" IN (SELECT "Id" FROM dev_borrar);

-- 6. El consecutivo vuelve a empezar en 1
UPDATE "TiposDocumento" SET "ConsProximo" = 1
WHERE "Clase" = 'DEVOLUCION' AND "CompaniaCodigo" = '004' AND "CentroOperacionCodigo" = '420';

-- Verificacion: debe dar 0 devoluciones y ConsProximo = 1
SELECT (SELECT COUNT(*) FROM "Devoluciones" WHERE "CompaniaCodigo" = '004' AND "CentroOperacionCodigo" = '420') AS devoluciones,
  (SELECT "ConsProximo" FROM "TiposDocumento" WHERE "Clase" = 'DEVOLUCION' AND "CompaniaCodigo" = '004' AND "CentroOperacionCodigo" = '420' LIMIT 1) AS cons_proximo;

COMMIT;
