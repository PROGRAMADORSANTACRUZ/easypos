import { Router } from 'express';
import { prisma } from '../prisma.js';
import { auditar } from '../auditoria.js';
import { crearFacturaFactus, enviarCorreoFacturaFactus, factusFetch, motivoRechazoFactus, obtenerFirmaFactus } from '../factus.js';
import { intentarEnvioVentaSiesa } from '../siesaVentas.js';
import { reservarNumeroDocumento } from '../numeracionDocumentos.js';
import { centroPermitido, filtroParesCentros } from '../centrosUsuario.js';
import { calcularInsumosRequeridos, descontarInsumos, validarStockSuficiente } from '../inventarioKits.js';
import { datosPagoRecibido, validarPagosActivos } from '../pagosFactura.js';
import { itemsDeInventarioNormal, validarSinSolicitudesMesa00Pendientes } from '../stockMesa00.js';
import { crearLineaPropina } from '../facturaLineas.js';
import { recogidaObligatoriaPendiente, MENSAJE_RECOGIDA_OBLIGATORIA } from './aperturas.js';
import { contrasenaCoincide } from './usuarios.js';
import { mejorPromocion, valorBrutoLinea } from '../promocionesMotor.js';
import { rangoDiasColombia } from '../fechaColombia.js';

const router = Router();
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

const redondear = (n) => Math.round(n * 100) / 100;
// El impuesto y la base se guardan en pesos enteros (sin decimales); el total de la linea no cambia.
export const impuestoSobrePrecio = (precio, porcentaje, incluido = false) =>
  Math.round(precio * porcentaje / (incluido ? 100 + porcentaje : 100));

// Calcula la fecha de vencimiento sumando los dias de credito a hoy.
const calcularVence = (dias) => {
  const d = Number(dias);
  if (!d || d <= 0) return null;
  const f = new Date();
  f.setDate(f.getDate() + d);
  return f;
};

// Reserva el consecutivo del submodulo en la misma transaccion que crea la factura.
async function asignarNumeracion(tx, electronica = true, companiaCodigo, centroOperacionCodigo) {
  const clase = electronica ? 'FACTURA ELECTRONICA DE VENTA' : 'FACTURA DE VENTA (NO ELECTRONICA)';
  const cabecera = electronica ? tx.facturaCabecera : tx.facturaVentaCabecera;
  const ocupado = cabecera?.findFirst
    ? async (numero, tipo) => Boolean(await cabecera.findFirst({
      where: {
        companiaCodigo: tipo.companiaCodigo,
        centroOperacionCodigo: tipo.centroOperacionCodigo,
        tipoDocumentoCodigo: tipo.codigo,
        numeroFactura: numero,
      },
      select: { numeroFactura: true },
    }))
    : undefined;
  const reserva = await reservarNumeroDocumento(tx, clase, { companiaCodigo, centroOperacionCodigo, ocupado });
  return { ...reserva, numeroFactura: String(reserva.consecutivo) };
}

function validarCentroFacturacion(req, res, companiaCodigo, centroOperacionCodigo) {
  if (!companiaCodigo || !centroOperacionCodigo) {
    res.status(400).json({ error: 'Selecciona compañía y centro de operaciones antes de facturar' });
    return false;
  }
  if (!centroPermitido(req.usuario?.centrosOperacion, companiaCodigo, centroOperacionCodigo)) {
    res.status(403).json({ error: 'No tienes asignado este centro de operaciones' });
    return false;
  }
  return true;
}

function filtroCentrosUsuario(usuario) {
  return filtroParesCentros(usuario?.centrosOperacion);
}

// Resuelve el cliente de una factura. Por defecto "Consumidor Final".
// Sin cliente elegido la factura va SIEMPRE a Consumidor Final (222222222222), en mayuscula.
export const CONSUMIDOR_FINAL = { documento: '222222222222', nombre: 'CONSUMIDOR FINAL' };

async function resolverCliente(clienteId, sucursalClienteId) {
  if (clienteId == null || clienteId === '') {
    // Se enlaza al cliente Consumidor Final registrado (si existe) para que la factura quede con su NIT.
    const generico = await prisma.cliente.findFirst({
      where: { OR: [{ numeroDocumento: { in: ['222222222222', '222222222'] } }, { documento: { in: ['222222222222', '222222222'] } }] },
      select: { id: true },
    }).catch(() => null);
    return {
      clienteId: generico?.id || null,
      nombre: CONSUMIDOR_FINAL.nombre,
      numeroDocumentoCliente: CONSUMIDOR_FINAL.documento,
      nombreCliente: CONSUMIDOR_FINAL.nombre,
      sucursalCliente: null,
      telefonoCliente: null,
      direccionCliente: null,
      barrioCliente: null,
      ciudadCliente: null,
      emailCliente: null,
    };
  }
  const c = await prisma.cliente.findUnique({
    where: { id: String(clienteId) },
    include: { sucursales: { where: { activo: true }, orderBy: { createdAt: 'asc' } } },
  });
  if (!c) return resolverCliente(null);
  const nombre = String(c.razonSocial || c.nombre || CONSUMIDOR_FINAL.nombre).toUpperCase();
  const sucursal = sucursalClienteId
    ? c.sucursales.find((item) => item.id === String(sucursalClienteId))
    : c.sucursales.length === 1 ? c.sucursales[0] : null;
  if (sucursalClienteId && !sucursal) {
    throw Object.assign(new Error('La sucursal seleccionada no pertenece al cliente o está inactiva.'), { status: 400 });
  }
  if (!sucursalClienteId && c.sucursales.length > 1) {
    throw Object.assign(new Error('Selecciona la sucursal del cliente antes de facturar.'), { status: 400 });
  }
  return {
    clienteId: c.id,
    nombre,
    numeroDocumentoCliente: c.numeroDocumento || c.documento || CONSUMIDOR_FINAL.documento,
    nombreCliente: nombre,
    sucursalCliente: sucursal?.nombre || null,
    telefonoCliente: sucursal?.telefono || c.telefono || null,
    direccionCliente: sucursal?.direccion || c.direccion || null,
    barrioCliente: sucursal?.barrio || c.barrio || null,
    ciudadCliente: sucursal?.ciudad || c.ciudad || null,
    emailCliente: sucursal?.email || c.email || null,
  };
}

// Devuelve la apertura de caja ABIERTA (prefiere la del usuario). null si no hay ninguna.
async function aperturaActiva(usuarioId) {
  if (usuarioId) {
    const propia = await prisma.aperturaCaja.findFirst({
      where: { estado: 'ABIERTA', usuarioId: String(usuarioId) },
      orderBy: { fechaApertura: 'desc' },
    });
    if (propia) return propia;
  }
  return prisma.aperturaCaja.findFirst({ where: { estado: 'ABIERTA' }, orderBy: { fechaApertura: 'desc' } });
}

const redondearCentavos = (valor) => Math.round((Number(valor) || 0) * 100);
const desdeCentavos = (valor) => valor / 100;

function repartirCentavos(total, pesos) {
  const centavos = redondearCentavos(total);
  const pesoTotal = pesos.reduce((suma, peso) => suma + peso, 0);
  if (!pesoTotal) return pesos.map(() => 0);
  let asignado = 0;
  return pesos.map((peso, indice) => {
    if (indice === pesos.length - 1) return centavos - asignado;
    const parte = Math.round(centavos * peso / pesoTotal);
    asignado += parte;
    return parte;
  });
}

