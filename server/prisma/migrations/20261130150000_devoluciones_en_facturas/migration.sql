-- Las devoluciones tambien quedan en la tabla de su factura original (Factura o FacturaVenta) y en su detalle,
-- con la misma estructura, valores positivos y TipoDocumento = el de la devolucion (1NE). Copia las ya registradas.
-- Es seguro de repetir: solo inserta lo que aun no existe.

-- El detalle referencia la cabecera ("Factura"/"FacturaVenta"), como en la nube. Las cajas locales creadas desde el
-- modelo de Prisma lo tenian contra la operacion (que exige pedido): se corrige solo si apunta alla.
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'FacturaDetalle_documento_fkey' AND confrelid = to_regclass('"FacturaOperacion"')) THEN ALTER TABLE "FacturaDetalle" DROP CONSTRAINT "FacturaDetalle_documento_fkey"; ALTER TABLE "FacturaDetalle" ADD CONSTRAINT "FacturaDetalle_documento_fkey" FOREIGN KEY ("CompaniaCodigo", "CentroOperacionCodigo", "TipoDocumento", "numero") REFERENCES "Factura"("CompaniaCodigo", "CentroOperacionCodigo", "TipoDocumento", "numero") ON DELETE CASCADE ON UPDATE CASCADE; END IF; END $$;

DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'FacturaVentaDetalle_documento_fkey' AND confrelid = to_regclass('"FacturaVentaOperacion"')) THEN ALTER TABLE "FacturaVentaDetalle" DROP CONSTRAINT "FacturaVentaDetalle_documento_fkey"; ALTER TABLE "FacturaVentaDetalle" ADD CONSTRAINT "FacturaVentaDetalle_documento_fkey" FOREIGN KEY ("CompaniaCodigo", "CentroOperacionCodigo", "TipoDocumento", "numero") REFERENCES "FacturaVenta"("CompaniaCodigo", "CentroOperacionCodigo", "TipoDocumento", "numero") ON DELETE CASCADE ON UPDATE CASCADE; END IF; END $$;

INSERT INTO "Factura" (
  "CompaniaCodigo", "CentroOperacionCodigo", "TipoDocumento", "Prefijo", "fecha", "numero",
  "NumeroDocumentoCliente", "NombreCliente", "SucursalCliente", "DireccionCliente",
  "Subtotal", "impuestoPct", "IVA", "TotalConsumo", "Total", "Propina", "metodopago1", "valor1", "Usuario"
)
SELECT d."CompaniaCodigo", d."CentroOperacionCodigo", d."TipoDocumentoCodigo", d."Prefijo", d."FechaCreacion", d."Numero",
  d."NumeroDocumentoCliente", d."NombreCliente", d."SucursalCliente", d."DireccionCliente",
  ROUND((d."Total" - COALESCE(x."propina", 0) - COALESCE(x."iva", 0))::numeric, 2), 0, ROUND(COALESCE(x."iva", 0)::numeric, 2),
  ROUND((d."Total" - COALESCE(x."propina", 0))::numeric, 2), d."Total", COALESCE(x."propina", 0), d."FormaPago", d."Total",
  LEFT(COALESCE(d."UsuarioNombre", 'POS'), 50)
FROM "Devoluciones" d
LEFT JOIN LATERAL (
  SELECT SUM(CASE WHEN o."Cantidad" > 0 THEN o."IVA" * dd."Cantidad" / o."Cantidad" ELSE 0 END) AS "iva",
    SUM(CASE WHEN dd."ProductoId" IS NULL AND dd."ProductoCodigo" = '10600' THEN dd."Total" ELSE 0 END) AS "propina"
  FROM "DevolucionesDetalle" dd
  LEFT JOIN "FacturaDetalle" o ON o."Id" = dd."FacturaDetalleId"
  WHERE dd."DevolucionId" = d."Id"
) x ON TRUE
WHERE d."Origen" = 'factura'
  AND NOT EXISTS (
    SELECT 1 FROM "Factura" f
    WHERE f."CompaniaCodigo" = d."CompaniaCodigo" AND f."CentroOperacionCodigo" = d."CentroOperacionCodigo"
      AND f."TipoDocumento" = d."TipoDocumentoCodigo" AND f."numero" = d."Numero"
  );

INSERT INTO "FacturaDetalle" (
  "Id", "CompaniaCodigo", "CentroOperacionCodigo", "TipoDocumento", "numero", "CodigoProducto", "NombreProducto",
  "Cantidad", "Unidad", "PrecioUnitario", "IVA", "Total", "fecha", "usuario", "Bodega", "ProductoId"
)
SELECT gen_random_uuid(), d."CompaniaCodigo", d."CentroOperacionCodigo", d."TipoDocumentoCodigo", d."Numero",
  dd."ProductoCodigo", dd."ProductoNombre", dd."Cantidad", dd."Unidad", dd."PrecioUnitario",
  ROUND((CASE WHEN o."Cantidad" > 0 THEN o."IVA" * dd."Cantidad" / o."Cantidad" ELSE 0 END)::numeric, 2),
  dd."Total", d."FechaCreacion", LEFT(COALESCE(d."UsuarioNombre", 'POS'), 50), o."Bodega", dd."ProductoId"
