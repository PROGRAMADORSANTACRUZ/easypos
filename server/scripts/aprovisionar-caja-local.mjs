// Deja lista para vender una base de datos nueva de una caja local (modo sin internet de la app de escritorio).
// Se puede repetir: solo crea lo que falte. No borra ni carga productos (cada evento carga los suyos).
// Uso: DATABASE_URL=... node scripts/aprovisionar-caja-local.mjs   (la app lo corre despues de `prisma db push`)
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import bcrypt from 'bcryptjs';
import { sembrarRolesYPermisos } from '../src/tenantSeed.js';

export const CAJA_LOCAL = Object.freeze({
  compania: '001',
  centro: '001',
  adminUsuario: 'admin',
  adminPassword: 'admin123',
  mesas: 20,
});

const FORMAS_PAGO = [
  { id: 'EFE', formaPago: 'EFECTIVO', medioPago: 'EFE', formaPagoDian: '10-Efectivo' },
  { id: 'DAT', formaPago: 'TARJETA', medioPago: 'DAT', formaPagoDian: '48-Tarjeta credito' },
  { id: 'TRA', formaPago: 'TRANSFERENCIA', medioPago: 'TRA', formaPagoDian: '42-Consignacion bancaria' },
];

const TIPOS_DOCUMENTO = [
  { clase: 'FACTURA DE VENTA (NO ELECTRONICA)', codigo: 'FVL', prefijo: 'EV' },
  { clase: 'DEVOLUCION', codigo: '1NE', prefijo: 'DV' },
];

export async function aprovisionarCajaLocal(prisma, { nombre = 'CAJA LOCAL', log = console.log } = {}) {
  const C = CAJA_LOCAL;
  const rolAdminId = await sembrarRolesYPermisos(prisma);

  const admin = await prisma.usuario.upsert({
    where: { usuario: C.adminUsuario },
    update: {},
    create: { usuario: C.adminUsuario, nombre: 'Administrador', passwordHash: bcrypt.hashSync(C.adminPassword, 10) },
  });
  await prisma.usuarioRol.upsert({
    where: { usuarioId_rolId: { usuarioId: admin.id, rolId: rolAdminId } },
    update: {},
    create: { usuarioId: admin.id, rolId: rolAdminId },
  });

  if (!await prisma.empresa.findFirst()) {
    await prisma.empresa.create({ data: { razonSocial: nombre, nombreComercial: nombre, ambienteDIAN: 'PRUEBAS' } });
  }
  await prisma.compania.upsert({
    where: { codigo: C.compania }, update: {}, create: { codigo: C.compania, nit: '000000000', razonSocial: nombre },
  });
  await prisma.centroOperacion.upsert({
    where: { codigo: C.centro },
    update: {},
    create: { codigo: C.centro, descripcion: nombre, estado: 'Activo', regional: '01', nombre: 'Principal', companiaCodigo: C.compania },
  });
  await prisma.usuarioCentroOperacion.upsert({
    where: { usuarioId_centroOperacionCodigo: { usuarioId: admin.id, centroOperacionCodigo: C.centro } },
    update: {},
    create: { usuarioId: admin.id, centroOperacionCodigo: C.centro },
  });

  for (const tipo of TIPOS_DOCUMENTO) {
    const existe = await prisma.tipoDocumento.findFirst({
      where: { clase: tipo.clase, companiaCodigo: C.compania, centroOperacionCodigo: C.centro },
    });
    if (!existe) {
      await prisma.tipoDocumento.create({
        data: {
          ...tipo, esElectronico: false, automatico: true, activo: true,
          consInicial: 1, consFinal: 999999, consProximo: 1,
          companiaCodigo: C.compania, centroOperacionCodigo: C.centro,
        },
      });
    }
  }

  if (!await prisma.bodega.findFirst({ where: { nombre: { equals: 'Compras', mode: 'insensitive' } } })) {
    await prisma.bodega.create({ data: { nombre: 'Compras' } });
  }
  for (const forma of FORMAS_PAGO) {
    await prisma.formaPago.upsert({ where: { id: forma.id }, update: {}, create: { ...forma, activo: true } });
  }
  if (!await prisma.caja.findFirst()) await prisma.caja.create({ data: { nombre: 'CAJA 1' } });
  if (!await prisma.mesa.count()) {
    for (let numero = 1; numero <= C.mesas; numero++) await prisma.mesa.create({ data: { numero } });
  }
  log(`Caja local lista: usuario ${C.adminUsuario}, compania ${C.compania}, centro ${C.centro}.`);
  return { adminId: admin.id };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { PrismaClient } = await import('@prisma/client');
  const prisma = new PrismaClient();
  try {
    await aprovisionarCajaLocal(prisma, { nombre: process.env.CAJA_LOCAL_NOMBRE || 'CAJA LOCAL' });
  } catch (error) {
    console.error('No se pudo preparar la caja local:', error.message);
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}
