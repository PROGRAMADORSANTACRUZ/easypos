// Modo "caja local": la app de escritorio trae su propio PostgreSQL y su propio backend para vender
// sin internet y con una base de datos aparte de la nube (eventos). El modo se elige al instalar.
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');

const PUERTO_PG = 54329;
const USUARIO_PG = 'pos';
const BASE_PG = 'pos';
const ARCHIVO_INSTALADOR = 'modo-instalacion.txt';

function ejecutar(exe, args, { log, ...opciones } = {}) {
  return new Promise((resolve, reject) => {
    const hijo = spawn(exe, args, { windowsHide: true, ...opciones, stdio: ['ignore', 'pipe', 'pipe'] });
    let salida = '';
    const guardar = (d) => {
      salida += d.toString();
      log?.(d.toString().trim());
    };
    hijo.stdout.on('data', guardar);
    hijo.stderr.on('data', guardar);
    hijo.on('error', reject);
    // 'exit' y no 'close': pg_ctl deja a postgres heredando los pipes, y 'close' nunca llegaria.
    hijo.on('exit', (code) => setTimeout(() => resolve({ code, salida }), 100));
  });
}

// La eleccion del instalador gana cada vez que se reinstala (el archivo cambia de fecha);
// las actualizaciones automaticas no lo escriben, asi que conservan el modo guardado.
function leerModo({ userData, resourcesDir }) {
  const guardado = path.join(userData, 'modo.json');
  let actual = null;
  try {
    actual = JSON.parse(fs.readFileSync(guardado, 'utf8'));
  } catch {}
  const instalador = resourcesDir && path.join(resourcesDir, ARCHIVO_INSTALADOR);
  if (instalador && fs.existsSync(instalador)) {
    const elegido = fs.readFileSync(instalador, 'utf8').trim().toLowerCase() === 'local' ? 'local' : 'nube';
    const marca = fs.statSync(instalador).mtimeMs;
    if (!actual || actual.marcaInstalador !== marca) {
      actual = { modo: elegido, marcaInstalador: marca };
      fs.mkdirSync(userData, { recursive: true });
      fs.writeFileSync(guardado, JSON.stringify(actual, null, 2));
    }
  }
  return actual?.modo === 'local' ? 'local' : 'nube';
}

function leerConfig(dir) {
  const archivo = path.join(dir, 'config.json');
  if (fs.existsSync(archivo)) return JSON.parse(fs.readFileSync(archivo, 'utf8'));
  const config = {
    puerto: PUERTO_PG,
    password: crypto.randomBytes(18).toString('base64url'),
    jwtSecret: crypto.randomBytes(32).toString('base64url'),
  };
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(archivo, JSON.stringify(config, null, 2));
  return config;
}

function puertoLibre(puerto) {
  return new Promise((resolve) => {
    const prueba = net.createServer();
    prueba.once('error', () => resolve(false));
    prueba.listen(puerto, '127.0.0.1', () => prueba.close(() => resolve(true)));
  });
}

class PostgresLocal {
  constructor({ dir, binDir, log = console.log }) {
    this.dir = dir;
    this.datos = path.join(dir, 'pgdata');
    this.binDir = binDir;
    this.log = log;
    this.config = leerConfig(dir);
  }

  get url() {
    return `postgresql://${USUARIO_PG}:${encodeURIComponent(this.config.password)}@127.0.0.1:${this.config.puerto}/${BASE_PG}`;
  }

  bin(nombre) {
    return path.join(this.binDir, `${nombre}.exe`);
  }

  async inicializar() {
    if (fs.existsSync(path.join(this.datos, 'PG_VERSION'))) return;
    fs.rmSync(this.datos, { recursive: true, force: true });
    const archivoClave = path.join(this.dir, 'pwfile.tmp');
    fs.writeFileSync(archivoClave, this.config.password);
    try {
      const { code, salida } = await ejecutar(this.bin('initdb'), [
        '-D', this.datos, '-U', USUARIO_PG, `--pwfile=${archivoClave}`,
        '--auth=scram-sha-256', '--encoding=UTF8', '--locale=C', '--no-instructions',
      ], { log: this.log });
      if (code !== 0) throw new Error(`initdb fallo (${code}): ${salida.slice(-500)}`);
    } finally {
      fs.rmSync(archivoClave, { force: true });
    }
    fs.appendFileSync(path.join(this.datos, 'postgresql.conf'), `\nlisten_addresses = '127.0.0.1'\n`);
  }

  // Si el puerto guardado esta ocupado (u otra app o Windows lo reservo), busca otro y lo recuerda.
  async elegirPuerto() {
    const candidatos = [this.config.puerto, ...Array.from({ length: 40 }, (_, i) => 54330 + i * 7)];
    for (const puerto of candidatos) {
      if (await puertoLibre(puerto)) {
        if (puerto !== this.config.puerto) {
          this.config.puerto = puerto;
          fs.writeFileSync(path.join(this.dir, 'config.json'), JSON.stringify(this.config, null, 2));
        }
        return;
      }
    }
    throw new Error('No hay un puerto libre para PostgreSQL en este equipo.');
  }

  async corriendo() {
    const { code } = await ejecutar(this.bin('pg_ctl'), ['status', '-D', this.datos]);
    return code === 0;
  }

  async iniciar() {
    await this.inicializar();
    if (await this.corriendo()) return;
    await this.elegirPuerto();
    const { code, salida } = await ejecutar(this.bin('pg_ctl'), [
      'start', '-D', this.datos, '-w', '-t', '120', '-l', path.join(this.dir, 'postgres.log'),
      '-o', `-p ${this.config.puerto}`,
    ], { log: this.log });
    if (code !== 0) throw new Error(`No se pudo iniciar PostgreSQL (${code}): ${salida.slice(-500)}`);
  }

  async detener() {
    if (!fs.existsSync(path.join(this.datos, 'PG_VERSION'))) return;
    await ejecutar(this.bin('pg_ctl'), ['stop', '-D', this.datos, '-m', 'fast', '-w', '-t', '60'], { log: this.log });
  }
}

// Corre un script del backend con el Node que trae Electron.
function correrNodo(script, { cwd, env, log }) {
  return ejecutar(process.execPath, [script], { cwd, env: { ...process.env, ...env, ELECTRON_RUN_AS_NODE: '1' }, log });
}

async function prepararBaseLocal(postgres, { serverDir, log }) {
  const { code, salida } = await correrNodo(path.join('scripts', 'preparar-base-local.mjs'), {
    cwd: serverDir,
    env: { DATABASE_URL: postgres.url, CAJA_LOCAL_NOMBRE: 'CAJA LOCAL' },
    log,
  });
  if (code !== 0) throw new Error(`No se pudo preparar la base local: ${salida.slice(-800)}`);
}

module.exports = { leerModo, PostgresLocal, prepararBaseLocal, ARCHIVO_INSTALADOR };
