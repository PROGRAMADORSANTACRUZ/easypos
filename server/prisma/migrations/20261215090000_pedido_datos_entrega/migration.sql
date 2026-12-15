-- Datos de entrega propios de cada domicilio. Con Consumidor Final (un solo cliente para todos) la direccion
-- y el telefono no pueden guardarse en el cliente sin pisar los de otros pedidos.
ALTER TABLE "Pedido" ADD COLUMN IF NOT EXISTS "direccionEntrega" TEXT;
ALTER TABLE "Pedido" ADD COLUMN IF NOT EXISTS "barrioEntrega" TEXT;
ALTER TABLE "Pedido" ADD COLUMN IF NOT EXISTS "telefonoEntrega" VARCHAR(50);
