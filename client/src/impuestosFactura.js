// Discriminacion de impuestos de la factura por tipo y tarifa (literal c) art. 617 E.T. / art. 11 Res. DIAN 165 de 2023).
// La tarifa sale de lo cobrado en cada linea (iva / base), igual que lo que se reporta a Factus.
const redondear = (valor) => Math.round((Number(valor) || 0) * 100) / 100;

export function tipoImpuestoLinea(linea, tarifa) {
  const tipo = String(linea?.producto?.impuesto?.tipo || '').trim().toUpperCase();
  if (tipo && Number(linea?.producto?.impuesto?.porcentaje) === tarifa) return tipo;
  return tarifa === 8 ? 'INC' : 'IVA'; // 8% en restaurantes es impoconsumo
}

// Codigo DIAN del tributo (tabla 13.2.2 del anexo tecnico): 01 IVA, 02 IC, 03 ICA, 04 INC (impoconsumo).
const CODIGOS_DIAN = { IVA: '01', IC: '02', ICA: '03', INC: '04', IMPOCONSUMO: '04', ICO: '04' };
export function codigoDianImpuesto(tipo) {
  return CODIGOS_DIAN[String(tipo || '').trim().toUpperCase()] || '';
}

// lineas: detalle de la factura ({ total, iva, producto? }). Devuelve [{ tipo, tarifa, base, valor }] y las lineas excluidas.
export function discriminarImpuestos(lineas = []) {
  const grupos = new Map();
  for (const linea of lineas) {
    const total = Number(linea?.total) || 0;
    const iva = Number(linea?.iva) || 0;
    const base = total - iva;
    const tarifa = base > 0 && iva > 0 ? Math.round(iva / base * 100) : 0;
    const tipo = tarifa > 0 ? tipoImpuestoLinea(linea, tarifa) : 'NO GRAVADO';
    const clave = `${tipo}|${tarifa}`;
    const grupo = grupos.get(clave) || { tipo, tarifa, base: 0, valor: 0 };
    grupo.base += base;
    grupo.valor += iva;
    grupos.set(clave, grupo);
  }
  return [...grupos.values()]
    .map((grupo) => ({ ...grupo, base: redondear(grupo.base), valor: redondear(grupo.valor) }))
    .sort((a, b) => (a.tarifa === 0) - (b.tarifa === 0) || a.tipo.localeCompare(b.tipo) || b.tarifa - a.tarifa);
}
