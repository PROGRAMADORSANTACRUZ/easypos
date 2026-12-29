-- Valores del P&G que se digitan por mes (inventarios, compras fuera del POS y gastos).
CREATE TABLE IF NOT EXISTS "PyGMensual" (
  "Mes" VARCHAR(7) NOT NULL,
  "Datos" JSONB NOT NULL,
  "Usuario" VARCHAR(100),
  "FechaActualizacion" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PyGMensual_pkey" PRIMARY KEY ("Mes")
);
