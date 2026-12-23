import { Router } from 'express';
import { randomBytes } from 'node:crypto';
import { prisma } from '../prisma.js';
import { auditar } from '../auditoria.js';
import { desglosarFactura, esMedioEfectivo } from '../pagosFactura.js';
import { contrasenaCoincide } from './usuarios.js';

export { desglosarFactura } from '../pagosFactura.js';

const router = Router();
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

const conRelaciones = { caja: true, usuario: true };
const permisosFacturacion = ['facturas.ver', 'facturas.crear', 'factura_venta.ver', 'factura_venta.crear'];
const autorizacionesCajon = new Map();
const AUTORIZACION_CAJON_MS = 30_000;

export const TOPE_RECOGIDA = Number(process.env.TOPE_RECOGIDA_CAJA) > 0 ? Number(process.env.TOPE_RECOGIDA_CAJA) : 1000000;
export const MAX_AVISOS_RECOGIDA = 3;
export const MENSAJE_RECOGIDA_OBLIGATORIA = 'Debes registrar la recogida parcial de efectivo antes de seguir facturando.';
const redondear = (valor) => Math.round(valor * 100) / 100;

export function consumirAutorizacionCajon(ticket) {
  const ahora = Date.now();
  for (const [valor, autorizacion] of autorizacionesCajon) {
    if (autorizacion.expira <= ahora) autorizacionesCajon.delete(valor);
  }
  if (typeof ticket !== 'string' || !/^[a-f0-9]{64}$/i.test(ticket)) return false;
  const autorizacion = autorizacionesCajon.get(ticket);
  if (!autorizacion || autorizacion.expira <= ahora) return false;
  autorizacionesCajon.delete(ticket);
  return true;
}

router.use((req, res, next) => {
  const permisos = req.usuario?.permisos || [];
  // Ingresos y egresos de caja: los registra quien opera la caja (rol CAJERO o permiso de crear/abrir/cerrar caja).
  const operaCaja = permisos.some((permiso) => ['caja.crear', 'caja.abrir', 'caja.cerrar'].includes(permiso))
    || (req.usuario?.roles || []).includes('CAJERO');
  if (operaCaja && ((req.method === 'POST' && /^\/[^/]+\/movimientos$/.test(req.path))
    || ((req.method === 'GET' || req.method === 'HEAD') && req.path === '/cuentas-egreso'))) {
    return next();
  }
  // La cajera que factura debe poder consultar y registrar la recogida obligatoria.
  if (/^\/[^/]+\/(recogida|recogida\/aviso|recogidas)$/.test(req.path)
    && (permisos.includes('caja.crear') || permisos.some((permiso) => permisosFacturacion.includes(permiso))
      || ((req.method === 'GET' || req.method === 'HEAD') && permisos.includes('caja.ver')))) {
    return next();
  }
  if (req.method === 'GET' || req.method === 'HEAD') {
    if (req.path === '/activa' && permisos.some((permiso) => permisosFacturacion.includes(permiso))) return next();
    if (permisos.includes('caja.ver')) return next();
  } else {
    const permiso = req.method === 'POST' && ['/', '/autorizar-cajon'].includes(req.path)
      ? 'caja.abrir'
      : req.method === 'POST' && req.path.endsWith('/movimientos')
        ? 'caja.crear'
        : req.method === 'POST' && (req.path.endsWith('/cerrar') || req.path.endsWith('/cruces'))
          ? 'caja.cerrar'
          : req.method === 'PUT'
            ? 'caja.editar'
            : req.method === 'DELETE'
              ? 'caja.eliminar'
              : null;
    if (permiso && permisos.includes(permiso)) return next();
  }
  return res.status(403).json({ error: 'No tienes permiso para esta acción de caja' });
});

router.post('/autorizar-cajon', wrap(async (req, res) => {
  const usuario = String(req.body?.usuario || '').trim();
  const password = req.body?.password;
  if (!usuario || typeof password !== 'string' || !password) {
    return res.status(400).json({ error: 'Ingresa el usuario y la contraseña del supervisor' });
  }

  const supervisor = await prisma.usuario.findFirst({
    where: { usuario: { equals: usuario, mode: 'insensitive' } },
    select: {
      id: true,
      usuario: true,
      activo: true,
      passwordHash: true,
      roles: {
        select: {
          rol: {
            select: {
              nombre: true,
              permisos: { select: { permiso: { select: { codigo: true } } } },
            },
          },
        },
      },
    },
  });
  const permisos = supervisor?.roles.flatMap(({ rol }) => rol.permisos.map(({ permiso }) => permiso.codigo)) || [];
  const esSupervisor = supervisor?.roles.some(({ rol }) => rol.nombre === 'ADMIN')
    || permisos.includes('usuarios.editar')
    || permisos.includes('roles.editar');
  if (!supervisor?.activo || !esSupervisor || !permisos.includes('caja.abrir')
    || !contrasenaCoincide(password, supervisor.passwordHash)) {
    await new Promise((resolve) => setTimeout(resolve, 700));
    return res.status(401).json({ error: 'Credenciales de supervisor incorrectas' });
  }

  const ahora = Date.now();
  for (const [ticketExistente, autorizacion] of autorizacionesCajon) {
    if (autorizacion.expira <= ahora) autorizacionesCajon.delete(ticketExistente);
  }
  const ticket = randomBytes(32).toString('hex');
  autorizacionesCajon.set(ticket, { expira: ahora + AUTORIZACION_CAJON_MS });
  await auditar({
    req,
    usuarioId: supervisor.id,
    accion: 'AUTORIZAR',
    entidad: 'cajon_monedero',
    detalle: `Solicitud de apertura por ${req.usuario?.usuario || 'usuario autenticado'}`,
  });
  res.json({ ticket });
}));

