import { useEffect, useState } from 'react';
import { api, money } from '../api.js';
import { useToast } from '../App.jsx';
import { PageHeader, Button, EmptyState, TableSkeleton, Badge } from '../components/ui/index.jsx';

const hoy = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });
const fecha = (v) => (v ? new Date(v).toLocaleString('es-CO') : '');
const ESTADO = {
  OK: ['green', 'Aceptado'], ERROR: ['red', 'Error'], REINTENTAR: ['orange', 'Reintentando'],
  OMITIDO: ['gray', 'Omitido'], REINICIADO: ['orange', 'Por reenviar'],
};

function descargar({ nombre, contenido, tipo }) {
  const url = URL.createObjectURL(new Blob([contenido], { type: `${tipo};charset=utf-8` }));
  const enlace = document.createElement('a');
  enlace.href = url;
  enlace.download = nombre;
  document.body.appendChild(enlace);
  enlace.click();
  enlace.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// Reporte de planos Siesa (TXT ancho fijo y XML ImportarXML) de ventas y devoluciones por rango de fechas.
export default function PlanosSiesa() {
  const notify = useToast();
  const [filtros, setFiltros] = useState({ desde: hoy(), hasta: hoy(), tipo: 'todos' });
  const [filas, setFilas] = useState([]);
  const [cargando, setCargando] = useState(false);
  const [descargando, setDescargando] = useState('');

  const query = () => new URLSearchParams(filtros).toString();
  const buscar = async (e) => {
    e?.preventDefault();
    try {
      setCargando(true);
      setFilas(await api.get(`/planos-siesa?${query()}`));
    } catch (err) {
      notify(err.message, 'err');
    } finally {
      setCargando(false);
    }
  };
  useEffect(() => { buscar(); }, []);

  const bajarUno = async (fila, formato) => {
    const clave = `${fila.clave}:${formato}`;
    try {
      setDescargando(clave);
      descargar(await api.get(`/planos-siesa/documento?clave=${encodeURIComponent(fila.clave)}&formato=${formato}`));
    } catch (err) {
      notify(err.message, 'err');
    } finally {
      setDescargando('');
    }
  };

  const bajarTodo = async (formato) => {
    try {
      setDescargando(`lote:${formato}`);
      const archivo = await api.get(`/planos-siesa/lote?${query()}&formato=${formato}`);
      descargar(archivo);
      notify(`${archivo.documentos} documento(s) en el archivo${archivo.omitidos?.length ? ` · ${archivo.omitidos.length} sin plano (ej. a crédito)` : ''}`);
    } catch (err) {
      notify(err.message, 'err');
    } finally {
      setDescargando('');
    }
  };

  const set = (campo) => (e) => setFiltros((f) => ({ ...f, [campo]: e.target.value }));

  return (
    <div>
      <PageHeader
        title="Planos Siesa (TXT / XML)"
        subtitle="Plano de cada venta y devolución tal como se envía a Siesa. Descárgalo por documento o todo el rango en un solo archivo."
      />

      <form className="card row" onSubmit={buscar} style={{ gap: 12, flexWrap: 'wrap', alignItems: 'flex-end', marginBottom: 12 }}>
        <div className="field" style={{ margin: 0 }}>
          <label>Desde</label>
          <input type="date" value={filtros.desde} onChange={set('desde')} />
        </div>
        <div className="field" style={{ margin: 0 }}>
          <label>Hasta</label>
          <input type="date" value={filtros.hasta} onChange={set('hasta')} />
        </div>
        <div className="field" style={{ margin: 0 }}>
          <label>Documentos</label>
          <select value={filtros.tipo} onChange={set('tipo')}>
            <option value="todos">Ventas y devoluciones</option>
            <option value="ventas">Solo ventas</option>
            <option value="devoluciones">Solo devoluciones</option>
          </select>
        </div>
        <Button variant="primary" type="submit" loading={cargando}>Buscar</Button>
        <div style={{ flex: 1 }} />
        <Button disabled={!filas.length} loading={descargando === 'lote:txt'} onClick={() => bajarTodo('txt')}>Descargar todo TXT</Button>
        <Button disabled={!filas.length} loading={descargando === 'lote:xml'} onClick={() => bajarTodo('xml')}>Descargar todo XML</Button>
      </form>

      <div className="card crud-table-scroll crud-table-scroll--vertical" role="region" aria-label="Planos Siesa" tabIndex={0}>
        {cargando ? (
          <TableSkeleton cols={8} rows={6} />
        ) : filas.length === 0 ? (
          <EmptyState icon="logs_integraciones" title="Sin documentos" description="No hay ventas ni devoluciones en ese rango." />
        ) : (
          <table>
            <thead>
              <tr>
                <th>Fecha</th><th>Tipo</th><th>Documento</th><th>Factura</th><th>Cliente</th><th>NIT</th>
                <th style={{ textAlign: 'right' }}>Total</th><th>Siesa</th><th>Descargar</th>
              </tr>
            </thead>
            <tbody>
              {filas.map((f) => {
                const [color, texto] = ESTADO[f.siesa?.estado] || ['gray', 'Sin enviar'];
                return (
                  <tr key={f.clave}>
                    <td className="mini" style={{ whiteSpace: 'nowrap' }}>{fecha(f.fecha)}</td>
                    <td>{f.tipo === 'DEVOLUCION' ? 'Devolución' : f.credito ? 'Venta (crédito)' : 'Venta'}</td>
                    <td style={{ fontWeight: 600 }}>{f.documento}</td>
                    <td>{f.factura || '—'}</td>
                    <td>{f.cliente || '—'}</td>
                    <td className="mini">{f.nit || '—'}</td>
                    <td style={{ textAlign: 'right' }}>{money(f.total)}</td>
                    <td title={f.siesa?.mensaje || ''}><Badge status={color}>{texto}</Badge></td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      <Button size="sm" loading={descargando === `${f.clave}:txt`} onClick={() => bajarUno(f, 'txt')}>TXT</Button>
                      <Button size="sm" loading={descargando === `${f.clave}:xml`} onClick={() => bajarUno(f, 'xml')} style={{ marginLeft: 6 }}>XML</Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
