import assert from 'node:assert/strict';
import test from 'node:test';
import { tenantStorage } from '../src/prisma.js';
import { crearFacturaFactus, enviarCorreoFacturaFactus, obtenerFirmaFactus } from '../src/factus.js';

test('antes de enviar fija el consecutivo del rango en Factus con el numero de la factura del POS', async () => {
  const llamadas = [];
  const base = {
    formaPago: { findMany: async () => [{ id: 'EFE', formaPagoDian: '10-Efectivo' }] },
    logIntegracion: { create: async ({ data }) => data },
  };
  const factura = {
    id: 'b1b2c3d4-0000-4000-8000-000000000002', prefijo: 'RM1C', numeroFactura: '150', total: 10000, propina: 0, metodoPago: 'EFE', credito: false,
    pagos: [{ formaPago: 'EFE', monto: 10000 }], cliente: null,
    detalle: [{ productoCodigo: '1', productoNombre: 'Arepa', cantidad: 1, total: 10000, iva: 0, precioUnitario: 10000, producto: null }],
  };
  const original = globalThis.fetch;
  const rangoAnterior = process.env.FACTUS_NUMBERING_RANGE_FACTURA;
  process.env.FACTUS_NUMBERING_RANGE_FACTURA = '4060';
  globalThis.fetch = async (url, opciones = {}) => {
    const esToken = String(url).includes('/oauth/token');
    llamadas.push([opciones.method || 'GET', String(url).replace(/^https?:\/\/[^/]+/, ''), !esToken && opciones.body ? JSON.parse(opciones.body) : null]);
    const cuerpo = esToken ? { access_token: 't', expires_in: 3600 }
      : String(url).includes('filter[id]') ? { data: [{ id: 4060, current: 150 }] }
        : { data: { number: 'RM1C150' } };
    return new Response(JSON.stringify(cuerpo), { status: 200 });
  };
  try {
    await tenantStorage.run(base, () => crearFacturaFactus(factura));
  } finally {
    globalThis.fetch = original;
    if (rangoAnterior === undefined) delete process.env.FACTUS_NUMBERING_RANGE_FACTURA;
    else process.env.FACTUS_NUMBERING_RANGE_FACTURA = rangoAnterior;
  }
  const sinToken = llamadas.filter(([, ruta]) => !ruta.includes('/oauth/token'));
  assert.equal(sinToken[0][1], '/v2/numbering-ranges?filter[id]=4060');
  assert.deepEqual(sinToken[1], ['PATCH', '/v2/numbering-ranges/4060/current', { current: 150 }]);
  assert.equal(sinToken[2][1], '/v2/numbering-ranges?filter[id]=4060');
  assert.equal(sinToken[3][1], '/v2/bills/validate');
  assert.equal(sinToken[3][2].numbering_range_id, 4060);
});

test('si Factus no tiene rango del prefijo de la factura (otra sede) no cambia consecutivos ni envia', async () => {
  const llamadas = [];
  const factura = {
    id: 'b1b2c3d4-0000-4000-8000-000000000004', prefijo: 'R43C', numeroFactura: '1', total: 10000, propina: 0, metodoPago: 'EFE', credito: false,
    pagos: [{ formaPago: 'EFE', monto: 10000 }], cliente: null,
    detalle: [{ productoCodigo: '1', productoNombre: 'Arepa', cantidad: 1, total: 10000, iva: 0, precioUnitario: 10000, producto: null }],
  };
  const base = {
    formaPago: { findMany: async () => [{ id: 'EFE', formaPagoDian: '10-Efectivo' }] },
    logIntegracion: { create: async ({ data }) => data },
  };
  const original = globalThis.fetch;
  const rangoAnterior = process.env.FACTUS_NUMBERING_RANGE_FACTURA;
  process.env.FACTUS_NUMBERING_RANGE_FACTURA = '4060';
  globalThis.fetch = async (url, opciones = {}) => {
    llamadas.push(opciones.method || 'GET');
    const cuerpo = String(url).includes('/oauth/token') ? { access_token: 't', expires_in: 3600 } : { data: [{ id: 4060, prefix: 'RM1C', current: 900 }] };
    return new Response(JSON.stringify(cuerpo), { status: 200 });
  };
  try {
    await assert.rejects(tenantStorage.run(base, () => crearFacturaFactus(factura)), /rango de factura con el prefijo R43C/);
  } finally {
    globalThis.fetch = original;
    if (rangoAnterior === undefined) delete process.env.FACTUS_NUMBERING_RANGE_FACTURA;
    else process.env.FACTUS_NUMBERING_RANGE_FACTURA = rangoAnterior;
  }
  assert.ok(!llamadas.includes('PATCH'));
});