function pagosParaCuadre(factura) {
  if (!factura.credito && factura.pagos?.length) {
    const total = factura.pagos.reduce((suma, pago) => suma + pago.monto, 0);
    if (factura.pagos.some((pago) => !pago.formaPago?.trim() || !Number.isFinite(pago.monto) || pago.monto <= 0)
      || Math.round(total * 100) !== Math.round(((factura.total || 0) + (factura.propina || 0)) * 100)) {
      throw Object.assign(new Error(`Los pagos registrados de la factura ${factura.id} no coinciden con su total. Revisa la factura antes de cerrar caja.`), { status: 409 });
    }
    return factura.pagos.map((pago) => ({ metodo: pago.formaPago, monto: pago.monto }));
  }
  return desglosarFactura(factura);
}

export function efectivoDeFactura(f, formas = []) {
  return pagosParaCuadre(f)
    .filter((p) => esMedioEfectivo(p.metodo, formas))
    .reduce((s, p) => s + p.monto, 0);
}

// Reparte la propina de una factura entre sus pagos en proporcion a lo pagado con cada medio: [pesos por pago].
export function propinaPorPago(propinaFactura, pagos) {
  const propina = Math.round((Number(propinaFactura) || 0) * 100);
  const pagado = pagos.reduce((suma, p) => suma + Math.max(0, Math.round(p.monto * 100)), 0);
  if (!(propina > 0) || !(pagado > 0)) return pagos.map(() => 0);
  let repartido = 0;
  return pagos.map((p, indice) => {
    const parte = indice === pagos.length - 1 ? propina - repartido : Math.round(propina * Math.max(0, Math.round(p.monto * 100)) / pagado);
    repartido += parte;
    return parte / 100;
  });
}

// Facturas del turno pagadas (total o parcialmente) con un medio: lo pagado con ese medio y su parte de propina.
// Un pago de efectivo con codigo historico (EFECTIVO) cuenta en el unico medio de efectivo, igual que en el cuadre.
export function facturasDelMedio(documentos, metodo, formas = []) {
  const efectivos = formas.filter((forma) => esMedioEfectivo(forma.id, formas));
  const esEseMedio = (codigo) => codigo === metodo
    || (efectivos.length === 1 && efectivos[0].id === metodo && !formas.some((forma) => forma.id === codigo) && esMedioEfectivo(codigo, formas));
  const filas = [];
  for (const doc of documentos) {
    const pagos = pagosParaCuadre(doc);
    const propinas = propinaPorPago(doc.propina, pagos);
    let monto = 0;
    let propina = 0;
    pagos.forEach((p, i) => { if (esEseMedio(p.metodo)) { monto += p.monto; propina += propinas[i]; } });
    if (monto <= 0) continue;
    filas.push({
      id: doc.id,
      numero: doc.prefijo ? `${doc.prefijo}-${doc.numeroFactura ?? ''}` : String(doc.numeroFactura ?? ''),
      fecha: doc.createdAt,
      cajero: doc.usuario?.nombre || doc.usuario?.usuario || '',
      total: redondear((doc.total || 0) + (doc.propina || 0)),
      monto: redondear(monto),
      propina: redondear(propina),
      mixto: pagos.length > 1,
      metodoPago: doc.metodoPago || '',
    });
  }
  return filas.sort((a, b) => new Date(a.fecha) - new Date(b.fecha));
}

// Calcula el cuadre de una apertura a partir de sus facturas.
async function calcularCuadre(apertura) {
  const where = { aperturaId: apertura.id };
  const select = {
    id: true, total: true, propina: true, metodoPago: true, credito: true,
    pagos: { where: { formaPago: { not: null } }, select: { formaPago: true, monto: true } },
  };
  const [facturas, ventas, formas] = await Promise.all([
    prisma.factura.findMany({ where, select }),
    prisma.facturaVenta.findMany({ where, select }),
    prisma.formaPago.findMany({ select: { id: true, formaPago: true, formaPagoDian: true, activo: true } }),
  ]);
  const movimientos = await prisma.movimientoCaja.findMany({
    where: { aperturaId: apertura.id },
    include: {
      usuario: { select: { usuario: true, nombre: true } },
      cuentaContable: { select: { codigo: true, nombre: true } },
    },
    orderBy: { fecha: 'desc' },
  });
  const todas = [...facturas, ...ventas];
  const totalVentas = todas.reduce((s, f) => s + (f.total || 0), 0);
  const totalPropinas = todas.reduce((s, f) => s + (f.propina || 0), 0);
  const totalEfectivo = todas.reduce((s, f) => s + efectivoDeFactura(f, formas), 0);
  const totalIngresos = movimientos.filter((m) => m.tipo === 'INGRESO').reduce((s, m) => s + m.monto, 0);
  const totalEgresos = movimientos.filter((m) => m.tipo === 'EGRESO').reduce((s, m) => s + m.monto, 0);
  const totalRecogidas = movimientos.filter((m) => m.tipo === 'RECOGIDA').reduce((s, m) => s + m.monto, 0);
  const efectivoDisponible = totalEfectivo + totalIngresos - totalEgresos - totalRecogidas;
  const valorEsperado = (apertura.valorInicial || 0) + efectivoDisponible;

  // Desglose por forma de pago para el cuadre. La propina de cada factura se reparte entre sus pagos en proporcion
  // a lo pagado con cada medio, para saber cuanto del datafono, QR o efectivo es propina.
  const acum = {};
  const propinasPorMedio = {};
  for (const f of todas) {
    const pagos = pagosParaCuadre(f);
    const propinas = propinaPorPago(f.propina, pagos);
    pagos.forEach((p, i) => {
      acum[p.metodo] = (acum[p.metodo] || 0) + p.monto;
      if (propinas[i]) propinasPorMedio[p.metodo] = (propinasPorMedio[p.metodo] || 0) + propinas[i];
    });
  }
  const desglosePagos = Object.entries(acum)
    .map(([metodo, monto]) => ({ metodo, monto: Math.round(monto * 100) / 100, propina: redondear(propinasPorMedio[metodo] || 0) }))
    .sort((a, b) => b.monto - a.monto);

  const medios = formas.filter((forma) => forma.activo || acum[forma.id] != null)
    .map((forma) => ({
      id: forma.id, nombre: forma.formaPago, activo: forma.activo,
      esEfectivo: esMedioEfectivo(forma.id, formas), esperado: 0, propinas: 0,
    }));
  const sinAsignar = [];
  for (const pago of desglosePagos) {
    let medio = medios.find((opcion) => opcion.id === pago.metodo);
    if (!medio && esMedioEfectivo(pago.metodo, formas)) {
      const efectivos = medios.filter((opcion) => opcion.esEfectivo);
      if (efectivos.length === 1) medio = efectivos[0];
    }
    if (medio) {
      medio.esperado = Math.round((medio.esperado + pago.monto) * 100) / 100;
      medio.propinas = redondear(medio.propinas + pago.propina);
    } else sinAsignar.push({ ...pago, esEfectivo: esMedioEfectivo(pago.metodo, formas) });
  }
  for (const pago of sinAsignar) {
    if (/^CR[EÉ]DITO$/.test(pago.metodo)) continue;
    const codigos = pago.metodo.split('/');
    const candidatos = medios.filter((medio) => codigos.includes(medio.id));
    for (const medio of candidatos.length ? candidatos : medios.filter((opcion) => opcion.esEfectivo === pago.esEfectivo)) {
      medio.esperado = null;
    }
  }
  // Recogidas y egresos se pagan con el efectivo producido en ventas (no con la base); con varios medios de
  // efectivo no se sabe de cual salieron.
  const retirosEfectivo = totalRecogidas + totalEgresos;
  if (retirosEfectivo > 0) {
    const efectivos = medios.filter((medio) => medio.esEfectivo);
    if (efectivos.length === 1 && efectivos[0].esperado !== null) efectivos[0].esperado = redondear(efectivos[0].esperado - retirosEfectivo);
    else efectivos.forEach((medio) => { medio.esperado = null; });
  }
  medios.sort((a, b) => a.nombre.localeCompare(b.nombre));

  return {
    numFacturas: todas.length,
    totalVentas: Math.round(totalVentas * 100) / 100,
    totalPropinas: Math.round(totalPropinas * 100) / 100,
    totalEfectivo: Math.round(totalEfectivo * 100) / 100,
    totalIngresos: Math.round(totalIngresos * 100) / 100,
    totalEgresos: Math.round(totalEgresos * 100) / 100,
    totalRecogidas: redondear(totalRecogidas),
    efectivoDisponible: redondear(efectivoDisponible),
    // Efectivo de ventas fuera de la base: los ingresos se cuentan como base (igual que en el cierre).
    efectivoFueraBase: redondear(totalEfectivo - totalEgresos - totalRecogidas),
    valorEsperado: Math.round(valorEsperado * 100) / 100,
    desglosePagos,
    medios,
    sinAsignar,
    movimientos,
  };
}

