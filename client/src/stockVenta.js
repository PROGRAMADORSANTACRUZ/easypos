// Disponibilidad de un producto con receta en los menus de venta. Con "Vender sin inventario" (Empresa)
// nunca se bloquea: se muestra que no hay stock pero se deja vender y los insumos quedan en negativo.
export const sinStock = (producto) => producto?.disponibles != null && producto.disponibles <= 0;
export const agotado = (producto) => sinStock(producto) && !producto.venderSinInventario;
// Tope de cantidad para el carrito (null = sin tope).
export const topeStock = (producto) => (producto?.venderSinInventario ? null : producto?.disponibles ?? null);
export function etiquetaStock(producto, { corto = false } = {}) {
  if (producto?.disponibles == null) return null;
  if (sinStock(producto)) return producto.venderSinInventario ? 'Sin stock · se vende' : 'Agotado';
  return corto ? `${producto.disponibles} disp.` : `Stock: ${producto.disponibles}`;
}
