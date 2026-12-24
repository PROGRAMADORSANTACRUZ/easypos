import { inicioDiaColombia, finDiaColombia } from './fechaColombia.js';

export function estadoActualPedido(pedido) {
  if (pedido?.estado === 'CANCELADO') return 'CANCELADO';
  if (pedido?.estado === 'FACTURADO') return 'FACTURADO';
  if (pedido?.estado === 'CORTESIA') return 'CORTESIA';
  if (pedido?.preparacion?.listo) return 'DESPACHADO';
  return pedido?.preparacion ? 'EN_COCINA' : 'PENDIENTE';
}

export function filtroHistorialPedidos({ desde, hasta, motivo } = {}) {
  for (const dia of [desde, hasta].filter((valor) => valor !== undefined && valor !== '')) {
    const fecha = new Date(`${dia}T00:00:00Z`);
    if (typeof dia !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dia)
      || !Number.isFinite(fecha.getTime()) || fecha.toISOString().slice(0, 10) !== dia) {
      throw Object.assign(new Error('Fecha inválida'), { status: 400 });
    }
  }
  if (desde && hasta && desde > hasta) {
    throw Object.assign(new Error('La fecha inicial debe ser menor o igual a la final'), { status: 400 });
  }
  if (motivo !== undefined && (typeof motivo !== 'string' || motivo.length > 1000)) {
    throw Object.assign(new Error('Motivo inválido (máximo 1000 caracteres)'), { status: 400 });
  }
  const razon = motivo?.trim();
  return {
    ...((desde || hasta) && { fecha: { ...(desde && { gte: inicioDiaColombia(desde) }), ...(hasta && { lt: finDiaColombia(hasta) }) } }),
    ...(razon && { motivo: { contains: razon, mode: 'insensitive' } }),
  };
}

const seleccionEstado = {
  id: true,
  usuarioId: true,
  mesaId: true,
  mesa: { select: { numero: true } },
  tipo: true,
  estado: true,
  observaciones: true,
  editado: true,
  cambios: true,
  preparacion: { select: { listo: true, fechaListo: true } },
  items: {
    orderBy: { id: 'asc' },
    select: {
      id: true, productoId: true, cantidad: true, precioUnit: true, notas: true,
      producto: { select: { nombre: true } },
    },
  },
};

export function validarMotivoCancelacion(valor) {
  const motivo = typeof valor === 'string' ? valor.trim() : '';
  if (!motivo || motivo.length > 1000) {
    throw Object.assign(new Error('Indica el motivo de cancelación (máximo 1000 caracteres).'), { status: 400 });
  }
  return motivo;
}

async function estadoPedido(tx, pedidoId) {
  const pedido = await tx.pedido.findUnique({ where: { id: pedidoId }, select: seleccionEstado });
  if (!pedido) throw Object.assign(new Error('Pedido no encontrado'), { status: 404 });
  return {
    id: pedido.id,
    usuarioId: pedido.usuarioId ?? null,
    mesaId: pedido.mesaId ?? null,
    mesaNumero: pedido.mesa?.numero ?? null,
    tipo: pedido.tipo,
    estado: pedido.estado,
    observaciones: pedido.observaciones ?? null,
    editado: pedido.editado ?? false,
    cambios: pedido.cambios ?? null,
    platoListo: pedido.preparacion?.listo ?? false,
    fechaPlatoListo: pedido.preparacion?.fechaListo ? new Date(pedido.preparacion.fechaListo).toISOString() : null,
    items: pedido.items.map((item) => ({
      id: item.id,
      productoId: item.productoId,
      nombre: item.producto?.nombre ?? null,
      cantidad: item.cantidad,
      precioUnit: item.precioUnit,
      notas: item.notas ?? null,
    })),
  };
}

export async function registrarEventoPedido(tx, req, pedidoId, accion, antes = null, { motivo, detalle } = {}) {
  const actor = req.usuario;
  if (!actor?.id || !actor.usuario || !actor.nombre) {
    throw Object.assign(new Error('Se requiere una sesión válida para registrar el movimiento.'), { status: 401 });
  }
  const despues = await estadoPedido(tx, pedidoId);
  await tx.pedidoEvento.create({
    data: {
      pedidoId,
      usuarioId: actor.id,
      usuarioCuenta: actor.usuario,
      usuarioNombre: actor.nombre,
      accion,
      motivo: ['CANCELAR', 'CORTESIA'].includes(accion) ? validarMotivoCancelacion(motivo) : null,
      detalle: detalle || null,
      ...(antes && { antes }),
      despues,
    },
  });
}

// Productos quitados de un pedido, reconstruidos del historial: lo que estaba "antes" y ya no está "despues".
export function itemsCanceladosDeEventos(eventos) {
  return eventos.flatMap((evento) => {
    const quedan = new Set((evento.despues?.items || []).map((item) => item.id));
    return (evento.antes?.items || [])
      .filter((item) => !quedan.has(item.id))
      .map((item) => ({
        id: item.id,
        nombre: item.nombre,
        cantidad: item.cantidad,
        precioUnit: item.precioUnit,
        notas: item.notas ?? null,
        fecha: evento.fecha,
        usuarioNombre: evento.usuarioNombre,
      }));
  });
}

export async function estadoAntesDeReenvio(tx, pedidoId, estadoActual, hastaId) {
  const ultimoReenvio = await tx.pedidoEvento.findFirst({
    where: { pedidoId, accion: 'REENVIAR', ...(hastaId !== undefined && { id: { lt: hastaId } }) },
    orderBy: { id: 'desc' },
    select: { id: true, despues: true },
  });
  const rangoId = {
    ...(ultimoReenvio && { gt: ultimoReenvio.id }),
    ...(hastaId !== undefined && { lt: hastaId }),
  };
  const primerCambio = await tx.pedidoEvento.findFirst({
    where: {
      pedidoId,
      accion: { in: ['AGREGAR_PRODUCTO', 'CAMBIAR_CANTIDAD', 'QUITAR_PRODUCTO'] },
      ...(Object.keys(rangoId).length && { id: rangoId }),
    },
    orderBy: { id: 'asc' },
    select: { antes: true },
  });
  return primerCambio?.antes || ultimoReenvio?.despues || estadoActual;
}

export async function conEventoPedido(tx, req, pedidoId, accion, cambiar, opciones) {
  await tx.$queryRaw`SELECT "id" FROM "Pedido" WHERE "id" = ${pedidoId} FOR UPDATE`;
  const antes = await estadoPedido(tx, pedidoId);
  if (antes.estado !== 'ABIERTO') {
    throw Object.assign(new Error('Solo se pueden modificar pedidos abiertos'), { status: 409 });
  }
  const antesEvento = opciones?.resolverAntes
    ? await opciones.resolverAntes(tx, antes)
    : antes;
  const resultado = await cambiar(antes);
  await registrarEventoPedido(tx, req, pedidoId, accion, antesEvento, opciones);
  return resultado;
}