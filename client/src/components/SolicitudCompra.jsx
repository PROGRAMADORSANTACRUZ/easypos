// Solicitud de compra directa (documento SOL de Siesa): encabezado (C.O., tipo, numero, fecha, solicitante, notas)
// e items (referencia, bodega, motivo, unidad, cantidad y notas). Se guarda en el POS; el envio a Siesa es aparte.
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api.js';
import { Icon } from '../icons.jsx';
import { useAuth, useToast } from '../App.jsx';
import { Button, EmptyState, Modal } from './ui/index.jsx';
import { diaColombia } from '../fechaComercial.js';

const MOTIVO_DEFECTO = '01';
const unidadDeItem = (item) => item?.siesaIdUnidadOrden || item?.siesaIdUnidadInventario || item?.unidad || 'UND';
const cantidadTexto = (valor) => Number(valor || 0).toLocaleString('es-CO', { maximumFractionDigits: 4 });
const fechaTexto = (valor) => (valor ? new Date(valor).toLocaleString('es-CO', { timeZone: 'America/Bogota', dateStyle: 'short', timeStyle: 'short' }) : '');
const documento = (s) => `${s.centroOperacionCodigo}-${s.tipoDocumentoCodigo}-${s.numero}`;
const LINEA_VACIA = { item: null, busqueda: '', bodegaCodigo: '', motivo: MOTIVO_DEFECTO, cantidad: '', notas: '' };

