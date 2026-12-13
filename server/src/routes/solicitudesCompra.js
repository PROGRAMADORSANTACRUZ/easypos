// Solicitudes de compra directa (documento SOL de Siesa). Aqui se crean y consultan; el envio a Siesa lo hace
// otro proceso a partir de las solicitudes en estado PENDIENTE.
import { Router } from 'express';
import { prisma } from '../prisma.js';
import { auditar } from '../auditoria.js';
import { armarLineasSolicitud, bodegasDeTipo, CLASE_SOLICITUD_COMPRA } from '../solicitudesCompraNucleo.js';

const router = Router();
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const error = (mensaje, status) => Object.assign(new Error(mensaje), { status });

// Tipos SOL activos de los centros de operacion asignados al usuario.
async function tiposDelUsuario(usuario) {
  const centros = (usuario?.centrosOperacion || []).filter((centro) => centro.estado === 'Activo');
  if (!centros.length) return [];
  return prisma.tipoDocumento.findMany({
    where: {
      clase: CLASE_SOLICITUD_COMPRA,
      activo: true,
      OR: centros.map((centro) => ({ companiaCodigo: centro.companiaCodigo, centroOperacionCodigo: centro.codigo })),
    },
    orderBy: [{ centroOperacionCodigo: 'asc' }, { createdAt: 'asc' }],
  });
}

const centrosDe = (usuario) => (usuario?.centrosOperacion || []).map((centro) => centro.codigo);
const incluirDetalle = { detalle: { orderBy: { linea: 'asc' } } };

router.get('/tipos', wrap(async (req, res) => {
  const tipos = await tiposDelUsuario(req.usuario);
  res.json(tipos.map((tipo) => ({
    id: tipo.id,
    companiaCodigo: tipo.companiaCodigo,
    centroOperacionCodigo: tipo.centroOperacionCodigo,
    codigo: tipo.codigo,
    proximo: tipo.consProximo ?? tipo.consInicial ?? 1,
    bodegas: bodegasDeTipo(tipo),
  })));
}));

// Historial con su detalle (?desde=AAAA-MM-DD&hasta=AAAA-MM-DD&estado=), solo de los centros del usuario.
router.get('/', wrap(async (req, res) => {
  const { desde, hasta, estado } = req.query;
  const fecha = {};
  if (desde) fecha.gte = new Date(`${desde}T00:00:00-05:00`);
  if (hasta) fecha.lte = new Date(`${hasta}T23:59:59.999-05:00`);
  const solicitudes = await prisma.solicitudCompra.findMany({
    where: {
      centroOperacionCodigo: { in: centrosDe(req.usuario) },
      ...(Object.keys(fecha).length && { fecha }),
      ...(estado && { estado: String(estado) }),
    },
    include: incluirDetalle,
    orderBy: [{ fecha: 'desc' }, { numero: 'desc' }],
    take: 300,
  });
  res.json(solicitudes);
}));

router.get('/:id', wrap(async (req, res) => {
  const solicitud = await prisma.solicitudCompra.findUnique({ where: { id: String(req.params.id) }, include: incluirDetalle });
  if (!solicitud || !centrosDe(req.usuario).includes(solicitud.centroOperacionCodigo)) {
    return res.status(404).json({ error: 'Solicitud no encontrada' });
  }
  res.json(solicitud);
}));

// Crea la solicitud: numero = consecutivo del tipo SOL, fecha = hoy, solicitante = usuario en sesion.
router.post('/', wrap(async (req, res) => {
  if (!(req.usuario?.permisos || []).includes('solicitudes_compra.crear')) {
    return res.status(403).json({ error: 'No tienes permiso para crear solicitudes de compra' });
  }
  const { tipoDocumentoId, notas, items } = req.body || {};
  const tipos = await tiposDelUsuario(req.usuario);
  const tipo = tipos.find((opcion) => opcion.id === String(tipoDocumentoId || '')) || (tipos.length === 1 ? tipos[0] : null);
  if (!tipo) {
    return res.status(409).json({
      error: tipos.length
        ? 'Elige el centro de operación de la solicitud'
        : `No tienes un tipo de documento "${CLASE_SOLICITUD_COMPRA}" activo en tus centros de operación (Parámetros → Tipos de documentos).`,
    });
  }
  const notasEncabezado = String(notas ?? '').trim();
  if (notasEncabezado.length > 2000) return res.status(400).json({ error: 'Las notas admiten máximo 2000 caracteres' });
  const ids = [...new Set((Array.isArray(items) ? items : []).map((item) => Number(item?.itemId)).filter(Number.isInteger))];
  const insumos = new Map((ids.length ? await prisma.inventarioItem.findMany({ where: { id: { in: ids } } }) : []).map((item) => [item.id, item]));
  const lineas = armarLineasSolicitud(items, { bodegas: bodegasDeTipo(tipo), insumos });

  const solicitud = await prisma.$transaction(async (tx) => {
    let numero = null;
    for (let intento = 0; intento < 3 && numero == null; intento += 1) {
      const actual = await tx.tipoDocumento.findUnique({ where: { id: tipo.id } });
      const siguiente = actual.consProximo ?? actual.consInicial ?? 1;
      if (actual.consFinal != null && siguiente > actual.consFinal) throw error('El consecutivo de la solicitud de compra llegó al final del rango configurado.', 409);
      const reserva = await tx.tipoDocumento.updateMany({ where: { id: tipo.id, consProximo: actual.consProximo }, data: { consProximo: siguiente + 1 } });
      if (reserva.count) numero = siguiente;
    }
    if (numero == null) throw error('No se pudo reservar el consecutivo. Intenta de nuevo.', 409);
    const documento = { centroOperacionCodigo: tipo.centroOperacionCodigo, tipoDocumentoCodigo: tipo.codigo, numero };
    return tx.solicitudCompra.create({
      data: {
        ...documento,
        tipoDocumentoId: tipo.id,
        companiaCodigo: tipo.companiaCodigo,
        notas: notasEncabezado || null,
        solicitanteId: req.usuario.id,
        solicitanteUsuario: req.usuario.usuario,
        solicitanteNombre: req.usuario.nombre,
        detalle: { create: lineas.map((linea) => ({ ...documento, ...linea })) },
      },
      include: incluirDetalle,
    });
  });
  await auditar({
    req, accion: 'CREAR', entidad: 'solicitud_compra', entidadId: solicitud.id,
    detalle: `${solicitud.centroOperacionCodigo}-${solicitud.tipoDocumentoCodigo}-${solicitud.numero} · ${lineas.length} línea(s)`,
  });
  res.status(201).json(solicitud);
}));

export default router;
