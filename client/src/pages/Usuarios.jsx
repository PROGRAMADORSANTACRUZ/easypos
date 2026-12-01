import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { Icon } from '../icons.jsx';
import { useAuth, useToast } from '../App.jsx';
import { PageHeader, Modal, Button } from '../components/ui/index.jsx';
import { resumenMesas } from '../mesasResumen.js';

const uVacio = { nombre: '', usuario: '', correo: '', password: '', roles: [], centrosOperacionCodigos: [], mesaIds: [], estacionCocinaId: '', activo: true };
const normalizarTextoUsuario = (valor) => String(valor ?? '').toUpperCase();
const mismoConjunto = (a, b) => JSON.stringify([...a].map(String).sort()) === JSON.stringify([...b].map(String).sort());

function usuarioTieneCambios(formulario, original) {
  return normalizarTextoUsuario(formulario.nombre) !== normalizarTextoUsuario(original.nombre)
    || normalizarTextoUsuario(formulario.usuario) !== normalizarTextoUsuario(original.usuario)
    || normalizarTextoUsuario(formulario.correo) !== normalizarTextoUsuario(original.correo)
    || Boolean(formulario.password)
    || formulario.activo !== original.activo
    || !mismoConjunto(formulario.roles, original.roles || [])
    || !mismoConjunto(
      formulario.centrosOperacionCodigos,
      (original.centrosOperacion || []).filter((centro) => centro.estado === 'Activo').map((centro) => centro.codigo),
    )
    || !mismoConjunto(formulario.mesaIds, (original.mesasAsignadas || []).map((mesa) => mesa.id))
    || (formulario.estacionCocinaId || '') !== (original.estacionCocinaId || '');
}

const resumirCentros = (centros) => {
  const grupos = new Map();
  for (const centro of centros || []) {
    const grupo = grupos.get(centro.companiaCodigo) || {
      codigo: centro.companiaCodigo,
      razonSocial: centro.compania?.razonSocial || '',
      centros: [],
    };
    grupo.centros.push(centro);
    grupos.set(centro.companiaCodigo, grupo);
  }
  return [...grupos.values()];
};

