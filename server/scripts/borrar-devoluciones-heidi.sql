-- HeidiSQL (PostgreSQL): borra las devoluciones 1NE de 004/420 (pruebas 420E1 y 420E2), deshace lo que hicieron
-- y deja el consecutivo en 1. Ejecutar TODO el script (F9).

BEGIN;

-- 0. Lo que se va a borrar (deben ser solo 420E1 y 420E2)
SELECT "Prefijo", "Numero", "FacturaPrefijo", "FacturaNumero", "Total", "FechaCreacion"
FROM "Devoluciones"
WHERE "CompaniaCodigo" = '004' AND "CentroOperacionCodigo" = '420' AND "TipoDocumentoCodigo" = '1NE';

-- 1. Inventario: quita lo que la devolucion habia reintegrado (bodega y total del insumo)
UPDATE "InventarioItemsBodegas" b SET "Stock" = b."Stock" - t.cantidad
FROM (
  SELECT m."ItemId", m."BodegaId", SUM(m."Cantidad") AS cantidad
  FROM "MovimientoInventario" m
  JOIN "Devoluciones" d ON m."DocumentoReferencia" LIKE 'Devolucion ' || d."Prefijo" || d."Numero" || ' de %'
  WHERE m."TipoMovimiento" = 'ENTRADA'
    AND d."CompaniaCodigo" = '004' AND d."CentroOperacionCodigo" = '420' AND d."TipoDocumentoCodigo" = '1NE'
  GROUP BY m."ItemId", m."BodegaId"
) t
WHERE b."ItemId" = t."ItemId" AND b."BodegaId" = t."BodegaId";

UPDATE "InventarioItem" i SET "stock" = i."stock" - t.cantidad
FROM (
  SELECT m."ItemId", SUM(m."Cantidad") AS cantidad
  FROM "MovimientoInventario" m
  JOIN "Devoluciones" d ON m."DocumentoReferencia" LIKE 'Devolucion ' || d."Prefijo" || d."Numero" || ' de %'
  WHERE m."TipoMovimiento" = 'ENTRADA'
    AND d."CompaniaCodigo" = '004' AND d."CentroOperacionCodigo" = '420' AND d."TipoDocumentoCodigo" = '1NE'
  GROUP BY m."ItemId"
) t
WHERE i."id" = t."ItemId";

DELETE FROM "MovimientoInventario" m USING "Devoluciones" d
WHERE m."TipoMovimiento" = 'ENTRADA' AND m."DocumentoReferencia" LIKE 'Devolucion ' || d."Prefijo" || d."Numero" || ' de %'
  AND d."CompaniaCodigo" = '004' AND d."CentroOperacionCodigo" = '420' AND d."TipoDocumentoCodigo" = '1NE';

-- 2. Caja: egreso de la devolucion en efectivo
DELETE FROM "MovimientosCaja" c USING "Devoluciones" d
WHERE c."Tipo" = 'EGRESO' AND c."Motivo" LIKE 'Devolucion ' || d."Prefijo" || d."Numero" || ' de %'
  AND d."CompaniaCodigo" = '004' AND d."CentroOperacionCodigo" = '420' AND d."TipoDocumentoCodigo" = '1NE';

-- 3. Copia en las tablas de facturas (detalle primero)
DELETE FROM "FacturaDetalle" WHERE "CompaniaCodigo" = '004' AND "CentroOperacionCodigo" = '420' AND "TipoDocumento" = '1NE';
DELETE FROM "Factura" WHERE "CompaniaCodigo" = '004' AND "CentroOperacionCodigo" = '420' AND "TipoDocumento" = '1NE';
DELETE FROM "FacturaVentaDetalle" WHERE "CompaniaCodigo" = '004' AND "CentroOperacionCodigo" = '420' AND "TipoDocumento" = '1NE';
DELETE FROM "FacturaVenta" WHERE "CompaniaCodigo" = '004' AND "CentroOperacionCodigo" = '420' AND "TipoDocumento" = '1NE';

-- 4. Logs de Siesa y auditoria de esas devoluciones
DELETE FROM "LogIntegraciones" l USING "Devoluciones" d
WHERE l."Tipo" = 'DEVOLUCION:' || d."Id"
  AND d."CompaniaCodigo" = '004' AND d."CentroOperacionCodigo" = '420' AND d."TipoDocumentoCodigo" = '1NE';
DELETE FROM "Auditoria" a USING "Devoluciones" d
WHERE a."entidad" = 'devolucion' AND a."entidadId" = d."Id"::text
  AND d."CompaniaCodigo" = '004' AND d."CentroOperacionCodigo" = '420' AND d."TipoDocumentoCodigo" = '1NE';

-- 5. Las devoluciones y su detalle
DELETE FROM "DevolucionesDetalle" WHERE "DevolucionId" IN (
  SELECT "Id" FROM "Devoluciones" WHERE "CompaniaCodigo" = '004' AND "CentroOperacionCodigo" = '420' AND "TipoDocumentoCodigo" = '1NE'
);
DELETE FROM "Devoluciones" WHERE "CompaniaCodigo" = '004' AND "CentroOperacionCodigo" = '420' AND "TipoDocumentoCodigo" = '1NE';

-- 6. El consecutivo vuelve a empezar en 1
UPDATE "TiposDocumento" SET "ConsProximo" = 1
WHERE "Clase" = 'DEVOLUCION' AND "CompaniaCodigo" = '004' AND "CentroOperacionCodigo" = '420';

COMMIT;

-- 7. Verificacion: debe dar devoluciones = 0 y cons_proximo = 1
SELECT (SELECT COUNT(*) FROM "Devoluciones" WHERE "CompaniaCodigo" = '004' AND "CentroOperacionCodigo" = '420') AS devoluciones,
  (SELECT "ConsProximo" FROM "TiposDocumento" WHERE "Clase" = 'DEVOLUCION' AND "CompaniaCodigo" = '004' AND "CentroOperacionCodigo" = '420' LIMIT 1) AS cons_proximo;
