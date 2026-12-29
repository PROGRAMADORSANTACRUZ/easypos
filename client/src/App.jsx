import { createContext, useContext, useState, useCallback, useEffect, useRef, Fragment } from 'react';
import { Routes, Route, NavLink, Navigate, useNavigate, useLocation } from 'react-router-dom';
import Mesas from './pages/Mesas.jsx';
import Reservas from './pages/Reservas.jsx';
import Cocina from './pages/Cocina.jsx';
import Pedidos from './pages/Pedidos.jsx';
import Repartidor from './pages/Repartidor.jsx';
import TomarPedido from './pages/TomarPedido.jsx';
import Inventario from './pages/Inventario.jsx';
import Bajas from './pages/Bajas.jsx';
import Ensamble from './pages/Ensamble.jsx';
import Bodegas from './pages/Bodegas.jsx';
import Movimientos from './pages/Movimientos.jsx';
import Caja from './pages/Caja.jsx';
import Resoluciones from './pages/Resoluciones.jsx';
import NotasCredito from './pages/NotasCredito.jsx';
import Devoluciones from './pages/Devoluciones.jsx';
import NotasDebito from './pages/NotasDebito.jsx';
import Retenciones from './pages/Retenciones.jsx';
import Compras from './pages/Compras.jsx';
import Proveedores from './pages/Proveedores.jsx';
import Empresa from './pages/Empresa.jsx';
import AsignacionCajas from './pages/AsignacionCajas.jsx';
import TiposDocumento from './pages/TiposDocumento.jsx';
import Categorias from './pages/Categorias.jsx';
import MediosPago from './pages/MediosPago.jsx';
import Restaurantes from './pages/Restaurantes.jsx';
import ListasPrecios from './pages/ListasPrecios.jsx';
import Promociones from './pages/Promociones.jsx';
import PlanosSiesa from './pages/PlanosSiesa.jsx';
import { MARCA } from './marca.js';
import CrudPage from './components/CrudPage.jsx';
import { CENTROS_OPERACIONES_CFG, COMPANIAS_CFG, CRUD_ENTIDADES } from './crudConfig.js';
import Productos from './pages/Productos.jsx';
import Kits from './pages/Kits.jsx';
import CosteoPlatos from './pages/CosteoPlatos.jsx';
import Facturas from './pages/Facturas.jsx';
import Cortesias from './pages/Cortesias.jsx';
import Cuentas from './pages/Cuentas.jsx';
import Usuarios from './pages/Usuarios.jsx';
import Roles from './pages/Roles.jsx';
import Auditoria from './pages/Auditoria.jsx';
import Reportes from './pages/Reportes.jsx';
import Dashboard from './pages/Dashboard.jsx';
import PyG from './pages/PyG.jsx';
import Clientes from './pages/Clientes.jsx';
import Login from './pages/Login.jsx';
import SolicitudesMesa00 from './pages/SolicitudesMesa00.jsx';
import { Icon } from './icons.jsx';
import { LoadingState, Logo } from './components/ui/index.jsx';
import ActualizadorApk from './components/ActualizadorApk.jsx';
import AlertaPlatoListo from './components/AlertaPlatoListo.jsx';
import { api, limpiarSesionActual, setTenantActual, setUsuarioActual } from './api.js';

const ToastCtx = createContext(() => {});
export const useToast = () => useContext(ToastCtx);

const AuthCtx = createContext(null);
export const useAuth = () => useContext(AuthCtx);

// TEMPORAL: bypass de login para previsualizar el diseño sin base de datos.
// Poner en false (o borrar) para restaurar el login normal.
export const DEV_BYPASS = false;
const DEV_USER = { id: 0, nombre: 'Vista previa', roles: ['Dev'], permisos: [], __dev: true };

const sonarSolicitud = (contexto) => {
  if (!contexto || contexto.state !== 'running') return;
  const ahora = contexto.currentTime;
  const oscilador = contexto.createOscillator();
  const volumen = contexto.createGain();
  oscilador.type = 'sine';
  oscilador.frequency.setValueAtTime(880, ahora);
  oscilador.frequency.setValueAtTime(660, ahora + 0.16);
  volumen.gain.setValueAtTime(0.0001, ahora);
  volumen.gain.exponentialRampToValueAtTime(0.18, ahora + 0.02);
  volumen.gain.exponentialRampToValueAtTime(0.0001, ahora + 0.38);
  oscilador.connect(volumen);
  volumen.connect(contexto.destination);
  oscilador.start(ahora);
  oscilador.stop(ahora + 0.4);
};

