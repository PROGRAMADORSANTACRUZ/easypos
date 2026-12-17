// App de escritorio POS.
// El backend (API JSON pura) y el frontend (estático) corren en procesos/puertos
// separados: si el backend falla, la interfaz sigue sirviéndose y puede avisarle al
// usuario en vez de dejar la ventana en blanco.
const { app, BrowserWindow, Menu, shell, ipcMain, dialog } = require('electron');
const { spawn } = require('node:child_process');
const path = require('node:path');
const http = require('node:http');
const { enviarPulsoCajon } = require('./cash-drawer.js');
const { enviarComandaRed } = require('./impresora-red.js');
const { crearServidorEstatico } = require('./static-server.js');
const { iniciarActualizaciones } = require('./updater.js');
const fs = require('node:fs');
const { Bascula, PERFILES } = require('./bascula.js');
const { leerModo, leerServidorNube, PostgresLocal, prepararBaseLocal, respaldar, ultimoRespaldo, restaurarRespaldo, fechaDeRespaldo, primerPuertoLibre } = require('./modoLocal.js');
const { MARCA } = require('./marca.js');

const API_PORT = process.env.PORT || 4010;
let API_ORIGIN = app.isPackaged
  ? (process.env.POS_API_URL || MARCA.apiUrl || '').replace(/\/+$/, '')
  : `http://localhost:${API_PORT}`;
const CLIENT_PORT = process.env.CLIENT_PORT || 4011;
const CLIENT_URL = `http://127.0.0.1:${CLIENT_PORT}`;
const serverDir = app.isPackaged ? path.join(process.resourcesPath, 'server') : path.join(__dirname, '..', 'server');
const postgresBinDir = app.isPackaged
  ? path.join(process.resourcesPath, 'postgres', 'bin')
  : path.join(__dirname, 'node_modules', '@embedded-postgres', 'windows-x64', 'native', 'bin');
let postgresLocal = null;
const clientDist = process.env.CLIENT_DIST || (
  app.isPackaged ? path.join(__dirname, 'web') : path.join(__dirname, '..', 'client', 'dist')
);

let serverProcess = null;
let staticServer = null;
let mainWindow = null;

function exigirVentanaPrincipal(event) {
  if (!mainWindow || event.sender !== mainWindow.webContents || event.senderFrame !== mainWindow.webContents.mainFrame) {
    throw new Error('Solicitud no autorizada');
  }
  if (new URL(event.senderFrame.url).origin !== new URL(CLIENT_URL).origin) {
    throw new Error('Solicitud no autorizada');
  }
}

async function autorizarAperturaCajon({ usuario, password }) {
  const cookies = await mainWindow.webContents.session.cookies.get({ url: `${CLIENT_URL}/api` });
  const sessionCookie = cookies.find((cookie) => cookie.name === 'pos_session');
  if (!sessionCookie) throw new Error('Inicia sesión en el POS antes de abrir el cajón.');

  const response = await fetch(`${CLIENT_URL}/api/aperturas/autorizar-cajon`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: `${sessionCookie.name}=${sessionCookie.value}`,
    },
    body: JSON.stringify({ usuario, password }),
  });
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new Error(body?.error || 'No se pudo validar al supervisor.');
  return body?.ticket;
}

// Imprime una tirilla (HTML ya armado por el POS) directo en la impresora elegida del equipo, sin dialogo.
async function imprimirHtmlEnImpresora(html, impresora) {
  const nombre = String(impresora || '').trim();
  if (typeof html !== 'string' || !html) throw new Error('No hay nada para imprimir.');
  if (html.length > 5_000_000) throw new Error('La tirilla es demasiado grande para imprimir.');
  const printers = await mainWindow.webContents.getPrintersAsync();
  if (!printers.some((printer) => printer.name === nombre)) {
    throw new Error(`La impresora "${nombre}" no está conectada a este equipo.`);
  }
  const archivo = path.join(app.getPath('temp'), `pos-tirilla-${process.pid}-${Date.now()}.html`);
  fs.writeFileSync(archivo, html);
  const ventana = new BrowserWindow({ show: false, webPreferences: { javascript: false, sandbox: true } });
  try {
    await ventana.loadFile(archivo);
    await new Promise((resolve, reject) => {
      ventana.webContents.print({
        silent: true,
        deviceName: nombre,
        printBackground: true,
        preferCSSPageSize: true,
        margins: { marginType: 'none' },
      }, (ok, motivo) => (ok ? resolve() : reject(new Error(`No se pudo imprimir en "${nombre}": ${motivo || 'error desconocido'}`))));
    });
    return { ok: true };
  } finally {
    ventana.destroy();
    fs.rm(archivo, { force: true }, () => {});
  }
}

