// Devoluciones (total o parcial) de facturas. Cada una toma su numero del tipo de documento de clase DEVOLUCION
// (codigo 1NE en Siesa), reintegra el inventario y, si se devuelve en efectivo, saca el dinero de la caja abierta.
// El envio a Siesa lo hace el programador o el agente (siesaProgramador.js), igual que las ventas.
import { Router } from 'express';
import { prisma } from '../prisma.js';
import { rangoDiasColombia } from '../fechaColombia.js';
import { auditar } from '../auditoria.js';
import { filtroParesCentros } from '../centrosUsuario.js';
import { reservarNumeroDocumento } from '../numeracionDocumentos.js';
import { calcularInsumosRequeridos, revertirInsumos } from '../inventarioKits.js';
import { esMedioEfectivo } from '../pagosFactura.js';
import { armarLineasDevolucion, disponiblesPorLinea, mediosDeFactura, registrosFacturaDevolucion, totalDevolucion } from '../devolucionesNucleo.js';
import { CODIGO_PRODUCTO_PROPINA } from '../facturaLineas.js';
import { crearNotaCreditoDevolucionFactus, motivoRechazoFactus } from '../factus.js';

const router = Router();
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
export const CLASE_DEVOLUCION = 'DEVOLUCION';
const ORIGENES = ['factura', 'facturaVenta'];
const fallo = (mensaje, status = 400) => Object.assign(new Error(mensaje), { status });

const filtroCentros = (usuario) => filtroParesCentros(usuario?.centrosOperacion);
const documento = (d) => `${d.prefijo || d.tipoDocumentoCodigo || ''}${d.numeroFactura ?? d.numero}`;
// Numero oficial de la factura: el que asigno Factus/DIAN si la acepto (manda sobre el interno del POS).
const documentoOficial = (f) => (f.estadoDIAN === 'ACEPTADA' && f.numeroFactus && !/^SETP/i.test(f.numeroFactus) ? f.numeroFactus : documento(f));

async function buscarFactura(origen, id, usuario) {
  if (!ORIGENES.includes(origen)) return null;
  return prisma[origen].findFirst({
    where: { id: String(id), AND: [filtroCentros(usuario)] },
    include: { detalle: true },
  });
}

async function devueltoPorLinea(cliente, idsLineas) {
  const previas = idsLineas.length
    ? await cliente.devolucionDetalle.findMany({ where: { facturaDetalleId: { in: idsLineas } }, select: { facturaDetalleId: true, cantidad: true } })
    : [];
  const devuelto = new Map();
  for (const { facturaDetalleId, cantidad } of previas) devuelto.set(facturaDetalleId, (devuelto.get(facturaDetalleId) || 0) + cantidad);
  return devuelto;
}

async function aperturaActiva(usuarioId) {
  const propia = usuarioId && await prisma.aperturaCaja.findFirst({
    where: { estado: 'ABIERTA', usuarioId: String(usuarioId) }, orderBy: { fechaApertura: 'desc' },
  });
  return propia || prisma.aperturaCaja.findFirst({ where: { estado: 'ABIERTA' }, orderBy: { fechaApertura: 'desc' } });
}

const resumenFactura = (origen, f) => ({
  origen, id: f.id, documento: documentoOficial(f), prefijo: f.prefijo, numeroFactura: f.numeroFactura,
  tipoDocumentoCodigo: f.tipoDocumentoCodigo, companiaCodigo: f.companiaCodigo, centroOperacionCodigo: f.centroOperacionCodigo,
  fecha: f.createdAt, nombreCliente: f.nombreCliente, numeroDocumentoCliente: f.numeroDocumentoCliente,
  total: f.total, credito: Boolean(f.credito), estado: f.estado || null,
});

