-- Tope de cantidad de una promocion: lo que pase de N unidades o kg va a precio normal.
ALTER TABLE "Promociones" ADD COLUMN IF NOT EXISTS "CantidadMaxima" DOUBLE PRECISION;