function registrarCanalesCajon() {
  ipcMain.handle('pos:app-version', (event) => {
    exigirVentanaPrincipal(event);
    return app.getVersion();
  });
  ipcMain.handle('pos:imprimir-red', async (event, comanda = {}) => {
    exigirVentanaPrincipal(event);
    return enviarComandaRed(comanda);
  });
  ipcMain.handle('pos:cash-drawer:list-printers', async (event) => {
    exigirVentanaPrincipal(event);
    const printers = await mainWindow.webContents.getPrintersAsync();
    return printers.map(({ name, displayName }) => ({ name, displayName: displayName || name }));
  });
  ipcMain.handle('pos:imprimir-html', async (event, { html, impresora } = {}) => {
    exigirVentanaPrincipal(event);
    return imprimirHtmlEnImpresora(html, impresora);
  });

  ipcMain.handle('pos:cash-drawer:open', async (event, request = {}) => {
    exigirVentanaPrincipal(event);
    const printerName = String(request.printerName || '').trim();
    const usuario = String(request.usuario || '').trim();
    const password = request.password;
    if (!printerName || !usuario || typeof password !== 'string' || !password) {
      throw new Error('Selecciona la impresora e ingresa las credenciales del supervisor.');
    }

    const printers = await mainWindow.webContents.getPrintersAsync();
    if (!printers.some((printer) => printer.name === printerName)) {
      throw new Error('La impresora seleccionada ya no está disponible.');
    }

    const ticket = await autorizarAperturaCajon({ usuario, password });
    if (!ticket) throw new Error('No se recibió la autorización del supervisor.');

    const response = await fetch(`${CLIENT_URL}/api/aperturas/consumir-cajon`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ticket }),
    });
    const body = await response.json().catch(() => null);
    if (!response.ok) throw new Error(body?.error || 'La autorización del supervisor expiró.');

    await enviarPulsoCajon(printerName);
    return { ok: true };
  });
}

// --- Bascula (puerto COM) ---
let bascula = null;
const archivoBascula = () => path.join(app.getPath('userData'), 'bascula.json');

function obtenerBascula() {
  if (bascula) return bascula;
  // Carga diferida: si el modulo nativo falla, el resto del POS sigue funcionando
  const { SerialPort } = require('serialport');
  bascula = new Bascula({ SerialPort });
  const enviar = (canal, dato) => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(canal, dato);
  };
  bascula.on('peso', (lectura) => enviar('pos:bascula:peso', lectura));
  bascula.on('estado', (estado) => enviar('pos:bascula:estado', estado));
  return bascula;
}

function guardarConfigBascula(config) {
  fs.writeFileSync(archivoBascula(), JSON.stringify(config, null, 2));
}

async function reconectarBascula() {
  try {
    if (!fs.existsSync(archivoBascula())) return;
    const config = JSON.parse(fs.readFileSync(archivoBascula(), 'utf8'));
    if (config?.path && config.activa !== false) await obtenerBascula().conectar(config);
  } catch (err) {
    console.error('[POS] bascula:', err.message);
  }
}

function registrarCanalesBascula() {
  const manejar = (canal, fn) => ipcMain.handle(canal, async (event, ...args) => {
    exigirVentanaPrincipal(event);
    return fn(...args);
  });
  manejar('pos:bascula:perfiles', () => PERFILES);
  manejar('pos:bascula:puertos', async () => {
    const { SerialPort } = require('serialport');
    const puertos = await SerialPort.list();
    return puertos.map((p) => ({ path: p.path, nombre: p.friendlyName || p.manufacturer || p.path }));
  });
  manejar('pos:bascula:estado', () => obtenerBascula().estado());
  manejar('pos:bascula:conectar', async (config = {}) => {
    const estado = await obtenerBascula().conectar(config);
    guardarConfigBascula({ ...estado.config, activa: true });
    return estado;
  });
  manejar('pos:bascula:desconectar', async () => {
    const b = obtenerBascula();
    if (b.config) guardarConfigBascula({ ...b.config, activa: false });
    await b.desconectar();
    return b.estado();
  });
  manejar('pos:bascula:detectar', async () => {
    const estado = await obtenerBascula().detectar({
      progreso: (texto) => mainWindow?.webContents.send('pos:bascula:progreso', texto),
    });
    guardarConfigBascula({ ...estado.config, activa: true });
    return estado;
  });
}

function startServer(envExtra = null) {
  const exe = envExtra ? process.execPath : (process.env.POS_NODE || 'node');
  serverProcess = spawn(exe, [path.join(serverDir, 'src', 'index.js')], {
    cwd: serverDir,
    env: { ...process.env, PORT: String(API_PORT), ...(envExtra || {}) },
    stdio: envExtra ? ['ignore', 'pipe', 'pipe'] : 'inherit',
    windowsHide: true,
  });
  if (envExtra) {
    serverProcess.stdout.on('data', (d) => registroLocal(`api> ${d}`));
    serverProcess.stderr.on('data', (d) => registroLocal(`api! ${d}`));
  }
  serverProcess.on('exit', (code) => {
    console.log(`[POS] backend finalizado (code ${code})`);
  });
}

