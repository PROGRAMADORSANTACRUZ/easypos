import { Router } from 'express';
import { prisma } from '../prisma.js';
import { auditar } from '../auditoria.js';
import { reservarNumeroDocumento } from '../numeracionDocumentos.js';
import { centroPermitido } from '../centrosUsuario.js';
import { ajustarStockEnBodega, buscarBodegaCompras, calcularInsumosRequeridos, descontarInsumos, validarStockSuficiente, ventaSinInventarioPermitida } from '../inventarioKits.js';
import { conEventoPedido } from '../historialPedidos.js';
import { itemsDeInventarioNormal, validarSinSolicitudesMesa00Pendientes } from '../stockMesa00.js';

const router = Router();
const esAdmin = (usuario) => (usuario?.roles || []).includes('ADMIN');
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

const redondear = (n) => Math.round(n * 100) / 100;

// Asigna el siguiente consecutivo propio de cortesias (independiente de la numeracion DIAN).
async function siguienteConsecutivo(tx, companiaCodigo, centroOperacionCodigo) {
  const { prefijo, consecutivo } = await reservarNumeroDocumento(tx, 'CORTESIA', { companiaCodigo, centroOperacionCodigo });
  const numero = `${prefijo}${String(consecutivo).padStart(6, '0')}`;
  return { consecutivo, numero };
}

const incluir = {
  cliente: true,
  detalle: { include: { producto: true } },
};

// Listar cortesias
router.get('/', wrap(async (_req, res) => {
  const cortesias = await prisma.cortesia.findMany({ orderBy: { createdAt: 'desc' }, include: incluir });
  res.json(cortesias);
}));

router.get('/:id', wrap(async (req, res) => {
  const cortesia = await prisma.cortesia.findUnique({ where: { id: String(req.params.id) }, include: incluir });
  if (!cortesia) return res.status(404).json({ error: 'Cortesia no encontrada' });
  res.json(cortesia);
}));

