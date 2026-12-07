// Arma desktop/server-dist: copia liviana del backend para la "caja local" del instalador
// (codigo, esquemas, dependencias de produccion, clientes Prisma generados y el SQL completo de la base).
// Nunca copia server/.env (credenciales de la nube). Requiere `npm ci` hecho en server/.
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const origen = path.join(__dirname, '..', 'server');
const destino = path.join(__dirname, 'server-dist');
const prismaCli = path.join(origen, 'node_modules', 'prisma', 'build', 'index.js');
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';

if (!fs.existsSync(prismaCli)) {
  console.error('Falta server/node_modules. Ejecuta primero: npm ci --prefix ../server');
  process.exit(1);
}

fs.rmSync(destino, { recursive: true, force: true });
fs.mkdirSync(path.join(destino, 'scripts'), { recursive: true });
fs.cpSync(path.join(origen, 'src'), path.join(destino, 'src'), { recursive: true });
fs.mkdirSync(path.join(destino, 'prisma', 'platform'), { recursive: true });
fs.copyFileSync(path.join(origen, 'prisma', 'schema.prisma'), path.join(destino, 'prisma', 'schema.prisma'));
fs.copyFileSync(path.join(origen, 'prisma', 'platform', 'schema.prisma'), path.join(destino, 'prisma', 'platform', 'schema.prisma'));
fs.cpSync(path.join(origen, 'prisma', 'migrations'), path.join(destino, 'prisma', 'migrations'), { recursive: true });
for (const archivo of ['preparar-base-local.mjs', 'aprovisionar-caja-local.mjs']) {
  fs.copyFileSync(path.join(origen, 'scripts', archivo), path.join(destino, 'scripts', archivo));
}
for (const archivo of ['package.json', 'package-lock.json']) {
  fs.copyFileSync(path.join(origen, archivo), path.join(destino, archivo));
}

const correr = (exe, args, opciones = {}) => execFileSync(exe, args, { cwd: destino, stdio: ['ignore', 'pipe', 'inherit'], shell: exe === npm, ...opciones });
const prisma = (...args) => correr(process.execPath, [prismaCli, ...args], {
  env: { ...process.env, CHECKPOINT_DISABLE: '1', DATABASE_URL: 'postgresql://x@localhost/x', PLATFORM_DATABASE_URL: 'postgresql://x@localhost/x' },
});

correr(npm, ['ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'], { stdio: 'inherit' });
// Clientes Prisma (principal y plataforma) ya generados en server/ con la misma version.
const generados = path.join(origen, 'node_modules', '.prisma');
for (const cliente of ['client', 'platform-client']) {
  if (!fs.existsSync(path.join(generados, cliente, 'index.js'))) {
    throw new Error(`Falta server/node_modules/.prisma/${cliente}: ejecuta prisma generate en server/`);
  }
}
fs.cpSync(generados, path.join(destino, 'node_modules', '.prisma'), { recursive: true, filter: (f) => !/\.tmp\d*$|\.d\.ts$/.test(f) });
// Solo hace falta el cliente en tiempo de ejecucion: fuera la CLI de Prisma y sus motores de esquema.
for (const sobrante of ['prisma', path.join('@prisma', 'engines')]) {
  fs.rmSync(path.join(destino, 'node_modules', sobrante), { recursive: true, force: true });
}

let sql = ['prisma/schema.prisma', 'prisma/platform/schema.prisma']
  .map((schema) => prisma('migrate', 'diff', '--from-empty', `--to-schema-datamodel=${schema}`, '--script').toString())
  .join('\n');
// Los @default(dbgenerated(... nextval(...))) salen con comillas escapadas y sin crear la secuencia
// (en la nube la crea la migracion): se corrigen aqui para que la base nueva quede igual.
const secuencias = new Set();
sql = sql.replace(/nextval\('\\"([^"\\]+)\\"'/g, (_, nombre) => {
  secuencias.add(nombre);
  return `nextval('"${nombre}"'`;
});
const crearSecuencias = [...secuencias].map((nombre) => `CREATE SEQUENCE IF NOT EXISTS "${nombre}";`).join('\n');
fs.writeFileSync(path.join(destino, 'prisma', 'esquema-completo.sql'), `${crearSecuencias}\n${sql}`);

if (fs.existsSync(path.join(destino, '.env'))) throw new Error('server-dist no debe llevar .env');

// PostgreSQL necesita el runtime de Visual C++ 2015-2022; en equipos sin el Redistributable falla con
// 3221225781 (0xC0000135, DLL no encontrada). Se copian junto a sus binarios (despliegue app-local permitido).
const vcruntime = path.join(__dirname, 'vcruntime');
fs.rmSync(vcruntime, { recursive: true, force: true });
fs.mkdirSync(vcruntime, { recursive: true });
for (const dll of ['vcruntime140.dll', 'vcruntime140_1.dll', 'msvcp140.dll']) {
  const archivo = path.join(process.env.WINDIR || 'C:\\Windows', 'System32', dll);
  if (!fs.existsSync(archivo)) throw new Error(`Falta ${archivo}: instala Visual C++ Redistributable x64 en el equipo que compila`);
  fs.copyFileSync(archivo, path.join(vcruntime, dll));
}
console.log('Backend de la caja local listo en desktop/server-dist');
