import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { descuentoPromocion, mejorPromocion, promocionVigente, valorBrutoLinea } from '../src/promocionesMotor.js';
import { datosPromocion } from '../src/routes/promociones.js';

process.env.JWT_SECRET ||= 'prueba';
const { calcularLineaPedido, crearPartesPedido } = await import('../src/routes/facturas.js');

const aqui = path.dirname(fileURLToPath(import.meta.url));
const CARNE = { id: 'c1e1a1b2-0000-4000-8000-000000000001', categoriaId: 'ca7e0000-0000-4000-8000-000000000001', iva: 0 };
const SALCHICHA = { id: 'c1e1a1b2-0000-4000-8000-000000000002', categoriaId: 'ca7e0000-0000-4000-8000-000000000002', iva: 19 };
// Martes 2026-12-01 a las 15:30 en Colombia (20:30 UTC).
const MARTES_1530 = new Date('2026-12-01T20:30:00Z');

test('el motor del cliente es identico al del servidor', () => {
  const servidor = fs.readFileSync(path.join(aqui, '..', 'src', 'promocionesMotor.js'), 'utf8');
  const cliente = fs.readFileSync(path.join(aqui, '..', '..', 'client', 'src', 'promocionesMotor.js'), 'utf8');
  assert.equal(cliente.replace(/\r\n/g, '\n'), servidor.replace(/\r\n/g, '\n'));
});

test('calcula los cuatro tipos por unidad y por kilo', () => {
  assert.equal(descuentoPromocion({ tipo: 'PORCENTAJE', valor: 10 }, 54000, 0.75), 4050);
  assert.equal(descuentoPromocion({ tipo: 'PRECIO_ESPECIAL', valor: 48000 }, 54000, 1.5), 9000);
  assert.equal(descuentoPromocion({ tipo: 'LLEVA_PAGA', cantidadLleva: 3, cantidadPaga: 2 }, 5000, 7), 10000);
  assert.equal(descuentoPromocion({ tipo: 'DESDE_CANTIDAD', cantidadMinima: 2, valor: 50000 }, 54000, 1.999), 0);
  assert.equal(descuentoPromocion({ tipo: 'DESDE_CANTIDAD', cantidadMinima: 2, valor: 50000 }, 54000, 2.5), 10000);
  // Nunca descuenta mas que la linea ni con precios especiales mayores al normal.
  assert.equal(descuentoPromocion({ tipo: 'PRECIO_ESPECIAL', valor: 60000 }, 54000, 1), 0);
  assert.equal(descuentoPromocion({ tipo: 'PORCENTAJE', valor: 150 }, 1000, 1), 1000);
});

test('rango de cantidad: aplica desde el minimo y solo descuenta hasta el tope', () => {
  // Aguacate a 13.000/kg, 20% desde 2 hasta 5 kg
  const promo = { tipo: 'PORCENTAJE', valor: 20, cantidadMinima: 2, cantidadMaxima: 5 };
  assert.equal(descuentoPromocion(promo, 13000, 1.5), 0);
  assert.equal(descuentoPromocion(promo, 13000, 3), 7800);
  assert.equal(descuentoPromocion(promo, 13000, 7), 13000); // 5 kg con descuento; los 2 restantes a precio normal
  assert.equal(descuentoPromocion({ tipo: 'PRECIO_ESPECIAL', valor: 10000, cantidadMaxima: 2 }, 13000, 3), 6000);
  assert.equal(descuentoPromocion({ tipo: 'LLEVA_PAGA', cantidadLleva: 2, cantidadPaga: 1, cantidadMaxima: 4 }, 5000, 6), 10000);
  assert.match(datosPromocion({ nombre: 'P', productoIds: [CARNE.id], tipo: 'PORCENTAJE', valor: 20, cantidadMinima: 5, cantidadMaxima: 2 }).error, /hasta/);
  const { datos } = datosPromocion({ nombre: 'P', productoIds: [CARNE.id], tipo: 'PORCENTAJE', valor: 20, cantidadMinima: '2', cantidadMaxima: '5' });
  assert.deepEqual([datos.cantidadMinima, datos.cantidadMaxima], [2, 5]);
});

test('respeta fechas, dias de la semana y franja horaria de Colombia', () => {
  const base = { activo: true, tipo: 'PORCENTAJE', valor: 10 };
  assert.equal(promocionVigente({ ...base, fechaInicio: '2026-12-01', fechaFin: '2026-12-01' }, MARTES_1530), true);
  assert.equal(promocionVigente({ ...base, fechaFin: new Date('2026-11-30T00:00:00Z') }, MARTES_1530), false);
  assert.equal(promocionVigente({ ...base, diasSemana: [2] }, MARTES_1530), true);
  assert.equal(promocionVigente({ ...base, diasSemana: [5, 6] }, MARTES_1530), false);
  assert.equal(promocionVigente({ ...base, horaInicio: '15:00', horaFin: '18:00' }, MARTES_1530), true);
  assert.equal(promocionVigente({ ...base, horaInicio: '16:00', horaFin: '18:00' }, MARTES_1530), false);
  assert.equal(promocionVigente({ ...base, activo: false }, MARTES_1530), false);
});

