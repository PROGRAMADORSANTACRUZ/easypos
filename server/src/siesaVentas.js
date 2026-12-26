// Envio automatico de ventas a Siesa UNO EE (servicio web wsUNOEE, metodo ImportarXML).
// Arma el plano de ancho fijo (461 encabezado, 358 medios de pago, 470 movimientos), lo envuelve en XML/SOAP
// y registra cada intento en LogIntegracion (sistema SIESA, tipo VENTA:<id de la factura>).
import { prisma } from './prisma.js';
import { diaColombia } from './fechaColombia.js';
import {
  codigoSucursalSiesa, configSiesa, consecutivo, construirSobreSoap, construirXmlImportar, interpretarRespuestaSiesa,
  limpiarTexto, nitSiesa, numero, postSiesa, texto,
} from './siesaProtocolo.js';

const LOG_SISTEMA = 'SIESA';

// Valores iguales para todos los restaurantes.
export const SIESA_FIJOS = Object.freeze({
  tipoCliente: '001',
  sucursal: '001',
  clienteGenerico: '222222222',
  vendedor: '900326452',
  condicionPago: 'CON',
  moneda: 'COP',
  puntoEnvio: '001',
  caja: '001',
  concepto: '501',
  motivo: '01',
  listaPrecio: '001',
  unidadNegocio: '001',
  claseDocumento: 522,
  claseDocumentoProceso: '070',
  unidadDefecto: 'UND',
  direccionDefecto: 'Calle 123 # 45-67',
  pais: '169',
  departamento: '08',
  ciudad: '001',
});

export {
  codigoSucursalSiesa, configSiesa, consecutivo, construirSobreSoap, construirXmlImportar, interpretarRespuestaSiesa,
  limpiarTexto, nitSiesa, numero, postSiesa, texto,
};

// Documentos del consumidor final: no se crean como cliente en Siesa, solo se usan en la factura.
const DOCUMENTOS_GENERICOS = new Set(['222222222', '222222222222']);

function documentoCliente(factura) {
  return nitSiesa(factura.numeroDocumentoCliente) || SIESA_FIJOS.clienteGenerico;
}

export function medioSiesa(codigo) {
  const partes = String(codigo ?? '').trim().toUpperCase().split('/');
  if (partes.every((parte) => ['EFE', 'EFECTIVO', 'AJP'].includes(parte))) return 'EFE';
  if (partes.every((parte) => ['DAT', 'DTF', 'TARJETA'].includes(parte))) return 'DAT';
  return 'TRA';
}

// Suma lo pagado por medio de Siesa (una sola linea 358 por medio).
export function mediosDePago(factura) {
  const totales = new Map();
  for (const indice of [1, 2, 3, 4]) {
    const valor = Number(factura[`valor${indice}`]) || 0;
    if (valor <= 0) continue;
    const medio = medioSiesa(factura[`metodoPago${indice}`]);
    totales.set(medio, (totales.get(medio) || 0) + valor);
  }
  return [...totales.entries()].map(([medio, valor]) => ({ medio, valor }));
}

const DATOS_MEDIO = {
  EFE: { banco: '', cuenta: '', seguridad: '', autorizacion: '', vencimiento: '', referencia: '' },
  DAT: { banco: '', cuenta: '10000000000', seguridad: '001', autorizacion: '0000001000', vencimiento: '20301231', referencia: '001' },
  TRA: { banco: '01', cuenta: '', seguridad: '', autorizacion: '', vencimiento: '', referencia: '001' },
};

function registro461(fecha, doc, cia, orden, { claseDocumento, observacion }) {
  const cliente = documentoCliente(doc);
  const F = SIESA_FIJOS;
  // Sucursal del cliente en Siesa; el consumidor final y los clientes sin sucursales usan la 001.
  const sucursal = doc.sucursalSiesa || F.sucursal;
  return [
    consecutivo(orden), '0461', '00', '02', cia, '1', '1', '0',
    texto(doc.centroOperacionCodigo, 3), texto(doc.tipoDocumentoCodigo, 3), numero(doc.numeroFactura, 8), fecha,
    texto(cliente, 15), numero(claseDocumento, 3), '0', '0', texto(sucursal, 3), texto(F.tipoCliente, 4),
    texto(doc.centroOperacionCodigo, 3), texto('', 15), texto(cliente, 15), texto(sucursal, 3), texto(F.vendedor, 15),
    texto('', 10), texto('', 12), texto('', 10), texto(F.condicionPago, 3), texto(F.moneda, 3), texto(F.moneda, 3),
    numero(1, 13, 4), texto(F.moneda, 3), numero(1, 13, 4),
    texto(observacion, 2000), texto(F.puntoEnvio, 3), '1',
    texto(doc.nombreCliente, 50), texto(doc.direccionCliente || F.direccionDefecto, 40), texto('', 40), texto('', 40),
    texto(F.pais, 3), texto(F.departamento, 2), texto(F.ciudad, 3), texto('', 40), texto('', 20), texto('', 20),
    texto('', 10), texto('', 50), texto('', 10), texto('', 15), texto('', 3), texto('', 15), texto('', 50), texto('', 15),
    texto('', 30), numero(0, 15), numero(0, 20), numero(0, 20), numero(0, 20), texto('', 255), texto(F.caja, 3), '0',
    texto(doc.tipoDocumentoCodigo, 3), texto('', 5), texto('', 2), texto('', 2), texto(F.claseDocumentoProceso, 3),
    texto('', 20), texto('', 15),
  ].join('');
}

