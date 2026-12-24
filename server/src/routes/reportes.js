import { Router } from 'express';
import { prisma } from '../prisma.js';
import { diaColombia, inicioDiaColombia, finDiaColombia, rangoDiasColombia } from '../fechaColombia.js';
import { filtroHistorialPedidos, estadoActualPedido, estadoAntesDeReenvio } from '../historialPedidos.js';
import { camposMetodoPago, camposValorPago, desglosarFactura } from '../pagosFactura.js';
import { efectivoDeFactura } from './aperturas.js';
import { construirDocumentosCaja } from '../documentosCaja.js';

const router = Router();
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

const pad = (n) => String(n).padStart(2, '0');
const diaKey = diaColombia;
const mesKey = (d) => diaKey(d).slice(0, 7);
function rangoReporte(desde, hasta) {
  const valida = (valor) => typeof valor === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(valor)
    && !Number.isNaN(inicioDiaColombia(valor).getTime()) && diaColombia(inicioDiaColombia(valor)) === valor;
  if ((desde && !valida(desde)) || (hasta && !valida(hasta)) || (desde && hasta && desde > hasta)) {
    throw Object.assign(new Error('Selecciona un rango de fechas válido.'), { status: 400 });
  }
  return { ...(desde && { gte: inicioDiaColombia(desde) }), ...(hasta && { lt: finDiaColombia(hasta) }) };
}
// Semana ISO (ej: 2026-S32)
const semanaKey = (d) => {
  const [anio, mes, dia] = diaKey(d).split('-').map(Number);
  const date = new Date(Date.UTC(anio, mes - 1, dia));
  const dayNum = (date.getUTCDay() + 6) % 7;
  date.setUTCDate(date.getUTCDate() - dayNum + 3);
  const firstThursday = new Date(Date.UTC(date.getUTCFullYear(), 0, 4));
  const week = 1 + Math.round(((date - firstThursday) / 86400000 - 3 + ((firstThursday.getUTCDay() + 6) % 7)) / 7);
  return `${date.getUTCFullYear()}-S${pad(week)}`;
};

// Acumula total y facturas por clave de periodo
// Discriminacion de la factura: base, impuesto, venta (consumo), propina y total facturado (lo que reporta la DIAN).
export function sumarDiscriminado(acc, f) {
  const total = Number(f.total) || 0;
  const propina = Number(f.propina) || 0;
  acc.subtotal = (acc.subtotal || 0) + (Number(f.subtotal) || 0);
  acc.impuesto = (acc.impuesto || 0) + (Number(f.impuesto) || 0);
  acc.propina = (acc.propina || 0) + propina;
  acc.totalFactura = (acc.totalFactura || 0) + total + propina;
  return acc;
}

// --- Fecha DIAN (reportes agrupados como el archivo de la DIAN) ---
const DIAS_ATRAS_DIAN = 30;
export const aceptadaEnDian = (f) => f.estadoDIAN === 'ACEPTADA' && Boolean(f.numeroFactus) && !/^SETP/i.test(String(f.numeroFactus));

// "17-12-2026 04:32:27 PM", "2026-12-17 16:32:27" o ISO -> Date. Sin zona se toma como hora de Colombia.
export function fechaValidacionDian(texto) {
  const valor = String(texto || '').trim();
  if (!valor) return null;
  if (/[zZ]|[+-]\d{2}:?\d{2}$/.test(valor)) {
    const fecha = new Date(valor);
    return Number.isNaN(fecha.getTime()) ? null : fecha;
  }
  const dma = valor.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AaPp][Mm])?/);
  const amd = valor.match(/^(\d{4})-(\d{1,2})-(\d{1,2})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AaPp][Mm])?/);
  const partes = dma ? { d: dma[1], m: dma[2], a: dma[3], h: dma[4], mi: dma[5], s: dma[6], ampm: dma[7] }
    : amd ? { a: amd[1], m: amd[2], d: amd[3], h: amd[4], mi: amd[5], s: amd[6], ampm: amd[7] } : null;
  if (!partes) return null;
  let hora = Number(partes.h) % (partes.ampm ? 12 : 24);
  if (/p/i.test(partes.ampm || '')) hora += 12;
  return new Date(Date.UTC(Number(partes.a), Number(partes.m) - 1, Number(partes.d), hora + 5, Number(partes.mi), Number(partes.s || 0)));
}

// Fecha del envio aceptado a Factus por factura (los 8 primeros caracteres del id van en el reference_code).
async function fechasEnvioDian(desde) {
  const logs = await prisma.logIntegracion.findMany({
    where: { sistema: 'FACTUS', estado: 'OK', tipo: { startsWith: 'FACTURA:' }, ...(desde && { fecha: { gte: desde } }) },
    select: { tipo: true, fecha: true },
  });
  const fechas = new Map();
  for (const log of logs) {
    const id8 = log.tipo.match(/-([0-9a-f]{8})$/i)?.[1]?.toLowerCase();
    if (id8 && (!fechas.has(id8) || fechas.get(id8) < log.fecha)) fechas.set(id8, log.fecha);
  }
  return fechas;
}

export function fechaDianFactura(f, fechas) {
  const id8 = String(f.id || '').replace(/-/g, '').slice(0, 8).toLowerCase();
  return fechas.get(id8) || fechaValidacionDian(f.fechaAceptacion) || f.createdAt;
}

// Numero oficial para el rango del periodo: el de la DIAN si la acepto (RM1C452), si no el interno del POS.
function prefijoYNumero(f) {
  const dian = String(f.numeroFactus || '');
  if (f.estadoDIAN === 'ACEPTADA' && dian && !/^SETP/i.test(dian)) {
    const partes = dian.match(/^(.*?)(\d+)$/);
    if (partes) return { prefijo: partes[1], numero: Number(partes[2]) };
  }
  const numero = Number(f.numeroFactura);
  return Number.isFinite(numero) && numero > 0 ? { prefijo: f.prefijo || '', numero } : null;
}