// Cantidad de un producto repartida entre las partes en proporcion a lo que paga cada una (partes iguales: 1 entre 2 = 0,5
// y 0,5). Antes se repartian unidades enteras y una parte quedaba con cantidad 0 pero con valor, que la DIAN rechaza.
// Unidades: a centesimas (maximo de decimales que acepta la DIAN); productos por peso: al paso de su unidad (ej. gramos).
function repartirCantidad(total, pesosReparto, factorConversion = 1) {
  const factor = Number(factorConversion) > 1 ? Number(factorConversion) : 100;
  const unidades = Math.round(Number(total) * factor);
  const pesoTotal = pesosReparto.reduce((suma, peso) => suma + peso, 0) || pesosReparto.length;
  let asignado = 0;
  const partes = pesosReparto.map((peso, indice) => {
    if (indice === pesosReparto.length - 1) return unidades - asignado;
    const parte = Math.round(unidades * (peso || 0) / pesoTotal);
    asignado += parte;
    return parte;
  });
  // Ninguna parte con valor queda en 0: se le pasa la unidad minima desde la parte mas grande.
  for (let indice = 0; indice < partes.length; indice += 1) {
    if (partes[indice] > 0 || unidades <= 0 || !(pesosReparto[indice] > 0)) continue;
    const mayor = partes.indexOf(Math.max(...partes));
    if (partes[mayor] > 1) { partes[mayor] -= 1; partes[indice] = 1; }
  }
  return partes.map((parte) => parte / factor);
}

// Costo de la linea: costo unitario del producto (calculado de su receta/kit o asignado a mano) x cantidad.
export const costoLinea = (producto, cantidad) => redondear((Number(producto?.costo) || 0) * (Number(cantidad) || 0));

export function calcularLineaPedido(item, electronica, promociones = [], fecha = new Date()) {
  const { total: totalLinea, descuento, promocion } = lineaConPromocion(item.producto, item.precioUnit, item.cantidad, promociones, fecha);
  const impuesto = impuestoSobrePrecio(totalLinea, item.producto.iva || 0, true);
  const subtotal = redondear(totalLinea - impuesto);
  return {
    item,
    productoCodigo: item.producto?.codigo || null,
    productoNombre: item.producto?.nombre || null,
    unidad: item.producto?.unidad?.abreviatura || 'U',
    precioUnitario: Number(item.precioUnit) || 0,
    subtotal,
    impuesto,
    total: totalLinea,
    costo: costoLinea(item.producto, item.cantidad),
    descuento,
    promocion,
  };
}

// Linea con la mejor promocion vigente: el total queda neto y se guarda cuanto se desconto y por que.
export function lineaConPromocion(producto, precio, cantidad, promociones = [], fecha = new Date()) {
  const bruto = valorBrutoLinea(precio, cantidad);
  const mejor = mejorPromocion(promociones, producto, precio, cantidad, fecha);
  const descuento = mejor ? Math.min(bruto, mejor.descuento) : 0;
  return { bruto, descuento, total: redondear(bruto - descuento), promocion: descuento > 0 ? mejor.promocion.nombre : null };
}

const promocionesActivas = (cliente) => cliente.promocion.findMany({ where: { activo: true } }).catch(() => []);

export function crearPartesPedido(pedido, { modo, cantidadPartes, asignaciones, electronica, propina, promociones = [], pesos = null }) {
  const partes = Array.from({ length: cantidadPartes }, (_, indice) => ({
    numero: indice + 1,
    lineas: [],
    subtotal: 0,
    impuesto: 0,
    total: 0,
    propina: 0,
  }));
  const lineasBase = pedido.items.map((item) => calcularLineaPedido(item, electronica, promociones));

  if (modo === 'IGUALES') {
    // pesos: lo que pago cada persona (si los pagos no son iguales pero suman el total); sin pesos, partes iguales.
    const reparto = Array.isArray(pesos) && pesos.length === partes.length ? pesos.map(Number) : partes.map(() => 1);
    for (const linea of lineasBase) {
      const subv = repartirCentavos(linea.subtotal, reparto);
      const ivav = repartirCentavos(linea.impuesto, reparto);
      const descv = repartirCentavos(linea.descuento, reparto);
      const cantidadesPartes = repartirCantidad(
        linea.item.cantidad,
        reparto,
        linea.item.producto?.unidad?.factorConversion,
      );
      partes.forEach((parte, indice) => {
        const subtotalParte = desdeCentavos(subv[indice]);
        const impuestoParte = desdeCentavos(ivav[indice]);
        const totalParte = redondear(subtotalParte + impuestoParte);
        parte.lineas.push({
          pedidoItemId: linea.item.id,
          productoId: linea.item.productoId,
          productoCodigo: linea.item.producto?.codigo || null,
          productoNombre: linea.item.producto?.nombre || null,
          cantidad: cantidadesPartes[indice],
          unidad: linea.item.producto?.unidad?.abreviatura || 'U',
          precioUnitario: linea.precioUnitario,
          subtotal: subtotalParte,
          impuesto: impuestoParte,
          total: totalParte,
          costo: costoLinea(linea.item.producto, cantidadesPartes[indice]),
          descuento: desdeCentavos(descv[indice]),
          promocion: linea.promocion,
        });
        parte.subtotal += subtotalParte;
        parte.impuesto += impuestoParte;
        parte.total += totalParte;
      });
    }
  } else {
    const asignacionesMap = new Map((asignaciones || []).map((a) => [Number(a.pedidoItemId), a.cantidades]));
    for (const linea of lineasBase) {
      const cantidades = asignacionesMap.get(linea.item.id);
      if (!Array.isArray(cantidades) || cantidades.length !== cantidadPartes) {
        throw Object.assign(new Error('Asigna cada producto a una de las partes'), { status: 400 });
      }
      const cantidadesValidas = cantidades.map(Number);
      const factorConversion = Number(linea.item.producto?.unidad?.factorConversion) > 0
        ? Number(linea.item.producto.unidad.factorConversion)
        : 1;
      const cantidadesBase = cantidadesValidas.map((cantidad) => Math.round(cantidad * factorConversion));
      if (cantidadesValidas.some((cantidad, indice) => !Number.isFinite(cantidad) || cantidad < 0
        || Math.abs(cantidad * factorConversion - cantidadesBase[indice]) > 0.000001)
        || cantidadesBase.reduce((suma, cantidad) => suma + cantidad, 0)
          !== Math.round(linea.item.cantidad * factorConversion)) {
        throw Object.assign(new Error(`Las cantidades de ${linea.item.producto.nombre} no coinciden con el pedido`), { status: 400 });
      }
      const subv = repartirCentavos(linea.subtotal, cantidadesValidas);
      const ivav = repartirCentavos(linea.impuesto, cantidadesValidas);
      const descv = repartirCentavos(linea.descuento, cantidadesValidas);
      partes.forEach((parte, indice) => {
        const cantidad = cantidadesValidas[indice];
        if (!cantidad) return;
        const subtotalParte = desdeCentavos(subv[indice]);
        const impuestoParte = desdeCentavos(ivav[indice]);
        const totalParte = redondear(subtotalParte + impuestoParte);
        parte.lineas.push({
          pedidoItemId: linea.item.id,
          productoId: linea.item.productoId,
          productoCodigo: linea.item.producto?.codigo || null,
          productoNombre: linea.item.producto?.nombre || null,
          cantidad,
          unidad: linea.item.producto?.unidad?.abreviatura || 'U',
          precioUnitario: linea.precioUnitario,
          subtotal: subtotalParte,
          impuesto: impuestoParte,
          total: totalParte,
          costo: costoLinea(linea.item.producto, cantidad),
          descuento: desdeCentavos(descv[indice]),
          promocion: linea.promocion,
        });
        parte.subtotal += subtotalParte;
        parte.impuesto += impuestoParte;
        parte.total += totalParte;
      });
    }
  }

  const totalBase = partes.reduce((suma, parte) => suma + parte.total, 0);
  const propinas = repartirCentavos(propina, partes.map((parte) => parte.total || totalBase / cantidadPartes));
  partes.forEach((parte, indice) => {
    parte.subtotal = redondear(parte.subtotal);
    parte.impuesto = redondear(parte.impuesto);
    parte.total = redondear(parte.total);
    parte.propina = desdeCentavos(propinas[indice]);
  });
  if (partes.some((parte) => parte.total <= 0)) {
    throw Object.assign(new Error('Cada parte debe tener productos con valor mayor a cero'), { status: 400 });
  }
  return partes;
}

