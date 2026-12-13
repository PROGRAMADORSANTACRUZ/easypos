-- Costo de cada linea vendida: costo del producto (de su receta/kit o el asignado) x cantidad.
ALTER TABLE "FacturaDetalle" ADD COLUMN IF NOT EXISTS "Costo" DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE "FacturaVentaDetalle" ADD COLUMN IF NOT EXISTS "Costo" DOUBLE PRECISION NOT NULL DEFAULT 0;