// Busca facturas por numero (con o sin prefijo) en los centros del usuario: el interno del POS o el oficial de la DIAN.
router.get('/facturas', wrap(async (req, res) => {
  const texto = String(req.query.numero || '').trim().toUpperCase().replace(/[\s-]/g, '');
  // Los digitos finales ("RM1C452" -> 452): el prefijo puede tener numeros.
  const sufijo = texto.match(/(\d+)$/)?.[1] || '';
  const numero = Number(sufijo);
  if (!Number.isSafeInteger(numero) || numero <= 0) return res.status(400).json({ error: 'Escribe el número de la factura' });
  const resultados = [];
  for (const origen of ORIGENES) {
    const [porInterno, porDian] = await Promise.all([
      prisma[origen].findMany({ where: { numeroFactura: numero, AND: [filtroCentros(req.usuario)] }, orderBy: { createdAt: 'desc' }, take: 20 }),
      origen === 'factura'
        ? prisma.factura.findMany({ where: { numeroFactus: { endsWith: sufijo }, AND: [filtroCentros(req.usuario)] }, orderBy: { createdAt: 'desc' }, take: 20 })
        : [],
    ]);
    const vistos = new Set();
    for (const f of [...porInterno, ...porDian.filter((f) => String(f.numeroFactus).match(/(\d+)$/)?.[1] === sufijo)]) {
      if (vistos.has(f.id)) continue;
      vistos.add(f.id);
      resultados.push(resumenFactura(origen, f));
    }
  }
  res.json(resultados);
}));

// Detalle de una factura con lo que aun se puede devolver y los medios con que se pago.
router.get('/facturas/:origen/:id', wrap(async (req, res) => {
  const factura = await buscarFactura(req.params.origen, req.params.id, req.usuario);
  if (!factura) return res.status(404).json({ error: 'Factura no encontrada' });
  const [devuelto, formas, anteriores] = await Promise.all([
    devueltoPorLinea(prisma, factura.detalle.map((linea) => linea.id)),
    prisma.formaPago.findMany({ where: { activo: true }, orderBy: { id: 'asc' }, select: { id: true, formaPago: true, formaPagoDian: true } }),
    prisma.devolucion.findMany({ where: { facturaId: factura.id }, orderBy: { createdAt: 'asc' }, select: { id: true, prefijo: true, numero: true, total: true, createdAt: true } }),
  ]);
  res.json({
    ...resumenFactura(req.params.origen, factura),
    lineas: disponiblesPorLinea(factura.detalle, devuelto).map((linea) => ({
      id: linea.id, productoId: linea.productoId, productoCodigo: linea.productoCodigo, productoNombre: linea.productoNombre,
      unidad: linea.unidad, cantidad: linea.cantidad, total: linea.total, devuelto: linea.devuelto, disponible: linea.disponible,
    })),
    mediosFactura: mediosDeFactura(factura),
    formasPago: formas.map((forma) => ({ ...forma, efectivo: esMedioEfectivo(forma.id, formas) })),
    devoluciones: anteriores,
  });
}));

router.get('/', wrap(async (req, res) => {
  const createdAt = rangoDiasColombia(req.query.desde, req.query.hasta);
  const devoluciones = await prisma.devolucion.findMany({
    where: { AND: [filtroCentros(req.usuario)], ...(createdAt && { createdAt }) },
    orderBy: { createdAt: 'desc' },
    take: createdAt ? 1000 : 100,
    include: { detalle: { select: { productoCodigo: true, productoNombre: true, cantidad: true, unidad: true, precioUnitario: true, total: true } } },
  });
  const logs = devoluciones.length ? await prisma.logIntegracion.findMany({
    where: { sistema: 'SIESA', tipo: { in: devoluciones.map(({ id }) => `DEVOLUCION:${id}`) } },
    orderBy: { fecha: 'asc' }, select: { tipo: true, estado: true, mensaje: true },
  }) : [];
  const siesa = new Map(logs.map((log) => [log.tipo.slice('DEVOLUCION:'.length), { estado: log.estado, mensaje: log.mensaje }]));
  res.json(devoluciones.map((d) => ({ ...d, siesa: siesa.get(d.id) || null })));
}));

