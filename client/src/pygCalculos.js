// Arma el estado de resultados (P&G) de un mes a partir de lo automatico del POS y lo digitado.
export const GASTOS_PYG = [
  ['nomina', 'Nómina y prestaciones'],
  ['arriendo', 'Arriendo'],
  ['servicios', 'Servicios públicos (luz, agua, internet)'],
  ['gas', 'Gas'],
  ['aseo', 'Aseo y desechables'],
  ['mantenimiento', 'Mantenimiento'],
  ['publicidad', 'Publicidad'],
  ['comisiones', 'Comisiones bancarias y datáfono'],
  ['otrosGastos', 'Otros gastos'],
];

const redondear = (valor) => Math.round(valor * 100) / 100;
const numero = (valor) => Number(valor) || 0;
const vacio = (valor) => valor === undefined || valor === null || valor === '';
const total = (lista = []) => lista.reduce((suma, fila) => suma + numero(fila.total), 0);

// Devuelve { lineas: [{ concepto, valor, campo?, tipo }], avisos, utilidadNeta }.
// tipo: titulo | linea | subtotal | total. "campo" marca las lineas que se digitan.
export function calcularPyG(automatico, datos = {}) {
  const ventasNetas = redondear(numero(automatico.ventas) - numero(automatico.devoluciones));
  const porcentaje = (valor) => (ventasNetas > 0 ? redondear((valor / ventasNetas) * 100) : null);
  const compras = redondear(numero(automatico.compras) + total(automatico.egresosCosto) + numero(datos.comprasFuera));
  const costo = redondear(numero(datos.inventarioInicial) + compras - numero(datos.inventarioFinal));
  const bruta = redondear(ventasNetas - costo);
  const gastosDigitados = GASTOS_PYG.reduce((suma, [campo]) => suma + numero(datos[campo]), 0);
  const gastos = redondear(gastosDigitados + total(automatico.egresosGasto));
  const operacional = redondear(bruta - gastos);
  const antesImpuestos = redondear(operacional + numero(datos.otrosIngresos) - numero(datos.gastosFinancieros));
  const neta = redondear(antesImpuestos - numero(datos.impuestoRenta));

  const titulo = (concepto) => ({ concepto, tipo: 'titulo' });
  const linea = (concepto, valor, extra = {}) => ({ concepto, valor: redondear(numero(valor)), tipo: 'linea', ...extra });
  const digitado = (concepto, campo) => linea(concepto, datos[campo], { campo });
  const resultado = (concepto, valor, tipo = 'subtotal') => ({ concepto, valor, tipo, porcentaje: porcentaje(valor) });

  const lineas = [
    titulo('Ingresos'),
    linea('Ventas (sin impoconsumo ni propina)', automatico.ventas),
    linea('(−) Devoluciones', -numero(automatico.devoluciones)),
    resultado('Ventas netas', ventasNetas),
    titulo('Costo de ventas'),
    digitado('Inventario inicial', 'inventarioInicial'),
    linea('(+) Compras registradas en el POS', automatico.compras),
    ...(automatico.egresosCosto || []).map((e) => linea(`(+) Egreso de caja: ${e.concepto}`, e.total)),
    digitado('(+) Compras fuera del POS', 'comprasFuera'),
    digitado('(−) Inventario final', 'inventarioFinal'),
    resultado('Total costo de ventas', costo),
    resultado('UTILIDAD BRUTA', bruta, 'total'),
    titulo('Gastos de operación'),
    ...GASTOS_PYG.map(([campo, concepto]) => digitado(concepto, campo)),
    ...(automatico.egresosGasto || []).map((e) => linea(`Egreso de caja: ${e.concepto}`, e.total)),
    resultado('Total gastos de operación', gastos),
    resultado('UTILIDAD OPERACIONAL', operacional, 'total'),
    digitado('(+) Otros ingresos', 'otrosIngresos'),
    digitado('(−) Gastos financieros', 'gastosFinancieros'),
    resultado('Utilidad antes de impuestos', antesImpuestos),
    digitado('(−) Impuesto de renta', 'impuestoRenta'),
    resultado('UTILIDAD NETA', neta, 'total'),
  ];

  const avisos = [];
  if (vacio(datos.inventarioInicial) || vacio(datos.inventarioFinal)) avisos.push('Falta el inventario inicial o el final: el costo y la utilidad todavía no son reales.');
  if (!compras) avisos.push('No hay compras del mes: regístralas en Compras o escríbelas en "Compras fuera del POS".');
  if (!gastosDigitados) avisos.push('Faltan los gastos (nómina, arriendo, servicios…).');
  return { lineas, avisos, utilidadNeta: neta };
}
