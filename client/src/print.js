// Utilidades compartidas para imprimir tickets/documentos POS en distintos formatos de papel,
// configurables por tipo de documento en Empresa (Parámetros).
import { api } from './api.js';
import { esApk } from './movil.js';
import { mostrarVisorApk } from './visorApk.js';
import { MARCA } from './marca.js';

// mm: ancho del papel. util: ancho que de verdad imprime la cabeza termica (una de 80 mm imprime ~72 mm y una de
// 58 mm ~48 mm); si la tirilla se arma al ancho del papel, el borde derecho se corta (numeros "mochos").
export const FORMATOS_IMPRESION = {
  TICKET_80: { mm: 80, util: 72, label: 'Ticket 80mm (térmica estándar)' },
  TICKET_58: { mm: 58, util: 48, label: 'Ticket 58mm (térmica angosta)' },
  A5: { mm: 148, util: 148, label: 'Media carta A5 (impresora normal)' },
};

let empresaCache = null;
let empresaCargando = null;

// Trae (con cache) los datos de Empresa para saber que formato usar; evita que cada
// pantalla tenga que cargar /empresa solo para esto.
async function obtenerEmpresa() {
  if (empresaCache) return empresaCache;
  if (!empresaCargando) empresaCargando = api.get('/empresa').catch(() => null);
  empresaCache = await empresaCargando;
  return empresaCache;
}

// Si una pantalla ya cargó /empresa, comparte el dato para no repetir la llamada.
export function registrarEmpresa(empresa) {
  if (empresa) empresaCache = empresa;
}

// Logo de las facturas y prefacturas: el subido en Empresa o, si no hay, el de la marca (null en el genérico).
export async function logoImpresion() {
  const empresa = await obtenerEmpresa();
  return empresa?.logo || MARCA.logoRecibo;
}

// Solo el logo subido en Empresa (sin el de la marca por defecto); null si no hay.
export async function logoSubido() {
  const empresa = await obtenerEmpresa();
  return empresa?.logo || null;
}

// Formato de impresión (TICKET_80 por defecto) configurado para un campo de Empresa
// (ej. 'formatoFactura', 'formatoComanda', 'formatoCortesia', 'formatoPrefactura', 'formatoFacturaVenta').
export async function formatoDe(campoEmpresa) {
  const empresa = await obtenerEmpresa();
  const clave = empresa?.[campoEmpresa];
  return FORMATOS_IMPRESION[clave] ? clave : 'TICKET_80';
}

// Bloque CSS de página/ancho según el formato. Las plantillas se diseñan en base a 80mm y se reescalan con `zoom`
// al ancho útil de la impresora, para que nada quede fuera de lo que la cabeza alcanza a imprimir.
export function estiloPagina(formato) {
  const cfg = FORMATOS_IMPRESION[formato] || FORMATOS_IMPRESION.TICKET_80;
  const zoom = cfg.util / FORMATOS_IMPRESION.TICKET_80.mm;
  return `
    @page { size: ${cfg.util}mm auto; margin: 0; }
    * { box-sizing: border-box; }
    html, body { width: 80mm; margin: 0; padding: 0; }
    html { zoom: ${zoom}; }
  `;
}

// Abre una ventana en blanco. Debe llamarse de forma SÍNCRONA (primera línea de la función,
// antes de cualquier await) para que el navegador no bloquee el popup por no venir de un gesto
// del usuario "reciente" — si se abre después de un await, Chrome/Edge lo bloquean en silencio.
export function abrirVentanaVacia(ancho = 380, alto = 640) {
  if (esApk()) return crearVentanaApk();
  const impresora = impresoraEquipo();
  if (impresora) return crearVentanaEscritorio(impresora);
  return window.open('', '_blank', `width=${ancho},height=${alto}`);
}

