-- Estacion de cocina del usuario: cada cocinero solo ve y despacha los productos de las categorias de su estacion.
ALTER TABLE "Usuarios" ADD COLUMN IF NOT EXISTS "EstacionCocinaId" UUID;
