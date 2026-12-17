-- La devolucion de una factura electronica se reporta a la DIAN como nota credito (Factus) que referencia la factura.
ALTER TABLE "Devoluciones" ADD COLUMN IF NOT EXISTS "EstadoDIAN" VARCHAR(50);
ALTER TABLE "Devoluciones" ADD COLUMN IF NOT EXISTS "CUDE" VARCHAR(200);
ALTER TABLE "Devoluciones" ADD COLUMN IF NOT EXISTS "NumeroFactus" VARCHAR(50);
ALTER TABLE "Devoluciones" ADD COLUMN IF NOT EXISTS "PdfPath" TEXT;
ALTER TABLE "Devoluciones" ADD COLUMN IF NOT EXISTS "FechaValidacionDIAN" VARCHAR(40);
ALTER TABLE "Devoluciones" ADD COLUMN IF NOT EXISTS "MensajeDIAN" VARCHAR(600);