const GRUPO_POR_MODULO = {
  mesas: 'ventas', cocina: 'ventas', factura_venta: 'ventas', cortesias: 'ventas', pedidos: 'ventas',
  domicilios: 'ventas', repartidor: 'ventas',
  cuentas: 'ventas', clientes: 'ventas', caja: 'ventas',
  productos: 'inventario', inventario: 'inventario', costeo: 'inventario', bodegas: 'inventario', movimientos: 'inventario', compras: 'inventario', proveedores: 'inventario',
  facturas: 'dian', resoluciones: 'dian', notas_credito: 'dian', notas_debito: 'dian', retenciones: 'dian', eventos_dian: 'dian', logs_integraciones: 'dian',
  empresa: 'parametros', companias: 'parametros', centros_operaciones: 'parametros', asignacion_cajas: 'parametros', tipos_documentos: 'parametros',
  reportes: 'reportes', dashboard: 'reportes',
  sucursales: 'maestros', listas_precios: 'maestros', promociones: 'maestros', comisiones: 'maestros', remisiones: 'maestros', metodos_pago: 'maestros', pagos: 'maestros', terceros: 'maestros', centros_costo: 'maestros', cuentas_contables: 'maestros', impuestos: 'maestros', unidades_medida: 'maestros',
  usuarios: 'admin', roles: 'admin', auditoria: 'admin', permisos: 'admin', restaurantes: 'plataforma',
};

const moduloHabilitado = (user, grupo) => (
  user?.__dev === true || grupo === 'plataforma' || !Array.isArray(user?.restaurante?.modulos) || user.restaurante.modulos.includes(grupo)
);

// Devuelve true si el usuario tiene el permiso indicado (ej: 'facturas.ver')
const puede = (user, codigo) => {
  if (codigo === 'restaurantes.ver') return user?.__dev === true || (user?.permisos || []).includes('empresa.ver');
  if (user?.__dev === true || !(user?.permisos || []).includes(codigo)) return user?.__dev === true;
  const grupo = GRUPO_POR_MODULO[codigo.split('.')[0]];
  return !grupo || moduloHabilitado(user, grupo);
};

// El P&G tiene nomina y gastos: solo administradores.
const puedeVerPyG = (user) => (user?.__dev === true || (user?.roles || []).includes('ADMIN')) && moduloHabilitado(user, 'reportes');

// Primera ruta permitida, usada como destino tras login y como "/"
const ORDEN_INICIO = [
  ['domicilios.ver', '/pedidos'], ['repartidor.ver', '/repartidor'], ['mesas.ver', '/mesas'], ['cocina.ver', '/cocina'], ['facturas.ver', '/facturas'], ['factura_venta.ver', '/cotizaciones'],
  ['cuentas.ver', '/cuentas'], ['productos.ver', '/productos'], ['inventario.ver', '/inventario'],
  ['bodegas.ver', '/bodegas'], ['movimientos.ver', '/movimientos'], ['caja.ver', '/caja'], ['resoluciones.ver', '/resoluciones'], ['notas_credito.ver', '/notas-credito'], ['notas_debito.ver', '/notas-debito'], ['retenciones.ver', '/retenciones'], ['compras.ver', '/compras'], ['proveedores.ver', '/proveedores'], ['clientes.ver', '/clientes'], ['reportes.ver', '/reportes'], ['usuarios.ver', '/usuarios'],
  ['roles.ver', '/roles'], ['auditoria.ver', '/auditoria'],
];
const rutaInicial = (user) => {
  if (puede(user, 'dashboard.ver')) return '/dashboard';
  if (user?.roles?.includes('MESERO') && puede(user, 'mesas.ver')) return '/mesas';
  // El primer paso de un cajero es abrir la caja: si puede abrirla, aterriza en Caja.
  if (puede(user, 'caja.abrir')) return '/caja';
  return (ORDEN_INICIO.find(([p]) => puede(user, p)) || [null, '/pedidos'])[1];
};

// Sub-reportes que se despliegan en cascada bajo "Reportes"
const REPORTES_NAV = [
  { id: 'totales', nombre: 'Ventas totales' },
  { id: 'dia', nombre: 'Ventas netas por día' },
  { id: 'semana', nombre: 'Ventas netas por semana' },
  { id: 'mes', nombre: 'Ventas netas por mes' },
  { id: 'prod-dia', nombre: 'Ventas por producto por día' },
  { id: 'prod-semana', nombre: 'Ventas por producto por semana' },
  { id: 'prod-mes', nombre: 'Ventas por producto por mes' },
  { id: 'categoria', nombre: 'Ventas por categoría' },
  { id: 'mesera', nombre: 'Ventas por mesera' },
  { id: 'mesa', nombre: 'Ventas por mesa' },
  { id: 'mesa-dia', nombre: 'Ventas por mesa diaria' },
  { id: 'formapago', nombre: 'Ventas por forma de pago' },
  { id: 'facturas', nombre: 'Detalle de facturas' },
  { id: 'historial-facturas', nombre: 'Historial de facturas y devoluciones' },
  { id: 'resumen-facturas-notas', nombre: 'Resumen de facturas y notas' },
  { id: 'revision-diaria-pdv', nombre: 'Revisión diaria PDV' },
  { id: 'movimientos-caja', nombre: 'Movimientos de caja' },
  { id: 'recogidas-caja', nombre: 'Recogidas de caja (parciales y cierre)' },
  { id: 'documentos-caja', nombre: 'Movimiento de documentos de caja' },
  { id: 'gastos', nombre: 'Gastos de insumos (por producto)' },
  { id: 'insumos', nombre: 'Consumo de insumos' },
  { id: 'pedidos-mesa', nombre: 'Pedidos por mesa' },
  { id: 'historial-pedidos', nombre: 'Historial de pedidos' },
  { id: 'cocina', nombre: 'Preparación de cocina' },
  { id: 'prefacturas', nombre: 'Prefacturas impresas (trazabilidad)' },
];