let archivoRegistroLocal = null;
function registroLocal(texto) {
  const linea = `[${new Date().toISOString()}] ${String(texto).trim()}\n`;
  if (archivoRegistroLocal) fs.appendFile(archivoRegistroLocal, linea, () => {});
  else console.log(linea.trim());
}

// Caja local: PostgreSQL propio + backend propio en este equipo (sin internet, base aparte de la nube).
async function iniciarModoLocal() {
  const dir = path.join(app.getPath('userData'), 'local');
  fs.mkdirSync(dir, { recursive: true });
  archivoRegistroLocal = path.join(dir, 'pos-local.log');
  registroLocal('Iniciando caja local');
  ofrecerRestauracion(dir);
  postgresLocal = new PostgresLocal({ dir, binDir: postgresBinDir, log: registroLocal });
  await postgresLocal.iniciar();
  await prepararBaseLocal(postgresLocal, { serverDir, log: registroLocal });
  // Un backend de una version anterior puede seguir ocupando el puerto: se usa uno libre para no hablarle a ese.
  const puertoApi = await primerPuertoLibre([Number(API_PORT), 4012, 4013, 4014, 4015, 4016, 4017, 4018, 4019, 4020]);
  API_ORIGIN = `http://127.0.0.1:${puertoApi}`;
  startServer({
    DATABASE_URL: postgresLocal.url, JWT_SECRET: postgresLocal.config.jwtSecret, ELECTRON_RUN_AS_NODE: '1', PORT: String(puertoApi),
    MARCA_NOMBRE: MARCA.nombreNegocio,
  });
  programarRespaldos();
}

// Equipo nuevo (o caja reemplazada): si encuentra un respaldo en Documentos o en una USB con
// la carpeta RESPALDO-POS, ofrece continuar con esos datos en vez de arrancar con la base vacia.
function ofrecerRestauracion(dir) {
  if (fs.existsSync(path.join(dir, 'pgdata', 'PG_VERSION'))) return;
  const respaldo = ultimoRespaldo(app.getPath('documents'));
  if (!respaldo) return;
  const respuesta = dialog.showMessageBoxSync({
    type: 'question',
    title: 'POS - Caja local',
    message: 'Se encontro un respaldo de una caja local',
    detail: `Respaldo del ${fechaDeRespaldo(respaldo)}\n${respaldo}\n\n¿Quieres continuar con esos datos (ventas, productos, usuarios) en este equipo?`,
    buttons: ['Si, restaurar el respaldo', 'No, empezar con una base vacia'],
    defaultId: 0,
    cancelId: 1,
    noLink: true,
  });
  if (respuesta !== 0) return;
  restaurarRespaldo(respaldo, dir);
  registroLocal(`Respaldo restaurado desde ${respaldo}`);
}

const MINUTOS_ENTRE_RESPALDOS = 5;
let respaldando = null;
function respaldarAhora() {
  if (!postgresLocal || respaldando) return respaldando || Promise.resolve();
  const pg = require(path.join(serverDir, 'node_modules', 'pg'));
  respaldando = respaldar(postgresLocal, { pg, documentos: app.getPath('documents'), log: registroLocal })
    .catch((err) => registroLocal(`Respaldo fallido: ${err.message}`))
    .finally(() => { respaldando = null; });
  return respaldando;
}

function programarRespaldos() {
  setTimeout(respaldarAhora, 60 * 1000);
  setInterval(respaldarAhora, MINUTOS_ENTRE_RESPALDOS * 60 * 1000);
}

