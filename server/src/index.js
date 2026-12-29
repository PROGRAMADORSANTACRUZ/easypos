import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import dotenv from 'dotenv';
import express from 'express';
import cors from 'cors';

const __dirname = dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: join(__dirname, '..', '.env') });

import { prisma } from './prisma.js';

import mesasRouter from './routes/mesas.js';
import meserasRouter from './routes/meseras.js';
import cocinerosRouter from './routes/cocineros.js';
import impresorasRouter from './routes/impresoras.js';
import devolucionesRouter from './routes/devoluciones.js';
import solicitudesCompraRouter from './routes/solicitudesCompra.js';
import { asegurarEsquema, estadoEsquema } from './esquemaRequerido.js';
import { sedesActivas, clienteSede } from './sedes.js';
import preparacionCocinaRouter from './routes/preparacionCocina.js';
import productosRouter from './routes/productos.js';
import inventarioRouter from './routes/inventario.js';
import bajasRouter from './routes/bajas.js';
import ensamblesRouter from './routes/ensambles.js';
import bodegasRouter from './routes/bodegas.js';
import existenciasRouter from './routes/existencias.js';
import movimientosRouter from './routes/movimientos.js';
import cajasRouter from './routes/cajas.js';
import asignacionCajasRouter from './routes/asignacionCajas.js';
import tiposDocumentoRouter from './routes/tiposDocumento.js';
import formasPagoRouter from './routes/formasPago.js';
import aperturasRouter, { consumirAutorizacionCajon } from './routes/aperturas.js';
import facturaDetalleRouter from './routes/facturaDetalle.js';
import resolucionesRouter from './routes/resoluciones.js';
import notasCreditoRouter from './routes/notasCredito.js';
import notasDebitoRouter from './routes/notasDebito.js';
import retencionesRouter from './routes/retenciones.js';
import comprasRouter from './routes/compras.js';
import proveedoresRouter from './routes/proveedores.js';
import empresaRouter from './routes/empresa.js';
import companiasRouter from './routes/companias.js';
import centrosOperacionesRouter from './routes/centrosOperaciones.js';
import sucursalesRouter from './routes/sucursales.js';
import listasPreciosRouter from './routes/listasPrecios.js';
import promocionesRouter, { listarPromocionesVigentes } from './routes/promociones.js';
import comisionesRouter from './routes/comisiones.js';
import remisionesRouter from './routes/remisiones.js';
import metodosPagoRouter from './routes/metodosPago.js';
import pagosRouter from './routes/pagos.js';
import tercerosRouter from './routes/terceros.js';
import centrosCostoRouter from './routes/centrosCosto.js';
import cuentasContablesRouter from './routes/cuentasContables.js';
import impuestosRouter from './routes/impuestos.js';
import unidadesMedidaRouter from './routes/unidadesMedida.js';
import eventosDianRouter from './routes/eventosDian.js';
import logsIntegracionesRouter from './routes/logsIntegraciones.js';
import planosSiesaRouter from './routes/planosSiesa.js';
import prefacturasRouter from './routes/prefacturas.js';
import factusRouter from './routes/factus.js';
import pedidosRouter from './routes/pedidos.js';
import mesa00Router from './routes/mesa00.js';
import ventasCongeladasRouter from './routes/ventasCongeladas.js';
import facturasRouter from './routes/facturas.js';
import cortesiasRouter from './routes/cortesias.js';
import usuariosRouter from './routes/usuarios.js';
import reportesRouter from './routes/reportes.js';
import dashboardRouter from './routes/dashboard.js';
import pygRouter from './routes/pyg.js';
import costeoRouter from './routes/costeo.js';
import clientesRouter from './routes/clientes.js';
import catalogosSiesaRouter from './routes/catalogosSiesa.js';
import siesaAgenteRouter from './routes/siesaAgente.js';
import cuentasRouter from './routes/cuentas.js';
import rolesRouter from './routes/roles.js';
import permisosRouter from './routes/permisos.js';
import auditoriaRouter from './routes/auditoria.js';
import restaurantesRouter from './routes/restaurantes.js';
import { reservasPublicasRouter, reservasRouter } from './routes/reservas.js';
import { resolverTenant } from './middleware/tenant.js';
import { mayusculas } from './middleware/mayusculas.js';
import { requireAuth, permisoPorMetodo, permisoAccesoPedidos, permisoModuloFacturacion, permisoSegunFactura, puedeLeerCatalogoParaPedidos } from './middleware/auth.js';
import { restringirModuloRestaurante } from './modulosRestaurante.js';
import { iniciarProgramadorSiesa } from './siesaProgramador.js';

