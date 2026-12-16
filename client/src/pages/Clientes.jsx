import { useEffect, useState } from 'react';
import { api, money } from '../api.js';
import { Icon } from '../icons.jsx';
import { useToast } from '../App.jsx';
import { PageHeader, Button, TableSkeleton, EmptyState } from '../components/ui/index.jsx';
import { MARCA } from '../marca.js';
import ClienteFormModal, { BuscadorUbicacionSiesa } from '../components/ClienteFormModal.jsx';

function EditorSucursalCliente({ sucursal, paises, onChange, onRemove }) {
  const [paisCodigo, setPaisCodigo] = useState(() => sucursal.paisSiesaCodigo || sucursal.municipioSiesa?.departamento?.paisCodigo || '169');
  const [departamentoCodigo, setDepartamentoCodigo] = useState(() => sucursal.departamentoSiesaCodigo || sucursal.municipioSiesa?.departamentoCodigo || '');
  const [departamentos, setDepartamentos] = useState([]);
  const [ciudades, setCiudades] = useState([]);

  useEffect(() => {
    let vigente = true;
    if (!paisCodigo) { setDepartamentos([]); return () => { vigente = false; }; }
    api.get(`/catalogos-siesa/departamentos?paisCodigo=${encodeURIComponent(paisCodigo)}`)
      .then((lista) => { if (vigente) setDepartamentos(lista); });
    return () => { vigente = false; };
  }, [paisCodigo]);

  useEffect(() => {
    let vigente = true;
    if (!departamentoCodigo) { setCiudades([]); return () => { vigente = false; }; }
    api.get(`/catalogos-siesa/ciudades?departamentoCodigo=${encodeURIComponent(departamentoCodigo)}`)
      .then((lista) => { if (vigente) setCiudades(lista); });
    return () => { vigente = false; };
  }, [departamentoCodigo]);

  return (
    <div className="field" style={{ gridColumn: '1 / -1', border: '1px solid var(--border)', padding: 12, gap: 10 }}>
      <div className="row between" style={{ alignItems: 'center' }}>
        <strong>{sucursal.nombre || 'Nueva sucursal'}</strong>
        <div className="row" style={{ alignItems: 'center', gap: 10 }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: 6, margin: 0 }} title="Una sucursal inactiva no se usa al facturar pero conserva su código en Siesa">
            <input type="checkbox" checked={sucursal.activo !== false} onChange={(e) => onChange('activo', e.target.checked)} /> Activa
          </label>
          <button type="button" className="btn btn-red btn-sm" onClick={onRemove} title="Quitar sucursal"><Icon name="delete" size={16} /></button>
        </div>
      </div>
      <div className="grid form-3col" style={{ gap: 10 }}>
        <div className="field"><label>Nombre de la sede</label><input value={sucursal.nombre} onChange={(e) => onChange('nombre', e.target.value)} placeholder="Ej. Sede norte" /></div>
        <div className="field"><label>Teléfono</label><input value={sucursal.telefono || ''} onChange={(e) => onChange('telefono', e.target.value)} /></div>
        <div className="field"><label>Correo</label><input type="email" value={sucursal.email || ''} onChange={(e) => onChange('email', e.target.value)} /></div>
        <div className="field"><label>Dirección</label><input value={sucursal.direccion || ''} onChange={(e) => onChange('direccion', e.target.value.toUpperCase())} /></div>
        <div className="field"><label>Barrio</label><input value={sucursal.barrio || ''} onChange={(e) => onChange('barrio', e.target.value.toUpperCase())} /></div>
        <div className="field"><label>País{MARCA.siesa ? ' Siesa' : ''}</label>
          <select value={paisCodigo} onChange={(e) => { setPaisCodigo(e.target.value); setDepartamentoCodigo(''); onChange('municipioSiesaCodigo', ''); onChange('ciudad', ''); }}>
            <option value="">Seleccionar país…</option>
            {paises.map((pais) => <option key={pais.codigo} value={pais.codigo}>{pais.codigo} · {pais.nombre}</option>)}
          </select>
        </div>
        <div className="field"><label>Departamento{MARCA.siesa ? ' Siesa' : ''}</label>
          <BuscadorUbicacionSiesa items={departamentos} value={departamentoCodigo} placeholder="Seleccionar departamento…" placeholderBusqueda="Buscar departamento…" deshabilitado={!paisCodigo}
            onChange={(codigo) => { setDepartamentoCodigo(codigo); onChange('municipioSiesaCodigo', ''); onChange('ciudad', ''); }} />
        </div>
        <div className="field"><label>Municipio{MARCA.siesa ? ' Siesa' : ''}</label>
          <BuscadorUbicacionSiesa items={ciudades} value={sucursal.municipioSiesaCodigo || ''} placeholder="Seleccionar municipio…" placeholderBusqueda="Buscar municipio…" deshabilitado={!departamentoCodigo}
            onChange={(codigo) => { const ciudad = ciudades.find((item) => item.codigo === codigo); onChange('municipioSiesaCodigo', codigo); onChange('ciudad', ciudad?.nombre || ''); }} />
        </div>
      </div>
    </div>
  );
}

