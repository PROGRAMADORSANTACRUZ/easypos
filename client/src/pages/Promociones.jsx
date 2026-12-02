import { useEffect, useMemo, useState } from 'react';
import { api, money } from '../api.js';
import { Icon } from '../icons.jsx';
import { useAuth, useToast } from '../App.jsx';
import { PageHeader, Modal, Button, EmptyState } from '../components/ui/index.jsx';
import { TIPOS_PROMOCION, promocionVigente } from '../promocionesMotor.js';

const puede = (user, codigo) => (user?.permisos || []).includes(codigo);
const DIAS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
const AYUDA = {
  PORCENTAJE: 'Descuenta un % del precio. Sirve para productos por unidad y por kilo.',
  PRECIO_ESPECIAL: 'El producto se vende a este precio (por unidad o por kilo, según el producto).',
  LLEVA_PAGA: 'Ej. lleva 3 paga 2. Solo aplica a productos por unidad (no a productos pesados).',
  DESDE_CANTIDAD: 'Desde cierta cantidad (unidades o kilos) el precio baja. Ej. desde 2 kg a $38.000 el kg.',
};
const VACIO = {
  nombre: '', tipo: 'PORCENTAJE', valor: '', cantidadLleva: '', cantidadPaga: '', cantidadMinima: '', cantidadMaxima: '',
  productoIds: [], categoriaIds: [], diasSemana: [], horaInicio: '', horaFin: '', fechaInicio: '', fechaFin: '', activo: true,
};
const soloFecha = (v) => (v ? String(v).slice(0, 10) : '');

// Rango de cantidad de la promocion (unidades o kg).
function rango(p) {
  const desde = Number(p.cantidadMinima) || 0;
  const hasta = Number(p.cantidadMaxima) || 0;
  if (desde && hasta) return `, de ${desde} a ${hasta}`;
  if (hasta) return `, hasta ${hasta}`;
  if (desde && p.tipo !== 'DESDE_CANTIDAD') return `, desde ${desde}`;
  return '';
}

function describir(p) {
  return describirTipo(p) + rango(p);
}

function describirTipo(p) {
  if (p.tipo === 'PORCENTAJE') return `${Number(p.valor)}% de descuento`;
  if (p.tipo === 'PRECIO_ESPECIAL') return `Precio especial ${money(p.valor)}`;
  if (p.tipo === 'LLEVA_PAGA') return `Lleva ${p.cantidadLleva} paga ${p.cantidadPaga}`;
  if (p.tipo === 'DESDE_CANTIDAD') return `Desde ${Number(p.cantidadMinima)} a ${money(p.valor)} c/u`;
  return p.tipo;
}

function vigencia(p) {
  const partes = [];
  if (p.fechaInicio || p.fechaFin) partes.push(`${soloFecha(p.fechaInicio) || '…'} a ${soloFecha(p.fechaFin) || '…'}`);
  if (p.diasSemana?.length) partes.push(p.diasSemana.map((d) => DIAS[d]).join(', '));
  if (p.horaInicio || p.horaFin) partes.push(`${p.horaInicio || '00:00'}–${p.horaFin || '23:59'}`);
  return partes.join(' · ') || 'Siempre';
}