test('la factura de la sede usa el rango de su prefijo aunque el configurado sea el de la principal', async () => {
  const llamadas = [];
  const factura = {
    id: 'b1b2c3d4-0000-4000-8000-000000000005', prefijo: 'R43C', numeroFactura: '1', total: 10000, propina: 0, metodoPago: 'EFE', credito: false,
    pagos: [{ formaPago: 'EFE', monto: 10000 }], cliente: null,
    detalle: [{ productoCodigo: '1', productoNombre: 'Arepa', cantidad: 1, total: 10000, iva: 0, precioUnitario: 10000, producto: null }],
  };
  const base = {
    formaPago: { findMany: async () => [{ id: 'EFE', formaPagoDian: '10-Efectivo' }] },
    logIntegracion: { create: async ({ data }) => data },
  };
  const rm1c = { id: 4060, prefix: 'RM1C', document: 'Factura de Venta', current: 900 };
  const r43c = { id: 5000, prefix: 'R43C', document: 'Factura de Venta', current: 1 };
  const original = globalThis.fetch;
  const rangoAnterior = process.env.FACTUS_NUMBERING_RANGE_FACTURA;
  process.env.FACTUS_NUMBERING_RANGE_FACTURA = '4060';
  globalThis.fetch = async (url, opciones = {}) => {
    const ruta = String(url).replace(/^https?:\/\/[^/]+/, '');
    llamadas.push([opciones.method || 'GET', ruta, opciones.body && !ruta.includes('oauth') ? JSON.parse(opciones.body) : null]);
    const cuerpo = ruta.includes('oauth') ? { access_token: 't', expires_in: 3600 }
      : ruta.includes('filter[id]=4060') ? { data: [rm1c] }
        : ruta.includes('filter[id]=5000') ? { data: [r43c] }
          : ruta === '/v2/numbering-ranges' ? { data: [rm1c, r43c] }
            : { data: { number: 'R43C1' } };
    return new Response(JSON.stringify(cuerpo), { status: 200 });
  };
  try {
    await tenantStorage.run(base, () => crearFacturaFactus(factura));
  } finally {
    globalThis.fetch = original;
    if (rangoAnterior === undefined) delete process.env.FACTUS_NUMBERING_RANGE_FACTURA;
    else process.env.FACTUS_NUMBERING_RANGE_FACTURA = rangoAnterior;
  }
  const patch = llamadas.filter(([metodo]) => metodo === 'PATCH');
  assert.deepEqual(patch, [['PATCH', '/v2/numbering-ranges/5000/current', { current: 1 }]]);
  assert.equal(llamadas.find(([, ruta]) => ruta === '/v2/bills/validate')[2].numbering_range_id, 5000);
});