// Bloques de consecutivos del periodo por prefijo: "RM1C 102-210, 441-443 · FV 10-12".
// Si hay un salto (una factura de otro dia o un numero que falta), se ve como un bloque aparte.
export function textoRangos(rangos) {
  return [...rangos.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([prefijo, numeros]) => {
      const ordenados = [...new Set(numeros)].sort((a, b) => a - b);
      const bloques = [];
      for (const numero of ordenados) {
        const ultimo = bloques[bloques.length - 1];
        if (ultimo && numero === ultimo[1] + 1) ultimo[1] = numero;
        else bloques.push([numero, numero]);
      }
      return `${prefijo ? `${prefijo} ` : ''}${bloques.map(([a, b]) => (a === b ? `${a}` : `${a}-${b}`)).join(', ')}`;
    })
    .join(' · ');
}

function agruparPeriodo(facturas, claveFn) {
  const mapa = new Map();
  for (const f of facturas) {
    const clave = claveFn(new Date(f.createdAt));
    const acc = mapa.get(clave) || { clave, total: 0, facturas: 0, rangos: new Map() };
    acc.total += f.total;
    acc.facturas += 1;
    sumarDiscriminado(acc, f);
    const doc = prefijoYNumero(f);
    if (doc) {
      const numeros = acc.rangos.get(doc.prefijo) || [];
      numeros.push(doc.numero);
      acc.rangos.set(doc.prefijo, numeros);
    }
    mapa.set(clave, acc);
  }
  return [...mapa.values()]
    .map(({ rangos, ...resto }) => ({ ...resto, rango: textoRangos(rangos) }))
    .sort((a, b) => (a.clave < b.clave ? 1 : -1));
}

// Agrupa productos vendidos por clave de periodo -> [{ nombre, cantidad, total }]
function productosPorPeriodo(facturas, claveFn) {
  const mapa = new Map(); // clave -> Map(nombre -> {cantidad,total})
  for (const f of facturas) {
    const clave = claveFn(new Date(f.createdAt));
    if (!mapa.has(clave)) mapa.set(clave, new Map());
    const prods = mapa.get(clave);
    for (const it of f.pedido?.items || []) {
      const nombre = it.producto?.nombre || 'Sin nombre';
      const acc = prods.get(nombre) || { nombre, cantidad: 0, total: 0 };
      acc.cantidad += it.cantidad;
      acc.total += it.precioUnit * it.cantidad;
      prods.set(nombre, acc);
    }
  }
  return [...mapa.entries()]
    .map(([clave, prods]) => ({
      clave,
      items: [...prods.values()].sort((a, b) => b.total - a.total),
    }))
    .sort((a, b) => (a.clave < b.clave ? 1 : -1));
}

router.get('/resumen-facturas-notas', wrap(async (req, res) => {
  const { desde, hasta } = req.query;
  const rango = rangoReporte(desde, hasta);
  const seleccionFactura = {
    createdAt: true, subtotal: true, impuesto: true, total: true, propina: true, usuarioNombre: true,
    usuarioId: true, usuario: { select: { nombre: true } },
    apertura: { select: { caja: { select: { id: true, nombre: true } } } },
    tipoDocumento: { select: { clase: true } },
  };
  const [facturas, ventas, creditos, debitos] = await Promise.all([
    prisma.factura.findMany({ where: { createdAt: rango }, select: seleccionFactura }),
    prisma.facturaVenta.findMany({ where: { createdAt: rango }, select: seleccionFactura }),
    prisma.notaCredito.findMany({ where: { fecha: rango }, select: { fecha: true, total: true, factura: { select: seleccionFactura } } }),
    prisma.notaDebito.findMany({ where: { fecha: rango }, select: { fecha: true, total: true, factura: { select: seleccionFactura } } }),
  ]);
  const grupos = new Map();
  const agregar = (factura, fecha, tipo, valores) => {
    const cajero = factura?.usuario?.nombre || factura?.usuarioNombre || 'Sin cajero';
    const cajeroId = factura?.usuarioId || factura?.usuarioNombre || '';
    const caja = factura?.apertura?.caja;
    const fechaDia = diaColombia(fecha);
    const clave = JSON.stringify([cajeroId, caja?.id || '', fechaDia, tipo]);
    const fila = grupos.get(clave) || { cajeroId, cajero, cajaId: caja?.id || '', caja: caja?.nombre || 'Sin caja', fecha: fechaDia, tipo, bruto: 0, descuentos: null, impuestos: 0, neto: 0, propina: 0 };
    for (const campo of ['bruto', 'impuestos', 'neto', 'propina']) {
      fila[campo] = fila[campo] === null || valores[campo] === null
        ? null : Math.round((fila[campo] + valores[campo]) * 100) / 100;
    }
    grupos.set(clave, fila);
  };
  for (const factura of [...facturas, ...ventas]) {
    agregar(factura, factura.createdAt, factura.tipoDocumento?.clase || 'Factura sin tipo', {
      bruto: factura.subtotal, impuestos: factura.impuesto, neto: factura.total, propina: factura.propina,
    });
  }
  for (const [notas, tipo, signo] of [[creditos, 'Nota crédito', -1], [debitos, 'Nota débito', 1]]) {
    for (const nota of notas) {
      if (nota.total != null && (!Number.isFinite(nota.total) || nota.total < 0)) {
        throw Object.assign(new Error(`Hay una ${tipo.toLowerCase()} con un total inválido. Revisa las notas antes de generar el reporte.`), { status: 409 });
      }
      agregar(nota.factura, nota.fecha, tipo, {
        bruto: null, impuestos: null, neto: nota.total == null ? null : signo * nota.total, propina: null,
      });
    }
  }
  res.json([...grupos.values()].sort((a, b) => a.cajero.localeCompare(b.cajero)
    || a.cajeroId.localeCompare(b.cajeroId) || a.fecha.localeCompare(b.fecha)
    || a.caja.localeCompare(b.caja) || a.tipo.localeCompare(b.tipo)));
}));