// Reporta la factura a Factus (DIAN); si falla, la venta local ya quedo hecha y solo se
// deja estadoDIAN en ERROR para reintentar despues, sin tumbar la respuesta al cajero.
// Si su tipo de documento esta en modo prueba no se envia: queda con estadoDIAN PRUEBA.
const INCLUDE_FACTURA_EMITIDA = {
  pedido: { include: { mesa: true, mesera: true, items: { include: { producto: true } } } },
  cliente: true,
  usuario: true,
  apertura: { include: { caja: true } },
  compania: true,
  detalle: { include: { producto: { include: { impuesto: true } } } },
};

export async function tipoEnModoPrueba(cliente, tipoDocumentoId) {
  if (!tipoDocumentoId) return false;
  const tipo = await cliente.tipoDocumento.findUnique({ where: { id: String(tipoDocumentoId) }, select: { modoPrueba: true } });
  return Boolean(tipo?.modoPrueba);
}

async function emitirEnFactus(factura) {
  if (await tipoEnModoPrueba(prisma, factura.tipoDocumentoId)) {
    return prisma.factura.update({ where: { id: factura.id }, data: { estadoDIAN: 'PRUEBA' }, include: INCLUDE_FACTURA_EMITIDA });
  }
  try {
    const resp = await crearFacturaFactus(factura);
    const data = { ...(resp.data || {}), ...(resp.data?.bill || {}) };
    // La firma sale del XML; si esa consulta falla la factura sigue aceptada y se imprime sin firma.
    const firmaDigital = await obtenerFirmaFactus(data.number).catch((error) => {
      console.error('Factus: no se pudo leer la firma digital', data.number, error.message);
      return null;
    });
    return prisma.factura.update({
      where: { id: factura.id },
      data: {
        cufe: data.cufe || null,
        numeroFactus: data.number || null,
        pdfPath: data.links?.public_url || null,
        fechaAceptacion: data.validated_at || null,
        firmaDigital,
        estadoDIAN: 'ACEPTADA',
      },
      include: INCLUDE_FACTURA_EMITIDA,
    });
  } catch (e) {
    console.error('Factus: fallo al emitir factura', factura.id, e.message, JSON.stringify(e.detalle));
    const actualizada = await prisma.factura.update({
      where: { id: factura.id },
      data: { estadoDIAN: 'ERROR' },
      include: INCLUDE_FACTURA_EMITIDA,
    });
    return { ...actualizada, motivoDian: motivoRechazoFactus(e) };
  }
}

// Listar facturas
// query ?electronica=false devuelve solo las ventas de "Factura de venta" (NO_APLICA, modulo aparte);
// por defecto (sin query) devuelve solo las facturas electronicas reales del modulo Facturacion.
router.get('/', wrap(async (req, res) => {
  const soloNoElectronicas = req.query.electronica === 'false';
  // ?desde=&hasta= (dias de Colombia): el historial trae solo el periodo elegido, no todas las facturas.
  const createdAt = rangoDiasColombia(req.query.desde, req.query.hasta);
  const porFecha = createdAt ? [{ createdAt }] : [];
  const include = {
    pedido: { include: { mesa: true, mesera: true, items: { include: { producto: true } } } },
    cliente: true,
    usuario: true,
    apertura: { include: { caja: true } },
    detalle: { include: { producto: { include: { impuesto: true } } } },
    tipoDocumento: true,
    compania: true,
    centroOperacion: true,
  };
  if (soloNoElectronicas) {
    const ventas = await prisma.facturaVenta.findMany({
      where: { estadoDIAN: 'NO_APLICA', AND: [filtroCentrosUsuario(req.usuario), ...porFecha] },
      orderBy: { createdAt: 'desc' },
      include,
    });
    return res.json(ventas.map((f) => ({ ...f, notasCredito: [], notasDebito: [], retenciones: [] })));
  }
  // OJO: en SQL, "columna <> 'X'" NO incluye filas NULL — hay que pedirlas aparte con OR,
  // si no, las facturas antiguas (sin estadoDIAN) quedan invisibles en el historial.
  const facturas = await prisma.factura.findMany({
    where: {
      AND: [
        filtroCentrosUsuario(req.usuario),
        ...porFecha,
        { OR: [{ estadoDIAN: { not: 'NO_APLICA' } }, { estadoDIAN: null }] },
      ],
    },
    orderBy: { createdAt: 'desc' },
    include: {
      ...include,
      notasCredito: true,
      notasDebito: true,
      retenciones: true,
    },
  });
  res.json(facturas);
}));

// Facturas electronicas que aun no tienen validez real ante la DIAN (prueba, error, sin reportar o aceptadas solo en
// el sandbox de Factus), de la mas antigua a la mas nueva, para enviarlas una por una con "Enviar pendientes a la DIAN".
// Ultimas facturas enviadas a la DIAN en el orden real de envio (logs de Factus), con el numero que asigno la DIAN.
router.get('/ultimas-enviadas-dian', wrap(async (req, res) => {
  const limite = Math.min(100, Math.max(1, Number(req.query.limite) || 30));
  const logs = await prisma.logIntegracion.findMany({
    where: { sistema: 'FACTUS', estado: 'OK', tipo: { startsWith: 'FACTURA:' } },
    orderBy: { fecha: 'desc' },
    take: limite,
    select: { fecha: true, tipo: true, response: true },
  });
  res.json(logs.map((log) => {
    const referencia = log.tipo.slice('FACTURA:'.length);
    const pos = referencia.match(/^(.*?)(\d+)-[0-9a-f]{8}$/i);
    const numeroDian = String(log.response || '').match(/"number"\s*:\s*"([^"]+)"/)?.[1] || null;
    return {
      fecha: log.fecha,
      numeroPos: pos ? `${pos[1]}-${pos[2]}` : referencia,
      numeroDian,
      coincide: pos && numeroDian ? numeroDian === `${pos[1]}${pos[2]}` : null,
    };
  }));
}));

// ?mias=1 solo las del usuario en sesion (alerta antes de cerrar sesion).
router.get('/pendientes-dian', wrap(async (req, res) => {
  const facturas = await prisma.factura.findMany({
    where: { AND: [filtroCentrosUsuario(req.usuario), ...(req.query.mias === '1' ? [{ usuarioId: req.usuario?.id || '-' }] : [])] },
    select: { id: true, prefijo: true, numeroFactura: true, estadoDIAN: true, numeroFactus: true, pdfPath: true, total: true, createdAt: true, nombreCliente: true },
  });
  const pendientes = facturas
    .filter((factura) => puedeReenviarDian(factura))
    .sort((a, b) => Number(a.numeroFactura) - Number(b.numeroFactura))
    .map(({ id, prefijo, numeroFactura, estadoDIAN, total, createdAt, nombreCliente, numeroFactus, pdfPath }) => ({ id, prefijo, numeroFactura, estadoDIAN, total, createdAt, nombreCliente, numeroFactus, pdfPath }));
  res.json(pendientes);
}));