// Factura electronica de la devolucion con lo necesario para la nota credito y su representacion grafica.
async function facturaDeDevolucion(devolucion) {
  if (devolucion.origen !== 'factura') return null;
  return prisma.factura.findUnique({
    where: { id: devolucion.facturaId },
    include: {
      cliente: true, compania: true, usuario: true, apertura: { include: { caja: true } },
      detalle: { include: { producto: { include: { impuesto: true } } } },
    },
  });
}

// Lineas devueltas sobre las de la factura: cantidad y total devueltos, con el IVA proporcional de la linea original.
export function lineasDevueltasConImpuesto(detalleDevolucion, detalleFactura) {
  const porId = new Map((detalleFactura || []).map((linea) => [linea.id, linea]));
  return detalleDevolucion.map((devuelta) => {
    const original = porId.get(devuelta.facturaDetalleId) || {};
    const totalOriginal = Number(original.total) || 0;
    const proporcion = totalOriginal > 0
      ? Number(devuelta.total) / totalOriginal
      : (Number(original.cantidad) > 0 ? Number(devuelta.cantidad) / Number(original.cantidad) : 0);
    return {
      ...original,
      productoCodigo: devuelta.productoCodigo || original.productoCodigo,
      productoNombre: devuelta.productoNombre || original.productoNombre,
      unidad: devuelta.unidad || original.unidad,
      cantidad: Number(devuelta.cantidad),
      precioUnitario: Number(devuelta.precioUnitario) || Number(original.precioUnitario) || 0,
      total: Number(devuelta.total),
      iva: Math.round((Number(original.iva) || 0) * proporcion * 100) / 100,
    };
  });
}

// Reporta la devolucion a la DIAN como nota credito que referencia la factura. Nunca lanza: deja el estado y el motivo.
async function reportarDevolucionDian(id) {
  const devolucion = await prisma.devolucion.findUnique({ where: { id: String(id) }, include: { detalle: true } });
  if (!devolucion) return null;
  if (devolucion.estadoDIAN === 'ACEPTADA') return devolucion;
  const guardar = (data) => prisma.devolucion.update({ where: { id: devolucion.id }, data, include: { detalle: true } });
  const factura = await facturaDeDevolucion(devolucion);
  if (!factura || factura.estadoDIAN === 'NO_APLICA') {
    return guardar({ estadoDIAN: 'NO_APLICA', mensajeDIAN: 'La factura no es electrónica: no se reporta a la DIAN' });
  }
  if (factura.estadoDIAN !== 'ACEPTADA' || !factura.numeroFactus) {
    return guardar({
      estadoDIAN: 'PENDIENTE',
      mensajeDIAN: `Primero envía a la DIAN la factura ${documento(factura)} (está ${String(factura.estadoDIAN || 'pendiente').toLowerCase()})`,
    });
  }
  try {
    const lineas = lineasDevueltasConImpuesto(devolucion.detalle, factura.detalle);
    const respuesta = await crearNotaCreditoDevolucionFactus({ devolucion, factura, lineas });
    const nota = { ...(respuesta?.data || {}), ...(respuesta?.data?.credit_note || {}) };
    return guardar({
      estadoDIAN: 'ACEPTADA',
      cude: nota.cude || nota.cufe || null,
      numeroFactus: nota.number || null,
      pdfPath: nota.public_url || nota.links?.public_url || respuesta?.data?.links?.public_url || null,
      fechaAceptacion: nota.validated_at || null,
      mensajeDIAN: null,
    });
  } catch (error) {
    console.error('Factus: fallo la nota credito de la devolucion', devolucion.id, error.message, JSON.stringify(error.detalle));
    return guardar({ estadoDIAN: 'ERROR', mensajeDIAN: motivoRechazoFactus(error).slice(0, 600) });
  }
}