export default function Clientes() {
  const [clientes, setClientes] = useState([]);
  const [busqueda, setBusqueda] = useState('');
  // Cliente en edicion (null = nuevo) y si la ventana del formulario esta abierta.
  const [editando, setEditando] = useState(null);
  const [modalAbierto, setModalAbierto] = useState(false);
  const [cargando, setCargando] = useState(true);
  const notify = useToast();

  const cargar = async (q = '') => {
    try {
      setCargando(true);
      const data = await api.get(`/clientes${q ? `?q=${encodeURIComponent(q)}` : ''}`);
      setClientes(data);
    } catch (e) {
      notify(e.message, 'err');
    } finally {
      setCargando(false);
    }
  };
  useEffect(() => { cargar(); }, []);

  const buscar = (e) => {
    e.preventDefault();
    cargar(busqueda.trim());
  };

  const empezarEdicion = (c) => {
    setEditando(c);
    setModalAbierto(true);
  };

  const abrirNuevo = () => {
    setEditando(null);
    setModalAbierto(true);
  };

  const cancelar = () => {
    setEditando(null);
    setModalAbierto(false);
  };

  const enviarASiesa = async (c) => {
    try {
      const resultado = await api.post(`/clientes/${c.id}/enviar-siesa`, {});
      const bien = ['OK', 'PROGRAMADO'].includes(resultado.estado);
      notify(bien ? resultado.mensaje : `Siesa: ${resultado.mensaje || resultado.estado}`, bien ? 'ok' : 'err');
    } catch (err) {
      notify(err.message, 'err');
    }
  };

  const eliminar = async (c) => {
    if (!confirm(`¿Eliminar al cliente "${c.nombre}"?`)) return;
    try {
      await api.del(`/clientes/${c.id}`);
      notify('Cliente eliminado');
      if (editando?.id === c.id) cancelar();
      cargar(busqueda.trim());
    } catch (err) {
      notify(err.message, 'err');
    }
  };

  return (
    <div>
      <PageHeader
        title="Clientes"
        subtitle="Directorio de clientes del negocio para ventas y facturación."
        actions={<Button variant="primary" icon="add" onClick={abrirNuevo} title="Nuevo cliente" />}
      />

      <div className="card">
        <div className="row between" style={{ marginBottom: 12, gap: 12 }}>
          <h3 style={{ margin: 0 }}>Directorio ({clientes.length})</h3>
          <form onSubmit={buscar} className="row" style={{ gap: 6 }}>
            <input
              value={busqueda}
              onChange={(e) => setBusqueda(e.target.value)}
              placeholder="Buscar…"
              style={{ maxWidth: 200 }}
            />
            <button className="btn btn-sm">Buscar</button>
            {busqueda && (
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => { setBusqueda(''); cargar(); }}
              >
                <Icon name="close" size={16} />
              </button>
            )}
          </form>
        </div>

        {cargando ? (
          <TableSkeleton cols={4} rows={6} />
        ) : clientes.length === 0 ? (
          <EmptyState
            icon="clientes"
            title="Sin clientes"
            description="Agrega tu primer cliente con el botón “+” de arriba."
          />
        ) : (
          <table>
            <thead>
              <tr><th>Nombre</th><th>NIT / Cédula</th><th>Pago</th><th></th></tr>
            </thead>
            <tbody>
              {clientes.map((c) => (
                <tr key={c.id} className={editando?.id === c.id ? 'fila-activa' : ''}>
                  <td>
                    <div style={{ fontWeight: 600 }}>{c.razonSocial || c.nombre}</div>
                    {c.email && <div className="mini">{c.email}</div>}
                  </td>
                  <td className="mini">{c.numeroDocumento || c.documento || '—'}</td>
                  <td className="mini">
                    {c.condicionPago === 'CREDITO'
                      ? `Crédito${c.creditoDias ? ` ${c.creditoDias} días` : ''}${c.creditoCupo ? ` · ${money(c.creditoCupo)}` : ''}`
                      : 'Contado'}
                  </td>
                  <td>
                    <div className="row" style={{ gap: 4, justifyContent: 'flex-end' }}>
                      {MARCA.siesa && <button className="btn btn-sm" title="Enviar o actualizar en Siesa" onClick={() => enviarASiesa(c)}>Siesa</button>}
                      <button className="btn btn-sm" title="Editar" onClick={() => empezarEdicion(c)}><Icon name="edit" size={16} /></button>
                      <button className="btn btn-red btn-sm" title="Eliminar" onClick={() => eliminar(c)}><Icon name="delete" size={16} /></button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>


      {modalAbierto && (
        <ClienteFormModal
          key={editando?.id || 'nuevo'}
          cliente={editando}
          onClose={cancelar}
          onGuardado={() => cargar(busqueda.trim())}
        />
      )}
    </div>
  );
}