function registro358(orden, doc, cia, { medio, valor }) {
  const d = DATOS_MEDIO[medio];
  return [
    consecutivo(orden), '0358', '00', '01', cia, texto(doc.centroOperacionCodigo, 3), texto(doc.tipoDocumentoCodigo, 3),
    numero(doc.numeroFactura, 8), medio, numero(valor, 20), texto(d.banco, 10), '00000000', texto(d.cuenta, 25),
    texto(d.seguridad, 3), texto(d.autorizacion, 10), texto(d.vencimiento, 8), texto(d.referencia, 30), texto('', 8),
    texto('', 3), texto('', 15), texto('', 255), texto('', 15),
  ].join('');
}

function unidadSiesa(detalle) {
  const deItem = limpiarTexto(detalle.producto?.siesaIdUnidadInventario);
  if (deItem) return deItem;
  // Sin dato de Siesa se envia la unidad del POS tal cual, como el script original (ya aceptada por Siesa).
  return limpiarTexto(detalle.unidad) || SIESA_FIJOS.unidadDefecto;
}

// El item de Siesa se resuelve por la referencia (Producto.codigo); si el producto ya trae el id de Siesa tambien se envia.
function itemSiesa(detalle) {
  const id = String(detalle.producto?.siesaId ?? '').trim();
  return /^\d{1,7}$/.test(id) ? id.padStart(7, '0') : '0000000';
}

// Bodega de venta (vitrina) del centro de operacion: centro + "01" (420 Malambo -> 42001, 421 la 43 -> 42101).
export const bodegaVentaSiesa = (centroOperacionCodigo) => `${String(centroOperacionCodigo || '420').trim()}01`;

function registro470(orden, doc, cia, detalle, linea, { concepto }) {
  const F = SIESA_FIJOS;
  const unidad = unidadSiesa(detalle);
  return [
    consecutivo(orden), '0470', '01', '10', cia, texto(doc.centroOperacionCodigo, 3), texto(doc.tipoDocumentoCodigo, 3),
    numero(doc.numeroFactura, 8), numero(linea, 10), texto('', 55), texto(bodegaVentaSiesa(doc.centroOperacionCodigo), 5), texto('', 10), texto('', 15),
    texto(concepto, 3), texto(F.motivo, 2), '0', texto(doc.centroOperacionCodigo, 3), texto('', 2), texto('', 15),
    texto('', 15), texto(F.listaPrecio, 3), texto('', 4), texto(unidad, 4), numero(detalle.cantidad, 20, 4),
    numero(0, 20, 4), numero(detalle.total, 20, 4), '2', '0', '0', texto('', 255), texto('', 2000), texto('', 40),
    texto(unidad, 4), itemSiesa(detalle), texto(detalle.productoCodigo || detalle.producto?.codigo, 50), texto('', 20),
    texto('', 20), texto('', 20), texto(F.unidadNegocio, 20),
  ].join('');
}

