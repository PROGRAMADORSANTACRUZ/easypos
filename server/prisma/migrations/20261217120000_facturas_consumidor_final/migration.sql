-- Facturas emitidas sin cliente quedaron sin NIT: se completan como Consumidor Final (222222222222), en mayuscula.
-- Solo toca las que no tienen documento y no tienen otro cliente con nombre propio.
UPDATE "Factura" SET "NumeroDocumentoCliente" = '222222222222', "NombreCliente" = 'CONSUMIDOR FINAL'
WHERE COALESCE("NumeroDocumentoCliente", '') = ''
  AND (COALESCE("NombreCliente", '') = '' OR UPPER("NombreCliente") = 'CONSUMIDOR FINAL');
UPDATE "FacturaVenta" SET "NumeroDocumentoCliente" = '222222222222', "NombreCliente" = 'CONSUMIDOR FINAL'
WHERE COALESCE("NumeroDocumentoCliente", '') = ''
  AND (COALESCE("NombreCliente", '') = '' OR UPPER("NombreCliente") = 'CONSUMIDOR FINAL');
UPDATE "Factura" SET "NombreCliente" = 'CONSUMIDOR FINAL' WHERE "NombreCliente" = 'Consumidor Final';
UPDATE "FacturaVenta" SET "NombreCliente" = 'CONSUMIDOR FINAL' WHERE "NombreCliente" = 'Consumidor Final';
DO $$ BEGIN IF to_regclass('"Devoluciones"') IS NOT NULL THEN UPDATE "Devoluciones" SET "NumeroDocumentoCliente" = '222222222222', "NombreCliente" = 'CONSUMIDOR FINAL' WHERE COALESCE("NumeroDocumentoCliente", '') = '' AND (COALESCE("NombreCliente", '') = '' OR UPPER("NombreCliente") = 'CONSUMIDOR FINAL'); END IF; END $$;
