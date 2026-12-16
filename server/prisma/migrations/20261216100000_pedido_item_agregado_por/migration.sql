-- Trazabilidad de cada linea del pedido: quien la agrego y cuando (otra mesera puede agregar productos a una mesa ajena).
ALTER TABLE "PedidoItem" ADD COLUMN IF NOT EXISTS "agregadoPorId" UUID;
ALTER TABLE "PedidoItem" ADD COLUMN IF NOT EXISTS "agregadoPorNombre" VARCHAR(100);
ALTER TABLE "PedidoItem" ADD COLUMN IF NOT EXISTS "agregadoEn" TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP;
