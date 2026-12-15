import { Router } from 'express';
import { prisma } from '../prisma.js';
import { permisoModuloFacturacion } from '../middleware/auth.js';

const router = Router();
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// tipo VENTA: factura directa congelada (permiso de facturacion); datos guarda los pagos cargados (cualquier medio),
// lo recibido, la propina y la sucursal. tipo DOMICILIO: domicilio a medio tomar (permiso domicilios.crear); datos
// guarda el cliente, forma de pago, observaciones y ubicacion.
const tipoDe = (req) => (String((req.method === 'POST' ? req.body?.tipo : req.query.tipo) || '').toUpperCase() === 'DOMICILIO' ? 'DOMICILIO' : 'VENTA');

router.use((req, res, next) => {
  if (tipoDe(req) === 'DOMICILIO') {
    if ((req.usuario?.permisos || []).includes('domicilios.crear')) return next();
    return res.status(403).json({ error: 'No tienes permiso para congelar domicilios' });
  }
  const electronica = req.method === 'GET' || req.method === 'DELETE'
    ? req.query.electronica !== 'false'
    : req.body?.electronica !== false;
  return permisoModuloFacturacion(electronica ? 'facturas' : 'factura_venta')(req, res, next);
});

const campos = { id: true, cliente: true, pago: true, items: true, datos: true, createdAt: true };
const filtro = (req) => (tipoDe(req) === 'DOMICILIO'
  ? { usuarioId: req.usuario.id, tipo: 'DOMICILIO' }
  : { usuarioId: req.usuario.id, tipo: 'VENTA', electronica: req.query.electronica !== 'false' });

router.get('/', wrap(async (req, res) => {
  const ventas = await prisma.ventaCongelada.findMany({ where: filtro(req), orderBy: { createdAt: 'desc' }, select: campos });
  res.json(ventas);
}));

router.post('/', wrap(async (req, res) => {
  const tipo = tipoDe(req);
  const { electronica, cliente, pago, items, datos } = req.body;
  if (tipo === 'VENTA' && typeof electronica !== 'boolean') return res.status(400).json({ error: 'Tipo de factura inválido' });
  if (!Array.isArray(items) || items.length === 0 || items.length > 100) {
    return res.status(400).json({ error: 'La venta debe tener entre 1 y 100 productos' });
  }
  if (items.some((item) => !item?.producto?.id || !Number.isFinite(Number(item.cantidad)) || Number(item.cantidad) <= 0)) {
    return res.status(400).json({ error: 'Los productos de la venta no son válidos' });
  }
  if (datos != null && (typeof datos !== 'object' || Array.isArray(datos) || JSON.stringify(datos).length > 20000)) {
    return res.status(400).json({ error: 'Los datos de la venta congelada no son válidos' });
  }

  const venta = await prisma.ventaCongelada.create({
    data: {
      usuarioId: req.usuario.id,
      tipo,
      electronica: tipo === 'VENTA' ? electronica : true,
      cliente: typeof cliente === 'string' ? cliente.slice(0, 250) : null,
      pago: typeof pago === 'string' && pago ? pago.slice(0, 50) : 'EFECTIVO',
      items,
      ...(datos && { datos }),
    },
    select: campos,
  });
  res.status(201).json(venta);
}));

router.delete('/:id', wrap(async (req, res) => {
  const resultado = await prisma.ventaCongelada.deleteMany({ where: { id: req.params.id, ...filtro(req) } });
  if (resultado.count === 0) return res.status(404).json({ error: 'Venta congelada no encontrada' });
  res.status(204).end();
}));

export default router;