router.get('/:id', wrap(async (req, res) => {
  const include = {
    pedido: { include: { mesa: true, mesera: true, items: { include: { producto: true } } } },
    cliente: true,
    usuario: true,
    apertura: { include: { caja: true } },
    detalle: { include: { producto: { include: { impuesto: true } } } },
    tipoDocumento: true,
    compania: true,
    centroOperacion: true,
  };
  const filtroCentros = filtroCentrosUsuario(req.usuario);
  const factura = await prisma.factura.findFirst({
    where: { id: String(req.params.id), AND: [filtroCentros] },
    include: {
      ...include,
      notasCredito: true,
      notasDebito: true,
      retenciones: true,
    },
  });
  if (factura) return res.json(factura);
  const venta = await prisma.facturaVenta.findFirst({
    where: { id: String(req.params.id), AND: [filtroCentros] },
    include,
  });
  if (venta) return res.json({ ...venta, notasCredito: [], notasDebito: [], retenciones: [] });
  return res.status(404).json({ error: 'Factura no encontrada' });
}));

// Devoluciones de una factura (electronica o de venta) con su detalle, para verlas debajo de la factura.
router.get('/:id/devoluciones', wrap(async (req, res) => {
  const where = { id: String(req.params.id), AND: [filtroCentrosUsuario(req.usuario)] };
  const existe = await prisma.factura.findFirst({ where, select: { id: true } })
    || await prisma.facturaVenta.findFirst({ where, select: { id: true } });
  if (!existe) return res.status(404).json({ error: 'Factura no encontrada' });
  const devoluciones = await prisma.devolucion.findMany({
    where: { facturaId: existe.id },
    include: { detalle: true },
    orderBy: { createdAt: 'asc' },
  }).catch((error) => { if (error?.code === 'P2021') return []; throw error; });
  res.json(devoluciones);
}));

// Una factura "aceptada" en el ambiente de pruebas de Factus (numero SETP / enlace sandbox) no es valida ante la DIAN.
export function aceptadaEnPruebas(factura) {
  return factura?.estadoDIAN === 'ACEPTADA'
    && (/^SETP/i.test(String(factura.numeroFactus || '')) || /sandbox/i.test(String(factura.pdfPath || '')));
}

// Se puede (re)enviar a la DIAN si fallo, si quedo en modo prueba, si nunca se reporto o si solo se acepto en pruebas.
export function puedeReenviarDian(factura) {
  if (!factura || factura.estadoDIAN === 'NO_APLICA') return false;
  return factura.estadoDIAN !== 'ACEPTADA' || aceptadaEnPruebas(factura);
}

// Reintenta el envío a Factus (DIAN) de una factura que quedó con estadoDIAN = 'ERROR' o sin reportar.
router.post('/:id/reenviar-dian', wrap(async (req, res) => {
  const factura = await prisma.factura.findUnique({
    where: { id: String(req.params.id), AND: [filtroCentrosUsuario(req.usuario)] },
    include: { cliente: true, detalle: { include: { producto: { include: { impuesto: true } } } } },
  });
  if (!factura) return res.status(404).json({ error: 'Factura no encontrada' });
  if (!puedeReenviarDian(factura)) {
    return res.status(409).json({ error: 'La factura ya fue aceptada por la DIAN; no se puede enviar de nuevo.' });
  }
  const facturaFinal = await emitirEnFactus(factura);
  await auditar({ req, accion: 'EDITAR', entidad: 'factura', entidadId: factura.id, detalle: `Reenvio a Factus • ${facturaFinal.estadoDIAN}` });
  res.json(facturaFinal);
}));

// Completa la fecha de validacion DIAN y la firma digital de una factura ya aceptada que no las tenga
// (emitidas antes de guardarlas). Se llama al imprimir; si Factus no responde, la factura queda igual.
router.post('/:id/validacion-dian', wrap(async (req, res) => {
  const factura = await prisma.factura.findFirst({
    where: { id: String(req.params.id), AND: [filtroCentrosUsuario(req.usuario)] },
    select: { id: true, numeroFactus: true, fechaAceptacion: true, firmaDigital: true },
  });
  if (!factura) return res.status(404).json({ error: 'Factura no encontrada' });
  if (!factura.numeroFactus || (factura.fechaAceptacion && factura.firmaDigital)) {
    return res.json({ fechaAceptacion: factura.fechaAceptacion, firmaDigital: factura.firmaDigital });
  }
  const datos = {};
  if (!factura.fechaAceptacion) {
    const consulta = await factusFetch(`/v2/bills/${encodeURIComponent(factura.numeroFactus)}`);
    datos.fechaAceptacion = consulta?.data?.validated_at || consulta?.data?.bill?.validated_at || null;
  }
  if (!factura.firmaDigital) datos.firmaDigital = await obtenerFirmaFactus(factura.numeroFactus);
  const actualizada = await prisma.factura.update({
    where: { id: factura.id }, data: datos, select: { fechaAceptacion: true, firmaDigital: true },
  });
  res.json(actualizada);
}));

// Envia al correo del cliente la factura electronica con el PDF de nuestra tirilla (body: { pdfBase64, email? }).
router.post('/:id/enviar-correo', wrap(async (req, res) => {
  const factura = await prisma.factura.findFirst({
    where: { id: String(req.params.id), AND: [filtroCentrosUsuario(req.usuario)] },
    select: { id: true, numeroFactus: true, estadoDIAN: true, cliente: { select: { email: true } } },
  });
  if (!factura) return res.status(404).json({ error: 'Factura no encontrada' });
  if (factura.estadoDIAN !== 'ACEPTADA' || !factura.numeroFactus) {
    return res.status(409).json({ error: 'La factura aún no está aceptada por la DIAN' });
  }
  const email = String(req.body?.email || factura.cliente?.email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: 'El cliente no tiene un correo válido' });
  const pdfBase64 = String(req.body?.pdfBase64 || '');
  if (!pdfBase64 || !/^[A-Za-z0-9+/=]+$/.test(pdfBase64) || !Buffer.from(pdfBase64, 'base64').subarray(0, 5).toString('latin1').startsWith('%PDF')) {
    return res.status(400).json({ error: 'El PDF de la factura no es válido' });
  }
  try {
    await enviarCorreoFacturaFactus(factura.numeroFactus, email, pdfBase64);
  } catch (error) {
    return res.status(502).json({ error: `Factus no envió el correo: ${motivoRechazoFactus(error)}` });
  }
  await auditar({ req, accion: 'EDITAR', entidad: 'factura', entidadId: factura.id, detalle: `Correo de la factura a ${email}` });
  res.json({ ok: true, email });
}));

// Reintenta el envío a Siesa de una factura (electrónica o de venta) cuyo envío automático falló.
router.post('/:id/reenviar-siesa', wrap(async (req, res) => {
  const id = String(req.params.id);
  const filtro = { id, AND: [filtroCentrosUsuario(req.usuario)] };
  const modelo = await prisma.factura.findFirst({ where: filtro, select: { id: true } }) ? 'factura'
    : await prisma.facturaVenta.findFirst({ where: filtro, select: { id: true } }) ? 'facturaVenta' : null;
  if (!modelo) return res.status(404).json({ error: 'Factura no encontrada' });
  const resultado = await intentarEnvioVentaSiesa(modelo, id, { manual: true });
  await auditar({ req, accion: 'EDITAR', entidad: 'factura', entidadId: id, detalle: `Reenvio a Siesa • ${resultado.estado}` });
  res.json(resultado);
}));