// La recogida se pide cuando el efectivo FUERA de la base llega al tope (ej. $1.000.000), y es exacta:
// se recoge el tope y en la caja quedan la base y lo que sobre. Por debajo del tope (recogida voluntaria)
// se recoge lo que haya fuera de la base.
export function estadoRecogida(apertura, cuadre) {
  const avisos = Math.min(MAX_AVISOS_RECOGIDA, apertura.avisosRecogida || 0);
  const fueraBase = redondear(Math.max(0, cuadre.efectivoFueraBase ?? cuadre.efectivoDisponible ?? 0));
  const requiere = fueraBase >= TOPE_RECOGIDA;
  return {
    tope: TOPE_RECOGIDA,
    base: redondear((apertura.valorInicial || 0) + (cuadre.totalIngresos || 0)),
    efectivoDisponible: fueraBase,
    montoRecogida: requiere ? TOPE_RECOGIDA : fueraBase,
    requiere,
    avisos: requiere ? avisos : 0,
    maxAvisos: MAX_AVISOS_RECOGIDA,
    obligatorio: requiere && avisos >= MAX_AVISOS_RECOGIDA,
  };
}

// Indica si la apertura ya agoto los avisos y debe registrar la recogida antes de facturar.
export async function recogidaObligatoriaPendiente(apertura) {
  if ((apertura?.avisosRecogida || 0) < MAX_AVISOS_RECOGIDA) return false;
  try {
    return estadoRecogida(apertura, await calcularCuadre(apertura)).obligatorio;
  } catch (error) {
    // Un dato historico inconsistente no debe detener las ventas; el cierre lo reportara.
    console.error('No se pudo calcular la recogida obligatoria', apertura.id, error.message);
    return false;
  }
}

// Listar aperturas (filtros opcionales ?cajaId= &usuarioId= &estado=)
router.get('/', wrap(async (req, res) => {
  const { cajaId, usuarioId, estado } = req.query;
  const where = {
    ...(cajaId && { cajaId: String(cajaId) }),
    ...(usuarioId && { usuarioId: String(usuarioId) }),
    ...(estado && { estado: String(estado) }),
  };
  const aperturas = await prisma.aperturaCaja.findMany({
    where: Object.keys(where).length ? where : undefined,
    include: conRelaciones,
    orderBy: { fechaApertura: 'desc' },
  });
  res.json(aperturas);
}));

// Apertura de caja activa (ABIERTA). Prefiere la del usuario en sesion.
router.get('/activa', wrap(async (req, res) => {
  const uid = req.usuario.id;
  let ap = null;
  if (uid) {
    ap = await prisma.aperturaCaja.findFirst({
      where: { estado: 'ABIERTA', usuarioId: String(uid) },
      include: conRelaciones,
      orderBy: { fechaApertura: 'desc' },
    });
  }
  if (!ap) {
    ap = await prisma.aperturaCaja.findFirst({
      where: { estado: 'ABIERTA' },
      include: conRelaciones,
      orderBy: { fechaApertura: 'desc' },
    });
  }
  res.json(ap);
}));

// Cuentas contables activas para los movimientos de caja (egresos: gasto/costo; ingresos: las demas). Solo lectura:
// el cajero las necesita para registrar ingresos y egresos sin tener acceso al modulo de Cuentas contables.
router.get('/cuentas-egreso', wrap(async (req, res) => {
  const cuentas = await prisma.cuentaContable.findMany({ where: { activo: true }, orderBy: { codigo: 'asc' } });
  res.json(cuentas.map(({ id, codigo, nombre, tipo, activo }) => ({ id, codigo, nombre, tipo, activo })));
}));