router.get('/revision-diaria-pdv', wrap(async (req, res) => {
  const rango = rangoReporte(req.query.desde, req.query.hasta);
  const select = {
    id: true, createdAt: true, companiaCodigo: true, centroOperacionCodigo: true, prefijo: true, numeroFactura: true,
    total: true, propina: true, credito: true, metodoPago: true, usuarioNombre: true, usuarioId: true,
    ...Object.fromEntries([...camposMetodoPago, ...camposValorPago].map((campo) => [campo, true])),
    usuario: { select: { nombre: true } },
    apertura: { select: { caja: { select: { id: true, nombre: true } } } },
    pagos: { where: { formaPago: { not: null } }, select: { formaPago: true, monto: true, recibido: true, vuelto: true } },
  };
  const [electronicas, ventas, formas] = await Promise.all([
    prisma.factura.findMany({ where: { createdAt: rango }, select }),
    prisma.facturaVenta.findMany({ where: { createdAt: rango }, select }),
    prisma.formaPago.findMany({ select: { id: true, formaPago: true } }),
  ]);
  const filas = [];
  for (const factura of [...electronicas, ...ventas]) {
    const esperado = factura.credito ? factura.propina : factura.total + factura.propina;
    if (!Number.isFinite(esperado) || esperado < 0) {
      throw Object.assign(new Error(`La factura ${factura.id} tiene un total inválido.`), { status: 409 });
    }
    let pagos = !factura.credito ? factura.pagos.map((pago) => ({
      metodo: pago.formaPago, monto: pago.monto,
      ingreso: pago.recibido ?? pago.monto, egreso: pago.vuelto || 0,
    })) : [];
    if (pagos.some((pago) => !pago.metodo?.trim() || !Number.isFinite(pago.monto) || pago.monto <= 0)) {
      throw Object.assign(new Error(`La factura ${factura.id} tiene un pago registrado inválido.`), { status: 409 });
    }
    if (!pagos.length && esperado > 0) {
      const registrados = camposMetodoPago.flatMap((campo, indice) => {
        const metodo = factura[campo];
        const monto = factura[camposValorPago[indice]];
        return metodo && metodo !== '0' && Number(monto) > 0 ? [{ metodo, monto: Number(monto) }] : [];
      });
      const historicos = factura.credito ? [] : desglosarFactura(factura);
      const coincide = (partes) => partes.length > 0 && partes.every((parte) => parte.metodo && Number.isFinite(parte.monto) && parte.monto > 0)
        && Math.round(partes.reduce((suma, parte) => suma + parte.monto, 0) * 100) === Math.round(esperado * 100);
      pagos = coincide(registrados) ? registrados : coincide(historicos) ? historicos : [{ metodo: 'SIN DESGLOSE', monto: esperado }];
    }
    const acumulados = new Map();
    const sumar = (a, b) => Math.round(((a || 0) + (b || 0)) * 100) / 100;
    for (const pago of pagos) {
      const actual = acumulados.get(pago.metodo) || { monto: 0, ingreso: 0, egreso: 0 };
      acumulados.set(pago.metodo, {
        monto: sumar(actual.monto, pago.monto),
        ingreso: sumar(actual.ingreso, pago.ingreso ?? pago.monto),
        egreso: sumar(actual.egreso, pago.egreso),
      });
    }
    for (const [metodo, { monto, ingreso, egreso }] of acumulados) {
      const forma = formas.find((item) => item.id === metodo);
      filas.push({
        id: `${factura.id}:${metodo}`, cajeroId: factura.usuarioId || factura.usuarioNombre || '',
        cajero: factura.usuario?.nombre || factura.usuarioNombre || 'Sin cajero',
        fecha: diaColombia(factura.createdAt), compania: factura.companiaCodigo, centro: factura.centroOperacionCodigo,
        cajaId: factura.apertura?.caja?.id || '', caja: factura.apertura?.caja?.nombre || 'Sin caja',
        documento: `${factura.prefijo || ''}${factura.numeroFactura}`, medioId: metodo,
        medio: forma?.formaPago || metodo, moneda: 'COP', ingreso, egreso, neto: monto,
      });
    }
  }
  res.json(filas.sort((a, b) => a.cajero.localeCompare(b.cajero) || a.cajeroId.localeCompare(b.cajeroId)
    || a.medioId.localeCompare(b.medioId) || a.fecha.localeCompare(b.fecha) || a.documento.localeCompare(b.documento)));
}));

router.get('/documentos-caja', wrap(async (req, res) => {
  const rango = rangoReporte(req.query.desde, req.query.hasta);
  const enRango = (fecha) => (!rango.gte || fecha >= rango.gte) && (!rango.lt || fecha < rango.lt);
  const usuario = { select: { nombre: true, usuario: true } };
  // Se leen todas las recogidas y cierres para que el consecutivo no dependa del filtro.
  const [recogidas, cerradas, centrosRaw, formas] = await Promise.all([
    prisma.movimientoCaja.findMany({
      where: { tipo: 'RECOGIDA' },
      select: { id: true, aperturaId: true, fecha: true, monto: true, motivo: true, usuario },
    }),
    prisma.aperturaCaja.findMany({ where: { estado: 'CERRADA', fechaCierre: { not: null } }, select: { id: true } }),
    prisma.$queryRaw`SELECT DISTINCT ON ("aperturaId") "aperturaId", "compania", "centro" FROM (
        SELECT "AperturaId" AS "aperturaId", "CompaniaCodigo" AS "compania", "CentroOperacionCodigo" AS "centro" FROM "FacturaOperacion"
        UNION ALL
        SELECT "AperturaId", "CompaniaCodigo", "CentroOperacionCodigo" FROM "FacturaVentaOperacion"
      ) t WHERE "aperturaId" IS NOT NULL ORDER BY "aperturaId", "centro"`,
    prisma.formaPago.findMany({ select: { id: true, formaPago: true, formaPagoDian: true } }),
  ]);
  const aperturaIds = [...new Set([...recogidas.map((r) => r.aperturaId), ...cerradas.map((a) => a.id)])];
  const aperturas = aperturaIds.length ? await prisma.aperturaCaja.findMany({
    where: { id: { in: aperturaIds } },
    select: { id: true, estado: true, fechaCierre: true, cuadreMedios: true, caja: { select: { nombre: true } }, usuario },
  }) : [];
  const enRangoIds = [...new Set([
    ...recogidas.filter((r) => enRango(r.fecha)).map((r) => r.aperturaId),
    ...aperturas.filter((a) => a.fechaCierre && enRango(a.fechaCierre)).map((a) => a.id),
  ])];
  const seleccion = { aperturaId: true, prefijo: true, numeroFactura: true, pagos: { where: { formaPago: { not: null } }, select: { formaPago: true, monto: true, referencia: true } } };
  const [movimientos, facturas, ventas] = enRangoIds.length ? await Promise.all([
    prisma.movimientoCaja.findMany({ where: { aperturaId: { in: enRangoIds } }, select: { aperturaId: true, tipo: true, monto: true } }),
    prisma.factura.findMany({ where: { aperturaId: { in: enRangoIds } }, select: seleccion }),
    prisma.facturaVenta.findMany({ where: { aperturaId: { in: enRangoIds } }, select: seleccion }),
  ]) : [[], [], []];
  const pagos = [...facturas, ...ventas].flatMap((factura) => factura.pagos.map((pago) => ({
    ...pago, aperturaId: factura.aperturaId, documento: `${factura.prefijo || ''}${factura.numeroFactura}`,
  })));
  const centros = new Map(centrosRaw.map((fila) => [fila.aperturaId, { compania: fila.compania, centro: fila.centro }]));
  const documentos = construirDocumentosCaja({ recogidas, aperturas, pagos, movimientos, formas, centros })
    .filter((documento) => enRango(documento.fecha))
    .map(({ aperturaId, letra, ...documento }) => ({ ...documento, clase: letra }));
  res.json(documentos);
}));

