import { Router } from 'express';
import { prisma } from '../prisma.js';
import { auditar } from '../auditoria.js';

const router = Router();
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const PERMISOS_LECTURA = ['facturas.ver', 'factura_venta.ver'];
const PERMISOS_CREAR = ['facturas.crear', 'factura_venta.crear'];
router.use((req, res, next) => {
  const permisos = req.usuario?.permisos || [];
  const permitidos = ['GET', 'HEAD'].includes(req.method)
    ? PERMISOS_LECTURA
    : req.method === 'DELETE'
      ? ['facturas.anular', 'factura_venta.crear']
      : PERMISOS_CREAR;
  if (permitidos.some((permiso) => permisos.includes(permiso))) return next();
  return res.status(403).json({ error: 'No tienes permiso para consultar o modificar detalles de facturas' });
});

const conRelaciones = { producto: { include: { unidad: true } }, compania: true, centroOperacion: true };

async function snapshotProducto(productoId) {
  if (!productoId) return { productoCodigo: null, productoNombre: null, unidad: null };
  const producto = await prisma.producto.findUnique({
    where: { id: String(productoId) },
    select: { codigo: true, nombre: true, costo: true, unidad: { select: { abreviatura: true } } },
  });
  if (!producto) return { productoCodigo: null, productoNombre: null, unidad: null };
  return {
    productoCodigo: producto.codigo,
    productoNombre: producto.nombre,
    unidad: producto.unidad?.abreviatura || 'U',
    costoUnitario: Number(producto.costo) || 0,
  };
}

async function asociacionFactura(facturaId, preferirVenta = false) {
  if (!facturaId) return { facturaId: null, facturaVentaId: null, companiaCodigo: null, centroOperacionCodigo: null };
  const buscarVenta = async () => {
    const factura = await prisma.facturaVenta.findUnique({
      where: { id: String(facturaId) },
      select: {
        id: true,
        companiaCodigo: true,
        centroOperacionCodigo: true,
        numeroFactura: true,
        tipoDocumentoCodigo: true,
        createdAt: true,
        usuarioNombre: true,
      },
    });
    return factura && {
      facturaId: null,
      facturaVentaId: factura.id,
      companiaCodigo: factura.companiaCodigo,
      centroOperacionCodigo: factura.centroOperacionCodigo,
      numeroFactura: factura.numeroFactura,
      tipoDocumentoCodigo: factura.tipoDocumentoCodigo,
      fecha: factura.createdAt,
      usuario: factura.usuarioNombre,
    };
  };
  const buscarElectronica = async () => {
    const factura = await prisma.factura.findUnique({
      where: { id: String(facturaId) },
      select: {
        id: true,
        companiaCodigo: true,
        centroOperacionCodigo: true,
        numeroFactura: true,
        tipoDocumentoCodigo: true,
        createdAt: true,
        usuarioNombre: true,
      },
    });
    return factura && {
      facturaId: factura.id,
      facturaVentaId: null,
      companiaCodigo: factura.companiaCodigo,
      centroOperacionCodigo: factura.centroOperacionCodigo,
      numeroFactura: factura.numeroFactura,
      tipoDocumentoCodigo: factura.tipoDocumentoCodigo,
      fecha: factura.createdAt,
      usuario: factura.usuarioNombre,
    };
  };
  const asociacion = preferirVenta
    ? await buscarVenta() || await buscarElectronica()
    : await buscarElectronica() || await buscarVenta();
  if (!asociacion) throw Object.assign(new Error('Factura no encontrada'), { status: 404 });
  return asociacion;
}

