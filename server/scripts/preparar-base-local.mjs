// Prepara la base de datos de una caja local (modo sin internet de la app de escritorio):
// crea la base si no existe, le aplica el esquema completo la primera vez y deja la caja lista para vender.
// Se puede repetir sin riesgo. Uso: DATABASE_URL=postgresql://.../pos node scripts/preparar-base-local.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const archivoEsquema = path.join(raiz, 'prisma', 'esquema-completo.sql');
const carpetaMigraciones = path.join(raiz, 'prisma', 'migrations');

const migracionesDisponibles = () => (fs.existsSync(carpetaMigraciones) ? fs.readdirSync(carpetaMigraciones) : [])
  .filter((nombre) => fs.existsSync(path.join(carpetaMigraciones, nombre, 'migration.sql')))
  .sort();

// Cada actualizacion del exe trae las migraciones nuevas del servidor: la base local registra cuales ya tiene
// y aplica solas las que falten, en orden y cada una en su transaccion, antes de que Prisma las necesite.
export async function aplicarMigracionesPendientes(cliente, { nueva = false, log = console.log } = {}) {
  await cliente.query(`CREATE TABLE IF NOT EXISTS "_MigracionesLocales" (
    "Nombre" TEXT PRIMARY KEY, "Aplicada" TIMESTAMP NOT NULL DEFAULT now())`);
  const disponibles = migracionesDisponibles();
  const { rows } = await cliente.query('SELECT "Nombre" FROM "_MigracionesLocales"');
  const registrar = (nombres) => (nombres.length
    ? cliente.query('INSERT INTO "_MigracionesLocales" ("Nombre") SELECT unnest($1::text[]) ON CONFLICT DO NOTHING', [nombres])
    : null);

  if (nueva) {
    // El esquema completo ya trae todo lo de las migraciones existentes.
    await registrar(disponibles);
    return [];
  }
  if (!rows.length) {
    // Base creada antes de este registro: tenia el esquema de su version mas las migraciones garantizadas.
    const { asegurarEsquema } = await import('../src/esquemaRequerido.js');
    const estado = await asegurarEsquema({ $executeRawUnsafe: (sql) => cliente.query(sql) }, { log: { log() {}, error() {} } });
    if (estado.errores.length) throw new Error(`No se pudo actualizar la base local: ${estado.errores.join(' | ')}`);
    await registrar(disponibles);
    return [];
  }

  const aplicadas = new Set(rows.map((r) => r.Nombre));
  const pendientes = disponibles.filter((nombre) => !aplicadas.has(nombre));
  for (const nombre of pendientes) {
    await cliente.query('BEGIN');
    try {
      await cliente.query(fs.readFileSync(path.join(carpetaMigraciones, nombre, 'migration.sql'), 'utf8'));
      await registrar([nombre]);
      await cliente.query('COMMIT');
      log(`Migracion aplicada: ${nombre}`);
    } catch (error) {
      await cliente.query('ROLLBACK');
      throw new Error(`No se pudo aplicar la actualizacion ${nombre} a la base local: ${error.message}`);
    }
  }
  return pendientes;
}

async function conectar(url) {
  const cliente = new pg.Client({ connectionString: url });
  await cliente.connect();
  return cliente;
}

export async function prepararBaseLocal(url, { nombre = 'CAJA LOCAL', log = console.log } = {}) {
  const destino = new URL(url);
  const base = decodeURIComponent(destino.pathname.slice(1));
  const admin = new URL(url);
  admin.pathname = '/postgres';

  const servidor = await conectar(admin.toString());
  try {
    const { rowCount } = await servidor.query('SELECT 1 FROM pg_database WHERE datname = $1', [base]);
    if (!rowCount) {
      await servidor.query(`CREATE DATABASE "${base.replace(/"/g, '""')}" ENCODING 'UTF8'`);
      log(`Base de datos ${base} creada.`);
    }
  } finally {
    await servidor.end();
  }

  const cliente = await conectar(url);
  try {
    const { rows } = await cliente.query(
      "SELECT count(*)::int AS tablas FROM information_schema.tables WHERE table_schema = 'public'",
    );
    const nueva = !rows[0].tablas;
    if (nueva) {
      await cliente.query('BEGIN');
      try {
        await cliente.query(fs.readFileSync(archivoEsquema, 'utf8'));
        await cliente.query('COMMIT');
      } catch (error) {
        await cliente.query('ROLLBACK');
        throw error;
      }
      log('Esquema de la base local creado.');
    }
    await aplicarMigracionesPendientes(cliente, { nueva, log });
  } finally {
    await cliente.end();
  }

  const { PrismaClient } = await import('@prisma/client');
  const { aprovisionarCajaLocal } = await import('./aprovisionar-caja-local.mjs');
  const prisma = new PrismaClient({ datasources: { db: { url } } });
  try {
    await aprovisionarCajaLocal(prisma, { nombre, log });
  } finally {
    await prisma.$disconnect();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    await prepararBaseLocal(process.env.DATABASE_URL, { nombre: process.env.CAJA_LOCAL_NOMBRE || 'CAJA LOCAL' });
  } catch (error) {
    console.error('No se pudo preparar la base local:', error.message);
    process.exitCode = 1;
  }
}
