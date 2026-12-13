-- Solicitudes de compra directa (documento SOL de Siesa). Encabezado + detalle con todo lo solicitado.
-- Las bodegas que se pueden elegir se configuran en el tipo de documento (lista JSON [{ "codigo", "nombre" }]).
ALTER TABLE "TiposDocumento" ADD COLUMN IF NOT EXISTS "Bodegas" JSONB;

CREATE TABLE IF NOT EXISTS "SolicitudesCompra" (
  "Id" UUID NOT NULL,
  "TipoDocumentoId" UUID,
  "CompaniaCodigo" VARCHAR(3),
  "CentroOperacionCodigo" VARCHAR(10) NOT NULL,
  "TipoDocumentoCodigo" VARCHAR(20) NOT NULL,
  "Numero" INTEGER NOT NULL,
  "Fecha" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "Notas" TEXT,
  "SolicitanteId" UUID,
  "SolicitanteUsuario" VARCHAR(50),
  "SolicitanteNombre" VARCHAR(200),
  "Estado" VARCHAR(30) NOT NULL DEFAULT 'PENDIENTE',
  "FechaEnvioSiesa" TIMESTAMP(3),
  "RespuestaSiesa" TEXT,
  "FechaCreacion" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SolicitudesCompra_pkey" PRIMARY KEY ("Id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "SolicitudesCompra_documento_key"
  ON "SolicitudesCompra" ("CentroOperacionCodigo", "TipoDocumentoCodigo", "Numero");
CREATE INDEX IF NOT EXISTS "SolicitudesCompra_Fecha_idx" ON "SolicitudesCompra" ("Fecha");
CREATE INDEX IF NOT EXISTS "SolicitudesCompra_Estado_idx" ON "SolicitudesCompra" ("Estado");

CREATE TABLE IF NOT EXISTS "SolicitudesCompraDetalle" (
  "Id" UUID NOT NULL,
  "SolicitudId" UUID NOT NULL,
  "CentroOperacionCodigo" VARCHAR(10) NOT NULL,
  "TipoDocumentoCodigo" VARCHAR(20) NOT NULL,
  "Numero" INTEGER NOT NULL,
  "Linea" INTEGER NOT NULL,
  "ItemId" INTEGER,
  "Referencia" VARCHAR(50),
  "SiesaItemId" VARCHAR(50),
  "Descripcion" VARCHAR(250) NOT NULL,
  "BodegaCodigo" VARCHAR(20) NOT NULL,
  "BodegaNombre" VARCHAR(100),
  "Motivo" VARCHAR(10) NOT NULL DEFAULT '01',
  "UnidadMedida" VARCHAR(20) NOT NULL,
  "CantidadSolicitada" DOUBLE PRECISION NOT NULL,
  "Notas" TEXT,
  "FechaCreacion" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SolicitudesCompraDetalle_pkey" PRIMARY KEY ("Id"),
  CONSTRAINT "SolicitudesCompraDetalle_SolicitudId_fkey" FOREIGN KEY ("SolicitudId")
    REFERENCES "SolicitudesCompra" ("Id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "SolicitudesCompraDetalle_SolicitudId_idx" ON "SolicitudesCompraDetalle" ("SolicitudId");
CREATE INDEX IF NOT EXISTS "SolicitudesCompraDetalle_Referencia_idx" ON "SolicitudesCompraDetalle" ("Referencia");

INSERT INTO "Permiso" ("codigo", "nombre", "modulo") VALUES
  ('solicitudes_compra.ver', 'solicitudes_compra.ver', 'solicitudes_compra'),
  ('solicitudes_compra.crear', 'solicitudes_compra.crear', 'solicitudes_compra')
ON CONFLICT ("codigo") DO UPDATE SET "nombre" = EXCLUDED."nombre", "modulo" = EXCLUDED."modulo";

INSERT INTO "RolPermiso" ("rolId", "permisoId")
SELECT r."id", p."id"
FROM "Rol" r
CROSS JOIN "Permiso" p
WHERE r."nombre" = 'ADMIN'
  AND p."codigo" IN ('solicitudes_compra.ver', 'solicitudes_compra.crear')
ON CONFLICT ("rolId", "permisoId") DO NOTHING;
