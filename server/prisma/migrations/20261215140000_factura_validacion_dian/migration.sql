-- Fecha y hora de validacion DIAN y firma digital (SignatureValue del XML) que entrega Factus,
-- para imprimirlas en la representacion grafica de la factura electronica.
ALTER TABLE "Factura" ADD COLUMN IF NOT EXISTS "FechaValidacionDIAN" VARCHAR(40);
ALTER TABLE "Factura" ADD COLUMN IF NOT EXISTS "FirmaDigital" TEXT;
ALTER TABLE "FacturaVenta" ADD COLUMN IF NOT EXISTS "FechaValidacionDIAN" VARCHAR(40);
ALTER TABLE "FacturaVenta" ADD COLUMN IF NOT EXISTS "FirmaDigital" TEXT;
