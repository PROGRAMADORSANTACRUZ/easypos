// Reporte de planos Siesa: lista ventas y devoluciones por rango de fechas y descarga su plano en TXT
// (ancho fijo, igual al que se envia) o en XML (el <Importar> del servicio ImportarXML, sin la clave).
import { Router } from 'express';
import { prisma } from '../prisma.js';
import { filtroParesCentros } from '../centrosUsuario.js';
import { inicioDiaColombia, finDiaColombia, diaColombia } from '../fechaColombia.js';
import { configSiesa, construirXmlImportar, prepararDevolucion, prepararVenta } from '../siesaVentas.js';

const router = Router();
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const MAX_DOCUMENTOS = 1000;
const DIA = /^\d{4}-\d{2}-\d{2}$/;

function rango(query) {
  const { desde, hasta } = query;
  const valido = (dia) => typeof dia === 'string' && DIA.test(dia) && diaColombia(inicioDiaColombia(dia)) === dia;
  if (!valido(desde) || !valido(hasta) || desde > hasta) {
    throw Object.assign(new Error('Selecciona un rango de fechas válido'), { status: 400 });
  }
  return { gte: inicioDiaColombia(desde), lt: finDiaColombia(hasta) };
}

async function ultimoEstado(claves) {
  if (!claves.length) return new Map();
  const logs = await prisma.logIntegracion.findMany({
    where: { sistema: 'SIESA', tipo: { in: claves } },
    select: { tipo: true, estado: true, mensaje: true },
    orderBy: { fecha: 'asc' },
  });
  return new Map(logs.map((log) => [log.tipo, { estado: log.estado, mensaje: log.mensaje }]));
}

// Documentos del rango en los centros del usuario. tipo: todos | ventas | devoluciones
async function documentos(req) {
  const createdAt = rango(req.query);
  const tipo = String(req.query.tipo || 'todos');
  const centros = filtroParesCentros(req.usuario?.centrosOperacion);
  const lista = [];
  if (tipo !== 'devoluciones') {
    for (const modelo of ['factura', 'facturaVenta']) {
      const filas = await prisma[modelo].findMany({
        where: { createdAt, AND: [centros] },
        select: {
          id: true, prefijo: true, numeroFactura: true, createdAt: true, nombreCliente: true,
          numeroDocumentoCliente: true, totalConPropina: true, credito: true, centroOperacionCodigo: true,
        },
        orderBy: { createdAt: 'asc' },
        take: MAX_DOCUMENTOS,
      });
      lista.push(...filas.map((f) => ({
        clave: `VENTA:${f.id}`, tipo: 'VENTA', modelo, id: f.id, documento: `${f.prefijo || ''}${f.numeroFactura}`,
        fecha: f.createdAt, cliente: f.nombreCliente, nit: f.numeroDocumentoCliente, total: Number(f.totalConPropina) || 0,
        centro: f.centroOperacionCodigo, credito: Boolean(f.credito),
      })));
    }
  }
  if (tipo !== 'ventas') {
    const filas = await prisma.devolucion.findMany({
      where: { createdAt, AND: [centros] },
      orderBy: { createdAt: 'asc' },
      take: MAX_DOCUMENTOS,
    }).catch((error) => { if (error?.code === 'P2021') return []; throw error; });
    lista.push(...filas.map((d) => ({
      clave: `DEVOLUCION:${d.id}`, tipo: 'DEVOLUCION', modelo: 'devolucion', id: d.id,
      documento: `${d.tipoDocumentoCodigo} ${d.prefijo}${d.numero}`, factura: `${d.facturaPrefijo}${d.facturaNumero}`,
      fecha: d.createdAt, cliente: d.nombreCliente, nit: d.numeroDocumentoCliente, total: Number(d.total) || 0,
      centro: d.centroOperacionCodigo, credito: false,
    })));
  }
  lista.sort((a, b) => new Date(a.fecha) - new Date(b.fecha));
  return lista.slice(0, MAX_DOCUMENTOS);
}