router.get('/movimientos-caja', wrap(async (req, res) => {
  const rango = rangoReporte(req.query.desde, req.query.hasta);
  const movimientos = await prisma.movimientoCaja.findMany({
    where: { fecha: rango },
    select: {
      id: true, fecha: true, tipo: true, monto: true, motivo: true, usuarioId: true,
      usuario: { select: { usuario: true, nombre: true } },
      apertura: { select: { caja: { select: { id: true, nombre: true } } } },
    },
    orderBy: { fecha: 'desc' },
  });
  res.json(movimientos.map((movimiento) => ({
    id: movimiento.id, fecha: movimiento.fecha, tipo: movimiento.tipo, monto: movimiento.monto, motivo: movimiento.motivo,
    cajeroId: movimiento.usuarioId || '', cajero: movimiento.usuario?.nombre || movimiento.usuario?.usuario || 'Sin cajero',
    cajaId: movimiento.apertura?.caja?.id || '', caja: movimiento.apertura?.caja?.nombre || 'Sin caja',
  })));
}));

// Historial de recogidas: parciales (movimientos RECOGIDA) y finales (cierres de caja) con su saldo.
router.get('/recogidas-caja', wrap(async (req, res) => {
  const rango = rangoReporte(req.query.desde, req.query.hasta);
  const enRango = (fecha) => (!rango.gte || fecha >= rango.gte) && (!rango.lt || fecha < rango.lt);
  const centavos = (valor) => Math.round(Number(valor || 0) * 100);
  const pesos = (valor) => valor / 100;

  // El consecutivo se deriva del orden cronologico de todas las recogidas y cierres.
  const [todasRecogidas, todosCierres] = await Promise.all([
    prisma.movimientoCaja.findMany({ where: { tipo: 'RECOGIDA' }, select: { id: true, fecha: true, aperturaId: true } }),
    prisma.aperturaCaja.findMany({ where: { estado: 'CERRADA', fechaCierre: { not: null } }, select: { id: true, fechaCierre: true } }),
  ]);
  const eventos = [
    ...todasRecogidas.map((m) => ({ tipo: 'PARCIAL', id: m.id, fecha: new Date(m.fecha), aperturaId: m.aperturaId })),
    ...todosCierres.map((a) => ({ tipo: 'FINAL', id: a.id, fecha: new Date(a.fechaCierre), aperturaId: a.id })),
  ].sort((a, b) => a.fecha - b.fecha || (a.tipo === b.tipo ? a.id.localeCompare(b.id) : a.tipo === 'PARCIAL' ? -1 : 1))
    .map((evento, indice) => ({ ...evento, consecutivo: `RC-${String(indice + 1).padStart(6, '0')}` }))
    .filter((evento) => enRango(evento.fecha));
  const aperturaIds = [...new Set(eventos.map((evento) => evento.aperturaId))];
  if (!aperturaIds.length) return res.json([]);

  const seleccionFactura = {
    id: true, createdAt: true, total: true, propina: true, metodoPago: true, credito: true,
    pagos: { where: { formaPago: { not: null } }, select: { formaPago: true, monto: true } },
  };
  const [aperturas, movimientos, facturas, ventas, formas, auditorias] = await Promise.all([
    prisma.aperturaCaja.findMany({
      where: { id: { in: aperturaIds } },
      include: { caja: { select: { id: true, nombre: true } }, usuario: { select: { nombre: true, usuario: true } } },
    }),
    prisma.movimientoCaja.findMany({
      where: { aperturaId: { in: aperturaIds } },
      include: { usuario: { select: { nombre: true, usuario: true } } },
    }),
    prisma.factura.findMany({ where: { aperturaId: { in: aperturaIds } }, select: { ...seleccionFactura, aperturaId: true } }),
    prisma.facturaVenta.findMany({ where: { aperturaId: { in: aperturaIds } }, select: { ...seleccionFactura, aperturaId: true } }),
    prisma.formaPago.findMany({ select: { id: true, formaPago: true, formaPagoDian: true, activo: true } }),
    prisma.auditoria.findMany({
      where: { accion: 'CERRAR', entidad: 'apertura_caja', entidadId: { in: aperturaIds } },
      include: { usuario: { select: { nombre: true, usuario: true } } },
      orderBy: { createdAt: 'desc' },
    }),
  ]);

  // Linea de tiempo de efectivo por apertura (en centavos): ventas, ingresos, egresos y recogidas.
  const lineas = new Map();
  for (const apertura of aperturas) lineas.set(apertura.id, { valida: true, cambios: [] });
  for (const factura of [...facturas, ...ventas]) {
    const linea = lineas.get(factura.aperturaId);
    if (!linea) continue;
    try {
      linea.cambios.push({ fecha: new Date(factura.createdAt), monto: centavos(efectivoDeFactura(factura, formas)), orden: 0 });
    } catch {
      linea.valida = false;
    }
  }
  for (const movimiento of movimientos) {
    const linea = lineas.get(movimiento.aperturaId);
    const signo = movimiento.tipo === 'INGRESO' ? 1 : ['EGRESO', 'RECOGIDA'].includes(movimiento.tipo) ? -1 : 0;
    if (linea && signo) linea.cambios.push({ fecha: new Date(movimiento.fecha), monto: signo * centavos(movimiento.monto), orden: 1, id: movimiento.id });
  }
  for (const linea of lineas.values()) linea.cambios.sort((a, b) => a.fecha - b.fecha || a.orden - b.orden || String(a.id || '').localeCompare(String(b.id || '')));

  const porApertura = new Map(aperturas.map((apertura) => [apertura.id, apertura]));
  const porMovimiento = new Map(movimientos.map((movimiento) => [movimiento.id, movimiento]));
  const recogidasPorApertura = new Map();
  for (const movimiento of [...movimientos].filter((m) => m.tipo === 'RECOGIDA').sort((a, b) => new Date(a.fecha) - new Date(b.fecha) || a.id.localeCompare(b.id))) {
    const lista = recogidasPorApertura.get(movimiento.aperturaId) || [];
    lista.push(movimiento.id);
    recogidasPorApertura.set(movimiento.aperturaId, lista);
  }
  const nombre = (usuario) => usuario?.nombre || usuario?.usuario || null;

  const filas = eventos.map((evento) => {
    const apertura = porApertura.get(evento.aperturaId);
    const base = apertura?.valorInicial || 0;
    const comun = {
      id: `${evento.tipo}:${evento.id}`, consecutivo: evento.consecutivo, tipo: evento.tipo, fecha: evento.fecha,
      aperturaId: evento.aperturaId, fechaApertura: apertura?.fechaApertura || null,
      cajaId: apertura?.caja?.id || '', caja: apertura?.caja?.nombre || 'Sin caja', base,
    };
    if (evento.tipo === 'PARCIAL') {
      const movimiento = porMovimiento.get(evento.id);
      const linea = lineas.get(evento.aperturaId);
      let antes = null;
      if (linea?.valida) {
        // Saldo con base justo antes de esta recogida (las de igual hora y menor orden ya restadas).
        const indice = linea.cambios.findIndex((cambio) => cambio.id === evento.id);
        antes = centavos(base) + linea.cambios.slice(0, indice).reduce((suma, cambio) => suma + cambio.monto, 0);
      }
      const monto = centavos(movimiento?.monto);
      return {
        ...comun, cajeroId: movimiento?.usuarioId || '', cajero: nombre(movimiento?.usuario) || 'Sin cajero',
        numeroEnTurno: (recogidasPorApertura.get(evento.aperturaId) || []).indexOf(evento.id) + 1,
        efectivoAntes: antes === null ? null : pesos(antes), monto: pesos(monto),
        saldoDespues: antes === null ? null : pesos(antes - monto),
        observacion: movimiento?.motivo || '', esperado: null, contado: null, diferencia: null, sinConteo: false,
      };
    }
    const cierre = auditorias.find((registro) => registro.entidadId === evento.aperturaId);
    const esperado = apertura?.valorEsperado ?? null;
    const contado = apertura?.valorContado ?? null;
    const monto = contado ?? esperado;
    return {
      ...comun, cajeroId: cierre?.usuarioId || apertura?.usuarioId || '',
      cajero: nombre(cierre?.usuario) || nombre(apertura?.usuario) || 'Sin cajero',
      numeroEnTurno: null, efectivoAntes: esperado, monto,
      saldoDespues: monto === null ? null : 0,
      observacion: apertura?.observacionCierre || '', esperado, contado, diferencia: apertura?.diferencia ?? null,
      sinConteo: contado === null,
    };
  });
  res.json(filas);
}));

