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
    // Linea 1: nube|local. Linea 2 (edicion generica): direccion del servidor en la nube.
    const [primera = '', segunda = ''] = fs.readFileSync(instalador, 'utf8').split(/\r?\n/).map((linea) => linea.trim());
    const elegido = primera.toLowerCase() === 'local' ? 'local' : 'nube';
    const marca = fs.statSync(instalador).mtimeMs;
    if (!actual || actual.marcaInstalador !== marca) {
      actual = { modo: elegido, marcaInstalador: marca, ...(segunda && { servidor: normalizarServidor(segunda) }) };
      fs.mkdirSync(userData, { recursive: true });
      fs.writeFileSync(guardado, JSON.stringify(actual, null, 2));
    }
  }
  return actual?.modo === 'local' ? 'local' : 'nube';
}

// "pos.miempresa.com" -> "https://pos.miempresa.com" (sin / final).
function normalizarServidor(texto) {
  const limpio = String(texto || '').trim().replace(/\/+$/, '');
  if (!limpio) return '';
  return /^https?:\/\//i.test(limpio) ? limpio : `https://${limpio}`;
}

// Servidor en la nube elegido al instalar (edicion generica); '' si no se configuro.
function leerServidorNube({ userData }) {
  try {
    return normalizarServidor(JSON.parse(fs.readFileSync(path.join(userData, 'modo.json'), 'utf8')).servidor);
  } catch {
    return '';
  }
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

async function primerPuertoLibre(candidatos) {
  for (const puerto of candidatos) if (await puertoLibre(puerto)) return puerto;
  throw new Error('No hay un puerto libre para el servidor del POS en este equipo.');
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
      if (code !== 0) throw new Error(`initdb fallo (${code}): ${salida.slice(-500)}${pistaError(code)}`);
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
    // Un PostgreSQL que ya corre puede venir de una version anterior cuya carpeta el instalador movio o borro:
    // sigue vivo pero no acepta conexiones nuevas. Como esta app es su unico dueño, se reinicia con los binarios actuales.
    if (await this.corriendo()) await this.detener();
    await this.elegirPuerto();
    const { code, salida } = await ejecutar(this.bin('pg_ctl'), [
      'start', '-D', this.datos, '-w', '-t', '120', '-l', path.join(this.dir, 'postgres.log'),
      // wal_keep_size: conserva el WAL que necesitan los respaldos en caliente aunque haya checkpoints.
      '-o', `-p ${this.config.puerto} -c wal_keep_size=256MB`,
    ], { log: this.log });
    if (code !== 0) throw new Error(`No se pudo iniciar PostgreSQL (${code}): ${salida.slice(-500)}${pistaError(code)}`);
  }

  async detener() {
    if (!fs.existsSync(path.join(this.datos, 'PG_VERSION'))) return;
    await ejecutar(this.bin('pg_ctl'), ['stop', '-D', this.datos, '-m', 'fast', '-w', '-t', '60'], { log: this.log });
  }
}

