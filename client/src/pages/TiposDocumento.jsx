import { useEffect, useState, Fragment } from 'react';
import { api } from '../api.js';
import { Icon } from '../icons.jsx';
import { useToast, useAuth } from '../App.jsx';
import { PageHeader, Modal, Button, EmptyState } from '../components/ui/index.jsx';

const puede = (user, codigo) => user?.__dev === true || (user?.permisos || []).includes(codigo);

// Clases de documento que se parametrizan (facturas, cortesías, documentos soporte, notas, factura de venta, etc.).
const CLASES = [
  'FACTURA ELECTRONICA DE VENTA',
  'CORTESIA',
  'DOCUMENTO SOPORTE',
  'NOTA CREDITO',
  'NOTA DEBITO',
  'DEVOLUCION',
  'FACTURA DE VENTA (NO ELECTRONICA)',
  'INGRESO',
  'EGRESO',
  'SOLICITUD DE COMPRA DIRECTA',
  'OTRO',
];

const VACIO = {
  clase: CLASES[0],
  esElectronico: true,
  codigo: '',
  automatico: false,
  consInicial: '',
  consFinal: '',
  consProximo: '',
  nroResolucion: '',
  fechaResolucion: '',
  nroMaxItems: '',
  prefijo: '',
  consFormato: '',
  fechaResolucionVcto: '',
  diasAvisoVcto: '',
  tipoIdentificacion: '',
  companiaCodigo: '',
  centroOperacionCodigo: '',
  activo: true,
  modoPrueba: false,
  bodegasTexto: '',
};

// Clases cuyo documento elige bodega (se configuran aqui, una por linea: codigo - nombre).
const CLASES_CON_BODEGAS = ['SOLICITUD DE COMPRA DIRECTA'];
const bodegasATexto = (bodegas) => (Array.isArray(bodegas) ? bodegas.map((b) => (b.nombre ? `${b.codigo} - ${b.nombre}` : b.codigo)).join('\n') : '');
const textoABodegas = (texto) => String(texto || '').split(/\r?\n/).map((linea) => linea.trim()).filter(Boolean).map((linea) => {
  const [codigo, ...resto] = linea.split(/\s*[-–]\s*/);
  return { codigo: codigo.trim(), nombre: resto.join(' - ').trim() };
});

const fecha = (v) => (v ? String(v).slice(0, 10) : '');

// Clases que la DIAN considera documento electrónico (se reportan a Factus). Las demás son documentos internos.
const CLASES_ELECTRONICAS = ['FACTURA ELECTRONICA DE VENTA', 'NOTA CREDITO', 'NOTA DEBITO', 'DOCUMENTO SOPORTE'];