router.get('/:id', wrap(async (req, res) => {
  const ap = await prisma.aperturaCaja.findUnique({ where: { id: String(req.params.id) }, include: conRelaciones });
  if (!ap) return res.status(404).json({ error: 'Apertura no encontrada' });
  res.json(ap);
}));

// Estado de la recogida parcial: efectivo en caja sin la base frente al tope.
router.get('/:id/recogida', wrap(async (req, res) => {
  const ap = await prisma.aperturaCaja.findUnique({ where: { id: String(req.params.id) } });
  if (!ap) return res.status(404).json({ error: 'Apertura no encontrada' });
  res.json(estadoRecogida(ap, await calcularCuadre(ap)));
}));

// Registra que se mostro un aviso de recogida (maximo 3; el tercero es obligatorio).
router.post('/:id/recogida/aviso', wrap(async (req, res) => {
  const id = String(req.params.id);
  const ap = await prisma.aperturaCaja.findUnique({ where: { id } });
  if (!ap) return res.status(404).json({ error: 'Apertura no encontrada' });
  if (ap.estado !== 'ABIERTA') return res.status(400).json({ error: 'La caja no está abierta' });
  const estado = estadoRecogida(ap, await calcularCuadre(ap));
  if (!estado.requiere) {
    if (ap.avisosRecogida) await prisma.aperturaCaja.updateMany({ where: { id }, data: { avisosRecogida: 0 } });
    return res.json(estado);
  }
  await prisma.aperturaCaja.updateMany({
    where: { id, avisosRecogida: { lt: MAX_AVISOS_RECOGIDA } },
    data: { avisosRecogida: { increment: 1 } },
  });
  const actualizada = await prisma.aperturaCaja.findUnique({ where: { id } });
  res.json(estadoRecogida(actualizada, { efectivoFueraBase: estado.efectivoDisponible, totalIngresos: estado.base - (ap.valorInicial || 0) }));
}));

// Recogida exacta: el tope si se llego a el (si no, lo que haya fuera de la base); el monto lo calcula el servidor.
router.post('/:id/recogidas', wrap(async (req, res) => {
  const id = String(req.params.id);
  const ap = await prisma.aperturaCaja.findUnique({ where: { id } });
  if (!ap) return res.status(404).json({ error: 'Apertura no encontrada' });
  if (ap.estado !== 'ABIERTA') return res.status(400).json({ error: 'La caja debe estar abierta para registrar la recogida' });
  const motivo = String(req.body?.motivo || '').trim() || 'Recogida parcial';
  if (motivo.length > 250) return res.status(400).json({ error: 'El motivo admite hasta 250 caracteres' });
  const estado = estadoRecogida(ap, await calcularCuadre(ap));
  const monto = estado.montoRecogida;
  if (!(monto > 0)) return res.status(400).json({ error: 'No hay efectivo fuera de la base para recoger.' });
  const movimiento = await prisma.movimientoCaja.create({
    data: { aperturaId: id, usuarioId: req.usuario.id, cuentaContableId: null, tipo: 'RECOGIDA', monto, motivo },
  });
  await prisma.aperturaCaja.updateMany({ where: { id }, data: { avisosRecogida: 0 } });
  await auditar({ req, accion: 'CREAR', entidad: 'movimiento_caja', entidadId: movimiento.id, detalle: `RECOGIDA ${monto} • ${motivo}` });
  const restante = { efectivoFueraBase: estado.efectivoDisponible - monto, totalIngresos: estado.base - (ap.valorInicial || 0) };
  res.status(201).json({ movimiento, ...estadoRecogida({ ...ap, avisosRecogida: 0 }, restante) });
}));

// Facturas del turno pagadas con un medio (?metodo=TRE), para revisar diferencias del cierre.
router.get('/:id/facturas-medio', wrap(async (req, res) => {
  const ap = await prisma.aperturaCaja.findUnique({ where: { id: String(req.params.id) } });
  if (!ap) return res.status(404).json({ error: 'Apertura no encontrada' });
  const metodo = String(req.query.metodo || '').trim();
  if (!metodo) return res.status(400).json({ error: 'Indica el medio de pago' });
  const where = { aperturaId: ap.id };
  const select = {
    id: true, total: true, propina: true, metodoPago: true, credito: true, prefijo: true, numeroFactura: true, createdAt: true,
    usuario: { select: { nombre: true, usuario: true } },
    pagos: { where: { formaPago: { not: null } }, select: { formaPago: true, monto: true } },
  };
  const [facturas, ventas, formas] = await Promise.all([
    prisma.factura.findMany({ where, select }),
    prisma.facturaVenta.findMany({ where, select }),
    prisma.formaPago.findMany({ select: { id: true, formaPago: true, formaPagoDian: true, activo: true } }),
  ]);
  res.json(facturasDelMedio([...facturas, ...ventas], metodo, formas));
}));

// Preview del cuadre (base + efectivo del turno). No modifica nada.
router.get('/:id/cuadre', wrap(async (req, res) => {
  const ap = await prisma.aperturaCaja.findUnique({ where: { id: String(req.params.id) } });
  if (!ap) return res.status(404).json({ error: 'Apertura no encontrada' });
  const cuadre = await calcularCuadre(ap);
  res.json({ valorInicial: ap.valorInicial, ...cuadre });
}));

