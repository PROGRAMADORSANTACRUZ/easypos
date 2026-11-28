// Importacion masiva de productos desde la plantilla de Excel (Referencia, Producto, Unidad de medida, Precio).
// Crea los productos nuevos y actualiza nombre, unidad y precio de los que ya existen con la misma referencia.
export const MAX_FILAS_IMPORTACION = 3000;

const UNIDADES = {
  KG: { claves: ['KG', 'KGS', 'KILO', 'KILOS', 'KILOGRAMO', 'KILOGRAMOS'], nombre: 'KILOGRAMO', factorConversion: 1000 },
  U: { claves: ['U', 'UN', 'UND', 'UNID', 'UNIDAD', 'UNIDADES'], nombre: 'UNIDAD', factorConversion: 1 },
};

const normalizar = (texto) => String(texto ?? '').trim().toUpperCase()
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\.$/, '');

export function unidadDeTexto(texto) {
  const clave = normalizar(texto);
  return Object.keys(UNIDADES).find((unidad) => UNIDADES[unidad].claves.includes(clave)) || null;
}

// Acepta numeros o textos como "$19.433", "31,500", "12500.50".
export function precioDeTexto(valor) {
  if (typeof valor === 'number') return Number.isFinite(valor) ? valor : null;
  let texto = String(valor ?? '').replace(/[$\s]/g, '');
  if (!texto) return null;
  if (/^\d{1,3}([.,]\d{3})+$/.test(texto)) texto = texto.replace(/[.,]/g, '');
  else texto = texto.replace(',', '.');
  const numero = Number(texto);
  return Number.isFinite(numero) ? numero : null;
}

export function validarFilasImportacion(filas) {
  if (!Array.isArray(filas) || filas.length === 0) return { error: 'La plantilla no trae productos.' };
  if (filas.length > MAX_FILAS_IMPORTACION) return { error: `Máximo ${MAX_FILAS_IMPORTACION} productos por archivo.` };
  const validas = [];
  const errores = [];
  const vistas = new Set();
  filas.forEach((fila, indice) => {
    const numero = Number(fila?.fila) || indice + 2;
    const referencia = String(fila?.referencia ?? '').trim();
    const nombre = String(fila?.producto ?? '').trim().toUpperCase();
    const unidad = unidadDeTexto(fila?.unidad);
    const precio = precioDeTexto(fila?.precio);
    const problemas = [];
    if (!referencia) problemas.push('falta la referencia');
    else if (referencia.length > 50) problemas.push('la referencia tiene más de 50 caracteres');
    else if (vistas.has(referencia)) problemas.push(`la referencia ${referencia} está repetida en el archivo`);
    if (!nombre) problemas.push('falta el nombre del producto');
    else if (nombre.length > 250) problemas.push('el nombre tiene más de 250 caracteres');
    if (!unidad) problemas.push(`unidad "${fila?.unidad ?? ''}" no válida (usa KG o U)`);
    if (precio == null || precio < 0) problemas.push('precio no válido');
    if (problemas.length) {
      errores.push({ fila: numero, referencia, error: problemas.join(', ') });
      return;
    }
    vistas.add(referencia);
    validas.push({ referencia, nombre, unidad, precio });
  });
  return { validas, errores };
}

async function unidadesParaImportar(tx) {
  const existentes = await tx.unidadMedida.findMany();
  const ids = {};
  for (const [clave, definicion] of Object.entries(UNIDADES)) {
    let unidad = existentes.find((u) => definicion.claves.includes(normalizar(u.abreviatura)))
      || existentes.find((u) => definicion.claves.includes(normalizar(u.nombre)));
    if (!unidad) {
      unidad = await tx.unidadMedida.create({
        data: { nombre: definicion.nombre, abreviatura: clave, factorConversion: definicion.factorConversion, activo: true },
      });
    } else if (clave === 'KG' && !(Number(unidad.factorConversion) > 1)) {
      // Con factor 1 el kilo no acepta decimales y no se podria vender por peso (0,750 kg)
      unidad = await tx.unidadMedida.update({ where: { id: unidad.id }, data: { factorConversion: 1000 } });
    }
    ids[clave] = unidad.id;
  }
  return ids;
}

export async function importarProductos(prisma, filas) {
  const { validas, errores, error } = validarFilasImportacion(filas);
  if (error) return { error };
  let creados = 0;
  let actualizados = 0;
  if (validas.length) {
    await prisma.$transaction(async (tx) => {
      const unidadId = await unidadesParaImportar(tx);
      const existentes = new Set((await tx.producto.findMany({
        where: { codigo: { in: validas.map((f) => f.referencia) } },
        select: { codigo: true },
      })).map((p) => p.codigo));
      for (const fila of validas) {
        const datos = { nombre: fila.nombre, precio: fila.precio, unidadId: unidadId[fila.unidad] };
        if (existentes.has(fila.referencia)) {
          await tx.producto.update({ where: { codigo: fila.referencia }, data: datos });
          actualizados++;
        } else {
          await tx.producto.create({ data: { ...datos, codigo: fila.referencia } });
          creados++;
        }
      }
    }, { timeout: 120000 });
  }
  return { creados, actualizados, errores };
}