async function planoDe(doc) {
  const preparado = doc.tipo === 'DEVOLUCION' ? await prepararDevolucion(doc.id) : await prepararVenta(doc.modelo, doc.id);
  if (preparado.noEncontrado) throw new Error('Documento no encontrado');
  if (preparado.omitido) throw new Error(preparado.omitido);
  return preparado.lineas;
}

// Une varios planos en uno solo (un encabezado, todos los documentos y un cierre) con el consecutivo continuo.
export function unirPlanos(planos) {
  if (!planos.length) return [];
  const cuerpo = planos.flatMap((lineas) => lineas.slice(1, -1).map((linea) => linea.slice(7)));
  const inicio = planos[0][0];
  const cierre = planos[0][planos[0].length - 1].slice(7);
  return [inicio, ...cuerpo.map((resto, i) => `${String(i + 2).padStart(7, '0')}${resto}`), `${String(cuerpo.length + 2).padStart(7, '0')}${cierre}`];
}

function contenido(lineas, formato) {
  if (formato === 'xml') {
    // La clave del servicio nunca sale en el reporte.
    const cfg = { ...configSiesa(), clave: '********' };
    return { contenido: `<?xml version="1.0" encoding="utf-8"?>\n${construirXmlImportar(lineas, cfg)}\n`, tipo: 'application/xml' };
  }
  return { contenido: `${lineas.join('\r\n')}\r\n`, tipo: 'text/plain' };
}

const formatoDe = (valor) => (String(valor).toLowerCase() === 'xml' ? 'xml' : 'txt');

router.get('/', wrap(async (req, res) => {
  const lista = await documentos(req);
  const estados = await ultimoEstado(lista.map((d) => d.clave));
  res.json(lista.map((d) => ({ ...d, siesa: estados.get(d.clave) || null })));
}));

// Un documento: /documento?clave=VENTA:<id>|DEVOLUCION:<id>&formato=txt|xml
router.get('/documento', wrap(async (req, res) => {
  const [tipo, id] = String(req.query.clave || '').split(':');
  const centros = filtroParesCentros(req.usuario?.centrosOperacion);
  let doc = null;
  if (tipo === 'DEVOLUCION') {
    const d = await prisma.devolucion.findFirst({ where: { id: String(id), AND: [centros] } });
    if (d) doc = { tipo, modelo: 'devolucion', id: d.id, nombre: `${d.tipoDocumentoCodigo}-${d.prefijo}${d.numero}` };
  } else if (tipo === 'VENTA') {
    for (const modelo of ['factura', 'facturaVenta']) {
      const f = await prisma[modelo].findFirst({ where: { id: String(id), AND: [centros] }, select: { id: true, prefijo: true, numeroFactura: true } });
      if (f) { doc = { tipo, modelo, id: f.id, nombre: `${f.prefijo || ''}${f.numeroFactura}` }; break; }
    }
  }
  if (!doc) return res.status(404).json({ error: 'Documento no encontrado' });
  const formato = formatoDe(req.query.formato);
  try {
    res.json({ nombre: `plano-${doc.nombre}.${formato}`, ...contenido(await planoDe(doc), formato) });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
}));

// Todos los documentos del rango en un solo archivo: /lote?desde&hasta&tipo&formato
router.get('/lote', wrap(async (req, res) => {
  const lista = await documentos(req);
  const formato = formatoDe(req.query.formato);
  const planos = [];
  const omitidos = [];
  for (const doc of lista) {
    try { planos.push(await planoDe(doc)); } catch (error) { omitidos.push(`${doc.documento}: ${error.message}`); }
  }
  if (!planos.length) return res.status(400).json({ error: omitidos.length ? `Ningún documento tiene plano. ${omitidos.slice(0, 3).join(' | ')}` : 'No hay documentos en ese rango' });
  res.json({
    nombre: `planos-siesa-${req.query.desde}-a-${req.query.hasta}.${formato}`,
    documentos: planos.length,
    omitidos,
    ...contenido(unirPlanos(planos), formato),
  });
}));

export default router;