// Envia (o reintenta) la nota credito de la devolucion a la DIAN, cruzada con su factura.
router.post('/:id/enviar-dian', wrap(async (req, res) => {
  const existe = await prisma.devolucion.findFirst({ where: { id: String(req.params.id), AND: [filtroCentros(req.usuario)] }, select: { id: true } });
  if (!existe) return res.status(404).json({ error: 'Devolución no encontrada' });
  const devolucion = await reportarDevolucionDian(existe.id);
  await auditar({ req, accion: 'EDITAR', entidad: 'devolucion', entidadId: devolucion.id, detalle: `Envio a DIAN • ${devolucion.estadoDIAN}` });
  res.json(devolucion);
}));

// Datos para la representacion grafica de la nota credito (mismo formato de la factura electronica).
router.get('/:id/recibo', wrap(async (req, res) => {
  const devolucion = await prisma.devolucion.findFirst({ where: { id: String(req.params.id), AND: [filtroCentros(req.usuario)] }, include: { detalle: true } });
  if (!devolucion) return res.status(404).json({ error: 'Devolución no encontrada' });
  const factura = await facturaDeDevolucion(devolucion);
  res.json({
    ...devolucion,
    detalle: lineasDevueltasConImpuesto(devolucion.detalle, factura?.detalle || []),
    factura: factura ? {
      id: factura.id, prefijo: factura.prefijo, numeroFactura: factura.numeroFactura, createdAt: factura.createdAt,
      cufe: factura.cufe, numeroFactus: factura.numeroFactus, estadoDIAN: factura.estadoDIAN, total: factura.total, propina: factura.propina,
      cliente: factura.cliente, compania: factura.compania, apertura: factura.apertura,
    } : null,
  });
}));

