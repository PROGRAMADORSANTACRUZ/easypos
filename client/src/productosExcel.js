// Plantilla de Excel de productos: Referencia | Producto | Unidad de medida (KG o U) | Categoria | Iva | Costo | Precio.
// Se usa para descargar la plantilla vacia, exportar el catalogo y leer el archivo a importar.
import ExcelJS from 'exceljs';

export const COLUMNAS_PLANTILLA = ['Referencia', 'Producto', 'Unidad de medida', 'Categoria', 'Iva', 'Costo', 'Precio'];

const normalizar = (texto) => String(texto ?? '').trim().toUpperCase()
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '');

// Unidad del producto como la espera la plantilla: KG para los de peso, U para todo lo demas.
export function unidadPlantilla(producto) {
  const abreviatura = normalizar(producto?.unidad?.abreviatura);
  const nombre = normalizar(producto?.unidad?.nombre);
  return ['KG', 'KGS', 'KILO', 'KILOS', 'KILOGRAMO', 'KILOGRAMOS'].some((k) => k === abreviatura || k === nombre) ? 'KG' : 'U';
}

async function descargar(wb, nombre) {
  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = nombre;
  a.click();
  URL.revokeObjectURL(url);
}

function libroProductos(filas) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Productos');
  ws.columns = [
    { header: COLUMNAS_PLANTILLA[0], key: 'referencia', width: 14 },
    { header: COLUMNAS_PLANTILLA[1], key: 'producto', width: 48 },
    { header: COLUMNAS_PLANTILLA[2], key: 'unidad', width: 18 },
    { header: COLUMNAS_PLANTILLA[3], key: 'categoria', width: 24 },
    { header: COLUMNAS_PLANTILLA[4], key: 'iva', width: 8 },
    { header: COLUMNAS_PLANTILLA[5], key: 'costo', width: 14 },
    { header: COLUMNAS_PLANTILLA[6], key: 'precio', width: 14 },
  ];
  ws.getRow(1).eachCell((celda) => {
    celda.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    celda.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFB91C1C' } };
  });
  ws.getColumn('referencia').numFmt = '@';
  ws.getColumn('costo').numFmt = '#,##0';
  ws.getColumn('precio').numFmt = '#,##0';
  ws.getColumn('iva').numFmt = '0';
  filas.forEach((fila) => ws.addRow(fila));
  for (let fila = 2; fila <= Math.max(filas.length + 1, 500); fila++) {
    ws.getCell(`C${fila}`).dataValidation = {
      type: 'list', allowBlank: true, formulae: ['"KG,U"'],
      showErrorMessage: true, errorTitle: 'Unidad', error: 'Escribe KG (por peso) o U (por unidad).',
    };
  }
  ws.views = [{ state: 'frozen', ySplit: 1 }];
  const ayuda = wb.addWorksheet('Instrucciones');
  [
    ['Cómo llenar la plantilla'],
    ['Referencia: código del producto. Si ya existe en el POS, se actualizan su nombre, unidad y precio.'],
    ['Producto: nombre como saldrá en la factura.'],
    ['Unidad de medida: KG si se vende por peso (el precio es por kilo) o U si se vende por unidad o paquete.'],
    ['Categoria: grupo del producto (ej. CARNES FRIAS). Si no existe, se crea. Vacía no cambia la del producto.'],
    ['Iva: porcentaje de IVA incluido en el precio (0, 5 o 19). Vacío no cambia el del producto (nuevo = 0).'],
    ['Costo: costo del producto sin puntos ni signo $ (ej. 12500). Vacío no cambia el del producto. En platos con receta se ignora: su costo sale de los insumos.'],
    ['Precio: valor de venta con IVA incluido, sin puntos ni signo $ (ej. 19433).'],
    ['No cambies los títulos de la hoja Productos.'],
  ].forEach((fila) => ayuda.addRow(fila));
  ayuda.getColumn(1).width = 110;
  ayuda.getRow(1).font = { bold: true };
  return wb;
}

export const descargarPlantillaProductos = () => descargar(libroProductos([]), 'Plantilla productos.xlsx');

export function exportarProductosExcel(productos) {
  const filas = productos.map((p) => ({
    referencia: p.codigo || '',
    producto: p.nombre,
    unidad: unidadPlantilla(p),
    categoria: p.categoria?.nombre || '',
    iva: Number(p.iva) || 0,
    costo: Number(p.costo) || 0,
    precio: Number(p.precio) || 0,
  }));
  return descargar(libroProductos(filas), 'Productos.xlsx');
}

function valorCelda(valor) {
  if (valor == null) return '';
  if (typeof valor === 'object') {
    if ('result' in valor) return valorCelda(valor.result);
    if (Array.isArray(valor.richText)) return valor.richText.map((t) => t.text).join('');
    if ('text' in valor) return valor.text;
  }
  return valor;
}

// Lee la hoja (la de "Productos" o la primera) ubicando las columnas por su titulo.
export async function leerPlantillaProductos(archivo) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await archivo.arrayBuffer());
  const ws = wb.getWorksheet('Productos') || wb.worksheets[0];
  if (!ws) throw new Error('El archivo no tiene hojas.');
  const posiciones = {};
  ws.getRow(1).eachCell((celda, columna) => {
    const titulo = normalizar(valorCelda(celda.value));
    if (titulo.startsWith('REFERENCIA')) posiciones.referencia = columna;
    else if (titulo.startsWith('PRODUCTO') || titulo === 'NOMBRE') posiciones.producto = columna;
    else if (titulo.startsWith('UNIDAD') || titulo === 'UM') posiciones.unidad = columna;
    else if (titulo.startsWith('CATEGORIA')) posiciones.categoria = columna;
    else if (titulo.startsWith('IVA')) posiciones.iva = columna;
    else if (titulo.startsWith('COSTO')) posiciones.costo = columna;
    else if (titulo.startsWith('PRECIO')) posiciones.precio = columna;
  });
  const faltan = ['referencia', 'producto', 'unidad', 'precio'].filter((c) => !posiciones[c]);
  if (faltan.length) throw new Error(`La primera fila debe tener los títulos: ${COLUMNAS_PLANTILLA.join(', ')} (Categoria, Iva y Costo son opcionales).`);
  const celda = (row, clave) => (posiciones[clave] ? valorCelda(row.getCell(posiciones[clave]).value) : '');
  const filas = [];
  ws.eachRow((row, numero) => {
    if (numero === 1) return;
    const fila = {
      fila: numero,
      referencia: String(valorCelda(row.getCell(posiciones.referencia).value)).trim(),
      producto: String(valorCelda(row.getCell(posiciones.producto).value)).trim(),
      unidad: String(valorCelda(row.getCell(posiciones.unidad).value)).trim(),
      categoria: String(celda(row, 'categoria')).trim(),
      iva: celda(row, 'iva'),
      costo: celda(row, 'costo'),
      precio: valorCelda(row.getCell(posiciones.precio).value),
    };
    if (fila.referencia || fila.producto || fila.unidad || String(fila.precio).trim()) filas.push(fila);
  });
  return filas;
}