// Corrige los medios de pago de una factura ya emitida (ej. al dividir la cuenta quedaron medios equivocados).
// Solo con la caja de la factura abierta, con usuario y clave de supervisor, motivo, y el total debe cuadrar.
// body: { pagos: [{ formaPago, monto }], supervisor: { usuario, password }, motivo }
router.put('/:id/pagos', wrap(async (req, res) => {
  const id = String(req.params.id);
  const { pagos, supervisor = {}, motivo } = req.body || {};
  const filtro = { id, AND: [filtroCentrosUsuario(req.usuario)] };
  const campos = { id: true, total: true, propina: true, credito: true, aperturaId: true, metodoPago: true, prefijo: true, numeroFactura: true };
  let modelo = 'factura';
  let factura = await prisma.factura.findFirst({ where: filtro, select: campos });
  if (!factura) { modelo = 'facturaVenta'; factura = await prisma.facturaVenta.findFirst({ where: filtro, select: campos }); }
  if (!factura) return res.status(404).json({ error: 'Factura no encontrada' });
  if (factura.credito) return res.status(400).json({ error: 'Las facturas a crédito no tienen medios de pago para corregir' });
  const textoMotivo = String(motivo || '').trim();
  if (textoMotivo.length < 5 || textoMotivo.length > 250) return res.status(400).json({ error: 'Escribe el motivo de la corrección' });
  if (factura.aperturaId) {
    const apertura = await prisma.aperturaCaja.findUnique({ where: { id: factura.aperturaId }, select: { estado: true } });
    if (apertura?.estado !== 'ABIERTA') return res.status(409).json({ error: 'La caja de esta factura ya se cerró: los medios de pago no se pueden corregir' });
  }

  // Autorizacion de supervisor (ADMIN o quien administra usuarios/roles), igual que la apertura del cajon.
  const nombreSupervisor = String(supervisor.usuario || '').trim();
  const autoriza = nombreSupervisor && typeof supervisor.password === 'string' ? await prisma.usuario.findFirst({
    where: { usuario: { equals: nombreSupervisor, mode: 'insensitive' } },
    select: {
      id: true, usuario: true, activo: true, passwordHash: true,
      roles: { select: { rol: { select: { nombre: true, permisos: { select: { permiso: { select: { codigo: true } } } } } } } },
    },
  }) : null;
  const permisosSupervisor = autoriza?.roles.flatMap(({ rol }) => rol.permisos.map(({ permiso }) => permiso.codigo)) || [];
  const esSupervisor = autoriza?.roles.some(({ rol }) => rol.nombre === 'ADMIN')
    || permisosSupervisor.includes('usuarios.editar') || permisosSupervisor.includes('roles.editar');
  if (!autoriza?.activo || !esSupervisor || !contrasenaCoincide(supervisor.password, autoriza.passwordHash)) {
    await new Promise((resolve) => setTimeout(resolve, 700));
    return res.status(401).json({ error: 'Credenciales de supervisor incorrectas' });
  }

  if (!Array.isArray(pagos) || !pagos.length) return res.status(400).json({ error: 'Registra al menos un medio de pago' });
  const nuevos = pagos.map((pago) => ({ formaPago: String(pago?.formaPago || '').trim().toUpperCase(), monto: redondear(Number(pago?.monto)) }));
  const esperado = Math.round(((factura.total || 0) + (factura.propina || 0)) * 100);
  if (nuevos.some((pago) => !(pago.monto > 0)) || Math.round(nuevos.reduce((suma, pago) => suma + pago.monto, 0) * 100) !== esperado) {
    return res.status(400).json({ error: `Los pagos deben sumar exactamente ${(esperado / 100).toFixed(2)} (total + propina)` });
  }
  // Mismo medio repetido (ej. dos personas pagaron por QR) se agrupa en un solo pago.
  const agrupados = [...nuevos.reduce((mapa, pago) => mapa.set(pago.formaPago, redondear((mapa.get(pago.formaPago) || 0) + pago.monto)), new Map())]
    .map(([formaPago, monto]) => ({ formaPago, monto }));
  if (agrupados.length > 4) return res.status(400).json({ error: 'La factura admite hasta cuatro medios de pago distintos' });

  // Mismo formato que separarMetodosPago (punto de miles, coma decimal) sin depender del locale es-CO del servidor,
  // que en algunos Node no esta instalado y daria "118,000" (que luego no se reconoce como importe).
  const formato = (valor) => new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).formatToParts(valor)
    .map((parte) => (parte.type === 'group' ? '.' : parte.type === 'decimal' ? ',' : parte.value)).join('');
  const etiqueta = agrupados.length === 1 ? agrupados[0].formaPago : agrupados.map((p) => `${p.formaPago} $${formato(p.monto)}`).join(' + ');
  const relacion = modelo === 'factura' ? 'facturaId' : 'facturaVentaId';
  const anterior = factura.metodoPago;
  await prisma.$transaction(async (tx) => {
    await validarPagosActivos(tx, agrupados);
    await tx.pago.deleteMany({ where: { [relacion]: id } });
    for (const pago of agrupados) await tx.pago.create({ data: { [relacion]: id, ...datosPagoRecibido(pago) } });
    await tx[modelo].update({ where: { id }, data: { metodoPago: etiqueta } });
  });
  await auditar({
    req, accion: 'EDITAR', entidad: 'factura_pagos', entidadId: id,
    detalle: `${factura.prefijo || ''}${factura.numeroFactura}: ${anterior} → ${etiqueta} · autorizó ${autoriza.usuario} · ${textoMotivo}`.slice(0, 500),
  });
  res.json({ id, metodoPago: etiqueta, pagos: agrupados });
}));

