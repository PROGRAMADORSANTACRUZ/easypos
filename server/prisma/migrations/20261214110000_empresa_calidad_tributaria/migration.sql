-- Calidad tributaria del emisor para la factura electronica (art. 11 Res. DIAN 000165 de 2023, literal i art. 617 E.T.):
-- agente retenedor de IVA, autorretenedor de renta, gran contribuyente y/o regimen SIMPLE.
ALTER TABLE "Empresa" ADD COLUMN IF NOT EXISTS "CalidadTributaria" TEXT;