function waitForServer(url, { retries = 60, delay = 500 } = {}) {
  return new Promise((resolve, reject) => {
    const attempt = (left) => {
      const req = http.get(url + '/api/health', (res) => {
        res.resume();
        if (res.statusCode && res.statusCode < 500) return resolve();
        retry(left);
      });
      req.on('error', () => retry(left));
      req.setTimeout(2000, () => {
        req.destroy();
        retry(left);
      });
    };
    const retry = (left) => {
      if (left <= 0) return reject(new Error('El servidor no respondio a tiempo'));
      setTimeout(() => attempt(left - 1), delay);
    };
    attempt(retries);
  });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    show: false,
    title: 'POS',
    icon: path.join(__dirname, 'build', 'icon.ico'),
    backgroundColor: '#141210',
    titleBarStyle: 'hidden',
    titleBarOverlay: {
      color: '#1E1B18',
      symbolColor: '#EDDFCA',
      height: 32,
    },
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  // Las ventanas internas (impresion de tickets con window.open) se abren dentro de la app;
  // solo los enlaces http(s) externos se abren en el navegador del sistema.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    const esInterno = url === 'about:blank' || url.startsWith('about:') || url.startsWith(CLIENT_URL);
    if (esInterno) {
      return { action: 'allow' };
    }
    shell.openExternal(url);
    return { action: 'deny' };
  });

  mainWindow.once('ready-to-show', () => mainWindow.show());
  // La app pide confirmar el cierre si el usuario dejo facturas sin enviar a la DIAN (beforeunload).
  mainWindow.webContents.on('will-prevent-unload', (event) => {
    const respuesta = dialog.showMessageBoxSync(mainWindow, {
      type: 'warning',
      buttons: ['Volver y enviarlas', 'Salir de todas formas'],
      defaultId: 0,
      cancelId: 0,
      title: 'Facturas sin enviar a la DIAN',
      message: 'Tienes facturas electrónicas sin enviar a la DIAN.',
      detail: 'Envíalas desde Facturación o desde Reportes → Historial de facturas y devoluciones antes de salir.',
    });
    if (respuesta === 1) event.preventDefault();
  });
  mainWindow.on('closed', () => { mainWindow = null; });
  mainWindow.loadURL(CLIENT_URL);
}

// Si abren el POS mientras el anterior aun se esta cerrando (respaldo y apagado de la base),
// no hay ventana que mostrar: se reabre solo al terminar de cerrar.
let reabrirAlCerrar = false;
function atenderSegundaApertura() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
    return;
  }
  if (cerrandoLocal) {
    reabrirAlCerrar = true;
    return;
  }
  createWindow();
}

app.whenReady().then(async () => {
  // Un solo POS abierto: un segundo reiniciaria la base local y el servidor que usa el primero.
  if (app.requestSingleInstanceLock?.() === false) {
    app.exit(0);
    return;
  }
  app.on('second-instance', atenderSegundaApertura);
  Menu.setApplicationMenu(null);
  app.setAppUserModelId(MARCA.appUserModelId);
  registrarCanalesCajon();
  registrarCanalesBascula();
  const modo = process.env.POS_MODO
    || leerModo({ userData: app.getPath('userData'), resourcesDir: app.isPackaged ? process.resourcesPath : null });
  let conServidorPropio = !app.isPackaged;
  if (modo !== 'local' && app.isPackaged && !process.env.POS_API_URL) {
    // Edicion generica: cada cliente usa su propio servidor, elegido al instalar.
    const servidor = leerServidorNube({ userData: app.getPath('userData') });
    if (servidor) API_ORIGIN = servidor;
    if (!API_ORIGIN) {
      dialog.showErrorBox('POS', 'No hay un servidor en la nube configurado.\n\nVuelve a instalar el POS y escribe la dirección del servidor, o elige la base de datos LOCAL.');
      app.exit(1);
      return;
    }
  }
  if (modo === 'local') {
    try {
      await iniciarModoLocal();
      conServidorPropio = true;
    } catch (err) {
      registroLocal(err.stack || err.message);
      dialog.showErrorBox('POS - Caja local', `No se pudo iniciar la base de datos local.\n\n${err.message}`);
      app.exit(1);
      return;
    }
  } else if (!app.isPackaged) {
    startServer();
  }
  staticServer = await crearServidorEstatico({
    clientDist,
    apiUrl: `${CLIENT_URL}/api`,
    apiProxyUrl: API_ORIGIN,
    port: CLIENT_PORT,
  });
  if (conServidorPropio) {
    try {
      await waitForServer(API_ORIGIN);
    } catch (err) {
      console.error('[POS]', err.message);
      registroLocal(err.message);
    }
  }
  createWindow();
  reconectarBascula();

  if (app.isPackaged) {
    const { autoUpdater } = require('electron-updater');
    iniciarActualizaciones({ autoUpdater, dialog, getWindow: () => mainWindow, canal: MARCA.canal });
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// Apaga PostgreSQL de forma ordenada antes de salir para no dejar la base a medio escribir.
let cerrandoLocal = false;
app.on('before-quit', (event) => {
  if (!postgresLocal || cerrandoLocal) return;
  event.preventDefault();
  cerrandoLocal = true;
  // Ultimo respaldo antes de apagar (con tope de tiempo para no trabar el cierre).
  Promise.race([respaldarAhora(), new Promise((r) => setTimeout(r, 30000))])
    .then(() => {
      if (serverProcess && !serverProcess.killed) serverProcess.kill();
      return postgresLocal.detener();
    })
    .catch((err) => registroLocal(err.message))
    .finally(() => {
      if (reabrirAlCerrar) app.relaunch();
      app.quit();
    });
});

app.on('quit', () => {
  if (serverProcess && !serverProcess.killed) serverProcess.kill();
  if (staticServer) staticServer.close();
});