export default function Promociones() {
  const { user } = useAuth();
  const notify = useToast();
  const puedeCrear = puede(user, 'promociones.crear');
  const puedeEditar = puede(user, 'promociones.editar');
  const puedeEliminar = puede(user, 'promociones.eliminar');

  const [promos, setPromos] = useState([]);
  const [productos, setProductos] = useState([]);
  const [categorias, setCategorias] = useState([]);
  const [form, setForm] = useState(VACIO);
  const [editId, setEditId] = useState(null);
  const [modalAbierto, setModalAbierto] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const [busqueda, setBusqueda] = useState('');

  const cargar = async () => {
    try {
      const [pr, ps, cs] = await Promise.all([api.get('/promociones'), api.get('/productos'), api.get('/productos/categorias')]);
      setPromos(pr);
      setProductos(ps);
      setCategorias(cs);
    } catch (e) {
      notify(e.message, 'err');
    }
  };
  useEffect(() => { cargar(); }, []);

  const nombreProducto = useMemo(() => new Map(productos.map((p) => [String(p.id), p.nombre])), [productos]);
  const nombreCategoria = useMemo(() => new Map(categorias.map((c) => [String(c.id), c.nombre])), [categorias]);
  const productosFiltrados = useMemo(() => {
    const q = busqueda.trim().toLowerCase();
    const lista = q ? productos.filter((p) => (p.nombre || '').toLowerCase().includes(q) || (p.codigo || '').toLowerCase().includes(q)) : productos;
    return lista.slice(0, 200);
  }, [productos, busqueda]);

  const set = (campo, valor) => setForm((f) => ({ ...f, [campo]: valor }));
  const alternar = (campo, id) => setForm((f) => ({
    ...f,
    [campo]: f[campo].includes(id) ? f[campo].filter((x) => x !== id) : [...f[campo], id],
  }));

  const abrirNuevo = () => { setEditId(null); setForm(VACIO); setBusqueda(''); setModalAbierto(true); };
  const cerrar = () => { setModalAbierto(false); setEditId(null); setForm(VACIO); };
  const editar = (p) => {
    setEditId(p.id);
    setBusqueda('');
    setForm({
      nombre: p.nombre || '',
      tipo: TIPOS_PROMOCION[p.tipo] ? p.tipo : 'PORCENTAJE',
      valor: p.valor ?? '',
      cantidadLleva: p.cantidadLleva ?? '',
      cantidadPaga: p.cantidadPaga ?? '',
      cantidadMinima: p.cantidadMinima ?? '',
      cantidadMaxima: p.cantidadMaxima ?? '',
      productoIds: (p.productoIds || []).map(String),
      categoriaIds: (p.categoriaIds || []).map(String),
      diasSemana: p.diasSemana || [],
      horaInicio: p.horaInicio || '',
      horaFin: p.horaFin || '',
      fechaInicio: soloFecha(p.fechaInicio),
      fechaFin: soloFecha(p.fechaFin),
      activo: p.activo !== false,
    });
    setModalAbierto(true);
  };

  const guardar = async (e) => {
    e.preventDefault();
    try {
      setGuardando(true);
      if (editId) { await api.put(`/promociones/${editId}`, form); notify('Promoción actualizada'); }
      else { await api.post('/promociones', form); notify('Promoción creada'); }
      cerrar();
      await cargar();
    } catch (err) { notify(err.message, 'err'); } finally { setGuardando(false); }
  };

  const eliminar = async (p) => {
    if (!confirm(`¿Eliminar la promoción "${p.nombre}"?`)) return;
    try { await api.del(`/promociones/${p.id}`); notify('Promoción eliminada'); await cargar(); } catch (err) { notify(err.message, 'err'); }
  };

  const aplicaA = (p) => [
    ...(p.categoriaIds || []).map((id) => `Cat. ${nombreCategoria.get(String(id)) || '?'}`),
    ...(p.productoIds || []).map((id) => nombreProducto.get(String(id)) || '?'),
  ].join(', ');

  const t = form.tipo;
  return (
    <div>
      <PageHeader
        title="Promociones"
        subtitle="Descuentos automáticos por unidad o por kilo. Si un producto tiene varias, se aplica la que más descuenta."
        actions={puedeCrear && <Button variant="primary" icon="add" onClick={abrirNuevo} title="Nueva promoción" />}
      />

      <div className="card">
        {promos.length === 0 ? (
          <EmptyState icon="promociones" title="Sin promociones" description={puedeCrear ? 'Crea tu primera promoción con el botón “+” de arriba.' : 'Aún no hay promociones.'} />
        ) : (
          <table>
            <thead>
              <tr><th>Nombre</th><th>Promoción</th><th>Aplica a</th><th>Vigencia</th><th>Estado</th><th></th></tr>
            </thead>
            <tbody>
              {promos.map((p) => {
                const ahora = p.activo && promocionVigente(p);
                return (
                  <tr key={p.id}>
                    <td style={{ fontWeight: 600 }}>{p.nombre}</td>
                    <td>{describir(p)}</td>
                    <td className="mini" style={{ maxWidth: 280 }}>{aplicaA(p) || '—'}</td>
                    <td className="mini">{vigencia(p)}</td>
                    <td>
                      {!p.activo ? <span className="badge gray">Inactiva</span>
                        : ahora ? <span className="badge green">Aplicando ahora</span>
                        : <span className="badge orange">Fuera de horario</span>}
                    </td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                      {puedeEditar && <button className="btn btn-sm" title="Editar" onClick={() => editar(p)}><Icon name="edit" size={16} /></button>}
                      {puedeEliminar && <button className="btn btn-red btn-sm" title="Eliminar" onClick={() => eliminar(p)} style={{ marginLeft: 6 }}><Icon name="delete" size={16} /></button>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {(puedeCrear || puedeEditar) && modalAbierto && (
        <Modal
          title={editId ? 'Editar promoción' : 'Nueva promoción'}
          onClose={cerrar}
          size="lg"
          footer={(
            <>
              <Button variant="secondary" onClick={cerrar}>Cancelar</Button>
              <Button variant="primary" type="submit" form="promo-form" loading={guardando}>{editId ? 'Guardar cambios' : 'Crear'}</Button>
            </>
          )}
        >
          <form id="promo-form" onSubmit={guardar}>
            <div className="grid form-2col" style={{ gap: 12 }}>
              <div className="field">
                <label>Nombre *</label>
                <input value={form.nombre} onChange={(e) => set('nombre', e.target.value)} maxLength={200} placeholder="Ej. Martes de costilla" />
              </div>
              <div className="field">
                <label>Tipo *</label>
                <select value={t} onChange={(e) => set('tipo', e.target.value)}>
                  {Object.entries(TIPOS_PROMOCION).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </div>
            </div>
            <p className="mini" style={{ marginTop: -4 }}>{AYUDA[t]}</p>

            <div className="grid form-2col" style={{ gap: 12 }}>
              {t === 'PORCENTAJE' && (
                <div className="field"><label>% de descuento *</label>
                  <input type="number" min="1" max="100" step="0.01" value={form.valor} onChange={(e) => set('valor', e.target.value)} /></div>
              )}
              {t === 'DESDE_CANTIDAD' && (
                <div className="field"><label>Desde cantidad (unidades o kg) *</label>
                  <input type="number" min="0.001" step="0.001" value={form.cantidadMinima} onChange={(e) => set('cantidadMinima', e.target.value)} /></div>
              )}
              {(t === 'PRECIO_ESPECIAL' || t === 'DESDE_CANTIDAD') && (
                <div className="field"><label>Precio por unidad o por kg *</label>
                  <input type="number" min="1" step="1" value={form.valor} onChange={(e) => set('valor', e.target.value)} /></div>
              )}
              {t === 'LLEVA_PAGA' && (
                <>
                  <div className="field"><label>Lleva *</label>
                    <input type="number" min="2" step="1" value={form.cantidadLleva} onChange={(e) => set('cantidadLleva', e.target.value)} /></div>
                  <div className="field"><label>Paga *</label>
                    <input type="number" min="0" step="1" value={form.cantidadPaga} onChange={(e) => set('cantidadPaga', e.target.value)} /></div>
                </>
              )}
            </div>

            <div className="grid form-2col" style={{ gap: 12 }}>
              {t !== 'DESDE_CANTIDAD' && (
                <div className="field"><label>Desde (unidades o kg, opcional)</label>
                  <input type="number" min="0.001" step="0.001" placeholder="Ej. 2" value={form.cantidadMinima} onChange={(e) => set('cantidadMinima', e.target.value)} /></div>
              )}
              <div className="field"><label>Hasta (unidades o kg, opcional)</label>
                <input type="number" min="0.001" step="0.001" placeholder="Sin tope" value={form.cantidadMaxima} onChange={(e) => set('cantidadMaxima', e.target.value)} /></div>
            </div>
            <p className="mini" style={{ marginTop: -4 }}>
              La promoción aplica cuando la línea llega a la cantidad «desde». Con «hasta», solo se descuenta hasta esa cantidad: lo que pase va a precio normal (ej. desde 2 hasta 5 kg: si lleva 7 kg, se descuentan 5).
            </p>

            <div className="field">
              <label>Categorías (aplica a todos sus productos)</label>
              <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
                {categorias.map((c) => {
                  const id = String(c.id);
                  const on = form.categoriaIds.includes(id);
                  return <button type="button" key={id} className={`btn btn-sm ${on ? 'btn-primary' : ''}`} onClick={() => alternar('categoriaIds', id)}>{c.nombre}</button>;
                })}
              </div>
            </div>

            <div className="field">
              <label>Productos ({form.productoIds.length} elegidos)</label>
              {form.productoIds.length > 0 && (
                <div className="row" style={{ flexWrap: 'wrap', gap: 6, marginBottom: 6 }}>
                  {form.productoIds.map((id) => (
                    <button type="button" key={id} className="btn btn-sm btn-primary" title="Quitar" onClick={() => alternar('productoIds', id)}>{nombreProducto.get(id) || id} ✕</button>
                  ))}
                </div>
              )}
              <input value={busqueda} onChange={(e) => setBusqueda(e.target.value)} placeholder="Buscar producto por nombre o código…" />
              <div style={{ maxHeight: 180, overflowY: 'auto', border: '1px solid var(--border)', borderRadius: 8, marginTop: 6 }}>
                {productosFiltrados.map((p) => {
                  const id = String(p.id);
                  return (
                    <label key={id} className="row" style={{ gap: 8, padding: '4px 8px', cursor: 'pointer' }}>
                      <input type="checkbox" checked={form.productoIds.includes(id)} onChange={() => alternar('productoIds', id)} />
                      <span style={{ flex: 1 }}>{p.nombre}</span>
                      <span className="mini">{money(p.precio)} / {p.unidad?.abreviatura || 'U'}</span>
                    </label>
                  );
                })}
              </div>
            </div>

            <div className="field">
              <label>Días (vacío = todos los días)</label>
              <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                {DIAS.map((d, i) => {
                  const on = form.diasSemana.includes(i);
                  return <button type="button" key={d} className={`btn btn-sm ${on ? 'btn-primary' : ''}`} onClick={() => alternar('diasSemana', i)}>{d}</button>;
                })}
              </div>
            </div>

            <div className="grid form-2col" style={{ gap: 12 }}>
              <div className="field"><label>Hora inicio (opcional)</label>
                <input type="time" value={form.horaInicio} onChange={(e) => set('horaInicio', e.target.value)} /></div>
              <div className="field"><label>Hora fin (opcional)</label>
                <input type="time" value={form.horaFin} onChange={(e) => set('horaFin', e.target.value)} /></div>
              <div className="field"><label>Fecha inicio (opcional)</label>
                <input type="date" value={form.fechaInicio} onChange={(e) => set('fechaInicio', e.target.value)} /></div>
              <div className="field"><label>Fecha fin (opcional)</label>
                <input type="date" value={form.fechaFin} onChange={(e) => set('fechaFin', e.target.value)} /></div>
            </div>

            <div className="field">
              <label className="row" style={{ gap: 8 }}>
                <input type="checkbox" checked={!!form.activo} onChange={(e) => set('activo', e.target.checked)} />
                <span className="mini">Activa</span>
              </label>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