// Divide una cuenta y factura cada parte o registra varios pagos en una sola factura.
router.post('/dividir', wrap(async (req, res) => {
  const {
    pedidoId, electronica = true, modo, cantidadPartes, asignaciones,
    emision = 'SEPARADAS', pagos = [], metodoPago = 'EFECTIVO', clienteId, propina = 0,
    sucursalClienteId, companiaCodigo, centroOperacionCodigo,
  } = req.body;
  if (!validarCentroFacturacion(req, res, companiaCodigo, centroOperacionCodigo)) return;
  const id = Number(pedidoId);
  const partesN = Number(cantidadPartes);
  if (!Number.isInteger(partesN) || partesN < 2 || partesN > 12) {
    return res.status(400).json({ error: 'La cuenta se puede dividir entre 2 y 12 personas' });
  }
  if (!['IGUALES', 'PRODUCTOS'].includes(modo)) return res.status(400).json({ error: 'Selecciona cómo dividir la cuenta' });
  if (!['UNA', 'SEPARADAS'].includes(emision)) return res.status(400).json({ error: 'Selecciona cómo generar las facturas' });
  if (electronica !== true && electronica !== false) return res.status(400).json({ error: 'Tipo de factura inválido' });

  const pedido = await prisma.pedido.findUnique({
    where: { id },
    include: { mesa: true, items: { include: { producto: { include: { unidad: true, componentes: true } } } } },
  });
  if (!pedido) return res.status(404).json({ error: 'Pedido no encontrado' });
  if (pedido.estado !== 'ABIERTO') return res.status(400).json({ error: 'El pedido no está abierto' });
  if (!pedido.items.length) return res.status(400).json({ error: 'El pedido no tiene productos' });
  const apertura = await aperturaActiva(req.headers['x-usuario-id']);
  if (!apertura) return res.status(409).json({ error: 'Debes abrir la caja antes de facturar' });
  if (await recogidaObligatoriaPendiente(apertura)) return res.status(409).json({ error: MENSAJE_RECOGIDA_OBLIGATORIA, recogidaObligatoria: true });
  const requeridos = calcularInsumosRequeridos(
    itemsDeInventarioNormal(pedido.items),
    pedido.items.map((item) => item.producto),
  );

  const propinaTotal = Math.max(0, Number(propina) || 0);
  const promociones = await promocionesActivas(prisma);
  let partes;
  try {
    partes = crearPartesPedido(pedido, { modo, cantidadPartes: partesN, asignaciones, electronica, propina: propinaTotal, promociones });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message });
    throw error;
  }
  // Partes iguales con pagos distintos que suman el total (ej. uno paga mas y otro menos): cada parte se factura
  // por lo que pago esa persona. Se reparten centavos, asi que el pago se ajusta a su parte si difiere menos de $1.
  const montosPago = Array.isArray(pagos) ? pagos.map((pago) => Number(pago?.monto)) : [];
  let pagosValidados = pagos;
  if (modo === 'IGUALES' && montosPago.length === partesN && montosPago.every((monto) => Number.isFinite(monto) && monto > 0)) {
    const totalCuenta = partes.reduce((suma, parte) => suma + parte.total + parte.propina, 0);
    const totalPagos = montosPago.reduce((suma, monto) => suma + monto, 0);
    const iguales = partes.every((parte, indice) => Math.abs(montosPago[indice] - (parte.total + parte.propina)) <= 0.01);
    if (!iguales && Math.abs(totalPagos - totalCuenta) < 1) {
      try {
        partes = crearPartesPedido(pedido, { modo, cantidadPartes: partesN, asignaciones, electronica, propina: propinaTotal, promociones, pesos: montosPago });
      } catch (error) {
        if (error.status) return res.status(error.status).json({ error: error.message });
        throw error;
      }
      pagosValidados = pagos.map((pago, indice) => (Math.abs(Number(pago.monto) - (partes[indice].total + partes[indice].propina)) < 1
        ? { ...pago, monto: redondear(partes[indice].total + partes[indice].propina) }
        : pago));
    } else if (!iguales) {
      return res.status(400).json({ error: `Los pagos deben sumar el total de la cuenta (${redondear(totalCuenta).toFixed(2)})` });
    }
  }

  let cliente;
  try { cliente = await resolverCliente(clienteId, sucursalClienteId); }
  catch (error) { if (error.status) return res.status(error.status).json({ error: error.message }); throw error; }
  if (!Array.isArray(pagosValidados) || pagosValidados.length !== partesN) {
    return res.status(400).json({ error: 'Registra un pago por cada persona' });
  }
  if (pagosValidados.some((pago) => !pago || typeof pago.formaPago !== 'string'
    || !Number.isFinite(Number(pago.monto)) || Number(pago.monto) <= 0)) {
    return res.status(400).json({ error: 'Revisa los métodos y montos de pago' });
  }
  for (const [indice, pago] of pagosValidados.entries()) {
    const esperado = partes[indice].total + partes[indice].propina;
    if (Math.abs(redondear(Number(pago.monto)) - redondear(esperado)) > 0.01) {
      return res.status(400).json({ error: `El pago de la parte ${indice + 1} debe ser ${esperado.toFixed(2)}` });
    }
  }

  const lineasFacturaUnica = pedido.items.map((item) => {
    const linea = calcularLineaPedido(item, electronica, promociones);
    return { pedidoItemId: item.id, productoId: item.productoId, cantidad: item.cantidad, ...linea };
  });
  const partesFactura = emision === 'UNA'
    ? [{
        numero: 1,
        lineas: lineasFacturaUnica,
        subtotal: redondear(lineasFacturaUnica.reduce((suma, linea) => suma + linea.subtotal, 0)),
        impuesto: redondear(lineasFacturaUnica.reduce((suma, linea) => suma + linea.impuesto, 0)),
        total: redondear(lineasFacturaUnica.reduce((suma, linea) => suma + linea.total, 0)),
        propina: propinaTotal,
      }]
    : partes;
  const metodosPago = emision === 'UNA' ? [...new Set(pagosValidados.map((pago) => pago.formaPago))].join(' + ') : null;
  const resumenDivision = partes.map((parte) => ({
    numero: parte.numero,
    productos: parte.lineas.map((linea) => ({ pedidoItemId: linea.pedidoItemId, cantidad: linea.cantidad })),
    subtotal: parte.subtotal,
    impuesto: parte.impuesto,
    total: parte.total,
    propina: parte.propina,
  }));

  const creadas = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "Pedido" WHERE "id" = ${id} FOR UPDATE`;
    await validarSinSolicitudesMesa00Pendientes(tx, id);
    await validarPagosActivos(tx, pagosValidados);
    const cerrado = await tx.pedido.updateMany({
      where: { id, estado: 'ABIERTO' },
      data: { estado: 'FACTURADO', cliente: cliente.nombre, clienteId: cliente.clienteId },
    });
    if (!cerrado.count) throw Object.assign(new Error('El pedido ya fue facturado'), { status: 409 });
    if (!pedido.inventarioDescontado) {
      await validarStockSuficiente(tx, requeridos);
      await descontarInsumos(tx, requeridos, { documentoReferencia: `Pedido #${id}` });
      await tx.pedido.update({ where: { id }, data: { inventarioDescontado: true } });
    }
    if (pedido.mesaId) await tx.mesa.update({ where: { id: pedido.mesaId }, data: { estado: 'LIBRE' } });

    const division = await tx.divisionCuenta.create({
      data: { pedidoId: id, modo, emision, partes: resumenDivision },
    });
    const resultados = [];
    for (const parte of partesFactura) {
      const numero = await asignarNumeracion(tx, electronica, companiaCodigo, centroOperacionCodigo);
      const modelo = electronica ? tx.factura : tx.facturaVenta;
      const pagosFactura = emision === 'UNA' ? pagosValidados : [pagosValidados[parte.numero - 1]];
      const basePago = pagosFactura.map(datosPagoRecibido);

      const lineaPropina = crearLineaPropina(parte.propina);
      const factura = await modelo.create({
        data: {
          pedidoId: id,
          divisionCuentaId: division.id,
          prefijo: numero.prefijo,
          numeroFactura: numero.numeroFactura,
          ...(!electronica && { estadoDIAN: 'NO_APLICA' }),
          tipoDocumentoId: numero.tipoDocumentoId,
          companiaCodigo: numero.companiaCodigo,
          centroOperacionCodigo: numero.centroOperacionCodigo,
          clienteId: cliente.clienteId,
          numeroDocumentoCliente: cliente.numeroDocumentoCliente,
          nombreCliente: cliente.nombreCliente,
          sucursalCliente: cliente.sucursalCliente,
          telefonoCliente: cliente.telefonoCliente,
          direccionCliente: cliente.direccionCliente,
          barrioCliente: cliente.barrioCliente,
          ciudadCliente: cliente.ciudadCliente,
          emailCliente: cliente.emailCliente,
          usuarioId: req.headers['x-usuario-id'] ? String(req.headers['x-usuario-id']) : null,
          subtotal: parte.subtotal,
          impuestoPct: parte.subtotal > 0 ? redondear(parte.impuesto / parte.subtotal * 100) : 0,
          impuesto: parte.impuesto,
          total: parte.total,
          propina: parte.propina,
          metodoPago: emision === 'UNA' ? metodosPago : pagosFactura[0].formaPago,
          credito: false,
          aperturaId: apertura.id,
          pagos: { create: basePago },
          detalle: {
            create: [
              ...parte.lineas.map((linea) => ({
                productoId: linea.productoId,
                productoCodigo: linea.productoCodigo,
                productoNombre: linea.productoNombre,
                companiaCodigo: numero.companiaCodigo,
                centroOperacionCodigo: numero.centroOperacionCodigo,
                cantidad: linea.cantidad,
                unidad: linea.unidad,
                precioUnitario: linea.precioUnitario,
                iva: linea.impuesto,
                total: linea.total,
                costo: linea.costo || 0,
                descuento: linea.descuento || 0,
                promocion: linea.promocion || null,
              })),
              ...(lineaPropina ? [lineaPropina] : []),
            ],
          },
        },
        include: {
          pedido: { include: { mesa: true, mesera: true, items: { include: { producto: true } } } },
          cliente: true,
          usuario: true,
          apertura: { include: { caja: true } },
          compania: true,
          detalle: { include: { producto: { include: { impuesto: true } } } },
          pagos: true,
        },
      });
      resultados.push(factura);
    }
    return resultados;
  });

  const finales = [];
  for (const factura of creadas) {
    await auditar({ req, accion: 'FACTURAR', entidad: 'factura', entidadId: factura.id, detalle: `División pedido ${id} • total ${factura.total}` });
    finales.push(electronica ? await emitirEnFactus(factura) : factura);
  }
  res.status(201).json({ facturas: finales });
}));