test('si Factus no queda en el consecutivo del POS no envia la factura (no salta la numeracion)', async () => {
  const rutas = [];
  const factura = {
    id: 'b1b2c3d4-0000-4000-8000-000000000003', prefijo: 'RM1C', numeroFactura: '449', total: 10000, propina: 0, metodoPago: 'EFE', credito: false,
    pagos: [{ formaPago: 'EFE', monto: 10000 }], cliente: null,
    detalle: [{ productoCodigo: '1', productoNombre: 'Arepa', cantidad: 1, total: 10000, iva: 0, precioUnitario: 10000, producto: null }],
  };
  const base = {
    formaPago: { findMany: async () => [{ id: 'EFE', formaPagoDian: '10-Efectivo' }] },
    logIntegracion: { create: async ({ data }) => data },
  };
  const original = globalThis.fetch;
  const rangoAnterior = process.env.FACTUS_NUMBERING_RANGE_FACTURA;
  process.env.FACTUS_NUMBERING_RANGE_FACTURA = '4060';
  globalThis.fetch = async (url) => {
    rutas.push(String(url).replace(/^https?:\/\/[^/]+/, ''));
    const cuerpo = String(url).includes('/oauth/token') ? { access_token: 't', expires_in: 3600 } : { data: [{ id: 4060, current: 452 }] };
    return new Response(JSON.stringify(cuerpo), { status: 200 });
  };
  try {
    await assert.rejects(tenantStorage.run(base, () => crearFacturaFactus(factura)), /no quedó en el consecutivo RM1C449 \(está en 452\)/);
  } finally {
    globalThis.fetch = original;
    if (rangoAnterior === undefined) delete process.env.FACTUS_NUMBERING_RANGE_FACTURA;
    else process.env.FACTUS_NUMBERING_RANGE_FACTURA = rangoAnterior;
  }
  assert.ok(!rutas.some((ruta) => ruta.includes('/v2/bills/validate')));
});

test('envia al cliente el PDF de nuestra tirilla por el endpoint send-email de Factus', async () => {
  const llamadas = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, opciones = {}) => {
    const esToken = String(url).includes('/oauth/token');
    llamadas.push([opciones.method || 'GET', String(url).replace(/^https?:\/\/[^/]+/, ''), !esToken && opciones.body ? JSON.parse(opciones.body) : null]);
    return new Response(JSON.stringify(esToken ? { access_token: 't', expires_in: 3600 } : { status: 'OK' }), { status: 200 });
  };
  try {
    await tenantStorage.run({ logIntegracion: { create: async () => ({}) } }, () => enviarCorreoFacturaFactus('RM1C5', 'cliente@correo.com', 'JVBERi0x'));
  } finally {
    globalThis.fetch = original;
  }
  const envio = llamadas.find(([, ruta]) => ruta.includes('send-email'));
  assert.deepEqual(envio, ['POST', '/v2/bills/RM1C5/send-email', { email: 'cliente@correo.com', pdf_base_64_encoded: 'JVBERi0x' }]);
});

test('lee la firma digital (SignatureValue) del XML que entrega Factus', async () => {
  const xml = '<Invoice><ds:Signature><ds:SignatureValue>AbC1\n+dEf/2==</ds:SignatureValue></ds:Signature></Invoice>';
  const original = globalThis.fetch;
  const rutas = [];
  globalThis.fetch = async (url) => {
    rutas.push(String(url));
    const cuerpo = String(url).includes('/oauth/token')
      ? { access_token: 't', expires_in: 3600 }
      : { data: { file_name: 'fv1', xml_base_64_encoded: Buffer.from(xml).toString('base64') } };
    return new Response(JSON.stringify(cuerpo), { status: 200 });
  };
  try {
    assert.equal(await obtenerFirmaFactus('SETP990048265'), 'AbC1+dEf/2==');
  } finally {
    globalThis.fetch = original;
  }
  assert.ok(rutas.some((ruta) => ruta.endsWith('/v2/bills/SETP990048265/download-xml')));
});

