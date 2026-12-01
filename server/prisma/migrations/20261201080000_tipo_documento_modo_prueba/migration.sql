-- Modo prueba por tipo de documento: las facturas se numeran y guardan pero no se envian a Factus/DIAN.
ALTER TABLE "TiposDocumento" ADD COLUMN IF NOT EXISTS "ModoPrueba" BOOLEAN NOT NULL DEFAULT false;
