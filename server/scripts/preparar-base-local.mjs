// Prepara la base de datos de una caja local (modo sin internet de la app de escritorio):
// crea la base si no existe, le aplica el esquema completo la primera vez y deja la caja lista para vender.
// Se puede repetir sin riesgo. Uso: DATABASE_URL=postgresql://.../pos node scripts/preparar-base-local.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const archivoEsquema = path.join(raiz, 'prisma', 'esquema-completo.sql');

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
    if (!rows[0].tablas) {
      await cliente.query('BEGIN');
      try {
        await cliente.query(fs.readFileSync(archivoEsquema, 'utf8'));
        await cliente.query('COMMIT');
      } catch (error) {
        await cliente.query('ROLLBACK');
        throw error;
      }
      log('Esquema de la base local creado.');
    } else {
      // Base de una version anterior: agrega las tablas/columnas nuevas antes de que Prisma las use.
      const { asegurarEsquema } = await import('../src/esquemaRequerido.js');
      const estado = await asegurarEsquema({ $executeRawUnsafe: (sql) => cliente.query(sql) }, { log: { log() {}, error() {} } });
      if (estado.errores.length) throw new Error(`No se pudo actualizar la base local: ${estado.errores.join(' | ')}`);
    }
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
