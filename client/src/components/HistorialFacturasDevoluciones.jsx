// Reporte "Historial de facturas y devoluciones": a la izquierda el historial del periodo (mismo visual del
// historial de Facturacion) y a la derecha las facturas electronicas que aun no se han enviado a la DIAN.
import { useEffect, useMemo, useState } from 'react';
import { api, money } from '../api.js';
import { diaColombia } from '../fechaComercial.js';
import { useToast } from '../App.jsx';
import { Icon } from '../icons.jsx';
import { Modal, Button } from './ui/index.jsx';
import { abrirVentanaVacia, escribirEImprimir } from '../print.js';
import { htmlReciboVistaPrevia } from '../pages/Facturas.jsx';

const escapar = (s) => String(s ?? '').replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c]));

// Tirilla simple de una devolucion (documento, factura, cliente, productos, motivo y total).
function htmlDevolucion(d) {
  const filas = (d.detalle || []).map((l) => `<tr><td>${escapar(l.cantidad)} ${escapar(l.unidad || '')}</td><td>${escapar(String(l.productoNombre || '').toUpperCase())}</td></tr>`).join('');
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Devolución ${escapar(d.numero)}</title><style>
    body { font-family: Consolas, 'Courier New', monospace; font-weight: 700; font-size: 12px; padding: 3mm 4mm; color: #000; }
    .t { text-align: center; font-size: 14px; font-weight: 900; margin-bottom: 6px; } .hr { border-top: 1px dashed #000; margin: 6px 0; }
    table { width: 100%; border-collapse: collapse; } td { padding: 2px 0; vertical-align: top; } .tot { display: flex; justify-content: space-between; font-size: 14px; }
  </style></head><body>
    <div class="t">DEVOLUCIÓN ${escapar(d.numero)}</div>
    <div>${escapar(d.etiqueta)}</div>
    <div>Cliente: ${escapar(String(d.persona).toUpperCase())}${d.nit ? ` · ${escapar(d.nit)}` : ''}</div>
    <div>Fecha: ${new Date(d.createdAt).toLocaleString('es-CO', { timeZone: 'America/Bogota' })}</div>
    <div class="hr"></div><table><tbody>${filas}</tbody></table><div class="hr"></div>
    ${d.motivo ? `<div>Motivo: ${escapar(d.motivo)}</div>` : ''}
    <div class="tot"><span>TOTAL DEVUELTO</span><span>${money(-d.total)}</span></div>
  </body></html>`;
}

const NOMBRES_MES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
const numero = (prefijo, consecutivo) => `${prefijo || ''}${prefijo ? '-' : ''}${consecutivo ?? ''}`;
const fechaHora = (valor) => new Date(valor).toLocaleString('es-CO', { timeZone: 'America/Bogota' });
const aceptadaEnPruebas = (f) => f?.estadoDIAN === 'ACEPTADA'
  && (/^SETP/i.test(String(f.numeroFactus || '')) || /sandbox/i.test(String(f.pdfPath || '')));

function EstadoDian({ documento }) {
  if (documento.tipo === 'DEVOLUCION') return <span className="badge gray">—</span>;
  const estado = documento.estadoDIAN;
  if (estado === 'NO_APLICA') return <span className="badge gray">No aplica</span>;
  if (estado === 'ACEPTADA') {
    return <span className="badge" style={{ background: 'var(--green-soft)', color: 'var(--green)' }}>{aceptadaEnPruebas(documento) ? 'Aceptada (pruebas)' : 'Aceptada'}</span>;
  }
  if (estado === 'ERROR') return <span className="badge" style={{ background: 'var(--red-soft)', color: 'var(--red)' }}>Error</span>;
  if (estado === 'PRUEBA') return <span className="badge orange">Prueba</span>;
  return <span className="badge orange">Pendiente</span>;
}

export default function HistorialFacturasDevoluciones() {
  const notify = useToast();
  const hoy = diaColombia(new Date());
  const anioActual = hoy.slice(0, 4);
  const [periodo, setPeriodo] = useState('hoy');
  const [filtro, setFiltro] = useState({ desde: hoy, hasta: hoy });
  const [facturas, setFacturas] = useState([]);
  const [ventas, setVentas] = useState([]);
  const [devoluciones, setDevoluciones] = useState([]);
  const [pendientes, setPendientes] = useState([]);
  const [enviadas, setEnviadas] = useState([]);
  const [cargando, setCargando] = useState(true);
  const [enviando, setEnviando] = useState(null);
  const [busqueda, setBusqueda] = useState('');
  // Vista previa (ojito): { titulo, html } de la factura o devolucion elegida.
  const [vista, setVista] = useState(null);
  const verDocumento = async (d) => {
    try {
      if (d.tipo === 'DEVOLUCION') return setVista({ titulo: `Devolución ${d.numero}`, html: htmlDevolucion(d) });
      setVista({ titulo: `Factura ${d.numero}`, html: null });
      const factura = await api.get(`/facturas/${d.id}`);
      setVista({ titulo: `Factura ${d.numero}`, html: await htmlReciboVistaPrevia(factura) });
    } catch (e) {
      setVista(null);
      notify(e.message, 'err');
    }
  };
  const imprimirVista = () => {
    if (!vista?.html) return;
    escribirEImprimir(abrirVentanaVacia(), vista.html);
  };

  const cargarPendientes = () => {
    api.get('/facturas/pendientes-dian').then(setPendientes).catch(() => setPendientes([]));
    api.get('/facturas/ultimas-enviadas-dian?limite=30').then(setEnviadas).catch(() => setEnviadas([]));
  };
  const cargar = async () => {
    setCargando(true);
    try {
      const [fe, fv, dv] = await Promise.all([
        api.get('/facturas').catch(() => []),
        api.get('/facturas?electronica=false').catch(() => []),
        api.get(`/devoluciones${filtro.desde ? `?desde=${filtro.desde}&hasta=${filtro.hasta || filtro.desde}` : ''}`).catch(() => []),
      ]);
      setFacturas(fe);
      setVentas(fv);
      setDevoluciones(dv);
    } finally {
      setCargando(false);
    }
    cargarPendientes();
  };
  useEffect(() => { cargar(); }, [filtro.desde, filtro.hasta]);

  const aplicarPeriodo = (valor) => {
    setPeriodo(valor);
    if (valor === 'personalizado') return;
    if (valor === 'hoy') return setFiltro({ desde: hoy, hasta: hoy });
    if (valor === 'todas') return setFiltro({ desde: '', hasta: '' });
    const [anio, mes] = valor.split('-').map(Number);
    setFiltro({
      desde: `${anio}-${String(mes).padStart(2, '0')}-01`,
      hasta: `${anio}-${String(mes).padStart(2, '0')}-${new Date(anio, mes, 0).getDate()}`,
    });
  };

  const documentos = useMemo(() => {
    const enRango = (fecha) => {
      const dia = diaColombia(fecha);
      return (!filtro.desde || dia >= filtro.desde) && (!filtro.hasta || dia <= filtro.hasta);
    };
    const filas = [
      ...facturas.map((f) => ({ ...f, tipo: 'FACTURA', etiqueta: 'Factura electrónica' })),
      ...ventas.map((f) => ({ ...f, tipo: 'FACTURA', etiqueta: 'Factura de venta' })),
    ].map((f) => ({
      id: f.id, tipo: f.tipo, etiqueta: f.etiqueta, numero: numero(f.prefijo, f.numeroFactura), createdAt: f.createdAt,
      mesa: f.pedido?.mesa?.numero ?? null, persona: f.pedido?.mesera?.nombre || f.cliente?.nombre || f.nombreCliente || 'CONSUMIDOR FINAL',
      total: (Number(f.total) || 0) + (Number(f.propina) || 0), estadoDIAN: f.estadoDIAN, numeroFactus: f.numeroFactus, pdfPath: f.pdfPath,
      nit: f.numeroDocumentoCliente || f.cliente?.numeroDocumento || f.cliente?.documento || '',
    }));
    const devs = devoluciones.map((d) => ({
      id: d.id, tipo: 'DEVOLUCION', etiqueta: `Devolución de ${numero(d.facturaPrefijo, d.facturaNumero)}`, numero: numero(d.prefijo, d.numero),
      createdAt: d.createdAt, mesa: null, persona: d.nombreCliente || 'CONSUMIDOR FINAL', total: -(Number(d.total) || 0), motivo: d.motivo,
      nit: d.numeroDocumentoCliente || '', detalle: d.detalle || [],
    }));
    // Buscador por numero de documento (RM1C-150 o 150) o por NIT / cedula del cliente.
    const q = busqueda.trim().toUpperCase().replace(/[\s-]/g, '');
    const digitos = q.replace(/\D/g, '');
    const coincide = (d) => !q || d.numero.toUpperCase().replace(/-/g, '').includes(q)
      || (digitos && String(d.nit).replace(/\D/g, '').includes(digitos));
    return [...filas, ...devs].filter((d) => enRango(d.createdAt) && coincide(d)).sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  }, [facturas, ventas, devoluciones, filtro, busqueda]);

  // Fecha de cada factura enviada (por su consecutivo POS), para verla junto al orden de envio.
  const fechaFactura = useMemo(() => new Map(facturas.map((f) => [numero(f.prefijo, f.numeroFactura), f.createdAt])), [facturas]);

  const totales = documentos.reduce((acc, d) => {
    if (d.tipo === 'DEVOLUCION') { acc.devoluciones += -d.total; acc.nDev += 1; } else { acc.facturas += d.total; acc.nFac += 1; }
    return acc;
  }, { facturas: 0, devoluciones: 0, nFac: 0, nDev: 0 });

  const enviar = async (pendiente) => {
    setEnviando(pendiente.id);
    try {
      const r = await api.post(`/facturas/${pendiente.id}/reenviar-dian`, {});
      if (r.estadoDIAN === 'ACEPTADA') notify(`${numero(pendiente.prefijo, pendiente.numeroFactura)} aceptada por la DIAN`);
      else if (r.estadoDIAN === 'PRUEBA') notify('El tipo de documento está en modo prueba: no se envía a la DIAN', 'err');
      else notify(`La DIAN/Factus rechazó ${numero(pendiente.prefijo, pendiente.numeroFactura)}: ${r.motivoDian || 'revisa los datos'}`, 'err');
    } catch (e) {
      notify(e.message, 'err');
    } finally {
      setEnviando(null);
      cargar();
    }
  };

  return (
    <div className="grid grid-2">
      {vista && (
        <Modal
          title={vista.titulo}
          onClose={() => setVista(null)}
          size="md"
          footer={(
            <>
              <Button variant="secondary" onClick={() => setVista(null)}>Cerrar</Button>
              <Button variant="primary" icon="receipt" disabled={!vista.html} onClick={imprimirVista}>Imprimir</Button>
            </>
          )}
        >
          {vista.html
            ? <iframe title={vista.titulo} srcDoc={vista.html} style={{ width: '100%', height: '65vh', border: '1px solid var(--border)', borderRadius: 8, background: '#fff' }} />
            : <p className="empty">Cargando…</p>}
        </Modal>
      )}
      <div className="card">
        <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
          <h3 style={{ margin: 0 }}>Historial de facturas y devoluciones</h3>
          <button className="btn btn-sm" type="button" onClick={cargar} disabled={cargando}>{cargando ? 'Cargando…' : 'Actualizar'}</button>
        </div>
        <div className="row" style={{ gap: 8, marginBottom: 12, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <div className="field" style={{ margin: 0 }}>
            <label htmlFor="hfd-periodo">Periodo</label>
            <select id="hfd-periodo" value={periodo} onChange={(e) => aplicarPeriodo(e.target.value)}>
              <option value="hoy">Hoy</option>
              {NOMBRES_MES.map((nombre, i) => <option key={nombre} value={`${anioActual}-${i + 1}`}>{nombre}</option>)}
              <option value="todas">Todas</option>
              <option value="personalizado">Personalizado</option>
            </select>
          </div>
          <div className="field" style={{ margin: 0 }}>
            <label htmlFor="hfd-desde">Fecha inicial</label>
            <input id="hfd-desde" type="date" value={filtro.desde} onChange={(e) => { setPeriodo('personalizado'); setFiltro((f) => ({ ...f, desde: e.target.value })); }} />
          </div>
          <div className="field" style={{ margin: 0 }}>
            <label htmlFor="hfd-hasta">Fecha final</label>
            <input id="hfd-hasta" type="date" value={filtro.hasta} onChange={(e) => { setPeriodo('personalizado'); setFiltro((f) => ({ ...f, hasta: e.target.value })); }} />
          </div>
          <div className="field" style={{ margin: 0, flex: '1 1 200px' }}>
            <label htmlFor="hfd-buscar">Buscar</label>
            <input id="hfd-buscar" type="search" value={busqueda} onChange={(e) => setBusqueda(e.target.value)} placeholder="N° de documento o NIT / cédula" />
          </div>
        </div>
        <div className="mini" style={{ marginBottom: 8 }}>
          {totales.nFac} factura(s) · {money(totales.facturas)} &nbsp;|&nbsp; {totales.nDev} devolución(es) · −{money(totales.devoluciones)} &nbsp;|&nbsp; Neto {money(totales.facturas - totales.devoluciones)}
        </div>
        <div className="facturas-historial-scroll">
          <table>
            <thead>
              <tr><th></th><th>N°</th><th>Tipo</th><th>Mesa</th><th>Mesera / cliente</th><th>NIT / C.C.</th><th>Total</th><th>DIAN</th><th>Fecha</th></tr>
            </thead>
            <tbody>
              {documentos.map((d) => (
                <tr key={`${d.tipo}-${d.id}`}>
                  <td style={{ width: 36 }}>
                    <button type="button" className="btn btn-sm" title="Ver e imprimir" aria-label={`Ver ${d.numero}`} onClick={() => verDocumento(d)}>
                      <Icon name="eye" size={16} />
                    </button>
                  </td>
                  <td>{d.numero}</td>
                  <td className="mini">{d.tipo === 'DEVOLUCION' ? <span className="badge orange" title={d.motivo || ''}>{d.etiqueta}</span> : d.etiqueta}</td>
                  <td>{d.mesa ?? (d.tipo === 'FACTURA' ? <span className="badge orange">Directa</span> : '—')}</td>
                  <td>{String(d.persona).toUpperCase()}</td>
                  <td className="mini">{d.nit || '—'}</td>
                  <td style={{ fontWeight: 700, color: d.total < 0 ? 'var(--red)' : undefined }}>{d.total < 0 ? `−${money(-d.total)}` : money(d.total)}</td>
                  <td><EstadoDian documento={d} /></td>
                  <td className="mini">{fechaHora(d.createdAt)}</td>
                </tr>
              ))}
              {!cargando && documentos.length === 0 && <tr><td colSpan={9} className="empty">No hay facturas ni devoluciones en el periodo.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card">
        <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
          <h3 style={{ margin: 0 }}>Facturas sin enviar a la DIAN</h3>
          <span className={`badge ${pendientes.length ? '' : 'green'}`} style={pendientes.length ? { background: 'var(--red-soft)', color: 'var(--red)' } : undefined}>
            {pendientes.length}
          </span>
        </div>
        {pendientes.length === 0 ? (
          <p className="empty">Todas las facturas electrónicas están enviadas a la DIAN.</p>
        ) : (
          <div className="facturas-historial-scroll">
            <table>
              <thead><tr><th>N°</th><th>Cliente</th><th>Total</th><th>Estado</th><th>Fecha</th><th></th></tr></thead>
              <tbody>
                {pendientes.map((p) => (
                  <tr key={p.id}>
                    <td>{numero(p.prefijo, p.numeroFactura)}</td>
                    <td className="mini">{String(p.nombreCliente || 'CONSUMIDOR FINAL').toUpperCase()}</td>
                    <td style={{ fontWeight: 700 }}>{money(p.total)}</td>
                    <td><EstadoDian documento={{ ...p, tipo: 'FACTURA' }} /></td>
                    <td className="mini">{p.createdAt ? fechaHora(p.createdAt) : ''}</td>
                    <td>
                      <button type="button" className="btn btn-sm btn-red" disabled={Boolean(enviando)} onClick={() => enviar(p)}>
                        {enviando === p.id ? 'Enviando…' : 'Enviar a DIAN'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', margin: '20px 0 8px' }}>
          <h3 style={{ margin: 0 }}>Últimas enviadas a la DIAN</h3>
          <span className="mini">Orden de envío (la más reciente arriba)</span>
        </div>
        {enviadas.length === 0 ? (
          <p className="empty">Aún no hay envíos registrados.</p>
        ) : (
          <div className="facturas-historial-scroll">
            <table>
              <thead><tr><th>#</th><th>Consecutivo POS</th><th>Fecha factura</th><th>N° DIAN</th><th>Enviada</th></tr></thead>
              <tbody>
                {enviadas.map((e, indice) => (
                  <tr key={`${e.numeroPos}-${e.fecha}`}>
                    <td className="mini">{indice + 1}</td>
                    <td style={{ fontWeight: 700 }}>{e.numeroPos}</td>
                    <td className="mini">{fechaFactura.get(e.numeroPos) ? fechaHora(fechaFactura.get(e.numeroPos)) : '—'}</td>
                    <td>
                      {e.numeroDian || '—'}
                      {e.coincide === false && <span className="badge" style={{ marginLeft: 6, background: 'var(--red-soft)', color: 'var(--red)' }} title="El número DIAN no coincide con el del POS">No coincide</span>}
                    </td>
                    <td className="mini">{fechaHora(e.fecha)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