// Módulos agrupados por categoría para un navbar compacto tipo acordeón
export const NAV_GRUPOS = [
  {
    id: 'ventas', label: 'Ventas', icon: 'facturas',
    items: [
      { permiso: 'mesas.ver', ruta: '/mesas', label: 'Mesas', icon: 'mesas' },
      { permiso: 'mesas.ver', ruta: '/reservas', label: 'Reservas', icon: 'auditoria' },
      { permiso: 'cocina.ver', ruta: '/cocina', label: 'Cocina', icon: 'cocina' },
      { permiso: 'facturas.ver', ruta: '/facturas', label: 'Facturas', icon: 'facturas' },
      { permiso: 'factura_venta.ver', ruta: '/cotizaciones', label: 'Factura de venta', icon: 'facturas' },
      { permiso: 'devoluciones.ver', ruta: '/devoluciones', label: 'Devoluciones', icon: 'notas_credito' },
      { permiso: 'cortesias.ver', ruta: '/cortesias', label: 'Cortesías', icon: 'cortesias' },
      { permiso: 'domicilios.ver', ruta: '/pedidos', label: 'Domicilios', icon: 'pedidos' },
      { permiso: 'repartidor.ver', ruta: '/repartidor', label: 'Repartidor / Entregas', icon: 'remisiones' },
      { permiso: 'cuentas.ver', ruta: '/cuentas', label: 'Cuentas por cobrar', icon: 'cuentas' },
      { permiso: 'clientes.ver', ruta: '/clientes', label: 'Clientes', icon: 'clientes' },
      { permiso: 'caja.ver', ruta: '/caja', label: 'Caja', icon: 'caja' },
      { permiso: 'usuarios.ver', ruta: '/admin/mesa-00', label: 'Solicitudes Mesa 00', icon: 'caja', soloAdmin: true },
    ],
  },
  {
    id: 'inventario', label: 'Inventario y Compras', icon: 'inventario',
    items: [
      { permiso: 'productos.ver', ruta: '/productos', label: 'Productos', icon: 'productos' },
      { permiso: 'productos.ver', ruta: '/kits', label: 'Kits', icon: 'kits' },
      { permiso: 'costeo.ver', ruta: '/costeo', label: 'Costeo de platos', icon: 'costeo' },
      { permiso: 'inventario.ver', ruta: '/ensamble', label: 'Ensamble', icon: 'kits' },
      { permiso: 'inventario.ver', ruta: '/inventario', label: 'Inventario', icon: 'inventario' },
      { permiso: 'inventario.ver', ruta: '/bajas', label: 'Bajas', icon: 'movimientos' },
      { permiso: 'bodegas.ver', ruta: '/bodegas', label: 'Bodegas', icon: 'bodegas' },
      { permiso: 'movimientos.ver', ruta: '/movimientos', label: 'Movimientos', icon: 'movimientos' },
      { permiso: 'compras.ver', ruta: '/compras', label: 'Compras', icon: 'compras' },
      { permiso: 'proveedores.ver', ruta: '/proveedores', label: 'Proveedores', icon: 'proveedores' },
    ],
  },
  {
    id: 'dian', label: 'Facturación DIAN', icon: 'resoluciones',
    items: [
      { permiso: 'resoluciones.ver', ruta: '/resoluciones', label: 'Resoluciones', icon: 'resoluciones' },
      { permiso: 'notas_credito.ver', ruta: '/notas-credito', label: 'Notas crédito', icon: 'notas_credito' },
      { permiso: 'notas_debito.ver', ruta: '/notas-debito', label: 'Notas débito', icon: 'notas_debito' },
      { permiso: 'retenciones.ver', ruta: '/retenciones', label: 'Retenciones', icon: 'retenciones' },
      ...(MARCA.siesa ? [{ permiso: 'logs_integraciones.ver', ruta: '/planos-siesa', label: 'Planos Siesa (TXT/XML)', icon: 'logs_integraciones' }] : []),
    ],
  },
  {
    id: 'parametros', label: 'Parámetros', icon: 'empresa',
    items: [
      { permiso: 'empresa.ver', ruta: '/parametros/categorias', label: 'Categorías', icon: 'tags' },
      { permiso: 'empresa.ver', ruta: '/parametros/companias', label: 'Compañías', icon: 'empresa' },
      { permiso: 'empresa.ver', ruta: '/parametros/centros-operaciones', label: 'Centros de operaciones', icon: 'sucursales' },
      { permiso: 'empresa.ver', ruta: '/parametros/asignacion-cajas', label: 'Asignación de cajas', icon: 'caja' },
      { permiso: 'empresa.ver', ruta: '/parametros/tipos-documentos', label: 'Tipos de documentos', icon: 'resoluciones' },
    ],
  },
  {
    id: 'plataforma', label: 'Administración central', icon: 'empresa',
    items: [
      { permiso: 'restaurantes.ver', ruta: '/plataforma/restaurantes', label: 'Restaurantes', icon: 'empresa' },
    ],
  },
  {
    id: 'admin', label: 'Administración', icon: 'usuarios',
    items: [
      { permiso: 'usuarios.ver', ruta: '/usuarios', label: 'Usuarios', icon: 'usuarios' },
      { permiso: 'roles.ver', ruta: '/roles', label: 'Roles y permisos', icon: 'roles' },
      { permiso: 'empresa.ver', ruta: '/empresa', label: 'Empresa', icon: 'empresa' },
      { permiso: 'auditoria.ver', ruta: '/auditoria', label: 'Auditoría', icon: 'auditoria' },
    ],
  },
];

