import { Router } from 'express';
import { Prisma } from '@prisma/client';
import { prisma } from '../prisma.js';
import { auditar } from '../auditoria.js';
import { centroPermitido } from '../centrosUsuario.js';
import { normalizarBodegas } from '../solicitudesCompraNucleo.js';

const router = Router();
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const exigirEmpresaEditar = (req, res, next) => {
  if ((req.usuario?.permisos || []).includes('empresa.editar')) return next();
  return res.status(403).json({ error: 'No tienes permiso para editar tipos de documento' });
};

const limpiar = (v) => {
  if (v === undefined) return undefined;
  if (v === null) return null;
  const s = String(v).trim();
  return s === '' ? null : s;
};
const aBool = (v) => v === true || v === 'true' || v === 1 || v === '1';
const aInt = (v) => (v === '' || v === null || v === undefined ? null : Number.parseInt(v, 10));
const aFecha = (v) => {
  const s = limpiar(v);
  if (!s) return null;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
};

// Construye el objeto de datos a partir del body (para create/update).
function datosDesdeBody(body, { parcial } = { parcial: false }) {
  const campos = {
    clase: () => limpiar(body.clase),
    esElectronico: () => (body.esElectronico === undefined ? true : aBool(body.esElectronico)),
    codigo: () => limpiar(body.codigo),
    automatico: () => aBool(body.automatico),
    consInicial: () => aInt(body.consInicial),
    consFinal: () => aInt(body.consFinal),
    consProximo: () => aInt(body.consProximo),
    nroResolucion: () => limpiar(body.nroResolucion),
    fechaResolucion: () => aFecha(body.fechaResolucion),
    nroMaxItems: () => aInt(body.nroMaxItems),
    prefijo: () => limpiar(body.prefijo),
    consFormato: () => limpiar(body.consFormato),
    fechaResolucionVcto: () => aFecha(body.fechaResolucionVcto),
    diasAvisoVcto: () => aInt(body.diasAvisoVcto),
    tipoIdentificacion: () => limpiar(body.tipoIdentificacion),
    companiaCodigo: () => limpiar(body.companiaCodigo),
    centroOperacionCodigo: () => limpiar(body.centroOperacionCodigo),
    activo: () => aBool(body.activo),
    // En modo prueba las facturas de este tipo se numeran y guardan pero no se envian a Factus/DIAN.
    modoPrueba: () => aBool(body.modoPrueba),
    // Bodegas que se eligen en el documento (ej. solicitud de compra): [{ codigo, nombre }].
    bodegas: () => normalizarBodegas(body.bodegas ?? null) ?? Prisma.DbNull,
  };
  const data = {};
  for (const [k, fn] of Object.entries(campos)) {
    if (parcial && body[k] === undefined) continue;
    data[k] = fn();
  }
  return data;
}

async function validarAsociacion({ companiaCodigo, centroOperacionCodigo }) {
  if (!companiaCodigo && !centroOperacionCodigo) return null;
  if (!companiaCodigo || !centroOperacionCodigo) return 'Selecciona una compañía y su centro de operaciones';
  const centro = await prisma.centroOperacion.findFirst({
    where: { codigo: centroOperacionCodigo, companiaCodigo },
    select: { codigo: true },
  });
  return centro ? null : 'El centro de operaciones no pertenece a la compañía seleccionada';
}

router.get('/', wrap(async (req, res) => {
  const permisos = req.usuario?.permisos || [];
  if (!['empresa.ver', 'facturas.ver', 'factura_venta.ver'].some((permiso) => permisos.includes(permiso))) {
    return res.status(403).json({ error: 'No tienes permiso para consultar tipos de documento' });
  }
  const companiaCodigo = req.query.companiaCodigo ? String(req.query.companiaCodigo) : null;
  const centroOperacionCodigo = req.query.centroOperacionCodigo ? String(req.query.centroOperacionCodigo) : null;
  if (companiaCodigo || centroOperacionCodigo) {
    if (!companiaCodigo || !centroOperacionCodigo) {
      return res.status(400).json({ error: 'Selecciona compañía y centro de operaciones' });
    }
    if (!centroPermitido(req.usuario?.centrosOperacion, companiaCodigo, centroOperacionCodigo)) {
      return res.status(403).json({ error: 'No tienes asignado este centro de operaciones' });
    }
  } else if (!(req.usuario?.permisos || []).includes('empresa.ver')) {
    return res.status(403).json({ error: 'Selecciona un centro de operaciones asignado para consultar documentos' });
  }
  res.json(await prisma.tipoDocumento.findMany({
    where: companiaCodigo && centroOperacionCodigo ? { companiaCodigo, centroOperacionCodigo } : undefined,
    include: {
      compania: { select: { codigo: true, razonSocial: true } },
      centroOperacion: { select: { codigo: true, descripcion: true } },
      _count: { select: { facturas: true, facturasVenta: true } },
    },
    orderBy: [{ clase: 'asc' }, { codigo: 'asc' }],
  }));
}));