// body: { origen, facturaId, items: [{ detalleId, cantidad }], formaPago, motivo }
router.post('/', wrap(async (req, res) => {
  const { origen, facturaId, items, formaPago: formaPedida, motivo: motivoPedido } = req.body || {};
  const motivo = String(motivoPedido || '').trim();
  if (motivo.length < 3) return res.status(400).json({ error: 'Escribe el motivo de la devolución' });
  if (motivo.length > 500) return res.status(400).json({ error: 'El motivo admite hasta 500 caracteres' });
  const factura = await buscarFactura(origen, facturaId, req.usuario);
  if (!factura) return res.status(404).json({ error: 'Factura no encontrada' });
  if (factura.credito) return res.status(400).json({ error: 'Las facturas a crédito no se devuelven desde aquí: no hubo pago que reembolsar' });
  if (factura.estado && factura.estado !== 'FACTURADA') return res.status(400).json({ error: `La factura está ${String(factura.estado).toLowerCase()}` });

  const formas = await prisma.formaPago.findMany({ where: { activo: true }, select: { id: true, formaPagoDian: true } });
  const formaPago = String(formaPedida || '').trim().toUpperCase();
  if (!formas.some((forma) => forma.id === formaPago)) return res.status(400).json({ error: 'Elige un medio de pago activo para la devolución' });
  const efectivo = esMedioEfectivo(formaPago, formas);
  const apertura = efectivo ? await aperturaActiva(req.usuario?.id) : null;
  if (efectivo && !apertura) return res.status(409).json({ error: 'Abre la caja para devolver en efectivo' });

  let devolucion;
  try {
    devolucion = await prisma.$transaction(async (tx) => {
      // Se recalcula dentro de la transaccion: dos devoluciones simultaneas no pueden pasar de lo vendido
      const devuelto = await devueltoPorLinea(tx, factura.detalle.map((linea) => linea.id));
      const lineas = armarLineasDevolucion(factura.detalle, devuelto, items);
      const total = totalDevolucion(lineas);
      const reserva = await reservarNumeroDocumento(tx, CLASE_DEVOLUCION, {
        companiaCodigo: factura.companiaCodigo, centroOperacionCodigo: factura.centroOperacionCodigo,
      });
      const creada = await tx.devolucion.create({
        data: {
          companiaCodigo: factura.companiaCodigo,
          centroOperacionCodigo: factura.centroOperacionCodigo,
          tipoDocumentoCodigo: reserva.tipoDocumento,
          prefijo: reserva.prefijo,
          numero: reserva.numero,
          origen,
          facturaId: factura.id,
          facturaTipoDocumento: factura.tipoDocumentoCodigo,
          facturaPrefijo: factura.prefijo,
          // El adaptador de facturas entrega el numero como texto; la columna de la devolucion es entera.
          facturaNumero: Number(factura.numeroFactura),
          clienteId: factura.clienteId || null,
          numeroDocumentoCliente: factura.numeroDocumentoCliente || null,
          nombreCliente: factura.nombreCliente || null,
          direccionCliente: factura.direccionCliente || null,
          sucursalCliente: factura.sucursalCliente || null,
          formaPago,
          total,
          motivo,
          aperturaId: apertura?.id || null,
          usuarioId: req.usuario?.id || null,
          usuarioNombre: req.usuario?.nombre || null,
          detalle: { create: lineas },
        },
        include: { detalle: true },
      });
      const referencia = `Devolucion ${creada.prefijo}${creada.numero} de ${documento(factura)}`;

      // Copia en la tabla de la factura original (Factura o FacturaVenta) y su detalle, con TipoDocumento 1NE.
      const cuenta = req.usuario?.id
        ? await tx.usuario.findUnique({ where: { id: String(req.usuario.id) }, select: { usuario: true } }) : null;
      const usuarioNombre = String(cuenta?.usuario || req.usuario?.nombre || 'POS').slice(0, 50);
      const registros = registrosFacturaDevolucion(factura, creada, { usuarioNombre, codigoPropina: CODIGO_PRODUCTO_PROPINA });
      const tablas = origen === 'factura'
        ? { cabecera: tx.facturaCabecera, detalle: tx.facturaDetalle }
        : { cabecera: tx.facturaVentaCabecera, detalle: tx.facturaVentaDetalle };
      await tablas.cabecera.create({ data: registros.cabecera });
      await tablas.detalle.createMany({ data: registros.detalle });

      // Los productos devueltos vuelven al inventario (insumos de su receta), como al cancelar un pedido
      const idsProductos = [...new Set(lineas.map((linea) => linea.productoId).filter(Boolean))];
      if (idsProductos.length) {
        const productos = await tx.producto.findMany({ where: { id: { in: idsProductos } }, include: { componentes: true } });
        const requeridos = calcularInsumosRequeridos(
          lineas.filter((linea) => linea.productoId).map((linea) => ({ productoId: linea.productoId, cantidad: linea.cantidad })),
          productos,
        );
        await revertirInsumos(tx, requeridos, { documentoReferencia: referencia });
      }
      if (efectivo) {
        await tx.movimientoCaja.create({
          data: { aperturaId: apertura.id, usuarioId: req.usuario?.id || null, tipo: 'EGRESO', monto: total, motivo: referencia.slice(0, 250) },
        });
      }
      return creada;
    }, { timeout: 15000 });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message });
    throw error;
  }

  const medioOriginal = mediosDeFactura(factura).includes(formaPago);
  await auditar({
    req, accion: 'CREAR', entidad: 'devolucion', entidadId: devolucion.id,
    detalle: `${devolucion.prefijo}${devolucion.numero} de ${documento(factura)} por ${devolucion.total} en ${formaPago}${medioOriginal ? '' : ' (medio distinto al de la factura)'}`,
  });
  // Nota credito electronica a la DIAN; si falla, la devolucion queda registrada y se reenvia desde el historial.
  const reportada = await reportarDevolucionDian(devolucion.id).catch(() => null);
  res.status(201).json(reportada || devolucion);
}));

export default router;
