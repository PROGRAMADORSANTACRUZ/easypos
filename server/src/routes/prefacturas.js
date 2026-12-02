// Trazabilidad de pre-cuentas: cada vez que se imprime una prefactura queda registrada con lo que vio el cliente.
// La pueden registrar quienes la pueden imprimir: meseros (pedidos/domicilios.prefactura) y caja (facturacion).
import { Router } from 'express';
import { prisma } from '../prisma.js';

const router = Router();
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const PERMISOS = ['pedidos.prefactura', 'domicilios.prefactura', 'facturas.ver', 'factura_venta.ver'];
const ORIGENES = ['MESERA', 'CAJA'];
const valor = (v) => {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : null;
};

// body: { pedidoId, origen, productos, subtotal, descuento, propina, total }
router.post('/', wrap(async (req, res) => {
  if (!PERMISOS.some((permiso) => (req.usuario?.permisos || []).includes(permiso))) {
    return res.status(403).json({ error: 'No tienes permiso para imprimir prefacturas' });
  }
  const { pedidoId, origen, productos } = req.body || {};
  const montos = { subtotal: valor(req.body?.subtotal), descuento: valor(req.body?.descuento ?? 0), propina: valor(req.body?.propina ?? 0), total: valor(req.body?.total) };
  if (Object.values(montos).some((monto) => monto == null)) return res.status(400).json({ error: 'Valores de la prefactura inválidos' });
  const pedido = await prisma.pedido.findUnique({
    where: { id: Number(pedidoId) || 0 },
    select: { id: true, tipo: true, mesa: { select: { numero: true } }, mesera: { select: { nombre: true } } },
  });
  if (!pedido) return res.status(404).json({ error: 'Pedido no encontrado' });
  const registro = await prisma.prefacturaImpresa.create({
    data: {
      pedidoId: pedido.id,
      tipoPedido: pedido.tipo,
      mesaNumero: pedido.mesa?.numero ?? null,
      meseraNombre: pedido.mesera?.nombre ?? null,
      origen: ORIGENES.includes(origen) ? origen : 'CAJA',
      usuarioId: req.usuario?.id || null,
      usuarioNombre: req.usuario?.nombre || null,
      productos: String(productos || '').slice(0, 4000),
      ...montos,
    },
  });
  res.status(201).json({ consecutivo: registro.consecutivo, fecha: registro.fecha });
}));

export default router;