export default function Usuarios() {
  const { user } = useAuth();
  const esAdmin = user?.roles?.includes('ADMIN');
  const [usuarios, setUsuarios] = useState([]);
  const [roles, setRoles] = useState([]);
  const [centrosOperacion, setCentrosOperacion] = useState([]);
  const [mesas, setMesas] = useState([]);
  const [estacionesCocina, setEstacionesCocina] = useState([]);
  const [uForm, setUForm] = useState(uVacio);
  const [editId, setEditId] = useState(null);
  const [modalUsuario, setModalUsuario] = useState(false);
  const [verPassword, setVerPassword] = useState(false);
  const notify = useToast();

  const cargar = async () => {
    try {
      const [us, rs, centros, mesasDisponibles, impresoras] = await Promise.all([
        api.get('/usuarios'),
        api.get('/roles'),
        api.get('/centros-operaciones'),
        esAdmin ? api.get('/mesas') : Promise.resolve([]),
        api.get('/impresoras').catch(() => ({ impresoras: [] })),
      ]);
      setEstacionesCocina((impresoras?.impresoras || []).filter((impresora) => impresora.categoriaIds?.length));
      setUsuarios(us);
      setRoles(rs);
      setCentrosOperacion(centros);
      setMesas(mesasDisponibles.filter((mesa) => !mesa.esFantasma));
    } catch (e) {
      notify(e.message, 'err');
    }
  };
  useEffect(() => { cargar(); }, []);

  const toggleRol = (nombre) => {
    setUForm((f) => {
      const quitar = f.roles.includes(nombre);
      return {
        ...f,
        roles: quitar ? f.roles.filter((r) => r !== nombre) : [...f.roles, nombre],
        ...(nombre === 'MESERO' && quitar && { mesaIds: [] }),
      };
    });
  };

  const editarUsuario = (u) => {
    setEditId(u.id);
    setUForm({
      nombre: u.nombre,
      usuario: u.usuario,
      correo: u.correo || '',
      password: '',
      roles: u.roles || [],
      centrosOperacionCodigos: (u.centrosOperacion || []).filter((centro) => centro.estado === 'Activo').map((centro) => centro.codigo),
      mesaIds: (u.mesasAsignadas || []).map((mesa) => mesa.id),
      estacionCocinaId: u.estacionCocinaId || '',
      activo: u.activo,
    });
    setModalUsuario(true);
  };

  const nuevoUsuario = () => { setEditId(null); setUForm(uVacio); setModalUsuario(true); };

  const cancelarEdicion = () => {
    setEditId(null);
    setUForm(uVacio);
    setModalUsuario(false);
  };

  const guardarUsuario = async (e) => {
    e.preventDefault();
    if (!uForm.centrosOperacionCodigos.length) return notify('Asigna al menos un centro de operaciones', 'err');
    if (editId) {
      const original = usuarios.find((usuario) => usuario.id === editId);
      if (original && !usuarioTieneCambios(uForm, original)) return notify('No hay cambios para guardar');
    }
    try {
      if (editId) {
        const payload = { ...uForm };
        if (!payload.password) delete payload.password; // vacio = mantener
        await api.put(`/usuarios/${editId}`, payload);
        notify('Usuario actualizado');
        const usuarioActualEditado = editId === user?.id;
        cancelarEdicion();
        if (usuarioActualEditado) {
          window.location.reload();
          return;
        }
      } else {
        await api.post('/usuarios', uForm);
        notify('Usuario creado');
      }
      cancelarEdicion();
      cargar();
    } catch (err) {
      notify(err.message, 'err');
    }
  };

  const alternarCentro = (codigo) => setUForm((form) => ({
    ...form,
    centrosOperacionCodigos: form.centrosOperacionCodigos.includes(codigo)
      ? form.centrosOperacionCodigos.filter((actual) => actual !== codigo)
      : [...form.centrosOperacionCodigos, codigo],
  }));

  const alternarCentrosCompania = (centros) => setUForm((form) => {
    const codigos = centros.map((centro) => centro.codigo);
    const estanTodosMarcados = codigos.every((codigo) => form.centrosOperacionCodigos.includes(codigo));
    return {
      ...form,
      centrosOperacionCodigos: estanTodosMarcados
        ? form.centrosOperacionCodigos.filter((codigo) => !codigos.includes(codigo))
        : [...new Set([...form.centrosOperacionCodigos, ...codigos])],
    };
  });

  const alternarMesa = (id) => setUForm((form) => ({
    ...form,
    mesaIds: form.mesaIds.includes(id) ? form.mesaIds.filter((actual) => actual !== id) : [...form.mesaIds, id],
  }));

  const alternarActivo = async (u) => {
    try {
      await api.put(`/usuarios/${u.id}`, { activo: !u.activo });
      notify(u.activo ? 'Usuario inactivado' : 'Usuario activado');
      cargar();
    } catch (err) {
      notify(err.message, 'err');
    }
  };

  const eliminarUsuario = async (u) => {
    if (!confirm(`¿Eliminar al usuario "${u.nombre}"?`)) return;
    try {
      await api.del(`/usuarios/${u.id}`);
      notify('Usuario eliminado');
      if (editId === u.id) cancelarEdicion();
      cargar();
    } catch (err) {
      notify(err.message, 'err');
    }
  };

  return (
    <div>
      <PageHeader
        title="Usuarios"
        subtitle="Cuentas de acceso al sistema."
        actions={(
          <>
            {esAdmin && <Button variant="primary" icon="add" onClick={nuevoUsuario} title="Nuevo usuario" />}
          </>
        )}
      />

      <div className="grid">
        {/* Usuarios del sistema */}
        <div className="card">
          <h3 style={{ marginTop: 0 }}>Usuarios del sistema</h3>
          <table>
            <thead>
              <tr><th>Nombre</th><th>Usuario</th><th>Correo</th><th>Roles</th><th>Mesas</th><th>Compañías / centros</th><th>Estado</th><th></th></tr>
            </thead>
            <tbody>
              {usuarios.map((u) => (
                <tr key={u.id}>
                  <td style={{ fontWeight: 600 }}>{u.nombre}</td>
                  <td className="mini">{u.usuario}</td>
                  <td className="mini">{u.correo || '—'}</td>
                  <td>
                    {(u.roles || []).map((r) => <span key={r} className="badge blue" style={{ marginRight: 4 }}>{r}</span>)}
                    {(!u.roles || u.roles.length === 0) && <span className="mini">—</span>}
                  </td>
                  <td>
                    {(() => {
                      const resumen = resumenMesas(u.mesasAsignadas || [], mesas.length);
                      if (resumen.tipo === 'ninguna') return <span className="mini" style={{ color: 'var(--muted)' }}>Ninguna</span>;
                      return (
                        <div style={{ maxWidth: 200 }} title={`Mesas: ${resumen.detalle}`}>
                          <span className={`badge ${resumen.tipo === 'todas' ? 'green' : 'blue'}`}>{resumen.texto}</span>
                          {resumen.tipo === 'algunas' && (
                            <div className="mini" style={{ marginTop: 4, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{resumen.detalle}</div>
                          )}
                        </div>
                      );
                    })()}
                  </td>
                  <td>
                    {u.centrosOperacion?.length ? (
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, maxWidth: 230 }}>
                        {resumirCentros(u.centrosOperacion).map((grupo) => (
                          <span
                            key={grupo.codigo}
                            className="badge blue"
                            title={`${grupo.razonSocial}: ${grupo.centros.map((centro) => `${centro.codigo} · ${centro.descripcion}`).join(', ')}`}
                            style={{ whiteSpace: 'nowrap' }}
                          >
                            {grupo.codigo} · {grupo.centros.length} {grupo.centros.length === 1 ? 'centro' : 'centros'}
                          </span>
                        ))}
                      </div>
                    ) : <span className="mini">Sin asignación</span>}
                  </td>
                  <td>
                    <span className={`badge ${u.activo ? 'green' : 'red'}`}>{u.activo ? 'Activo' : 'Inactivo'}</span>
                  </td>
                  <td style={{ whiteSpace: 'nowrap', textAlign: 'right' }}>
                    {esAdmin && <><button className="btn btn-sm" title="Editar" onClick={() => editarUsuario(u)}><Icon name="edit" size={16} /></button>{' '}
                    <button className="btn btn-sm" title={u.activo ? 'Inactivar' : 'Activar'} onClick={() => alternarActivo(u)}>
                      {u.activo ? <Icon name="ban" size={16} /> : <Icon name="check" size={16} />}
                    </button>{' '}
                    <button className="btn btn-red btn-sm" title="Eliminar" onClick={() => eliminarUsuario(u)}><Icon name="delete" size={16} /></button></>}
                  </td>
                </tr>
              ))}
              {usuarios.length === 0 && <tr><td colSpan={8} className="empty">Sin usuarios.</td></tr>}
            </tbody>
          </table>
        </div>

      </div>

      {modalUsuario && (
        <Modal
          title={editId ? `Editar usuario: ${uForm.usuario}` : 'Nuevo usuario'}
          onClose={cancelarEdicion}
          size="md"
          footer={(
            <>
              <Button variant="secondary" onClick={cancelarEdicion}>Cancelar</Button>
              <Button variant="primary" type="submit" form="usuario-form">{editId ? 'Guardar cambios' : 'Crear usuario'}</Button>
            </>
          )}
        >
          <form id="usuario-form" onSubmit={guardarUsuario} autoComplete="off">
            <div className="field">
              <label>Nombre completo</label>
              <input autoCapitalize="characters" style={{ textTransform: 'uppercase' }} value={uForm.nombre} onChange={(e) => setUForm({ ...uForm, nombre: e.target.value.toUpperCase() })} required />
            </div>
            <div className="grid form-2col" style={{ gap: 12 }}>
              <div className="field">
                <label>Usuario (acceso)</label>
                <input name="usuario-acceso" autoComplete="off" autoCapitalize="characters" style={{ textTransform: 'uppercase' }} value={uForm.usuario} onChange={(e) => setUForm({ ...uForm, usuario: e.target.value.toUpperCase() })} required />
              </div>
              <div className="field">
                <label>Correo</label>
                <input autoCapitalize="characters" style={{ textTransform: 'uppercase' }} type="email" value={uForm.correo} onChange={(e) => setUForm({ ...uForm, correo: e.target.value.toUpperCase() })} placeholder="correo@ejemplo.com" />
              </div>
            </div>
            <div className="field">
              <label htmlFor="usuario-password">{editId ? 'Contraseña (dejar vacío para mantener)' : 'Contraseña'}</label>
              <div className="login-password">
                <input
                  id="usuario-password"
                  name="nueva-contrasena"
                  type={verPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  value={uForm.password}
                  onChange={(e) => setUForm({ ...uForm, password: e.target.value })}
                  placeholder={editId ? '••••••' : ''}
                  required={!editId}
                />
                <button type="button" className="login-password__toggle" aria-pressed={verPassword}
                  aria-label={verPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'} title={verPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                  onClick={() => setVerPassword((visible) => !visible)}>
                  <Icon name={verPassword ? 'eyeOff' : 'eye'} size={18} />
                </button>
              </div>
              <span className="mini">Mínimo 6 caracteres, con letras y números. Al ingresar no importan mayúsculas ni minúsculas.</span>
            </div>
            <div className="field">
              <label>Roles</label>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
                {roles.map((r) => (
                  <label key={r.id} className="mini" style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                    <input type="checkbox" checked={uForm.roles.includes(r.nombre)} onChange={() => toggleRol(r.nombre)} />
                    {r.nombre}
                  </label>
                ))}
                {roles.length === 0 && <span className="mini">Sin roles definidos.</span>}
              </div>
            </div>
            {estacionesCocina.length > 0 && (
              <div className="field">
                <label>Estación de cocina</label>
                <select value={uForm.estacionCocinaId} onChange={(e) => setUForm((form) => ({ ...form, estacionCocinaId: e.target.value }))}>
                  <option value="">Ninguna (ve todas las estaciones)</option>
                  {estacionesCocina.map((estacion) => <option key={estacion.id} value={estacion.id}>{estacion.nombre}</option>)}
                </select>
                <span className="mini">En la pantalla de Cocina este usuario solo ve y despacha los productos de las categorías de esa estación (configuradas en Impresoras).</span>
              </div>
            )}
            {uForm.roles.includes('MESERO') && (
              <div className="field">
                <div className="row between" style={{ marginBottom: 6, flexWrap: 'wrap', gap: 8 }}>
                  <label style={{ margin: 0 }}>Mesas asignadas <span className="mini">({uForm.mesaIds.length} de {mesas.length} · opcional)</span></label>
                  {mesas.length > 0 && (
                    <div className="row" style={{ gap: 6 }}>
                      <button type="button" className="btn btn-sm" disabled={uForm.mesaIds.length === mesas.length}
                        onClick={() => setUForm((form) => ({ ...form, mesaIds: mesas.map((mesa) => mesa.id) }))}>Marcar todas</button>
                      <button type="button" className="btn btn-sm" disabled={uForm.mesaIds.length === 0}
                        onClick={() => setUForm((form) => ({ ...form, mesaIds: [] }))}>Desmarcar todas</button>
                    </div>
                  )}
                </div>
                <p className="mini" style={{ margin: '0 0 6px' }}>Los meseros comparten las mesas: marcar una aquí no se la quita a otro mesero.</p>
                {mesas.length === 0 ? <p className="empty">No hay mesas normales disponibles.</p> : (
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(84px, 1fr))', gap: 6, maxHeight: 260, overflowY: 'auto', padding: 2 }}>
                    {mesas.map((mesa) => (
                      <label key={mesa.id} className="mini" style={{ display: 'flex', alignItems: 'center', gap: 6, border: '1px solid var(--border)', borderRadius: 6, padding: '6px 8px', cursor: 'pointer',
                        background: uForm.mesaIds.includes(mesa.id) ? 'var(--panel-2)' : undefined }}>
                        <input type="checkbox" checked={uForm.mesaIds.includes(mesa.id)} onChange={() => alternarMesa(mesa.id)} />
                        <span>Mesa {mesa.numero}</span>
                      </label>
                    ))}
                  </div>
                )}
              </div>
            )}
            <div className="field">
              <label>Compañías y centros permitidos <span className="mini">(obligatorio)</span></label>
              <div style={{ display: 'grid', gap: 10 }}>
                {[...new Map(centrosOperacion.map((centro) => [centro.companiaCodigo, centro.compania?.razonSocial || ''])).entries()]
                  .sort(([a], [b]) => a.localeCompare(b))
                  .map(([companiaCodigo, razonSocial]) => {
                  const centros = centrosOperacion.filter((centro) => centro.companiaCodigo === companiaCodigo && centro.estado === 'Activo');
                  return (
                    <fieldset key={companiaCodigo} style={{ border: '1px solid var(--border)', borderRadius: 8, padding: 10 }}>
                      <legend className="mini">{companiaCodigo} · {razonSocial}</legend>
                      {centros.length ? (
                        <>
                          <label className="mini" style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 8 }}>
                            <input
                              type="checkbox"
                              checked={centros.every((centro) => uForm.centrosOperacionCodigos.includes(centro.codigo))}
                              onChange={() => alternarCentrosCompania(centros)}
                            />
                            Seleccionar todos los centros
                          </label>
                          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 8 }}>
                            {centros.map((centro) => (
                              <label key={centro.codigo} className="mini" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                <input type="checkbox" checked={uForm.centrosOperacionCodigos.includes(centro.codigo)} onChange={() => alternarCentro(centro.codigo)} />
                                {centro.codigo} · {centro.descripcion}
                              </label>
                            ))}
                          </div>
                        </>
                      ) : <span className="mini">Sin centros operativos activos.</span>}
                    </fieldset>
                  );
                })}
              </div>
            </div>
            {editId && (
              <div className="field">
                <label className="mini" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <input type="checkbox" checked={uForm.activo} onChange={(e) => setUForm({ ...uForm, activo: e.target.checked })} />
                  Usuario activo
                </label>
              </div>
            )}
          </form>
        </Modal>
      )}

    </div>
  );
}