// Parámetros → Tipos de documentos: clases DIAN con rango de consecutivos, resolución y prefijo.
export default function TiposDocumento() {
  const { user } = useAuth();
  const notify = useToast();

  const puedeCrear = puede(user, 'empresa.editar');
  const puedeEditar = puede(user, 'empresa.editar');
  const puedeEliminar = puede(user, 'empresa.editar');

  const [rows, setRows] = useState([]);
  const [companias, setCompanias] = useState([]);
  const [centros, setCentros] = useState([]);
  const [form, setForm] = useState(VACIO);
  const [editId, setEditId] = useState(null);
  const [modal, setModal] = useState(false);
  const [guardando, setGuardando] = useState(false);

  const cargar = async () => {
    try {
      const [lista, listaCompanias, listaCentros] = await Promise.all([
        api.get('/tipos-documento'),
        api.get('/companias'),
        api.get('/centros-operaciones'),
      ]);
      setRows(Array.isArray(lista) ? lista : []);
      setCompanias(Array.isArray(listaCompanias) ? listaCompanias : []);
      setCentros(Array.isArray(listaCentros) ? listaCentros : []);
    } catch (e) {
      notify(e.message, 'err');
    }
  };
  useEffect(() => { cargar(); }, []);

  const set = (campo, valor) => setForm((f) => ({ ...f, [campo]: valor }));

  // Al elegir la clase, sugiere automáticamente si es electrónica (el usuario puede cambiarlo después).
  const cambiarClase = (clase) => setForm((f) => ({ ...f, clase, esElectronico: CLASES_ELECTRONICAS.includes(clase) }));
  const cambiarCompania = (companiaCodigo) => setForm((f) => ({
    ...f,
    companiaCodigo,
    centroOperacionCodigo: centros.some((c) => c.codigo === f.centroOperacionCodigo && c.companiaCodigo === companiaCodigo)
      ? f.centroOperacionCodigo
      : '',
  }));
  const centrosDisponibles = centros.filter((c) => c.companiaCodigo === form.companiaCodigo);
  const tipoActual = rows.find((r) => r.id === editId);
  const asociacionesBloqueadas = !!editId && ((tipoActual?._count?.facturas || 0) + (tipoActual?._count?.facturasVenta || 0) > 0);

  const nuevo = () => { setEditId(null); setForm(VACIO); setModal(true); };
  const editar = (r) => {
    setEditId(r.id);
    setForm({
      clase: r.clase || '',
      esElectronico: r.esElectronico !== false,
      codigo: r.codigo || '',
      automatico: !!r.automatico,
      consInicial: r.consInicial ?? '',
      consFinal: r.consFinal ?? '',
      consProximo: r.consProximo ?? '',
      nroResolucion: r.nroResolucion || '',
      fechaResolucion: fecha(r.fechaResolucion),
      nroMaxItems: r.nroMaxItems ?? '',
      prefijo: r.prefijo || '',
      consFormato: r.consFormato || '',
      fechaResolucionVcto: fecha(r.fechaResolucionVcto),
      diasAvisoVcto: r.diasAvisoVcto ?? '',
      tipoIdentificacion: r.tipoIdentificacion || '',
      companiaCodigo: r.companiaCodigo || '',
      centroOperacionCodigo: r.centroOperacionCodigo || '',
      activo: r.activo !== false,
      modoPrueba: !!r.modoPrueba,
      bodegasTexto: bodegasATexto(r.bodegas),
    });
    setModal(true);
  };
  const cerrar = () => { setModal(false); setEditId(null); setForm(VACIO); };

  const guardar = async (e) => {
    e.preventDefault();
    if (!form.clase.trim()) return notify('La clase es obligatoria', 'err');
    if (!form.codigo.trim()) return notify('El código (C.O) es obligatorio', 'err');
    const { bodegasTexto, ...datos } = form;
    const payload = { ...datos, bodegas: CLASES_CON_BODEGAS.includes(form.clase) ? textoABodegas(bodegasTexto) : null };
    if (CLASES_CON_BODEGAS.includes(form.clase) && !payload.bodegas.length) return notify('Escribe al menos una bodega (una por línea: código - nombre)', 'err');
    try {
      setGuardando(true);
      if (editId) {
        await api.put(`/tipos-documento/${editId}`, payload);
        notify('Tipo de documento actualizado');
      } else {
        await api.post('/tipos-documento', payload);
        notify('Tipo de documento creado');
      }
      cerrar();
      await cargar();
    } catch (err) {
      notify(err.message, 'err');
    } finally {
      setGuardando(false);
    }
  };

  const eliminar = async (r) => {
    if (!confirm(`¿Eliminar el tipo de documento ${r.codigo}?`)) return;
    try {
      await api.del(`/tipos-documento/${r.id}`);
      notify('Tipo de documento eliminado');
      await cargar();
    } catch (err) {
      notify(err.message, 'err');
    }
  };

  return (
    <div>
      <PageHeader
        title="Tipos de documentos"
        subtitle="Clases de documento DIAN con su rango de consecutivos, resolución y prefijo."
        actions={puedeCrear && <Button variant="primary" icon="add" onClick={nuevo} title="Nuevo tipo" />}
      />

      <div className="card">
        <div className="tipos-documento-scroll" tabIndex={0} aria-label="Tabla de tipos de documentos; desplazamiento horizontal disponible">
          <table className="tipos-documento-table">
            <thead>
              <tr>
                <th>Automático</th>
                <th>Electrónico</th>
                <th>Razón social</th>
                <th>Centro de operaciones</th>
                <th>Tipo de documento</th>
                <th>Cons inicial</th>
                <th>Cons final</th>
                <th>Cons próximo</th>
                <th>Nro resolución</th>
                <th>Fecha resolución</th>
                <th>Nro max items</th>
                <th>Prefijo</th>
                <th>Fecha resolución vcto</th>
                <th>Días aviso vcto</th>
                <th>Tipo identificación</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => {
                const esNuevaClase = i === 0 || rows[i - 1].clase !== r.clase;
                return (
                  <Fragment key={r.id}>
                    {esNuevaClase && (
                      <tr className="fila-grupo">
                        <td colSpan={16} style={{ fontWeight: 700, background: 'var(--panel-2, #f2f4f8)' }}>{r.clase}</td>
                      </tr>
                    )}
                    <tr>
                      <td>{r.automatico ? 'Sí' : 'No'}</td>
                      <td>
                        <span className={`badge ${r.esElectronico !== false ? 'green' : 'gray'}`}>
                          {r.esElectronico !== false ? 'Electrónico' : 'No electrónico'}
                        </span>
                        {r.esElectronico !== false && r.modoPrueba && <span className="badge orange" style={{ marginLeft: 6 }}>Modo prueba</span>}
                      </td>
                      <td>{r.compania ? `${r.compania.codigo} · ${r.compania.razonSocial}` : 'Sin compañía'}</td>
                      <td>{r.centroOperacion ? `${r.centroOperacion.codigo} · ${r.centroOperacion.descripcion}` : 'Sin centro'}</td>
                      <td style={{ fontWeight: 600 }}>{r.codigo}</td>
                      <td>{r.consInicial ?? ''}</td>
                      <td>{r.consFinal?.toLocaleString?.('es-CO') ?? ''}</td>
                      <td>{r.consProximo?.toLocaleString?.('es-CO') ?? ''}</td>
                      <td>{r.nroResolucion || ''}</td>
                      <td>{fecha(r.fechaResolucion)}</td>
                      <td>{r.nroMaxItems ?? ''}</td>
                      <td>{r.prefijo || ''}</td>
                      <td>{fecha(r.fechaResolucionVcto)}</td>
                      <td>{r.diasAvisoVcto ?? ''}</td>
                      <td>{r.tipoIdentificacion || ''}</td>
                      <td style={{ whiteSpace: 'nowrap', textAlign: 'right' }}>
                        {puedeEditar && <button className="btn btn-sm" title="Editar" onClick={() => editar(r)}><Icon name="edit" size={16} /></button>}
                        {puedeEliminar && <button className="btn btn-red btn-sm" title="Eliminar" onClick={() => eliminar(r)} style={{ marginLeft: 6 }}><Icon name="delete" size={16} /></button>}
                      </td>
                    </tr>
                  </Fragment>
                );
              })}
              {!rows.length && <tr><td colSpan={16}><EmptyState icon="resoluciones" title="Sin tipos de documento" description="Crea el primer tipo de documento (ej. 01F - FACTURA ELECTRONICA DE VENTA)." /></td></tr>}
            </tbody>
          </table>
        </div>
      </div>

      {modal && (
        <Modal
          title={editId ? 'Editar tipo de documento' : 'Nuevo tipo de documento'}
          onClose={cerrar}
          footer={(
            <>
              <Button variant="secondary" onClick={cerrar}>Cancelar</Button>
              <Button variant="primary" type="submit" form="tipodoc-form" disabled={guardando}>{editId ? 'Guardar cambios' : 'Crear'}</Button>
            </>
          )}
        >
          <form id="tipodoc-form" onSubmit={guardar}>
            <div className="grid grid-2">
              <div className="field">
                <label>Compañía</label>
                <select value={form.companiaCodigo} onChange={(e) => cambiarCompania(e.target.value)} disabled={asociacionesBloqueadas}>
                  <option value="">Seleccionar compañía…</option>
                  {companias.map((c) => <option key={c.codigo} value={c.codigo}>{c.codigo} · {c.razonSocial}</option>)}
                </select>
              </div>
              <div className="field">
                <label>Centro de operaciones</label>
                <select value={form.centroOperacionCodigo} onChange={(e) => set('centroOperacionCodigo', e.target.value)} disabled={!form.companiaCodigo || asociacionesBloqueadas}>
                  <option value="">Seleccionar centro…</option>
                  {centrosDisponibles.map((c) => <option key={c.codigo} value={c.codigo}>{c.codigo} · {c.descripcion}</option>)}
                </select>
              </div>
            </div>
            {asociacionesBloqueadas && (
              <p className="mini" style={{ color: 'var(--muted)', marginTop: -4 }}>
                Compañía y centro no se pueden cambiar porque este tipo ya tiene facturas asociadas.
              </p>
            )}
            <div className="field">
              <label>Clase</label>
              <select value={form.clase} onChange={(e) => cambiarClase(e.target.value)} autoFocus>
                {CLASES.map((c) => <option key={c} value={c}>{c}</option>)}
                {form.clase && !CLASES.includes(form.clase) && <option value={form.clase}>{form.clase}</option>}
              </select>
            </div>
            <div
              className="field"
              style={{
                border: `1px solid ${form.esElectronico ? 'var(--green)' : 'var(--border-strong)'}`,
                borderRadius: 8,
                padding: 12,
                background: form.esElectronico ? 'var(--green-soft, rgba(31,157,85,.08))' : 'var(--panel-2)',
              }}
            >
              <label className="row" style={{ gap: 8, cursor: 'pointer', marginBottom: 4 }}>
                <input type="checkbox" checked={!!form.esElectronico} onChange={(e) => set('esElectronico', e.target.checked)} />
                <b>¿Es un documento electrónico (DIAN)?</b>
              </label>
              <div className="mini" style={{ color: 'var(--muted)' }}>
                {form.esElectronico
                  ? 'Sí: este documento se reporta a la DIAN a través de Factus (CUFE, QR, etc.).'
                  : 'No: es un documento interno de la empresa, no se envía a la DIAN ni a Factus.'}
              </div>
            </div>
            {form.esElectronico && (
              <div
                className="field"
                style={{
                  border: `1px solid ${form.modoPrueba ? 'var(--orange, #B87400)' : 'var(--border-strong)'}`,
                  borderRadius: 8,
                  padding: 12,
                  background: form.modoPrueba ? 'rgba(255,162,23,.12)' : 'var(--panel-2)',
                }}
              >
                <label className="row" style={{ gap: 8, cursor: 'pointer', marginBottom: 4 }}>
                  <input type="checkbox" checked={!!form.modoPrueba} onChange={(e) => set('modoPrueba', e.target.checked)} />
                  <b>Modo prueba</b>
                </label>
                <div className="mini" style={{ color: 'var(--muted)' }}>
                  {form.modoPrueba
                    ? 'Activo: las facturas de este tipo se numeran y guardan, pero NO se envían a Factus ni a la DIAN. Quedan marcadas como "Prueba".'
                    : 'Inactivo: las facturas se envían a la DIAN normalmente.'}
                </div>
              </div>
            )}
            <div className="grid form-3col">
              <div className="field">
                <label>Tipo de documento</label>
                <input placeholder="Ej. 402" value={form.codigo} onChange={(e) => set('codigo', e.target.value)} />
              </div>
              <div className="field">
                <label>Cons inicial</label>
                <input type="number" value={form.consInicial} onChange={(e) => set('consInicial', e.target.value)} />
              </div>
              <div className="field">
                <label>Cons final</label>
                <input type="number" value={form.consFinal} onChange={(e) => set('consFinal', e.target.value)} />
              </div>
              <div className="field">
                <label>Cons. próximo</label>
                <input type="number" value={form.consProximo} onChange={(e) => set('consProximo', e.target.value)} />
              </div>
              <div className="field">
                <label>Nro. resolución</label>
                <input placeholder="Ej. 18764103045112" value={form.nroResolucion} onChange={(e) => set('nroResolucion', e.target.value)} />
              </div>
              <div className="field">
                <label>Fecha resolución</label>
                <input type="date" value={form.fechaResolucion} onChange={(e) => set('fechaResolucion', e.target.value)} />
              </div>
              <div className="field">
                <label>Fecha vcto</label>
                <input type="date" value={form.fechaResolucionVcto} onChange={(e) => set('fechaResolucionVcto', e.target.value)} />
              </div>
              <div className="field">
                <label>Días aviso vcto</label>
                <input type="number" value={form.diasAvisoVcto} onChange={(e) => set('diasAvisoVcto', e.target.value)} />
              </div>
              <div className="field">
                <label>Cons. aviso</label>
                <input value={form.consFormato} onChange={(e) => set('consFormato', e.target.value)} />
              </div>
              <div className="field">
                <label>Nro. máximo items</label>
                <input type="number" value={form.nroMaxItems} onChange={(e) => set('nroMaxItems', e.target.value)} />
              </div>
              <div className="field">
                <label>Prefijo</label>
                <input placeholder="Ej. MA1C" value={form.prefijo} onChange={(e) => set('prefijo', e.target.value.toUpperCase())} style={{ textTransform: 'uppercase' }} />
              </div>
            </div>
            {CLASES_CON_BODEGAS.includes(form.clase) && (
              <div className="field">
                <label>Bodegas (una por línea: código - nombre)</label>
                <textarea rows={4} placeholder={'42001 - Bodega principal\n42002 - Cocina'} value={form.bodegasTexto} onChange={(e) => set('bodegasTexto', e.target.value)} />
                <span className="mini">Son las bodegas de Siesa que se pueden elegir en cada ítem de la solicitud.</span>
              </div>
            )}
            <div className="field">
              <label>Tipo identificación</label>
              <input value={form.tipoIdentificacion} onChange={(e) => set('tipoIdentificacion', e.target.value)} />
            </div>
            <div className="grid grid-2">
              <div className="field">
                <label className="row" style={{ gap: 8, cursor: 'pointer' }}>
                  <input type="checkbox" checked={!!form.automatico} onChange={(e) => set('automatico', e.target.checked)} />
                  Automático
                </label>
              </div>
              <div className="field">
                <label className="row" style={{ gap: 8, cursor: 'pointer' }}>
                  <input type="checkbox" checked={!!form.activo} onChange={(e) => set('activo', e.target.checked)} />
                  Activo
                </label>
              </div>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
