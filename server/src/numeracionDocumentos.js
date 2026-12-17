// `ocupado(numero, tipo)` (opcional) indica si ese consecutivo ya existe en la tabla del documento; si el
// "Cons. próximo" quedó atrás (ej. lo editaron a mano), se saltan los ya usados en vez de fallar por duplicado.
export async function reservarNumeroDocumento(tx, clase, { companiaCodigo, centroOperacionCodigo, ocupado } = {}) {
  if (!companiaCodigo || !centroOperacionCodigo) {
    throw Object.assign(new Error('Selecciona compañía y centro de operaciones antes de facturar.'), { status: 400 });
  }
  const esElectronico = clase === 'FACTURA ELECTRONICA DE VENTA';
  // La devolucion se reporta como nota credito electronica: su tipo puede estar marcado o no como electronico.
  const filtroElectronico = clase === 'DEVOLUCION' ? {} : { esElectronico };
  for (let intento = 0; intento < 3; intento++) {
    const tipo = await tx.tipoDocumento.findFirst({
      where: { clase, ...filtroElectronico, activo: true, companiaCodigo, centroOperacionCodigo },
      orderBy: { createdAt: 'asc' },
    });
    if (!tipo || !tipo.codigo || !tipo.prefijo || tipo.consInicial == null || tipo.consFinal == null) {
      throw Object.assign(new Error(`La compañía ${companiaCodigo} y el centro ${centroOperacionCodigo} no tienen configurado el tipo de documento ${clase} con rango.`), { status: 409 });
    }
    let consecutivo = tipo.consProximo ?? tipo.consInicial;
    if (ocupado) {
      while (consecutivo <= tipo.consFinal && await ocupado(consecutivo, tipo)) consecutivo += 1;
    }
    if (consecutivo < tipo.consInicial || consecutivo > tipo.consFinal) {
      throw Object.assign(new Error(`El consecutivo de ${clase} está fuera del rango configurado.`), { status: 409 });
    }
    const reserva = await tx.tipoDocumento.updateMany({
      where: { id: tipo.id, consProximo: tipo.consProximo },
      data: { consProximo: consecutivo + 1 },
    });
    if (reserva.count) {
      return {
        prefijo: tipo.prefijo,
        consecutivo,
        tipoDocumento: tipo.codigo,
        numero: consecutivo,
        tipoDocumentoId: tipo.id,
        companiaCodigo: tipo.companiaCodigo,
        centroOperacionCodigo: tipo.centroOperacionCodigo,
      };
    }
  }
  throw Object.assign(new Error('No se pudo reservar el consecutivo. Intenta de nuevo.'), { status: 409 });
}