// Reporte completo de ventas (filtro opcional ?desde=YYYY-MM-DD&hasta=YYYY-MM-DD)
// Busca una factura por numero (interno del POS o el oficial de la DIAN: "RM1C-452", "RM1C452" o "452")
// y la devuelve completa para verla e imprimirla desde Reportes.
router.get('/buscar-factura', wrap(async (req, res) => {
  const texto = String(req.query.numero || '').trim().toUpperCase().replace(/[\s-]/g, '');
  const sufijo = texto.match(/(\d+)$/)?.[1] || '';
  const numero = Number(sufijo);
  if (!Number.isSafeInteger(numero) || numero <= 0) return res.status(400).json({ error: 'Escribe el número de la factura' });
  const prefijo = texto.slice(0, texto.length - sufijo.length);
  const include = {
    pedido: { include: { mesa: true, mesera: true, items: { include: { producto: true } } } },
    cliente: true,
    usuario: true,
    apertura: { include: { caja: true } },
    detalle: { include: { producto: { include: { impuesto: true } } } },
    tipoDocumento: true,
    compania: true,
    centroOperacion: true,
  };
  const [porInterno, porDian, ventas] = await Promise.all([
    prisma.factura.findMany({ where: { numeroFactura: numero }, include: { ...include, notasCredito: true, notasDebito: true, retenciones: true }, take: 20 }),
    prisma.factura.findMany({ where: { numeroFactus: { endsWith: sufijo } }, include: { ...include, notasCredito: true, notasDebito: true, retenciones: true }, take: 20 }),
    prisma.facturaVenta.findMany({ where: { numeroFactura: numero }, include, take: 20 }),
  ]);
  const vistas = new Set();
  const resultados = [];
  const agregar = (f, coincidencia) => {
    if (vistas.has(f.id)) return;
    if (prefijo && !String(f.prefijo || '').toUpperCase().startsWith(prefijo)
      && !String(f.numeroFactus || '').toUpperCase().startsWith(prefijo)) return;
    vistas.add(f.id);
    resultados.push({ ...f, notasCredito: f.notasCredito || [], notasDebito: f.notasDebito || [], retenciones: f.retenciones || [], coincidencia });
  };
  // Primero el numero oficial (DIAN), que es el que aparece en el reporte y en la tirilla.
  porDian.filter((f) => String(f.numeroFactus).match(/(\d+)$/)?.[1] === sufijo).forEach((f) => agregar(f, 'DIAN'));
  porInterno.forEach((f) => agregar(f, 'POS'));
  ventas.forEach((f) => agregar(f, 'POS'));
  res.json(resultados.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)));
}));

