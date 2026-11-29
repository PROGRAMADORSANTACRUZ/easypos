// Arma el instalador de la edicion generica del POS (sin marca Santacruz):
// frontend con VITE_MARCA=generico, arte del instalador sin logos de Santacruz, otro appId/carpeta de datos
// y su propio canal de actualizaciones (generico.yml). Uso: npm run dist:generico [-- --version 1.2.3]
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const desktop = __dirname;
const cliente = path.join(desktop, '..', 'client');
const recursos = path.join(desktop, 'build-generico');
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const arg = (nombre) => {
  const i = process.argv.indexOf(nombre);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const version = arg('--version');
const correr = (exe, args, opciones = {}) => execFileSync(exe, args, { stdio: 'inherit', shell: exe === npm, ...opciones });

const MARCA_EDICION = {
  edicion: 'generico',
  nombre: 'POS',
  nombreNegocio: 'POS',
  appUserModelId: 'com.pos.generico',
  // Sin servidor por defecto: cada cliente escribe el suyo al instalar (modo Nube).
  apiUrl: '',
  canal: 'generico',
};

async function main() {
  fs.mkdirSync(recursos, { recursive: true });
  correr('powershell.exe', [
    '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(desktop, 'build-branding.ps1'),
    '-Logo', path.join(cliente, 'public-generico', 'logo-claro.png'),
    '-Icono', path.join(cliente, 'public-generico', 'logo-icono.png'),
    '-Salida', recursos,
    '-Pie', 'PUNTO DE VENTA',
  ]);
  fs.writeFileSync(path.join(recursos, 'marca.nsh'),
    '; Textos del instalador de la edicion generica.\r\n!define MARCA_TEXTO "POS"\r\n!define MARCA_PIE "PUNTO DE VENTA"\r\n!define POS_GENERICO\r\n');

  correr(npm, ['--prefix', cliente, 'run', 'build', '--', '--outDir', 'dist-generico'], { env: { ...process.env, VITE_MARCA: 'generico' } });
  const web = path.join(desktop, 'web');
  fs.rmSync(web, { recursive: true, force: true });
  fs.cpSync(path.join(cliente, 'dist-generico'), web, { recursive: true });
  correr(process.execPath, [path.join(desktop, 'preparar-servidor.js')]);

  const archivoMarca = path.join(desktop, 'marca-edicion.json');
  fs.writeFileSync(archivoMarca, JSON.stringify(MARCA_EDICION, null, 2));
  try {
    const base = JSON.parse(fs.readFileSync(path.join(desktop, 'package.json'), 'utf8')).build;
    const icono = 'build-generico/icon.ico';
    const config = {
      ...base,
      appId: 'com.pos.generico',
      productName: 'POS',
      // Otra carpeta de datos (%APPDATA%\pos-generico) para no mezclarse con una instalacion de Santacruz.
      extraMetadata: { name: 'pos-generico', ...(version && { version }) },
      directories: { output: 'release-generico', buildResources: 'build-generico' },
      files: [
        ...base.files.filter((archivo) => archivo !== 'build/icon.ico'),
        { from: 'build-generico', to: 'build', filter: ['icon.ico'] },
      ],
      win: { ...base.win, icon: icono },
      nsis: {
        ...base.nsis,
        installerIcon: icono,
        uninstallerIcon: icono,
        installerHeader: 'build-generico/header.bmp',
        installerSidebar: 'build-generico/sidebar.bmp',
        uninstallerSidebar: 'build-generico/sidebar.bmp',
      },
      artifactName: 'POS-Instalador-${version}.${ext}',
    };
    // Por CLI (el mismo camino que la edicion Santacruz) con la config de esta edicion en un archivo temporal.
    const archivoConfig = path.join(desktop, 'electron-builder.generico.json');
    fs.writeFileSync(archivoConfig, JSON.stringify(config, null, 2));
    try {
      correr(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['electron-builder', '--win', '--config', archivoConfig, '--publish', 'never'], { cwd: desktop, shell: true });
    } finally {
      fs.rmSync(archivoConfig, { force: true });
    }
    // La app generica busca generico.yml (autoUpdater.channel): asi no toma las versiones de Santacruz.
    const salida = path.join(desktop, 'release-generico');
    fs.renameSync(path.join(salida, 'latest.yml'), path.join(salida, 'generico.yml'));
  } finally {
    fs.rmSync(archivoMarca, { force: true });
  }
  console.log('Instalador generico listo en desktop/release-generico');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