// Listar detalle (filtro opcional ?facturaId= &productoId=)
router.get('/', wrap(async (req, res) => {
  const { facturaId, productoId, electronica } = req.query;
  const where = {
    ...(facturaId && { facturaId: String(facturaId) }),
    ...(productoId && { productoId: String(productoId) }),
  };
  const whereVenta = {
    ...(facturaId && { facturaVentaId: String(facturaId) }),
    ...(productoId && { productoId: String(productoId) }),
  };
  const [detalle, detalleVenta] = await Promise.all([
    electronica === 'false' ? [] : prisma.facturaDetalle.findMany({ where: Object.keys(where).length ? where : undefined, include: conRelaciones }),
    electronica === 'true' ? [] : prisma.facturaVentaDetalle.findMany({ where: Object.keys(whereVenta).length ? whereVenta : undefined, include: conRelaciones }),
  ]);
  res.json([
    ...detalle,
    ...detalleVenta.map(({ facturaVentaId, ...d }) => ({ ...d, facturaId: facturaVentaId })),
  ]);
}));

router.get('/:id', wrap(async (req, res) => {
  const d = await prisma.facturaDetalle.findUnique({ where: { id: String(req.params.id) }, include: conRelaciones });
  if (d) return res.json(d);
  const venta = await prisma.facturaVentaDetalle.findUnique({ where: { id: String(req.params.id) }, include: conRelaciones });
  if (!venta) return res.status(404).json({ error: 'Detalle no encontrado' });
  const { facturaVentaId, ...rest } = venta;
  res.json({ ...rest, facturaId: facturaVentaId });
}));

// Crear una linea de factura
router.post('/', wrap(async (req, res) => {
  const { facturaId, facturaVentaId, electronica, productoId, bodegaId, cantidad, precioUnitario, iva, total, costo } = req.body;
  const id = facturaVentaId || facturaId;
  const { costoUnitario = 0, ...snapshot } = await snapshotProducto(productoId);
  const costoFinal = costo !== undefined ? Number(costo) || 0 : Math.round(costoUnitario * (Number(cantidad) || 0) * 100) / 100;
  const asociacion = id ? await asociacionFactura(id, electronica === false) : {
    facturaId: null, facturaVentaId: null, companiaCodigo: null, centroOperacionCodigo: null,
  };
  const esVenta = electronica === false || !!asociacion.facturaVentaId;
  if (esVenta) {
    const d = await prisma.facturaVentaDetalle.create({
      data: {
        ...asociacion,
        numeroFactura: asociacion.numeroFactura ?? null,
        tipoDocumentoCodigo: asociacion.tipoDocumentoCodigo ?? null,
        fecha: asociacion.fecha ?? null,
        usuario: asociacion.usuario ?? null,
        bodegaId: bodegaId ? String(bodegaId) : null,
        productoId: productoId ? String(productoId) : null,
        ...snapshot,
        cantidad: Number(cantidad) || 0,
        precioUnitario: Number(precioUnitario) || 0,
        iva: Number(iva) || 0,
        total: Number(total) || 0,
        costo: costoFinal,
      },
      include: conRelaciones,
    });
    await auditar({ req, accion: 'CREAR', entidad: 'factura_detalle', entidadId: d.id, detalle: `${d.producto?.nombre || 'Producto'} x${d.cantidad}` });
    return res.status(201).json({ ...d, facturaId: d.facturaVentaId });
  }
  const d = await prisma.facturaDetalle.create({
    data: {
      ...asociacion,
      numeroFactura: asociacion.numeroFactura ?? null,
      tipoDocumentoCodigo: asociacion.tipoDocumentoCodigo ?? null,
      fecha: asociacion.fecha ?? null,
      usuario: asociacion.usuario ?? null,
      bodegaId: bodegaId ? String(bodegaId) : null,
      productoId: productoId ? String(productoId) : null,
      ...snapshot,
      cantidad: Number(cantidad) || 0,
      precioUnitario: Number(precioUnitario) || 0,
      iva: Number(iva) || 0,
      total: Number(total) || 0,
      costo: costoFinal,
    },
    include: conRelaciones,
  });
  await auditar({ req, accion: 'CREAR', entidad: 'factura_detalle', entidadId: d.id, detalle: `${d.producto?.nombre || 'Producto'} x${d.cantidad}` });
  res.status(201).json(d);
}));

