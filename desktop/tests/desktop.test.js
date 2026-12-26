const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const { crearServidorEstatico } = require('../static-server.js');

test('installer goes directly to progress for all users and has a white launch label', () => {
  const desktopDir = path.resolve(__dirname, '..');
  const { build } = JSON.parse(fs.readFileSync(path.join(desktopDir, 'package.json'), 'utf8'));
  const installer = fs.readFileSync(path.join(desktopDir, 'build', 'installer.nsh'), 'utf8');
  assert.equal(build.nsis.perMachine, true);
  assert.equal(build.nsis.oneClick, false);
  assert.notEqual(build.nsis.allowToChangeInstallationDirectory, true);
  assert.doesNotMatch(installer, /MUI_PAGE_WELCOME|MUI_PAGE_DIRECTORY|PAGE_INSTALL_MODE/);
  assert.match(installer, /!define MUI_PAGE_CUSTOMFUNCTION_SHOW PosFinishShow/);
  assert.match(installer, /SetCtlColors \$mui\.FinishPage\.Run FFFFFF 1E1B18/);
  assert.match(installer, /StdUtils\.ExecShellAsUser/);
});

test('installer uses native DPI rendering and high-resolution artwork', () => {
  const buildDir = path.resolve(__dirname, '..', 'build');
  const installer = fs.readFileSync(path.join(buildDir, 'installer.nsh'), 'utf8');
  assert.match(installer, /^ManifestDPIAware true$/m);
  for (const [file, width, height] of [['sidebar.bmp', 656, 1256], ['header.bmp', 600, 228]]) {
    const bitmap = fs.readFileSync(path.join(buildDir, file));
    assert.equal(bitmap.toString('ascii', 0, 2), 'BM');
    assert.equal(bitmap.readInt32LE(18), width, `${file} width`);
    assert.equal(bitmap.readInt32LE(22), height, `${file} height`);
  }
});

test('preload exposes only the app version, network/USB printing, cash drawer and scale bridges', async () => {
  const calls = [];
  const oyentes = new Map();
  let exposedName;
  let exposedApi;
  const context = {
    require: (name) => {
      assert.equal(name, 'electron');
      return {
        contextBridge: { exposeInMainWorld: (key, api) => { exposedName = key; exposedApi = api; } },
        ipcRenderer: {
          invoke: (...args) => { calls.push(args); return Promise.resolve(args[0]); },
          on: (canal, fn) => oyentes.set(canal, fn),
          removeListener: (canal, fn) => { if (oyentes.get(canal) === fn) oyentes.delete(canal); },
        },
      };
    },
  };
  vm.runInNewContext(fs.readFileSync(path.resolve(__dirname, '..', 'preload.js'), 'utf8'), context);

  assert.equal(exposedName, 'posDesktop');
  assert.deepEqual(Object.keys(exposedApi), ['appVersion', 'imprimirRed', 'impresion', 'cashDrawer', 'bascula']);
  await exposedApi.appVersion();
  await exposedApi.imprimirRed({ ip: '192.168.0.95', puerto: 9100, datos: 'eA==' });
  await exposedApi.impresion.imprimirHtml('<p>factura</p>', 'POS-80');
  await exposedApi.cashDrawer.listPrinters();
  await exposedApi.cashDrawer.open({ printerName: 'Thermal' });
  await exposedApi.bascula.conectar({ path: 'COM3' });
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [
    ['pos:app-version'],
    ['pos:imprimir-red', { ip: '192.168.0.95', puerto: 9100, datos: 'eA==' }],
    ['pos:imprimir-html', { html: '<p>factura</p>', impresora: 'POS-80' }],
    ['pos:cash-drawer:list-printers'],
    ['pos:cash-drawer:open', { printerName: 'Thermal' }],
    ['pos:bascula:conectar', { path: 'COM3' }],
  ]);
  // El renderer recibe solo el dato, nunca el evento IPC, y puede cancelar la suscripcion
  const pesos = [];
  const cancelar = exposedApi.bascula.onPeso((lectura) => pesos.push(lectura));
  oyentes.get('pos:bascula:peso')({ sender: 'ipc' }, { kg: 1.5 });
  assert.deepEqual(pesos, [{ kg: 1.5 }]);
  cancelar();
  assert.equal(oyentes.has('pos:bascula:peso'), false);
});