// Rutas de los módulos "Maestros / DIAN" (provienen de la configuración CRUD)
const RUTAS_MAESTROS = CRUD_ENTIDADES.map((e) => e.ruta);

// Devuelve el id del grupo al que pertenece una ruta (para abrirlo automáticamente)
const grupoDeRuta = (path) => {
  if (path.startsWith('/reportes')) return 'reportes';
  if (RUTAS_MAESTROS.some((r) => path.startsWith(r))) return 'maestros';
  const g = NAV_GRUPOS.find((grp) => grp.items.some((it) => path.startsWith(it.ruta)));
  return g?.id || null;
};

// Solo existe en la app de escritorio y en la APK: muestra la versión instalada.
function VersionApp() {
  const [etiqueta, setEtiqueta] = useState('');
  useEffect(() => {
    let activo = true;
    const mostrar = (texto) => { if (activo) setEtiqueta(texto); };
    if (window.posDesktop?.appVersion) {
      window.posDesktop.appVersion().then((v) => mostrar(`POS v${v}`)).catch(() => {});
    } else if (window.Capacitor?.nativePromise) {
      window.Capacitor.nativePromise('ApkUpdater', 'getVersion').then((v) => mostrar(`POS móvil v${v.versionName}`)).catch(() => {});
    }
    return () => { activo = false; };
  }, []);
  if (!etiqueta) return null;
  return <div className="mini nav-version">{etiqueta}</div>;
}

