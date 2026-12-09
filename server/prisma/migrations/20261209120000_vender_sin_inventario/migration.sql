-- Interruptor general: permite vender productos con receta aunque no haya inventario (los insumos quedan en negativo).
ALTER TABLE "Empresa" ADD COLUMN IF NOT EXISTS "VenderSinInventario" BOOLEAN NOT NULL DEFAULT false;