test('network printing only reaches private LAN printers and sends the raw ticket', async () => {
  const { enviarComandaRed, esIpPrivada } = require('../impresora-red.js');
  for (const ip of ['192.168.0.95', '10.0.0.5', '172.16.1.1', '172.31.255.254']) assert.equal(esIpPrivada(ip), true, ip);
  for (const ip of ['8.8.8.8', '172.32.0.1', '192.169.0.1', '127.0.0.1', '192.168.0.256', 'impresora', '']) assert.equal(esIpPrivada(ip), false, ip);

  const enviado = [];
  const socketFalso = (falla) => () => {
    const handlers = {};
    return {
      setTimeout() {},
      once(evento, fn) { handlers[evento] = fn; },
      connect(puerto, ip, alConectar) {
        enviado.push(`${ip}:${puerto}`);
        if (falla) setImmediate(() => handlers.error(new Error('ECONNREFUSED')));
        else setImmediate(alConectar);
      },
      end(datos, fin) { enviado.push(datos.toString('binary')); setImmediate(fin); },
      destroy() {},
    };
  };
  const datos = Buffer.from('\x1b@HOLA', 'binary').toString('base64');
  assert.deepEqual(await enviarComandaRed({ ip: '192.168.0.95', puerto: 9100, datos }, { crearSocket: socketFalso(false) }), { ok: true });
  assert.deepEqual(enviado, ['192.168.0.95:9100', '\x1b@HOLA']);
  await assert.rejects(enviarComandaRed({ ip: '192.168.0.95', datos }, { crearSocket: socketFalso(true) }), /No se pudo conectar con la impresora 192\.168\.0\.95:9100/);
  await assert.rejects(enviarComandaRed({ ip: '8.8.8.8', datos }), /red local/);
  await assert.rejects(enviarComandaRed({ ip: '192.168.0.95', puerto: 70000, datos }), /Puerto/);
  await assert.rejects(enviarComandaRed({ ip: '192.168.0.95', datos: '' }), /vacía/);
});

test('packaged window has only native overlay controls and the POS icon', async () => {
  let ready;
  let windowOptions;
  let applicationMenu;
  let appId;
  let serverOptions;
  let updateChecks = 0;
  const appHandlers = {};
  const ventanas = [];
  const app = {
    isPackaged: true,
    getPath: () => os.tmpdir(),
    whenReady: () => ({ then: (callback) => { ready = callback; } }),
    on: (evento, fn) => { appHandlers[evento] = fn; },
    setAppUserModelId: (value) => { appId = value; },
  };
  class BrowserWindow {
    constructor(options) {
      windowOptions = options;
      this.webContents = { setWindowOpenHandler: () => {}, on: () => {} };
      this.destruida = false;
      this.oyentes = {};
      ventanas.push(this);
    }
    once() {}
    on(evento, fn) { this.oyentes[evento] = fn; }
    isDestroyed() { return this.destruida; }
    isMinimized() {
      if (this.destruida) throw new TypeError('Object has been destroyed');
      return false;
    }
    restore() {}
    show() {}
    focus() {}
    loadURL() {}
  }
  const desktopDir = path.resolve(__dirname, '..');
  const context = {
    __dirname: desktopDir,
    process: { env: {}, platform: 'win32', resourcesPath: path.join(desktopDir, 'resources') },
    console,
    require: (name) => {
      if (name === 'electron') {
        return {
          app,
          BrowserWindow,
          Menu: { setApplicationMenu: (menu) => { applicationMenu = menu; } },
          ipcMain: { handle() {} },
        };
      }
      if (name === './modoLocal.js') return { leerModo: () => 'nube', leerServidorNube: () => '' };
      if (name === './marca.js') return require('../marca.js');
      if (name === './static-server.js') {
        return { crearServidorEstatico: async (options) => { serverOptions = options; return { close() {} }; } };
      }
      if (name === './cash-drawer.js') return { enviarPulsoCajon: async () => {} };
      if (name === './impresora-red.js') return { enviarComandaRed: async () => ({ ok: true }) };
      if (name === './bascula.js') return require('../bascula.js');
      if (name === './updater.js') return require('../updater.js');
      if (name === 'electron-updater') {
        return { autoUpdater: { on() {}, checkForUpdates: async () => { updateChecks += 1; } } };
      }
      if (name === 'node:child_process') {
        return { spawn: () => { throw new Error('Packaged app must not launch a local backend'); } };
      }
      return require(name);
    },
  };
  vm.runInNewContext(fs.readFileSync(path.join(desktopDir, 'main.js'), 'utf8'), context);
  await ready();
  assert.equal(applicationMenu, null);
  assert.equal(appId, 'com.gruposantacruz.pos');
  assert.equal(windowOptions.titleBarStyle, 'hidden');
  assert.equal(windowOptions.titleBarOverlay.height, 32);
  assert.equal(windowOptions.titleBarOverlay.color, '#1E1B18');
  assert.equal(windowOptions.icon, path.join(desktopDir, 'build', 'icon.ico'));
  assert.equal(windowOptions.webPreferences.nodeIntegration, false);
  assert.equal(windowOptions.webPreferences.contextIsolation, true);
  assert.equal(windowOptions.webPreferences.preload, path.join(desktopDir, 'preload.js'));
  assert.equal(serverOptions.clientDist, path.join(desktopDir, 'web'));
  assert.equal(updateChecks, 1);

  // Reabrir el POS con la ventana ya destruida no debe romper: abre una ventana nueva.
  ventanas[0].destruida = true;
  assert.doesNotThrow(() => appHandlers['second-instance']());
  assert.equal(ventanas.length, 2);
  ventanas[1].oyentes.closed();
  assert.doesNotThrow(() => appHandlers['second-instance']());
  assert.equal(ventanas.length, 3);
});