// --- Impresora USB del equipo (app de escritorio) ---
// Cada computador guarda la suya; con una elegida, las tirillas salen directo sin el dialogo de Windows.
const CLAVE_IMPRESORA_EQUIPO = 'pos.impresoraEquipo';
export const puedeElegirImpresoraEquipo = () => typeof window !== 'undefined' && Boolean(window.posDesktop?.impresion);
export function impresoraEquipo() {
  if (!puedeElegirImpresoraEquipo()) return '';
  try { return localStorage.getItem(CLAVE_IMPRESORA_EQUIPO) || ''; } catch { return ''; }
}
export function guardarImpresoraEquipo(nombre) {
  try {
    if (nombre) localStorage.setItem(CLAVE_IMPRESORA_EQUIPO, nombre);
    else localStorage.removeItem(CLAVE_IMPRESORA_EQUIPO);
  } catch { /* sin almacenamiento: queda el dialogo de impresion */ }
}
export const listarImpresorasEquipo = () => (puedeElegirImpresoraEquipo() ? window.posDesktop.impresion.listar() : Promise.resolve([]));

function crearVentanaEscritorio(impresora) {
  let html = '';
  return {
    esEscritorio: true,
    document: { write: (texto) => { html += texto; }, close() {}, images: [] },
    focus() {},
    close() {},
    print() {},
    addEventListener() {},
    imprimir: () => window.posDesktop.impresion.imprimirHtml(html, impresora).catch((error) => {
      // Si la impresora no responde, se abre el dialogo de Windows para no perder la tirilla.
      window.alert(`${error.message}\n\nSe abrirá el diálogo de impresión para elegir otra impresora.`);
      const ventana = window.open('', '_blank', 'width=380,height=640');
      if (ventana) imprimirEnVentana(ventana, html);
    }),
  };
}

// En la APK no hay ventanas emergentes: este objeto imita la parte de `window` que usan las
// pantallas (document.write/close/focus) y al escribir muestra la tirilla en el visor propio.
function crearVentanaApk() {
  let html = '';
  return {
    esVisorApk: true,
    document: { write: (texto) => { html += texto; }, close() {}, images: [] },
    focus() {},
    close() {},
    print() {},
    addEventListener() {},
    mostrar: (opciones) => mostrarVisorApk(html, opciones),
  };
}

// Escribe el HTML en una ventana ya abierta y la cierra al terminar o cancelar el diálogo de impresión.
// opciones.repartir (solo APK): reparte la tirilla entre las impresoras del local, ver mostrarVisorApk.
export function escribirEImprimir(win, html, opciones = {}) {
  if (!win) return;
  if (win.esVisorApk) {
    win.document.write(html);
    win.mostrar(opciones);
    return;
  }
  if (win.esEscritorio) {
    win.document.write(html);
    win.imprimir();
    return;
  }
  imprimirEnVentana(win, html);
}

function imprimirEnVentana(win, html) {
  win.document.write(html);
  win.document.close();
  win.focus();
  let yaImprimio = false;
  const imprimirAhora = () => {
    if (yaImprimio) return;
    yaImprimio = true;
    win.addEventListener('afterprint', () => {
      win.setTimeout(() => win.close(), 250);
    }, { once: true });
    try {
      win.print();
    } catch {
      win.close();
    }
  };
  const imprimirCuandoListo = () => {
    const imgs = Array.from(win.document.images || []);
    const pendientes = imgs.filter((img) => !img.complete);
    if (pendientes.length === 0) return imprimirAhora();
    let restantes = pendientes.length;
    const seguir = () => { restantes -= 1; if (restantes <= 0) imprimirAhora(); };
    pendientes.forEach((img) => { img.addEventListener('load', seguir); img.addEventListener('error', seguir); });
    setTimeout(imprimirAhora, 2000); // respaldo si alguna imagen nunca carga
  };
  win.onload = imprimirCuandoListo;
  setTimeout(imprimirCuandoListo, 300);
}

// Atajo para cuando no hay ningun await previo (no hay riesgo de bloqueo de popup).
export function imprimirHtml(html) {
  escribirEImprimir(abrirVentanaVacia(), html);
}
