import assert from 'node:assert/strict';
import test from 'node:test';
import { tenantStorage } from '../src/prisma.js';
import { crearFacturaFactus, obtenerFirmaFactus } from '../src/factus.js';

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
  globalThis.fetch = async (url) => {
    const r = String(url).includes('/oauth/token') ? respuestas[0] : respuestas[1];
    return new Response(JSON.stringify(r.cuerpo), { status: r.status });
  };
  try {
    await assert.rejects(tenantStorage.run(base, () => crearFacturaFactus(factura)), /Error de validación/);
  } finally {
    globalThis.fetch = original;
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
