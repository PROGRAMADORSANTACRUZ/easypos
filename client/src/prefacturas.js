// Trazabilidad de pre-cuentas: registra cada prefactura impresa con lo que se le mostro al cliente.
// Devuelve el consecutivo para imprimirlo; si no se pudo registrar (sin conexion o permiso) devuelve null y la
// prefactura se imprime igual.
import { api } from './api.js';

export async function registrarPrefactura(pedido, items, { subtotal, propina, total, origen }) {
  if (!pedido?.id) return null;
  try {
    const registro = await api.post('/prefacturas', {
      pedidoId: pedido.id,
      origen,
      productos: items.map((it) => `${it.cantidad}x ${it.producto?.nombre || it.nombre || ''}`).join(', '),
      subtotal,
      descuento: items.reduce((suma, it) => suma + (Number(it.descuento) || 0), 0),
      propina,
      total,
    });
    return registro?.consecutivo ?? null;
  } catch {
    return null;
  }
}
