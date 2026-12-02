import { Router } from 'express';
import { prisma } from '../prisma.js';
import { auditar } from '../auditoria.js';
import { TIPOS_PROMOCION } from '../promocionesMotor.js';

const router = Router();
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

const limpiar = (v) => {
  if (v === undefined) return undefined;
  if (v === null) return null;
  const s = String(v).trim();
  return s === '' ? null : s;
};
const toNum = (v) => (v === undefined || v === null || v === '' ? null : Number(v));
const toDate = (v) => (v === undefined || v === null || v === '' ? null : new Date(v));
const aBool = (v) => v === true || v === 'true' || v === 1 || v === '1';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;

// Valida y normaliza el cuerpo de una promocion; devuelve { datos } o { error }.
export function datosPromocion(body = {}) {
  const nombre = limpiar(body.nombre);
  if (!nombre) return { error: 'El nombre es obligatorio' };
  const tipo = String(body.tipo || '').trim().toUpperCase();
  if (!TIPOS_PROMOCION[tipo]) return { error: 'Elige el tipo de promoción' };
  const valor = toNum(body.valor);
  const cantidadLleva = toNum(body.cantidadLleva);
  const cantidadPaga = toNum(body.cantidadPaga);
  const cantidadMinima = toNum(body.cantidadMinima);
  const cantidadMaxima = toNum(body.cantidadMaxima);
  if (tipo === 'PORCENTAJE' && !(valor > 0 && valor <= 100)) return { error: 'El porcentaje debe estar entre 1 y 100' };
  if (['PRECIO_ESPECIAL', 'DESDE_CANTIDAD'].includes(tipo) && !(valor > 0)) return { error: 'Indica el precio de la promoción' };
  if (tipo === 'LLEVA_PAGA' && !(Number.isInteger(cantidadLleva) && Number.isInteger(cantidadPaga) && cantidadLleva > cantidadPaga && cantidadPaga >= 0)) {
    return { error: 'En "lleva X paga Y", X debe ser mayor que Y (ej. lleva 2 paga 1)' };
  }
  if (tipo === 'DESDE_CANTIDAD' && !(cantidadMinima > 0)) return { error: 'Indica desde qué cantidad aplica' };
  if (cantidadMinima != null && !(cantidadMinima > 0)) return { error: 'La cantidad "desde" debe ser mayor que 0' };
  if (cantidadMaxima != null && !(cantidadMaxima > 0)) return { error: 'La cantidad "hasta" debe ser mayor que 0' };
  if (cantidadMinima != null && cantidadMaxima != null && cantidadMaxima < cantidadMinima) {
    return { error: 'La cantidad "hasta" debe ser mayor o igual que "desde"' };
  }
  const productoIds = [...new Set((body.productoIds || []).map(String))];
  const categoriaIds = [...new Set((body.categoriaIds || []).map(String))];
  if ([...productoIds, ...categoriaIds].some((id) => !UUID.test(id))) return { error: 'Producto o categoría inválidos' };
  if (!productoIds.length && !categoriaIds.length) return { error: 'Elige al menos un producto o una categoría' };
  const diasSemana = [...new Set((body.diasSemana || []).map(Number))].filter((d) => Number.isInteger(d) && d >= 0 && d <= 6).sort();
  const horaInicio = limpiar(body.horaInicio);
  const horaFin = limpiar(body.horaFin);
  if ((horaInicio && !HORA.test(horaInicio)) || (horaFin && !HORA.test(horaFin))) return { error: 'Las horas deben ser HH:MM' };
  if (horaInicio && horaFin && horaInicio >= horaFin) return { error: 'La hora final debe ser mayor que la inicial' };
  const fechaInicio = toDate(body.fechaInicio);
  const fechaFin = toDate(body.fechaFin);
  if (fechaInicio && fechaFin && fechaFin < fechaInicio) return { error: 'La fecha final debe ser igual o posterior a la inicial' };
  return {
    datos: {
      nombre,
      tipo,
      valor: tipo === 'LLEVA_PAGA' ? null : valor,
      cantidadLleva: tipo === 'LLEVA_PAGA' ? cantidadLleva : null,
      cantidadPaga: tipo === 'LLEVA_PAGA' ? cantidadPaga : null,
      cantidadMinima,
      cantidadMaxima,
      productoIds,
      categoriaIds,
      diasSemana,
      horaInicio,
      horaFin,
      fechaInicio,
      fechaFin,
      activo: body.activo === undefined ? true : aBool(body.activo),
    },
  };
}

// Promociones activas para aplicar en caja y prefacturas (cualquier usuario que venda o tome pedidos).
export const listarPromocionesVigentes = wrap(async (_req, res) => {
  res.json(await prisma.promocion.findMany({ where: { activo: true }, orderBy: { nombre: 'asc' } }));
});

router.get('/', wrap(async (_req, res) => {
  res.json(await prisma.promocion.findMany({ orderBy: { createdAt: 'desc' } }));
}));

router.get('/:id', wrap(async (req, res) => {
  const p = await prisma.promocion.findUnique({ where: { id: String(req.params.id) } });
  if (!p) return res.status(404).json({ error: 'Promoción no encontrada' });
  res.json(p);
}));

router.post('/', wrap(async (req, res) => {
  const { datos, error } = datosPromocion(req.body);
  if (error) return res.status(400).json({ error });
  const p = await prisma.promocion.create({ data: datos });
  await auditar({ req, accion: 'CREAR', entidad: 'promocion', entidadId: p.id, detalle: p.nombre });
  res.status(201).json(p);
}));

router.put('/:id', wrap(async (req, res) => {
  const { datos, error } = datosPromocion(req.body);
  if (error) return res.status(400).json({ error });
  try {
    const p = await prisma.promocion.update({ where: { id: String(req.params.id) }, data: datos });
    await auditar({ req, accion: 'EDITAR', entidad: 'promocion', entidadId: p.id, detalle: p.nombre });
    res.json(p);
  } catch (e) {
    if (e.code === 'P2025') return res.status(404).json({ error: 'Promoción no encontrada' });
    throw e;
  }
}));

router.delete('/:id', wrap(async (req, res) => {
  try {
    await prisma.promocion.delete({ where: { id: String(req.params.id) } });
    await auditar({ req, accion: 'ELIMINAR', entidad: 'promocion', entidadId: String(req.params.id) });
    res.status(204).end();
  } catch (e) {
    if (e.code === 'P2025') return res.status(404).json({ error: 'Promoción no encontrada' });
    throw e;
  }
}));

export default router;