// Arma el resumen de la tirilla de cierre a partir de lo que ya se consulto (funcion pura, se prueba sola).
export function armarResumenCierre({ apertura, cuadre, documentos = [], detalles = [], devoluciones = [] }) {
  const sumar = (lista, campo) => redondear(lista.reduce((suma, item) => suma + (Number(item[campo]) || 0), 0));
  const contado = documentos.filter((doc) => !doc.credito);
  const credito = documentos.filter((doc) => doc.credito);

  // Rango de consecutivos por prefijo (ej. FE 120 a FE 150).
  const rangos = new Map();
  for (const doc of documentos) {
    const prefijo = doc.prefijo || '';
    const rango = rangos.get(prefijo) || { prefijo, desde: doc.numeroFactura, hasta: doc.numeroFactura, cantidad: 0 };
    rango.desde = Math.min(rango.desde, doc.numeroFactura);
    rango.hasta = Math.max(rango.hasta, doc.numeroFactura);
    rango.cantidad += 1;
    rangos.set(prefijo, rango);
  }

  const productos = new Map();
  const promociones = new Map();
  for (const linea of detalles) {
    const nombre = linea.productoNombre || linea.productoCodigo || 'Producto';
    const clave = linea.productoCodigo || nombre;
    const fila = productos.get(clave) || { nombre, unidad: linea.unidad || 'U', cantidad: 0, valor: 0 };
    fila.cantidad += Number(linea.cantidad) || 0;
    fila.valor += Number(linea.total) || 0;
    productos.set(clave, fila);
    if (Number(linea.descuento) > 0) {
      const promo = linea.promocion || 'Descuento';
      promociones.set(promo, (promociones.get(promo) || 0) + Number(linea.descuento));
    }
  }
  const masVendidos = [...productos.values()]
    .map((fila) => ({ ...fila, cantidad: Math.round(fila.cantidad * 1000) / 1000, valor: redondear(fila.valor) }))
    .sort((a, b) => b.valor - a.valor || b.cantidad - a.cantidad)
    .slice(0, 5);

  const nombreMedio = (metodo) => cuadre.medios.find((medio) => medio.id === metodo)?.nombre
    || (/^CR[EÉ]DITO$/i.test(metodo) ? 'Crédito' : metodo);
  const base = cuadre.cuadreMedios?.base;

  return {
    numeroCierre: apertura.numeroCierre ?? null,
    caja: apertura.caja?.nombre || 'Caja',
    cajero: apertura.usuario?.nombre || apertura.usuario?.usuario || '',
    fechaApertura: apertura.fechaApertura,
    fechaCierre: apertura.fechaCierre,
    estado: apertura.estado,
    valorInicial: apertura.valorInicial || 0,
    facturas: {
      cantidad: documentos.length,
      contado: { cantidad: contado.length, total: sumar(contado, 'total') },
      credito: { cantidad: credito.length, total: sumar(credito, 'total') },
      rangos: [...rangos.values()].sort((a, b) => a.prefijo.localeCompare(b.prefijo)),
    },
    totalVentas: cuadre.totalVentas,
    totalPropinas: cuadre.totalPropinas,
    formasPago: cuadre.desglosePagos.map((pago) => ({ metodo: pago.metodo, nombre: nombreMedio(pago.metodo), monto: pago.monto, propina: pago.propina || 0 })),
    salidasEfectivo: (cuadre.movimientos || [])
      .filter((m) => m.tipo === 'RECOGIDA' || m.tipo === 'EGRESO')
      .sort((a, b) => (a.tipo === b.tipo ? new Date(a.fecha) - new Date(b.fecha) : a.tipo === 'EGRESO' ? -1 : 1))
      .map((m) => ({ tipo: m.tipo, fecha: m.fecha, monto: redondear(m.monto), motivo: m.motivo || '', usuario: m.usuario?.usuario || '' })),
    descuentos: {
      total: redondear([...promociones.values()].reduce((suma, valor) => suma + valor, 0)),
      porPromocion: [...promociones.entries()].map(([nombre, valor]) => ({ nombre, valor: redondear(valor) })).sort((a, b) => b.valor - a.valor),
    },
    devoluciones: {
      cantidad: devoluciones.length,
      total: sumar(devoluciones, 'total'),
      lista: devoluciones.map((dev) => ({
        documento: `${dev.prefijo || ''}${dev.prefijo ? '-' : ''}${dev.numero}`, factura: `${dev.facturaPrefijo || ''}${dev.facturaPrefijo ? '-' : ''}${dev.facturaNumero}`, total: redondear(dev.total || 0),
      })),
    },
    masVendidos,
    unidadesVendidas: Math.round(detalles.reduce((suma, linea) => suma + (Number(linea.cantidad) || 0), 0) * 1000) / 1000,
    movimientos: { ingresos: cuadre.totalIngresos, egresos: cuadre.totalEgresos, recogidas: cuadre.totalRecogidas },
    efectivoVentas: cuadre.totalEfectivo,
    valorEsperado: apertura.estado === 'CERRADA' && apertura.valorEsperado != null ? apertura.valorEsperado : cuadre.valorEsperado,
    valorContado: apertura.valorContado ?? null,
    diferencia: apertura.diferencia ?? null,
    baseContada: base?.contado ?? null,
    observacion: apertura.observacionCierre || null,
    cruces: Array.isArray(apertura.cuadreMedios?.cruces) ? apertura.cuadreMedios.cruces : [],
    // Efecto de los cruces sobre el efectivo (para que la tirilla sume hasta el esperado guardado al cerrar).
    ajusteCruceEfectivo: redondear((apertura.cuadreMedios?.cruces || []).reduce((suma, c) => {
      const esEfectivo = (id) => (apertura.cuadreMedios?.medios || []).some((m) => m.id === id && m.esEfectivo);
      return suma + (esEfectivo(c.hacia) ? c.monto : 0) - (esEfectivo(c.desde) ? c.monto : 0);
    }, 0)),
  };
}

