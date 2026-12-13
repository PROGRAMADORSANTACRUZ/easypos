// Reglas de las devoluciones, sin base de datos para poder probarlas.
const fallo = (mensaje) => Object.assign(new Error(mensaje), { status: 400 });
const redondear = (valor, decimales = 2) => Math.round(valor * 10 ** decimales) / 10 ** decimales;
const TOLERANCIA = 1e-6;

// Lineas de la factura con lo que ya se devolvio y lo que aun se puede devolver.
// devuelto: Map facturaDetalleId -> cantidad devuelta en devoluciones anteriores.
export function disponiblesPorLinea(detalles = [], devuelto = new Map()) {
  return detalles.map((linea) => {
    const yaDevuelto = devuelto.get(linea.id) || 0;
    return { ...linea, devuelto: yaDevuelto, disponible: redondear(Math.max(0, linea.cantidad - yaDevuelto), 4) };
  });
}

// Valida lo pedido ({ detalleId, cantidad }) contra la factura y arma las lineas de la devolucion. El valor de
// cada linea sale del total de la factura en proporcion a lo devuelto, asi incluye los impuestos que se cobraron.
export function armarLineasDevolucion(detalles, devuelto, pedidas) {
  if (!Array.isArray(pedidas)) throw fallo('Indica los productos a devolver');
  const disponibles = new Map(disponiblesPorLinea(detalles, devuelto).map((linea) => [linea.id, linea]));
  const vistas = new Set();
  const lineas = [];
  for (const pedida of pedidas) {
    const cantidad = Number(pedida?.cantidad);
    if (pedida?.cantidad === undefined || pedida?.cantidad === '' || cantidad === 0) continue;
    const linea = disponibles.get(String(pedida?.detalleId));
    if (!linea) throw fallo('Uno de los productos no pertenece a la factura');
    const nombre = linea.productoNombre || linea.productoCodigo || 'el producto';
    if (vistas.has(linea.id)) throw fallo(`${nombre} está repetido en la devolución`);
    vistas.add(linea.id);
    if (!Number.isFinite(cantidad) || cantidad < 0) throw fallo(`Cantidad inválida para ${nombre}`);
    if (cantidad > linea.disponible + TOLERANCIA) {
      throw fallo(linea.disponible > 0
        ? `${nombre}: solo quedan ${linea.disponible} por devolver`
        : `${nombre} ya se devolvió completo`);
    }
    const unitario = linea.cantidad ? linea.total / linea.cantidad : 0;
    lineas.push({
      facturaDetalleId: linea.id,
      productoId: linea.productoId || null,
      productoCodigo: linea.productoCodigo || null,
      productoNombre: linea.productoNombre || null,
      unidad: linea.unidad || null,
      cantidad: redondear(cantidad, 4),
      precioUnitario: redondear(unitario),
      total: redondear(unitario * cantidad),
    });
  }
  if (!lineas.length) throw fallo('Marca al menos un producto y la cantidad a devolver');
  return lineas;
}

export const totalDevolucion = (lineas) => redondear(lineas.reduce((suma, linea) => suma + linea.total, 0));

// La devolucion tambien queda en la tabla de la factura original (Factura o FacturaVenta) y su detalle, con la misma
// estructura, valores positivos y TipoDocumento = el de la devolucion (1NE). El IVA de cada linea es la parte
// proporcional del cobrado en la factura; la propina devuelta va en su campo, igual que en la venta.
export function registrosFacturaDevolucion(factura, devolucion, { usuarioNombre, codigoPropina } = {}) {
  const originales = new Map((factura.detalle || []).map((linea) => [linea.id, linea]));
  const detalle = (devolucion.detalle || []).map((linea) => {
    const original = originales.get(linea.facturaDetalleId) || {};
    const iva = original.cantidad ? redondear((Number(original.iva) || 0) * linea.cantidad / original.cantidad) : 0;
    const costo = original.cantidad ? redondear((Number(original.costo) || 0) * linea.cantidad / original.cantidad) : 0;
    return {
      productoId: linea.productoId || null,
      productoCodigo: linea.productoCodigo || null,
      productoNombre: linea.productoNombre || null,
      cantidad: linea.cantidad,
      unidad: linea.unidad || null,
      precioUnitario: linea.precioUnitario,
      iva,
      total: linea.total,
      costo,
      bodegaId: original.bodegaId || null,
      usuario: usuarioNombre,
    };
  });
  const esPropina = (linea) => codigoPropina && !linea.productoId && linea.productoCodigo === codigoPropina;
  const propina = redondear(detalle.filter(esPropina).reduce((suma, linea) => suma + linea.total, 0));
  const totalConPropina = redondear(devolucion.total);
  const impuesto = redondear(detalle.reduce((suma, linea) => suma + linea.iva, 0));
  const total = redondear(totalConPropina - propina);
  const clave = {
    companiaCodigo: devolucion.companiaCodigo,
    centroOperacionCodigo: devolucion.centroOperacionCodigo,
    tipoDocumentoCodigo: devolucion.tipoDocumentoCodigo,
    numeroFactura: Number(devolucion.numero),
  };
  return {
    cabecera: {
      ...clave,
      prefijo: devolucion.prefijo,
      createdAt: devolucion.createdAt,
      numeroDocumentoCliente: factura.numeroDocumentoCliente || null,
      nombreCliente: factura.nombreCliente || null,
      sucursalCliente: factura.sucursalCliente || null,
      telefonoCliente: factura.telefonoCliente || null,
      direccionCliente: factura.direccionCliente || null,
      barrioCliente: factura.barrioCliente || null,
      ciudadCliente: factura.ciudadCliente || null,
      emailCliente: factura.emailCliente || null,
      subtotal: redondear(total - impuesto),
      impuestoPct: Number(factura.impuestoPct) || 0,
      impuesto,
      total,
      totalConPropina,
      propina,
      metodoPago1: devolucion.formaPago,
      valor1: totalConPropina,
      usuarioNombre,
    },
    detalle: detalle.map((linea) => ({ ...linea, ...clave, fecha: devolucion.createdAt })),
  };
}

// Medios de pago con valor en la factura original (codigos como EFE, DAT, TRA...).
export function mediosDeFactura(factura) {
  const medios = new Set();
  for (const indice of [1, 2, 3, 4]) {
    const codigo = String(factura?.[`metodoPago${indice}`] ?? '').trim().toUpperCase();
    if (codigo && codigo !== '0' && Number(factura?.[`valor${indice}`]) > 0) medios.add(codigo);
  }
  return [...medios];
}
