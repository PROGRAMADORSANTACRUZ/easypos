// Motor de promociones (IDENTICO en server/src/promocionesMotor.js y client/src/promocionesMotor.js;
// un test verifica que no se separen). Calcula el descuento de una linea (producto, precio, cantidad)
// segun las promociones vigentes a la hora de Colombia. Si aplican varias, gana la que mas descuenta.
export const TIPOS_PROMOCION = {
  PORCENTAJE: '% de descuento',
  PRECIO_ESPECIAL: 'Precio especial',
  LLEVA_PAGA: 'Lleva X paga Y',
  DESDE_CANTIDAD: 'Precio por volumen',
};

const ZONA = 'America/Bogota';

// Fecha (AAAA-MM-DD), dia de la semana (0 = domingo) y hora (HH:MM) en Colombia.
export function momentoColombia(fecha = new Date()) {
  const partes = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: ZONA, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', weekday: 'short',
  }).formatToParts(fecha).map((p) => [p.type, p.value]));
  const dias = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return { dia: `${partes.year}-${partes.month}-${partes.day}`, diaSemana: dias[partes.weekday], hora: `${partes.hour}:${partes.minute}` };
}

const soloFecha = (valor) => (valor ? String(valor instanceof Date ? valor.toISOString() : valor).slice(0, 10) : '');

export function promocionVigente(promo, fecha = new Date()) {
  if (!promo || promo.activo === false) return false;
  const ahora = momentoColombia(fecha);
  const desde = soloFecha(promo.fechaInicio);
  const hasta = soloFecha(promo.fechaFin);
  if (desde && ahora.dia < desde) return false;
  if (hasta && ahora.dia > hasta) return false;
  const dias = (promo.diasSemana || []).map(Number);
  if (dias.length && !dias.includes(ahora.diaSemana)) return false;
  if (promo.horaInicio && ahora.hora < promo.horaInicio) return false;
  if (promo.horaFin && ahora.hora >= promo.horaFin) return false;
  return true;
}

export function aplicaAProducto(promo, producto) {
  if (!producto) return false;
  const productos = promo.productoIds || [];
  const categorias = promo.categoriaIds || [];
  return productos.includes(String(producto.id)) || (producto.categoriaId != null && categorias.includes(String(producto.categoriaId)));
}

// Valor bruto de una linea. Si la cantidad lleva decimales (productos por peso) se redondea hacia arriba
// al multiplo de $50 (ej. 1.333 -> 1.350); las cantidades enteras quedan precio x cantidad.
export const REDONDEO_PESO = 50;
export function valorBrutoLinea(precio, cantidad) {
  const bruto = (Number(precio) || 0) * (Number(cantidad) || 0);
  const q = Number(cantidad) || 0;
  if (Math.abs(q - Math.round(q)) < 1e-9) return Math.round(bruto * 100) / 100;
  return Math.ceil(Math.round(bruto * 100) / 100 / REDONDEO_PESO - 1e-9) * REDONDEO_PESO;
}
// Descuento (en pesos, entero) que da una promocion a una linea de `cantidad` a `precio` cada una.
// cantidadMinima: desde cuanto aplica (unidades o kg). cantidadMaxima: tope; lo que pase de ahi va a precio normal.
export function descuentoPromocion(promo, precio, cantidad) {
  const p = Number(precio) || 0;
  const q = Number(cantidad) || 0;
  const valor = Number(promo.valor) || 0;
  const bruto = p * q;
  const minimo = Number(promo.cantidadMinima) || 0;
  const maximo = Number(promo.cantidadMaxima) || 0;
  if (minimo > 0 && q + 1e-9 < minimo) return 0;
  const conDescuento = maximo > 0 ? Math.min(q, maximo) : q;
  let descuento = 0;
  if (promo.tipo === 'PORCENTAJE') {
    descuento = p * conDescuento * Math.min(Math.max(valor, 0), 100) / 100;
  } else if (promo.tipo === 'PRECIO_ESPECIAL' || promo.tipo === 'DESDE_CANTIDAD') {
    descuento = Math.max(0, p - valor) * conDescuento;
  } else if (promo.tipo === 'LLEVA_PAGA') {
    const lleva = Math.floor(Number(promo.cantidadLleva) || 0);
    const paga = Math.floor(Number(promo.cantidadPaga) || 0);
    if (lleva > 0 && paga >= 0 && paga < lleva) descuento = Math.floor(conDescuento / lleva + 1e-9) * (lleva - paga) * p;
  }
  return Math.round(Math.min(Math.max(descuento, 0), bruto));
}

// La mejor promocion vigente para la linea: { promocion, descuento } o null.
export function mejorPromocion(promos, producto, precio, cantidad, fecha = new Date()) {
  let mejor = null;
  for (const promo of promos || []) {
    if (!aplicaAProducto(promo, producto) || !promocionVigente(promo, fecha)) continue;
    const descuento = descuentoPromocion(promo, precio, cantidad);
    if (descuento > 0 && (!mejor || descuento > mejor.descuento)) mejor = { promocion: promo, descuento };
  }
  return mejor;
}