test('updater checks on start and offers to restart once the update is downloaded', async () => {
  const { iniciarActualizaciones } = require('../updater.js');
  const handlers = {};
  const installs = [];
  let checks = 0;
  const autoUpdater = {
    on: (event, handler) => { handlers[event] = handler; },
    checkForUpdates: async () => { checks += 1; },
    quitAndInstall: (...args) => installs.push(args),
  };
  const answers = [0, 1];
  const dialog = { showMessageBox: async () => ({ response: answers.shift() }) };
  iniciarActualizaciones({ autoUpdater, dialog, getWindow: () => null, log: { error() {} } });
  assert.equal(checks, 1);
  assert.equal(autoUpdater.autoInstallOnAppQuit, true);

  await handlers['update-downloaded']({ version: '1.0.2' });
  assert.deepEqual(installs, [[true, true]]);
  await handlers['update-downloaded']({ version: '1.0.2' });
  assert.equal(installs.length, 1);
});

test('release config publishes installers to GitHub for the updater', () => {
  const { build } = JSON.parse(fs.readFileSync(path.resolve(__dirname, '..', 'package.json'), 'utf8'));
  assert.deepEqual(build.publish.map(({ provider, owner, repo }) => ({ provider, owner, repo })), [
    { provider: 'github', owner: 'PROGRAMADORSANTACRUZ', repo: 'easypos' },
  ]);
  assert.ok(build.files.includes('updater.js'));
});

test('el modo elegido al instalar gana en cada reinstalacion y las actualizaciones lo conservan', (t) => {
  const { leerModo, leerServidorNube, ARCHIVO_INSTALADOR } = require('../modoLocal.js');
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-modo-'));
  t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
  const userData = path.join(raiz, 'userData');
  const resourcesDir = path.join(raiz, 'resources');
  fs.mkdirSync(resourcesDir);
  const instalador = path.join(resourcesDir, ARCHIVO_INSTALADOR);

  assert.equal(leerModo({ userData, resourcesDir }), 'nube');

  fs.writeFileSync(instalador, 'local');
  assert.equal(leerModo({ userData, resourcesDir }), 'local');

  // Actualizacion automatica: reemplaza los recursos sin archivo del instalador.
  fs.rmSync(instalador);
  assert.equal(leerModo({ userData, resourcesDir }), 'local');

  // Reinstalacion eligiendo la nube.
  fs.writeFileSync(instalador, 'nube');
  fs.utimesSync(instalador, new Date(), new Date(Date.now() + 5000));
  assert.equal(leerModo({ userData, resourcesDir }), 'nube');
  assert.equal(leerServidorNube({ userData }), '');

  // Edicion generica: la segunda linea trae el servidor del cliente.
  fs.writeFileSync(instalador, 'nube\r\npos.miempresa.com/');
  fs.utimesSync(instalador, new Date(), new Date(Date.now() + 10000));
  assert.equal(leerModo({ userData, resourcesDir }), 'nube');
  assert.equal(leerServidorNube({ userData }), 'https://pos.miempresa.com');
});