// Devuelve las lineas del plano de UNA factura ya cargada (con detalle y producto). Una devolucion usa el mismo
// plano con su clase (525) y concepto (502), ver construirPlanoDevolucion.
export function construirPlanoVenta(doc, {
  claseDocumento = SIESA_FIJOS.claseDocumento,
  concepto = SIESA_FIJOS.concepto,
  observacion = `POS ${doc.prefijo || ''}${doc.numeroFactura}`,
  documento = 'La factura',
} = {}) {
  const cia = numero(Number(doc.companiaCodigo), 3);
  const detalles = doc.detalle || [];
  const medios = mediosDePago(doc);
  if (!detalles.length) throw new Error(`${documento} no tiene lineas de detalle para enviar a Siesa`);
  if (!medios.length) throw new Error(`${documento} no tiene medios de pago para enviar a Siesa`);
  const fecha = diaColombia(new Date(doc.createdAt)).replaceAll('-', '');

  const lineas = [`${consecutivo(1)}00000001${cia}`];
  let orden = 2;
  lineas.push(registro461(fecha, doc, cia, orden++, { claseDocumento, observacion }));
  for (const medio of medios) lineas.push(registro358(orden++, doc, cia, medio));
  detalles.forEach((detalle, indice) => lineas.push(registro470(orden++, doc, cia, detalle, indice + 1, { concepto })));
  lineas.push(`${consecutivo(orden)}99990001${cia}`);
  return lineas;
}

// Devolucion (documento 1NE): mismo plano que la venta con clase 525 y concepto 502. El medio de pago 358 es el
// medio con que se devolvio el dinero.
export const SIESA_DEVOLUCION = Object.freeze({ claseDocumento: 525, concepto: '502' });

export function construirPlanoDevolucion(devolucion, productos = new Map()) {
  const doc = {
    ...devolucion,
    numeroFactura: devolucion.numero,
    metodoPago1: devolucion.formaPago,
    valor1: devolucion.total,
    detalle: (devolucion.detalle || []).map((linea) => ({
      ...linea,
      producto: productos.get(linea.productoId) || { codigo: linea.productoCodigo },
    })),
  };
  return construirPlanoVenta(doc, {
    ...SIESA_DEVOLUCION,
    observacion: `POS DEVOLUCION ${devolucion.prefijo || ''}${devolucion.numero} DE ${devolucion.facturaPrefijo || ''}${devolucion.facturaNumero}`,
    documento: 'La devolucion',
  });
}

export async function registrar(clave, estado, { request, response, mensaje } = {}) {
  try {
    await prisma.logIntegracion.create({
      data: {
        sistema: LOG_SISTEMA,
        tipo: clave,
        estado,
        request: request ?? null,
        response: response == null ? null : String(response).slice(0, 20000),
        mensaje: mensaje == null ? null : String(mensaje).slice(0, 500),
      },
    });
  } catch (error) {
    console.error('Siesa: no se pudo registrar el log', clave, error.message);
  }
}

const enCurso = new Set();

// Modo agente: el envio lo hace un PC con la VPN de AWS (siesa-agente.mjs) y el servidor solo prepara y registra.
export const modoAgenteSiesa = (env = process.env) => Boolean(env.SIESA_AGENTE_TOKEN) && !configSiesa(env).activo;

async function programarReenvio(clave, forzar) {
  if (!forzar) {
    const previo = await prisma.logIntegracion.findFirst({ where: { sistema: LOG_SISTEMA, tipo: clave, estado: 'OK' } });
    if (previo) return { estado: 'OK', mensaje: 'Ya fue enviado a Siesa' };
  }
  const mensaje = 'Reenvio pedido: lo enviara el agente de Siesa en su proxima corrida';
  await registrar(clave, 'REINICIADO', { mensaje });
  return { estado: 'PROGRAMADO', mensaje };
}