test('aplica por producto o categoria y gana la que mas descuenta', () => {
  const promos = [
    { nombre: '10% carnes', activo: true, tipo: 'PORCENTAJE', valor: 10, categoriaIds: [CARNE.categoriaId] },
    { nombre: 'Punta a 48', activo: true, tipo: 'PRECIO_ESPECIAL', valor: 48000, productoIds: [CARNE.id] },
  ];
  assert.equal(mejorPromocion(promos, CARNE, 54000, 1, MARTES_1530).promocion.nombre, 'Punta a 48');
  assert.equal(mejorPromocion(promos, SALCHICHA, 5000, 3, MARTES_1530), null);
});

test('la factura guarda el precio normal, el descuento y el total neto con su IVA', () => {
  const promos = [{ nombre: '3x2 salchichas', activo: true, tipo: 'LLEVA_PAGA', cantidadLleva: 3, cantidadPaga: 2, productoIds: [SALCHICHA.id] }];
  const linea = calcularLineaPedido({ id: 1, productoId: SALCHICHA.id, precioUnit: 5950, cantidad: 3, producto: SALCHICHA }, true, promos, MARTES_1530);
  assert.equal(linea.precioUnitario, 5950);
  assert.equal(linea.descuento, 5950);
  assert.equal(linea.total, 11900);
  assert.equal(linea.impuesto, 1900);
  assert.equal(linea.promocion, '3x2 salchichas');
  const sinPromo = calcularLineaPedido({ id: 1, productoId: SALCHICHA.id, precioUnit: 5950, cantidad: 3, producto: SALCHICHA }, true, [], MARTES_1530);
  assert.equal(sinPromo.total, 17850);
  assert.equal(sinPromo.descuento, 0);
});

test('el valor de un producto pesado se redondea hacia arriba al multiplo de $50', () => {
  assert.equal(valorBrutoLinea(13000, 0.25), 3250);
  assert.equal(valorBrutoLinea(13000, 0.333), 4350);
  assert.equal(valorBrutoLinea(3999, 0.3333), 1350);
  assert.equal(valorBrutoLinea(5950, 3), 17850);
  assert.equal(valorBrutoLinea(1333, 1), 1333);
  const linea = calcularLineaPedido({ id: 1, productoId: SALCHICHA.id, precioUnit: 13000, cantidad: 0.333, producto: SALCHICHA }, true, [], MARTES_1530);
  assert.equal(linea.total, 4350);
});

test('cada linea lleva el costo del producto (receta o asignado) por la cantidad, tambien al dividir la cuenta', () => {
  const plato = { ...CARNE, nombre: 'SANCOCHO', costo: 8500.5, unidad: { factorConversion: 1 } };
  const linea = calcularLineaPedido({ id: 1, productoId: plato.id, precioUnit: 26000, cantidad: 3, producto: plato }, true, [], MARTES_1530);
  assert.equal(linea.costo, 25501.5);
  const pedido = { items: [{ id: 9, productoId: plato.id, precioUnit: 26000, cantidad: 3, producto: plato }] };
  const partes = crearPartesPedido(pedido, { modo: 'IGUALES', cantidadPartes: 2, electronica: false, propina: 0, promociones: [] });
  assert.deepEqual(partes.map((parte) => parte.lineas[0].costo), [12750.75, 12750.75]);
  const sinCosto = calcularLineaPedido({ id: 2, productoId: 'x', precioUnit: 1000, cantidad: 2, producto: { id: 'x', nombre: 'X' } }, true, [], MARTES_1530);
  assert.equal(sinCosto.costo, 0);
});

test('al dividir la cuenta el descuento se reparte entre las partes', () => {
  const promos = [{ nombre: '10% carnes', activo: true, tipo: 'PORCENTAJE', valor: 10, categoriaIds: [CARNE.categoriaId] }];
  const pedido = { items: [{ id: 7, productoId: CARNE.id, precioUnit: 40000, cantidad: 2, producto: { ...CARNE, nombre: 'BOLLO', unidad: { factorConversion: 1 } } }] };
  const partes = crearPartesPedido(pedido, { modo: 'IGUALES', cantidadPartes: 2, electronica: false, propina: 0, promociones: promos });
  assert.deepEqual(partes.map((parte) => parte.total), [36000, 36000]);
  assert.deepEqual(partes.map((parte) => parte.lineas[0].descuento), [4000, 4000]);
});

test('valida los datos de cada tipo de promocion', () => {
  const base = { nombre: 'Promo', productoIds: [CARNE.id] };
  assert.match(datosPromocion({ ...base, tipo: 'LLEVA_PAGA', cantidadLleva: 1, cantidadPaga: 2 }).error, /mayor/);
  assert.match(datosPromocion({ ...base, tipo: 'PORCENTAJE', valor: 0 }).error, /porcentaje/);
  assert.match(datosPromocion({ nombre: 'Promo', tipo: 'PORCENTAJE', valor: 5 }).error, /producto o una categor/);
  assert.match(datosPromocion({ ...base, tipo: 'PORCENTAJE', valor: 5, horaInicio: '18:00', horaFin: '15:00' }).error, /hora final/);
  const { datos } = datosPromocion({ ...base, tipo: 'DESDE_CANTIDAD', cantidadMinima: '2', valor: '50000', diasSemana: [5, 2, 2] });
  assert.deepEqual([datos.tipo, datos.cantidadMinima, datos.valor, datos.diasSemana], ['DESDE_CANTIDAD', 2, 50000, [2, 5]]);
});