test('la edicion generica lee su propio canal de actualizaciones', () => {
  const { iniciarActualizaciones } = require('../updater.js');
  const autoUpdater = { on() {}, checkForUpdates: async () => {} };
  iniciarActualizaciones({ autoUpdater, dialog: {}, getWindow: () => null, log: { error() {} }, canal: 'generico' });
  assert.equal(autoUpdater.channel, 'generico');
  assert.equal(autoUpdater.allowDowngrade, false);
  const santacruz = { on() {}, checkForUpdates: async () => {} };
  iniciarActualizaciones({ autoUpdater: santacruz, dialog: {}, getWindow: () => null, log: { error() {} } });
  assert.equal(santacruz.channel, undefined);
});

test('local desktop routes API through the window origin to preserve session cookies', async () => {
  let ready;
  let serverOptions;
  let windowUrl;
  const app = {
    isPackaged: false,
    getPath: () => os.tmpdir(),
    whenReady: () => ({ then: (callback) => { ready = callback; } }),
    on: () => {},
    setAppUserModelId: () => {},
  };
  class BrowserWindow {
    constructor() {
      this.webContents = { setWindowOpenHandler: () => {}, on: () => {} };
    }
    once() {}
    on() {}
    loadURL(url) { windowUrl = url; }
  }
  const context = {
    __dirname: path.resolve(__dirname, '..'),
    process: { env: { PORT: '4010', CLIENT_PORT: '4011' }, platform: 'win32' },
    console,
    require: (name) => {
      if (name === 'electron') return {
        app,
        BrowserWindow,
        Menu: { setApplicationMenu: () => {} },
        ipcMain: { handle() {} },
      };
      if (name === './modoLocal.js') return { leerModo: () => 'nube', leerServidorNube: () => '' };
      if (name === './marca.js') return require('../marca.js');
      if (name === './static-server.js') {
        return { crearServidorEstatico: async (options) => { serverOptions = options; return { close() {} }; } };
      }
      if (name === './cash-drawer.js') return { enviarPulsoCajon: async () => {} };
      if (name === './impresora-red.js') return { enviarComandaRed: async () => ({ ok: true }) };
      if (name === './bascula.js') return require('../bascula.js');
      if (name === './updater.js') return require('../updater.js');
      if (name === 'node:child_process') return { spawn: () => ({ on() {} }) };
      if (name === 'node:http') {
        return {
          get: (_url, callback) => {
            const request = { on() {}, setTimeout() {} };
            queueMicrotask(() => callback({ statusCode: 200, resume() {} }));
            return request;
          },
        };
      }
      return require(name);
    },
  };
  vm.runInNewContext(fs.readFileSync(path.resolve(__dirname, '..', 'main.js'), 'utf8'), context);
  await ready();
  assert.equal(serverOptions.apiUrl, `${windowUrl}/api`);
  assert.equal(serverOptions.apiProxyUrl, 'http://localhost:4010');
});

test('desktop shell injection preserves frontend routing and API cookie proxy', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-desktop-'));
  fs.writeFileSync(path.join(directory, 'index.html'), '<html><head></head><body>POS</body></html>');
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const upstream = http.createServer((req, res) => {
    res.setHeader('Set-Cookie', 'session=test; HttpOnly; SameSite=Lax');
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ url: req.url, cookie: req.headers.cookie }));
  });
  await new Promise((resolve) => upstream.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => upstream.close(resolve)));
  const server = await crearServidorEstatico({
    clientDist: directory,
    apiUrl: '/api',
    apiProxyUrl: `http://127.0.0.1:${upstream.address().port}`,
    port: 0,
  });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const page = await fetch(`${base}/mesas`);
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /window.POS_DESKTOP = true/);
  assert.match(html, /classList.add\('desktop-app'\)/);
  assert.match(html, /window.POS_API_URL = "\/api"/);
  const api = await fetch(`${base}/api/health?desktop=1`, { headers: { cookie: 'session=current' } });
  assert.equal(api.status, 200);
  assert.match(api.headers.get('set-cookie'), /session=test; HttpOnly/);
  assert.deepEqual(await api.json(), { url: '/api/health?desktop=1', cookie: 'session=current' });
});