// Facturar un pedido: el inventario ya se descontó al crear el pedido (cocina); aquí solo se cierra y cobra.
// body: { pedidoId, metodoPago?, clienteId?, credito?, creditoDias?, propina? }
router.post('/', wrap(async (req, res) => {
  const { pedidoId, metodoPago, pagos = [], clienteId, sucursalClienteId, credito, creditoDias, propina, electronica, companiaCodigo, centroOperacionCodigo } = req.body;
  if (!validarCentroFacturacion(req, res, companiaCodigo, centroOperacionCodigo)) return;
  const id = Number(pedidoId);

  const pedido = await prisma.pedido.findUnique({
    where: { id },
    include: {
      items: { include: { producto: { include: { componentes: true, unidad: true } } } },
    },
  });

  if (!pedido) return res.status(404).json({ error: 'Pedido no encontrado' });
  if (pedido.estado !== 'ABIERTO') return res.status(400).json({ error: 'El pedido no esta abierto' });
  if (pedido.items.length === 0) return res.status(400).json({ error: 'El pedido no tiene items' });
  const requeridos = calcularInsumosRequeridos(
    itemsDeInventarioNormal(pedido.items),
    pedido.items.map((item) => item.producto),
  );

  // Debe existir una caja abierta (con base) para poder facturar y dar vueltos
  const apertura = await aperturaActiva(req.headers['x-usuario-id']);
  if (!apertura) return res.status(409).json({ error: 'Debes abrir la caja antes de facturar. Registra la base con la que inicias.' });
  if (await recogidaObligatoriaPendiente(apertura)) return res.status(409).json({ error: MENSAJE_RECOGIDA_OBLIGATORIA, recogidaObligatoria: true });

  const promociones = await promocionesActivas(prisma);
  const lineasPedido = pedido.items.map((it) => calcularLineaPedido(it, electronica !== false, promociones));
  const precioProductos = redondear(lineasPedido.reduce((s, l) => s + l.total, 0));
  const impuesto = redondear(lineasPedido.reduce((s, l) => s + l.impuesto, 0));
  const subtotal = redondear(precioProductos - impuesto);
  const total = precioProductos;
  const ivaPctPromedio = subtotal > 0 ? redondear((impuesto / subtotal) * 100) : 0;
  const propinaTotal = Math.max(0, Number(propina) || 0);

  let cli;
  try { cli = await resolverCliente(clienteId, sucursalClienteId); }
  catch (error) { if (error.status) return res.status(error.status).json({ error: error.message }); throw error; }

  const factura = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "Pedido" WHERE "id" = ${id} FOR UPDATE`;
    await validarSinSolicitudesMesa00Pendientes(tx, id);
    if (!credito) await validarPagosActivos(tx, pagos, { total, propina: propinaTotal });
    // Cerrar pedido, asignar cliente y liberar mesa (los domicilios no tienen mesa)
    const cerrado = await tx.pedido.updateMany({
      where: { id, estado: 'ABIERTO' },
      data: { estado: 'FACTURADO', cliente: cli.nombre, clienteId: cli.clienteId },
    });
    if (!cerrado.count) throw Object.assign(new Error('El pedido ya fue facturado'), { status: 409 });
    if (!pedido.inventarioDescontado) {
      await validarStockSuficiente(tx, requeridos);
      await descontarInsumos(tx, requeridos, { documentoReferencia: `Pedido #${id}` });
      await tx.pedido.update({ where: { id }, data: { inventarioDescontado: true } });
    }
    if (pedido.mesaId) {
      await tx.mesa.update({ where: { id: pedido.mesaId }, data: { estado: 'LIBRE' } });
    }
    const num = await asignarNumeracion(tx, electronica !== false, companiaCodigo, centroOperacionCodigo);
    const lineaPropina = crearLineaPropina(propinaTotal);
    // Crear factura
    const modeloFactura = electronica === false ? tx.facturaVenta : tx.factura;
    return modeloFactura.create({
      data: {
        pedidoId: id,
        prefijo: num.prefijo,
        numeroFactura: num.numeroFactura,
        ...(electronica === false && { estadoDIAN: 'NO_APLICA' }),
        tipoDocumentoId: num.tipoDocumentoId,
        companiaCodigo: num.companiaCodigo,
        centroOperacionCodigo: num.centroOperacionCodigo,
        clienteId: cli.clienteId,
        numeroDocumentoCliente: cli.numeroDocumentoCliente,
        nombreCliente: cli.nombreCliente,
        sucursalCliente: cli.sucursalCliente,
        telefonoCliente: cli.telefonoCliente,
        direccionCliente: cli.direccionCliente,
        barrioCliente: cli.barrioCliente,
        ciudadCliente: cli.ciudadCliente,
        emailCliente: cli.emailCliente,
        usuarioId: req.headers['x-usuario-id'] ? String(req.headers['x-usuario-id']) : null,
        subtotal,
        impuestoPct: ivaPctPromedio,
        impuesto,
        total,
        propina: propinaTotal,
        metodoPago: metodoPago || 'EFECTIVO',
        ...(!credito && { pagos: { create: pagos.map(datosPagoRecibido) } }),
        credito: !!credito,
        creditoDias: credito ? (Number(creditoDias) || null) : null,
        vence: credito ? calcularVence(creditoDias) : null,
        aperturaId: apertura.id,
        detalle: {
          create: [
            ...lineasPedido.map(({ item: it, impuesto: lineaIva, total: lineaTotal, costo, descuento, promocion }) => ({
              productoId: it.productoId,
              productoCodigo: it.producto.codigo || null,
              productoNombre: it.producto.nombre,
              companiaCodigo: num.companiaCodigo,
              centroOperacionCodigo: num.centroOperacionCodigo,
              cantidad: it.cantidad,
              unidad: it.producto.unidad?.abreviatura || 'U',
              precioUnitario: Number(it.precioUnit) || 0,
              iva: lineaIva,
              total: lineaTotal,
              costo,
              descuento,
              promocion,
            })),
            ...(lineaPropina ? [lineaPropina] : []),
          ],
        },
      },
      include: {
        pedido: { include: { mesa: true, mesera: true, items: { include: { producto: true } } } },
        cliente: true,
        usuario: true,
        apertura: { include: { caja: true } },
        compania: true,
        detalle: { include: { producto: { include: { impuesto: true } } } },
      },
    });
  });

  await auditar({ req, accion: 'FACTURAR', entidad: 'factura', entidadId: factura.id, detalle: `Pedido ${id} • total ${factura.total}` });
  const facturaFinal = electronica === false ? factura : await emitirEnFactus(factura);
  res.status(201).json(facturaFinal);
}));

