import { useEffect, useRef, useState } from 'react';
import ExcelJS from 'exceljs';
import { useLocation, useNavigate } from 'react-router-dom';
import { api, money } from '../api.js';
import { soloDigitos } from '../documento.js';
import ClienteFormModal from '../components/ClienteFormModal.jsx';
import { imprimirCortesia } from './Cortesias.jsx';
import { htmlAPdfBase64 } from '../pdfRecibo.js';
import { categoriasOrdenadas } from '../categoriasMenu.js';
import { agotado, etiquetaStock } from '../stockVenta.js';
import { Icon } from '../icons.jsx';
import { Logo, overlayCierre, Modal, Button } from '../components/ui/index.jsx';
import { useAuth, useToast } from '../App.jsx';
import CierreCajaModal from '../components/CierreCajaModal.jsx';
import CorregirPagosModal from '../components/CorregirPagosModal.jsx';
import { RecogidaCaja, IndicadorRecogida, useRecogidaCaja } from '../components/RecogidaParcialModal.jsx';
import { formatoDe, estiloPagina, abrirVentanaVacia, escribirEImprimir, registrarEmpresa, logoImpresion, logoSubido } from '../print.js';
import ImpresoraEquipo from '../components/ImpresoraEquipo.jsx';
import { tipoDocumentoListo } from '../tipoDocumentoListo.js';
import { diaColombia } from '../fechaComercial.js';
import PagosMultiples from '../components/PagosMultiples.jsx';
import { etiquetaPagos, resumirPagos, formasPagoActivas, esPagoEfectivo } from '../pagosMultiples.js';
import { calcularPropinaSugerida, calcularTotalesPedido } from '../totalesPedido.js';
import { PanelBascula, useBascula } from '../components/Bascula.jsx';
import { cantidadDesdePeso, esProductoPesable, kilosYUnidades } from '../bascula.js';
import { valorBrutoLinea } from '../promocionesMotor.js';
import { MARCA, EMISOR_VENTA_LOCAL, CONTACTO_POR_DEFECTO, contactoSede, nitConDv } from '../marca.js';
import { itemsConPromocion, lineaConPromocion, promocionesVigentes, totalDescuentos } from '../promociones.js';
import { registrarPrefactura } from '../prefacturas.js';
import { codigoDianImpuesto, discriminarImpuestos } from '../impuestosFactura.js';
import { numeroInternoDistinto, numeroOficialFactura } from '../numeroOficial.js';


// Número de la factura: prefijo + consecutivo DIAN, o el ID corto si aún no tiene numeración (sin guion: Excel/Siesa).
function numeroDian(f) {
  if (f?.numeroFactura) return `${f.prefijo || ''}${f.numeroFactura}`;
  return `#${String(f?.id || '').slice(0, 8)}`;
}
// Quien vendio: la mesera que tomo el pedido; en factura directa (sin pedido de mesa), el usuario que facturo.
const vendedorFactura = (f) => f?.pedido?.mesera?.nombre || f?.usuario?.nombre || '';
const nombreCliente = (f) => String(f?.nombreCliente || f?.cliente?.nombre || f?.pedido?.cliente || 'CONSUMIDOR FINAL').toUpperCase();
const documentoCliente = (f) => f?.numeroDocumentoCliente || f?.cliente?.numeroDocumento || f?.cliente?.documento || '222222222222';

// Como se muestra en pantalla y en la tirilla: RM1C-145. Si la DIAN la acepto con otro consecutivo, manda el de Factus.
function numeroVisible(f) {
  if (f?.numeroFactura && !f.notaCredito) return numeroOficialFactura(f);
  if (f?.numeroFactura) return f.prefijo ? `${f.prefijo}-${f.numeroFactura}` : String(f.numeroFactura);
  return numeroDian(f);
}

// Factura "aceptada" solo en el ambiente de pruebas de Factus (numero SETP / enlace sandbox): se puede enviar a la DIAN real.
export const aceptadaEnPruebas = (f) => f?.estadoDIAN === 'ACEPTADA'
  && (/^SETP/i.test(String(f.numeroFactus || '')) || /sandbox/i.test(String(f.pdfPath || '')));

// Codigo -> nombre de las formas de pago (para imprimir "EFE - EFECTIVO"); se consulta una vez por sesion.
let cacheNombresPago = null;
async function nombresFormasPago() {
  if (cacheNombresPago) return cacheNombresPago;
  try {
    const formas = await api.get('/formas-pago');
    cacheNombresPago = new Map((formas || []).map((forma) => [String(forma.id || '').toUpperCase(), forma.formaPago || '']));
    return cacheNombresPago;
  } catch {
    return new Map();
  }
}

// Datos del emisor (empresa) para el encabezado del recibo; se llenan al cargar la vista.
let empresaRecibo = null;
// Tipo de documento FACTURA activo (parametrizado en Parámetros > Tipos de documentos); da el Número de resolución del bloque legal.
let tipoFacturaRecibo = null;
const esc = (s) => String(s ?? '').replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c]));
// <img> del logo de impresión, o nada si la edición no tiene logo y no se subió uno.
const imgLogo = async () => {
  const logo = await logoImpresion();
  return logo ? `<img class="logo" src="${logo}" alt="Logo">` : '';
};

// Propina sugerida: 10% del total (editable por el cajero/cliente).
export const sugPropina = calcularPropinaSugerida;
const CENTROS_VACIOS = [];
const centroPreferidoFacturas = (centros) => centros.find((centro) =>
  `${centro.nombre || ''} ${centro.descripcion || ''}`.toUpperCase().includes('VITRINA')) || centros[0];

// Permite a otras pantallas (ej. Cotizaciones/Factura de venta) compartir los datos
// del emisor y del Tipo de documento activo para poder imprimir el mismo ticket legal.
export function configurarRecibo(empresa, tipoDoc) {
  empresaRecibo = empresa;
  tipoFacturaRecibo = tipoDoc;
  registrarEmpresa(empresa);
}

// Imprime el recibo como ticket con la misma estructura, más estética. `campoFormato` permite
// que otra pantalla (ej. Cotizaciones/Factura de venta) use su propio formato configurado.
export async function imprimirRecibo(f, efectivo, campoFormato = 'formatoFactura', ventana = abrirVentanaVacia()) {
  if (!f) return;
  escribirEImprimir(ventana, await construirRecibo(f, efectivo, campoFormato));
}

// Envia al correo del cliente el PDF de NUESTRA tirilla (Factus no envia su representacion grafica).
export async function enviarFacturaCorreo(f, { email } = {}) {
  const html = await construirRecibo(f, null, 'formatoFactura');
  const pdfBase64 = await htmlAPdfBase64(html);
  return api.post(`/facturas/${f.id}/enviar-correo`, { pdfBase64, ...(email && { email }) });
}

// Vista previa de la tirilla desde otras pantallas (ej. reportes): carga los datos del emisor si faltan.
export async function htmlReciboVistaPrevia(f) {
  if (!empresaRecibo) {
    const empresa = await api.get('/empresa').catch(() => null);
    configurarRecibo(empresa, tipoFacturaRecibo);
  }
  return construirRecibo(f, null, f.estadoDIAN === 'NO_APLICA' ? 'formatoFacturaVenta' : 'formatoFactura');
}

// Devolucion con el formato de la factura electronica: es la nota credito que la referencia (datos de GET /devoluciones/:id/recibo).
export async function htmlNotaCreditoDevolucion(rec) {
  if (!empresaRecibo) {
    const empresa = await api.get('/empresa').catch(() => null);
    configurarRecibo(empresa, tipoFacturaRecibo);
  }
  const factura = rec.factura || null;
  const electronica = Boolean(factura) && factura.estadoDIAN !== 'NO_APLICA' && rec.estadoDIAN !== 'NO_APLICA';
  const impuesto = (rec.detalle || []).reduce((suma, linea) => suma + (Number(linea.iva) || 0), 0);
  const f = {
    id: rec.id,
    createdAt: rec.createdAt,
    prefijo: rec.prefijo,
    numeroFactura: rec.numero,
    estadoDIAN: electronica ? rec.estadoDIAN || 'PENDIENTE' : 'NO_APLICA',
    cufe: rec.cude || '',
    fechaAceptacion: rec.fechaAceptacion || '',
    firmaDigital: '',
    cliente: factura?.cliente || { nombre: rec.nombreCliente, numeroDocumento: rec.numeroDocumentoCliente },
    compania: factura?.compania || null,
    apertura: factura?.apertura || null,
    usuario: { nombre: rec.usuarioNombre || '' },
    metodoPago: rec.formaPago,
    detalle: rec.detalle || [],
    subtotal: Number(rec.total) - impuesto,
    total: Number(rec.total),
    notaCredito: {
      factura: factura ? numeroOficialFactura(factura) : `${rec.facturaPrefijo ? `${rec.facturaPrefijo}-` : ''}${rec.facturaNumero}`,
      fechaFactura: factura?.createdAt || null,
      cufeFactura: factura?.cufe || '',
      concepto: factura && Math.abs(Number(rec.total) - Number(factura.total) - (Number(factura.propina) || 0)) < 1
        ? '2 - ANULACIÓN DE FACTURA ELECTRÓNICA'
        : '1 - DEVOLUCIÓN PARCIAL DE LOS BIENES',
      motivo: rec.motivo || '',
    },
  };
  return construirRecibo(f, null, electronica ? 'formatoFactura' : 'formatoFacturaVenta');
}

