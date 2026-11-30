-- Promociones por producto/categoria (por unidad y por kilo) con vigencia por fechas, dias y horas,
-- y el descuento aplicado en cada linea de factura (el Total de la linea ya queda neto).
ALTER TABLE "Promociones" ADD COLUMN IF NOT EXISTS "CantidadLleva" INTEGER;
ALTER TABLE "Promociones" ADD COLUMN IF NOT EXISTS "CantidadPaga" INTEGER;
ALTER TABLE "Promociones" ADD COLUMN IF NOT EXISTS "CantidadMinima" DOUBLE PRECISION;
ALTER TABLE "Promociones" ADD COLUMN IF NOT EXISTS "ProductoIds" UUID[] NOT NULL DEFAULT ARRAY[]::UUID[];
ALTER TABLE "Promociones" ADD COLUMN IF NOT EXISTS "CategoriaIds" UUID[] NOT NULL DEFAULT ARRAY[]::UUID[];
ALTER TABLE "Promociones" ADD COLUMN IF NOT EXISTS "DiasSemana" INTEGER[] NOT NULL DEFAULT ARRAY[]::INTEGER[];
ALTER TABLE "Promociones" ADD COLUMN IF NOT EXISTS "HoraInicio" VARCHAR(5);
ALTER TABLE "Promociones" ADD COLUMN IF NOT EXISTS "HoraFin" VARCHAR(5);
ALTER TABLE "FacturaDetalle" ADD COLUMN IF NOT EXISTS "Descuento" DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE "FacturaDetalle" ADD COLUMN IF NOT EXISTS "Promocion" VARCHAR(200);
ALTER TABLE "FacturaVentaDetalle" ADD COLUMN IF NOT EXISTS "Descuento" DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE "FacturaVentaDetalle" ADD COLUMN IF NOT EXISTS "Promocion" VARCHAR(200);