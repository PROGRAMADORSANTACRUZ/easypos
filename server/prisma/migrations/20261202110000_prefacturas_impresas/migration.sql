-- Trazabilidad de pre-cuentas: cada prefactura impresa queda registrada con lo que mostro al cliente.
CREATE TABLE IF NOT EXISTS "PrefacturasImpresas" (
  "Consecutivo" SERIAL NOT NULL,
  "PedidoId" INTEGER NOT NULL,
  "TipoPedido" VARCHAR(20) NOT NULL,
  "MesaNumero" INTEGER,
  "MeseraNombre" VARCHAR(150),
  "Origen" VARCHAR(20) NOT NULL,
  "UsuarioId" UUID,
  "UsuarioNombre" VARCHAR(150),
  "Productos" TEXT NOT NULL,
  "Subtotal" DOUBLE PRECISION NOT NULL,
  "Descuento" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "Propina" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "Total" DOUBLE PRECISION NOT NULL,
  "Fecha" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PrefacturasImpresas_pkey" PRIMARY KEY ("Consecutivo")
);
CREATE INDEX IF NOT EXISTS "PrefacturasImpresas_Fecha_idx" ON "PrefacturasImpresas"("Fecha");
CREATE INDEX IF NOT EXISTS "PrefacturasImpresas_PedidoId_idx" ON "PrefacturasImpresas"("PedidoId");