const app = express();
const corsOrigins = new Set([
  'https://pos.grupo-santacruz.com',
  ...(process.env.CORS_ORIGINS || '').split(',').map((origin) => origin.trim()).filter(Boolean),
]);
app.use(cors({
  origin: (origin, callback) => {
    if (!origin) return callback(null, true);
    let origenLocal = false;
    try {
      const url = new URL(origin);
      origenLocal = url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname);
    } catch { /* origen no valido */ }
    callback(null, corsOrigins.has(origin) || origenLocal ? origin : false);
  },
  credentials: true,
}));
app.use(express.json({ limit: '5mb' }));
app.use(mayusculas);
app.use(resolverTenant);
app.use(restringirModuloRestaurante);

app.get('/api/health', (_req, res) => res.json({
  ok: true, servicio: 'POS API', estructuraFacturas: '20261104', metodosPago: 4, valoresPagoSeparados: true, tipoDocumentoYPrefijoSeparados: true,
  devoluciones: estadoEsquema.listo, erroresEsquema: estadoEsquema.errores.length,
}));

// Rutas protegidas: requieren sesion (JWT) y, cuando el modulo tiene permisos
// definidos en el catalogo (ver server/src/tenantSeed.js), el permiso correspondiente.
// Los routers de "usuarios" y "plataforma/restaurantes" gestionan su propia
// autenticacion internamente porque exponen rutas publicas puntuales (login / listado publico).
app.use('/api/mesas', requireAuth, permisoPorMetodo('mesas'), mesasRouter);
app.use('/api/reservas-publicas', reservasPublicasRouter);
app.use('/api/reservas', requireAuth, permisoPorMetodo('mesas'), reservasRouter);
app.use('/api/meseras', requireAuth, meserasRouter);
app.use('/api/cocineros', requireAuth, cocinerosRouter);
app.use('/api/impresoras', requireAuth, impresorasRouter);
app.use('/api/devoluciones', requireAuth, permisoPorMetodo('devoluciones'), devolucionesRouter);
app.use('/api/preparacion-cocina', requireAuth, preparacionCocinaRouter);
app.use('/api/productos', requireAuth, (req, res, next) => {
  const soloMenuPedidos = puedeLeerCatalogoParaPedidos(req.method, req.path, req.usuario?.permisos || []);
  if (soloMenuPedidos) return next();
  return permisoPorMetodo('productos')(req, res, next);
}, productosRouter);
app.use('/api/inventario', requireAuth, permisoPorMetodo('inventario'), inventarioRouter);
app.use('/api/solicitudes-compra', requireAuth, permisoPorMetodo('solicitudes_compra'), solicitudesCompraRouter);
app.use('/api/bajas', requireAuth, bajasRouter);
app.use('/api/ensambles', requireAuth, permisoPorMetodo('inventario'), ensamblesRouter);
app.use('/api/bodegas', requireAuth, permisoPorMetodo('bodegas'), bodegasRouter);
app.use('/api/existencias', requireAuth, permisoPorMetodo('bodegas'), existenciasRouter);
app.use('/api/movimientos', requireAuth, permisoPorMetodo('movimientos'), movimientosRouter);
app.use('/api/cajas', requireAuth, permisoPorMetodo('caja'), cajasRouter);
app.use('/api/asignacion-cajas', requireAuth, permisoPorMetodo('empresa'), asignacionCajasRouter);
app.use('/api/tipos-documento', requireAuth, tiposDocumentoRouter);
app.use('/api/formas-pago', requireAuth, formasPagoRouter);
app.post('/api/aperturas/consumir-cajon', (req, res) => {
  if (!consumirAutorizacionCajon(req.body?.ticket)) {
    return res.status(401).json({ error: 'La autorización del supervisor expiró o ya fue utilizada' });
  }
  res.json({ ok: true });
});
app.use('/api/aperturas', requireAuth, aperturasRouter);
app.use('/api/factura-detalle', requireAuth, facturaDetalleRouter);
app.use('/api/resoluciones', requireAuth, permisoPorMetodo('resoluciones'), resolucionesRouter);
app.use('/api/notas-credito', requireAuth, permisoPorMetodo('notas_credito'), notasCreditoRouter);
app.use('/api/notas-debito', requireAuth, permisoPorMetodo('notas_debito'), notasDebitoRouter);
app.use('/api/retenciones', requireAuth, permisoPorMetodo('retenciones'), retencionesRouter);
app.use('/api/compras', requireAuth, permisoPorMetodo('compras'), comprasRouter);
app.use('/api/proveedores', requireAuth, permisoPorMetodo('proveedores'), proveedoresRouter);
app.use('/api/empresa', requireAuth, permisoPorMetodo('empresa'), empresaRouter);
app.use('/api/companias', requireAuth, (req, res, next) => {
  const modulo = req.method === 'GET' || req.method === 'HEAD' ? 'empresa' : 'companias';
  return permisoPorMetodo(modulo)(req, res, next);
}, companiasRouter);
app.use('/api/centros-operaciones', requireAuth, (req, res, next) => {
  const modulo = req.method === 'GET' || req.method === 'HEAD' ? 'empresa' : 'centros_operaciones';
  return permisoPorMetodo(modulo)(req, res, next);
}, centrosOperacionesRouter);
app.use('/api/sucursales', requireAuth, permisoPorMetodo('sucursales'), sucursalesRouter);
app.use('/api/listas-precios', requireAuth, permisoPorMetodo('listas_precios'), listasPreciosRouter);
app.get('/api/promociones/vigentes', requireAuth, listarPromocionesVigentes);
app.use('/api/promociones', requireAuth, permisoPorMetodo('promociones'), promocionesRouter);
app.use('/api/comisiones', requireAuth, permisoPorMetodo('comisiones'), comisionesRouter);
app.use('/api/remisiones', requireAuth, permisoPorMetodo('remisiones'), remisionesRouter);
app.use('/api/metodos-pago', requireAuth, permisoPorMetodo('metodos_pago'), metodosPagoRouter);
app.use('/api/pagos', requireAuth, permisoPorMetodo('pagos'), pagosRouter);
app.use('/api/terceros', requireAuth, permisoPorMetodo('terceros'), tercerosRouter);
app.use('/api/centros-costo', requireAuth, permisoPorMetodo('centros_costo'), centrosCostoRouter);
app.use('/api/cuentas-contables', requireAuth, permisoPorMetodo('cuentas_contables'), cuentasContablesRouter);
app.use('/api/impuestos', requireAuth, permisoPorMetodo('impuestos'), impuestosRouter);
app.use('/api/unidades-medida', requireAuth, permisoPorMetodo('unidades_medida'), unidadesMedidaRouter);
app.use('/api/eventos-dian', requireAuth, permisoPorMetodo('eventos_dian'), eventosDianRouter);
app.use('/api/logs-integraciones', requireAuth, permisoPorMetodo('logs_integraciones'), logsIntegracionesRouter);
app.use('/api/planos-siesa', requireAuth, permisoPorMetodo('logs_integraciones'), planosSiesaRouter);
app.use('/api/prefacturas', requireAuth, prefacturasRouter);
app.use('/api/factus', requireAuth, permisoPorMetodo('empresa'), factusRouter);
app.use('/api/pedidos', requireAuth, permisoAccesoPedidos, pedidosRouter);
app.use('/api/mesa00', requireAuth, mesa00Router);
app.use('/api/ventas-congeladas', requireAuth, ventasCongeladasRouter);
app.use('/api/facturas', requireAuth, permisoSegunFactura, facturasRouter);
// La cajera registra una cortesia desde el cobro con su permiso de facturar (queda pendiente de aprobacion).
const permisoCortesias = (req, res, next) => permisoModuloFacturacion(
  req.method === 'POST' && req.path === '/desde-pedido' ? 'facturas' : 'cortesias',
)(req, res, next);
app.use('/api/cortesias', requireAuth, permisoCortesias, cortesiasRouter);
app.use('/api/usuarios', usuariosRouter);
app.use('/api/reportes', requireAuth, permisoPorMetodo('reportes'), reportesRouter);
app.use('/api/dashboard', requireAuth, permisoPorMetodo('dashboard'), dashboardRouter);
app.use('/api/pyg', requireAuth, pygRouter);
app.use('/api/costeo', requireAuth, permisoPorMetodo('costeo'), costeoRouter);
app.use('/api/clientes', requireAuth, permisoPorMetodo('clientes'), clientesRouter);
app.use('/api/catalogos-siesa', requireAuth, permisoPorMetodo('clientes'), catalogosSiesaRouter);
app.use('/api/siesa-agente', siesaAgenteRouter);
app.use('/api/cuentas', requireAuth, permisoPorMetodo('cuentas'), cuentasRouter);
app.use('/api/roles', requireAuth, permisoPorMetodo('roles'), rolesRouter);
app.use('/api/permisos', requireAuth, permisoPorMetodo('roles'), permisosRouter);
app.use('/api/auditoria', requireAuth, permisoPorMetodo('auditoria'), auditoriaRouter);
app.use('/api/plataforma/restaurantes', restaurantesRouter);

// API pura: el frontend es una app aparte (CSR) que se sirve por su cuenta y solo
// consume estos endpoints por JSON. Cualquier ruta no reconocida responde 404 en JSON.
app.use((_req, res) => res.status(404).json({ error: 'Ruta no encontrada' }));

// Manejo central de errores
app.use((err, _req, res, _next) => {
  console.error(err);
  res.status(err.status || 500).json({ error: err.message || 'Error interno' });
});

const PORT = process.env.PORT || 4000;
app.listen(PORT, () => {
  console.log(`POS API escuchando en http://localhost:${PORT}`);
  // Precalienta la conexion a la DB para que la primera consulta no pague el costo de conexion.
  prisma.$connect().catch((e) => console.error('No se pudo precalentar la DB:', e.message));
  asegurarEsquema(prisma).catch((e) => console.error('[esquema]', e.message));
  sedesActivas()
    .then((sedes) => Promise.all(sedes.map((sede) => asegurarEsquema(clienteSede(sede)))))
    .catch((e) => console.error('[esquema sedes]', e.message));
  iniciarProgramadorSiesa();
});