// HTML de la tirilla de la factura (impresion y PDF para el correo).
async function construirRecibo(f, efectivo, campoFormato = 'formatoFactura') {
  const dt = new Date(f.createdAt);
  const fechaDia = dt.toLocaleDateString('es-CO');
  const horaDia = dt.toLocaleTimeString('es-CO');
  // Condición de pago: crédito con plazo o contado.
  const condPago = f.credito
    ? `CRÉDITO ${f.creditoDias || f.cliente?.creditoDias || ''} DÍAS`.trim()
    : 'CONTADO';
  const cli = f.cliente || null;
  const nombreCli = (cli?.nombre || f.pedido?.cliente || 'CONSUMIDOR FINAL').toUpperCase();
  const docCli = cli?.numeroDocumento || cli?.documento || '222222222222';
  // Bloque legal de autorizacion DIAN: el tipo de documento con que se emitio la factura (o el FACTURA activo).
  const tipoDoc = (f.estadoDIAN !== 'NO_APLICA' && f.tipoDocumento?.nroResolucion ? f.tipoDocumento : tipoFacturaRecibo) || {};
  // Las fechas de resolución son días calendario guardados a medianoche UTC: se leen en UTC para no restar un día en Colombia.
  const diaUtc = (v) => { if (!v) return null; const d = new Date(v); return isNaN(d) ? null : { a: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate() }; };
  const fFecha = (v) => { const x = diaUtc(v); return x ? `${x.a}/${String(x.m).padStart(2, '0')}/${String(x.d).padStart(2, '0')}` : ''; };
  const mesesVig = (a, b) => { const x = diaUtc(a), y = diaUtc(b); if (!x || !y) return ''; const m = (y.a - x.a) * 12 + (y.m - x.m); return m > 0 ? `${m} MESES` : ''; };
  const preF = tipoDoc.prefijo || '';
  const auth = {
    numero: tipoDoc.nroResolucion || '',
    estado: 'AUTORIZADA',
    rangoDesde: tipoDoc.consInicial != null ? `${preF}${preF ? '-' : ''}${tipoDoc.consInicial}` : '',
    rangoHasta: tipoDoc.consFinal != null ? `${preF}${preF ? '-' : ''}${tipoDoc.consFinal}` : '',
    vigDesde: fFecha(tipoDoc.fechaResolucion),
    vigHasta: fFecha(tipoDoc.fechaResolucionVcto),
    vigMeses: mesesVig(tipoDoc.fechaResolucion, tipoDoc.fechaResolucionVcto),
    elaboradoPor: (f.usuario?.nombre || '').toUpperCase(),
    software: MARCA.software,
    fabricante: empresaRecibo?.razonSocial || '',
    fabricanteNit: empresaRecibo?.nit || '',
    proveedor: 'FACTUS S.A.S',
    proveedorNit: '901724254-1',
  };
  // CUFE, fecha de aceptacion y firma digital los entrega el proveedor tecnologico al conectar. Sin integracion quedan en blanco.
  // Si la factura no es electronica (Factura de venta, estadoDIAN='NO_APLICA') no debe mostrarse nada de CUFE/QR/bloque legal DIAN.
  const esElectronica = f.estadoDIAN !== 'NO_APLICA';
  const nc = f.notaCredito || null;
  if (!nc && esElectronica && f.id && f.numeroFactus && (!f.fechaAceptacion || !f.firmaDigital)) {
    try {
      const validacion = await api.post(`/facturas/${f.id}/validacion-dian`, {});
      f = { ...f, fechaAceptacion: validacion?.fechaAceptacion || f.fechaAceptacion, firmaDigital: validacion?.firmaDigital || f.firmaDigital };
    } catch { /* sin conexion con Factus: se imprime sin esos datos */ }
  }
  // El emisor es la compañía del tipo de documento con que se facturó (la del centro del usuario).
  const compania = f.compania || null;
  const nombreEmisor = compania?.razonSocial || (esElectronica || !EMISOR_VENTA_LOCAL
    ? empresaRecibo?.nombreComercial || empresaRecibo?.razonSocial || MARCA.nombre
    : EMISOR_VENTA_LOCAL.nombre);
  const nitEmisor = compania?.nit || (esElectronica || !EMISOR_VENTA_LOCAL ? empresaRecibo?.nit || '' : EMISOR_VENTA_LOCAL.nit);
  // Nombre grande de la factura (ej. ASADOS SANTACRUZ MALAMBO S.A.S); la razon social va debajo.
  // El local de Muelle del Rio es otro contribuyente: conserva su propio encabezado.
  const esLocalMuelle = Boolean(EMISOR_VENTA_LOCAL) && (!compania || String(compania.nit || '').startsWith(EMISOR_VENTA_LOCAL.nit));
  const encabezadoPropio = !esElectronica && esLocalMuelle;
  const contacto = contactoSede(f.centroOperacionCodigo);
  const tituloEmisor = !encabezadoPropio && contacto.nombreComercial ? contacto.nombreComercial : nombreEmisor;
  const lineaSub = (texto, prefijo = '') => (texto ? `<div class="sub">${prefijo}${esc(texto)}</div>` : '');
  // La factura de venta (no electrónica) solo lleva logo si se subió uno en Empresa.
  const logo = esElectronica ? await logoImpresion() : await logoSubido();
  const cufe = f.cufe || '';
  const fechaAceptacion = f.fechaAceptacion || '';
  const firmaDigital = f.firmaDigital || '';
  // QR de verificacion DIAN a partir del CUFE (dominio de habilitacion o produccion segun el ambiente configurado).
  const qrUrl = esElectronica && cufe
    ? `https://${empresaRecibo?.ambienteDIAN === 'PRODUCCION' ? 'catalogo-vpfe' : 'catalogo-vpfe-hab'}.dian.gov.co/document/searchqr?documentkey=${cufe}`
    : '';
  const qrImg = qrUrl
    ? `<img src="https://api.qrserver.com/v1/create-qr-code/?size=140x140&data=${encodeURIComponent(qrUrl)}" width="120" height="120" alt="QR CUFE" />`
    : '';
  const filas = (f.detalle?.length
    ? f.detalle.map((linea) => ({
        referencia: linea.productoCodigo || linea.producto?.codigo || '',
        cantidad: linea.cantidad,
        unidad: linea.unidad || linea.producto?.unidad?.abreviatura || 'U',
        nombre: linea.productoNombre || linea.producto?.nombre || '',
        // El total de la linea ya es neto: se muestra el valor normal y debajo la promocion que lo rebajo.
        total: (linea.total ?? Number(linea.precioUnitario || 0) * Number(linea.cantidad || 0)) + (Number(linea.descuento) || 0),
        descuento: Number(linea.descuento) || 0,
        promocion: linea.promocion,
        esPropina: !linea.productoId && String(linea.productoNombre || '').trim().toUpperCase() === 'PROPINA',
      }))
    : (f.pedido?.items || []).map((item) => ({
        referencia: item.producto?.codigo || '',
        cantidad: item.cantidad,
        unidad: item.producto?.unidad?.abreviatura || 'U',
        nombre: item.producto?.nombre || '',
        total: item.precioUnit * item.cantidad,
      })));
  // Numero de linea, cantidad con su unidad de medida y total de lineas (literal f) art. 617 E.T.).
  const totalLineas = filas.length;
  // Kilos (productos por peso, convertidos a kg) y unidades vendidas, debajo del TOTAL.
  const { kilos: totalKilos, unidades: totalUnidades } = kilosYUnidades(filas);
  const formatoCantidad = (valor, minimo = 0) => Number(valor || 0).toLocaleString('es-CO', { minimumFractionDigits: minimo, maximumFractionDigits: 3 });
  const filasHtml = filas
    .map((linea, indice) => {
      const nombre = esc(String(linea.nombre).toUpperCase());
      const promo = linea.descuento > 0
        ? `<tr class="promo"><td></td><td class="n" colspan="2">PROMO ${esc(String(linea.promocion || '').toUpperCase())}</td><td class="p">-${money(linea.descuento)}</td></tr>`
        : '';
      const cantidad = `${Number(linea.cantidad || 0).toLocaleString('es-CO', { maximumFractionDigits: 3 })} ${esc(linea.unidad)}`;
      const numero = `${indice + 1}. `;
      return `<tr><td class="r">${esc(String(linea.referencia))}</td><td class="n">${numero}${nombre}</td><td class="c">${cantidad}</td><td class="p">${money(linea.total)}</td></tr>${promo}`;
    })
    .join('');
  // Impuestos discriminados por tipo y tarifa (literal c) art. 617 E.T.).
  // Electronica (art. 11 Res. 165/2023) y factura de venta (literal c) art. 617 E.T.): IVA/INC discriminado por tarifa.
  const impuestos = f.detalle?.length ? discriminarImpuestos(f.detalle) : [];
  const impuestosHtml = impuestos.length
    ? `<div class="tit-imp">IMPUESTOS</div>
       <table class="imp"><thead><tr><th>Tipo</th><th class="p">Base</th><th class="p">Valor</th></tr></thead><tbody>
       ${impuestos.map((i) => `<tr><td>${esc(i.tarifa > 0 ? `${i.tipo} ${i.tarifa}%` : i.tipo)}</td><td class="p">${money(i.base)}</td><td class="p">${money(i.valor)}</td></tr>`).join('')}
       </tbody></table>`
    : '';
  // Informacion tributaria (debajo de kilos/unidades): codigo DIAN del tributo, tarifa, base e impuesto.
  const gravados = impuestos.filter((i) => i.tarifa > 0);
  const infoTributariaHtml = gravados.length
    ? `<div class="tit-imp">INFORMACIÓN TRIBUTARIA</div>
       <table class="imp"><thead><tr><th>ID</th><th class="p">% IMP</th><th class="p">BASE</th><th class="p">IMP</th></tr></thead><tbody>
       ${gravados.map((i) => `<tr><td>${esc(codigoDianImpuesto(i.tipo) || i.tipo)}</td><td class="p">${i.tarifa}</td><td class="p">${money(i.base)}</td><td class="p">${money(i.valor)}</td></tr>`).join('')}
       </tbody></table>`
    : '';
  // Calidad de retenedor de IVA (literal i) art. 617 E.T.). La del local de Muelle del Rio (otro NIT) no es la de Empresa.
  const calidadTributaria = esLocalMuelle && !esElectronica
    ? (EMISOR_VENTA_LOCAL?.calidadTributaria || '')
    : (empresaRecibo?.calidadTributaria || CONTACTO_POR_DEFECTO.calidadTributaria || '');
  // Software propio (Santacruz): "Software propio <nombre>" y debajo el NIT de quien lo desarrolla.
  const softwareHtml = MARCA.softwarePropioNit
    ? `<div>Software propio ${esc(auth.software)}</div><div>NIT: ${esc(MARCA.softwarePropioNit)}</div>`
    : `<div>Software ${esc(auth.software)}</div>
        ${auth.fabricante ? `<div>Fabricante del Software</div><div>${esc(auth.fabricante)}</div>` : ''}
        ${auth.fabricanteNit ? `<div>NIT: ${esc(auth.fabricanteNit)}</div>` : ''}`;
  // Literal h) art. 617: nombre y NIT de quien imprime la factura (sistema por computador).
  const impresorHtml = !esElectronica && (auth.fabricante || auth.software)
    ? `<hr class="hr" /><div class="legal"><div class="legal-c">
        <div>Factura impresa por computador</div>
        ${MARCA.softwarePropioNit ? softwareHtml : `
        ${auth.software ? `<div>Software ${esc(auth.software)}</div>` : ''}
        ${auth.fabricante ? `<div>Impresor: ${esc(auth.fabricante)}${auth.fabricanteNit ? ` · NIT ${esc(auth.fabricanteNit)}` : ''}</div>` : ''}`}
      </div></div>`
    : '';
  const esDomicilio = f.pedido?.tipo === 'DOMICILIO';
  const propinaEnDetalle = (f.detalle || []).some((linea) => !linea.productoId
    && String(linea.productoNombre || '').trim().toUpperCase() === 'PROPINA');

  // Medios de pago con su nombre completo (ej. "EFE - EFECTIVO", "DTF - DATAFONOS TD-TC").
  const nombresPago = await nombresFormasPago();
  const nombrePago = (codigo) => {
    const limpio = String(codigo || '').trim();
    const nombre = nombresPago.get(limpio.toUpperCase());
    return nombre && nombre.toUpperCase() !== limpio.toUpperCase() ? `${limpio} - ${nombre}` : limpio;
  };
  // Forma(s) de pago: solo si es pago mixto se muestra el detalle por linea; la forma de pago simple ya va bajo el TOTAL.
  const pagoHtml = (f.metodoPago || '').includes(' + ')
    ? f.metodoPago.split(' + ').map((part) => {
        const i = part.indexOf('$');
        const label = nombrePago((i >= 0 ? part.slice(0, i) : part).trim());
        const amount = i >= 0 ? part.slice(i).trim() : '';
        return `<div class="tot"><span>${esc(label)}</span><span>${amount}</span></div>`;
      }).join('')
    : '';

  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${nc ? 'Nota crédito' : 'Factura'} ${numeroVisible(f)}</title>
  <style>
    ${estiloPagina(await formatoDe(campoFormato))}
    /* Factura: letra monoespaciada en negrita (estilo ticket de almacen de cadena), nitida en papel termico */
    body { font-family: Consolas, 'Lucida Console', 'Courier New', monospace; font-weight: 700; color: #000; font-size: 12px; padding: 3mm 4mm; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    .logo { display: block; width: 28mm; max-width: 55%; margin: 0 auto 2px; }
    .marca { text-align: center; font-size: 20px; font-weight: 900; letter-spacing: 2px; margin-top: 0; }
    .marca.venta { font-size: 14px; letter-spacing: 0; overflow-wrap: anywhere; }
    .sub { text-align: center; font-size: 10px; color: #000; margin-bottom: 2px; }
    .sub.nombre-com { font-size: 12px; font-weight: 900; }
    .hr { border: 0; border-top: 1px dashed #000; margin: 6px 0; }
    .meta { font-size: 11px; text-align: center; line-height: 1.4; }
    .meta b { font-weight: 700; }
    .info { font-size: 11px; text-align: left; line-height: 1.45; }
    .info div { margin: 1px 0; }
    .info b { font-weight: 700; }
    .doc { text-align: left; font-weight: 800; font-size: 11px; letter-spacing: .5px; margin: 4px 0; }
    .legal { font-size: 8px; text-align: left; line-height: 1.35; margin-top: 4px; word-break: break-all; }
    .legal .legal-tit { text-align: center; font-weight: 800; font-size: 9px; margin-bottom: 2px; }
    .legal div { margin: 1px 0; }
    .legal .legal-c { text-align: center; margin: 6px 0; }
    .legal .legal-b { text-align: left; margin-top: 3px; }
    .legal .legal-qr { text-align: center; margin: 6px 0; }
    .fpago { font-weight: 700; margin-bottom: 2px; }
    table { width: 100%; border-collapse: collapse; margin-top: 4px; }
    thead th { font-size: 9px; text-transform: uppercase; letter-spacing: .5px; color: #000; text-align: left; border-bottom: 1px dashed #000; padding-bottom: 2px; }
    thead th.p { text-align: right; }
    thead th.c { text-align: center; }
    td { padding: 3px 0; vertical-align: top; font-size: 12px; }
    td.r { width: 1%; white-space: nowrap; padding-right: 4px; font-size: 10px; }
    td.c { width: 1%; white-space: nowrap; text-align: center; padding: 3px 4px; }
    td.n { text-transform: uppercase; line-height: 1.15; }
    td.p { text-align: right; white-space: nowrap; font-weight: 700; }
    .tot { display: flex; justify-content: space-between; font-size: 12px; padding: 2px 0; }
    .tot.grand { font-weight: 900; font-size: 16px; border-top: 1px dashed #000; margin-top: 4px; padding-top: 6px; }
    .pie { text-align: center; margin-top: 10px; font-size: 10px; color: #000; }
    .pie .big { font-size: 12px; font-weight: 700; color: #000; }
    .calidad { text-align: center; font-size: 9px; margin: 2px 0; line-height: 1.3; }
    .tit-imp { font-size: 9px; font-weight: 800; margin-top: 4px; }
    table.imp td { font-size: 10px; padding: 1px 0; }
    .mini-l { font-size: 10px; }
  </style></head><body>
    ${logo ? `<img class="logo" src="${logo}" alt="Logo">` : ''}
    <div class="marca${encabezadoPropio ? ' venta' : ''}">${esc(nombreEmisor)}</div>
    ${tituloEmisor !== nombreEmisor ? `<div class="sub nombre-com">${esc(tituloEmisor)}</div>` : ''}
    ${nitEmisor ? `<div class="sub">NIT ${esc(nitConDv(nitEmisor))}</div>` : ''}
    ${calidadTributaria ? `<div class="sub">${esc(calidadTributaria.toUpperCase())}</div>` : ''}
    ${encabezadoPropio ? EMISOR_VENTA_LOCAL.lineas.map((linea) => lineaSub(linea)).join('') : `
      ${lineaSub(empresaRecibo?.direccion || contacto.direccion)}
      ${lineaSub(empresaRecibo?.ciudad || contacto.ciudad)}
      ${lineaSub(empresaRecibo?.telefono || contacto.telefono, 'Cel ')}
    `}
    <hr class="hr" />
    <div class="info">
      <div><b>Caja:</b> ${esc(f.apertura?.caja?.nombre || '1')}</div>
      <div><b>Cajero:</b> ${esc((f.usuario?.nombre || '').toUpperCase())}</div>
      <div><b>${esElectronica ? 'Fecha y hora de generación' : 'Fecha'}:</b> ${fechaDia} ${esElectronica ? '' : '&nbsp; <b>Hora:</b> '}${horaDia}</div>
    </div>
    <div class="doc">${nc
      ? `${esElectronica ? 'NOTA CRÉDITO ELECTRÓNICA' : 'NOTA CRÉDITO'} ${esc(numeroVisible(f))}`
      : `${esElectronica ? 'FACTURA ELECTRÓNICA DE VENTA' : 'FACTURA DE VENTA'} ${esc(numeroVisible(f))}`}</div>
    ${!nc && numeroInternoDistinto(f) ? `<div class="info"><div>Consecutivo interno POS: ${esc(numeroInternoDistinto(f))}</div></div>` : ''}
    ${f.estadoDIAN === 'PRUEBA' ? '<div class="doc">*** FACTURA DE PRUEBA · SIN VALIDEZ · NO ENVIADA A LA DIAN ***</div>' : ''}
    ${nc && esElectronica && f.estadoDIAN !== 'ACEPTADA' ? '<div class="doc">*** PENDIENTE DE VALIDACIÓN DIAN ***</div>' : ''}
    ${nc ? `<div class="info">
      <div><b>Factura que afecta:</b> ${esc(nc.factura)}${nc.fechaFactura ? ` · ${esc(new Date(nc.fechaFactura).toLocaleDateString('es-CO'))}` : ''}</div>
      ${nc.cufeFactura ? `<div class="legal" style="margin:0"><b>CUFE factura:</b> ${esc(nc.cufeFactura)}</div>` : ''}
      <div><b>Concepto:</b> ${esc(nc.concepto)}</div>
      <div><b>Motivo:</b> ${esc(String(nc.motivo).toUpperCase())}</div>
    </div>` : ''}
    <div class="info">
      ${nc ? '' : `<div><b>Vendedor:</b> ${esc(vendedorFactura(f).toUpperCase())}</div>`}
      <div><b>Condición de Pago:</b> ${esc(condPago)}</div>
      <div><b>Cliente:</b> ${esc(nombreCli)}</div>
      <div><b>Nit/C.C.:</b> ${esc(docCli)}</div>
      ${esDomicilio && f.pedido?.direccionEntrega
        ? `<div><b>Dirección de entrega:</b> ${esc(`${f.pedido.direccionEntrega}${f.pedido.barrioEntrega ? `, ${f.pedido.barrioEntrega}` : ''}`.toUpperCase())}</div>`
        : cli?.direccion ? `<div><b>${esDomicilio ? 'Dirección de entrega' : 'Dirección'}:</b> ${esc(cli.direccion.toUpperCase())}</div>` : ''}
      ${cli?.telefono ? `<div><b>Teléfono:</b> ${esc(cli.telefono)}</div>` : ''}
      ${cli?.email ? `<div><b>Correo:</b> ${esc(cli.email)}</div>` : ''}
    </div>
    <hr class="hr" />
    <table>
      <thead><tr><th class="r">Ref</th><th class="n">Producto</th><th class="c">Cant</th><th class="p">Valor</th></tr></thead>
      <tbody>${filasHtml}</tbody>
    </table>
    <div class="mini-l">Total líneas: ${totalLineas}</div>
    <hr class="hr" />
    <div class="tot"><span>Subtotal</span><span>${money(f.subtotal)}</span></div>
    ${impuestosHtml || `<div class="tot"><span>Impuesto (${f.impuestoPct}%)</span><span>${money(f.impuesto)}</span></div>`}
    <div class="tot grand"><span>${nc ? 'TOTAL DEVUELTO' : 'TOTAL'}</span><span>${money(f.total)}</span></div>
    <div class="tot"><span>Kilos: ${formatoCantidad(totalKilos, 2)}</span><span>Unidades: ${formatoCantidad(totalUnidades)}</span></div>
    ${infoTributariaHtml}
    <hr class="hr" />
    <div class="tot fpago"><span>Forma de pago:</span><span>${esc(condPago)}</span></div>
    ${(!f.credito && f.metodoPago && !f.metodoPago.includes(' + '))
      ? `<div class="tot"><span>Medio de pago:</span><span>${esc(nombrePago(f.metodoPago))}</span></div>`
      : ''}
    ${f.propina
      ? `${propinaEnDetalle ? '' : `<div class="tot"><span>Propina</span><span>${money(f.propina)}</span></div>`}
         <div class="tot grand"><span>TOTAL A PAGAR</span><span>${money(f.total + f.propina)}</span></div>`
      : ''}
    ${((f.notasCredito?.length || f.notasDebito?.length || f.retenciones?.length)
      ? `<hr class="hr" />` +
        (f.notasCredito || []).map((n) => `<div class="tot"><span>${esc(n.numeroNota || 'NC')}${n.estadoDIAN ? ` · ${esc(n.estadoDIAN)}` : ''}</span><span>-${money(n.total || 0)}</span></div>`).join('') +
        (f.notasDebito || []).map((n) => `<div class="tot"><span>${esc(n.numeroNota || 'ND')}${n.estadoDIAN ? ` · ${esc(n.estadoDIAN)}` : ''}</span><span>+${money(n.total || 0)}</span></div>`).join('') +
        (f.retenciones || []).map((r) => `<div class="tot"><span>${esc(r.tipo || 'RET')}${r.porcentaje != null ? ` · ${r.porcentaje}%` : ''}</span><span>-${money(r.valor || 0)}</span></div>`).join('') +
        `<div class="tot grand"><span>NETO</span><span>${money(
          f.total
          + (f.notasDebito || []).reduce((s, n) => s + (n.total || 0), 0)
          - (f.notasCredito || []).reduce((s, n) => s + (n.total || 0), 0)
          - (f.retenciones || []).reduce((s, r) => s + (r.valor || 0), 0)
        )}</span></div>`
      : '')}
    ${esElectronica ? `<hr class="hr" />
    <div class="legal">
      ${nc ? '' : `<div class="legal-tit">AUTORIZACIÓN NUMERACIÓN DE FACTURACIÓN</div>
      <div>Numero: ${esc(auth.numero)}</div>
      <div>Prefijo: ${esc(preF)}</div>
      <div>Numeracion: ${esc(auth.estado)}</div>
      <div>Fecha de autorización: ${esc(auth.vigDesde)}</div>
      <div>Rango: desde ${esc(auth.rangoDesde)} hasta ${esc(auth.rangoHasta)}</div>
      <div>Vigencia: desde ${esc(auth.vigDesde)} hasta ${esc(auth.vigHasta)}${auth.vigMeses ? ` - ${esc(auth.vigMeses)}` : ''}</div>`}
      <div class="legal-c">
        <div style="text-align:left">Elaborado. ${esc(auth.elaboradoPor)}</div>
        ${softwareHtml}
        <div>Proveedor Tecnologico: ${esc(auth.proveedor)}</div>
        <div>NIT: ${esc(auth.proveedorNit)}</div>
      </div>
      <div class="legal-b">${qrImg ? `<div class="legal-qr">${qrImg}</div>` : ''}</div>
      <div class="legal-b"><b>${nc ? 'CUDE' : 'CUFE'}:</b>${esc(cufe)}</div>
      <div class="legal-b"><b>Fecha y hora de validación DIAN:</b> ${esc(fechaAceptacion)}</div>
      ${nc ? '' : `<div class="legal-b"><b>Firma Digital:</b>${esc(firmaDigital)}</div>`}
    </div>` : ''}
    ${(f.metodoPago && f.metodoPago.includes(' + ')) ? `<div class="tot"><span>Medio de pago:</span><span></span></div>` : ''}
    ${pagoHtml}
    ${efectivo && efectivo.recibido !== '' && efectivo.recibido != null
      ? `<div class="tot"><span>Recibe</span><span>${money(Number(efectivo.recibido))}</span></div>
         <div class="tot"><span>Vuelto</span><span>${money(efectivo.vuelto != null ? Number(efectivo.vuelto) : Math.max(0, Number(efectivo.recibido) - (f.total + (f.propina || 0))))}</span></div>`
      : ''}
    ${impresorHtml}
    <div class="pie">
      ${nc
        ? '<div style="margin-top:26px;border-top:1px solid #000;padding-top:2px">Firma del cliente</div>'
        : '<div class="big">¡Gracias por su compra!</div>'}
      <div>${esc(nombreEmisor)}</div>
    </div>
  </body></html>`;

  return html;
}

// Imprime la pre-cuenta (prefactura) de un pedido con la propina sugerida del 10%
async function imprimirPrefactura(pedido) {
  if (!pedido) return;
  const ventana = abrirVentanaVacia(); // debe abrirse ya (sincrono) para que el navegador no bloquee el popup
  const fecha = new Date().toLocaleString('es-CO');
  const items = itemsConPromocion(pedido.items || [], await promocionesVigentes());
  const filas = items
    .map((it) => {
      const nombre = (it.producto?.nombre || '').toUpperCase();
      const promo = it.descuento > 0
        ? `<tr><td></td><td class="n" colspan="2">PROMO ${esc(String(it.promocion || '').toUpperCase())}</td><td class="p">-${money(it.descuento)}</td></tr>`
        : '';
      return `<tr><td class="c">${it.cantidad}</td><td class="n">${nombre}</td><td class="vu">${money(it.precioOriginal)}</td><td class="p">${money(it.precioOriginal * it.cantidad)}</td></tr>${promo}`;
    })
    .join('');
  const subtotal = items.reduce((s, it) => s + it.totalLinea, 0);
  const propina = sugPropina(subtotal);
  const total = subtotal + propina;
  const numeroPrefactura = await registrarPrefactura(pedido, items, { subtotal, propina, total, origen: 'CAJA' });
  const esDomi = pedido.tipo === 'DOMICILIO';
  const cliente = pedido.clienteRel?.nombre || pedido.cliente || 'Consumidor Final';

  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Pre-cuenta</title>
  <style>
    ${estiloPagina(await formatoDe('formatoPrefactura'))}
    body { font-family: 'Segoe UI', Arial, sans-serif; color: #000; font-size: 20px; padding: 3mm 4mm; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    .logo { display: block; width: 28mm; max-width: 55%; margin: 0 auto 2px; }
    .marca { text-align: center; font-size: 20px; font-weight: 900; letter-spacing: 2px; margin-top: 0; }
    .sub { text-align: center; font-size: 20px; color: #333; margin-bottom: 2px; }
    .hr { border: 0; border-top: 1px dashed #000; margin: 6px 0; }
    .meta { font-size: 20px; text-align: center; line-height: 1.4; }
    table { width: 100%; border-collapse: collapse; margin-top: 4px; }
    thead th { font-size: 20px; text-transform: uppercase; letter-spacing: .5px; color: #444; text-align: left; border-bottom: 1px solid #000; padding-bottom: 2px; }
    thead th.vu, thead th.p { text-align: right; }
    td { padding: 3px 0; vertical-align: top; font-size: 20px; }
    td.c { width: 42px; font-weight: 700; }
    td.n { text-transform: uppercase; line-height: 1.15; }
    td.vu { text-align: right; white-space: nowrap; padding-left: 4px; }
    td.p { text-align: right; white-space: nowrap; font-weight: 700; padding-left: 4px; }
    .detalle-titulo { font-weight: 800; font-size: 20px; text-transform: uppercase; margin: 6px 0 2px; }
    .metodos { text-align: center; font-size: 20px; color: #333; margin-top: 6px; line-height: 1.4; }
    .tot { display: flex; justify-content: space-between; font-size: 20px; padding: 2px 0; }
    .tot.grand { font-weight: 900; font-size: 20px; border-top: 2px solid #000; margin-top: 4px; padding-top: 6px; }
    .nota { text-align: center; font-size: 20px; color: #333; margin-top: 6px; }
    .pie { text-align: center; margin-top: 10px; font-size: 20px; color: #333; }
    .pie .big { font-size: 20px; font-weight: 700; color: #000; }
  </style></head><body>
    ${await imgLogo()}
    ${empresaRecibo?.razonSocial || empresaRecibo?.nombreComercial
      ? `<div class="marca">${esc(empresaRecibo.nombreComercial || empresaRecibo.razonSocial)}</div>`
      : ''}
    ${empresaRecibo?.nit ? `<div class="sub">NIT ${esc(empresaRecibo.nit)}</div>` : ''}
    <div class="sub">Pre-cuenta (no válida como factura)</div>
    <hr class="hr" />
    <div class="meta">
      ${numeroPrefactura ? `<div><b>Prefactura N° ${numeroPrefactura}</b></div>` : ''}
      <div>${fecha}</div>
      <div>${esDomi
        ? `Domicilio · Pedido #${pedido.id}`
        : `Mesa ${pedido.mesa?.numero ?? ''} · Mesera ${pedido.mesera?.nombre ?? ''}`}</div>
      <div>Cliente: ${esc(cliente)}</div>
    </div>
    <hr class="hr" />
    <div class="detalle-titulo">Detalle de Consumo</div>
    <table>
      <thead><tr><th class="c">Cant.</th><th class="n">Descripción</th><th class="vu">V. Unit.</th><th class="p">Total</th></tr></thead>
      <tbody>${filas}</tbody>
    </table>
    <hr class="hr" />
    <div class="tot"><span>Subtotal</span><span>${money(subtotal)}</span></div>
    <div class="tot"><span>Impuesto (si aplica)</span><span>${money(0)}</span></div>
    <div class="tot"><span>Servicio Voluntario (10%)</span><span>${money(propina)}</span></div>
    <div class="tot grand"><span>TOTAL A PAGAR</span><span>${money(total)}</span></div>
    <div class="nota">Esta es una precuenta informativa. Solicite su factura para efectos tributarios.</div>
    <div class="metodos"><b>Métodos de pago:</b> Efectivo • Tarjeta Débito • Tarjeta Crédito • Transferencia • QR</div>
    <div class="pie">
      <div class="big">¡Gracias por su visita!</div>
      <div>${esc(empresaRecibo?.nombreComercial || empresaRecibo?.razonSocial || '')}</div>
    </div>
  </body></html>`;

  // La prefactura sale siempre en la impresora de prefacturas del local, desde cualquier tablet
  escribirEImprimir(ventana, html, { prefactura: true });
}

// (solo el efectivo genera vuelto). En pago mixto se digita el valor de la otra
// forma (tarjeta/transferencia): debe ser > 0 y < total; el efectivo es el resto.
export function pagoOk(mixto, valorSimple, monto2, total) {
  if (mixto) {
    const m = Number(monto2);
    return monto2 !== '' && m > 0 && m < total;
  }
  const r = Number(valorSimple);
  return valorSimple !== '' && r >= total;
}

// Etiqueta de la forma de pago que se guarda en la factura.
export function labelPago(mixto, metodoSimple, metodo2, monto2, total) {
  if (mixto) {
    const m = Number(monto2) || 0;
    return `EFECTIVO ${money(Math.max(0, total - m))} + ${metodo2} ${money(m)}`;
  }
  return metodoSimple;
}

// Tipos de documento (DIAN) para el alta rápida de clientes.
// Selector de cliente con búsqueda. Muestra "Consumidor Final" por defecto.
// "Crear cliente" abre el mismo formulario del módulo Clientes (con búsqueda y envío a Siesa).
function ClientePicker({ clientes, value, onChange, onCreated }) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [creando, setCreando] = useState(false);
  const [documentoNuevo, setDocumentoNuevo] = useState('');

  const sel = clientes.find((c) => String(c.id) === String(value));
  const filtro = q.trim().toLowerCase();
  const lista = filtro
    ? clientes.filter(
        (c) =>
          c.nombre.toLowerCase().includes(filtro) ||
          (c.documento || '').toLowerCase().includes(filtro)
      )
    : clientes;

  const etiqueta = sel ? `${sel.nombre}${sel.documento ? ` · ${sel.documento}` : ''}` : 'CONSUMIDOR FINAL · 222222222222';

  // Abre el formulario tomando como documento lo escrito en la búsqueda.
  const abrirCrear = () => {
    setDocumentoNuevo(soloDigitos(q));
    setOpen(false);
    setCreando(true);
  };

  const clienteGuardado = async (cliente) => {
    if (onCreated) await onCreated();
    if (cliente?.id) onChange(String(cliente.id));
    setQ('');
  };

  return (
    <div className="cliente-picker">
      <button type="button" className="cliente-picker-btn" onClick={() => setOpen((o) => !o)}>
        <span className="cliente-picker-txt">{etiqueta}</span>
        <span className="nav-caret" aria-hidden>▾</span>
      </button>
      {open && (
        <>
          <div className="cliente-picker-backdrop" onClick={() => { setOpen(false); setQ(''); }} />
          <div className="cliente-picker-pop">
            <input
              autoFocus
              className="cliente-picker-search"
              placeholder="Buscar por nombre o documento…"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
            <div className="cliente-picker-list">
              {lista.map((c) => (
                <button
                  type="button"
                  key={c.id}
                  className={`cliente-picker-item ${String(c.id) === String(value) ? 'activo' : ''}`}
                  onClick={() => { onChange(String(c.id)); setOpen(false); setQ(''); }}
                >
                  <span style={{ fontWeight: 600 }}>{c.nombre}</span>
                  {c.documento && <span className="mini"> · {c.documento}</span>}
                </button>
              ))}
              {lista.length === 0 && <div className="empty" style={{ padding: 10 }}>Sin resultados</div>}
            </div>
            <button type="button" className="cliente-picker-crear" onClick={abrirCrear}>
              <Icon name="add" size={15} /> Crear cliente
            </button>
          </div>
        </>
      )}

      {creando && (
        <ClienteFormModal
          documentoInicial={documentoNuevo}
          onClose={() => setCreando(false)}
          onGuardado={clienteGuardado}
        />
      )}
    </div>
  );
}

// Cliente con credito: se cobra a credito (por defecto) o, si paga hoy, de contado con las formas de pago.
function SelectorCondicion({ contado, dias, onChange }) {
  return (
    <div className="field" style={{ marginTop: 12 }}>
      <label>Condición de pago</label>
      <div className="split-segmented">
        <button type="button" className={contado ? '' : 'is-active'} aria-pressed={!contado} onClick={() => onChange(false)}>
          Crédito{dias ? ` · ${dias} días` : ''}
        </button>
        <button type="button" className={contado ? 'is-active' : ''} aria-pressed={contado} onClick={() => onChange(true)}>Contado</button>
      </div>
    </div>
  );
}

function SelectorSucursal({ cliente, value, onChange }) {
  const sucursales = (cliente?.sucursales || []).filter((sucursal) => sucursal.activo);
  if (!sucursales.length) return null;
  return (
    <div className="field">
      <label>Sucursal del cliente</label>
      <select value={value} onChange={(e) => onChange(e.target.value)} required={sucursales.length > 1}>
        {sucursales.length > 1 && <option value="">Seleccionar sucursal…</option>}
        {sucursales.map((sucursal) => (
          <option key={sucursal.id} value={sucursal.id}>{sucursal.id} · {sucursal.nombre}{sucursal.direccion ? ` · ${sucursal.direccion}` : ''}</option>
        ))}
      </select>
    </div>
  );
}

export default function Facturas({ electronica = true }) {
  const claseDocumento = electronica ? 'FACTURA ELECTRONICA DE VENTA' : 'FACTURA DE VENTA (NO ELECTRONICA)';
  const formatoRecibo = electronica ? 'formatoFactura' : 'formatoFacturaVenta';
  const { user } = useAuth();
  const centrosAsignados = (user?.centrosOperacion || CENTROS_VACIOS).filter((centro) => centro.estado === 'Activo');
  const [centroOperacionCodigo, setCentroOperacionCodigo] = useState(() => centroPreferidoFacturas(centrosAsignados)?.codigo || '');
  const [centroSeleccionadoManualmente, setCentroSeleccionadoManualmente] = useState(false);
  const centroFacturacion = centrosAsignados.find((centro) => centro.codigo === centroOperacionCodigo) || null;
  const contextoDocumento = {
    companiaCodigo: centroFacturacion?.companiaCodigo,
    centroOperacionCodigo: centroFacturacion?.codigo,
  };
  const [facturas, setFacturas] = useState([]);
  const [pendientes, setPendientes] = useState([]);
  // Buscador de mesas/pedidos por facturar: numero de mesa (exacto), pedido, mesera o cliente.
  const [busquedaMesa, setBusquedaMesa] = useState('');
  const textoMesa = busquedaMesa.trim().toLowerCase();
  const pendientesVista = !textoMesa ? pendientes : pendientes.filter((p) => {
    if (/^\d+$/.test(textoMesa)) {
      return String(p.mesa?.numero ?? '') === textoMesa || String(p.id) === textoMesa || String(p.consecutivoDia ?? '') === textoMesa;
    }
    return [p.mesa?.nombre, p.mesera?.nombre, p.clienteRel?.nombre, p.cliente, p.tipo === 'DOMICILIO' ? 'domicilio' : 'mesa']
      .some((valor) => String(valor || '').toLowerCase().includes(textoMesa));
  });
  const [pagosPedidos, setPagosPedidos] = useState({});
  const [formasPagoMaestro, setFormasPagoMaestro] = useState([]);
  const mediosActivos = formasPagoActivas(formasPagoMaestro);
  // Al dividir la cuenta cada parte empieza SIN medio de pago: la cajera debe elegir con que pago cada persona.
  // (Antes se asignaba EFE, DTF, QR, TRE… en orden y, si no se cambiaba, la factura quedaba con medios falsos.)
  const medioPorParte = () => '';
  const [dividirCuenta, setDividirCuenta] = useState(false);
  const [modoDivision, setModoDivision] = useState('IGUALES');
  const [cantidadPartes, setCantidadPartes] = useState(2);
  const [emisionDivision, setEmisionDivision] = useState('SEPARADAS');
  const [asignacionesDivision, setAsignacionesDivision] = useState({});
  const [pagosDivision, setPagosDivision] = useState([]);
  const [corrigiendoPagos, setCorrigiendoPagos] = useState(null);
  const [propinas, setPropinas] = useState({}); // propina por pedidoId (undefined = sugerir 10%)
  const [propinaOn, setPropinaOn] = useState({}); // ¿se cobra propina? por pedidoId (undefined = sí)
  const [cobrando, setCobrando] = useState(null); // pedido en proceso de cobro (abre el modal POS)
  // Cortesia desde el cobro: { pedido, motivo }. Queda pendiente de aprobacion del administrador.
  const [cortesiaPedido, setCortesiaPedido] = useState(null);
  const registrarCortesia = async () => {
    const { pedido, motivo, clienteId } = cortesiaPedido;
    if (!motivo.trim()) return notify('Escribe el motivo de la cortesía', 'err');
    const ventana = abrirVentanaVacia(); // antes del await, para que el navegador no bloquee la impresion
    setProcesando(pedido.id);
    try {
      const creada = await api.post('/cortesias/desde-pedido', { pedidoId: pedido.id, motivo: motivo.trim(), clienteId, ...contextoDocumento });
      imprimirCortesia(creada, { ventana });
      notify(`Cortesía ${creada.numero} registrada: queda pendiente de aprobación del administrador`);
      setCortesiaPedido(null);
      setCobrando(null);
      await cargar();
    } catch (e) {
      ventana?.close?.();
      notify(e.message, 'err');
    } finally {
      setProcesando(null);
    }
  };
  const [sel, setSel] = useState(null);
  const [devolucionesSel, setDevolucionesSel] = useState([]);
  useEffect(() => {
    setDevolucionesSel([]);
    if (!sel?.id) return undefined;
    let vigente = true;
    api.get(`/facturas/${sel.id}/devoluciones`).then((lista) => { if (vigente) setDevolucionesSel(Array.isArray(lista) ? lista : []); }).catch(() => {});
    return () => { vigente = false; };
  }, [sel?.id]);
  const [procesando, setProcesando] = useState(null);
  const [productos, setProductos] = useState([]);
  const [promociones, setPromociones] = useState([]);
  const [clientes, setClientes] = useState([]);
  const [clientesSel, setClientesSel] = useState({}); // clienteId por pedidoId (mesa)
  const [sucursalesSel, setSucursalesSel] = useState({}); // sucursalId por pedidoId
  const [directaAbierta, setDirectaAbierta] = useState(false);
  const [carrito, setCarrito] = useState([]); // items de la venta directa
  const [pagosDirecta, setPagosDirecta] = useState({ recibe: '', pagos: [] });
  const [cliente, setCliente] = useState(''); // clienteId seleccionado en venta directa
  const [sucursalDirecta, setSucursalDirecta] = useState('');
  const [propinaDirecta, setPropinaDirecta] = useState(''); // propina en venta directa ('' = sugerir 10%)
  const [sinPropinaDirecta, setSinPropinaDirecta] = useState(true); // la venta directa sale sin propina salvo que la marquen
  const [facturandoDirecta, setFacturandoDirecta] = useState(false);
  // Cliente a credito que hoy paga de contado: se guarda el id del cliente (venta directa y por pedido).
  const [contadoDirecta, setContadoDirecta] = useState('');
  const [contadoPedidos, setContadoPedidos] = useState({});
  const [congeladas, setCongeladas] = useState([]);
  const [apertura, setApertura] = useState(null); // caja abierta actual (null = cerrada)
  const [tipoFactura, setTipoFactura] = useState(null);
  const [cerrandoCaja, setCerrandoCaja] = useState(false); // muestra el modal de cierre
  const [filtroCat, setFiltroCat] = useState(''); // categoría seleccionada en el menú directo ('' = todas)
  const [busquedaProd, setBusquedaProd] = useState(''); // buscador de producto en el menú directo
  const notify = useToast();
  const location = useLocation();
  const navigate = useNavigate();

  const puede = (codigo) => (user?.permisos || []).includes(codigo);

  useEffect(() => {
    const centroActualValido = centrosAsignados.some((centro) => centro.codigo === centroOperacionCodigo);
    if (!centroActualValido && centrosAsignados.length) {
      setCentroOperacionCodigo(centroPreferidoFacturas(centrosAsignados).codigo);
    } else if (!centrosAsignados.length && centroOperacionCodigo) {
      setCentroOperacionCodigo('');
    }
  }, [centroOperacionCodigo, centrosAsignados]);

  const cargar = async () => {
    try {
      const [abiertos, facs, prods, clis, empresa, ap, ventasCongeladas, formas] = await Promise.all([
        electronica ? api.get('/pedidos?estado=ABIERTO') : api.get('/pedidos?estado=ABIERTO').catch(() => []),
        api.get(urlHistorial()),
        api.get('/productos'),
        electronica ? api.get('/clientes') : api.get('/clientes').catch(() => []),
        api.get('/empresa').catch(() => null),
        api.get('/aperturas/activa').catch(() => null),
        api.get(`/ventas-congeladas?electronica=${electronica}`),
        api.get('/formas-pago'),
      ]);
      empresaRecibo = empresa;
      try {
        const query = centroFacturacion
          ? `?companiaCodigo=${encodeURIComponent(centroFacturacion.companiaCodigo)}&centroOperacionCodigo=${encodeURIComponent(centroFacturacion.codigo)}`
          : '';
        const tipos = centroFacturacion ? await api.get(`/tipos-documento${query}`) : [];
        const tipoActual = tipoDocumentoListo(tipos || [], claseDocumento);
        if (!tipoActual && centroFacturacion && !centroSeleccionadoManualmente) {
          const disponibles = await api.get(`/tipos-documento/asignados?clase=${encodeURIComponent(claseDocumento)}`);
          const tipoDisponible = tipoDocumentoListo(disponibles || [], claseDocumento);
          const centroDisponible = centrosAsignados.find((centro) => centro.companiaCodigo === tipoDisponible?.companiaCodigo
            && centro.codigo === tipoDisponible?.centroOperacionCodigo);
          if (centroDisponible && centroDisponible.codigo !== centroFacturacion.codigo) {
            setCentroOperacionCodigo(centroDisponible.codigo);
            return;
          }
        }
        tipoFacturaRecibo = tipoDocumentoListo(tipos || [], 'FACTURA ELECTRONICA DE VENTA') || null;
        setTipoFactura(tipoActual || null);
      } catch { tipoFacturaRecibo = null; setTipoFactura(null); }
      setPendientes(abiertos);
      setFacturas(facs);
      setProductos(prods.filter((p) => p.activo !== false && p.precio > 0));
      setClientes(clis);
      setApertura(ap);
      setCongeladas(ventasCongeladas);
      setFormasPagoMaestro(formas);
      setPromociones(await promocionesVigentes({ forzar: true }));
    } catch (e) {
      notify(e.message, 'err');
    }
  };

  useEffect(() => { if (centroOperacionCodigo) cargar(); }, [centroOperacionCodigo]);

  const aperturaId = apertura?.id;
  const recogida = useRecogidaCaja(aperturaId);
  const avisarRecogida = recogida.avisar;
  const revisarRecogida = recogida.revisar;
  const abrirRecogida = () => recogida.abrirManual().catch((e) => notify(e.message, 'err'));

  const [reenviando, setReenviando] = useState(null); // id de factura en proceso de reenvio a DIAN
  const [enviandoCorreo, setEnviandoCorreo] = useState(false);
  const [reenviandoSiesa, setReenviandoSiesa] = useState(null); // id de factura en proceso de reenvio a Siesa

  // La fecha del historial y el filtro usan siempre el dia comercial de Colombia.
  const NOMBRES_MES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
  const hoy = diaColombia(new Date());
  const anioActual = hoy.slice(0, 4);
  const [periodoRapido, setPeriodoRapido] = useState('hoy');
  const rangoDeMes = (anio, mes) => ({
    desde: `${anio}-${String(mes).padStart(2, '0')}-01`,
    hasta: `${anio}-${String(mes).padStart(2, '0')}-${new Date(anio, mes, 0).getDate()}`,
  });
  const [filtroFecha, setFiltroFecha] = useState(() => ({ desde: hoy, hasta: hoy }));
  // Solo se piden al servidor las facturas del periodo elegido (antes llegaban todas y la pantalla se demoraba).
  const urlHistorial = () => {
    const qs = new URLSearchParams();
    if (!electronica) qs.set('electronica', 'false');
    if (filtroFecha.desde) qs.set('desde', filtroFecha.desde);
    if (filtroFecha.hasta) qs.set('hasta', filtroFecha.hasta);
    const q = qs.toString();
    return `/facturas${q ? `?${q}` : ''}`;
  };
  const historialInicial = useRef(true);
  useEffect(() => {
    if (historialInicial.current) { historialInicial.current = false; return; }
    api.get(urlHistorial()).then(setFacturas).catch((e) => notify(e.message, 'err'));
  }, [filtroFecha.desde, filtroFecha.hasta]);
  const aplicarRangoRapido = (valor) => {
    setPeriodoRapido(valor);
    if (valor === 'personalizado') return;
    if (valor === 'hoy') {
      setFiltroFecha({ desde: hoy, hasta: hoy });
      return;
    }
    if (valor === 'todas') {
      setFiltroFecha({ desde: '', hasta: '' });
    } else {
      // valor = "AAAA-MM" (mes elegido del año actual)
      const [anio, mes] = valor.split('-').map(Number);
      setFiltroFecha(rangoDeMes(anio, mes));
    }
  };
  const facturasFiltradas = facturas.filter((f) => {
    const d = diaColombia(f.createdAt);
    if (filtroFecha.desde && d < filtroFecha.desde) return false;
    if (filtroFecha.hasta && d > filtroFecha.hasta) return false;
    return true;
  });

  const exportarInterfaz = async () => {
    if (electronica) return;
    if (!facturasFiltradas.length) return notify('No hay facturas en el periodo seleccionado', 'err');

    const columnas = [
      'Compañía', 'Centro de operaciones', 'Tipo de documento', 'Número de documento',
      'Auxiliar de cuenta contable', 'Tercero', 'Centro de costo', 'Unidad de negocio',
      'Auxiliar de documento', 'Auxiliar de concepto', 'Valor débito', 'Valor crédito',
      'Valor base gravable', 'Tipo de documento referencia', 'Número de documento referencia',
      'Observaciones del movimiento', 'Factura de venta',
    ];
    const filas = [];
    const faltanCuentas = new Set();
    let propinasExcluidas = 0;
    const nombresMes = ['ENERO', 'FEBRERO', 'MARZO', 'ABRIL', 'MAYO', 'JUNIO', 'JULIO', 'AGOSTO', 'SEPTIEMBRE', 'OCTUBRE', 'NOVIEMBRE', 'DICIEMBRE'];
    const redondearPeso = (valor) => Math.round(Math.abs(Number(valor) || 0) + Number.EPSILON);

    for (const factura of facturasFiltradas) {
      const grupos = new Map();
      for (const linea of factura.detalle || []) {
        if (!linea.productoId && String(linea.productoNombre || '').trim().toUpperCase() === 'PROPINA') {
          propinasExcluidas += 1;
          continue;
        }
        const impuesto = linea.producto?.impuesto;
        const iva = Number(linea.iva) || 0;
        const base = (Number(linea.total) || 0) - iva;
        if (!iva && !base) continue;

        const devolucion = Number(factura.total) < 0 || base < 0 || iva < 0;
        const cuentaIva = devolucion ? impuesto?.ctaDebitoVentas : impuesto?.ctaCreditoVentas;
        const cuentaBase = devolucion ? impuesto?.cuentasBaseDevoluciones : impuesto?.cuentasBase;
        if (Math.abs(iva) > 0.005 && !cuentaIva) faltanCuentas.add(impuesto?.nombre || linea.producto?.nombre || 'impuesto sin configurar');
        if (Math.abs(base) > 0.005 && !cuentaBase) faltanCuentas.add(impuesto?.nombre || linea.producto?.nombre || 'cuenta base sin configurar');

        const llave = `${devolucion ? 'D' : 'C'}|${cuentaIva || ''}|${cuentaBase || ''}`;
        const grupo = grupos.get(llave) || { devolucion, cuentaIva, cuentaBase, iva: 0, base: 0 };
        grupo.iva += iva;
        grupo.base += base;
        grupos.set(llave, grupo);
      }

      const documentoTercero = factura.cliente?.documento || factura.cliente?.numeroDocumento || '222,222,222,222';
      const [, mes, dia] = diaColombia(factura.createdAt).split('-');
      const observacion = `VENTAS INTERFAZ ${dia} ${nombresMes[Number(mes) - 1]}`;
      const numeroFactura = numeroDian(factura);

      const esCredito = factura.credito === true || /^cr[eé]dito(?:\s+\d+\s+d[ií]as)?$/i.test(String(factura.metodoPago || '').trim());
      const totalCredito = redondearPeso(factura.total);
      if (esCredito && totalCredito > 0) {
        filas.push([
          factura.companiaCodigo || '', factura.centroOperacionCodigo || '', 'DVP', '263',
          '1305050101', documentoTercero, factura.centroOperacionCodigo || '', '001', '', '',
          Number(factura.total) < 0 ? 0 : totalCredito,
          Number(factura.total) < 0 ? totalCredito : 0,
          0, '', '', observacion, numeroFactura,
        ]);
      }

      for (const grupo of grupos.values()) {
        const iva = redondearPeso(grupo.iva);
        const base = redondearPeso(grupo.base);
        const debitoIva = grupo.devolucion ? iva : 0;
        const creditoIva = grupo.devolucion ? 0 : iva;
        const debitoBase = grupo.devolucion ? base : 0;
        const creditoBase = grupo.devolucion ? 0 : base;
        const comunes = [
          factura.companiaCodigo || '',
          factura.centroOperacionCodigo || '',
          'DVP',
          '263',
          null,
          documentoTercero,
          factura.centroOperacionCodigo || '',
          '001',
          '',
          '',
        ];

        if (iva > 0) {
          filas.push([
            ...comunes.slice(0, 4), grupo.cuentaIva || '', ...comunes.slice(5),
            debitoIva, creditoIva, base, '', '', observacion, numeroFactura,
          ]);
        }
        if (base > 0) {
          filas.push([
            ...comunes.slice(0, 4), grupo.cuentaBase || '', ...comunes.slice(5),
            debitoBase, creditoBase, 0, '', '', observacion, numeroFactura,
          ]);
        }
      }
    }

    if (faltanCuentas.size) {
      return notify(`Configura CUENTA IPOCONSUMO y CUENTA BASE para: ${[...faltanCuentas].join(', ')}`, 'err');
    }
    if (!filas.length) return notify('Las facturas seleccionadas no tienen líneas para exportar', 'err');

    const libro = new ExcelJS.Workbook();
    libro.creator = MARCA.nombre;
    libro.created = new Date();
    const hoja = libro.addWorksheet('Interfaz factura venta', { views: [{ state: 'frozen', ySplit: 1 }] });
    hoja.addRow(columnas);
    filas.forEach((fila) => hoja.addRow(fila));
    hoja.autoFilter = { from: 'A1', to: `${hoja.getColumn(columnas.length).letter}1` };
    hoja.getRow(1).font = { bold: true };
    for (let fila = 2; fila <= filas.length + 1; fila++) {
      for (const columna of [11, 12, 13]) hoja.getCell(fila, columna).numFmt = '$ #,##0.00';
    }
    columnas.forEach((columna, i) => {
      const ancho = Math.max(columna.length, ...filas.map((fila) => String(fila[i] ?? '').length));
      hoja.getColumn(i + 1).width = Math.min(Math.max(ancho + 2, 12), 40);
    });

    const buffer = await libro.xlsx.writeBuffer();
    const url = URL.createObjectURL(new Blob([buffer], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    }));
    const enlace = document.createElement('a');
    enlace.href = url;
    enlace.download = `Interfaz_FacturaVenta_${filtroFecha.desde || 'todas'}_${filtroFecha.hasta || 'todas'}.xlsx`;
    enlace.click();
    URL.revokeObjectURL(url);
    if (propinasExcluidas) notify(`Se excluyeron ${propinasExcluidas} líneas de propina del Excel hasta configurar su cuenta Siesa.`);
  };

  const reenviarDian = async (f) => {
    setReenviando(f.id);
    try {
      const actualizada = await api.post(`/facturas/${f.id}/reenviar-dian`, {});
      setFacturas((fs) => fs.map((x) => (x.id === actualizada.id ? { ...x, ...actualizada } : x)));
      setSel((s) => (s && s.id === actualizada.id ? { ...s, ...actualizada } : s));
      if (actualizada.estadoDIAN === 'PRUEBA') notify('Tipo de documento en modo prueba: la factura no se envía a la DIAN');
      else notify(actualizada.estadoDIAN === 'ACEPTADA' ? 'Factura reportada a la DIAN' : `La DIAN/Factus rechazó el envío: ${actualizada.motivoDian || 'revisa los datos'}`, actualizada.estadoDIAN === 'ACEPTADA' ? 'ok' : 'err');
      if (actualizada.estadoDIAN === 'ACEPTADA') correoAutomatico(actualizada);
    } catch (e) {
      notify(e.message, 'err');
    } finally {
      setReenviando(null);
    }
  };

  // Envia a la DIAN, una por una y de la mas antigua a la mas nueva, todas las facturas sin validez real.
  const [envioMasivo, setEnvioMasivo] = useState(null); // { hechas, total, aceptadas, errores: [] }
  const enviarPendientesDian = async () => {
    let pendientes;
    try { pendientes = await api.get('/facturas/pendientes-dian'); } catch (e) { return notify(e.message, 'err'); }
    if (!pendientes.length) return notify('No hay facturas pendientes por enviar a la DIAN');
    const primera = pendientes[0];
    const ultima = pendientes[pendientes.length - 1];
    if (!window.confirm(`Se enviarán a la DIAN ${pendientes.length} facturas, desde ${primera.prefijo}-${primera.numeroFactura} hasta ${ultima.prefijo}-${ultima.numeroFactura}, en ese orden, cada una con su mismo número en la DIAN. ¿Continuar?`)) return;
    const estado = { hechas: 0, total: pendientes.length, aceptadas: 0, errores: [] };
    setEnvioMasivo({ ...estado });
    for (const pendiente of pendientes) {
      let resultado;
      try {
        resultado = await api.post(`/facturas/${pendiente.id}/reenviar-dian`, {});
      } catch (e) {
        resultado = { estadoDIAN: 'ERROR', motivoDian: e.message };
      }
      estado.hechas += 1;
      if (resultado.estadoDIAN === 'PRUEBA') {
        setEnvioMasivo(null);
        notify('El tipo de documento FEV está en modo prueba: quítelo en Tipos de documento y vuelva a intentar.', 'err');
        return cargar();
      }
      if (resultado.estadoDIAN === 'ACEPTADA') {
        estado.aceptadas += 1;
        if (resultado.cliente?.email && resultado.numeroFactus) {
          try { await enviarFacturaCorreo(resultado); estado.correos = (estado.correos || 0) + 1; } catch { /* la factura ya quedo aceptada; el correo se puede reenviar desde el detalle */ }
        }
      } else {
        // Se detiene en la primera que falle: si la siguiente tambien choca (ej. numero ya usado en la DIAN) no tiene sentido seguir.
        setEnvioMasivo(null);
        notify(`Enviadas ${estado.aceptadas}. Se detuvo en ${pendiente.prefijo}-${pendiente.numeroFactura}: ${resultado.motivoDian || resultado.error || 'rechazada'}`, 'err');
        return cargar();
      }
      setEnvioMasivo({ ...estado });
    }
    setEnvioMasivo(null);
    notify(
      estado.errores.length
        ? `Enviadas ${estado.aceptadas} de ${estado.total}. Con error ${estado.errores.length}: ${estado.errores.slice(0, 5).join(' · ')}${estado.errores.length > 5 ? ' …' : ''}`
        : `Las ${estado.aceptadas} facturas quedaron aceptadas por la DIAN.`,
      estado.errores.length ? 'err' : 'ok',
    );
    cargar();
  };

  const reenviarSiesa = async (f) => {
    setReenviandoSiesa(f.id);
    try {
      const resultado = await api.post(`/facturas/${f.id}/reenviar-siesa`, {});
      const enviado = ['OK', 'PROGRAMADO'].includes(resultado.estado);
      notify(resultado.estado === 'OK' ? 'Factura enviada a Siesa' : enviado ? resultado.mensaje : `Siesa: ${resultado.mensaje || resultado.estado}`, enviado ? 'ok' : 'err');
    } catch (e) {
      notify(e.message, 'err');
    } finally {
      setReenviandoSiesa(null);
    }
  };

  // Cliente que se toma por defecto: el registrado como "Consumidor Final" (o null si no existe).
  const clienteDefault = clientes.find((c) => c.nombre.trim().toLowerCase() === 'consumidor final') || null;
  const idDefault = clienteDefault ? String(clienteDefault.id) : '';

  // Busca el cliente seleccionado. La condición crédito/contado se define en el módulo Clientes.
  const clienteDe = (id) => clientes.find((c) => String(c.id) === String(id)) || null;
  const sucursalIdPara = (clienteId, seleccionada) => {
    const sucursales = (clienteDe(clienteId)?.sucursales || []).filter((sucursal) => sucursal.activo);
    if (seleccionada && sucursales.some((sucursal) => sucursal.id === seleccionada)) return seleccionada;
    return sucursales.length === 1 ? sucursales[0].id : null;
  };
  const etiquetaCredito = (cli) => `CRÉDITO${cli?.creditoDias ? ` ${cli.creditoDias} días` : ''}`;

  const fecha = (d) => new Date(d).toLocaleString('es-CO');
  const totalesPedido = (p) => calcularTotalesPedido(itemsConPromocion(p.items, promociones), electronica);
  const totalPedido = (p) => totalesPedido(p).total;

  // Factura electronica aceptada: el PDF de nuestra tirilla va al correo del cliente (si tiene correo).
  const correoAutomatico = async (factura) => {
    const correo = String(factura?.cliente?.email || '').trim();
    if (!electronica || factura?.estadoDIAN !== 'ACEPTADA' || !factura?.numeroFactus || !correo) return;
    try {
      await enviarFacturaCorreo(factura);
      notify(`Factura enviada al correo ${correo.toLowerCase()}`);
    } catch (error) {
      notify(`La factura quedó aceptada, pero no se pudo enviar al correo: ${error.message}`, 'err');
    }
  };

  const imprimirGenerada = async (factura, efectivo, ventana) => {
    try {
      await imprimirRecibo(factura, efectivo, formatoRecibo, ventana);
      if (!ventana) notify('Factura creada. Permite ventanas emergentes o imprime desde el historial.', 'err');
    } catch (error) {
      ventana?.close();
      notify(`Factura creada, pero no se pudo imprimir: ${error.message}`, 'err');
    }
    correoAutomatico(factura);
  };

  // Un cliente a credito se cobra a credito, salvo que hoy pague de contado.
  const cobraCredito = (pedidoId, cliId) => clienteDe(cliId)?.condicionPago === 'CREDITO' && contadoPedidos[pedidoId] !== String(cliId);

  const facturar = async (pedido) => {
    if (!centroFacturacion) return notify('No tienes un centro de operaciones asignado para facturar. Contacta al administrador.', 'err');
    if (!tipoFactura) return notify(`Configura el tipo de documento ${claseDocumento}.`, 'err');
    if (!apertura) return notify('Abre la caja antes de facturar', 'err');
    const { subtotal, total } = totalesPedido(pedido);
    const cliId = (clientesSel[pedido.id] ?? idDefault) || null;
    const cli = clienteDe(cliId);

    // Cliente a crédito: se cobra a crédito, sin exigir efectivo; valida el cupo máximo.
    if (cobraCredito(pedido.id, cliId)) {
      if (cli.creditoCupo != null && total > cli.creditoCupo) {
        return notify(`El total (${money(total)}) supera el cupo de crédito de ${cli.nombre} (${money(cli.creditoCupo)})`, 'err');
      }
      const ventana = abrirVentanaVacia();
      setProcesando(pedido.id);
      try {
        const factura = await api.post('/facturas', {
          pedidoId: pedido.id,
          electronica,
          ...contextoDocumento,
          metodoPago: etiquetaCredito(cli),
          clienteId: cliId,
          sucursalClienteId: sucursalIdPara(cliId, sucursalesSel[pedido.id]),
          credito: true,
          creditoDias: cli.creditoDias ?? null,
        });
        notify(`Factura #${factura.id} a crédito: ${money(factura.total)}`);
        setSel({ ...factura, _recibido: null });
        setCobrando(null);
        await imprimirGenerada(factura, null, ventana);
        await cargar();
        await avisarRecogida();
      } catch (e) {
        ventana?.close();
        notify(e.message, 'err');
        revisarRecogida();
      } finally {
        setProcesando(null);
      }
      return;
    }

    const pagoPedido = pagosPedidos[pedido.id] || { recibe: '', pagos: [] };
    const cobrarPropina = propinaOn[pedido.id] !== false;
    const prop = !cobrarPropina
      ? 0
      : (propinas[pedido.id] !== undefined ? Math.max(0, Number(propinas[pedido.id]) || 0) : sugPropina(total));
    const totalPagar = total + prop;
    const resumen = resumirPagos(pagoPedido.pagos, totalPagar, mediosActivos);
    if (pagoPedido.recibe !== '' || !resumen.valido) return notify('Asigna los importes a las formas de pago hasta cubrir el total', 'err');
    const ventana = abrirVentanaVacia();
    setProcesando(pedido.id);
    try {
      const factura = await api.post('/facturas', {
        pedidoId: pedido.id,
        electronica,
        ...contextoDocumento,
        metodoPago: etiquetaPagos(pagoPedido.pagos, totalPagar, undefined, mediosActivos),
        pagos: resumen.aplicados,
        clienteId: cliId,
        sucursalClienteId: sucursalIdPara(cliId, sucursalesSel[pedido.id]),
        propina: prop,
      });
      notify(`Factura #${factura.id} generada: ${money(factura.total)}`);
      const recFinal = pagoPedido.pagos.some((pago) => esPagoEfectivo(pago.formaPago, mediosActivos)) ? resumen.recibido : null;
      setSel({ ...factura, _recibido: recFinal });
      setCobrando(null);
      await imprimirGenerada(factura, recFinal != null ? { recibido: recFinal, vuelto: resumen.vuelto } : null, ventana);
      await cargar();
      await avisarRecogida();
    } catch (e) {
      ventana?.close();
      notify(e.message, 'err');
      revisarRecogida();
    } finally {
      setProcesando(null);
    }
  };

  const facturarDividido = async (pedido) => {
    if (!centroFacturacion) return notify('No tienes un centro de operaciones asignado para facturar. Contacta al administrador.', 'err');
    if (!tipoFactura) return notify(`Configura el tipo de documento ${claseDocumento}.`, 'err');
    if (!apertura) return notify('Abre la caja antes de facturar', 'err');
    const clienteId = (clientesSel[pedido.id] ?? idDefault) || null;
    if (cobraCredito(pedido.id, clienteId)) return notify('La división de cuenta no está disponible para ventas a crédito.', 'err');
    const nPartes = Number(cantidadPartes);
    if (!Number.isInteger(nPartes) || nPartes < 2 || nPartes > 12) return notify('Divide la cuenta entre 2 y 12 personas.', 'err');

    const asignaciones = pedido.items.map((item) => ({
      pedidoItemId: item.id,
      cantidades: modoDivision === 'IGUALES'
        ? Array.from({ length: nPartes }, () => 0)
        : (asignacionesDivision[item.id] || [item.cantidad, ...Array.from({ length: nPartes - 1 }, () => 0)]),
    }));
    if (modoDivision === 'PRODUCTOS' && asignaciones.some((asignacion, indice) => {
      const item = pedido.items[indice];
      const factor = Number(item.producto?.unidad?.factorConversion) > 0 ? Number(item.producto.unidad.factorConversion) : 1;
      const cantidadesBase = asignacion.cantidades.map((cantidad) => Math.round(Number(cantidad || 0) * factor));
      return asignacion.cantidades.length !== nPartes
        || asignacion.cantidades.some((cantidad, i) => !Number.isFinite(Number(cantidad))
          || Math.abs(Number(cantidad || 0) * factor - cantidadesBase[i]) > 0.000001)
        || cantidadesBase.reduce((suma, cantidad) => suma + cantidad, 0) !== Math.round(item.cantidad * factor);
    })) {
      return notify('Asigna todas las unidades de cada producto antes de continuar.', 'err');
    }

    const cobrarPropina = propinaOn[pedido.id] !== false;
    const propina = cobrarPropina
      ? (propinas[pedido.id] !== undefined ? Math.max(0, Number(propinas[pedido.id]) || 0) : sugPropina(totalesPedido(pedido).total))
      : 0;
    const ventanaCount = emisionDivision === 'UNA' ? 1 : nPartes;
    const ventanas = Array.from({ length: ventanaCount }, () => abrirVentanaVacia());
    setProcesando(pedido.id);
    try {
      const resultado = await api.post('/facturas/dividir', {
        pedidoId: pedido.id,
        electronica,
        ...contextoDocumento,
        modo: modoDivision,
        cantidadPartes: nPartes,
        asignaciones,
        emision: emisionDivision,
        pagos: pagosDivision,
        clienteId,
        sucursalClienteId: sucursalIdPara(clienteId, sucursalesSel[pedido.id]),
        propina,
      });
      const facturasNuevas = resultado.facturas || [];
      notify(facturasNuevas.length === 1
        ? `Cuenta dividida y facturada: ${money(facturasNuevas[0].total + facturasNuevas[0].propina)}`
        : `Cuenta dividida en ${facturasNuevas.length} facturas`);
      if (facturasNuevas[0]) setSel({ ...facturasNuevas[0], _recibido: null });
      setCobrando(null);
      for (const [indice, factura] of facturasNuevas.entries()) {
        await imprimirGenerada(factura, null, ventanas[indice]);
      }
      await cargar();
      await avisarRecogida();
    } catch (error) {
      ventanas.forEach((ventana) => ventana?.close());
      notify(error.message, 'err');
      revisarRecogida();
    } finally {
      setProcesando(null);
    }
  };

  // Abre el modal POS de cobro para un pedido, precargando el método de pago del domicilio.
  const abrirCobro = async (pedido) => {
    if (!tipoFactura) return notify(`Configura el tipo de documento ${claseDocumento}.`, 'err');
    if (!apertura) return notify('Abre la caja antes de facturar', 'err');
    let formas;
    try {
      formas = await api.get('/formas-pago');
      setFormasPagoMaestro(formas);
      setPromociones(await promocionesVigentes());
    } catch (e) { return notify(e.message, 'err'); }
    // Preselecciona el cliente registrado del domicilio para que la factura salga a su nombre
    if (pedido.clienteId && clientesSel[pedido.id] === undefined) {
      setClientesSel((prev) => ({ ...prev, [pedido.id]: pedido.clienteId }));
    }
    setDividirCuenta(false);
    setModoDivision('IGUALES');
    setCantidadPartes(2);
    setEmisionDivision('SEPARADAS');
    setAsignacionesDivision({});
    setPagosDivision([0, 1].map((indice) => ({ formaPago: medioPorParte(indice, formasPagoActivas(formas)), monto: '' })));
    setCobrando(pedido);
  };

  // --- Factura directa (venta en caja para llevar) ---
  const abrirDirecta = async () => {
    if (!tipoFactura) return notify(`Configura el tipo de documento ${claseDocumento}.`, 'err');
    if (!apertura) return notify('Abre la caja antes de facturar', 'err');
    try { setFormasPagoMaestro(await api.get('/formas-pago')); }
    catch (e) { return notify(e.message, 'err'); }
    setCarrito([]);
    setCliente(idDefault);
    setPagosDirecta({ recibe: '', pagos: [] });
    setPropinaDirecta('');
    setSinPropinaDirecta(true);
    setContadoDirecta('');
    setFiltroCat('');
    setBusquedaProd('');
    setDirectaAbierta(true);
  };

  // Abre la venta directa automáticamente cuando se llega con el acceso directo desde Mesas.
  useEffect(() => {
    if (location.state?.abrirDirecta) {
      abrirDirecta();
      navigate(location.pathname, { replace: true, state: {} });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.state, idDefault]);

  const bascula = useBascula();

  // Peso estable de la bascula en la unidad del producto, o null avisando el motivo
  const pesoParaProducto = (producto, { avisar = true } = {}) => {
    const aviso = (texto) => { if (avisar) notify(texto, 'err'); return null; };
    const lectura = bascula.lectura;
    if (!lectura || lectura.kg == null) return aviso('No hay lectura de la báscula.');
    if (!lectura.estable) return aviso('Espera a que el peso se estabilice.');
    const cantidad = cantidadDesdePeso(producto, lectura.kg);
    if (!cantidad) return aviso('La báscula marca cero: pon el producto encima.');
    if (!(Number(producto.unidad?.factorConversion) > 1)) {
      notify(`La unidad ${producto.unidad?.abreviatura || ''} no admite decimales; ajusta su factor de conversión (ej. 1000) en Unidades de medida.`, 'err');
    }
    return cantidad;
  };

  // Ventana para digitar (o tomar de la báscula) el peso de un producto que se vende por kg/gr/lb.
  // reemplazar=true corrige el peso de la linea (boton de la bascula en el carrito); si no, el peso nuevo
  // se suma a lo que ya se habia pesado de ese producto.
  // El producto recien agregado o sumado sube al inicio del carrito y la lista vuelve arriba para verlo.
  const listaCarritoRef = useRef(null);
  const alFrente = (lista, linea) => {
    requestAnimationFrame(() => { if (listaCarritoRef.current) listaCarritoRef.current.scrollTop = 0; });
    return [linea, ...lista.filter((c) => c.producto.id !== linea.producto.id)];
  };
  // manual=true cuando el cajero digita el peso: desde ahi la bascula ya no lo sobrescribe.
  const [pesando, setPesando] = useState(null); // { producto, valor, reemplazar, previo, manual }
  const buscadorRef = useRef(null);
  const volverAlBuscador = () => requestAnimationFrame(() => buscadorRef.current?.focus());
  const cerrarPeso = () => { setPesando(null); volverAlBuscador(); };
  const abrirPeso = (producto, { reemplazar = false } = {}) => {
    const enCarrito = carrito.find((c) => c.producto.id === producto.id);
    const leido = bascula.lectura?.estable ? pesoParaProducto(producto, { avisar: false }) : null;
    const previo = Number(enCarrito?.cantidad) || 0;
    setPesando({
      producto,
      reemplazar,
      previo: reemplazar ? 0 : previo,
      valor: String(leido || (reemplazar ? enCarrito?.cantidad : '') || ''),
      manual: Boolean(reemplazar && !leido && enCarrito),
    });
  };
  // Con la ventana abierta, el peso estable de la bascula se toma solo (si se pone el producto despues de elegirlo).
  const lecturaBascula = bascula.lectura;
  useEffect(() => {
    if (!pesando || pesando.manual || !lecturaBascula?.estable || lecturaBascula.kg == null) return;
    const cantidad = cantidadDesdePeso(pesando.producto, lecturaBascula.kg);
    if (cantidad && String(cantidad) !== pesando.valor) setPesando((p) => (p && !p.manual ? { ...p, valor: String(cantidad) } : p));
  }, [lecturaBascula, pesando]);
  const precisionPeso = (producto) => (Number(producto.unidad?.factorConversion) > 1 ? Number(producto.unidad.factorConversion) : 1000);
  const cantidadPesada = pesando
    ? Math.round(Number(String(pesando.valor).replace(',', '.')) * precisionPeso(pesando.producto)) / precisionPeso(pesando.producto)
    : 0;
  const confirmarPeso = (e) => {
    e?.preventDefault();
    if (!(cantidadPesada > 0)) return notify('Digita el peso del producto.', 'err');
    const { producto, reemplazar } = pesando;
    const precision = precisionPeso(producto);
    setCarrito((prev) => {
      const existe = prev.find((c) => c.producto.id === producto.id);
      const cantidad = existe && !reemplazar
        ? Math.round(((Number(existe.cantidad) || 0) + cantidadPesada) * precision) / precision
        : cantidadPesada;
      return alFrente(prev, { ...(existe || { producto }), cantidad });
    });
    cerrarPeso();
  };

  const agregarDirecta = (producto) => {
    if (agotado(producto)) return notify(`${producto.nombre} sin inventario`, 'err');
    if (esProductoPesable(producto)) return abrirPeso(producto);
    const factor = Number(producto.unidad?.factorConversion) > 0 ? Number(producto.unidad.factorConversion) : 1;
    const pasoRapido = factor > 1 ? 0.1 : 1;
    setCarrito((prev) => {
      const existe = prev.find((c) => c.producto.id === producto.id);
      return alFrente(prev, existe ? { ...existe, cantidad: Number(existe.cantidad) + pasoRapido } : { producto, cantidad: 1 });
    });
  };

  const cambiarDirecta = (id, delta) => {
    setCarrito((prev) =>
      prev
        .map((c) => (c.producto.id === id ? { ...c, cantidad: Math.round((Number(c.cantidad) + delta) * 1000) / 1000 } : c))
        .filter((c) => c.cantidad > 0)
    );
  };

  const establecerCantidadDirecta = (id, valor) => setCarrito((prev) => prev.map((c) => (
    c.producto.id === id ? { ...c, cantidad: valor === '' ? '' : Number(valor) } : c
  )));

  const pasoUnidad = (producto) => 1 / (Number(producto.unidad?.factorConversion) > 0 ? Number(producto.unidad.factorConversion) : 1);
  const pasoRapidoUnidad = (producto) => (Number(producto.unidad?.factorConversion) || 1) > 1 ? 0.1 : 1;

  // Lineas de la venta directa con la mejor promocion vigente (mismo calculo que el servidor).
  const lineasDirecta = carrito.map((c) => ({ c, ...lineaConPromocion(c.producto, c.producto.precio, Number(c.cantidad) || 0, promociones) }));
  const descuentoDirecta = totalDescuentos(lineasDirecta);
  const totalProductosDirecta = Math.round(lineasDirecta.reduce((s, l) => s + l.total, 0) * 100) / 100;
  const impuestoDirecta = lineasDirecta.reduce((s, l) =>
    s + Math.round(l.total * (Number(l.c.producto.iva) || 0) / (100 + (Number(l.c.producto.iva) || 0))), 0);
  const subtotalDirecta = Math.round((totalProductosDirecta - impuestoDirecta) * 100) / 100;

  // Categorías presentes en el menú: siempre hay una elegida (la primera por defecto).
  // Al buscar por nombre se busca en todas las categorías.
  const categoriasMenu = categoriasOrdenadas(productos);
  const categoriaActiva = categoriasMenu.includes(filtroCat) ? filtroCat : categoriasMenu[0] || '';
  const textoBusqueda = busquedaProd.trim().toLowerCase();
  const productosMenu = productos.filter((p) => {
    if (textoBusqueda) {
      return p.nombre.toLowerCase().includes(textoBusqueda) || (p.codigo || '').toLowerCase().includes(textoBusqueda)
        || (p.codigoBarras || '').toLowerCase().includes(textoBusqueda);
    }
    return (p.categoria?.nombre || 'Sin categoría') === categoriaActiva;
  });

  // Enter en el buscador (o el lector de codigo de barras, que digita el codigo y Enter): agrega el producto
  // cuyo codigo de barras o referencia coincide exacto; si la busqueda deja un solo producto, agrega ese.
  const agregarPorCodigo = () => {
    const texto = busquedaProd.trim().toLowerCase();
    if (!texto) return;
    const exacto = productos.find((p) => (p.codigoBarras || '').trim().toLowerCase() === texto)
      || productos.find((p) => (p.codigo || '').trim().toLowerCase() === texto);
    const producto = exacto || (productosMenu.length === 1 ? productosMenu[0] : null);
    if (!producto) return notify(productosMenu.length ? 'Hay varios productos con ese texto: tócalo en la lista' : `No hay ningún producto con el código ${busquedaProd.trim()}`, 'err');
    agregarDirecta(producto);
    setBusquedaProd('');
  };

  // Propina de la venta directa: sugerida al 10% mientras no se digite otra.
  const propDirecta = sinPropinaDirecta ? 0 : propinaDirecta !== '' ? Math.max(0, Number(propinaDirecta) || 0) : sugPropina(totalProductosDirecta);
  const totalPagarDirecta = totalProductosDirecta + propDirecta;

  // Condición del cliente seleccionado en la venta directa (crédito/contado según Clientes)
  const cliDirecta = clienteDe(cliente);
  const clienteCreditoDirecta = cliDirecta?.condicionPago === 'CREDITO';
  const creditoDirecta = clienteCreditoDirecta && contadoDirecta !== String(cliente);
  const cupoExcedidoDirecta = creditoDirecta && cliDirecta.creditoCupo != null && totalProductosDirecta > cliDirecta.creditoCupo;

  // --- Ventas congeladas (se guardan sin facturar para atender a otro cliente) ---
  const congelarDirecta = async () => {
    if (carrito.length === 0) return notify('Agrega al menos un producto', 'err');
    try {
      const nueva = await api.post('/ventas-congeladas', {
        electronica,
        cliente,
        pago: pagosDirecta.pagos[0]?.formaPago || 'EFECTIVO',
        items: carrito,
        // Todos los pagos cargados (cualquier medio y valor), lo recibido, la propina y la sucursal del cliente.
        datos: { pagos: pagosDirecta, propina: propinaDirecta, sinPropina: sinPropinaDirecta, sucursal: sucursalDirecta || '', contado: contadoDirecta === String(cliente) },
      });
      setCongeladas((actuales) => [nueva, ...actuales]);
      setDirectaAbierta(false);
      notify('Venta congelada');
    } catch (e) {
      notify(e.message, 'err');
    }
  };

  const reanudarCongelada = async (c) => {
    try {
      setFormasPagoMaestro(await api.get('/formas-pago'));
      await api.del(`/ventas-congeladas/${c.id}?electronica=${electronica}`);
      const datos = c.datos || {};
      setCarrito(c.items);
      setCliente(c.cliente || idDefault);
      setPagosDirecta(datos.pagos && Array.isArray(datos.pagos.pagos) ? { recibe: datos.pagos.recibe ?? '', pagos: datos.pagos.pagos } : { recibe: '', pagos: [] });
      setPropinaDirecta(datos.propina ?? '');
      setSinPropinaDirecta(datos.sinPropina ?? true);
      setSucursalDirecta(datos.sucursal || '');
      setContadoDirecta(datos.contado ? String(c.cliente || idDefault) : '');
      setCongeladas((actuales) => actuales.filter((x) => x.id !== c.id));
      setDirectaAbierta(true);
    } catch (e) {
      notify(e.message, 'err');
    }
  };

  const eliminarCongelada = async (c) => {
    if (!confirm('¿Eliminar esta venta congelada?')) return;
    try {
      await api.del(`/ventas-congeladas/${c.id}?electronica=${electronica}`);
      setCongeladas((actuales) => actuales.filter((x) => x.id !== c.id));
    } catch (e) {
      notify(e.message, 'err');
    }
  };

  const facturarDirecta = async () => {
    if (!centroFacturacion) return notify('No tienes un centro de operaciones asignado para facturar. Contacta al administrador.', 'err');
    if (!tipoFactura) return notify(`Configura el tipo de documento ${claseDocumento}.`, 'err');
    if (!apertura) return notify('Abre la caja antes de facturar', 'err');
    if (carrito.length === 0) return notify('Agrega al menos un producto', 'err');
    if (carrito.some((item) => {
      const cantidad = Number(item.cantidad);
      const factor = Number(item.producto.unidad?.factorConversion) > 0 ? Number(item.producto.unidad.factorConversion) : 1;
      return !Number.isFinite(cantidad) || cantidad <= 0 || Math.abs(cantidad * factor - Math.round(cantidad * factor)) > 0.000001;
    })) return notify('Revisa las cantidades: deben coincidir con la precisión de su unidad.', 'err');
    const cli = clienteDe(cliente);

    // Cliente a crédito: se factura a crédito, sin exigir efectivo; valida el cupo máximo.
    if (creditoDirecta) {
      if (cli.creditoCupo != null && totalProductosDirecta > cli.creditoCupo) {
        return notify(`El total (${money(totalProductosDirecta)}) supera el cupo de crédito de ${cli.nombre} (${money(cli.creditoCupo)})`, 'err');
      }
      const ventana = abrirVentanaVacia();
      setFacturandoDirecta(true);
      try {
        const factura = await api.post('/facturas/directa', {
          items: carrito.map((c) => ({ productoId: c.producto.id, cantidad: c.cantidad })),
          electronica,
          ...contextoDocumento,
          metodoPago: etiquetaCredito(cli),
          clienteId: cliente || null,
          sucursalClienteId: sucursalIdPara(cliente, sucursalDirecta),
          credito: true,
          creditoDias: cli.creditoDias ?? null,
        });
        notify(`Factura #${factura.id} a crédito: ${money(factura.total)}`);
        setSel({ ...factura, _recibido: null });
        setDirectaAbierta(false);
        await imprimirGenerada(factura, null, ventana);
        await cargar();
        await avisarRecogida();
      } catch (e) {
        ventana?.close();
        notify(e.message, 'err');
        revisarRecogida();
      } finally {
        setFacturandoDirecta(false);
      }
      return;
    }

    const resumen = resumirPagos(pagosDirecta.pagos, totalPagarDirecta, mediosActivos);
    if (pagosDirecta.recibe !== '' || !resumen.valido) return notify('Asigna los importes a las formas de pago hasta cubrir el total', 'err');
    const ventana = abrirVentanaVacia();
    setFacturandoDirecta(true);
    try {
      const factura = await api.post('/facturas/directa', {
        items: carrito.map((c) => ({ productoId: c.producto.id, cantidad: c.cantidad })),
        electronica,
        ...contextoDocumento,
        metodoPago: etiquetaPagos(pagosDirecta.pagos, totalPagarDirecta, undefined, mediosActivos),
        pagos: resumen.aplicados,
        clienteId: (cliente ?? idDefault) || null,
        sucursalClienteId: sucursalIdPara(cliente ?? idDefault, sucursalDirecta),
        propina: propDirecta,
      });
      notify(`Factura #${factura.id} generada: ${money(factura.total)}`);
      const recDirecta = pagosDirecta.pagos.some((pago) => esPagoEfectivo(pago.formaPago, mediosActivos)) ? resumen.recibido : null;
      setSel({ ...factura, _recibido: recDirecta });
      setDirectaAbierta(false);
      await imprimirGenerada(factura, recDirecta != null ? { recibido: recDirecta, vuelto: resumen.vuelto } : null, ventana);
      await cargar();
      await avisarRecogida();
    } catch (e) {
      ventana?.close();
      notify(e.message, 'err');
      revisarRecogida();
    } finally {
      setFacturandoDirecta(false);
    }
  };

  return (
    <div>
      <div className="row between" style={{ flexWrap: 'wrap', gap: 10 }}>
        <div>
          <h1>{electronica ? 'Facturación' : 'Factura de venta'}</h1>
          <p className="subtitle">Cobra los pedidos abiertos y consulta el historial de ventas.</p>
        </div>
        {centrosAsignados.length > 0 && (
          <div className="field" style={{ minWidth: 280, maxWidth: 520, flex: '1 1 280px', marginBottom: 0 }}>
            <label>Compañía y centro para facturar</label>
            <select value={centroOperacionCodigo} onChange={(e) => { setCentroSeleccionadoManualmente(true); setCentroOperacionCodigo(e.target.value); }}>
              {centrosAsignados.map((centro) => (
                <option key={centro.codigo} value={centro.codigo}>
                  {centro.companiaCodigo} · {centro.compania?.razonSocial || ''} · {centro.codigo} · {centro.descripcion}
                </option>
              ))}
            </select>
          </div>
        )}
        <ImpresoraEquipo />
        <button className="btn btn-primary" disabled={!tipoFactura || !centroFacturacion} title={tipoFactura ? 'Factura directa' : `Configura el tipo de documento ${claseDocumento}`} onClick={abrirDirecta}><Icon name="cart" size={16} /> Factura directa</button>
      </div>
      {!centrosAsignados.length && <p className="mini" role="alert">No tienes compañías o centros de operaciones asignados. Contacta al administrador.</p>}
      {centroFacturacion && !tipoFactura && <p className="mini" role="alert">La compañía {centroFacturacion.companiaCodigo} y el centro {centroFacturacion.codigo} no tienen configurado un tipo de documento {claseDocumento} con rango disponible.</p>}

      {/* Caja: para facturar debe haber una apertura con base (para dar vueltos) */}
      {apertura ? (
        <div className="card" style={{ marginBottom: 16, borderLeft: '4px solid var(--green)' }}>
          <div className="row between" style={{ flexWrap: 'wrap', gap: 8 }}>
            <div>
              <Icon name="cash" size={16} /> <b>Caja abierta</b>{apertura.caja?.nombre ? ` · ${apertura.caja.nombre}` : ''} — base <b>{money(apertura.valorInicial)}</b>
              <span className="mini" style={{ marginLeft: 8 }}>desde {fecha(apertura.fechaApertura)}</span>
            </div>
            <div style={{ position: 'relative', flex: '1 1 220px', maxWidth: 320 }}>
              <input
                type="search"
                aria-label="Buscar mesa o pedido por facturar"
                placeholder="Buscar mesa, mesera o cliente…"
                value={busquedaMesa}
                onChange={(e) => setBusquedaMesa(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') setBusquedaMesa('');
                  // Enter con un solo resultado abre su cobro.
                  if (e.key === 'Enter' && textoMesa && pendientesVista.length === 1) abrirCobro(pendientesVista[0]);
                }}
              />
            </div>
            <div className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <IndicadorRecogida estado={recogida.estado} onClick={abrirRecogida} />
              <button className="btn btn-sm" onClick={() => navigate('/caja')}>Ir a Caja</button>
              <button className="btn btn-sm" onClick={abrirRecogida}>Recogida parcial</button>
              {puede('caja.cerrar') && (
                <button className="btn btn-sm btn-primary" onClick={() => setCerrandoCaja(true)}>Cerrar caja</button>
              )}
            </div>
          </div>
        </div>
      ) : (
        <div className="card" style={{ marginBottom: 16, borderLeft: '4px solid var(--primary)' }}>
          <div className="row between" style={{ flexWrap: 'wrap', gap: 8 }}>
            <div>
              <h3 style={{ margin: 0, display: 'inline-flex', alignItems: 'center', gap: 8 }}><Icon name="lock" size={18} /> Caja cerrada</h3>
              <p className="subtitle" style={{ margin: '4px 0 0' }}>
                El primer paso del cajero es abrir la caja. Ve al módulo <b>Caja</b> y registra la base con la que inicias.
              </p>
            </div>
            {puede('caja.abrir')
              ? <button className="btn btn-primary" onClick={() => navigate('/caja')}><Icon name="cash" size={16} /> Ir a Caja para abrir</button>
              : <span className="login-error" style={{ margin: 0 }}>Pide a un cajero o administrador que abra la caja.</span>}
          </div>
        </div>
      )}

      {/* Modal de cierre de caja con cuadre */}
      <RecogidaCaja aperturaId={aperturaId} control={recogida} />
      {cerrandoCaja && apertura && (
        <CierreCajaModal
          apertura={apertura}
          onClose={() => setCerrandoCaja(false)}
          onCerrada={() => { setCerrandoCaja(false); setApertura(null); cargar(); }}
        />
      )}

      {/* Ventas congeladas (en espera de pago) */}
      {congeladas.length > 0 && (
        <div className="card" style={{ marginBottom: 20 }}>
          <h3 style={{ marginTop: 0, display: 'inline-flex', alignItems: 'center', gap: 8 }}><Icon name="freeze" size={18} /> Ventas congeladas ({congeladas.length})</h3>
          <div className="cards-grid">
            {congeladas.map((c) => {
              const total = c.items.reduce((s, it) => s + it.producto.precio * it.cantidad, 0);
              const nombreCli = clientes.find((x) => String(x.id) === String(c.cliente))?.nombre || 'Consumidor Final';
              return (
                <div key={c.id} className="card" style={{ background: 'var(--panel-2)' }}>
                  <div className="row between">
                    <div style={{ fontWeight: 700 }}>{nombreCli}</div>
                    <span className="badge blue">{money(total)}</span>
                  </div>
                  <div className="mini" style={{ margin: '4px 0 8px' }}>{fecha(c.createdAt)}</div>
                  {c.datos?.pagos?.pagos?.length > 0 && (
                    <div className="mini" style={{ marginBottom: 6 }}>
                      Pagos: {c.datos.pagos.pagos.map((p) => `${mediosActivos.find((m) => m.codigo === p.formaPago)?.nombre || p.formaPago} ${money(Number(p.monto) || 0)}`).join(' + ')}
                    </div>
                  )}
                  <div style={{ marginBottom: 10 }}>
                    {c.items.map((it) => (
                      <div key={it.producto.id} className="mini" style={{ textTransform: 'uppercase' }}>
                        {it.cantidad}× {it.producto.nombre}
                      </div>
                    ))}
                  </div>
                  <div className="row" style={{ gap: 6 }}>
                    <button className="btn btn-primary btn-sm" style={{ flex: 1 }} onClick={() => reanudarCongelada(c)}>
                      Reanudar
                    </button>
                    <button className="btn btn-red btn-sm" title="Quitar" onClick={() => eliminarCongelada(c)}><Icon name="close" size={16} /></button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Pedidos por facturar */}
      <div className="card" style={{ marginBottom: 20 }}>
        <h3 style={{ marginTop: 0 }}>Por facturar ({textoMesa ? `${pendientesVista.length} de ${pendientes.length}` : pendientes.length})</h3>
        {pendientes.length === 0 ? (
          <p className="empty">No hay pedidos abiertos.</p>
        ) : pendientesVista.length === 0 ? (
          <p className="empty">Ninguna mesa o pedido coincide con «{busquedaMesa.trim()}». <button type="button" className="btn btn-sm" onClick={() => setBusquedaMesa('')}>Ver todos</button></p>
        ) : (
          <div className="cards-grid" style={{ alignItems: 'stretch' }}>
            {pendientesVista.map((p) => {
              const totalP = totalPedido(p);
              const esDomi = p.tipo === 'DOMICILIO';
              const nombreCli = p.clienteRel?.nombre || p.cliente || 'Consumidor Final';
              // Sin cliente asociado se muestra el NIT estándar DIAN del consumidor final.
              const cedulaCli = p.clienteRel?.documento || clienteDefault?.documento || '222222222222';
              // El domicilio guarda el codigo del medio de pago (EFE, DAT…); los antiguos guardaban el nombre.
              const medioDomi = mediosActivos.find((m) => m.codigo === p.metodoPago);
              const metodoDomi = medioDomi?.nombre || p.metodoPago || 'Efectivo';
              return (
              <div key={p.id} className="factura-card">
                {/* 1. Tipo de pedido / trazabilidad */}
                <div className="fc-trace">
                  {esDomi ? (
                    <>
                      <div><span className="fc-k">Entrada del día</span><strong>#{String(p.consecutivoDia || 0).padStart(3, '0')}</strong></div>
                      <div><span className="fc-k">N° Pedido</span><strong>#{p.id}</strong></div>
                    </>
                  ) : (
                    <>
                      <div><span className="fc-k">Mesa</span><strong>N° {p.mesa?.numero ?? '—'}</strong></div>
                      <div><span className="fc-k">Mesera</span><strong>{p.mesera?.nombre || '—'}</strong></div>
                    </>
                  )}
                </div>

                {/* 2. Información del cliente */}
                <div className="fc-sec">
                  <div className="fc-sec-title">Cliente</div>
                  <div className="fc-cli">{nombreCli}</div>
                  <div className="mini">CC/NIT: {cedulaCli || '—'}</div>
                  {esDomi && (p.telefonoEntrega || p.direccionEntrega || p.clienteRel?.telefono || p.clienteRel?.direccion) && (
                    <div className="mini">{(p.direccionEntrega || p.telefonoEntrega
                      ? [p.telefonoEntrega, p.direccionEntrega, p.barrioEntrega]
                      : [p.clienteRel?.telefono, p.clienteRel?.direccion, p.clienteRel?.barrio]).filter(Boolean).join(' · ')}</div>
                  )}
                </div>

                {/* 3. Detalle del pedido */}
                <div className="fc-sec fc-detalle">
                  <div className="fc-sec-title">Detalle del pedido</div>
                  {p.items.map((it) => (
                    <div key={it.id} className="fc-item">
                      <span className="fc-item-cant">{it.cantidad}×</span>
                      <span className="fc-item-nom">{it.producto?.nombre}</span>
                      <span className="fc-item-val">{money(it.precioUnit * it.cantidad)}</span>
                    </div>
                  ))}
                  {p.editado && (
                    <div className="fc-editado">
                      <span className="badge orange">EDITADO</span>
                      {p.cambios && <pre className="cambios-log">{p.cambios}</pre>}
                    </div>
                  )}
                </div>

                {/* 4. Método de pago */}
                <div className="fc-sec">
                  <div className="fc-sec-title">Método de pago</div>
                  <div className="fc-metodo">
                    <Icon name={esDomi && (medioDomi ? medioDomi.icono === 'card' : /TARJETA/i.test(metodoDomi)) ? 'card' : 'cash'} size={15} />
                    {esDomi ? metodoDomi : 'Se define al cobrar'}
                  </div>
                </div>

                {/* Footer fijo */}
                <div className="fc-foot">
                  <div className="total-line grand"><span>Total</span><span>{money(totalP)}</span></div>
                  <div className="fc-acciones">
                    <button className="btn btn-green" onClick={() => imprimirPrefactura(p)}>
                      <Icon name="receipt" size={16} /> Prefactura
                    </button>
                    <button className="btn btn-primary" onClick={() => abrirCobro(p)}>
                      <Icon name="cash" size={17} /> Facturar
                    </button>
                  </div>
                </div>
              </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Modal POS de cobro */}
      {cobrando && (() => {
        const p = cobrando;
        const esDomi = p.tipo === 'DOMICILIO';
        const { subtotal, impuesto, total: totalP } = totalesPedido(p);
        const cliCredId = (clientesSel[p.id] ?? idDefault) || null;
        const cliCred = clienteDe(cliCredId);
        const clienteCredito = cliCred?.condicionPago === 'CREDITO';
        const credito = cobraCredito(p.id, cliCredId);
        const cupoExcedido = credito && cliCred.creditoCupo != null && totalP > cliCred.creditoCupo;
        const cobrarPropina = propinaOn[p.id] !== false;
        const propP = !cobrarPropina
          ? 0
          : (propinas[p.id] !== undefined ? Math.max(0, Number(propinas[p.id]) || 0) : sugPropina(totalP));
        const totalPagarP = totalP + propP;
        const nombreCli = p.clienteRel?.nombre || p.cliente || 'Consumidor Final';
        const nPartes = Math.max(2, Math.min(12, Number(cantidadPartes) || 2));
        const itemsP = itemsConPromocion(p.items, promociones);
        const descuentoP = totalDescuentos(itemsP);
        const importesLineas = itemsP.map((item) => item.precioUnit * item.cantidad);
        const totalBruto = importesLineas.reduce((suma, valor) => suma + valor, 0);
        const asignacionesVisibles = itemsP.map((item) => ({
          item,
          cantidades: (asignacionesDivision[item.id]?.length === nPartes
            ? asignacionesDivision[item.id]
            : [item.cantidad, ...Array.from({ length: nPartes - 1 }, () => 0)]).map(Number),
        }));
        const totalesAntesPropina = modoDivision === 'IGUALES'
          ? Array.from({ length: nPartes }, (_, indice) => indice === nPartes - 1
            ? Math.round((totalBruto - Math.round(totalBruto / nPartes * 100) / 100 * (nPartes - 1)) * 100) / 100
            : Math.round(totalBruto / nPartes * 100) / 100)
          : Array.from({ length: nPartes }, (_, indice) => Math.round(asignacionesVisibles.reduce((suma, linea) => {
            const bruto = linea.item.precioUnit * linea.cantidades[indice];
            return suma + bruto;
          }, 0) * 100) / 100);
        const basePropinaPartes = totalesAntesPropina.reduce((suma, valor) => suma + valor, 0);
        const propinaPartes = totalesAntesPropina.map((valor, indice) => indice === nPartes - 1
          ? Math.round((propP - totalesAntesPropina.slice(0, -1).reduce((suma, base) => suma + (basePropinaPartes ? Math.round(propP * base / basePropinaPartes * 100) / 100 : 0), 0)) * 100) / 100
          : (basePropinaPartes ? Math.round(propP * valor / basePropinaPartes * 100) / 100 : Math.round(propP / nPartes * 100) / 100));
        const totalesPartes = totalesAntesPropina.map((total, indice) => total + propinaPartes[indice]);
        const pagosDivididosTotal = pagosDivision.reduce((suma, pago) => suma + (Number(pago.monto) || 0), 0);
        const asignacionesCompletas = modoDivision !== 'PRODUCTOS' || asignacionesVisibles.every(({ item, cantidades }) => {
          const factor = Number(item.producto?.unidad?.factorConversion) > 0 ? Number(item.producto.unidad.factorConversion) : 1;
          const cantidadesBase = cantidades.map((cantidad) => Math.round(Number(cantidad || 0) * factor));
          return cantidades.length === nPartes
            && cantidades.every((cantidad, indice) => Number(cantidad) >= 0
              && Math.abs(Number(cantidad) * factor - cantidadesBase[indice]) < 0.000001)
            && cantidadesBase.reduce((suma, cantidad) => suma + cantidad, 0) === Math.round(item.cantidad * factor);
        })
          && (modoDivision !== 'PRODUCTOS' || Array.from({ length: nPartes }, (_, indice) =>
            asignacionesVisibles.some(({ cantidades }) => cantidades[indice] > 0)).every(Boolean));
        return (
          <div className="modal-overlay" {...overlayCierre(() => setCobrando(null))}>
            <div className="modal cobro-modal" onClick={(e) => e.stopPropagation()}>
              <div className="modal-head">
                <h3 style={{ margin: 0, display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                  <Icon name="cash" size={20} /> Cobrar {esDomi
                    ? `Domicilio · Entrada #${String(p.consecutivoDia || 0).padStart(3, '0')}`
                    : `Mesa ${p.mesa?.numero}`}
                </h3>
                <button className="btn btn-sm" title="Cerrar" onClick={() => setCobrando(null)}><Icon name="close" size={18} /></button>
              </div>

              <div className="cobro-grid">
                {/* Resumen del pedido */}
                <div className="cobro-resumen">
                  <div className="fc-sec-title">Pedido</div>
                  <div className="mini" style={{ marginBottom: 6 }}>
                    {esDomi ? `Pedido #${p.id}` : `Mesera ${p.mesera?.nombre || '—'}`}
                  </div>
                  <div className="fc-cli">{nombreCli}</div>
                  <div className="cobro-items">
                    {itemsP.map((it) => (
                      <div key={it.id}>
                        <div className="fc-item">
                          <span className="fc-item-cant">{it.cantidad}×</span>
                          <span className="fc-item-nom">{it.producto?.nombre}</span>
                          <span className="fc-item-val">{money(it.precioOriginal * it.cantidad)}</span>
                        </div>
                        {it.descuento > 0 && (
                          <div className="fc-item promo-linea">
                            <span className="fc-item-cant" />
                            <span className="fc-item-nom">Promo {it.promocion}</span>
                            <span className="fc-item-val">−{money(it.descuento)}</span>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                  {descuentoP > 0 && <div className="total-line promo-linea"><span>Ahorro en promociones</span><span>−{money(descuentoP)}</span></div>}
                  <div className="total-line"><span>Subtotal</span><span>{money(subtotal)}</span></div>
                  {impuesto > 0 && <div className="total-line"><span>IVA</span><span>{money(impuesto)}</span></div>}
                  {propP > 0 && <div className="total-line"><span>Propina</span><span>{money(propP)}</span></div>}
                  <div className="total-line grand"><span>Total a pagar</span><span>{money(totalPagarP)}</span></div>
                  <button
                    type="button"
                    className="btn"
                    style={{ width: '100%', marginTop: 14 }}
                    onClick={() => {
                      // La cortesia sale a nombre del cliente elegido en el cobro.
                      const clienteId = (clientesSel[p.id] ?? idDefault) || null;
                      const elegido = clientes.find((x) => String(x.id) === String(clienteId));
                      setCortesiaPedido({ pedido: p, motivo: '', clienteId, clienteNombre: (elegido?.nombre || 'CONSUMIDOR FINAL').toUpperCase() });
                    }}
                  >
                    🎁 Cortesía
                  </button>
                </div>

                {/* Panel de pago POS */}
                <div className="cobro-pago">
                  <div className="field">
                    <label>Cliente</label>
                    <ClientePicker
                      clientes={clientes}
                      value={clientesSel[p.id] ?? idDefault}
                      onChange={(id) => { setClientesSel({ ...clientesSel, [p.id]: id }); setSucursalesSel({ ...sucursalesSel, [p.id]: '' }); }}
                      onCreated={cargar}
                    />
                  </div>
                  <SelectorSucursal
                    cliente={clienteDe(clientesSel[p.id] ?? idDefault)}
                    value={sucursalIdPara(clientesSel[p.id] ?? idDefault, sucursalesSel[p.id]) || ''}
                    onChange={(id) => setSucursalesSel({ ...sucursalesSel, [p.id]: id })}
                  />
                  {clienteCredito && (
                    <SelectorCondicion
                      contado={!credito}
                      dias={cliCred.creditoDias}
                      onChange={(contado) => {
                        setContadoPedidos((actual) => ({ ...actual, [p.id]: contado ? String(cliCredId) : '' }));
                        if (!contado) setDividirCuenta(false);
                      }}
                    />
                  )}
                  {!credito && (
                    <button
                      type="button"
                      className={`btn btn-sm cobro-dividir-toggle${dividirCuenta ? ' is-active' : ''}`}
                      onClick={() => setDividirCuenta((actual) => !actual)}
                    >
                      <Icon name="shuffle" size={16} /> {dividirCuenta ? 'Volver a cobro normal' : 'Dividir cuenta'}
                    </button>
                  )}
                  {dividirCuenta && !credito ? (
                    <>
                      <div className="field">
                        <label>Forma de división</label>
                        <div className="split-segmented">
                          <button type="button" className={modoDivision === 'IGUALES' ? 'is-active' : ''} onClick={() => setModoDivision('IGUALES')}>Partes iguales</button>
                          <button type="button" className={modoDivision === 'PRODUCTOS' ? 'is-active' : ''} onClick={() => setModoDivision('PRODUCTOS')}>Por productos</button>
                        </div>
                      </div>
                      <div className="field">
                        <label>Personas</label>
                        <select
                          value={cantidadPartes}
                          onChange={(e) => {
                            const nuevaCantidad = Number(e.target.value);
                            setCantidadPartes(nuevaCantidad);
                            setAsignacionesDivision({});
                            setPagosDivision(Array.from({ length: nuevaCantidad }, (_, indice) => ({
                              formaPago: medioPorParte(indice),
                              monto: '',
                            })));
                          }}
                        >
                          {Array.from({ length: 11 }, (_, indice) => indice + 2).map((cantidad) => (
                            <option key={cantidad} value={cantidad}>{cantidad} personas</option>
                          ))}
                        </select>
                      </div>
                      {modoDivision === 'PRODUCTOS' && (
                        <div className="divide-productos">
                          <div className="fc-sec-title">Asigna las unidades de cada producto</div>
                          {asignacionesVisibles.map(({ item, cantidades }) => (
                            <div className="divide-producto" key={item.id}>
                              <div className="divide-producto__titulo">{item.producto?.nombre} <span>({item.cantidad})</span></div>
                              <div className="divide-cantidades">
                                {cantidades.map((cantidad, indice) => (
                                  <label key={`${item.id}-${indice}`}>
                                    <span>Parte {indice + 1}</span>
                                    <input
                                      type="number"
                                      min="0"
                                      max={item.cantidad}
                                      step={pasoUnidad(item.producto)}
                                      value={cantidad}
                                      onChange={(e) => {
                                        const siguiente = [...cantidades];
                                        siguiente[indice] = Math.max(0, Math.min(item.cantidad, Number(e.target.value) || 0));
                                        setAsignacionesDivision((actuales) => ({ ...actuales, [item.id]: siguiente }));
                                      }}
                                    />
                                  </label>
                                ))}
                              </div>
                            </div>
                          ))}
                          {!asignacionesCompletas && <div className="mini" style={{ color: 'var(--red)' }}>Asigna todas las unidades y deja al menos un producto en cada parte.</div>}
                        </div>
                      )}
                      <div className="divide-preview">
                        {totalesPartes.map((totalParte, indice) => (
                          <div className="total-line" key={indice}><span>Parte {indice + 1}</span><strong>{money(totalParte)}</strong></div>
                        ))}
                      </div>
                      <div className="field">
                        <label>Documentos</label>
                        <select
                          value={emisionDivision}
                          onChange={(e) => {
                            const emision = e.target.value;
                            setEmisionDivision(emision);
                            setPagosDivision(totalesPartes.map((monto, indice) => ({
                              formaPago: medioPorParte(indice),
                              monto: monto.toFixed(2),
                            })));
                          }}
                        >
                          <option value="SEPARADAS">Una factura por parte</option>
                          <option value="UNA">Una factura con pagos separados</option>
                        </select>
                      </div>
                      <div className="divide-pagos">
                        <div className="fc-sec-title">{emisionDivision === 'UNA' ? 'Pagos por persona' : 'Pago de cada factura'}</div>
                        {Array.from({ length: nPartes }, (_, indice) => {
                          const pago = pagosDivision[indice] || { formaPago: medioPorParte(indice), monto: '' };
                          return (
                            <div className="divide-pago" key={indice}>
                              <span>Parte {indice + 1}</span>
                              <select
                                value={pago.formaPago}
                                aria-label={`Medio de pago de la parte ${indice + 1}`}
                                style={!pago.formaPago ? { borderColor: 'var(--red)' } : undefined}
                                onChange={(e) => setPagosDivision((anteriores) => anteriores.map((actual, i) => i === indice ? { ...actual, formaPago: e.target.value } : actual))}
                              >
                                {!mediosActivos.some((medio) => medio.codigo === pago.formaPago) && <option value="">Seleccione el medio…</option>}
                                {mediosActivos.map((medio) => <option key={medio.codigo} value={medio.codigo}>{medio.nombre}</option>)}
                              </select>
                              <input
                                type="number"
                                min="0"
                                step="0.01"
                                aria-label={`Monto pagado de parte ${indice + 1}`}
                                value={pago.monto}
                                onChange={(e) => setPagosDivision((anteriores) => anteriores.map((actual, i) => i === indice ? { ...actual, monto: e.target.value } : actual))}
                              />
                            </div>
                          );
                        })}
                        <div className="total-line"><span>Pagos</span><strong>{money(pagosDivididosTotal)}</strong></div>
                        <div className="mini">{modoDivision === 'IGUALES'
                          ? 'Los pagos deben sumar el total; si una persona paga más y otra menos, cada factura sale por lo que pagó cada una.'
                          : emisionDivision === 'UNA' ? 'Los pagos deben cubrir el total de la factura.' : 'Cada pago debe cubrir el total de su factura.'} Elige el medio con que pagó cada persona.</div>
                      </div>
                      <button
                        className="btn btn-green cobro-btn"
                        disabled={procesando === p.id || !mediosActivos.length || !asignacionesCompletas || pagosDivision.length !== nPartes || pagosDivision.some((pago, indice) => {
                          if (!mediosActivos.some((medio) => medio.codigo === pago.formaPago)) return true;
                          if (!(Number(pago.monto) > 0)) return true;
                          if (modoDivision === 'IGUALES') return false;
                          const esperado = totalesPartes[indice];
                          return Math.abs((Number(pago.monto) || 0) - esperado) > 0.01;
                        }) || (modoDivision === 'IGUALES' && Math.abs(pagosDivididosTotal - totalesPartes.reduce((suma, valor) => suma + valor, 0)) >= 1)}
                        onClick={() => facturarDividido(p)}
                      >
                        <Icon name="cash" size={17} /> Dividir y facturar {money(totalesPartes.reduce((suma, valor) => suma + valor, 0))}
                      </button>
                    </>
                  ) : credito ? (
                    <>
                      <div className="field">
                        {cliCred.creditoCupo != null && (
                          <div className="mini" style={{ marginTop: 6 }}>Cupo máximo: {money(cliCred.creditoCupo)}</div>
                        )}
                        {cupoExcedido && (
                          <div className="mini" style={{ color: 'var(--red)', marginTop: 4 }}>
                            El total supera el cupo de crédito del cliente.
                          </div>
                        )}
                      </div>
                      <button
                        className="btn btn-green cobro-btn"
                        disabled={procesando === p.id || cupoExcedido}
                        onClick={() => facturar(p)}
                      >
                        <Icon name="receipt" size={16} /> Facturar a crédito {money(totalP)}
                      </button>
                    </>
                  ) : (
                    <>
                      <label className="pago-mixto-check">
                        <input
                          type="checkbox"
                          checked={cobrarPropina}
                          onChange={(e) => setPropinaOn({ ...propinaOn, [p.id]: e.target.checked })}
                        />
                        Cobrar propina (10% sugerido)
                      </label>
                      {cobrarPropina && (
                        <div className="field">
                          <label>Propina</label>
                          <input
                            type="number"
                            min="0"
                            placeholder={String(sugPropina(totalP))}
                            value={propinas[p.id] ?? String(sugPropina(totalP))}
                            onChange={(e) => setPropinas({ ...propinas, [p.id]: e.target.value })}
                          />
                        </div>
                      )}
                      <div className="total-line" style={{ marginBottom: 6 }}>
                        <span>Total a pagar</span><span>{money(totalPagarP)}</span>
                      </div>
                      <PagosMultiples
                        formas={mediosActivos}
                        value={pagosPedidos[p.id]}
                        onChange={(valor) => setPagosPedidos((actuales) => ({ ...actuales, [p.id]: valor }))}
                        total={totalPagarP}
                        sugerido={p.metodoPago?.toUpperCase()}
                      />
                      <button
                        className="btn btn-green cobro-btn"
                        disabled={
                          procesando === p.id ||
                          (pagosPedidos[p.id]?.recibe ?? '') !== '' ||
                          !resumirPagos(pagosPedidos[p.id]?.pagos || [], totalPagarP, mediosActivos).valido
                        }
                        onClick={() => facturar(p)}
                      >
                        <Icon name="cash" size={17} /> Facturar e imprimir {money(totalPagarP)}
                      </button>
                    </>
                  )}
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      <div className="grid grid-2 facturas-grid">
        <div className="card">
          <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
            <h3 style={{ margin: 0 }}>Historial</h3>
            {electronica && (
              <button className="btn btn-sm btn-red" type="button" onClick={enviarPendientesDian} disabled={Boolean(envioMasivo)} title="Envía a la DIAN, en orden, las facturas que aún no tienen validez real">
                {envioMasivo ? `Enviando ${envioMasivo.hechas} de ${envioMasivo.total}…` : 'Enviar pendientes a la DIAN'}
              </button>
            )}
            {!electronica && MARCA.siesa && (
              <button className="btn btn-sm" type="button" onClick={exportarInterfaz} disabled={!facturasFiltradas.length} title="Descargar interfaz contable Excel">
                <Icon name="download" size={16} /> Descargar interfaz
              </button>
            )}
          </div>
          <div className="row" style={{ gap: 8, marginBottom: 12, flexWrap: 'wrap', alignItems: 'flex-end' }}>
            <div className="field" style={{ margin: 0 }}>
              <label>Periodo</label>
              <select value={periodoRapido} onChange={(e) => aplicarRangoRapido(e.target.value)}>
                <option value="hoy">Hoy</option>
                {NOMBRES_MES.map((nombre, i) => (
                  <option key={nombre} value={`${anioActual}-${i + 1}`}>{nombre}</option>
                ))}
                <option value="todas">Todas</option>
                <option value="personalizado">Personalizado</option>
              </select>
            </div>
            <div className="field" style={{ margin: 0 }}>
              <label>Fecha inicial</label>
              <input type="date" value={filtroFecha.desde} onChange={(e) => { setPeriodoRapido('personalizado'); setFiltroFecha((f) => ({ ...f, desde: e.target.value })); }} />
            </div>
            <div className="field" style={{ margin: 0 }}>
              <label>Fecha final</label>
              <input type="date" value={filtroFecha.hasta} onChange={(e) => { setPeriodoRapido('personalizado'); setFiltroFecha((f) => ({ ...f, hasta: e.target.value })); }} />
            </div>
          </div>
          <div className="facturas-historial-scroll">
            <table>
              <thead>
                <tr><th>N°</th><th>Mesa</th><th>Mesera</th><th>NIT / C.C.</th><th>Cliente</th><th>Total</th>{electronica && <th>DIAN</th>}<th>Fecha</th></tr>
              </thead>
              <tbody>
                {facturasFiltradas.map((f) => (
                  <tr key={f.id} style={{ cursor: 'pointer' }} onClick={() => setSel(f)}>
                    <td>
                      <span style={{ whiteSpace: 'nowrap' }}>{numeroVisible(f)}</span>
                      {numeroInternoDistinto(f) && <div className="mini" title="Consecutivo interno del POS">POS: {numeroInternoDistinto(f)}</div>}
                      {f.notasCredito?.length > 0 && <span className="badge orange" style={{ marginLeft: 6 }} title="Con nota crédito">NC</span>}
                      {f.notasDebito?.length > 0 && <span className="badge" style={{ marginLeft: 6 }} title="Con nota débito">ND</span>}
                      {f.retenciones?.length > 0 && <span className="badge gray" style={{ marginLeft: 6 }} title="Con retención">RET</span>}
                    </td>
                    <td>{f.pedido?.mesa?.numero ?? <span className="badge orange">Directa</span>}</td>
                    <td>{vendedorFactura(f) || '—'}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>{documentoCliente(f)}</td>
                    <td>{nombreCliente(f)}</td>
                    <td style={{ fontWeight: 700 }}>{money(f.total)}</td>
                    {electronica && <td>
                      {f.estadoDIAN === 'ACEPTADA' && <span className="badge" style={{ background: 'var(--green-soft)', color: 'var(--green)' }}>{aceptadaEnPruebas(f) ? 'Aceptada (pruebas)' : 'Aceptada'}</span>}
                      {(f.estadoDIAN === 'ERROR' || f.estadoDIAN === 'PRUEBA' || f.estadoDIAN === 'PENDIENTE' || aceptadaEnPruebas(f)) && (
                        <button
                          type="button"
                          className="btn btn-sm btn-red"
                          style={{ marginLeft: f.estadoDIAN === 'ERROR' ? 0 : 6 }}
                          disabled={reenviando === f.id}
                          onClick={(e) => { e.stopPropagation(); reenviarDian(f); }}
                          title="Enviar la factura a la DIAN"
                        >
                          {reenviando === f.id ? 'Enviando…' : f.estadoDIAN === 'ERROR' ? 'Reintentar' : 'Enviar a DIAN'}
                        </button>
                      )}
                      {f.estadoDIAN === 'PRUEBA' && <span className="badge orange" title="Modo prueba: no se envió a la DIAN">Prueba</span>}
                      {f.estadoDIAN === 'PENDIENTE' && <span className="badge orange" title="Pendiente por enviar a la DIAN">Pendiente</span>}
                      {!f.estadoDIAN && <span className="mini" style={{ color: 'var(--muted)' }}>—</span>}
                    </td>}
                    <td className="mini">{new Date(f.createdAt).toLocaleString('es-CO', { timeZone: 'America/Bogota' })}</td>
                  </tr>
                ))}
                {facturasFiltradas.length === 0 && <tr><td colSpan={electronica ? 8 : 7} className="empty">No hay facturas en el rango seleccionado.</td></tr>}
              </tbody>
            </table>
          </div>
        </div>

        <div className="card">
          <h3 style={{ marginTop: 0 }}>Recibo</h3>
          {!sel ? (
            <p className="empty">Selecciona una factura para ver el detalle.</p>
          ) : (
            <div>
              <div style={{ textAlign: 'center', marginBottom: 14 }}>
                {electronica
                  ? <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 6 }}><Logo height={38} /></div>
                  : <div style={{ fontWeight: 700, marginBottom: 6 }}>
                    {sel.compania?.razonSocial
                      ? `${sel.compania.razonSocial} · NIT ${sel.compania.nit}`
                      : EMISOR_VENTA_LOCAL ? `${EMISOR_VENTA_LOCAL.nombre} · NIT ${EMISOR_VENTA_LOCAL.nit}` : empresaRecibo?.razonSocial || MARCA.nombre}
                  </div>}
                <div className="mini">Factura {numeroVisible(sel)} · {fecha(sel.createdAt)}</div>
                <div className="mini">
                  {sel.pedido?.mesa?.numero != null
                    ? `Mesa ${sel.pedido.mesa.numero} · Mesera ${vendedorFactura(sel)}`
                    : `Venta directa${vendedorFactura(sel) ? ` · ${vendedorFactura(sel)}` : ''}`} · {sel.metodoPago}
                </div>
                <div className="mini">Cliente: {nombreCliente(sel)} · {documentoCliente(sel)}</div>
                {sel.cliente?.email && <div className="mini">Correo: {sel.cliente.email}</div>}
              </div>
              {electronica && <div style={{ marginBottom: 12, textAlign: 'center' }}>
                {sel.estadoDIAN === 'ACEPTADA' && (
                  <>
                    <span className="badge" style={{ background: 'var(--green-soft)', color: 'var(--green)' }}>Aceptada por la DIAN</span>
                    {sel.numeroFactus && <div className="mini" style={{ marginTop: 4 }}>N° DIAN: {sel.numeroFactus}</div>}
                    {sel.cufe && <div className="mini" style={{ wordBreak: 'break-all' }}>CUFE: {sel.cufe}</div>}
                    {sel.pdfPath && (
                      <a href={sel.pdfPath} target="_blank" rel="noreferrer" className="btn btn-sm" style={{ marginTop: 6, display: 'inline-block' }}>
                        Ver factura DIAN (PDF)
                      </a>
                    )}
                  </>
                )}
                {sel.estadoDIAN === 'PRUEBA' && (
                  <span className="badge orange">Factura de prueba · no se envió a la DIAN</span>
                )}
                {sel.estadoDIAN === 'PENDIENTE' && (
                  <span className="badge orange">Pendiente por enviar a la DIAN</span>
                )}
                {(sel.estadoDIAN === 'PRUEBA' || sel.estadoDIAN === 'PENDIENTE' || aceptadaEnPruebas(sel)) && (
                  <div>
                    {aceptadaEnPruebas(sel) && <div className="mini" style={{ marginTop: 6 }}>Aceptada solo en el ambiente de pruebas de Factus: no es válida ante la DIAN.</div>}
                    <button type="button" className="btn btn-sm btn-red" style={{ marginTop: 6 }} disabled={reenviando === sel.id} onClick={() => reenviarDian(sel)}>
                      {reenviando === sel.id ? 'Enviando…' : 'Enviar a la DIAN'}
                    </button>
                  </div>
                )}
                {sel.estadoDIAN === 'ERROR' && (
                  <>
                    <span className="badge" style={{ background: 'var(--red-soft)', color: 'var(--red)' }}>Error al reportar a la DIAN</span>
                    <div>
                      <button type="button" className="btn btn-sm btn-red" style={{ marginTop: 6 }} disabled={reenviando === sel.id} onClick={() => reenviarDian(sel)}>
                        {reenviando === sel.id ? 'Enviando…' : 'Reintentar envío a DIAN'}
                      </button>
                    </div>
                  </>
                )}
              </div>}
              {MARCA.siesa && <div style={{ marginBottom: 12, textAlign: 'center' }}>
                <button type="button" className="btn btn-sm" disabled={reenviandoSiesa === sel.id} onClick={() => reenviarSiesa(sel)} title="Envía la factura a Siesa si aún no fue aceptada">
                  {reenviandoSiesa === sel.id ? 'Enviando…' : 'Enviar a Siesa'}
                </button>
              </div>}
              <table>
                <tbody>
                  {sel.pedido?.items?.map((it) => (
                    <tr key={it.id}>
                      <td style={{ textTransform: 'uppercase' }}>{it.cantidad}× {it.producto?.nombre}</td>
                      <td style={{ textAlign: 'right' }}>{money(it.precioUnit * it.cantidad)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div style={{ marginTop: 12 }}>
                <div className="total-line"><span>Subtotal</span><span>{money(sel.subtotal)}</span></div>
                <div className="total-line"><span>Impuesto ({sel.impuestoPct}%)</span><span>{money(sel.impuesto)}</span></div>
                <div className="total-line grand"><span>Total</span><span>{money(sel.total)}</span></div>
                {sel.propina > 0 && (
                  <>
                    <div className="total-line"><span>Propina</span><span>{money(sel.propina)}</span></div>
                    <div className="total-line grand"><span>Total a pagar</span><span>{money(sel.total + sel.propina)}</span></div>
                  </>
                )}
              </div>
              {sel.notasCredito?.length > 0 && (
                <div style={{ marginTop: 12 }}>
                  <div className="mini" style={{ fontWeight: 700, marginBottom: 4 }}>Notas crédito</div>
                  {sel.notasCredito.map((n) => (
                    <div key={n.id} className="total-line">
                      <span>{n.numeroNota || 'NC'}{n.estadoDIAN ? ` · ${n.estadoDIAN}` : ''}</span>
                      <span>−{money(n.total || 0)}</span>
                    </div>
                  ))}
                </div>
              )}
              {sel.notasDebito?.length > 0 && (
                <div style={{ marginTop: 12 }}>
                  <div className="mini" style={{ fontWeight: 700, marginBottom: 4 }}>Notas débito</div>
                  {sel.notasDebito.map((n) => (
                    <div key={n.id} className="total-line">
                      <span>{n.numeroNota || 'ND'}{n.estadoDIAN ? ` · ${n.estadoDIAN}` : ''}</span>
                      <span>+{money(n.total || 0)}</span>
                    </div>
                  ))}
                </div>
              )}
              {sel.retenciones?.length > 0 && (
                <div style={{ marginTop: 12 }}>
                  <div className="mini" style={{ fontWeight: 700, marginBottom: 4 }}>Retenciones</div>
                  {sel.retenciones.map((r) => (
                    <div key={r.id} className="total-line">
                      <span>{r.tipo || 'RET'}{r.porcentaje != null ? ` · ${r.porcentaje}%` : ''}</span>
                      <span>−{money(r.valor || 0)}</span>
                    </div>
                  ))}
                </div>
              )}
              {(sel.notasCredito?.length > 0 || sel.notasDebito?.length > 0 || sel.retenciones?.length > 0) && (
                <div className="total-line grand" style={{ marginTop: 8 }}>
                  <span>Neto</span>
                  <span>{money(
                    sel.total
                    + (sel.notasDebito?.reduce((s, n) => s + (n.total || 0), 0) || 0)
                    - (sel.notasCredito?.reduce((s, n) => s + (n.total || 0), 0) || 0)
                    - (sel.retenciones?.reduce((s, r) => s + (r.valor || 0), 0) || 0)
                  )}</span>
                </div>
              )}
              {devolucionesSel.length > 0 && (
                <div style={{ marginTop: 14, borderTop: '1px dashed var(--border)', paddingTop: 10 }}>
                  <div className="mini" style={{ fontWeight: 700, marginBottom: 6 }}>Devoluciones</div>
                  {devolucionesSel.map((d) => (
                    <div key={d.id} style={{ marginBottom: 10 }}>
                      <div className="mini">
                        {d.prefijo}{d.numero} · {fecha(d.createdAt)} · {d.formaPago} · {d.usuarioNombre || ''}
                      </div>
                      <div className="mini" style={{ fontStyle: 'italic' }}>Motivo: {d.motivo}</div>
                      <table>
                        <tbody>
                          {d.detalle.map((l) => (
                            <tr key={l.id}>
                              <td style={{ textTransform: 'uppercase' }}>{l.cantidad}× {l.productoNombre || l.productoCodigo}</td>
                              <td style={{ textAlign: 'right' }}>−{money(l.total)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      <div className="total-line"><span>Total devuelto</span><span>−{money(d.total)}</span></div>
                    </div>
                  ))}
                  <div className="total-line grand">
                    <span>Neto después de devoluciones</span>
                    <span>{money((sel.total || 0) + (sel.propina || 0) - devolucionesSel.reduce((s, d) => s + (d.total || 0), 0))}</span>
                  </div>
                </div>
              )}
              <button className="btn btn-primary" style={{ width: '100%', marginTop: 16 }} onClick={() => imprimirRecibo(sel, sel._recibido != null && sel._recibido !== '' ? { recibido: sel._recibido } : null, formatoRecibo)}>
                🖨️ Imprimir
              </button>
              {electronica && sel.estadoDIAN === 'ACEPTADA' && sel.numeroFactus && (
                <button className="btn" style={{ width: '100%', marginTop: 8 }} disabled={enviandoCorreo} onClick={async () => {
                  const correo = window.prompt('Correo al que se envía la factura (PDF de la tirilla):', String(sel.cliente?.email || '').toLowerCase());
                  if (correo == null) return;
                  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo.trim())) return notify('Correo inválido', 'err');
                  setEnviandoCorreo(true);
                  try {
                    await enviarFacturaCorreo(sel, { email: correo.trim() });
                    notify(`Factura enviada a ${correo.trim()}`);
                  } catch (e) {
                    notify(e.message, 'err');
                  } finally {
                    setEnviandoCorreo(false);
                  }
                }}>
                  {enviandoCorreo ? 'Enviando…' : '✉️ Enviar al correo'}
                </button>
              )}
              {!sel.credito && sel.apertura?.estado !== 'CERRADA' && (
                <button className="btn" style={{ width: '100%', marginTop: 8 }} onClick={async () => {
                  try { setFormasPagoMaestro(await api.get('/formas-pago')); } catch (e) { return notify(e.message, 'err'); }
                  setCorrigiendoPagos(sel);
                }}>
                  Corregir medios de pago
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {cortesiaPedido && (
        <Modal
          title={`Cortesía · ${cortesiaPedido.pedido.mesa ? `Mesa ${cortesiaPedido.pedido.mesa.numero}` : `Pedido #${cortesiaPedido.pedido.id}`}`}
          subtitle={`A nombre de ${cortesiaPedido.clienteNombre}. La cuenta se cierra sin cobro ni factura, la mesa queda libre y un administrador debe aprobarla.`}
          onClose={() => setCortesiaPedido(null)}
          size="sm"
          footer={(
            <>
              <Button variant="secondary" onClick={() => setCortesiaPedido(null)}>Cancelar</Button>
              <Button variant="primary" loading={procesando === cortesiaPedido.pedido.id} onClick={registrarCortesia}>Registrar cortesía</Button>
            </>
          )}
        >
          <div className="field">
            <label htmlFor="cortesia-motivo">Motivo *</label>
            <textarea id="cortesia-motivo" rows={3} maxLength={200} autoFocus value={cortesiaPedido.motivo}
              onChange={(e) => setCortesiaPedido({ ...cortesiaPedido, motivo: e.target.value })} placeholder="Ej: almuerzo del gerente" />
          </div>
        </Modal>
      )}

      {corrigiendoPagos && (
        <CorregirPagosModal
          factura={corrigiendoPagos}
          medios={mediosActivos}
          electronica={electronica}
          onClose={() => setCorrigiendoPagos(null)}
          onCorregida={async () => {
            setCorrigiendoPagos(null);
            try { setSel({ ...(await api.get(`/facturas/${corrigiendoPagos.id}${electronica ? '' : '?electronica=false'}`)), _recibido: null }); } catch { /* se ve al recargar */ }
            cargar();
          }}
        />
      )}

      {pesando && (
        <div className="modal-overlay" style={{ zIndex: 110, alignItems: 'center' }} {...overlayCierre(cerrarPeso)}>
          <div className="modal" style={{ maxWidth: 420 }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h3 style={{ margin: 0, display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                <Icon name="bascula" size={18} /> Peso del producto
              </h3>
              <button className="btn btn-sm" title="Cerrar" onClick={cerrarPeso}><Icon name="close" size={18} /></button>
            </div>
            <form onSubmit={confirmarPeso}>
              <div style={{ fontWeight: 700, textTransform: 'uppercase' }}>{pesando.producto.nombre}</div>
              <div className="mini" style={{ marginBottom: 12 }}>{money(pesando.producto.precio)} por {pesando.producto.unidad?.abreviatura}</div>
              <div className="field">
                <label htmlFor="peso-producto">Peso en {pesando.producto.unidad?.abreviatura} (ej. 0.750)</label>
                <input
                  id="peso-producto"
                  type="number"
                  inputMode="decimal"
                  min={1 / precisionPeso(pesando.producto)}
                  step={1 / precisionPeso(pesando.producto)}
                  autoFocus
                  value={pesando.valor}
                  onChange={(e) => setPesando((p) => ({ ...p, valor: e.target.value, manual: true }))}
                  style={{ fontSize: 24, textAlign: 'right' }}
                />
              </div>
              {bascula.disponible && (
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={!bascula.lectura?.estable}
                  onClick={() => {
                    const leido = pesoParaProducto(pesando.producto);
                    if (leido) setPesando((p) => ({ ...p, valor: String(leido), manual: false }));
                  }}
                >
                  <Icon name="bascula" size={16} /> Tomar de la báscula
                </button>
              )}
              {bascula.disponible && !pesando.manual && (
                <div className="mini" style={{ marginTop: 8 }}>
                  {bascula.lectura?.estable && Number(bascula.lectura?.kg) > 0
                    ? 'Peso tomado de la báscula. Presiona Enter para agregar.'
                    : 'Pon el producto en la báscula: el peso se toma solo cuando se estabilice.'}
                </div>
              )}
              {pesando.previo > 0 && (
                <div className="mini" style={{ marginTop: 12 }}>
                  Ya hay {pesando.previo} {pesando.producto.unidad?.abreviatura} en la venta: este peso se suma
                  ({Math.round((pesando.previo + (cantidadPesada > 0 ? cantidadPesada : 0)) * precisionPeso(pesando.producto)) / precisionPeso(pesando.producto)} {pesando.producto.unidad?.abreviatura} en total).
                </div>
              )}
              <div className="total-line grand" style={{ marginTop: 12 }}>
                <span>Valor a cobrar</span><span>{money(cantidadPesada > 0 ? valorBrutoLinea(pesando.producto.precio, cantidadPesada) : 0)}</span>
              </div>
              <div className="modal-foot" style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 12 }}>
                <button type="button" className="btn" onClick={cerrarPeso}>Cancelar</button>
                <button type="submit" className="btn btn-primary" disabled={!(cantidadPesada > 0)}>{pesando.reemplazar ? 'Cambiar peso' : 'Agregar'}</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {directaAbierta && (
        <div className="modal-overlay" {...overlayCierre(() => setDirectaAbierta(false))}>
          <div className="modal factura-directa-modal" style={{ maxWidth: 1100 }} onClick={(e) => e.stopPropagation()}>
            <div className="row between" style={{ marginBottom: 12 }}>
              <h3 style={{ margin: 0, display: 'inline-flex', alignItems: 'center', gap: 8 }}><Icon name="cart" size={18} /> Factura directa (para llevar)</h3>
              <button className="btn btn-sm" title="Cerrar" onClick={() => setDirectaAbierta(false)}><Icon name="close" size={16} /></button>
            </div>

            <div className="grid grid-2" style={{ alignItems: 'start' }}>
              {/* Menú */}
              <div className="directa-menu">
                <input
                  ref={buscadorRef}
                  className="cliente-picker-search"
                  placeholder="Buscar producto o escanear código de barras…"
                  value={busquedaProd}
                  onChange={(e) => setBusquedaProd(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); agregarPorCodigo(); } }}
                  autoFocus
                />
                <div className="menu-cats">
                  {categoriasMenu.map((c) => (
                    <button
                      key={c}
                      type="button"
                      className={`cat-chip ${!textoBusqueda && categoriaActiva === c ? 'active' : ''}`}
                      onClick={() => { setFiltroCat(c); setBusquedaProd(''); }}
                    >
                      {c}
                    </button>
                  ))}
                </div>
                {productosMenu.length === 0 ? (
                  <p className="empty">Sin productos.</p>
                ) : (
                  <div className="menu-grid">
                    {productosMenu.map((p) => (
                      <button
                        key={p.id}
                        className={`producto-card ${agotado(p) ? 'agotado' : ''}`}
                        onClick={() => { agregarDirecta(p); setBusquedaProd(''); if (!esProductoPesable(p)) volverAlBuscador(); }}
                        disabled={agotado(p)}
                      >
                        {p.foto && <img src={p.foto} alt={p.nombre} className="pc-foto" />}
                        <div className="pc-cat">{p.categoria?.nombre || 'Sin categoría'}</div>
                        <div className="pc-nombre">{p.nombre}</div>
                        <div className="pc-precio">{money(p.precio)} / {p.unidad?.abreviatura || 'U'}</div>
                        {p.disponibles != null && (
                          <div className="pc-disp">{etiquetaStock(p)}</div>
                        )}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Cuenta */}
              <div className="directa-cuenta">
                <div className="field">
                  <label>Cliente</label>
                  <ClientePicker clientes={clientes} value={cliente} onChange={(id) => { setCliente(id); setSucursalDirecta(''); }} onCreated={cargar} />
                </div>
                <SelectorSucursal
                  cliente={clienteDe(cliente ?? idDefault)}
                  value={sucursalIdPara(cliente ?? idDefault, sucursalDirecta) || ''}
                  onChange={setSucursalDirecta}
                />
                <PanelBascula bascula={bascula} />
                {carrito.length === 0 ? (
                  <p className="empty">Agrega productos del menú.</p>
                ) : (
                  <div ref={listaCarritoRef} style={{ maxHeight: 220, overflowY: 'auto' }}>
                  <table>
                    <tbody>
                      {lineasDirecta.map(({ c, descuento, promocion, bruto }) => (
                        <tr key={c.producto.id}>
                          <td>
                            <div style={{ fontWeight: 600, textTransform: 'uppercase' }}>{c.producto.nombre}</div>
                            <div className="mini">
                              {esProductoPesable(c.producto)
                                ? `${Number(c.cantidad || 0).toLocaleString('es-CO', { maximumFractionDigits: 3 })} ${c.producto.unidad?.abreviatura} × ${money(c.producto.precio)}`
                                : `${money(c.producto.precio)} / ${c.producto.unidad?.abreviatura || 'U'}`}
                            </div>
                            {descuento > 0 && <div className="mini promo-linea">Promo {promocion} · −{money(descuento)}</div>}
                          </td>
                          <td>
                            <div className="qty">
                              <button className="btn btn-sm" title={`Restar ${pasoRapidoUnidad(c.producto)} ${c.producto.unidad?.abreviatura || 'U'}`} onClick={() => cambiarDirecta(c.producto.id, -pasoRapidoUnidad(c.producto))}>−</button>
                              <input className="qty-num" type="number" min={pasoUnidad(c.producto)} step={pasoUnidad(c.producto)} aria-label={`Cantidad en ${c.producto.unidad?.abreviatura || 'unidades'}`} value={c.cantidad} onChange={(e) => establecerCantidadDirecta(c.producto.id, e.target.value)} />
                              <button className="btn btn-sm" title={`Sumar ${pasoRapidoUnidad(c.producto)} ${c.producto.unidad?.abreviatura || 'U'}`} onClick={() => cambiarDirecta(c.producto.id, pasoRapidoUnidad(c.producto))}>+</button>
                              {esProductoPesable(c.producto) && (
                                <button
                                  className="btn btn-sm"
                                  title="Cambiar el peso"
                                  aria-label={`Cambiar el peso de ${c.producto.nombre}`}
                                  onClick={() => abrirPeso(c.producto, { reemplazar: true })}
                                >
                                  <Icon name="bascula" size={16} />
                                </button>
                              )}
                            </div>
                          </td>
                          <td style={{ textAlign: 'right', fontWeight: 700 }}>
                            {descuento > 0 && <div className="mini" style={{ textDecoration: 'line-through', fontWeight: 400 }}>{money(bruto)}</div>}
                            {money(bruto - descuento)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  </div>
                )}

                {descuentoDirecta > 0 && <div className="total-line promo-linea" style={{ marginTop: 12 }}><span>Ahorro en promociones</span><span>−{money(descuentoDirecta)}</span></div>}
                <div className="total-line grand" style={{ marginTop: 12 }}>
                  <span>Subtotal</span><span>{money(subtotalDirecta)}</span>
                </div>
                {impuestoDirecta > 0 && <div className="total-line"><span>IVA</span><span>{money(impuestoDirecta)}</span></div>}
                <div className="total-line"><span>Total productos</span><span>{money(totalProductosDirecta)}</span></div>

                {clienteCreditoDirecta && (
                  <SelectorCondicion
                    contado={!creditoDirecta}
                    dias={cliDirecta.creditoDias}
                    onChange={(contado) => setContadoDirecta(contado ? String(cliente) : '')}
                  />
                )}
                {creditoDirecta ? (
                  <div className="field">
                    {cliDirecta.creditoCupo != null && (
                      <div className="mini" style={{ marginTop: 6 }}>Cupo máximo: {money(cliDirecta.creditoCupo)}</div>
                    )}
                    {cupoExcedidoDirecta && (
                        <div className="mini" style={{ color: 'var(--red)', marginTop: 4 }}>
                        El total supera el cupo de crédito del cliente.
                      </div>
                    )}
                  </div>
                ) : null}

                {!creditoDirecta && (
                  <>
                    <div className="field" style={{ marginTop: 12 }}>
                      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                        <label htmlFor="propina-directa">Propina (10% sugerido)</label>
                        <label htmlFor="sin-propina-directa" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, cursor: 'pointer' }}>
                          <input id="sin-propina-directa" type="checkbox" checked={sinPropinaDirecta}
                            style={{ width: 14, height: 14 }} onChange={(event) => setSinPropinaDirecta(event.target.checked)} />
                          Sin propina
                        </label>
                      </div>
                      <input
                        id="propina-directa"
                        type="number"
                        min="0"
                        disabled={sinPropinaDirecta}
                        placeholder={String(sugPropina(totalProductosDirecta))}
                        value={sinPropinaDirecta ? '0' : propinaDirecta !== '' ? propinaDirecta : String(sugPropina(totalProductosDirecta))}
                        onChange={(e) => setPropinaDirecta(e.target.value)}
                      />
                    </div>
                    {propDirecta > 0 && <div className="total-line"><span>Propina</span><span>{money(propDirecta)}</span></div>}
                    <div className="total-line grand">
                      <span>Total a pagar</span><span>{money(totalPagarDirecta)}</span>
                    </div>
                  </>
                )}

                {!creditoDirecta && (
                  <PagosMultiples value={pagosDirecta} onChange={setPagosDirecta} total={totalPagarDirecta} formas={mediosActivos} />
                )}

                <div className="row" style={{ gap: 8, marginTop: 8 }}>
                  <button
                    className="btn"
                    style={{ flex: 1 }}
                    disabled={carrito.length === 0}
                    onClick={congelarDirecta}
                  >
                    <Icon name="freeze" size={16} /> Congelar
                  </button>
                  <button
                    className="btn btn-green"
                    style={{ flex: 2 }}
                    disabled={
                      facturandoDirecta ||
                      carrito.length === 0 ||
                      (creditoDirecta
                        ? cupoExcedidoDirecta
                        : pagosDirecta.recibe !== '' || !resumirPagos(pagosDirecta.pagos, totalPagarDirecta, mediosActivos).valido)
                    }
                    onClick={facturarDirecta}
                  >
                    {creditoDirecta ? <><Icon name="receipt" size={16} /> Facturar a crédito</> : <><Icon name="cash" size={16} /> Facturar e imprimir</>} {money(creditoDirecta ? totalProductosDirecta : totalPagarDirecta)}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
