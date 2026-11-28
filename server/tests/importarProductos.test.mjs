import test from 'node:test';
import assert from 'node:assert/strict';
import { importarProductos, ivaDeTexto, precioDeTexto, unidadDeTexto, validarFilasImportacion } from '../src/importarProductos.js';

test('interpreta precios y unidades como vienen de Excel', () => {
  assert.equal(ivaDeTexto('19%'), 19);
  assert.equal(ivaDeTexto(0.19), 19);
  assert.equal(ivaDeTexto(''), undefined);
  assert.equal(ivaDeTexto('x'), null);
  assert.equal(precioDeTexto(19433), 19433);
  assert.equal(precioDeTexto('$19.433'), 19433);
  assert.equal(precioDeTexto('$31,500'), 31500);
  assert.equal(precioDeTexto('12500.5'), 12500.5);
  assert.equal(precioDeTexto('abc'), null);
  assert.equal(unidadDeTexto(' kg '), 'KG');
  assert.equal(unidadDeTexto('Kilo'), 'KG');
  assert.equal(unidadDeTexto('und'), 'U');
  assert.equal(unidadDeTexto('PK'), null);
});

test('reporta por fila las referencias repetidas, unidades y precios invalidos', () => {
  const { validas, errores } = validarFilasImportacion([
    { fila: 2, referencia: '1003', producto: 'punta gorda', unidad: 'KG', precio: 54000 },
    { fila: 3, referencia: '1003', producto: 'otra', unidad: 'KG', precio: 1 },
    { fila: 4, referencia: '6146', producto: 'butifarrilla', unidad: 'PK', precio: 'x' },
  ]);
  assert.deepEqual(validas, [{ referencia: '1003', nombre: 'PUNTA GORDA', unidad: 'KG', precio: 54000 }]);
  assert.deepEqual(errores.map((e) => e.fila), [3, 4]);
  assert.match(errores[0].error, /repetida/);
  assert.match(errores[1].error, /KG o U/);
  assert.match(errores[1].error, /precio/);
});

test('crea los nuevos, actualiza por referencia y deja el kilo con gramos', async () => {
  const unidades = [{ id: 'kg', nombre: 'KILO', abreviatura: 'KG', factorConversion: 1 }];
  const productos = [{ codigo: '1003', nombre: 'VIEJO', precio: 1, unidadId: null, iva: 5, impuestoId: 'imp', categoriaId: 'c1' }];
  const categorias = [{ id: 'c1', nombre: 'CARNES', codigo: '01' }];
  const tx = {
    categoria: {
      findMany: async () => categorias,
      create: async ({ data }) => { const c = { id: `c${categorias.length + 1}`, ...data }; categorias.push(c); return c; },
    },
    unidadMedida: {
      findMany: async () => unidades,
      create: async ({ data }) => { const u = { id: `u${unidades.length}`, ...data }; unidades.push(u); return u; },
      update: async ({ where, data }) => Object.assign(unidades.find((u) => u.id === where.id), data),
    },
    producto: {
      findMany: async ({ where }) => productos.filter((p) => where.codigo.in.includes(p.codigo)),
      update: async ({ where, data }) => Object.assign(productos.find((p) => p.codigo === where.codigo), data),
      create: async ({ data }) => { productos.push(data); return data; },
    },
  };
  const prisma = { $transaction: (fn) => fn(tx) };
  const resultado = await importarProductos(prisma, [
    { referencia: '1003', producto: 'Punta gorda', unidad: 'KG', precio: '$54,000' },
    { referencia: '6302', producto: 'Salchichon cervecero', unidad: 'U', categoria: 'carnes frias', iva: '19%', precio: 11561 },
  ]);
  assert.deepEqual(resultado, { creados: 1, actualizados: 1, errores: [] });
  assert.equal(unidades[0].factorConversion, 1000);
  // Sin categoria ni IVA en el Excel, el producto existente conserva los suyos.
  assert.deepEqual(productos[0], { codigo: '1003', nombre: 'PUNTA GORDA', precio: 54000, unidadId: 'kg', iva: 5, impuestoId: 'imp', categoriaId: 'c1' });
  assert.equal(productos[1].unidadId, unidades.find((u) => u.abreviatura === 'U').id);
  assert.deepEqual(categorias[1], { id: 'c2', nombre: 'CARNES FRIAS', codigo: '02' });
  assert.equal(productos[1].categoriaId, 'c2');
  assert.equal(productos[1].iva, 19);
  assert.deepEqual(await importarProductos(prisma, []), { error: 'La plantilla no trae productos.' });
});