router.get('/asignados', wrap(async (req, res) => {
  const clase = req.query.clase ? String(req.query.clase) : '';
  if (!clase) return res.status(400).json({ error: 'Indica la clase de documento' });
  const permisos = req.usuario?.permisos || [];
  const modulo = clase === 'FACTURA DE VENTA (NO ELECTRONICA)' ? 'factura_venta' : 'facturas';
  if (!permisos.includes('empresa.ver') && !permisos.includes(`${modulo}.ver`) && !permisos.includes(`${modulo}.crear`)) {
    return res.status(403).json({ error: 'No tienes permiso para consultar tipos de documento asignados' });
  }
  const centros = (req.usuario?.centrosOperacion || []).filter((centro) => centro.estado === 'Activo');
  if (!centros.length) return res.json([]);
  const esElectronico = clase === 'FACTURA ELECTRONICA DE VENTA';
  const tipos = await prisma.tipoDocumento.findMany({
    where: {
      clase,
      esElectronico,
      activo: true,
      OR: centros.map((centro) => ({
        companiaCodigo: centro.companiaCodigo,
        centroOperacionCodigo: centro.codigo,
      })),
    },
    orderBy: [{ createdAt: 'asc' }],
  });
  res.json(tipos);
}));

router.get('/:id', wrap(async (req, res) => {
  if (!(req.usuario?.permisos || []).includes('empresa.ver')) return res.status(403).json({ error: 'No tienes permiso para consultar este tipo de documento' });
  const t = await prisma.tipoDocumento.findUnique({ where: { id: String(req.params.id) } });
  if (!t) return res.status(404).json({ error: 'Tipo de documento no encontrado' });
  res.json(t);
}));

router.post('/', exigirEmpresaEditar, wrap(async (req, res) => {
  const data = datosDesdeBody(req.body);
  if (!data.clase) return res.status(400).json({ error: 'La clase es obligatoria' });
  if (!data.codigo) return res.status(400).json({ error: 'El código (C.O) es obligatorio' });
  const errorAsociacion = await validarAsociacion(data);
  if (errorAsociacion) return res.status(400).json({ error: errorAsociacion });
  const t = await prisma.tipoDocumento.create({ data });
  await auditar({ req, accion: 'CREAR', entidad: 'tipoDocumento', entidadId: t.id, detalle: `${t.codigo} ${t.prefijo || ''}`.trim() });
  res.status(201).json(t);
}));

router.put('/:id', exigirEmpresaEditar, wrap(async (req, res) => {
  try {
    const actual = await prisma.tipoDocumento.findUnique({ where: { id: String(req.params.id) } });
    if (!actual) return res.status(404).json({ error: 'Tipo de documento no encontrado' });
    const data = datosDesdeBody(req.body, { parcial: true });
    const errorAsociacion = await validarAsociacion({ ...actual, ...data });
    if (errorAsociacion) return res.status(400).json({ error: errorAsociacion });
    const cambiaAsociacion = (data.companiaCodigo !== undefined && data.companiaCodigo !== actual.companiaCodigo)
      || (data.centroOperacionCodigo !== undefined && data.centroOperacionCodigo !== actual.centroOperacionCodigo);
    if (cambiaAsociacion) {
      const [facturas, facturasVenta] = await Promise.all([
        prisma.factura.count({ where: { tipoDocumentoId: actual.id } }),
        prisma.facturaVenta.count({ where: { tipoDocumentoId: actual.id } }),
      ]);
      if (facturas + facturasVenta > 0) {
        return res.status(409).json({ error: 'No puedes cambiar compañía o centro: este tipo de documento ya tiene facturas asociadas' });
      }
    }
    const t = await prisma.tipoDocumento.update({
      where: { id: String(req.params.id) },
      data,
    });
    await auditar({ req, accion: 'EDITAR', entidad: 'tipoDocumento', entidadId: t.id, detalle: `${t.codigo} ${t.prefijo || ''}`.trim() });
    res.json(t);
  } catch (e) {
    if (e.code === 'P2025') return res.status(404).json({ error: 'Tipo de documento no encontrado' });
    throw e;
  }
}));

router.delete('/:id', exigirEmpresaEditar, wrap(async (req, res) => {
  try {
    await prisma.tipoDocumento.delete({ where: { id: String(req.params.id) } });
    await auditar({ req, accion: 'ELIMINAR', entidad: 'tipoDocumento', entidadId: String(req.params.id) });
    res.status(204).end();
  } catch (e) {
    if (e.code === 'P2025') return res.status(404).json({ error: 'Tipo de documento no encontrado' });
    throw e;
  }
}));

export default router;
