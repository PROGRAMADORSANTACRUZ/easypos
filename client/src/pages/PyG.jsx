import { useEffect, useState } from 'react';
import ExcelJS from 'exceljs';
import { api, money } from '../api.js';
import { useToast } from '../App.jsx';
import { PageHeader, Button, LoadingState } from '../components/ui/index.jsx';
import { abrirVentanaVacia, escribirEImprimir } from '../print.js';
import { calcularPyG } from '../pygCalculos.js';
import { MARCA } from '../marca.js';

const mesActual = () => new Date(Date.now() - 5 * 3600000).toISOString().slice(0, 7);
const nombreMes = (mes) => new Date(`${mes}-15T12:00:00Z`).toLocaleDateString('es-CO', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const conPuntos = (valor) => (valor === undefined || valor === null || valor === '' ? '' : Number(valor).toLocaleString('es-CO'));
const escapar = (texto) => String(texto).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export default function PyG() {
  const notify = useToast();
  const [mes, setMes] = useState(mesActual);
  const [informe, setInforme] = useState(null);
  const [datos, setDatos] = useState({});
  const [cambios, setCambios] = useState(false);
  const [guardando, setGuardando] = useState(false);

  useEffect(() => {
    let activo = true;
    setInforme(null);
    api.get(`/pyg?mes=${mes}`)
      .then((respuesta) => {
        if (!activo) return;
        const sugerido = respuesta.inventarioInicialSugerido;
        const usarSugerido = respuesta.datos.inventarioInicial === undefined && sugerido !== null;
        setInforme(respuesta);
        setDatos(usarSugerido ? { ...respuesta.datos, inventarioInicial: sugerido } : respuesta.datos);
        setCambios(usarSugerido);
      })
      .catch((error) => { if (activo) notify(error.message, 'err'); });
    return () => { activo = false; };
  }, [mes]);

  const cambiarMes = (nuevo) => {
    if (!nuevo || (cambios && !window.confirm('Hay cambios sin guardar. ¿Cambiar de mes sin guardarlos?'))) return;
    setMes(nuevo);
  };

  const digitar = (campo, texto) => {
    const digitos = texto.replace(/\D/g, '');
    setDatos((actual) => ({ ...actual, [campo]: digitos === '' ? '' : Number(digitos) }));
    setCambios(true);
  };

  const guardar = async () => {
    setGuardando(true);
    try {
      const respuesta = await api.put(`/pyg/${mes}`, datos);
      setInforme((actual) => ({ ...actual, guardado: respuesta.guardado }));
      setCambios(false);
      notify('P&G guardado');
    } catch (error) {
      notify(error.message, 'err');
    } finally {
      setGuardando(false);
    }
  };

  const pyg = informe ? calcularPyG(informe.automatico, datos) : null;
  const sede = globalThis.POS_NOMBRE_SEDE || MARCA.nombre;
  const titulo = `Estado de resultados (P&G) · ${nombreMes(mes)}`;

  const exportarExcel = async () => {
    const libro = new ExcelJS.Workbook();
    const hoja = libro.addWorksheet('P&G');
    hoja.addRow([sede]).font = { size: 16, bold: true };
    hoja.addRow([titulo]).font = { size: 12, bold: true };
    hoja.addRow([]);
    hoja.addRow(['Concepto', 'Valor', '% ventas']).font = { bold: true };
    for (const linea of pyg.lineas) {
      const fila = hoja.addRow([linea.concepto, linea.tipo === 'titulo' ? null : linea.valor,
        linea.porcentaje == null ? null : linea.porcentaje / 100]);
      if (linea.tipo !== 'linea') fila.font = { bold: true };
    }
    hoja.getColumn(1).width = 52;
    hoja.getColumn(2).width = 20;
    hoja.getColumn(2).numFmt = '"$" #,##0;-"$" #,##0';
    hoja.getColumn(3).width = 12;
    hoja.getColumn(3).numFmt = '0.0%';
    for (const aviso of pyg.avisos) hoja.addRow([`Aviso: ${aviso}`]).font = { italic: true, color: { argb: 'FFB45309' } };
    const archivo = new Blob([await libro.xlsx.writeBuffer()], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    const url = URL.createObjectURL(archivo);
    const enlace = document.createElement('a');
    enlace.href = url;
    enlace.download = `PyG ${mes} - ${sede}.xlsx`;
    enlace.click();
    URL.revokeObjectURL(url);
  };

  const imprimir = () => {
    const filas = pyg.lineas.map((linea) => (linea.tipo === 'titulo'
      ? `<tr><th colspan="3">${escapar(linea.concepto)}</th></tr>`
      : `<tr class="${linea.tipo}"><td>${escapar(linea.concepto)}</td><td>${escapar(money(linea.valor))}</td><td>${linea.porcentaje == null ? '' : `${linea.porcentaje.toLocaleString('es-CO')} %`}</td></tr>`)).join('');
    const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${escapar(`${titulo} - ${sede}`)}</title><style>
      @page { size: A4; margin: 14mm; } body { font-family: 'Segoe UI', Arial, sans-serif; color: #111; font-size: 13px; }
      h1 { font-size: 18px; margin: 0; } h2 { font-size: 14px; margin: 2px 0 12px; font-weight: 500; }
      table { width: 100%; border-collapse: collapse; } td, th { padding: 4px 6px; border-bottom: 1px solid #e5e7eb; text-align: left; }
      td + td { text-align: right; white-space: nowrap; } th { padding-top: 12px; text-transform: uppercase; font-size: 11px; color: #555; }
      .subtotal td { font-weight: 700; } .total td { font-weight: 800; font-size: 14px; background: #f3f4f6; }
    </style></head><body><h1>${escapar(sede)}</h1><h2>${escapar(titulo)}</h2><table>${filas}</table>
    ${pyg.avisos.map((aviso) => `<p><i>Aviso: ${escapar(aviso)}</i></p>`).join('')}</body></html>`;
    const ventana = abrirVentanaVacia(900, 700);
    if (!ventana) return notify('Permite las ventanas emergentes para imprimir', 'err');
    escribirEImprimir(ventana, html);
  };

  return (
    <div>
      <PageHeader
        title="P&G"
        subtitle={`${sede} · Estado de resultados del mes`}
        actions={(
          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            <input type="month" value={mes} max={mesActual()} onChange={(e) => cambiarMes(e.target.value)} aria-label="Mes" style={{ width: 'auto' }} />
            <Button variant="secondary" size="sm" disabled={!pyg} onClick={exportarExcel}>Excel</Button>
            <Button variant="secondary" size="sm" disabled={!pyg} onClick={imprimir}>Imprimir / PDF</Button>
            <Button size="sm" disabled={!cambios} loading={guardando} onClick={guardar}>Guardar</Button>
          </div>
        )}
      />

      {!pyg ? <LoadingState label="Calculando el P&G…" /> : (
        <div className="card" style={{ maxWidth: 860 }}>
          {pyg.avisos.map((aviso) => (
            <p key={aviso} className="badge orange" style={{ display: 'block', whiteSpace: 'normal', marginBottom: 6 }}>{aviso}</p>
          ))}
          <p className="mini">
            {informe.automatico.facturas} factura(s) en el mes.
            {informe.guardado ? ` Guardado por ${informe.guardado.por || 'un administrador'} el ${new Date(informe.guardado.fecha).toLocaleString('es-CO', { timeZone: 'America/Bogota' })}.` : ' Todavía no se han guardado valores de este mes.'}
          </p>
          <div style={{ overflowX: 'auto' }}>
            <table>
              <thead><tr><th>Concepto</th><th style={{ textAlign: 'right' }}>Valor</th><th style={{ textAlign: 'right' }}>% ventas</th></tr></thead>
              <tbody>
                {pyg.lineas.map((linea) => (linea.tipo === 'titulo' ? (
                  <tr key={linea.concepto}><td colSpan={3} style={{ paddingTop: 16, fontWeight: 700, color: 'var(--primary)', textTransform: 'uppercase' }}>{linea.concepto}</td></tr>
                ) : (
                  <tr key={linea.concepto} style={linea.tipo === 'total' ? { fontWeight: 800, background: 'var(--panel-2)' } : linea.tipo === 'subtotal' ? { fontWeight: 700 } : undefined}>
                    <td>{linea.concepto}</td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                      {linea.campo ? (
                        <input inputMode="numeric" value={conPuntos(datos[linea.campo])} placeholder="0" aria-label={linea.concepto}
                          onChange={(e) => digitar(linea.campo, e.target.value)} style={{ width: 160, textAlign: 'right' }} />
                      ) : money(linea.valor)}
                    </td>
                    <td className="mini" style={{ textAlign: 'right' }}>{linea.porcentaje == null ? '' : `${linea.porcentaje.toLocaleString('es-CO')} %`}</td>
                  </tr>
                )))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