// Un intento de envio de cualquier documento. `clave` es el tipo del log (VENTA:<id>, CLIENTE:<id>, RECIBO:<id>).
// `preparar(cfg)` devuelve { lineas } | { omitido } | { noEncontrado }; si lanza, el error queda registrado.
// Nunca lanza: devuelve { estado, mensaje }. Con `forzar` ignora un envio previo ya aceptado; con `manual` y en
// modo agente solo deja el reenvio programado para el agente.
export async function intentarEnvioSiesa(clave, preparar, { env = process.env, enviar = postSiesa, forzar = false, manual = false } = {}) {
  const cfg = configSiesa(env);
  if (!cfg.activo) {
    if (manual && modoAgenteSiesa(env)) return programarReenvio(clave, forzar);
    return { estado: 'INACTIVO', mensaje: 'El envio a Siesa no esta activo' };
  }
  if (!cfg.url || !cfg.conexion || !cfg.idCia || !cfg.usuario || !cfg.clave) {
    return { estado: 'ERROR', mensaje: 'Faltan variables SIESA_WS_* en el servidor' };
  }
  if (enCurso.has(clave)) return { estado: 'EN_CURSO', mensaje: 'Ya hay un envio en curso' };
  enCurso.add(clave);
  try {
    if (!forzar) {
      const previo = await prisma.logIntegracion.findFirst({ where: { sistema: LOG_SISTEMA, tipo: clave, estado: 'OK' } });
      if (previo) return { estado: 'OK', mensaje: 'Ya fue enviado a Siesa' };
    }

    let preparado;
    try {
      preparado = await preparar(cfg);
    } catch (error) {
      await registrar(clave, 'ERROR', { mensaje: error.message });
      return { estado: 'ERROR', mensaje: error.message };
    }
    if (preparado.noEncontrado) return { estado: 'ERROR', mensaje: 'Documento no encontrado' };
    if (preparado.omitido) {
      await registrar(clave, 'OMITIDO', { mensaje: preparado.omitido });
      return { estado: 'OMITIDO', mensaje: preparado.omitido };
    }
    const { status, cuerpo } = await enviar(cfg, construirXmlImportar(preparado.lineas, cfg));
    const resultado = interpretarRespuestaSiesa(status, cuerpo);
    const estado = resultado.ok ? 'OK' : resultado.transitorio ? 'REINTENTAR' : 'ERROR';
    await registrar(clave, estado, { request: preparado.lineas.join('\n'), response: cuerpo, mensaje: resultado.mensaje });
    return { estado, mensaje: resultado.mensaje };
  } catch (error) {
    console.error('Siesa: fallo inesperado al enviar', clave, error.message);
    return { estado: 'ERROR', mensaje: error.message };
  } finally {
    enCurso.delete(clave);
  }
}

// Prepara el plano de una venta. modelo: 'factura' | 'facturaVenta'.
export async function prepararVenta(modelo, id) {
  const doc = await prisma[modelo].findUnique({
    where: { id },
    include: { detalle: { include: { producto: true } }, cliente: { include: { sucursales: true } } },
  });
  if (!doc) return { noEncontrado: true };
  if (doc.credito) return { omitido: 'Factura a credito: no se envia automaticamente a Siesa' };
  if (doc.cliente) doc.sucursalSiesa = codigoSucursalSiesa(doc.cliente.sucursales, { nombre: doc.sucursalCliente });
  return {
    lineas: construirPlanoVenta(doc),
    verificar: {
      compania: Number(doc.companiaCodigo), centro: doc.centroOperacionCodigo,
      tipo: doc.tipoDocumentoCodigo, numero: Number(doc.numeroFactura),
    },
    clienteId: doc.clienteId && doc.numeroDocumentoCliente && !DOCUMENTOS_GENERICOS.has(nitSiesa(doc.numeroDocumentoCliente))
      ? doc.clienteId : null,
  };
}

// Venta. modelo: 'factura' | 'facturaVenta'.
export function intentarEnvioVentaSiesa(modelo, id, opciones) {
  return intentarEnvioSiesa(`VENTA:${id}`, () => prepararVenta(modelo, id), opciones);
}

// Prepara el plano de una devolucion (1NE). Su cliente es el de la factura original y se asegura en Siesa antes de enviarla.
export async function prepararDevolucion(id) {
  const devolucion = await prisma.devolucion.findUnique({ where: { id }, include: { detalle: true } });
  if (!devolucion) return { noEncontrado: true };
  const ids = devolucion.detalle.map((linea) => linea.productoId).filter(Boolean);
  const productos = new Map((ids.length ? await prisma.producto.findMany({ where: { id: { in: ids } } }) : [])
    .map((producto) => [producto.id, producto]));
  if (devolucion.clienteId) {
    const cliente = await prisma.cliente.findUnique({ where: { id: devolucion.clienteId }, include: { sucursales: true } });
    if (cliente) devolucion.sucursalSiesa = codigoSucursalSiesa(cliente.sucursales, { nombre: devolucion.sucursalCliente });
  }
  return {
    lineas: construirPlanoDevolucion(devolucion, productos),
    verificar: {
      compania: Number(devolucion.companiaCodigo), centro: devolucion.centroOperacionCodigo,
      tipo: devolucion.tipoDocumentoCodigo, numero: Number(devolucion.numero),
    },
    facturaId: devolucion.facturaId,
    // Si la factura original no llego a Siesa (credito, fallo, etc.) su cliente puede no existir alla: se crea antes.
    clienteId: devolucion.clienteId && devolucion.numeroDocumentoCliente
      && !DOCUMENTOS_GENERICOS.has(nitSiesa(devolucion.numeroDocumentoCliente)) ? devolucion.clienteId : null,
  };
}

export function intentarEnvioDevolucionSiesa(id, opciones) {
  return intentarEnvioSiesa(`DEVOLUCION:${id}`, () => prepararDevolucion(id), opciones);
}