// Registrar una cortesia: descuenta los insumos de los kits, registra el movimiento de inventario
// y asigna un consecutivo propio. No genera factura DIAN.
// body: { items: [{ productoId, cantidad }], clienteId?, motivo?, observaciones? }
router.post('/', wrap(async (req, res) => {
  const { items, clienteId, motivo, observaciones, companiaCodigo, centroOperacionCodigo } = req.body;

  if (!companiaCodigo || !centroOperacionCodigo) {
    return res.status(400).json({ error: 'Selecciona compañía y centro de operaciones antes de registrar la cortesía' });
  }
  if (!centroPermitido(req.usuario?.centrosOperacion, companiaCodigo, centroOperacionCodigo)) {
    return res.status(403).json({ error: 'No tienes asignado este centro de operaciones' });
  }

  if (!Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ error: 'Agrega al menos un producto a la cortesia' });
  }

  const productoIds = [...new Set(items.map((i) => String(i.productoId)))];
  const productos = await prisma.producto.findMany({
    where: { id: { in: productoIds } },
    include: { componentes: { include: { item: true } } },
  });
  const porId = new Map(productos.map((p) => [p.id, p]));

  // Normalizar lineas y calcular insumos requeridos (agrupados por item)
  const lineas = [];
  const requeridos = new Map(); // itemId -> cantidad total
  for (const i of items) {
    const prod = porId.get(String(i.productoId));
    if (!prod) return res.status(404).json({ error: `Producto no encontrado: ${i.productoId}` });
    const cantidad = Number(i.cantidad) || 0;
    if (cantidad <= 0) return res.status(400).json({ error: `Cantidad invalida para "${prod.nombre}"` });
    lineas.push({ producto: prod, cantidad });
    for (const c of prod.componentes) {
      requeridos.set(c.itemId, (requeridos.get(c.itemId) || 0) + c.cantidad * cantidad);
    }
  }

  // Leer costos para conservarlos en la trazabilidad del movimiento.
  const itemIds = [...requeridos.keys()];
  const insumos = itemIds.length
    ? await prisma.inventarioItem.findMany({ where: { id: { in: itemIds } } })
    : [];
  const costoPorItem = new Map(insumos.map((i) => [i.id, i.costo]));

  const subtotal = redondear(lineas.reduce((s, l) => s + l.producto.precio * l.cantidad, 0));
  const usuarioId = req.headers['x-usuario-id'] ? String(req.headers['x-usuario-id']) : null;
  const cli = clienteId ? await prisma.cliente.findUnique({ where: { id: String(clienteId) } }) : null;

  const cortesia = await prisma.$transaction(async (tx) => {
    await validarStockSuficiente(tx, requeridos);
    const bodega = requeridos.size ? await buscarBodegaCompras(tx) : null;
    const permitirNegativo = requeridos.size ? await ventaSinInventarioPermitida(tx) : false;
    const { consecutivo, numero } = await siguienteConsecutivo(tx, companiaCodigo, centroOperacionCodigo);

    // Descontar insumos y dejar trazabilidad como movimiento de inventario (SALIDA)
    for (const [itemId, cantidad] of requeridos.entries()) {
      await ajustarStockEnBodega(tx, itemId, bodega.id, -cantidad, { permitirNegativo });
      await tx.movimientoInventario.create({
        data: {
          itemId,
          bodegaId: bodega.id,
          tipoMovimiento: 'SALIDA',
          cantidad,
          costoUnitario: costoPorItem.get(itemId) || 0,
          documentoReferencia: numero,
        },
      });
    }

    return tx.cortesia.create({
      data: {
        consecutivo,
        numero,
        clienteId: cli?.id || null,
        motivo: motivo ? String(motivo).slice(0, 200) : null,
        observaciones: observaciones ? String(observaciones) : null,
        subtotal,
        usuarioId,
        estado: esAdmin(req.usuario) ? 'APROBADA' : 'PENDIENTE',
        registradoPor: req.usuario?.nombre ? String(req.usuario.nombre).slice(0, 100) : null,
        detalle: {
          create: lineas.map((l) => ({
            productoId: l.producto.id,
            cantidad: l.cantidad,
            precioUnitario: l.producto.precio,
            total: redondear(l.producto.precio * l.cantidad),
          })),
        },
      },
      include: incluir,
    });
  });

  await auditar({ req, accion: 'CREAR', entidad: 'cortesia', entidadId: cortesia.id, detalle: `${cortesia.numero} • ${lineas.length} item(s)` });
  res.status(201).json(cortesia);
}));