// Resumen del turno para la tirilla de cierre (se puede reimprimir despues de cerrada).
router.get('/:id/resumen-cierre', wrap(async (req, res) => {
  const ap = await prisma.aperturaCaja.findUnique({ where: { id: String(req.params.id) }, include: conRelaciones });
  if (!ap) return res.status(404).json({ error: 'Apertura no encontrada' });
  const where = { aperturaId: ap.id };
  const select = { id: true, credito: true, total: true, prefijo: true, numeroFactura: true };
  const camposLinea = { productoCodigo: true, productoNombre: true, unidad: true, cantidad: true, total: true, descuento: true, promocion: true };
  const [cuadre, facturas, ventas, devoluciones] = await Promise.all([
    calcularCuadre(ap),
    prisma.factura.findMany({ where, select }),
    prisma.facturaVenta.findMany({ where, select }),
    prisma.devolucion.findMany({ where, select: { prefijo: true, numero: true, total: true, facturaPrefijo: true, facturaNumero: true }, orderBy: { numero: 'asc' } }).catch(() => []),
  ]);
  const [lineasFactura, lineasVenta] = await Promise.all([
    facturas.length ? prisma.facturaDetalle.findMany({ where: { facturaId: { in: facturas.map((f) => f.id) } }, select: camposLinea }) : [],
    ventas.length ? prisma.facturaVentaDetalle.findMany({ where: { facturaVentaId: { in: ventas.map((f) => f.id) } }, select: camposLinea }) : [],
  ]);
  res.json(armarResumenCierre({
    apertura: ap,
    cuadre: { ...cuadre, cuadreMedios: ap.cuadreMedios },
    documentos: [...facturas, ...ventas],
    detalles: [...lineasFactura, ...lineasVenta],
    devoluciones,
  }));
}));

// Abrir caja (crea la apertura en estado ABIERTA)
router.post('/', wrap(async (req, res) => {
  const { cajaId, valorInicial } = req.body;
  const uid = req.usuario.id;
  const ap = await prisma.aperturaCaja.create({
    data: {
      cajaId: cajaId ? String(cajaId) : null,
      usuarioId: uid ? String(uid) : null,
      valorInicial: Number(valorInicial) || 0,
      estado: 'ABIERTA',
    },
    include: conRelaciones,
  });
  await auditar({ req, accion: 'CREAR', entidad: 'apertura_caja', entidadId: ap.id, detalle: `Apertura ${ap.caja?.nombre || 'caja'} con ${ap.valorInicial}` });
  res.status(201).json(ap);
}));

router.post('/:id/movimientos', wrap(async (req, res) => {
  const apertura = await prisma.aperturaCaja.findUnique({ where: { id: String(req.params.id) } });
  if (!apertura) return res.status(404).json({ error: 'Apertura no encontrada' });
  if (apertura.estado !== 'ABIERTA') return res.status(400).json({ error: 'La caja debe estar abierta para registrar movimientos' });

  const tipo = String(req.body?.tipo || '').trim().toUpperCase();
  const monto = Number(req.body?.monto);
  const motivo = String(req.body?.motivo || '').trim();
  const cuentaContableId = req.body?.cuentaContableId ? String(req.body.cuentaContableId) : null;
  if (!['INGRESO', 'EGRESO'].includes(tipo)) return res.status(400).json({ error: 'Tipo de movimiento inválido' });
  if (!Number.isFinite(monto) || monto <= 0) return res.status(400).json({ error: 'Ingresa un monto mayor que cero' });
  if (!motivo || motivo.length > 250) return res.status(400).json({ error: 'Ingresa un motivo de hasta 250 caracteres' });
  if (tipo === 'EGRESO' && !cuentaContableId) return res.status(400).json({ error: 'Selecciona una cuenta contable para el egreso' });

  if (cuentaContableId) {
    const cuenta = await prisma.cuentaContable.findUnique({ where: { id: cuentaContableId } });
    const esGasto = ['GASTO', 'COSTO'].includes(String(cuenta?.tipo || '').toUpperCase());
    if (!cuenta || !cuenta.activo || (tipo === 'EGRESO' ? !esGasto : esGasto)) {
      return res.status(400).json({ error: tipo === 'EGRESO'
        ? 'La cuenta seleccionada no es una cuenta activa de gasto o costo'
        : 'La cuenta seleccionada no es una cuenta activa para ingresos' });
    }
  }

  const movimiento = await prisma.movimientoCaja.create({
    data: { aperturaId: apertura.id, usuarioId: req.usuario.id, cuentaContableId, tipo, monto, motivo },
    include: {
      usuario: { select: { usuario: true, nombre: true } },
      cuentaContable: { select: { codigo: true, nombre: true } },
      apertura: { select: { caja: { select: { nombre: true } } } },
    },
  });
  await auditar({ req, accion: 'CREAR', entidad: 'movimiento_caja', entidadId: movimiento.id, detalle: `${tipo} ${monto} • ${motivo}` });
  // Para la tirilla del egreso: total de egresos del turno con este incluido.
  const totales = await prisma.movimientoCaja.aggregate({ where: { aperturaId: apertura.id, tipo }, _sum: { monto: true }, _count: true });
  res.status(201).json({ ...movimiento, totalTipoTurno: totales._sum.monto || 0, cantidadTipoTurno: totales._count || 0 });
}));

// Cerrar caja (marca fechaCierre y estado CERRADA)
// Cruce entre medios al cerrar: "$monto registrados en `desde` entraron en realidad por `hacia`" (ej. una factura
// marcada en efectivo que se pago con datafono). Ajusta lo esperado de cada medio y, si toca efectivo, el esperado
// en caja. Devuelve los medios ajustados, el ajuste al efectivo y los cruces normalizados.
export function aplicarCruces(medios, cruces = []) {
  if (!Array.isArray(cruces)) throw Object.assign(new Error('Cruces inválidos'), { status: 400 });
  if (cruces.length > 5) throw Object.assign(new Error('Máximo 5 cruces por cierre'), { status: 400 });
  const ajustados = medios.map((medio) => ({ ...medio }));
  let ajusteEfectivo = 0;
  const normalizados = cruces.map((cruce) => {
    const desde = ajustados.find((medio) => medio.id === cruce?.desde);
    const hacia = ajustados.find((medio) => medio.id === cruce?.hacia);
    const monto = Math.round(Number(cruce?.monto) * 100) / 100;
    const motivo = String(cruce?.motivo || '').trim().slice(0, 250);
    if (!desde || !hacia || desde.id === hacia.id) throw Object.assign(new Error('Elige dos medios de pago distintos para el cruce'), { status: 400 });
    if (!(monto > 0)) throw Object.assign(new Error('El valor del cruce debe ser mayor que cero'), { status: 400 });
    if (desde.esperado == null || hacia.esperado == null) throw Object.assign(new Error('No se puede cruzar un medio sin esperado disponible'), { status: 400 });
    if (motivo.length < 5) throw Object.assign(new Error('Escribe el motivo del cruce'), { status: 400 });
    desde.esperado = redondear(desde.esperado - monto);
    hacia.esperado = redondear(hacia.esperado + monto);
    ajusteEfectivo += (hacia.esEfectivo ? monto : 0) - (desde.esEfectivo ? monto : 0);
    return { desde: desde.id, desdeNombre: desde.nombre, hacia: hacia.id, haciaNombre: hacia.nombre, monto, motivo };
  });
  return { medios: ajustados, ajusteEfectivo: redondear(ajusteEfectivo), cruces: normalizados };
}

