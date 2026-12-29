// Cliente para la API de Factus (proveedor tecnologico DIAN). OAuth2 password grant con cache de token.
import { prisma } from './prisma.js';
import { codigoPagoDian } from './pagosFactura.js';

const BASE_URL = process.env.FACTUS_BASE_URL || 'https://api-sandbox.factus.com.co';

let tokenCache = null; // { accessToken, refreshToken, expiraEn (timestamp ms) }

async function solicitarToken() {
  const faltantes = ['FACTUS_CLIENT_ID', 'FACTUS_CLIENT_SECRET', 'FACTUS_USER', 'FACTUS_PASSWORD']
    .filter((nombre) => !String(process.env[nombre] || '').trim());
  if (faltantes.length) {
    throw new Error(`Falta configurar en el servidor: ${faltantes.join(', ')} (variables de entorno de Factus).`);
  }
  const body = new URLSearchParams({
    grant_type: 'password',
    client_id: process.env.FACTUS_CLIENT_ID || '',
    client_secret: process.env.FACTUS_CLIENT_SECRET || '',
    username: process.env.FACTUS_USER || '',
    password: process.env.FACTUS_PASSWORD || '',
  });
  const resp = await fetch(`${BASE_URL}/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body,
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    const motivo = data.error === 'invalid_client'
      ? 'Factus no reconoce el Client ID/Secret: revisa que FACTUS_BASE_URL (producción o sandbox) corresponda a esas credenciales.'
      : data.error === 'invalid_grant'
        ? 'Usuario o contraseña de Factus incorrectos (FACTUS_USER / FACTUS_PASSWORD).'
        : data.error === 'invalid_request'
          ? 'Datos de acceso a Factus incompletos o mal escritos en el servidor (revisa FACTUS_CLIENT_ID, FACTUS_USER y FACTUS_PASSWORD).'
          : null;
    throw new Error(motivo || data.error_description || data.message || `Factus auth fallo (HTTP ${resp.status})`);
  }
  tokenCache = {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    expiraEn: Date.now() + (Number(data.expires_in || 3600) - 60) * 1000, // 60s de margen
  };
  return tokenCache.accessToken;
}

// Devuelve un access_token valido, reutilizando el cache mientras no haya expirado.
export async function obtenerTokenFactus() {
  if (tokenCache && tokenCache.expiraEn > Date.now()) return tokenCache.accessToken;
  return solicitarToken();
}

// Llamada generica autenticada contra la API de Factus.
export async function factusFetch(path, { method = 'GET', body } = {}) {
  const token = await obtenerTokenFactus();
  const resp = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    const err = new Error(data.message || `Factus respondio HTTP ${resp.status}`);
    err.detalle = data;
    err.status = resp.status;
    throw err;
  }
  return data;
}

// Resume en texto el motivo del rechazo que devuelve Factus (validaciones propias o reglas DIAN).
export function motivoRechazoFactus(err) {
  const detalle = err?.detalle || {};
  const textos = [];
  const recolectar = (valor, campo) => {
    if (valor == null) return;
    if (typeof valor === 'string') textos.push(campo ? `${campo}: ${valor}` : valor);
    else if (Array.isArray(valor)) valor.forEach((item) => recolectar(item, campo));
    else if (typeof valor === 'object') Object.entries(valor).forEach(([clave, item]) => recolectar(item, Array.isArray(item) || typeof item === 'string' ? clave : campo));
  };
  recolectar(detalle.data?.errors ?? detalle.errors);
  recolectar(detalle.data?.bill?.errors);
  const base = err?.message || 'Factus rechazó el envío';
  const unicos = [...new Set(textos)].slice(0, 6);
  return (unicos.length ? `${base} — ${unicos.join(' | ')}` : base).slice(0, 600);
}

// Verifica que las credenciales configuradas permitan autenticar contra Factus.
export async function probarConexionFactus() {
  await solicitarToken();
  return { ok: true, ambiente: BASE_URL };
}

// Mapa de tipo de documento local (Cliente.tipoDocumento) -> codigo DIAN (tabla 6).
const DOC_DIAN = { RC: '11', TI: '12', CC: '13', TE: '21', CE: '22', NIT: '31', PAS: '41', DIE: '42', PEP: '47', NUIP: '91' };
// Mapa de metodo de pago local -> codigo DIAN (tabla 25, forma de pago simplificada).
export async function cargarPagosFactura(factura, buscar = (where) => prisma.pago.findMany({
  where,
  select: { formaPago: true, monto: true },
})) {
  if (Array.isArray(factura.pagos)) return factura.pagos;
  return factura.id ? buscar({ facturaId: factura.id }) : [];
}

async function formasPagoFactura(factura, pagos) {
  const codigos = [...new Set([factura.metodoPago, ...pagos.map((pago) => pago.formaPago)])]
    .filter((codigo) => typeof codigo === 'string' && /^[A-Z0-9_-]{1,10}$/.test(codigo));
  return codigos.length ? prisma.formaPago.findMany({ where: { id: { in: codigos } }, select: { id: true, formaPagoDian: true } }) : [];
}

// Datos de "Consumidor Final" cuando la factura no tiene cliente asociado.
const CLIENTE_GENERICO = {
  identification_document_code: '13',
  identification: '222222222222',
  legal_organization_code: '2',
  names: 'CONSUMIDOR FINAL',
  address: 'N/A',
  country_code: 'CO',
  municipality_code: '11001', // Bogota D.C. (Factus exige un municipio valido aunque sea generico)
};

// Convierte un Cliente local al objeto "customer" que exige Factus.
function mapearClienteFactus(cliente) {
  if (!cliente) return CLIENTE_GENERICO;
  // Cliente sin documento: se reporta como Consumidor Final, nunca sin identificacion.
  if (!String(cliente.numeroDocumento || cliente.documento || '').replace(/\D/g, '')) return CLIENTE_GENERICO;
  const esJuridica = cliente.tipoCliente === 'JURIDICA';
  return {
    identification_document_code: DOC_DIAN[cliente.tipoDocumento] || '13',
    identification: (cliente.numeroDocumento || cliente.documento || '222222222').replace(/\D/g, '') || '222222222',
    legal_organization_code: esJuridica ? '1' : '2',
    tribute_code: cliente.responsableIVA ? '01' : 'ZZ',
    ...(esJuridica ? { company: cliente.razonSocial || cliente.nombre } : { names: cliente.nombre || cliente.razonSocial }),
    address: cliente.direccion || 'N/A',
    email: cliente.email || undefined,
    phone: cliente.telefono || undefined,
    country_code: 'CO',
    municipality_code: cliente.municipioCodigo || '11001', // Bogota D.C. si el cliente no tiene municipio cargado
  };
}

// Convierte las lineas de FacturaDetalle (con producto incluido) al array "items" de Factus.
export function mapearItemsFactus(detalle) {
  // Una linea sin valor ni cantidad (ej. al dividir una cuenta en partes) no se reporta: la DIAN no acepta cantidad 0.
  return detalle.filter((d) => (Number(d.cantidad) || 0) > 0 || (Number(d.total) || 0) > 0).map((d) => {
    const impuesto = d.producto?.impuesto;
    const tipo = String(impuesto?.tipo || '').toUpperCase();
    const total = Number(d.total);
    // Cuenta dividida en partes iguales: una parte puede quedar con valor pero cantidad 0 (1 granizado entre 2).
    // Se reporta la fraccion que le corresponde (total / precio unitario, ej. 0.5), minimo 0.01.
    const cantidadLinea = Number(d.cantidad) || 0;
    const precioLista = Number(d.precioUnitario) || 0;
    const cantidad = cantidadLinea > 0
      ? cantidadLinea
      : Math.max(0.01, Math.round(((precioLista > 0 && Number.isFinite(total) ? total / precioLista : 1)) * 100) / 100);
    const iva = Number(d.iva) || 0;
    const tieneSnapshotImportes = Number.isFinite(total) && Number.isFinite(Number(d.iva)) && cantidad > 0;
    const baseLinea = total - iva;
    // La tarifa sale de lo que realmente se cobro en caja (iva/base guardados en la linea), para que el total
    // que calcula Factus coincida con los pagos aunque el producto tenga el impuesto desalineado en el maestro.
    const porcentajeCobrado = tieneSnapshotImportes && baseLinea > 0 ? Math.round(iva / baseLinea * 100) : null;
    const porcentaje = porcentajeCobrado ?? (d.producto
      ? Number(impuesto?.porcentaje ?? d.producto.iva ?? 0)
      : 0);
    // Factus recalcula base x (1 + tarifa): la base sale del total cobrado y no del IVA redondeado a pesos de la caja,
    // asi 18.000 con 8% va como 16.666,67 (=> 18.000,00) y no como 16.667 (=> 18.000,36).
    const precioBase = tieneSnapshotImportes
      ? total / (1 + porcentaje / 100) / cantidad
      : Number(d.precioUnitario) || 0;
    const impuestoCoincide = impuesto && Number(impuesto.porcentaje) === porcentaje;
    const codigo = impuestoCoincide
      ? impuesto.codigoDIAN || (tipo === 'INC' ? '04' : '01')
      : porcentaje === 8 ? '04' : '01'; // 8% en restaurantes es impoconsumo (INC)
    return {
      code_reference: d.productoCodigo || d.producto?.codigo || String(d.productoId || ''),
      name: d.productoNombre || d.producto?.nombre || 'Producto',
      quantity: cantidad.toFixed(2),
      discount_rate: '0.00',
      price: precioBase.toFixed(2),
      unit_measure_code: '94', // Unidad (generico; UnidadMedida local no trae codigo DIAN)
      standard_code: '1',
      taxes: [
        {
          code: codigo,
          rate: porcentaje.toFixed(2),
          is_excluded: !(porcentaje > 0),
        },
      ],
    };
  });
}

// Total que calcula Factus con los items enviados: por linea, la base (precio x cantidad) y el impuesto de la base
// SIN redondear se llevan a centavos por separado (toFixed: un 4166,665 binario baja a 4166,66, igual que Factus).
export function totalItemsFactus(items) {
  const centavos = (valor) => Math.round(Number(valor.toFixed(2)) * 100);
  return items.reduce((suma, item) => {
    const bruto = Number(item.price) * Number(item.quantity);
    const tarifa = item.taxes?.[0]?.is_excluded ? 0 : Number(item.taxes?.[0]?.rate) || 0;
    return suma + centavos(bruto) + centavos(bruto * tarifa / 100);
  }, 0) / 100;
}

// Los pagos deben sumar exactamente lo que Factus calcula. Diferencias de centavos por redondeo (hasta $1) se cargan
// al ultimo pago; una diferencia mayor es un error real y se deja para que Factus la rechace y se vea.
export function ajustarPagosAlTotal(pagos, total) {
  if (!pagos.length) return pagos;
  const suma = pagos.reduce((acumulado, pago) => acumulado + Math.round(Number(pago.amount) * 100), 0);
  const diferencia = Math.round(total * 100) - suma;
  if (diferencia === 0 || Math.abs(diferencia) > 100) return pagos;
  const ultimo = pagos[pagos.length - 1];
  return [...pagos.slice(0, -1), { ...ultimo, amount: ((Math.round(Number(ultimo.amount) * 100) + diferencia) / 100).toFixed(2) }];
}

export function mapearPagosFactus(factura, pagosFactura, formas) {
  const total = Number(factura.total) || 0;
  const propina = Math.max(0, Number(factura.propina) || 0);
  const totalConPropina = total + propina;
  if (factura.credito) {
    return [
      {
        payment_form: '2',
        payment_method_code: codigoPagoDian(factura.metodoPago, formas),
        amount: total.toFixed(2),
        ...(factura.vence ? { due_date: new Date(factura.vence).toISOString().slice(0, 10) } : {}),
      },
      ...(propina > 0 ? [{
        payment_form: '1',
        payment_method_code: codigoPagoDian('EFE', formas),
        amount: propina.toFixed(2),
      }] : []),
    ];
  }

  const pagosRegistrados = pagosFactura.filter((pago) => Number(pago.monto) > 0);
  if (!pagosRegistrados.length) {
    return [{
      payment_form: '1',
      payment_method_code: codigoPagoDian(factura.metodoPago, formas),
      amount: totalConPropina.toFixed(2),
    }];
  }

  const sumaPagos = pagosRegistrados.reduce((suma, pago) => suma + Number(pago.monto), 0);
  let asignado = 0;
  return pagosRegistrados.map((pago, indice) => {
    const monto = indice === pagosRegistrados.length - 1
      ? totalConPropina - asignado
      : Math.round(totalConPropina * Number(pago.monto) / sumaPagos * 100) / 100;
    asignado += monto;
    return {
      payment_form: '1',
      payment_method_code: codigoPagoDian(pago.formaPago, formas),
      amount: monto.toFixed(2),
    };
  });
}

// Envia un documento a Factus y deja el payload y la respuesta en LogIntegracion (sistema FACTUS), para poder
// revisar o compartir con soporte de Factus exactamente lo que se envio. El registro nunca bloquea la emision.
async function enviarYRegistrar(ruta, payload, tipo) {
  const registrar = async (estado, response, mensaje) => {
    try {
      await prisma.logIntegracion.create({
        data: {
          sistema: 'FACTUS',
          tipo: String(tipo).slice(0, 50),
          estado,
          request: JSON.stringify(payload, null, 2),
          response: response == null ? null : JSON.stringify(response, null, 2).slice(0, 20000),
          mensaje: mensaje == null ? null : String(mensaje).slice(0, 500),
        },
      });
    } catch (error) {
      console.error('Factus: no se pudo registrar el log', tipo, error.message);
    }
  };
  try {
    const respuesta = await factusFetch(ruta, { method: 'POST', body: payload });
    await registrar('OK', respuesta, 'Aceptado por Factus');
    return respuesta;
  } catch (error) {
    await registrar('ERROR', error.detalle ?? null, motivoRechazoFactus(error));
    throw error;
  }
}

// Emite (crea y valida) una factura en Factus a partir de la Factura local ya creada
// (con cliente y detalle.producto incluidos). Lanza si la llamada falla.
export async function crearFacturaFactus(factura) {
  const pagosFactura = await cargarPagosFactura(factura);
  const formas = await formasPagoFactura(factura, pagosFactura);
  // Codigo unico por factura: el consecutivo local puede repetirse (p. ej. si se reinicia), y Factus responde con la
  // factura que ya tenga ese reference_code (CUFE viejo). El id la hace unica y se conserva al reenviar la misma factura.
  const referenceCode = `${factura.prefijo || 'FEV'}${factura.numeroFactura}-${String(factura.id || '').replace(/-/g, '').slice(0, 8)}`;
  const items = mapearItemsFactus(factura.detalle || []);
  const paymentDetails = ajustarPagosAlTotal(mapearPagosFactus(factura, pagosFactura, formas), totalItemsFactus(items));
  let rangoId = Number(process.env.FACTUS_NUMBERING_RANGE_FACTURA) || undefined;
  const payload = {
    reference_code: referenceCode,
    numbering_range_id: rangoId,
    // El correo al cliente lo envia el POS con el PDF de nuestra tirilla (endpoint send-email), no el de Factus.
    send_email: false,
    payment_details: paymentDetails,
    customer: mapearClienteFactus(factura.cliente),
    items,
  };
  // Un envio a la vez: antes de cada factura se fija el consecutivo del rango en Factus con el numero del POS,
  // para que el numero DIAN sea el mismo (RM1C-150 -> RM1C150) aunque se envien en desorden o haya saltos.
  return enCola(async () => {
    const consecutivo = Number(factura.numeroFactura);
    if (!rangoId && !/sandbox/i.test(BASE_URL)) {
      throw new Error('Falta FACTUS_NUMBERING_RANGE_FACTURA en el servidor: sin el rango, Factus pondría su propio consecutivo y no el del POS.');
    }
    if (rangoId && Number.isInteger(consecutivo) && consecutivo > 0) {
      // Se usa el rango del mismo prefijo de la factura (ej. R43C): nunca se mueve el consecutivo de otra sede (RM1C).
      const prefijo = String(factura.prefijo || '').trim().toUpperCase();
      const prefijoDe = (r) => String(r?.prefix || '').trim().toUpperCase();
      const configurado = await rangoFactus(rangoId);
      if (prefijo && prefijoDe(configurado) && prefijoDe(configurado) !== prefijo) {
        const delPrefijo = (await rangosFactus()).find((r) => prefijoDe(r) === prefijo && /factura/i.test(r.document || ''));
        if (!delPrefijo) {
          throw new Error(`Factus no tiene un rango de factura con el prefijo ${factura.prefijo} (el configurado es ${prefijoDe(configurado)}). Carga la resolución ${factura.prefijo} en Factus y reintenta. No se envió.`);
        }
        rangoId = Number(delPrefijo.id);
        payload.numbering_range_id = rangoId;
      }
      await factusFetch(`/v2/numbering-ranges/${rangoId}/current`, { method: 'PATCH', body: { current: consecutivo } });
      // Se confirma que Factus quedo en el numero del POS; si no (otro equipo envio al tiempo o Factus no lo acepto),
      // no se envia: la factura queda pendiente en vez de salir con otro numero DIAN.
      const actualTexto = (await rangoFactus(rangoId))?.current;
      const actual = Number.isInteger(Number(actualTexto)) ? Number(actualTexto) : null;
      if (actual !== consecutivo) {
        throw new Error(`Factus no quedó en el consecutivo ${factura.prefijo || ''}${consecutivo} (está en ${actual ?? 'desconocido'}). No se envió para no saltar la numeración; reintente el envío.`);
      }
    }
    let respuesta;
    try {
      respuesta = await enviarYRegistrar('/v2/bills/validate', payload, `FACTURA:${referenceCode}`);
    } catch (error) {
      // Si la DIAN la rechazo, Factus la deja creada "sin validar" y bloquea los siguientes envios
      // ("Se encontró una factura pendiente por enviar a la DIAN"): se borra para poder corregir y reintentar.
      await factusFetch(`/v2/bills/destroy/reference/${encodeURIComponent(referenceCode)}`, { method: 'DELETE' }).catch(() => {});
      throw error;
    }
    const numeroDian = numeroConsecutivoDian(respuesta?.data?.bill?.number ?? respuesta?.data?.number);
    if (rangoId && numeroDian != null && numeroDian !== consecutivo) {
      await registrarLogFactus(`NUMERO_DIFERENTE:${referenceCode}`, 'ERROR', { esperado: consecutivo }, { numeroDian },
        `La DIAN numeró ${factura.prefijo || ''}${consecutivo} del POS como ${respuesta?.data?.bill?.number ?? respuesta?.data?.number}`);
    }
    return respuesta;
  });
}

// Rango de numeracion en Factus (prefix, current...).
async function rangosFactus(filtro = '') {
  const respuesta = await factusFetch(`/v2/numbering-ranges${filtro}`);
  return Array.isArray(respuesta?.data) ? respuesta.data : (respuesta?.data?.data || []);
}

async function rangoFactus(rangoId) {
  const lista = await rangosFactus(`?filter[id]=${encodeURIComponent(rangoId)}`);
  return lista.find((r) => Number(r.id) === Number(rangoId)) || null;
}

// "RM1C452" -> 452 (los digitos finales; el prefijo puede tener numeros).
export function numeroConsecutivoDian(numero) {
  const coincidencia = String(numero ?? '').match(/(\d+)$/);
  return coincidencia ? Number(coincidencia[1]) : null;
}

let colaEnvios = Promise.resolve();
function enCola(tarea) {
  const resultado = colaEnvios.then(tarea, tarea);
  colaEnvios = resultado.catch(() => {});
  return resultado;
}

// Envia al adquiriente la factura con NUESTRA representacion grafica (PDF en base64); Factus adjunta el XML
// (AttachedDocument) en el ZIP. Requiere que la factura se haya validado con send_email = false.
export async function enviarCorreoFacturaFactus(numero, email, pdfBase64) {
  const payload = { email, pdf_base_64_encoded: pdfBase64 };
  try {
    const respuesta = await factusFetch(`/v2/bills/${encodeURIComponent(numero)}/send-email`, { method: 'POST', body: payload });
    await registrarLogFactus(`CORREO:${numero}`, 'OK', { email }, respuesta, `Enviada a ${email}`);
    return respuesta;
  } catch (error) {
    await registrarLogFactus(`CORREO:${numero}`, 'ERROR', { email }, error.detalle ?? null, motivoRechazoFactus(error));
    throw error;
  }
}

async function registrarLogFactus(tipo, estado, request, response, mensaje) {
  try {
    await prisma.logIntegracion.create({
      data: {
        sistema: 'FACTUS',
        tipo: String(tipo).slice(0, 50),
        estado,
        request: JSON.stringify(request, null, 2),
        response: response == null ? null : JSON.stringify(response, null, 2).slice(0, 20000),
        mensaje: mensaje == null ? null : String(mensaje).slice(0, 500),
      },
    });
  } catch (error) {
    console.error('Factus: no se pudo registrar el log', tipo, error.message);
  }
}

// Firma digital (SignatureValue) del XML validado por la DIAN; Factus no la trae en el JSON de la factura.
export async function obtenerFirmaFactus(numero) {
  if (!numero) return null;
  const respuesta = await factusFetch(`/v2/bills/${encodeURIComponent(numero)}/download-xml`);
  const base64 = respuesta?.data?.xml_base_64_encoded;
  if (!base64) return null;
  const xml = Buffer.from(base64, 'base64').toString('utf8');
  const firma = xml.match(/<(?:ds:)?SignatureValue[^>]*>([\s\S]*?)<\/(?:ds:)?SignatureValue>/);
  return firma ? firma[1].replace(/\s+/g, '') : null;
}

// Emite una nota credito en Factus asociada a la factura ya reportada (factura.numeroFactus).
export async function crearNotaCreditoFactus({ nota, factura }) {
  const pagos = await cargarPagosFactura(factura);
  const referenceCode = `NC${nota.id.slice(0, 8)}`;
  const items = mapearItemsFactus(factura.detalle || []);
  const paymentDetails = ajustarPagosAlTotal(
    [{ payment_form: '1', payment_method_code: codigoPagoDian(factura.metodoPago, await formasPagoFactura(factura, pagos)), amount: Number(nota.total).toFixed(2) }],
    totalItemsFactus(items),
  );
  const payload = {
    reference_code: referenceCode,
    correction_concept_code: '2', // Anulacion de la factura (motivo generico)
    numbering_range_id: Number(process.env.FACTUS_NUMBERING_RANGE_NOTA_CREDITO) || undefined,
    bill_number: factura.numeroFactus,
    observation: nota.motivo || undefined,
    payment_details: paymentDetails,
    customer: mapearClienteFactus(factura.cliente),
    items,
  };
  return enviarYRegistrar('/v2/credit-notes/validate', payload, `NOTA_CREDITO:${referenceCode}`);
}

// Nota credito electronica de una devolucion: referencia la factura ya validada (bill_number) y lleva solo lo devuelto.
// `lineas` son las del detalle de la factura con cantidad, total e iva de lo devuelto. Devolucion total = anulacion (2).
export async function crearNotaCreditoDevolucionFactus({ devolucion, factura, lineas }) {
  const referenceCode = `${devolucion.prefijo || 'NC'}${devolucion.numero}-${String(devolucion.id || '').replace(/-/g, '').slice(0, 8)}`;
  const items = mapearItemsFactus(lineas);
  const formas = await prisma.formaPago.findMany({ where: { id: String(devolucion.formaPago || '') }, select: { id: true, formaPagoDian: true } });
  const totalFactura = Number(factura.total) + (Number(factura.propina) || 0);
  const esTotal = Math.abs(Number(devolucion.total) - totalFactura) < 1;
  const payload = {
    reference_code: referenceCode,
    correction_concept_code: esTotal ? '2' : '1',
    customization_id: '20',
    bill_number: factura.numeroFactus,
    numbering_range_id: Number(process.env.FACTUS_NUMBERING_RANGE_NOTA_CREDITO) || undefined,
    observation: String(devolucion.motivo || '').slice(0, 500) || undefined,
    send_email: false,
    payment_details: ajustarPagosAlTotal(
      [{ payment_form: '1', payment_method_code: codigoPagoDian(devolucion.formaPago, formas), amount: Number(devolucion.total).toFixed(2) }],
      totalItemsFactus(items),
    ),
    customer: mapearClienteFactus(factura.cliente),
    items,
  };
  return enCola(async () => {
    try {
      return await enviarYRegistrar('/v2/credit-notes/validate', payload, `NOTA_CREDITO:${referenceCode}`);
    } catch (error) {
      // Una nota rechazada queda "sin validar" en Factus y bloquea las siguientes: se borra para poder reintentar.
      await factusFetch(`/v2/credit-notes/reference/${encodeURIComponent(referenceCode)}`, { method: 'DELETE' }).catch(() => {});
      throw error;
    }
  });
}