router.get('/', wrap(async (req, res) => {
  const { desde, hasta } = req.query;
  // agrupar=dian: solo facturas aceptadas por la DIAN, ubicadas en el dia en que la DIAN las valido (como el archivo DIAN).
  const porFechaDian = req.query.agrupar === 'dian';
  const inicio = desde ? inicioDiaColombia(desde) : null;
  const fin = hasta ? finDiaColombia(hasta) : null;
  const where = {};
  if (inicio || fin) {
    where.createdAt = {};
    // Una factura vendida dias antes pudo validarse en la DIAN dentro del rango.
    if (inicio) where.createdAt.gte = porFechaDian ? new Date(inicio.getTime() - DIAS_ATRAS_DIAN * 86400000) : inicio;
    if (fin) where.createdAt.lt = fin;
  }

  const include = {
    pedido: {
      include: {
        mesa: true,
        mesera: true,
        items: { include: { producto: { include: { categoria: true, componentes: { include: { item: true } } } } } },
      },
    },
  };
  const [facturasElectronicas, facturasVenta] = await Promise.all([
    prisma.factura.findMany({
      where,
      include: { ...include, notasCredito: true, notasDebito: true, retenciones: true },
    }),
    porFechaDian ? [] : prisma.facturaVenta.findMany({ where, include }),
  ]);
  let facturas = [
    ...facturasElectronicas,
    ...facturasVenta.map((f) => ({ ...f, notasCredito: [], notasDebito: [], retenciones: [] })),
  ];
  if (porFechaDian) {
    const fechas = await fechasEnvioDian(inicio ? new Date(inicio.getTime() - DIAS_ATRAS_DIAN * 86400000) : null);
    facturas = facturas
      .filter(aceptadaEnDian)
      .map((f) => ({ ...f, createdAt: fechaDianFactura(f, fechas) }))
      .filter((f) => (!inicio || f.createdAt >= inicio) && (!fin || f.createdAt < fin));
  }
  facturas.sort((a, b) => b.createdAt - a.createdAt);

  // Compras del mismo periodo (filtran por su propia fecha)
  const whereCompras = {};
  if (desde || hasta) {
    whereCompras.fecha = {};
    if (desde) whereCompras.fecha.gte = inicioDiaColombia(desde);
    if (hasta) whereCompras.fecha.lt = finDiaColombia(hasta);
  }
  const compras = await prisma.compra.findMany({ where: whereCompras, include: { proveedor: true, detalle: { include: { item: true } } } });
  const totalCompras = compras.reduce((s, c) => s + (c.total || 0), 0);

  // Compras agrupadas por insumo (cantidad y costo del periodo)
  const comprasPorInsumo = new Map();
  for (const c of compras) {
    for (const d of c.detalle || []) {
      const nombre = d.item?.nombre || 'Sin insumo';
      const acc = comprasPorInsumo.get(nombre) || { nombre, cantidad: 0, costo: 0 };
      acc.cantidad += d.cantidad || 0;
      acc.costo += (d.cantidad || 0) * (d.costoUnitario || 0);
      comprasPorInsumo.set(nombre, acc);
    }
  }

  // Totales globales
  const totales = { total: 0, subtotal: 0, impuesto: 0, propina: 0, totalFactura: 0, notasCredito: 0, notasDebito: 0, retenciones: 0, totalNeto: 0, facturas: facturas.length, unidades: 0 };
  const porCategoria = new Map();
  const porMesera = new Map();
  const porMesa = new Map();
  const porMesaDia = new Map(); // dia + mesa
  const porFormaPago = new Map();
  const gastoPorProducto = new Map(); // costo de insumos por producto vendido
  const gastoPorInsumo = new Map();   // consumo y costo por insumo
  const gastos = { totalGasto: 0, totalVenta: 0 };

  // Costo unitario de un producto = suma de (cantidad de receta × costo del insumo)
  const costoUnitario = (producto) =>
    (producto?.componentes || []).reduce((s, c) => s + (c.cantidad || 0) * (c.item?.costo || 0), 0);

  // Suma un monto a una forma de pago (normaliza el nombre)
  const sumarForma = (nombre, monto) => {
    const clave = (nombre || 'Sin especificar').trim().toUpperCase();
    const acc = porFormaPago.get(clave) || { nombre: clave, total: 0, facturas: 0 };
    acc.total += monto;
    acc.facturas += 1;
    porFormaPago.set(clave, acc);
  };

  for (const f of facturas) {
    totales.total += f.total;
    totales.subtotal += f.subtotal;
    totales.impuesto += f.impuesto;
    totales.propina += Number(f.propina) || 0;
    totales.totalFactura += f.total + (Number(f.propina) || 0);
    totales.notasCredito += (f.notasCredito || []).reduce((s, n) => s + (n.total || 0), 0);
    totales.notasDebito += (f.notasDebito || []).reduce((s, n) => s + (n.total || 0), 0);
    totales.retenciones += (f.retenciones || []).reduce((s, r) => s + (r.valor || 0), 0);

    // Forma(s) de pago: los pagos mixtos vienen como "EFECTIVO $13.000 + TARJETA $10.000"
    const mp = (f.metodoPago || '').trim();
    if (mp.includes('$')) {
      for (const parte of mp.split(' + ')) {
        const i = parte.indexOf('$');
        const metodo = (i >= 0 ? parte.slice(0, i) : parte).trim();
        const monto = i >= 0 ? Number(parte.slice(i).replace(/[^\d,]/g, '').replace(',', '.')) || 0 : 0;
        sumarForma(metodo, monto);
      }
    } else {
      sumarForma(mp || 'Sin especificar', f.total);
    }

    const meseraNombre = f.pedido?.mesera?.nombre || 'Sin mesera';
    const accM = porMesera.get(meseraNombre) || { nombre: meseraNombre, total: 0, facturas: 0 };
    accM.total += f.total;
    accM.facturas += 1;
    sumarDiscriminado(accM, f);
    porMesera.set(meseraNombre, accM);

    const mesaNombre = f.pedido?.mesa ? `Mesa ${f.pedido.mesa.numero}` : 'Venta directa';
    const accMesa = porMesa.get(mesaNombre) || { nombre: mesaNombre, total: 0, facturas: 0, numero: f.pedido?.mesa?.numero ?? Infinity };
    accMesa.total += f.total;
    accMesa.facturas += 1;
    sumarDiscriminado(accMesa, f);
    porMesa.set(mesaNombre, accMesa);
    const dia = diaKey(f.createdAt);
    const claveMesaDia = `${dia}|${mesaNombre}`;
    const accMesaDia = porMesaDia.get(claveMesaDia) || { dia, nombre: mesaNombre, numero: accMesa.numero, facturas: 0, total: 0 };
    accMesaDia.total += f.total;
    accMesaDia.facturas += 1;
    sumarDiscriminado(accMesaDia, f);
    porMesaDia.set(claveMesaDia, accMesaDia);

    for (const it of f.pedido?.items || []) {
      totales.unidades += it.cantidad;
      const catNombre = it.producto?.categoria?.nombre || 'Sin categoría';
      const accC = porCategoria.get(catNombre) || { nombre: catNombre, cantidad: 0, total: 0 };
      accC.cantidad += it.cantidad;
      accC.total += it.precioUnit * it.cantidad;
      porCategoria.set(catNombre, accC);

      // Gastos: costo de insumos según la receta del producto
      const cUnit = costoUnitario(it.producto);
      const cLinea = cUnit * it.cantidad;
      const vLinea = it.precioUnit * it.cantidad;
      gastos.totalGasto += cLinea;
      gastos.totalVenta += vLinea;

      const pNombre = it.producto?.nombre || 'Sin nombre';
      const accP = gastoPorProducto.get(pNombre) || { nombre: pNombre, unidades: 0, costoUnit: cUnit, costoTotal: 0, ventaTotal: 0 };
      accP.unidades += it.cantidad;
      accP.costoTotal += cLinea;
      accP.ventaTotal += vLinea;
      accP.costoUnit = cUnit;
      gastoPorProducto.set(pNombre, accP);

      // Consumo por insumo (con venta y ganancia atribuidas)
      const comps = it.producto?.componentes || [];
      for (const c of comps) {
        const iNombre = c.item?.nombre || 'Sin insumo';
        const costoComp = (c.cantidad || 0) * (c.item?.costo || 0) * it.cantidad;
        // Repartir la venta del producto entre sus insumos según su aporte de costo;
        // si el producto no tiene costo, se reparte en partes iguales.
        const proporcion = cLinea > 0 ? (costoComp / cLinea) : (comps.length ? 1 / comps.length : 0);
        const ventaComp = vLinea * proporcion;
        const accI = gastoPorInsumo.get(iNombre) || { nombre: iNombre, unidad: c.item?.unidad || '', cantidad: 0, costoTotal: 0, ventaTotal: 0 };
        accI.cantidad += (c.cantidad || 0) * it.cantidad;
        accI.costoTotal += costoComp;
        accI.ventaTotal += ventaComp;
        gastoPorInsumo.set(iNombre, accI);
      }
    }
  }

  res.json({
    totales: { ...totales, totalNeto: totales.total + totales.notasDebito - totales.notasCredito - totales.retenciones },
    ventasPorDia: agruparPeriodo(facturas, diaKey),
    ventasPorSemana: agruparPeriodo(facturas, semanaKey),
    ventasPorMes: agruparPeriodo(facturas, mesKey),
    productos: {
      dia: productosPorPeriodo(facturas, diaKey),
      semana: productosPorPeriodo(facturas, semanaKey),
      mes: productosPorPeriodo(facturas, mesKey),
    },
    porCategoria: [...porCategoria.values()].sort((a, b) => b.total - a.total),
    porMesera: [...porMesera.values()].sort((a, b) => b.total - a.total),
    porMesa: [...porMesa.values()].sort((a, b) => (a.numero - b.numero) || (b.total - a.total)),
    porMesaDia: [...porMesaDia.values()].sort((a, b) => b.dia.localeCompare(a.dia) || (a.numero - b.numero) || (b.total - a.total)),
    porFormaPago: [...porFormaPago.values()].sort((a, b) => b.total - a.total),
    // Detalle: una fila por factura con su número (el mismo que se imprime)
    detalle: facturas.map((f) => {
      const notasCredito = (f.notasCredito || []).reduce((s, n) => s + (n.total || 0), 0);
      const notasDebito = (f.notasDebito || []).reduce((s, n) => s + (n.total || 0), 0);
      const retenciones = (f.retenciones || []).reduce((s, r) => s + (r.valor || 0), 0);
      return {
        // Numero oficial: el que asigno Factus/DIAN si la acepto; si no, el interno del POS.
        numero: f.estadoDIAN === 'ACEPTADA' && f.numeroFactus && !/^SETP/i.test(f.numeroFactus)
          ? f.numeroFactus
          : f.numeroFactura ? `${f.prefijo || ''}${f.numeroFactura}` : f.id,
        numeroInterno: f.numeroFactura ? `${f.prefijo || ''}${f.numeroFactura}` : null,
        fecha: f.createdAt,
        ubicacion: f.pedido?.mesa ? `Mesa ${f.pedido.mesa.numero}` : 'Directa',
        cliente: f.pedido?.cliente || 'Consumidor Final',
        formaPago: f.metodoPago || '',
        total: f.total,
        subtotal: Number(f.subtotal) || 0,
        impuesto: Number(f.impuesto) || 0,
        propina: Number(f.propina) || 0,
        totalFactura: f.total + (Number(f.propina) || 0),
        estadoDIAN: f.estadoDIAN || null,
        notasCredito,
        notasDebito,
        retenciones,
        totalNeto: f.total + notasDebito - notasCredito - retenciones,
      };
    }),
    // Gastos de insumos (costo de lo vendido) y utilidad
    gastos: {
      totalGasto: gastos.totalGasto,
      totalVenta: gastos.totalVenta,
      utilidad: gastos.totalVenta - gastos.totalGasto,
      margen: gastos.totalVenta > 0 ? ((gastos.totalVenta - gastos.totalGasto) / gastos.totalVenta) * 100 : 0,
      porProducto: [...gastoPorProducto.values()]
        .map((p) => ({ ...p, utilidad: p.ventaTotal - p.costoTotal }))
        .sort((a, b) => b.costoTotal - a.costoTotal),
      porInsumo: [...gastoPorInsumo.values()]
        .map((i) => ({ ...i, utilidad: i.ventaTotal - i.costoTotal }))
        .sort((a, b) => b.utilidad - a.utilidad),
    },
    // Compras a proveedores en el periodo
    compras: {
      total: totalCompras,
      cantidad: compras.length,
      detalle: compras
        .map((c) => ({ id: c.id, fecha: c.fecha, proveedor: c.proveedor?.nombre || 'Sin proveedor', subtotal: c.subtotal || 0, iva: c.iva || 0, total: c.total || 0 }))
        .sort((a, b) => (a.fecha < b.fecha ? 1 : -1)),
      porInsumo: [...comprasPorInsumo.values()].sort((a, b) => b.costo - a.costo),
    },
  });
}));