// Supervisor: ADMIN o quien administra usuarios/roles, activo y con la clave correcta (null si no).
async function supervisorValido(usuario, password) {
  const nombre = String(usuario || '').trim();
  if (!nombre || typeof password !== 'string' || !password) return null;
  const supervisor = await prisma.usuario.findFirst({
    where: { usuario: { equals: nombre, mode: 'insensitive' } },
    select: {
      id: true, usuario: true, activo: true, passwordHash: true,
      roles: { select: { rol: { select: { nombre: true, permisos: { select: { permiso: { select: { codigo: true } } } } } } } },
    },
  });
  const permisos = supervisor?.roles.flatMap(({ rol }) => rol.permisos.map(({ permiso }) => permiso.codigo)) || [];
  const esSupervisor = supervisor?.roles.some(({ rol }) => rol.nombre === 'ADMIN') || permisos.includes('usuarios.editar') || permisos.includes('roles.editar');
  return supervisor?.activo && esSupervisor && contrasenaCoincide(password, supervisor.passwordHash) ? supervisor : null;
}

router.post('/:id/cerrar', wrap(async (req, res) => {
  try {
    const actual = await prisma.aperturaCaja.findUnique({ where: { id: String(req.params.id) } });
    if (!actual) return res.status(404).json({ error: 'Apertura no encontrada' });
    if (actual.estado === 'CERRADA') return res.status(400).json({ error: 'La caja ya está cerrada' });

    const cuadre = await calcularCuadre(actual);
    let crucesAplicados = [];
    let autorizaCruces = null;
    if (Array.isArray(req.body?.cruces) && req.body.cruces.length) {
      autorizaCruces = await supervisorValido(req.body.supervisor?.usuario, req.body.supervisor?.password);
      if (!autorizaCruces) {
        await new Promise((resolve) => setTimeout(resolve, 700));
        return res.status(401).json({ error: 'Credenciales de supervisor incorrectas para el cruce entre medios' });
      }
      const { medios, ajusteEfectivo, cruces } = aplicarCruces(cuadre.medios, req.body.cruces);
      cuadre.medios = medios;
      cuadre.totalEfectivo = redondear(cuadre.totalEfectivo + ajusteEfectivo);
      cuadre.valorEsperado = redondear(cuadre.valorEsperado + ajusteEfectivo);
      crucesAplicados = cruces.map((cruce) => ({ ...cruce, autorizadoPor: autorizaCruces.usuario }));
    }
    let cuadreMedios;
    const contadoRaw = req.body?.valorContado;
    let valorContado = contadoRaw === undefined || contadoRaw === null || contadoRaw === '' ? null : Number(contadoRaw);
    if (valorContado != null && (!Number.isFinite(valorContado) || valorContado < 0)) {
      return res.status(400).json({ error: 'El efectivo contado debe ser un valor válido no negativo' });
    }
    if (req.body?.conteoMedios !== undefined) {
      const { base, medios: conteos } = req.body.conteoMedios || {};
      if (!Array.isArray(conteos) || conteos.length !== cuadre.medios.length
        || new Set(conteos.map((item) => item?.id)).size !== conteos.length
        || conteos.some((item) => !item || !cuadre.medios.some((medio) => medio.id === item.id))) {
        return res.status(400).json({ error: 'Los medios de pago cambiaron. Vuelve a abrir el cuadre.' });
      }
      const importeValido = (valor) => valor === null || (typeof valor === 'number' && Number.isFinite(valor)
        && valor >= 0 && Number.isSafeInteger(Math.round(valor * 100)) && Math.abs(valor * 100 - Math.round(valor * 100)) < 0.000001);
      if (!importeValido(base) || conteos.some((item) => !importeValido(item.contado))) {
        return res.status(400).json({ error: 'Los valores contados deben ser no negativos y tener máximo dos decimales' });
      }
      // La base solo suma ingresos: los egresos se descuentan del efectivo producido (ver calcularCuadre).
      const baseEsperada = Math.round((actual.valorInicial + cuadre.totalIngresos) * 100) / 100;
      const medios = cuadre.medios.map((medio) => {
        const contado = conteos.find((item) => item.id === medio.id).contado;
        return { ...medio, contado, diferencia: contado === null || medio.esperado === null ? null : Math.round((contado - medio.esperado) * 100) / 100 };
      });
      cuadreMedios = {
        base: { esperado: baseEsperada, contado: base, diferencia: base === null ? null : Math.round((base - baseEsperada) * 100) / 100 },
        medios,
        sinAsignar: cuadre.sinAsignar,
        ...(crucesAplicados.length && { cruces: crucesAplicados }),
      };
      const efectivos = medios.filter((medio) => medio.esEfectivo);
      const efectivoSinAsignar = cuadre.sinAsignar.some((pago) => pago.esEfectivo);
      valorContado = base === null || efectivos.some((medio) => medio.contado === null) || efectivoSinAsignar
        ? null : Math.round((base + efectivos.reduce((suma, medio) => suma + medio.contado, 0)) * 100) / 100;
    }
    const diferencia = valorContado == null ? null : Math.round((valorContado - cuadre.valorEsperado) * 100) / 100;

    const datosCierre = {
      fechaCierre: new Date(),
      estado: 'CERRADA',
      totalVentas: cuadre.totalVentas,
      totalEfectivo: cuadre.totalEfectivo,
      valorEsperado: cuadre.valorEsperado,
      valorContado,
      diferencia,
      observacionCierre: req.body?.observacion ? String(req.body.observacion) : null,
      ...(cuadreMedios !== undefined && { cuadreMedios }),
    };
    // Consecutivo del cierre: el siguiente al mayor; si otra caja toma el mismo numero a la vez, se reintenta.
    let ap;
    for (let intento = 0; ; intento += 1) {
      const { _max } = await prisma.aperturaCaja.aggregate({ _max: { numeroCierre: true } });
      try {
        ap = await prisma.aperturaCaja.update({
          where: { id: String(req.params.id) },
          data: { ...datosCierre, numeroCierre: (_max.numeroCierre || 0) + 1 },
          include: conRelaciones,
        });
        break;
      } catch (error) {
        if (error.code !== 'P2002' || intento >= 4) throw error;
      }
    }
    await auditar({ req, accion: 'CERRAR', entidad: 'apertura_caja', entidadId: ap.id, detalle: `Cierre ${ap.caja?.nombre || 'caja'} • esperado ${cuadre.valorEsperado}${valorContado != null ? ` • contado ${valorContado} • dif ${diferencia}` : ''}` });
    for (const cruce of crucesAplicados) {
      await auditar({
        req, usuarioId: autorizaCruces.id, accion: 'EDITAR', entidad: 'cruce_medios_cierre', entidadId: ap.id,
        detalle: `${cruce.monto} de ${cruce.desde} a ${cruce.hacia} · autorizó ${cruce.autorizadoPor} · ${cruce.motivo}`.slice(0, 500),
      });
    }
    res.json(ap);
  } catch (e) {
    if (e.code === 'P2025') return res.status(404).json({ error: 'Apertura no encontrada' });
    throw e;
  }
}));

