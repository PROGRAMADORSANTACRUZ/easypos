// Tirilla de un egreso de caja: quien lo registro, monto, fecha/hora, total de egresos del turno, motivo,
// concepto y cuenta contable. Sin dependencias del navegador para poder probarla en Node.
import { MARCA } from './marca.js';

const money = (n) => new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 }).format(n || 0);
const esc = (s) => String(s ?? '').replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c]));
const zona = { timeZone: 'America/Bogota' };

// m: movimiento devuelto al registrarlo ({ tipo, monto, motivo, fecha, usuario, cuentaContable, apertura, totalTipoTurno, cantidadTipoTurno }).
export function htmlTirillaEgreso(m, { empresa = null, estilo = '', reimpresion = false } = {}) {
  const nombreEmpresa = empresa?.nombreComercial || empresa?.razonSocial || MARCA.nombre || '';
  const fecha = new Date(m.fecha || Date.now());
  const linea = (etiqueta, valor, clase = '') => `<div class="tot ${clase}"><span>${etiqueta}</span><span>${valor}</span></div>`;
  const titulo = m.tipo === 'INGRESO' ? 'INGRESO DE CAJA' : 'EGRESO DE CAJA';
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${titulo}</title>
  <style>
    ${estilo}
    body { font-family: Consolas, 'Lucida Console', 'Courier New', monospace; font-weight: 700; color: #000; font-size: 12px; padding: 3mm 4mm; }
    .marca { text-align: center; font-size: 15px; font-weight: 900; }
    .sub { text-align: center; font-size: 10px; }
    .doc { text-align: center; font-size: 14px; font-weight: 900; margin: 6px 0; }
    .hr { border: 0; border-top: 1px dashed #000; margin: 6px 0; }
    .info div { margin: 2px 0; font-size: 11px; overflow-wrap: anywhere; }
    .tot { display: flex; justify-content: space-between; gap: 6px; padding: 2px 0; }
    .tot.grand { font-size: 15px; font-weight: 900; }
    .firma { margin-top: 30px; border-top: 1px solid #000; text-align: center; font-size: 10px; padding-top: 2px; }
  </style></head><body>
    <div class="marca">${esc(nombreEmpresa)}</div>
    ${empresa?.nit ? `<div class="sub">NIT ${esc(empresa.nit)}</div>` : ''}
    <div class="doc">${titulo}</div>
    ${reimpresion ? '<div class="sub">*** REIMPRESIÓN ***</div>' : ''}
    <div class="info">
      <div><b>Usuario:</b> ${esc(String(m.usuario?.nombre || m.usuario?.usuario || '').toUpperCase())}</div>
      ${m.apertura?.caja?.nombre ? `<div><b>Caja:</b> ${esc(m.apertura.caja.nombre)}</div>` : ''}
      <div><b>Fecha:</b> ${fecha.toLocaleDateString('es-CO', zona)} &nbsp; <b>Hora:</b> ${fecha.toLocaleTimeString('es-CO', zona)}</div>
    </div>
    <hr class="hr" />
    ${linea('Monto', money(m.monto), 'grand')}
    ${m.totalTipoTurno != null ? linea(`Total ${m.tipo === 'INGRESO' ? 'ingresos' : 'egresos'} del turno${m.cantidadTipoTurno ? ` (${m.cantidadTipoTurno})` : ''}`, money(m.totalTipoTurno)) : ''}
    <hr class="hr" />
    <div class="info">
      <div><b>Motivo:</b> ${esc(m.motivo)}</div>
      ${m.cuentaContable ? `<div><b>Concepto:</b> ${esc(m.cuentaContable.nombre)}</div><div><b>Cuenta:</b> ${esc(m.cuentaContable.codigo)}</div>` : ''}
    </div>
    <div class="firma">Firma de quien entrega</div>
    <div class="firma">Firma de quien recibe</div>
  </body></html>`;
}
