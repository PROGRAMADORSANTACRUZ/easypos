// P&G mensual de la sede: ventas, devoluciones, compras y egresos salen del POS; inventarios y gastos se digitan.
import { Router } from 'express';
import { prisma } from '../prisma.js';
import { auditar } from '../auditoria.js';
import { inicioDiaColombia } from '../fechaColombia.js';

const router = Router();
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const redondear = (valor) => Math.round(valor * 100) / 100;
const MES = /^\d{4}-(0[1-9]|1[0-2])$/;

export const CAMPOS_PYG = [
  'inventarioInicial', 'inventarioFinal', 'comprasFuera', 'nomina', 'arriendo', 'servicios', 'gas', 'aseo',
  'mantenimiento', 'publicidad', 'comisiones', 'otrosGastos', 'otrosIngresos', 'gastosFinancieros', 'impuestoRenta',
];

export function mesAnterior(mes) {
  const [anio, numero] = mes.split('-').map(Number);
  return new Date(Date.UTC(anio, numero - 2, 1)).toISOString().slice(0, 7);
}

export function rangoMes(mes) {
  const [anio, numero] = mes.split('-').map(Number);
  const siguiente = new Date(Date.UTC(anio, numero, 1)).toISOString().slice(0, 7);
  return { gte: inicioDiaColombia(`${mes}-01`), lt: inicioDiaColombia(`${siguiente}-01`) };
}

// Solo campos conocidos y valores mayores o iguales a cero; vacio = sin digitar.
export function limpiarDatos(body = {}) {
  const datos = {};
  for (const campo of CAMPOS_PYG) {
    const valor = body[campo];
    if (valor === undefined || valor === null || valor === '') continue;
    const numero = Number(valor);
    if (!Number.isFinite(numero) || numero < 0) throw Object.assign(new Error('Los valores del P&G deben ser números mayores o iguales a cero.'), { status: 400 });
    datos[campo] = redondear(numero);
  }
  return datos;
}

const sinImpuesto = (filas) => redondear(filas.reduce((s, f) => s + (f.total || 0) - (f.impuesto || 0), 0));
const sumar = (filas, campo) => redondear(filas.reduce((s, f) => s + (f[campo] || 0), 0));

async function devolucionesNetas(rango) {
  const devoluciones = await prisma.devolucion.findMany({
    where: { createdAt: rango },
    select: { origen: true, companiaCodigo: true, centroOperacionCodigo: true, tipoDocumentoCodigo: true, numero: true },
  });
  let total = 0;
  for (const [origen, cabecera] of [['factura', 'facturaCabecera'], ['facturaVenta', 'facturaVentaCabecera']]) {
    const claves = devoluciones.filter((d) => d.origen === origen).map((d) => ({
      companiaCodigo: d.companiaCodigo, centroOperacionCodigo: d.centroOperacionCodigo,
      tipoDocumentoCodigo: d.tipoDocumentoCodigo, numeroFactura: d.numero,
    }));
    if (claves.length) total += sinImpuesto(await prisma[cabecera].findMany({ where: { OR: claves }, select: { total: true, impuesto: true } }));
  }
  return redondear(total);
}

export function agruparEgresos(egresos) {
  const grupos = { GASTO: new Map(), COSTO: new Map() };
  for (const egreso of egresos) {
    const tipo = String(egreso.cuentaContable?.tipo || '').toUpperCase() === 'COSTO' ? 'COSTO' : 'GASTO';
    const concepto = egreso.cuentaContable?.nombre || 'Sin cuenta contable';
    grupos[tipo].set(concepto, redondear((grupos[tipo].get(concepto) || 0) + (egreso.monto || 0)));
  }
  const lista = (mapa) => [...mapa].map(([concepto, total]) => ({ concepto, total })).sort((a, b) => b.total - a.total);
  return { egresosGasto: lista(grupos.GASTO), egresosCosto: lista(grupos.COSTO) };
}

router.use((req, res, next) => {
  if (req.usuario?.roles?.includes('ADMIN') || req.usuario?.__dev === true) return next();
  return res.status(403).json({ error: 'Solo un administrador puede ver el P&G' });
});

router.get('/', wrap(async (req, res) => {
  const mes = String(req.query.mes || '');
  if (!MES.test(mes)) return res.status(400).json({ error: 'Selecciona el mes' });
  const rango = rangoMes(mes);
  const venta = { where: { createdAt: rango }, select: { total: true, impuesto: true } };
  const [facturas, ventasPos, devoluciones, compras, egresos, guardado, anterior] = await Promise.all([
    prisma.factura.findMany(venta),
    prisma.facturaVenta.findMany(venta),
    devolucionesNetas(rango),
    prisma.compra.findMany({ where: { fecha: rango }, select: { total: true } }),
    prisma.movimientoCaja.findMany({ where: { tipo: 'EGRESO', fecha: rango }, select: { monto: true, cuentaContable: { select: { nombre: true, tipo: true } } } }),
    prisma.pyGMensual.findUnique({ where: { mes } }),
    prisma.pyGMensual.findUnique({ where: { mes: mesAnterior(mes) } }),
  ]);
  const ventas = [...facturas, ...ventasPos];
  res.json({
    mes,
    automatico: {
      facturas: ventas.length,
      ventas: sinImpuesto(ventas),
      impuesto: sumar(ventas, 'impuesto'),
      devoluciones,
      compras: sumar(compras, 'total'),
      ...agruparEgresos(egresos),
    },
    datos: guardado?.datos || {},
    // El inventario final del mes anterior es el inicial de este.
    inventarioInicialSugerido: anterior?.datos?.inventarioFinal ?? null,
    guardado: guardado ? { por: guardado.usuarioNombre, fecha: guardado.updatedAt } : null,
  });
}));

router.put('/:mes', wrap(async (req, res) => {
  const { mes } = req.params;
  if (!MES.test(mes)) return res.status(400).json({ error: 'Mes no válido' });
  const datos = limpiarDatos(req.body);
  const usuarioNombre = String(req.usuario?.nombre || req.usuario?.usuario || '').slice(0, 100) || null;
  const registro = await prisma.pyGMensual.upsert({ where: { mes }, update: { datos, usuarioNombre }, create: { mes, datos, usuarioNombre } });
  await auditar({ req, accion: 'EDITAR', entidad: 'pyg_mensual', entidadId: mes, detalle: JSON.stringify(datos).slice(0, 500) });
  res.json({ datos: registro.datos, guardado: { por: registro.usuarioNombre, fecha: registro.updatedAt } });
}));

export default router;
