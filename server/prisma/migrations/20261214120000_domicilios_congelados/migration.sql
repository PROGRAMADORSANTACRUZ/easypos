-- Domicilios congelados: la misma tabla de ventas congeladas con un tipo y los datos del domicilio
-- (cliente, forma de pago, observaciones y ubicacion de entrega).
ALTER TABLE "VentaCongelada" ADD COLUMN IF NOT EXISTS "tipo" VARCHAR(20) NOT NULL DEFAULT 'VENTA';
ALTER TABLE "VentaCongelada" ADD COLUMN IF NOT EXISTS "datos" JSONB;
