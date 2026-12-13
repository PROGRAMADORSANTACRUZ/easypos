// Reglas de la solicitud de compra directa (documento SOL de Siesa), sin base de datos para poder probarlas.
export const CLASE_SOLICITUD_COMPRA = 'SOLICITUD DE COMPRA DIRECTA';
export const MOTIVO_DEFECTO = '01';

const fallo = (mensaje) => Object.assign(new Error(mensaje), { status: 400 });
const texto = (valor) => String(valor ?? '').trim();

// Bodegas configuradas en el tipo de documento: [{ codigo, nombre }] (acepta tambien "42001 - Principal" como texto).
export function bodegasDeTipo(tipo) {
  const lista = Array.isArray(tipo?.bodegas) ? tipo.bodegas : [];
  return lista
    .map((bodega) => (typeof bodega === 'string'
      ? { codigo: texto(bodega.split(/\s*[-–]\s*/)[0]), nombre: texto(bodega.split(/\s*[-–]\s*/).slice(1).join(' - ')) }
      : { codigo: texto(bodega?.codigo), nombre: texto(bodega?.nombre) }))
    .filter((bodega) => bodega.codigo);
}

// Normaliza la lista de bodegas que llega del formulario del tipo de documento.
export function normalizarBodegas(valor) {
  if (valor === undefined) return undefined;
  if (valor === null || valor === '') return null;
  const bodegas = bodegasDeTipo({ bodegas: Array.isArray(valor) ? valor : [] });
  const vistas = new Set();
  const unicas = bodegas.filter((bodega) => !vistas.has(bodega.codigo) && vistas.add(bodega.codigo));
  return unicas.length ? unicas.map((bodega) => ({ codigo: bodega.codigo.slice(0, 20), nombre: bodega.nombre.slice(0, 100) })) : null;
}

// Unidad con que se pide el insumo: la de compra de Siesa, si no la de inventario de Siesa, si no la del POS.
export const unidadDeItem = (item) => texto(item?.siesaIdUnidadOrden) || texto(item?.siesaIdUnidadInventario) || texto(item?.unidad) || 'UND';

// Valida lo enviado y arma las lineas. items: [{ itemId, bodegaCodigo, motivo?, unidadMedida?, cantidad, notas? }]
// insumos: Map itemId -> InventarioItem.
export function armarLineasSolicitud(items, { bodegas, insumos }) {
  if (!Array.isArray(items) || !items.length) throw fallo('Agrega al menos una referencia a la solicitud');
  if (!bodegas.length) throw fallo('Configura las bodegas en el tipo de documento de la solicitud de compra (Parámetros → Tipos de documentos)');
  if (items.length > 500) throw fallo('La solicitud admite máximo 500 líneas');
  return items.map((item, indice) => {
    const numero = indice + 1;
    const insumo = insumos.get(Number(item?.itemId));
    if (!insumo) throw fallo(`Línea ${numero}: elige una referencia válida`);
    const bodega = bodegas.find((opcion) => opcion.codigo === texto(item.bodegaCodigo));
    if (!bodega) throw fallo(`Línea ${numero} (${insumo.nombre}): elige una bodega del tipo de documento`);
    const cantidad = Number(String(item.cantidad ?? '').replace(',', '.'));
    if (!Number.isFinite(cantidad) || cantidad <= 0) throw fallo(`Línea ${numero} (${insumo.nombre}): la cantidad debe ser mayor que cero`);
    const motivo = texto(item.motivo) || MOTIVO_DEFECTO;
    if (motivo.length > 10) throw fallo(`Línea ${numero} (${insumo.nombre}): el motivo admite máximo 10 caracteres`);
    const notas = texto(item.notas);
    if (notas.length > 2000) throw fallo(`Línea ${numero} (${insumo.nombre}): las notas admiten máximo 2000 caracteres`);
    return {
      linea: numero,
      itemId: insumo.id,
      referencia: texto(insumo.codigo) || null,
      siesaItemId: texto(insumo.siesaId) || null,
      descripcion: texto(insumo.nombre).slice(0, 250),
      bodegaCodigo: bodega.codigo,
      bodegaNombre: bodega.nombre || null,
      motivo,
      unidadMedida: (texto(item.unidadMedida) || unidadDeItem(insumo)).slice(0, 20),
      cantidadSolicitada: Math.round(cantidad * 10000) / 10000,
      notas: notas || null,
    };
  });
}