router.put('/:id', wrap(async (req, res) => {
  const { facturaId, facturaVentaId, electronica, productoId, bodegaId, cantidad, precioUnitario, iva, total, costo } = req.body;
  const { costoUnitario, ...snapshot } = productoId !== undefined ? await snapshotProducto(productoId) : {};
  // El costo se toma si viene; si cambia el producto y la cantidad, se recalcula con el costo del producto.
  const costoNuevo = costo !== undefined ? Number(costo) || 0
    : costoUnitario !== undefined && cantidad !== undefined ? Math.round(costoUnitario * (Number(cantidad) || 0) * 100) / 100 : undefined;
  try {
    const existenteVenta = await prisma.facturaVentaDetalle.findUnique({ where: { id: String(req.params.id) } });
    const idFactura = facturaVentaId || facturaId;
    const asociacion = idFactura !== undefined
      ? await asociacionFactura(idFactura, existenteVenta !== null || electronica === false)
      : null;
    if (existenteVenta || electronica === false) {
      const d = await prisma.facturaVentaDetalle.update({
        where: { id: String(req.params.id) },
        data: {
          ...(asociacion && asociacion.facturaVentaId && asociacion),
          ...(bodegaId !== undefined && { bodegaId: bodegaId ? String(bodegaId) : null }),
          ...(productoId !== undefined && { productoId: productoId ? String(productoId) : null }),
          ...snapshot,
          ...(cantidad !== undefined && { cantidad: Number(cantidad) || 0 }),
          ...(precioUnitario !== undefined && { precioUnitario: Number(precioUnitario) || 0 }),
          ...(iva !== undefined && { iva: Number(iva) || 0 }),
          ...(total !== undefined && { total: Number(total) || 0 }),
          ...(costoNuevo !== undefined && { costo: costoNuevo }),
        },
        include: conRelaciones,
      });
      await auditar({ req, accion: 'EDITAR', entidad: 'factura_detalle', entidadId: d.id, detalle: `${d.producto?.nombre || 'Producto'} x${d.cantidad}` });
      return res.json({ ...d, facturaId: d.facturaVentaId });
    }
    const d = await prisma.facturaDetalle.update({
      where: { id: String(req.params.id) },
      data: {
        ...(asociacion && asociacion.facturaId && asociacion),
        ...(bodegaId !== undefined && { bodegaId: bodegaId ? String(bodegaId) : null }),
        ...(productoId !== undefined && { productoId: productoId ? String(productoId) : null }),
        ...snapshot,
        ...(cantidad !== undefined && { cantidad: Number(cantidad) || 0 }),
        ...(precioUnitario !== undefined && { precioUnitario: Number(precioUnitario) || 0 }),
        ...(iva !== undefined && { iva: Number(iva) || 0 }),
        ...(total !== undefined && { total: Number(total) || 0 }),
        ...(costoNuevo !== undefined && { costo: costoNuevo }),
      },
      include: conRelaciones,
    });
    await auditar({ req, accion: 'EDITAR', entidad: 'factura_detalle', entidadId: d.id, detalle: `${d.producto?.nombre || 'Producto'} x${d.cantidad}` });
    res.json(d);
  } catch (e) {
    if (e.code === 'P2025') return res.status(404).json({ error: 'Detalle no encontrado' });
    throw e;
  }
}));

router.delete('/:id', wrap(async (req, res) => {
  const id = String(req.params.id);
  try {
    const venta = await prisma.facturaVentaDetalle.findUnique({ where: { id }, select: { id: true } });
    if (venta) await prisma.facturaVentaDetalle.delete({ where: { id } });
    else await prisma.facturaDetalle.delete({ where: { id } });
    await auditar({ req, accion: 'ELIMINAR', entidad: 'factura_detalle', entidadId: id });
    res.status(204).end();
  } catch (e) {
    if (e.code === 'P2025') return res.status(404).json({ error: 'Detalle no encontrado' });
    throw e;
  }
}));

export default router;