// Cruce entre medios sobre una caja YA cerrada (ej. se cerro sin cruzar un sobrante de datafono con el faltante
// de efectivo). Con supervisor y motivo: recalcula esperados y diferencias del cierre y queda marcado y auditado.
router.post('/:id/cruces', wrap(async (req, res) => {
  const ap = await prisma.aperturaCaja.findUnique({ where: { id: String(req.params.id) } });
  if (!ap) return res.status(404).json({ error: 'Apertura no encontrada' });
  if (ap.estado !== 'CERRADA') return res.status(400).json({ error: 'Con la caja abierta, el cruce se hace en la ventana de cierre' });
  const guardado = ap.cuadreMedios;
  if (!Array.isArray(guardado?.medios)) return res.status(409).json({ error: 'Este cierre no tiene conteo por medios para cruzar' });
  const autoriza = await supervisorValido(req.body?.supervisor?.usuario, req.body?.supervisor?.password);
  if (!autoriza) {
    await new Promise((resolve) => setTimeout(resolve, 700));
    return res.status(401).json({ error: 'Credenciales de supervisor incorrectas' });
  }
  const { medios, ajusteEfectivo, cruces } = aplicarCruces(guardado.medios, [req.body?.cruce]);
  const mediosRecalculados = medios.map((medio) => ({
    ...medio,
    diferencia: medio.contado == null || medio.esperado == null ? null : redondear(medio.contado - medio.esperado),
  }));
  const valorEsperado = ap.valorEsperado == null ? null : redondear(ap.valorEsperado + ajusteEfectivo);
  const cruce = { ...cruces[0], autorizadoPor: autoriza.usuario, posterior: true, fecha: new Date().toISOString() };
  const actualizada = await prisma.aperturaCaja.update({
    where: { id: ap.id },
    data: {
      cuadreMedios: { ...guardado, medios: mediosRecalculados, cruces: [...(guardado.cruces || []), cruce] },
      valorEsperado,
      totalEfectivo: ap.totalEfectivo == null ? null : redondear(ap.totalEfectivo + ajusteEfectivo),
      diferencia: ap.valorContado == null || valorEsperado == null ? ap.diferencia : redondear(ap.valorContado - valorEsperado),
    },
    include: conRelaciones,
  });
  await auditar({
    req, usuarioId: autoriza.id, accion: 'EDITAR', entidad: 'cruce_medios_cierre', entidadId: ap.id,
    detalle: `Posterior al cierre N.º ${ap.numeroCierre ?? ''}: ${cruce.monto} de ${cruce.desde} a ${cruce.hacia} · autorizó ${autoriza.usuario} · ${cruce.motivo}`.slice(0, 500),
  });
  res.json(actualizada);
}));

router.put('/:id', wrap(async (req, res) => {
  const { cajaId, usuarioId, valorInicial, fechaApertura, fechaCierre, estado } = req.body;
  try {
    const ap = await prisma.aperturaCaja.update({
      where: { id: String(req.params.id) },
      data: {
        ...(cajaId !== undefined && { cajaId: cajaId ? String(cajaId) : null }),
        ...(usuarioId !== undefined && { usuarioId: usuarioId ? String(usuarioId) : null }),
        ...(valorInicial !== undefined && { valorInicial: Number(valorInicial) || 0 }),
        ...(fechaApertura !== undefined && { fechaApertura: new Date(fechaApertura) }),
        ...(fechaCierre !== undefined && { fechaCierre: fechaCierre ? new Date(fechaCierre) : null }),
        ...(estado !== undefined && { estado: estado ? String(estado) : null }),
      },
      include: conRelaciones,
    });
    await auditar({ req, accion: 'EDITAR', entidad: 'apertura_caja', entidadId: ap.id, detalle: `${ap.caja?.nombre || 'caja'} (${ap.estado})` });
    res.json(ap);
  } catch (e) {
    if (e.code === 'P2025') return res.status(404).json({ error: 'Apertura no encontrada' });
    throw e;
  }
}));

router.delete('/:id', wrap(async (req, res) => {
  const id = String(req.params.id);
  try {
    await prisma.aperturaCaja.delete({ where: { id } });
    await auditar({ req, accion: 'ELIMINAR', entidad: 'apertura_caja', entidadId: id });
    res.status(204).end();
  } catch (e) {
    if (e.code === 'P2025') return res.status(404).json({ error: 'Apertura no encontrada' });
    throw e;
  }
}));

export default router;
