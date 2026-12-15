// Tirilla del cierre de caja: resumen del turno (ventas contado/credito, formas de pago, devoluciones,
// descuentos, productos mas vendidos y cuadre) con el consecutivo, el cajero y la fecha/hora del cierre.
// Sin dependencias del navegador para poder probarla en Node.
import { MARCA } from './marca.js';

const money = (n) => new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 }).format(n || 0);

const esc = (s) => String(s ?? '').replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c]));
const zona = { timeZone: 'America/Bogota' };
const fecha = (valor) => (valor ? new Date(valor).toLocaleDateString('es-CO', zona) : '');
const hora = (valor) => (valor ? new Date(valor).toLocaleTimeString('es-CO', { ...zona, hour: '2-digit', minute: '2-digit' }) : '');
const cantidad = (valor) => Number(valor || 0).toLocaleString('es-CO', { maximumFractionDigits: 3 });
const linea = (etiqueta, valor, clase = '') => `<div class="tot ${clase}"><span>${etiqueta}</span><span>${valor}</span></div>`;

// estilo: CSS de pagina/ancho del formato de impresion (estiloPagina de print.js).
export function htmlTirillaCierre(r, { empresa = null, estilo = '', impreso = new Date() } = {}) {
  const nombre = empresa?.nombreComercial || empresa?.razonSocial || MARCA.nombre || '';
  const consecutivo = r.numeroCierre != null ? String(r.numeroCierre).padStart(6, '0') : 'SIN CERRAR';
  const seccion = (titulo) => `<hr class="hr" /><div class="tit">${titulo}</div>`;
  // Desglose de egresos / recogidas debajo de su total: sangrado y sin signo, para que no parezca que se resta dos veces.
  const detalleSalidas = (tipo) => (r.salidasEfectivo || []).filter((m) => m.tipo === tipo)
    .map((m) => `<div class="tot det"><span>${hora(m.fecha)}${m.motivo ? ` · ${esc(m.motivo)}` : ''}</span><span>(${money(m.monto)})</span></div>`).join('');
  const diferencia = r.diferencia == null ? 'Sin conteo'
    : `${r.diferencia === 0 ? 'Cuadra' : r.diferencia > 0 ? 'Sobrante' : 'Faltante'} ${money(r.diferencia)}`;

  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Cierre de caja ${esc(consecutivo)}</title>
  <style>
    ${estilo}
    body { font-family: Consolas, 'Lucida Console', 'Courier New', monospace; font-weight: 700; color: #000; font-size: 12px; padding: 3mm 4mm; }
    .marca { text-align: center; font-size: 16px; font-weight: 900; }
    .sub { text-align: center; font-size: 10px; }
    .doc { text-align: center; font-size: 14px; font-weight: 900; margin: 4px 0; }
    .hr { border: 0; border-top: 1px dashed #000; margin: 6px 0; }
    .tit { font-size: 11px; font-weight: 900; text-transform: uppercase; margin-bottom: 2px; }
    .info div { margin: 1px 0; font-size: 11px; }
    .tot { display: flex; justify-content: space-between; gap: 6px; padding: 1px 0; }
    .tot span:first-child { overflow-wrap: anywhere; }
    .tot span:last-child { white-space: nowrap; }
    .tot.grand { font-size: 15px; font-weight: 900; border-top: 1px dashed #000; margin-top: 3px; padding-top: 4px; }
    .tot.mini { font-size: 10px; }
    .tot.det { font-size: 10px; padding-left: 10px; font-weight: 400; }
    .vacio { font-size: 10px; }
    .firma { margin-top: 26px; border-top: 1px solid #000; text-align: center; font-size: 10px; padding-top: 2px; }
    .pie { text-align: center; font-size: 9px; margin-top: 8px; }
  </style></head><body>
    <div class="marca">${esc(nombre)}</div>
    ${empresa?.nit ? `<div class="sub">NIT ${esc(empresa.nit)}</div>` : ''}
    <div class="doc">CIERRE DE CAJA N.º ${esc(consecutivo)}</div>
    <div class="info">
      <div><b>Caja:</b> ${esc(r.caja)}</div>
      <div><b>Cajero:</b> ${esc(String(r.cajero || '').toUpperCase())}</div>
      <div><b>Apertura:</b> ${fecha(r.fechaApertura)} ${hora(r.fechaApertura)}</div>
      <div><b>Cierre:</b> ${r.fechaCierre ? `${fecha(r.fechaCierre)} ${hora(r.fechaCierre)}` : 'Caja abierta'}</div>
    </div>

    ${seccion('Ventas')}
    ${linea(`De contado (${r.facturas.contado.cantidad})`, money(r.facturas.contado.total))}
    ${linea(`A crédito (${r.facturas.credito.cantidad})`, money(r.facturas.credito.total))}
    ${r.facturas.rangos.map((rg) => linea(`Desde ${esc(rg.prefijo)}${rg.prefijo ? '-' : ''}${rg.desde}`, `hasta ${esc(rg.prefijo)}${rg.prefijo ? '-' : ''}${rg.hasta}`, 'mini')).join('')}
    ${linea(`TOTAL VENTAS (${r.facturas.cantidad})`, money(r.totalVentas), 'grand')}
    ${r.totalPropinas > 0 ? linea('Propinas', money(r.totalPropinas)) : ''}

    ${seccion('Formas de pago')}
    ${r.formasPago.length ? r.formasPago.map((p) => `${linea(esc(p.nombre), money(p.monto))}${p.propina > 0 ? linea('&nbsp;&nbsp;propina incluida', money(p.propina), 'mini') : ''}`).join('') : '<div class="vacio">Sin pagos registrados.</div>'}

    ${seccion('Propinas')}
    ${r.totalPropinas > 0
      ? `${r.formasPago.filter((p) => p.propina > 0).map((p) => linea(esc(p.nombre), money(p.propina), 'mini')).join('')}
         ${linea('Total propinas', money(r.totalPropinas))}`
      : '<div class="vacio">Sin propinas.</div>'}

    ${seccion('Devoluciones')}
    ${r.devoluciones.cantidad
      ? `${r.devoluciones.lista.map((d) => linea(`${esc(d.documento)} (fact. ${esc(d.factura)})`, `-${money(d.total)}`, 'mini')).join('')}
         ${linea(`Total devoluciones (${r.devoluciones.cantidad})`, `-${money(r.devoluciones.total)}`)}`
      : '<div class="vacio">Sin devoluciones.</div>'}

    ${seccion('Descuentos')}
    ${r.descuentos.total > 0
      ? `${r.descuentos.porPromocion.map((d) => linea(esc(d.nombre), `-${money(d.valor)}`, 'mini')).join('')}
         ${linea('Total descuentos', `-${money(r.descuentos.total)}`)}`
      : '<div class="vacio">Sin descuentos.</div>'}

    ${seccion('Productos más vendidos')}
    ${r.masVendidos.length
      ? r.masVendidos.map((p, i) => linea(`${i + 1}. ${esc(p.nombre)} (${cantidad(p.cantidad)} ${esc(p.unidad)})`, money(p.valor), 'mini')).join('')
      : '<div class="vacio">Sin ventas.</div>'}

    ${(r.cruces || []).length ? `${seccion('Cruces entre medios')}
      ${r.cruces.map((c) => `${linea(`${esc(c.desdeNombre || c.desde)} → ${esc(c.haciaNombre || c.hacia)}`, money(c.monto))}<div class="vacio">${esc(c.motivo)} · autorizó ${esc(c.autorizadoPor || '')}${c.posterior ? ' · posterior al cierre' : ''}</div>`).join('')}` : ''}

    ${seccion('Efectivo')}
    ${linea('Base inicial', money(r.valorInicial))}
    ${linea('Ventas en efectivo', money(r.efectivoVentas))}
    ${r.ajusteCruceEfectivo ? linea('Cruce entre medios', `${r.ajusteCruceEfectivo > 0 ? '+' : '-'}${money(Math.abs(r.ajusteCruceEfectivo))}`) : ''}
    ${r.movimientos.ingresos > 0 ? linea('Ingresos', `+${money(r.movimientos.ingresos)}`) : ''}
    ${r.movimientos.egresos > 0 ? linea('Egresos', `-${money(r.movimientos.egresos)}`) : ''}
    ${detalleSalidas('EGRESO')}
    ${r.movimientos.recogidas > 0 ? linea('Recogidas parciales', `-${money(r.movimientos.recogidas)}`) : ''}
    ${detalleSalidas('RECOGIDA')}
    ${linea('Esperado en caja', money(r.valorEsperado), 'grand')}
    ${linea('Contado', r.valorContado == null ? 'Sin conteo' : money(r.valorContado))}
    ${linea('Diferencia', diferencia)}
    ${r.observacion ? `<div class="info"><div><b>Obs.:</b> ${esc(r.observacion)}</div></div>` : ''}

    <div class="firma">Firma cajero</div>
    <div class="firma">Firma supervisor</div>
    <div class="pie">Impreso ${fecha(impreso)} ${hora(impreso)}</div>
  </body></html>`;
}