export default function SolicitudCompra({ insumos = [], onClose }) {
  const { user } = useAuth();
  const notify = useToast();
  const puedeCrear = (user?.permisos || []).includes('solicitudes_compra.crear');
  const [vista, setVista] = useState(puedeCrear ? 'nueva' : 'historial');
  const [tipos, setTipos] = useState(null);
  const [tipoId, setTipoId] = useState('');
  const [notas, setNotas] = useState('');
  const [lineas, setLineas] = useState([]);
  const [nueva, setNueva] = useState(LINEA_VACIA);
  const [guardando, setGuardando] = useState(false);
  const [historial, setHistorial] = useState(null);
  const [abierta, setAbierta] = useState(null);
  const referenciaRef = useRef(null);

  useEffect(() => {
    api.get('/solicitudes-compra/tipos')
      .then((lista) => { setTipos(lista); if (lista.length) setTipoId(lista[0].id); })
      .catch((e) => { setTipos([]); notify(e.message, 'err'); });
  }, []);

  const cargarHistorial = () => api.get('/solicitudes-compra').then(setHistorial).catch((e) => { setHistorial([]); notify(e.message, 'err'); });
  useEffect(() => { if (vista === 'historial') cargarHistorial(); }, [vista]);

  const tipo = tipos?.find((t) => t.id === tipoId) || null;
  const bodegas = tipo?.bodegas || [];
  useEffect(() => {
    // La bodega por defecto de cada item nuevo es la primera del tipo de documento.
    setNueva((n) => (bodegas.some((b) => b.codigo === n.bodegaCodigo) ? n : { ...n, bodegaCodigo: bodegas[0]?.codigo || '' }));
  }, [tipoId, tipos]);

  const termino = nueva.busqueda.trim().toLowerCase();
  const sugerencias = useMemo(() => {
    if (!termino || nueva.item) return [];
    return insumos
      .filter((i) => String(i.codigo || '').toLowerCase().includes(termino) || String(i.nombre || '').toLowerCase().includes(termino))
      .sort((a, b) => (String(a.codigo || '').toLowerCase() === termino ? -1 : 0) - (String(b.codigo || '').toLowerCase() === termino ? -1 : 0))
      .slice(0, 8);
  }, [termino, nueva.item, insumos]);

  const elegirItem = (item) => setNueva((n) => ({ ...n, item, busqueda: `${item.codigo || ''} ${item.nombre}`.trim() }));
  const buscarReferencia = (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const exacto = insumos.find((i) => String(i.codigo || '').toLowerCase() === termino);
    if (exacto || sugerencias.length === 1) elegirItem(exacto || sugerencias[0]);
  };

  const adicionar = (e) => {
    e?.preventDefault();
    if (!nueva.item) return notify('Elige la referencia', 'err');
    if (!nueva.bodegaCodigo) return notify('Elige la bodega', 'err');
    const cantidad = Number(String(nueva.cantidad).replace(',', '.'));
    if (!(cantidad > 0)) return notify('Digita la cantidad solicitada', 'err');
    setLineas((actuales) => [...actuales, {
      clave: `${Date.now()}-${actuales.length}`,
      item: nueva.item,
      bodegaCodigo: nueva.bodegaCodigo,
      motivo: nueva.motivo.trim() || MOTIVO_DEFECTO,
      unidadMedida: unidadDeItem(nueva.item),
      cantidad,
      notas: nueva.notas.trim(),
    }]);
    setNueva({ ...LINEA_VACIA, bodegaCodigo: nueva.bodegaCodigo });
    requestAnimationFrame(() => referenciaRef.current?.focus());
  };

  const cambiarLinea = (clave, campo, valor) => setLineas((ls) => ls.map((l) => (l.clave === clave ? { ...l, [campo]: valor } : l)));
  const quitarLinea = (clave) => setLineas((ls) => ls.filter((l) => l.clave !== clave));

  const guardar = async () => {
    if (!tipo) return notify('No hay tipo de documento de solicitud de compra configurado', 'err');
    if (!lineas.length) return notify('Agrega al menos una referencia', 'err');
    setGuardando(true);
    try {
      const creada = await api.post('/solicitudes-compra', {
        tipoDocumentoId: tipo.id,
        notas: notas.trim(),
        items: lineas.map((l) => ({
          itemId: l.item.id, bodegaCodigo: l.bodegaCodigo, motivo: l.motivo, unidadMedida: l.unidadMedida, cantidad: l.cantidad, notas: l.notas,
        })),
      });
      notify(`Solicitud ${documento(creada)} guardada con ${creada.detalle.length} ítem(s)`);
      setLineas([]);
      setNotas('');
      setTipos((ts) => ts.map((t) => (t.id === tipo.id ? { ...t, proximo: creada.numero + 1 } : t)));
      setAbierta(creada.id);
      setVista('historial');
    } catch (e) {
      notify(e.message, 'err');
    } finally {
      setGuardando(false);
    }
  };

  const nombreBodega = (codigo) => bodegas.find((b) => b.codigo === codigo)?.nombre || '';

  return (
    <Modal
      size="xl"
      title="Solicitud de compra directa"
      subtitle="Documento SOL para Siesa"
      onClose={onClose}
      footer={vista === 'nueva' && puedeCrear ? (
        <>
          <Button variant="secondary" onClick={onClose}>Cancelar</Button>
          <Button variant="primary" onClick={guardar} loading={guardando} disabled={!tipo || !lineas.length}>Guardar solicitud</Button>
        </>
      ) : <Button variant="secondary" onClick={onClose}>Cerrar</Button>}
    >
      <div className="row" style={{ gap: 8, marginBottom: 12 }}>
        {puedeCrear && <button type="button" className={`cat-chip ${vista === 'nueva' ? 'active' : ''}`} onClick={() => setVista('nueva')}>Nueva solicitud</button>}
        <button type="button" className={`cat-chip ${vista === 'historial' ? 'active' : ''}`} onClick={() => setVista('historial')}>Solicitudes realizadas</button>
      </div>

      {vista === 'nueva' && (
        tipos === null ? <p className="mini">Cargando…</p> : !tipos.length ? (
          <EmptyState
            icon="compras"
            title="Falta configurar el documento"
            description='Crea en Parámetros → Tipos de documentos la clase "SOLICITUD DE COMPRA DIRECTA" para tu centro de operación (ej. C.O. 420, tipo SOL) con sus bodegas.'
          />
        ) : (
          <>
            <div className="grid form-3col">
              <div className="field">
                <label>C.O.</label>
                <select value={tipoId} onChange={(e) => setTipoId(e.target.value)} disabled={tipos.length === 1 || lineas.length > 0}>
                  {tipos.map((t) => <option key={t.id} value={t.id}>{t.centroOperacionCodigo}</option>)}
                </select>
              </div>
              <div className="field"><label>Tipo docto</label><input value={tipo?.codigo || ''} readOnly /></div>
              <div className="field">
                <label>Número</label>
                <input value={tipo?.proximo ?? ''} readOnly title="Se confirma al guardar" />
              </div>
              <div className="field"><label>Fecha</label><input value={diaColombia(new Date())} readOnly /></div>
              <div className="field"><label>Solicitante</label><input value={user?.nombre || user?.usuario || ''} readOnly /></div>
              <div className="field"><label>Estado</label><input value="En elaboración" readOnly /></div>
            </div>
            <div className="field">
              <label htmlFor="sol-notas">Notas</label>
              <textarea id="sol-notas" rows={2} value={notas} onChange={(e) => setNotas(e.target.value)} placeholder="Notas de la solicitud" />
            </div>

            <form onSubmit={adicionar} className="card" style={{ padding: 12, margin: '8px 0 12px', background: 'var(--panel-2)' }}>
              <div className="mini" style={{ fontWeight: 700, marginBottom: 6 }}>Ítem</div>
              <div className="grid" style={{ gridTemplateColumns: 'minmax(220px, 2fr) minmax(150px, 1fr) 90px 90px 120px', gap: 10, alignItems: 'end' }}>
                <div className="field" style={{ position: 'relative', marginBottom: 0 }}>
                  <label htmlFor="sol-ref">Referencia</label>
                  <input
                    id="sol-ref"
                    ref={referenciaRef}
                    autoComplete="off"
                    placeholder="Código o nombre del insumo"
                    value={nueva.busqueda}
                    onChange={(e) => setNueva((n) => ({ ...n, busqueda: e.target.value, item: null }))}
                    onKeyDown={buscarReferencia}
                    autoFocus
                  />
                  {sugerencias.length > 0 && (
                    <div className="card" role="listbox" style={{ position: 'absolute', zIndex: 5, left: 0, right: 0, top: '100%', padding: 4, maxHeight: 260, overflowY: 'auto' }}>
                      {sugerencias.map((i) => (
                        <button key={i.id} type="button" className="btn btn-sm" style={{ display: 'flex', width: '100%', justifyContent: 'space-between', marginBottom: 2 }} onClick={() => elegirItem(i)}>
                          <span><b>{i.codigo || '—'}</b> {i.nombre}</span><span className="mini">{unidadDeItem(i)}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label htmlFor="sol-bodega">Bodega</label>
                  <select id="sol-bodega" value={nueva.bodegaCodigo} onChange={(e) => setNueva((n) => ({ ...n, bodegaCodigo: e.target.value }))}>
                    {!bodegas.length && <option value="">Sin bodegas configuradas</option>}
                    {bodegas.map((b) => <option key={b.codigo} value={b.codigo}>{b.codigo}{b.nombre ? ` - ${b.nombre}` : ''}</option>)}
                  </select>
                </div>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label htmlFor="sol-motivo">Motivo</label>
                  <input id="sol-motivo" maxLength={10} value={nueva.motivo} onChange={(e) => setNueva((n) => ({ ...n, motivo: e.target.value }))} />
                </div>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label>U. medida</label>
                  <input value={nueva.item ? unidadDeItem(nueva.item) : ''} readOnly />
                </div>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label htmlFor="sol-cant">Cant. solicitada</label>
                  <input id="sol-cant" type="number" min="0" step="any" className="sin-flechas" value={nueva.cantidad} onChange={(e) => setNueva((n) => ({ ...n, cantidad: e.target.value }))} />
                </div>
              </div>
              <div className="row" style={{ gap: 10, marginTop: 10, alignItems: 'end' }}>
                <div className="field" style={{ flex: 1, marginBottom: 0 }}>
                  <label htmlFor="sol-notas-item">Notas del ítem</label>
                  <input id="sol-notas-item" value={nueva.notas} onChange={(e) => setNueva((n) => ({ ...n, notas: e.target.value }))} />
                </div>
                <Button variant="primary" icon="add" type="submit">Adicionar</Button>
              </div>
            </form>

            {lineas.length === 0 ? <p className="empty">Agrega las referencias que necesitas.</p> : (
              <div style={{ overflowX: 'auto' }}>
                <table>
                  <thead>
                    <tr>
                      <th>#</th><th>Referencia</th><th>Descripción</th><th>Bodega</th><th>Motivo</th><th>U.M.</th>
                      <th style={{ textAlign: 'right' }}>Cant. solicitada</th><th>Notas</th><th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {lineas.map((l, i) => (
                      <tr key={l.clave}>
                        <td>{i + 1}</td>
                        <td>{l.item.codigo || '—'}</td>
                        <td style={{ fontWeight: 600 }}>{l.item.nombre}</td>
                        <td>
                          <select value={l.bodegaCodigo} onChange={(e) => cambiarLinea(l.clave, 'bodegaCodigo', e.target.value)}>
                            {bodegas.map((b) => <option key={b.codigo} value={b.codigo}>{b.codigo}{b.nombre ? ` - ${b.nombre}` : ''}</option>)}
                          </select>
                        </td>
                        <td><input style={{ width: 60 }} maxLength={10} value={l.motivo} onChange={(e) => cambiarLinea(l.clave, 'motivo', e.target.value)} /></td>
                        <td>{l.unidadMedida}</td>
                        <td style={{ textAlign: 'right' }}>
                          <input type="number" min="0" step="any" className="sin-flechas" style={{ width: 100, textAlign: 'right' }} value={l.cantidad}
                            onChange={(e) => cambiarLinea(l.clave, 'cantidad', e.target.value)} />
                        </td>
                        <td><input value={l.notas} onChange={(e) => cambiarLinea(l.clave, 'notas', e.target.value)} /></td>
                        <td><button type="button" className="btn btn-red btn-sm" title="Quitar" onClick={() => quitarLinea(l.clave)}><Icon name="delete" size={15} /></button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )
      )}

      {vista === 'historial' && (
        historial === null ? <p className="mini">Cargando…</p> : !historial.length ? (
          <EmptyState icon="compras" title="Sin solicitudes" description="Aquí aparecen las solicitudes de compra de tus centros de operación." />
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table>
              <thead>
                <tr><th>Documento</th><th>Fecha</th><th>Solicitante</th><th>Ítems</th><th>Estado</th><th>Notas</th><th></th></tr>
              </thead>
              <tbody>
                {historial.map((s) => (
                  <Fragment key={s.id}>
                    <tr>
                      <td style={{ fontWeight: 700 }}>{documento(s)}</td>
                      <td className="mini">{fechaTexto(s.fecha)}</td>
                      <td>{s.solicitanteNombre || s.solicitanteUsuario || '—'}</td>
                      <td>{s.detalle.length}</td>
                      <td><span className={`badge ${s.estado === 'ENVIADA' ? 'green' : s.estado === 'ERROR' ? 'red' : 'gray'}`}>{s.estado}</span></td>
                      <td className="mini">{s.notas || ''}</td>
                      <td><button type="button" className="btn btn-sm" onClick={() => setAbierta(abierta === s.id ? null : s.id)}>{abierta === s.id ? 'Ocultar' : 'Ver ítems'}</button></td>
                    </tr>
                    {abierta === s.id && (
                      <tr>
                        <td colSpan={7} style={{ background: 'var(--panel-2)' }}>
                          <table>
                            <thead>
                              <tr><th>#</th><th>Referencia</th><th>Descripción</th><th>Bodega</th><th>Motivo</th><th>U.M.</th><th style={{ textAlign: 'right' }}>Cant.</th><th>Notas</th></tr>
                            </thead>
                            <tbody>
                              {s.detalle.map((d) => (
                                <tr key={d.id}>
                                  <td>{d.linea}</td><td>{d.referencia || '—'}</td><td>{d.descripcion}</td>
                                  <td>{d.bodegaCodigo}{d.bodegaNombre ? ` - ${d.bodegaNombre}` : nombreBodega(d.bodegaCodigo) ? ` - ${nombreBodega(d.bodegaCodigo)}` : ''}</td>
                                  <td>{d.motivo}</td><td>{d.unidadMedida}</td>
                                  <td style={{ textAlign: 'right' }}>{cantidadTexto(d.cantidadSolicitada)}</td>
                                  <td className="mini">{d.notas || ''}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )
      )}
    </Modal>
  );
}