// Reporte de pedidos por mesa: quien tomo cada linea, a que hora, si fue editado y que cambio.
// Filtro opcional ?desde=YYYY-MM-DD&hasta=YYYY-MM-DD
router.get('/pedidos-mesa', wrap(async (req, res) => {
  const { desde, hasta } = req.query;
  const where = {};
  if (desde || hasta) {
    where.fecha = {};
    if (desde) where.fecha.gte = inicioDiaColombia(desde);
    if (hasta) where.fecha.lt = finDiaColombia(hasta);
  }
  const filas = await prisma.pedidoMesa.findMany({
    where,
    include: { mesa: true, mesera: true, producto: true },
    orderBy: { fecha: 'desc' },
  });
  res.json(filas.map((f) => ({
    consecutivo: f.consecutivo,
    fecha: f.fecha,
    mesa: f.mesa?.numero ?? null,
    mesera: f.mesera?.nombre ?? null,
    producto: f.producto?.nombre ?? null,
    cantidad: f.cantidad,
    editado: f.editado,
    cambios: f.cambios,
    observaciones: f.observaciones,
  })));
}));

// Reporte de confirmaciones de cocina: a que hora se marco listo, quien lo preparo.
// Filtro opcional ?desde=YYYY-MM-DD&hasta=YYYY-MM-DD
router.get('/cocina', wrap(async (req, res) => {
  const { desde, hasta } = req.query;
  const where = {};
  if (desde || hasta) {
    where.createdAt = {};
    if (desde) where.createdAt.gte = inicioDiaColombia(desde);
    if (hasta) where.createdAt.lt = finDiaColombia(hasta);
  }
  const filas = await prisma.preparacionCocina.findMany({
    where,
    include: { mesa: true, cocinero: true },
    orderBy: { createdAt: 'desc' },
  });
  res.json(filas.map((f) => ({
    consecutivo: f.consecutivo,
    fecha: f.createdAt,
    mesa: f.mesa?.numero ?? null,
    productos: f.productos,
    cocinero: f.cocinero?.nombre ?? null,
    listo: f.listo,
    fechaListo: f.fechaListo,
  })));
}));

