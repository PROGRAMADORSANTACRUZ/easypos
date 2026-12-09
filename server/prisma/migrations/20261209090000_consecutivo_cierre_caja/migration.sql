-- Consecutivo del cierre de caja (sale en la tirilla del cierre).
ALTER TABLE "AperturasCaja" ADD COLUMN IF NOT EXISTS "NumeroCierre" INTEGER;
CREATE UNIQUE INDEX IF NOT EXISTS "AperturasCaja_NumeroCierre_key" ON "AperturasCaja"("NumeroCierre");
-- Numera en orden los cierres que ya existian (seguro de repetir: solo toca los que no tienen numero).
UPDATE "AperturasCaja" a SET "NumeroCierre" = n.base + n.fila FROM (SELECT "Id", ROW_NUMBER() OVER (ORDER BY "FechaCierre", "FechaApertura", "Id") AS fila, (SELECT COALESCE(MAX("NumeroCierre"), 0) FROM "AperturasCaja") AS base FROM "AperturasCaja" WHERE "Estado" = 'CERRADA' AND "NumeroCierre" IS NULL) n WHERE a."Id" = n."Id";