test('cada envio a Factus deja el payload y la respuesta en los logs de integraciones', async () => {
  const logs = [];
  const base = {
    formaPago: { findMany: async () => [{ id: 'EFE', formaPagoDian: '10-Efectivo' }] },
    logIntegracion: { create: async ({ data }) => { logs.push(data); return data; } },
  };
  const factura = {
    id: 'a1b2c3d4-0000-4000-8000-000000000001', prefijo: 'RM1C', numeroFactura: '20', total: 30000, propina: 3000, metodoPago: 'EFE', credito: false,
    pagos: [{ formaPago: 'EFE', monto: 33000 }], cliente: null,
    detalle: [{ productoCodigo: '10624', productoNombre: 'Ceviche', cantidad: 1, total: 30000, iva: 2222, precioUnitario: 30000, producto: null }],
  };
  const respuestas = [
    { status: 200, cuerpo: { access_token: 't', expires_in: 3600 } },
    { status: 422, cuerpo: { message: 'Error de validación', data: { errors: { payment_details: ['La suma no es igual'] } } } },
  ];
  const original = globalThis.fetch;
  const rangoAnterior = process.env.FACTUS_NUMBERING_RANGE_FACTURA;
  delete process.env.FACTUS_NUMBERING_RANGE_FACTURA;
  globalThis.fetch = async (url) => {
    const r = String(url).includes('/oauth/token') ? respuestas[0] : respuestas[1];
    return new Response(JSON.stringify(r.cuerpo), { status: r.status });
  };
  try {
    await assert.rejects(tenantStorage.run(base, () => crearFacturaFactus(factura)), /Error de validación/);
  } finally {
    globalThis.fetch = original;
    if (rangoAnterior !== undefined) process.env.FACTUS_NUMBERING_RANGE_FACTURA = rangoAnterior;
  }
  assert.equal(logs.length, 1);
  assert.deepEqual([logs[0].sistema, logs[0].tipo, logs[0].estado], ['FACTUS', 'FACTURA:RM1C20-a1b2c3d4', 'ERROR']);
  const payload = JSON.parse(logs[0].request);
  // El consecutivo puede repetirse tras reiniciarlo: el id de la factura hace unico el codigo en Factus
  assert.equal(payload.reference_code, 'RM1C20-a1b2c3d4');
  assert.equal(payload.payment_details[0].amount, '33000.00');
  assert.equal(payload.items.length, 1);
  assert.match(logs[0].response, /La suma no es igual/);
  assert.match(logs[0].mensaje, /payment_details: La suma no es igual/);
});

test('un tipo de documento en modo prueba no envia la factura a Factus y la deja como PRUEBA', async () => {
  process.env.JWT_SECRET ||= 'prueba-factus';
  const { default: router } = await import('../src/routes/facturas.js');
  const cabeceras = [];
  const clave = { companiaCodigo: '004', centroOperacionCodigo: '420', tipoDocumentoCodigo: 'FEV', numeroFactura: 17 };
  const db = {
    factura: {
      findUnique: async () => ({ id: 'f17', tipoDocumentoId: 't1', ...clave, detalle: [], cliente: null }),
      findUniqueOrThrow: async () => ({ id: 'f17', ...clave }),
      update: async () => ({ id: 'f17', ...clave }),
    },
    facturaCabecera: { update: async ({ data }) => { cabeceras.push(data); return data; } },
    tipoDocumento: { findUnique: async () => ({ modoPrueba: true }) },
    auditoria: { create: async () => ({}) },
    $transaction: async (trabajo) => trabajo(db),
  };
  const original = globalThis.fetch;
  let llamadasFactus = 0;
  globalThis.fetch = async () => { llamadasFactus += 1; throw new Error('no debe llamar a Factus'); };
  const handler = router.stack.find((capa) => capa.route?.path === '/:id/reenviar-dian').route.stack[0].handle;
  try {
    const respuesta = await new Promise((resolve, reject) => {
      const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(b) { resolve({ status: this.statusCode, body: b }); } };
      const req = { params: { id: 'f17' }, body: {}, headers: {}, usuario: { id: 'u1', centrosOperacion: [{ codigo: '420', companiaCodigo: '004', estado: 'Activo' }] } };
      tenantStorage.run(db, () => handler(req, res, reject));
    });
    assert.equal(respuesta.status, 200);
  } finally {
    globalThis.fetch = original;
  }
  assert.equal(llamadasFactus, 0);
  assert.deepEqual(cabeceras, [{ estadoDIAN: 'PRUEBA' }]);
});
