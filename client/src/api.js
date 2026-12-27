// Cliente HTTP minimo para la API POS.
// BASE es relativo por defecto (funciona con el proxy de Vite en dev, o detrás de un
// reverse proxy en producción). Si el frontend corre en un origen distinto al backend
// (ej. la app de escritorio, que sirve cada uno en su propio puerto), se usa la URL
// absoluta inyectada en window.POS_API_URL.
import { imprimirComandas } from './comandas.js';

const BASE = (typeof window !== 'undefined' && window.POS_API_URL) || '/api';

let usuarioSesion = null;
let tenantSesion = null;

// Id del usuario en sesion, para que el backend registre la auditoria
function usuarioIdActual() {
  return usuarioSesion?.id ?? null;
}

// Restaurante (tenant) en sesion: cada request queda asociado a su base de datos
export function tenantActual() {
  return tenantSesion;
}

export function setTenantActual(slugOId) {
  tenantSesion = slugOId || null;
}

export function setUsuarioActual(usuario) {
  usuarioSesion = usuario || null;
  // Sede con base propia (slug sede-421): no usa las impresoras fijas de la principal.
  globalThis.POS_SEDE = String(usuario?.restaurante?.slug || '').startsWith('sede-') ? usuario.restaurante.slug : null;
  globalThis.POS_NOMBRE_SEDE = usuario?.restaurante?.nombre || usuario?.sedeNombre || '';
}

export function limpiarSesionActual() {
  usuarioSesion = null;
  tenantSesion = null;
  globalThis.POS_SEDE = null;
}

async function request(path, options = {}) {
  const uid = usuarioIdActual();
  const tenant = tenantActual();
  const res = await fetch(BASE + path, {
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...(uid != null && { 'x-usuario-id': String(uid) }),
      ...(tenant && { 'x-tenant-id': tenant }),
      ...(path === '/usuarios/login' && { 'x-pos-session': 'cookie' }),
    },
    ...options,
  });
  if (res.status === 401 && !['/usuarios/login', '/usuarios/sesion', '/usuarios/logout'].includes(path)) {
    // Sesion vencida o token invalido: se limpia y se vuelve a pedir login.
    limpiarSesionActual();
    window.location.reload();
    throw new Error('Sesión expirada');
  }
  if (!res.ok) {
    let msg = 'Error en la solicitud';
    let data = null;
    try {
      data = await res.json();
      msg = data.error || msg;
    } catch {
      // respuesta sin cuerpo JSON
    }
    throw Object.assign(new Error(msg), { status: res.status, datos: data });
  }
  if (res.status === 204) return null;
  const datos = await res.json();
  // Comandas de cocina que el servidor deja para que las imprima este dispositivo (red del local).
  if (datos && Array.isArray(datos.comandasImpresion)) {
    const comandas = datos.comandasImpresion;
    delete datos.comandasImpresion;
    const impresion = comandas.length ? imprimirComandas(comandas) : Promise.resolve([]);
    Object.defineProperty(datos, 'impresionComandas', { value: impresion, enumerable: false });
  }
  return datos;
}

export const api = {
  get: (p) => request(p),
  post: (p, body) => request(p, { method: 'POST', body: JSON.stringify(body) }),
  put: (p, body) => request(p, { method: 'PUT', body: JSON.stringify(body) }),
  del: (p) => request(p, { method: 'DELETE' }),
};

export const money = (n) =>
  new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 }).format(n || 0);