FROM "Devoluciones" d
JOIN "DevolucionesDetalle" dd ON dd."DevolucionId" = d."Id"
LEFT JOIN "FacturaDetalle" o ON o."Id" = dd."FacturaDetalleId"
WHERE d."Origen" = 'factura'
  AND NOT EXISTS (
    SELECT 1 FROM "FacturaDetalle" f
    WHERE f."CompaniaCodigo" = d."CompaniaCodigo" AND f."CentroOperacionCodigo" = d."CentroOperacionCodigo"
      AND f."TipoDocumento" = d."TipoDocumentoCodigo" AND f."numero" = d."Numero"
  );

INSERT INTO "FacturaVenta" (
  "CompaniaCodigo", "CentroOperacionCodigo", "TipoDocumento", "Prefijo", "fecha", "numero",
  "NumeroDocumentoCliente", "NombreCliente", "SucursalCliente", "DireccionCliente",
  "Subtotal", "impuestoPct", "IVA", "TotalConsumo", "Total", "Propina", "metodopago1", "valor1", "Usuario"
)
SELECT d."CompaniaCodigo", d."CentroOperacionCodigo", d."TipoDocumentoCodigo", d."Prefijo", d."FechaCreacion", d."Numero",
  d."NumeroDocumentoCliente", d."NombreCliente", d."SucursalCliente", d."DireccionCliente",
  ROUND((d."Total" - COALESCE(x."propina", 0) - COALESCE(x."iva", 0))::numeric, 2), 0, ROUND(COALESCE(x."iva", 0)::numeric, 2),
  ROUND((d."Total" - COALESCE(x."propina", 0))::numeric, 2), d."Total", COALESCE(x."propina", 0), d."FormaPago", d."Total",
  LEFT(COALESCE(d."UsuarioNombre", 'POS'), 50)
FROM "Devoluciones" d
LEFT JOIN LATERAL (
  SELECT SUM(CASE WHEN o."Cantidad" > 0 THEN o."IVA" * dd."Cantidad" / o."Cantidad" ELSE 0 END) AS "iva",
    SUM(CASE WHEN dd."ProductoId" IS NULL AND dd."ProductoCodigo" = '10600' THEN dd."Total" ELSE 0 END) AS "propina"
  FROM "DevolucionesDetalle" dd
  LEFT JOIN "FacturaVentaDetalle" o ON o."Id" = dd."FacturaDetalleId"
  WHERE dd."DevolucionId" = d."Id"
) x ON TRUE
WHERE d."Origen" = 'facturaVenta'
  AND NOT EXISTS (
    SELECT 1 FROM "FacturaVenta" f
    WHERE f."CompaniaCodigo" = d."CompaniaCodigo" AND f."CentroOperacionCodigo" = d."CentroOperacionCodigo"
      AND f."TipoDocumento" = d."TipoDocumentoCodigo" AND f."numero" = d."Numero"
  );

INSERT INTO "FacturaVentaDetalle" (
  "Id", "CompaniaCodigo", "CentroOperacionCodigo", "TipoDocumento", "numero", "CodigoProducto", "NombreProducto",
  "Cantidad", "Unidad", "PrecioUnitario", "IVA", "Total", "fecha", "usuario", "Bodega", "ProductoId"
)
SELECT gen_random_uuid(), d."CompaniaCodigo", d."CentroOperacionCodigo", d."TipoDocumentoCodigo", d."Numero",
  dd."ProductoCodigo", dd."ProductoNombre", dd."Cantidad", dd."Unidad", dd."PrecioUnitario",
  ROUND((CASE WHEN o."Cantidad" > 0 THEN o."IVA" * dd."Cantidad" / o."Cantidad" ELSE 0 END)::numeric, 2),
  dd."Total", d."FechaCreacion", LEFT(COALESCE(d."UsuarioNombre", 'POS'), 50), o."Bodega", dd."ProductoId"
FROM "Devoluciones" d
JOIN "DevolucionesDetalle" dd ON dd."DevolucionId" = d."Id"
LEFT JOIN "FacturaVentaDetalle" o ON o."Id" = dd."FacturaDetalleId"
WHERE d."Origen" = 'facturaVenta'
  AND NOT EXISTS (
    SELECT 1 FROM "FacturaVentaDetalle" f
    WHERE f."CompaniaCodigo" = d."CompaniaCodigo" AND f."CentroOperacionCodigo" = d."CentroOperacionCodigo"
      AND f."TipoDocumento" = d."TipoDocumentoCodigo" AND f."numero" = d."Numero"
  );