export default function App() {
  const [toast, setToast] = useState(null);
  const [grupoAbierto, setGrupoAbierto] = useState(null);
  const [menuAbierto, setMenuAbierto] = useState(false);
  const [colapsado, setColapsado] = useState(false);
  const [user, setUser] = useState(() => DEV_BYPASS ? DEV_USER : null);
  const [solicitudesMesa00Pendientes, setSolicitudesMesa00Pendientes] = useState(0);
  const audioSolicitudes = useRef(null);
  const reanudacionAudio = useRef(null);
  const [restaurandoSesion, setRestaurandoSesion] = useState(!DEV_BYPASS);
  const [tema, setTema] = useState('dark');
  const navigate = useNavigate();
  const location = useLocation();

  useEffect(() => {
    document.documentElement.dataset.theme = tema;
  }, [tema]);

  useEffect(() => {
    if (!user?.roles?.includes('ADMIN')) {
      setSolicitudesMesa00Pendientes(0);
      return undefined;
    }
    let activo = true;
    let idsAnteriores = null;
    const reanudarAudio = () => {
      const contexto = audioSolicitudes.current;
      if (!contexto || contexto.state === 'running') return Promise.resolve();
      reanudacionAudio.current ||= contexto.resume().finally(() => { reanudacionAudio.current = null; });
      return reanudacionAudio.current;
    };
    const desbloquearAudio = () => {
      const AudioContexto = window.AudioContext || window.webkitAudioContext;
      if (!AudioContexto) return;
      audioSolicitudes.current ||= new AudioContexto();
      reanudarAudio().catch(() => {});
    };
    window.addEventListener('pointerdown', desbloquearAudio);
    window.addEventListener('keydown', desbloquearAudio);
    const consultar = async () => {
      try {
        const resultado = await api.get('/mesa00/solicitudes/pendientes/count');
        if (!activo) return;
        const ids = resultado.ids || [];
        if (idsAnteriores && ids.some((id) => !idsAnteriores.has(id))) {
          try { navigator.vibrate?.([220, 120, 220]); } catch {}
          const contexto = audioSolicitudes.current;
          if (contexto?.state === 'suspended') reanudarAudio().then(() => sonarSolicitud(contexto)).catch(() => {});
          else sonarSolicitud(contexto);
        }
        idsAnteriores = new Set(ids);
        setSolicitudesMesa00Pendientes(resultado.count || 0);
      } catch {}
    };
    consultar();
    const intervalo = setInterval(consultar, 15000);
    return () => {
      activo = false;
      clearInterval(intervalo);
      window.removeEventListener('pointerdown', desbloquearAudio);
      window.removeEventListener('keydown', desbloquearAudio);
    };
  }, [user?.id]);

  useEffect(() => {
    if (DEV_BYPASS) return;
    let activo = true;
    api.get('/usuarios/sesion')
      .then((sesion) => {
        if (!activo) return;
        setTenantActual(sesion.restaurante?.id || null);
        setUsuarioActual(sesion);
        setUser(sesion);
      })
      .catch(() => {})
      .finally(() => { if (activo) setRestaurandoSesion(false); });
    return () => { activo = false; };
  }, []);

  // Cierra el menú lateral al navegar (relevante en móvil/tablet)
  useEffect(() => {
    setMenuAbierto(false);
  }, [location.pathname, location.search]);

  // Abre automáticamente la categoría que contiene la ruta actual (acordeón)
  useEffect(() => {
    const id = grupoDeRuta(location.pathname);
    if (id) setGrupoAbierto(id);
  }, [location.pathname]);

  const alternarGrupo = (id) => {
    // Si el sidebar está colapsado, primero se expande y abre el grupo elegido.
    if (colapsado) { setColapsado(false); setGrupoAbierto(id); return; }
    setGrupoAbierto((cur) => (cur === id ? null : id));
  };

  const alternarColapso = () => setColapsado((c) => {
    const nuevo = !c;
    return nuevo;
  });

  // En pantallas anchas, un clic fuera del menu lateral lo contrae (en movil ya se cierra con el fondo oscuro).
  const sidebarRef = useRef(null);
  useEffect(() => {
    if (colapsado) return undefined;
    const alClicFuera = (evento) => {
      if (!window.matchMedia('(min-width: 901px)').matches) return;
      if (sidebarRef.current?.contains(evento.target)) return;
      setColapsado(true);
    };
    document.addEventListener('pointerdown', alClicFuera);
    return () => document.removeEventListener('pointerdown', alClicFuera);
  }, [colapsado]);

  // Renderiza una categoría colapsable con sus módulos visibles según permisos
  const renderGrupo = (grupo) => {
    if (!moduloHabilitado(user, grupo.id)) return null;
    const visibles = grupo.items.filter((it) => puede(user, it.permiso) && (!it.soloAdmin || user?.roles?.includes('ADMIN')));
    if (visibles.length === 0) return null;
    const abierto = grupoAbierto === grupo.id;
    const activo = grupoDeRuta(location.pathname) === grupo.id;
    return (
      <div key={grupo.id}>
        <button
          type="button"
          className={`nav-link nav-toggle ${activo ? 'active' : ''}`}
          onClick={() => alternarGrupo(grupo.id)}
          title={grupo.label}
        >
          <span className="nav-toggle-label"><Icon name={grupo.icon} /> {grupo.label}</span>
          <span className={`nav-caret ${abierto ? 'open' : ''}`} aria-hidden><Icon name="chevronDown" size={14} /></span>
        </button>
        {abierto && (
          <div className="nav-submenu">
            {visibles.map((it) => (
              <NavLink key={it.ruta} to={it.ruta} className={({ isActive }) => `nav-subitem ${isActive ? 'active' : ''}`}>
                <Icon name={it.icon} size={16} /> {it.label}
                {it.ruta === '/admin/mesa-00' && solicitudesMesa00Pendientes > 0 && (
                  <span className="badge orange" style={{ marginLeft: 'auto' }}>{solicitudesMesa00Pendientes}</span>
                )}
              </NavLink>
            ))}
          </div>
        )}
      </div>
    );
  };

  const alternarTema = () => setTema((t) => (t === 'dark' ? 'light' : 'dark'));

  const notify = useCallback((mensaje, tipo = 'ok') => {
    setToast({ mensaje, tipo });
    setTimeout(() => setToast(null), 3000);
  }, []);

  // Avisa cuando una comanda no pudo salir por la impresora de la estacion (red del local).
  useEffect(() => {
    const avisar = (e) => {
      const lista = e.detail || [];
      const estaciones = [...new Set(lista.map((x) => `${x.estacion || 'cocina'} (${x.ip})`))].join(', ');
      notify(`No se imprimió la comanda en ${estaciones}: ${lista[0]?.error || 'sin respuesta de la impresora'}`, 'err');
    };
    window.addEventListener('pos:comandas-fallidas', avisar);
    return () => window.removeEventListener('pos:comandas-fallidas', avisar);
  }, [notify]);

  const login = useCallback((u) => {
    setUsuarioActual(u);
    setUser(u);
    navigate(rutaInicial(u));
  }, [navigate]);

  const logout = useCallback(async () => {
    // Antes de salir: si el usuario dejo facturas electronicas sin enviar a la DIAN, se le avisa.
    if (puede(user, 'facturas.ver')) {
      const pendientes = await api.get('/facturas/pendientes-dian?mias=1').catch(() => []);
      if (pendientes.length) {
        const lista = pendientes.slice(0, 5).map((f) => `${f.prefijo}-${f.numeroFactura}`).join(', ');
        const salir = window.confirm(`⚠️ Tienes ${pendientes.length} factura(s) sin enviar a la DIAN (${lista}${pendientes.length > 5 ? '…' : ''}).\n\nEnvíalas desde Facturación o desde Reportes → Historial de facturas y devoluciones.\n\n¿Cerrar sesión de todas formas?`);
        if (!salir) return false;
      }
    }
    try { await api.post('/usuarios/logout', {}); } catch { /* limpiar la interfaz aunque falle la red */ }
    limpiarSesionActual();
    setUser(null);
    return true;
  }, [user]);

  // Facturas del usuario sin enviar a la DIAN: si quedan, al cerrar la ventana o el programa se pide confirmar.
  const [pendientesDian, setPendientesDian] = useState(0);
  useEffect(() => {
    if (!user || !puede(user, 'facturas.ver')) { setPendientesDian(0); return undefined; }
    let vivo = true;
    const revisar = () => api.get('/facturas/pendientes-dian?mias=1')
      .then((lista) => { if (vivo) setPendientesDian(lista.length); })
      .catch(() => {});
    revisar();
    const intervalo = setInterval(revisar, 60_000);
    return () => { vivo = false; clearInterval(intervalo); };
  }, [user]);
  useEffect(() => {
    if (!pendientesDian) return undefined;
    const aviso = (e) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', aviso);
    return () => window.removeEventListener('beforeunload', aviso);
  }, [pendientesDian]);

  const enReportes = location.pathname.startsWith('/reportes');
  const repActivo = new URLSearchParams(location.search).get('r') || 'totales';

  const irAReporte = (id) => {
    navigate(`/reportes?r=${id}`);
  };

  if (!user) {
    if (restaurandoSesion) return <LoadingState label="Verificando sesión..." />;
    return (
      <ToastCtx.Provider value={notify}>
        <Login onLogin={login} />
        <ActualizadorApk />
        {toast && <div className={`toast ${toast.tipo === 'err' ? 'err' : 'ok'}`}>{toast.mensaje}</div>}
      </ToastCtx.Provider>
    );
  }

  const rutaInicio = rutaInicial(user);

  return (    <ToastCtx.Provider value={notify}>
      <AuthCtx.Provider value={{ user, logout }}>
        <div className="app">
          <header className="topbar">
            <button
              type="button"
              className="menu-toggle"
              onClick={() => setMenuAbierto(true)}
              aria-label="Abrir menú"
            >
              <Icon name="menu" size={22} />
            </button>
            <Logo height={28} />
          </header>
          <div
            className={`sidebar-backdrop ${menuAbierto ? 'show' : ''}`}
            onClick={() => setMenuAbierto(false)}
            aria-hidden
          />
          <aside ref={sidebarRef} className={`sidebar ${menuAbierto ? 'open' : ''} ${colapsado ? 'collapsed' : ''}`}>
            <div className="sidebar-top">
              <Logo height={38} />
              <button
                type="button"
                className="sidebar-collapse"
                onClick={alternarColapso}
                title={colapsado ? 'Expandir menú' : 'Contraer menú'}
                aria-label={colapsado ? 'Expandir menú' : 'Contraer menú'}
              >
                <Icon name={colapsado ? 'forward' : 'back'} size={18} />
              </button>
              <button
                type="button"
                className="theme-toggle"
                onClick={alternarTema}
                title={tema === 'dark' ? 'Modo día' : 'Modo noche'}
                aria-label={tema === 'dark' ? 'Activar modo día' : 'Activar modo noche'}
              >
                {tema === 'dark' ? <Icon name="sun" size={18} /> : <Icon name="moon" size={18} />}
              </button>
              <button
                type="button"
                className="sidebar-close"
                onClick={() => setMenuAbierto(false)}
                aria-label="Cerrar menú"
              >
                <Icon name="close" size={20} />
              </button>
            </div>
            {(user?.restaurante?.nombre || user?.sedeNombre) && (
              <div className="mini" style={{ padding: '0 var(--sp-3, 12px) 8px', fontWeight: 700 }}>
                <Icon name="empresa" size={13} /> {user.restaurante?.nombre || user.sedeNombre}
              </div>
            )}
            {puede(user, 'dashboard.ver') && (
              <NavLink to="/dashboard" className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`} title="Dashboard">
                <span className="nav-toggle-label"><Icon name="dashboard" /> Dashboard</span>
              </NavLink>
            )}
            {puedeVerPyG(user) && (
              <NavLink to="/pyg" className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`} title="P&G">
                <span className="nav-toggle-label"><Icon name="reportes" /> P&G</span>
              </NavLink>
            )}
            {NAV_GRUPOS.filter((g) => g.id !== 'admin').map(renderGrupo)}

            {puede(user, 'reportes.ver') && (
              <div>
                <button
                  type="button"
                  className={`nav-link nav-toggle ${enReportes ? 'active' : ''}`}
                  onClick={() => alternarGrupo('reportes')}
                  title="Reportes"
                >
                  <span className="nav-toggle-label"><Icon name="reportes" /> Reportes</span>
                  <span className={`nav-caret ${grupoAbierto === 'reportes' ? 'open' : ''}`} aria-hidden><Icon name="chevronDown" size={14} /></span>
                </button>
                {grupoAbierto === 'reportes' && (
                  <div className="nav-submenu">
                    {REPORTES_NAV.map((r) => (
                      <button
                        key={r.id}
                        type="button"
                        className={`nav-subitem ${enReportes && repActivo === r.id ? 'active' : ''}`}
                        onClick={() => irAReporte(r.id)}
                      >
                        {r.nombre}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {CRUD_ENTIDADES.some((e) => puede(user, `${e.modulo}.ver`)) && (
              <div>
                <button
                  type="button"
                  className={`nav-link nav-toggle ${grupoDeRuta(location.pathname) === 'maestros' ? 'active' : ''}`}
                  onClick={() => alternarGrupo('maestros')}
                  title="Maestros / DIAN"
                >
                  <span className="nav-toggle-label"><Icon name="maestros" /> Maestros / DIAN</span>
                  <span className={`nav-caret ${grupoAbierto === 'maestros' ? 'open' : ''}`} aria-hidden><Icon name="chevronDown" size={14} /></span>
                </button>
                {grupoAbierto === 'maestros' && (
                  <div className="nav-submenu">
                    {CRUD_ENTIDADES.filter((e) => puede(user, `${e.modulo}.ver`)).map((e) => (
                      <Fragment key={e.ruta}>
                        <NavLink to={e.ruta} className={({ isActive }) => `nav-subitem ${isActive ? 'active' : ''}`}>
                          <Icon name={e.icon} size={16} /> {e.label}
                        </NavLink>
                        {e.modulo === 'metodos_pago' && puede(user, 'empresa.ver') && (
                          <NavLink to="/parametros/medios-pago" className={({ isActive }) => `nav-subitem ${isActive ? 'active' : ''}`}>
                            <Icon name="caja" size={16} /> Medios de pago
                          </NavLink>
                        )}
                      </Fragment>
                    ))}
                  </div>
                )}
              </div>
            )}

            {NAV_GRUPOS.filter((g) => g.id === 'admin').map(renderGrupo)}

            <div className="nav-user">
              <div className="nav-user-nombre">{user.nombre}</div>
              <div className="nav-user-rol">{(user.roles || []).join(', ') || '—'}</div>
              <button type="button" className="btn btn-sm" style={{ width: '100%', marginTop: 6 }} onClick={logout}>
                Cerrar sesión
              </button>
              <VersionApp />
            </div>
          </aside>
          <main className="content">
            <Routes>
              <Route path="/" element={<Navigate to={rutaInicio} replace />} />
              {puede(user, 'domicilios.ver') && <Route path="/pedidos" element={<Pedidos />} />}
              {puede(user, 'repartidor.ver') && <Route path="/repartidor" element={<Repartidor />} />}
              {puede(user, 'mesas.ver') && <Route path="/mesas" element={<Mesas />} />}
              {puede(user, 'mesas.ver') && <Route path="/reservas" element={<Reservas />} />}
              {puede(user, 'mesas.ver') && <Route path="/mesas/:mesaId/pedido" element={<TomarPedido />} />}
              {puede(user, 'cocina.ver') && <Route path="/cocina" element={<Cocina />} />}
              {puede(user, 'productos.ver') && <Route path="/productos" element={<Productos />} />}
              {puede(user, 'productos.ver') && <Route path="/kits" element={<Kits />} />}
              {puede(user, 'costeo.ver') && <Route path="/costeo" element={<CosteoPlatos />} />}
              {puede(user, 'inventario.ver') && <Route path="/ensamble" element={<Ensamble />} />}
              {puede(user, 'inventario.ver') && <Route path="/inventario" element={<Inventario />} />}
              {puede(user, 'inventario.ver') && <Route path="/bajas" element={<Bajas />} />}
              {puede(user, 'bodegas.ver') && <Route path="/bodegas" element={<Bodegas />} />}
              {puede(user, 'movimientos.ver') && <Route path="/movimientos" element={<Movimientos />} />}
              {puede(user, 'caja.ver') && <Route path="/caja" element={<Caja />} />}
              {puede(user, 'resoluciones.ver') && <Route path="/resoluciones" element={<Resoluciones />} />}
              {puede(user, 'notas_credito.ver') && <Route path="/notas-credito" element={<NotasCredito />} />}
              {puede(user, 'devoluciones.ver') && <Route path="/devoluciones" element={<Devoluciones />} />}
              {puede(user, 'notas_debito.ver') && <Route path="/notas-debito" element={<NotasDebito />} />}
              {puede(user, 'retenciones.ver') && <Route path="/retenciones" element={<Retenciones />} />}
              {puede(user, 'compras.ver') && <Route path="/compras" element={<Compras />} />}
              {puede(user, 'proveedores.ver') && <Route path="/proveedores" element={<Proveedores />} />}
              {puede(user, 'facturas.ver') && <Route path="/facturas" element={<Facturas key="facturas-electronicas" />} />}
              {puede(user, 'factura_venta.ver') && <Route path="/cotizaciones" element={<Facturas key="factura-venta" electronica={false} />} />}
              {puede(user, 'cortesias.ver') && <Route path="/cortesias" element={<Cortesias />} />}
              {puede(user, 'cuentas.ver') && <Route path="/cuentas" element={<Cuentas />} />}
              {puede(user, 'clientes.ver') && <Route path="/clientes" element={<Clientes />} />}
              {puede(user, 'usuarios.ver') && <Route path="/usuarios" element={<Usuarios />} />}
              {puede(user, 'roles.ver') && <Route path="/roles" element={<Roles />} />}
              {puede(user, 'empresa.ver') && <Route path="/empresa" element={<Empresa />} />}
              {puede(user, 'empresa.ver') && <Route path="/parametros/categorias" element={<Categorias />} />}
              {puede(user, 'empresa.ver') && <Route path="/parametros/companias" element={<CrudPage cfg={COMPANIAS_CFG} />} />}
              {puede(user, 'empresa.ver') && <Route path="/parametros/centros-operaciones" element={<CrudPage cfg={CENTROS_OPERACIONES_CFG} />} />}
              {puede(user, 'empresa.ver') && <Route path="/parametros/asignacion-cajas" element={<AsignacionCajas />} />}
              {puede(user, 'empresa.ver') && <Route path="/parametros/tipos-documentos" element={<TiposDocumento />} />}
              {MARCA.siesa && puede(user, 'logs_integraciones.ver') && <Route path="/planos-siesa" element={<PlanosSiesa />} />}
              {puede(user, 'empresa.ver') && <Route path="/parametros/medios-pago" element={<MediosPago />} />}
              {puede(user, 'restaurantes.ver') && <Route path="/plataforma/restaurantes" element={<Restaurantes />} />}
              {CRUD_ENTIDADES.filter((e) => puede(user, `${e.modulo}.ver`)).map((e) => (
                <Route key={e.ruta} path={e.ruta} element={e.ruta === '/listas-precios' ? <ListasPrecios /> : e.ruta === '/promociones' ? <Promociones /> : <CrudPage cfg={e.cfg} />} />
              ))}
              {puede(user, 'auditoria.ver') && <Route path="/auditoria" element={<Auditoria />} />}
              {user?.roles?.includes('ADMIN') && <Route path="/admin/mesa-00" element={<SolicitudesMesa00 />} />}
              {puede(user, 'reportes.ver') && <Route path="/reportes" element={<Reportes />} />}
              {puede(user, 'dashboard.ver') && <Route path="/dashboard" element={<Dashboard />} />}
              {puedeVerPyG(user) && <Route path="/pyg" element={<PyG />} />}
              <Route path="*" element={<Navigate to={rutaInicio} replace />} />
            </Routes>
          </main>
          <ActualizadorApk />
          <AlertaPlatoListo />
          {toast && <div className={`toast ${toast.tipo === 'err' ? 'err' : 'ok'}`}>{toast.mensaje}</div>}
        </div>
      </AuthCtx.Provider>
    </ToastCtx.Provider>
  );
}
