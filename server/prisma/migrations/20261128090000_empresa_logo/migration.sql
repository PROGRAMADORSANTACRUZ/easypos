-- Logo del negocio que sale en las facturas y prefacturas impresas (data URL de la imagen).
ALTER TABLE "Empresa" ADD COLUMN IF NOT EXISTS "Logo" TEXT;
