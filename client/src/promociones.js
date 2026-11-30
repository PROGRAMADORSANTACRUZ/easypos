// Promociones vigentes en caja, prefacturas y cobro. El calculo usa el mismo motor que el servidor
// (promocionesMotor.js) para que el total que ve el cajero sea exactamente el que se factura.
import { api } from './api.js';
import { mejorPromocion } from './promocionesMotor.js';

const redondear = (valor) => Math.round((Number(valor) || 0) * 100) / 100;
let cache = null;
let cargadoEn = 0;

export async function promocionesVigentes({ forzar = false } = {}) {
  if (!forzar && cache && Date.now() - cargadoEn < 60_000) return cache;
  try {
    cache = await api.get('/promociones/vigentes');
    cargadoEn = Date.now();
  } catch {
    cache = cache || [];
  }
  return cache;
}

// { bruto, descuento, total, promocion } de una linea (misma regla que el servidor).
export function lineaConPromocion(producto, precio, cantidad, promociones = [], fecha = new Date()) {
  const bruto = redondear((Number(precio) || 0) * (Number(cantidad) || 0));
  const mejor = mejorPromocion(promociones, producto, precio, cantidad, fecha);
  const descuento = mejor ? Math.min(bruto, mejor.descuento) : 0;
  return { bruto, descuento, total: redondear(bruto - descuento), promocion: descuento > 0 ? mejor.promocion.nombre : null };
}

// Items de un pedido con la promocion aplicada: precioUnit queda como el precio efectivo (neto / cantidad)
// para que los totales y la division de la cuenta salgan netos; precioOriginal conserva el de la carta.
export function itemsConPromocion(items = [], promociones = []) {
  return items.map((item) => {
    const cantidad = Number(item.cantidad) || 0;
    const linea = lineaConPromocion(item.producto, item.precioUnit, cantidad, promociones);
    return {
      ...item,
      precioOriginal: item.precioUnit,
      precioUnit: cantidad > 0 ? linea.total / cantidad : item.precioUnit,
      descuento: linea.descuento,
      promocion: linea.promocion,
      totalLinea: linea.total,
    };
  });
}

export const totalDescuentos = (lineas = []) => lineas.reduce((suma, linea) => suma + (Number(linea.descuento) || 0), 0);