// Trazabilidad de pre-cuentas: cada prefactura impresa y en que termino su pedido (facturado, cancelado o abierto).
// Filtro ?desde=YYYY-MM-DD&hasta=YYYY-MM-DD (dias de Colombia).
router.get('/prefacturas', wrap(async (req, res) => {
  const fecha = rangoDiasColombia(req.query.desde, req.query.hasta);
  const filas = await prisma.prefacturaImpresa.findMany({
    where: fecha ? { fecha } : undefined,
    orderBy: { consecutivo: 'desc' },
    take: 5000,
  }).catch((error) => { if (error?.code === 'P2021') return []; throw error; });
  const ids = [...new Set(filas.map((fila) => fila.pedidoId))];
  const pedidos = ids.length ? await prisma.pedido.findMany({
    where: { id: { in: ids } },
    select: {
      id: true, estado: true,
      facturas: { select: { prefijo: true, numeroFactura: true } },
      facturasVenta: { select: { prefijo: true, numeroFactura: true } },
    },
  }) : [];
  const porPedido = new Map(pedidos.map((pedido) => [pedido.id, pedido]));
  // Cuantas veces se imprimio la pre-cuenta de cada pedido (para detectar reimpresiones).
  const veces = new Map();
  for (const fila of filas) veces.set(fila.pedidoId, (veces.get(fila.pedidoId) || 0) + 1);
  res.json(filas.map((fila) => {
    const pedido = porPedido.get(fila.pedidoId);
    const facturas = [...(pedido?.facturas || []), ...(pedido?.facturasVenta || [])].map((f) => `${f.prefijo || ''}${f.numeroFactura}`);
    return {
      ...fila,
      estadoPedido: pedido?.estado || 'ELIMINADO',
      facturas,
      impresionesPedido: veces.get(fila.pedidoId),
    };
  }));
}));

router.get('/historial-pedidos', wrap(async (req, res) => {
  const eventos = await prisma.pedidoEvento.findMany({
    where: filtroHistorialPedidos(req.query),
    include: { pedido: { select: { estado: true, preparacion: { select: { listo: true } } } } },
    orderBy: [{ fecha: 'desc' }, { id: 'desc' }],
  });
  const normalizados = await Promise.all(eventos.map(async ({ pedido, ...evento }) => {
    let antes = evento.antes;
    const itemsAntes = evento.antes?.items || [];
    const itemsDespues = evento.despues?.items || [];
    const mismaFirma = (items) => JSON.stringify(items.map((item) => [item.id ?? item.productoId ?? item.nombre, item.cantidad]).sort());
    if (evento.accion === 'REENVIAR' && evento.detalle && mismaFirma(itemsAntes) === mismaFirma(itemsDespues)) {
      const reconstruido = await estadoAntesDeReenvio(prisma, evento.pedidoId, evento.despues, evento.id);
      if (mismaFirma(reconstruido?.items || []) !== mismaFirma(itemsDespues)) antes = reconstruido;
    }
    return { ...evento, antes, estado: estadoActualPedido(pedido) };
  }));
  // Factura(s) de cada pedido (una cuenta dividida puede tener varias).
  const pedidoIds = [...new Set(eventos.map((evento) => evento.pedidoId))];
  const consulta = {
    where: { pedidoId: { in: pedidoIds } },
    select: { id: true, pedidoId: true, prefijo: true, numeroFactura: true, numeroFactus: true, estadoDIAN: true },
  };
  const [electronicas, ventas] = pedidoIds.length
    ? await Promise.all([prisma.factura.findMany(consulta), prisma.facturaVenta.findMany(consulta)])
    : [[], []];
  const facturasPorPedido = new Map();
  for (const factura of [...electronicas, ...ventas].sort((a, b) => Number(a.numeroFactura) - Number(b.numeroFactura))) {
    facturasPorPedido.set(factura.pedidoId, [...(facturasPorPedido.get(factura.pedidoId) || []), factura]);
  }
  res.json(normalizados.map((evento) => ({ ...evento, facturas: facturasPorPedido.get(evento.pedidoId) || [] })));
}));

export default router;