// 3221225781 = 0xC0000135: Windows no encontro una DLL (normalmente el runtime de Visual C++).
function pistaError(code) {
  return code === 3221225781
    ? '\nFalta Microsoft Visual C++ Redistributable (x64) en este equipo. Reinstala el POS con la version mas reciente o instala vc_redist.x64.exe de Microsoft.'
    : '';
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

// --- Respaldos de la caja local ---
// Cada respaldo es una carpeta "respaldo-AAAAMMDD-HHMMSS" con pgdata + config.json (la clave de la base).
// Se guardan en Documentos\Respaldos POS y en toda USB/disco que tenga en la raiz una carpeta RESPALDO-POS.
const CARPETA_USB = 'RESPALDO-POS';
const PREFIJO = 'respaldo-';
const CONSERVAR = 6;
// Contenido que PostgreSQL pide omitir en un respaldo en caliente (las carpetas quedan vacias).
const OMITIR = new Set(['postmaster.pid', 'postmaster.opts', 'pg_internal.init']);
const VACIAR = new Set(['pg_wal', 'pg_replslot', 'pg_dynshmem', 'pg_notify', 'pg_serial', 'pg_snapshots', 'pg_stat_tmp', 'pg_subtrans']);

function destinosRespaldo(documentos) {
  const destinos = [path.join(documentos, 'Respaldos POS')];
  for (const letra of 'DEFGHIJKLMNOPQRSTUVWXYZ') {
    const usb = `${letra}:\\${CARPETA_USB}`;
    try {
      if (fs.statSync(usb).isDirectory()) destinos.push(usb);
    } catch {}
  }
  return destinos;
}

function marcaTiempo(fecha = new Date()) {
  const d = (n) => String(n).padStart(2, '0');
  return `${fecha.getFullYear()}${d(fecha.getMonth() + 1)}${d(fecha.getDate())}-${d(fecha.getHours())}${d(fecha.getMinutes())}${d(fecha.getSeconds())}`;
}

function listarRespaldos(carpeta) {
  try {
    return fs.readdirSync(carpeta)
      .filter((n) => n.startsWith(PREFIJO) && fs.existsSync(path.join(carpeta, n, 'pgdata', 'PG_VERSION')))
      .sort()
      .map((n) => path.join(carpeta, n));
  } catch {
    return [];
  }
}

function copiarDatos(origen, destino, raiz = true) {
  fs.mkdirSync(destino, { recursive: true });
  for (const entrada of fs.readdirSync(origen, { withFileTypes: true })) {
    if (OMITIR.has(entrada.name)) continue;
    const de = path.join(origen, entrada.name);
    const a = path.join(destino, entrada.name);
    if (entrada.isDirectory()) {
      if (raiz && VACIAR.has(entrada.name)) fs.mkdirSync(a, { recursive: true });
      else copiarDatos(de, a, false);
    } else {
      try {
        fs.copyFileSync(de, a);
      } catch (error) {
        // Archivos que PostgreSQL borra mientras se copia: el WAL los reconstruye al restaurar.
        if (error.code !== 'ENOENT') throw error;
      }
    }
  }
}

// Respaldo en caliente (pg_backup_start/stop): la caja sigue vendiendo mientras se copia.
async function respaldar(postgres, { pg, documentos, log = () => {} }) {
  const destinos = destinosRespaldo(documentos);
  const nombre = `${PREFIJO}${marcaTiempo()}`;
  const principal = path.join(destinos[0], nombre);
  const parcial = `${principal}.parcial`;
  fs.rmSync(parcial, { recursive: true, force: true });
  const cliente = new pg.Client({ connectionString: postgres.url });
  await cliente.connect();
  try {
    await cliente.query("SELECT pg_backup_start('pos', true)");
    let etiqueta;
    try {
      copiarDatos(postgres.datos, path.join(parcial, 'pgdata'));
    } finally {
      const { rows } = await cliente.query('SELECT labelfile, spcmapfile FROM pg_backup_stop(false)');
      etiqueta = rows[0];
    }
    fs.cpSync(path.join(postgres.datos, 'pg_wal'), path.join(parcial, 'pgdata', 'pg_wal'), { recursive: true });
    fs.writeFileSync(path.join(parcial, 'pgdata', 'backup_label'), etiqueta.labelfile);
    if (etiqueta.spcmapfile) fs.writeFileSync(path.join(parcial, 'pgdata', 'tablespace_map'), etiqueta.spcmapfile);
    fs.copyFileSync(path.join(postgres.dir, 'config.json'), path.join(parcial, 'config.json'));
    fs.renameSync(parcial, principal);
  } catch (error) {
    fs.rmSync(parcial, { recursive: true, force: true });
    throw error;
  } finally {
    await cliente.end().catch(() => {});
  }

  const guardados = [principal];
  for (const destino of destinos.slice(1)) {
    try {
      fs.cpSync(principal, `${path.join(destino, nombre)}.parcial`, { recursive: true });
      fs.renameSync(`${path.join(destino, nombre)}.parcial`, path.join(destino, nombre));
      guardados.push(path.join(destino, nombre));
    } catch (error) {
      log(`No se pudo copiar el respaldo a ${destino}: ${error.message}`);
    }
  }
  for (const destino of destinos) {
    const viejos = listarRespaldos(destino);
    for (const viejo of viejos.slice(0, Math.max(0, viejos.length - CONSERVAR))) {
      fs.rmSync(viejo, { recursive: true, force: true });
    }
  }
  log(`Respaldo guardado: ${guardados.join(' | ')}`);
  return guardados;
}

// El respaldo mas reciente de todos los destinos (Documentos o USB).
function ultimoRespaldo(documentos) {
  const todos = destinosRespaldo(documentos).flatMap(listarRespaldos);
  return todos.sort((a, b) => path.basename(a).localeCompare(path.basename(b))).pop() || null;
}

function fechaDeRespaldo(respaldo) {
  const m = path.basename(respaldo).match(/(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]} ${m[4]}:${m[5]}` : path.basename(respaldo);
}

// Deja la carpeta local igual al respaldo (la base arranca recuperandose desde el backup_label).
function restaurarRespaldo(respaldo, dir) {
  const datos = path.join(dir, 'pgdata');
  fs.mkdirSync(dir, { recursive: true });
  if (fs.existsSync(datos)) fs.renameSync(datos, path.join(dir, `pgdata-anterior-${marcaTiempo()}`));
  fs.cpSync(path.join(respaldo, 'pgdata'), datos, { recursive: true });
  fs.copyFileSync(path.join(respaldo, 'config.json'), path.join(dir, 'config.json'));
}

module.exports = {
  leerModo, leerServidorNube, normalizarServidor, PostgresLocal, prepararBaseLocal, ARCHIVO_INSTALADOR,
  respaldar, ultimoRespaldo, restaurarRespaldo, fechaDeRespaldo, CARPETA_USB, primerPuertoLibre,
};