// Cortesia de una cuenta abierta (desde el cobro): no factura ni cobra, libera la mesa y queda PENDIENTE
// hasta que un ADMIN la apruebe. body: { pedidoId, motivo, companiaCodigo, centroOperacionCodigo }
router.post('/desde-pedido', wrap(async (req, res) => {
  const { companiaCodigo, centroOperacionCodigo } = req.body || {};
  const motivo = String(req.body?.motivo || '').trim().slice(0, 200);
  const id = Number(req.body?.pedidoId);
  if (!motivo) return res.status(400).json({ error: 'Escribe el motivo de la cortesía' });
  if (!companiaCodigo || !centroOperacionCodigo) return res.status(400).json({ error: 'Selecciona compañía y centro de operaciones' });
  if (!centroPermitido(req.usuario?.centrosOperacion, companiaCodigo, centroOperacionCodigo)) {
    return res.status(403).json({ error: 'No tienes asignado este centro de operaciones' });
  }
  const pedido = await prisma.pedido.findUnique({
    where: { id },
    include: { items: { include: { producto: { include: { componentes: true, unidad: true } } } } },
  });
  if (!pedido) return res.status(404).json({ error: 'Pedido no encontrado' });
  if (pedido.estado !== 'ABIERTO') return res.status(400).json({ error: 'El pedido no está abierto' });
  if (!pedido.items.length) return res.status(400).json({ error: 'El pedido no tiene productos' });
  const requeridos = calcularInsumosRequeridos(itemsDeInventarioNormal(pedido.items), pedido.items.map((item) => item.producto));
  const subtotal = redondear(pedido.items.reduce((suma, item) => suma + item.precioUnit * item.cantidad, 0));
  // A nombre del cliente elegido en el cobro (si no llega, el que tenga el pedido).
  const clienteId = req.body?.clienteId ? String(req.body.clienteId) : pedido.clienteId;
  const cliente = clienteId ? await prisma.cliente.findUnique({ where: { id: clienteId } }) : null;
  if (req.body?.clienteId && !cliente) return res.status(404).json({ error: 'Cliente no encontrado' });

  const cortesia = await prisma.$transaction(async (tx) => {
    await validarSinSolicitudesMesa00Pendientes(tx, id);
    return conEventoPedido(tx, req, id, 'CORTESIA', async () => {
      const cerrado = await tx.pedido.updateMany({
        where: { id, estado: 'ABIERTO' },
        data: { estado: 'CORTESIA', ...(cliente && { clienteId: cliente.id, cliente: cliente.nombre }) },
      });
      if (!cerrado.count) throw Object.assign(new Error('El pedido ya fue cerrado'), { status: 409 });
      const { consecutivo, numero } = await siguienteConsecutivo(tx, companiaCodigo, centroOperacionCodigo);
      if (!pedido.inventarioDescontado) {
        await validarStockSuficiente(tx, requeridos);
        await descontarInsumos(tx, requeridos, { documentoReferencia: numero });
        await tx.pedido.update({ where: { id }, data: { inventarioDescontado: true } });
      }
      if (pedido.mesaId) await tx.mesa.update({ where: { id: pedido.mesaId }, data: { estado: 'LIBRE' } });
      return tx.cortesia.create({
        data: {
          consecutivo,
          numero,
          clienteId: cliente?.id || null,
          motivo,
          subtotal,
          usuarioId: req.usuario?.id || null,
          estado: 'PENDIENTE',
          pedidoId: id,
          registradoPor: req.usuario?.nombre ? String(req.usuario.nombre).slice(0, 100) : null,
          detalle: {
            create: pedido.items.map((item) => ({
              productoId: item.productoId,
              cantidad: item.cantidad,
              precioUnitario: item.precioUnit,
              total: redondear(item.precioUnit * item.cantidad),
            })),
          },
        },
        include: incluir,
      });
    }, { motivo, detalle: 'Cuenta cerrada como cortesía' });
  });

  await auditar({ req, accion: 'CREAR', entidad: 'cortesia', entidadId: cortesia.id, detalle: `${cortesia.numero} • pedido ${id} • pendiente de aprobación` });
  res.status(201).json(cortesia);
}));

// Aprobar o desaprobar una cortesia pendiente (solo ADMIN). body: { aprobar, motivo }
router.post('/:id/decidir', wrap(async (req, res) => {
  if (!esAdmin(req.usuario)) return res.status(403).json({ error: 'Solo un administrador puede aprobar o desaprobar cortesías' });
  const aprobar = req.body?.aprobar === true;
  const motivo = String(req.body?.motivo || '').trim().slice(0, 250);
  if (!aprobar && !motivo) return res.status(400).json({ error: 'Escribe el motivo de la desaprobación' });
  const cambiada = await prisma.cortesia.updateMany({
    where: { id: String(req.params.id), estado: 'PENDIENTE' },
    data: {
      estado: aprobar ? 'APROBADA' : 'RECHAZADA',
      decididoPor: req.usuario?.nombre ? String(req.usuario.nombre).slice(0, 100) : null,
      fechaDecision: new Date(),
      motivoDecision: motivo || null,
    },
  });
  if (!cambiada.count) return res.status(409).json({ error: 'La cortesía ya no está pendiente' });
  const cortesia = await prisma.cortesia.findUnique({ where: { id: String(req.params.id) }, include: incluir });
  await auditar({ req, accion: 'EDITAR', entidad: 'cortesia', entidadId: cortesia.id, detalle: `${cortesia.numero} ${cortesia.estado}${motivo ? ` • ${motivo}` : ''}` });
  res.json(cortesia);
}));

export default router;