// Factura directa (venta en caja, sin mesa): crea el pedido ya facturado y descuenta inventario
// body: { items: [{ productoId, cantidad }], metodoPago?, clienteId?, credito?, creditoDias?, propina?, electronica? }
// electronica=false (ej. modulo "Factura de venta"): NO se reporta a Factus/DIAN, es solo un documento de venta interno.
router.post('/directa', wrap(async (req, res) => {
  const { items = [], metodoPago, pagos = [], clienteId, sucursalClienteId, credito, creditoDias, propina, electronica, companiaCodigo, centroOperacionCodigo } = req.body;
  if (!validarCentroFacturacion(req, res, companiaCodigo, centroOperacionCodigo)) return;
  if (!Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ error: 'Agrega al menos un producto' });
  }

  // Debe existir una caja abierta (con base) para poder facturar y dar vueltos
  const apertura = await aperturaActiva(req.headers['x-usuario-id']);
  if (!apertura) return res.status(409).json({ error: 'Debes abrir la caja antes de facturar. Registra la base con la que inicias.' });
  if (await recogidaObligatoriaPendiente(apertura)) return res.status(409).json({ error: MENSAJE_RECOGIDA_OBLIGATORIA, recogidaObligatoria: true });

  const ids = items.map((i) => String(i.productoId));
  const productos = await prisma.producto.findMany({
    where: { id: { in: ids } },
    include: { componentes: true, unidad: true },
  });
  const buscar = (id) => productos.find((p) => p.id === String(id));
  for (const i of items) {
    const producto = buscar(i.productoId);
    if (!producto) return res.status(404).json({ error: `Producto ${i.productoId} no encontrado` });
    const cantidad = Number(i.cantidad);
    const factor = Number(producto.unidad?.factorConversion) > 0 ? Number(producto.unidad.factorConversion) : 1;
    if (!Number.isFinite(cantidad) || cantidad <= 0 || Math.abs(cantidad * factor - Math.round(cantidad * factor)) > 0.000001) {
      return res.status(400).json({ error: `Cantidad inválida para ${producto.nombre}; usa pasos de ${1 / factor} ${producto.unidad?.abreviatura || 'U'}.` });
    }
  }
  // Insumos requeridos segun los kits
  const requeridos = new Map();
  for (const i of items) {
    const prod = buscar(i.productoId);
    const cant = Number(i.cantidad);
    for (const c of prod.componentes) {
      requeridos.set(c.itemId, (requeridos.get(c.itemId) || 0) + c.cantidad * cant);
    }
  }

  const promociones = await promocionesActivas(prisma);
  const lineasDirecta = items.map((i) => {
    const prod = buscar(i.productoId);
    const cantidad = Number(i.cantidad);
    const linea = lineaConPromocion(prod, prod.precio, cantidad, promociones);
    return { ...linea, item: i, producto: prod, cantidad, impuesto: impuestoSobrePrecio(linea.total, prod.iva || 0, true) };
  });
  const precioProductos = redondear(lineasDirecta.reduce((s, l) => s + l.total, 0));
  const impuesto = redondear(lineasDirecta.reduce((s, l) => s + l.impuesto, 0));
  const subtotal = redondear(precioProductos - impuesto);
  const total = precioProductos;
  const ivaPctPromedio = subtotal > 0 ? redondear((impuesto / subtotal) * 100) : 0;
  const propinaTotal = Math.max(0, Number(propina) || 0);

  let cli;
  try { cli = await resolverCliente(clienteId, sucursalClienteId); }
  catch (error) { if (error.status) return res.status(error.status).json({ error: error.message }); throw error; }

  const factura = await prisma.$transaction(async (tx) => {
    if (!credito) await validarPagosActivos(tx, pagos, { total, propina: propinaTotal });
    const pedido = await tx.pedido.create({
      data: {
        cliente: cli.nombre,
        clienteId: cli.clienteId,
        estado: 'FACTURADO',
        inventarioDescontado: true,
        items: {
          create: items.map((i) => ({
            productoId: String(i.productoId),
            cantidad: Number(i.cantidad),
            precioUnit: buscar(i.productoId).precio,
          })),
        },
      },
    });
    await validarStockSuficiente(tx, requeridos);
    await descontarInsumos(tx, requeridos, { documentoReferencia: `Pedido #${pedido.id}` });
    const num = await asignarNumeracion(tx, electronica !== false, companiaCodigo, centroOperacionCodigo);
    const lineaPropina = crearLineaPropina(propinaTotal);
    const modeloFactura = electronica === false ? tx.facturaVenta : tx.factura;
    return modeloFactura.create({
      data: {
        pedidoId: pedido.id,
        prefijo: num.prefijo,
        numeroFactura: num.numeroFactura,
        ...(electronica === false && { estadoDIAN: 'NO_APLICA' }),
        tipoDocumentoId: num.tipoDocumentoId,
        companiaCodigo: num.companiaCodigo,
        centroOperacionCodigo: num.centroOperacionCodigo,
        clienteId: cli.clienteId,
        numeroDocumentoCliente: cli.numeroDocumentoCliente,
        nombreCliente: cli.nombreCliente,
        sucursalCliente: cli.sucursalCliente,
        telefonoCliente: cli.telefonoCliente,
        direccionCliente: cli.direccionCliente,
        barrioCliente: cli.barrioCliente,
        ciudadCliente: cli.ciudadCliente,
        emailCliente: cli.emailCliente,
        usuarioId: req.headers['x-usuario-id'] ? String(req.headers['x-usuario-id']) : null,
        subtotal,
        impuestoPct: ivaPctPromedio,
        impuesto,
        total,
        propina: propinaTotal,
        metodoPago: metodoPago || 'EFECTIVO',
        ...(!credito && { pagos: { create: pagos.map(datosPagoRecibido) } }),
        credito: !!credito,
        creditoDias: credito ? (Number(creditoDias) || null) : null,
        vence: credito ? calcularVence(creditoDias) : null,
        aperturaId: apertura.id,
        detalle: {
          create: [
            ...lineasDirecta.map(({ item: i, producto, cantidad: cant, impuesto: lineaIva, total: lineaTotal, descuento, promocion }) => ({
              productoId: String(i.productoId),
              productoCodigo: producto.codigo || null,
              productoNombre: producto.nombre,
              companiaCodigo: num.companiaCodigo,
              centroOperacionCodigo: num.centroOperacionCodigo,
              cantidad: cant,
              unidad: producto.unidad?.abreviatura || 'U',
              precioUnitario: Number(producto.precio) || 0,
              iva: lineaIva,
              total: lineaTotal,
              costo: costoLinea(producto, cant),
              descuento,
              promocion,
            })),
            ...(lineaPropina ? [lineaPropina] : []),
          ],
        },
      },
      include: {
        pedido: { include: { mesa: true, mesera: true, items: { include: { producto: true } } } },
        cliente: true,
        usuario: true,
        apertura: { include: { caja: true } },
        compania: true,
        detalle: { include: { producto: { include: { impuesto: true } } } },
      },
    });
  });

  await auditar({ req, accion: 'FACTURAR', entidad: 'factura', entidadId: factura.id, detalle: `Venta directa • total ${factura.total}` });
  if (electronica === false) {
    return res.status(201).json(factura);
  }
  const facturaFinal = await emitirEnFactus(factura);
  res.status(201).json(facturaFinal);
}));

export default router;
