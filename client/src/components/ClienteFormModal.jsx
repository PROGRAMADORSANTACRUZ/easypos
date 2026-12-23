// Formulario de cliente (tercero Siesa) compartido por el modulo Clientes y el cobro en Facturacion:
// la cajera crea el cliente desde la caja con los mismos datos, la busqueda en Siesa y el envio a Siesa.
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../api.js';
import { DOCUMENTOS_GENERICOS, MAX_DOCUMENTO, soloDigitos } from '../documento.js';
import { Icon } from '../icons.jsx';
import { useToast } from '../App.jsx';
import { Modal, Button } from './ui/index.jsx';
import { MARCA } from '../marca.js';

// Combo con busqueda para catalogos de Siesa: se escribe directamente en el campo y la lista se dibuja fija sobre
// la pantalla (no queda cortada por el scroll del modal) y se abre hacia arriba si abajo no hay espacio.
export function BuscadorUbicacionSiesa({ items, value, onChange, placeholder, placeholderBusqueda, deshabilitado }) {
  const [busqueda, setBusqueda] = useState('');
  const [abierto, setAbierto] = useState(false);
  const [posicion, setPosicion] = useState(null);
  const [activo, setActivo] = useState(0);
  const campo = useRef(null);
  const seleccionado = items.find((item) => item.codigo === value);
  const normalizar = (texto) => String(texto).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const consulta = normalizar(busqueda.trim());
  const resultados = (consulta ? items.filter((item) => normalizar(`${item.codigo} ${item.nombre}`).includes(consulta)) : items).slice(0, 200);

  const ubicar = () => {
    const rect = campo.current?.getBoundingClientRect();
    if (!rect) return;
    const alto = 260;
    const arriba = window.innerHeight - rect.bottom < alto + 8 && rect.top > window.innerHeight - rect.bottom;
    setPosicion({
      left: rect.left,
      width: rect.width,
      ...(arriba ? { bottom: window.innerHeight - rect.top + 4 } : { top: rect.bottom + 4 }),
      maxHeight: Math.max(140, Math.min(alto, arriba ? rect.top - 12 : window.innerHeight - rect.bottom - 12)),
    });
  };

  useEffect(() => {
    if (!abierto) return undefined;
    ubicar();
    const mover = () => ubicar();
    window.addEventListener('resize', mover);
    window.addEventListener('scroll', mover, true);
    return () => {
      window.removeEventListener('resize', mover);
      window.removeEventListener('scroll', mover, true);
    };
  }, [abierto]);

  const abrir = () => {
    if (deshabilitado) return;
    setBusqueda('');
    setActivo(0);
    setAbierto(true);
  };
  const cerrar = () => { setAbierto(false); setBusqueda(''); };
  const elegir = (codigo) => { onChange(codigo); cerrar(); campo.current?.blur(); };

  const teclas = (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); if (!abierto) abrir(); else setActivo((i) => Math.min(i + 1, resultados.length - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActivo((i) => Math.max(i - 1, 0)); }
    else if (e.key === 'Enter') { e.preventDefault(); if (abierto && resultados[activo]) elegir(resultados[activo].codigo); }
    else if (e.key === 'Escape' && abierto) { e.preventDefault(); e.stopPropagation(); cerrar(); }
    else if (e.key === 'Tab') cerrar();
  };

  return (
    <div className="cliente-picker">
      <input
        ref={campo}
        className="cliente-picker-input"
        disabled={deshabilitado}
        value={abierto ? busqueda : (seleccionado ? `${seleccionado.codigo} · ${seleccionado.nombre}` : '')}
        placeholder={abierto ? placeholderBusqueda : placeholder}
        onFocus={abrir}
        onClick={() => { if (!abierto) abrir(); }}
        onChange={(e) => { setBusqueda(e.target.value); setActivo(0); if (!abierto) setAbierto(true); }}
        onKeyDown={teclas}
        role="combobox"
        aria-expanded={abierto}
        autoComplete="off"
      />
      {abierto && !deshabilitado && posicion && createPortal(
        <>
          <div className="cliente-picker-backdrop cliente-picker-backdrop--fijo" onMouseDown={cerrar} />
          <div className="cliente-picker-pop cliente-picker-pop--fijo" style={{ left: posicion.left, width: posicion.width, top: posicion.top, bottom: posicion.bottom }}>
            <div className="cliente-picker-list" style={{ maxHeight: posicion.maxHeight }} role="listbox">
              {resultados.map((item, indice) => (
                <button
                  type="button"
                  key={item.codigo}
                  className={`cliente-picker-item ${item.codigo === value || indice === activo ? 'activo' : ''}`}
                  onMouseDown={(e) => { e.preventDefault(); elegir(item.codigo); }}
                  onMouseEnter={() => setActivo(indice)}
                >
                  <span style={{ fontWeight: 600 }}>{item.codigo} · {item.nombre}</span>
                </button>
              ))}
              {resultados.length === 0 && <div className="empty" style={{ padding: 10 }}>{items.length ? 'Sin resultados' : 'Cargando…'}</div>}
            </div>
          </div>
        </>,
        document.body,
      )}
    </div>
  );
}

export const CLIENTE_VACIO = {
  tipoCliente: 'NATURAL',
  tipoDocumento: 'CC',
  numeroDocumento: '',
  razonSocial: '',
  documento: '',
  nombres: '',
  apellidos: '',
  primerApellido: '',
  segundoApellido: '',
  sucursales: [],
  telefono: '',
  direccion: '',
  barrio: '',
  ciudad: '',
  email: '',
  municipioCodigo: '',
  municipioSiesaCodigo: '',
  responsableIVA: false,
  porcentajeEmpleado: '',
  porcentajeCliente: '',
  condicionPago: 'CONTADO',
  creditoDias: '',
  creditoCupo: '',
};

// Los NIT de empresa tienen 9 digitos y empiezan por 8 o 9.
const esNitEmpresa = (documento) => /^[89]\d{8}$/.test(documento);

function formDesdeCliente(c) {
  return {
    tipoCliente: c.tipoCliente || 'NATURAL',
    tipoDocumento: c.tipoDocumento || 'CC',
    numeroDocumento: soloDigitos(c.numeroDocumento),
    razonSocial: c.razonSocial || '',
    documento: soloDigitos(c.documento),
    nombres: c.nombres || '',
    apellidos: c.apellidos || '',
    primerApellido: (c.apellidos || '').trim().split(/\s+/)[0] || '',
    segundoApellido: (c.apellidos || '').trim().split(/\s+/).slice(1).join(' '),
    sucursales: (c.sucursales || []).map((sucursal) => ({
      ...sucursal,
      paisSiesaCodigo: sucursal.municipioSiesa?.departamento?.paisCodigo || '169',
      departamentoSiesaCodigo: sucursal.municipioSiesa?.departamentoCodigo || '',
    })),
    telefono: c.telefono || '',
    direccion: c.direccion || '',
    barrio: c.barrio || '',
    ciudad: c.ciudad || '',
    email: c.email || '',
    municipioCodigo: c.municipioCodigo || '',
    municipioSiesaCodigo: c.municipioSiesaCodigo || '',
    responsableIVA: !!c.responsableIVA,
    porcentajeEmpleado: c.porcentajeEmpleado ?? '',
    porcentajeCliente: c.porcentajeCliente ?? '',
    condicionPago: c.condicionPago || 'CONTADO',
    creditoDias: c.creditoDias ?? '',
    creditoCupo: c.creditoCupo ?? '',
  };
}

function formInicial(documentoInicial) {
  const documento = soloDigitos(documentoInicial || '');
  return esNitEmpresa(documento)
    ? { ...CLIENTE_VACIO, tipoCliente: 'JURIDICA', tipoDocumento: 'NIT', numeroDocumento: documento }
    : { ...CLIENTE_VACIO, numeroDocumento: documento };
}

// cliente: el cliente a editar (o null para uno nuevo); documentoInicial: cedula/NIT ya digitado al buscar.
// onGuardado(cliente) recibe el cliente creado o actualizado; onClose cierra la ventana.
export default function ClienteFormModal({ cliente = null, documentoInicial = '', onClose, onGuardado }) {
  const notify = useToast();
  const [editando, setEditando] = useState(cliente?.id || null);
  const [form, setForm] = useState(() => (cliente ? formDesdeCliente(cliente) : formInicial(documentoInicial)));
  const [paisSiesaCodigo, setPaisSiesaCodigo] = useState(cliente?.municipioSiesa?.departamento?.paisCodigo || '169');
  const [departamentosSiesa, setDepartamentosSiesa] = useState([]);
  const [departamentoSiesaCodigo, setDepartamentoSiesaCodigo] = useState(cliente?.municipioSiesa?.departamentoCodigo || '');
  const [ciudadesSiesa, setCiudadesSiesa] = useState([]);
  const [guardando, setGuardando] = useState(false);
  const [mostrarForm, setMostrarForm] = useState(true);
  const [confirmacionSiesa, setConfirmacionSiesa] = useState(null);
  const [buscandoSiesa, setBuscandoSiesa] = useState(false);
  const [avisoSiesa, setAvisoSiesa] = useState(null);

  useEffect(() => {
    let vigente = true;
    if (!paisSiesaCodigo) {
      setDepartamentosSiesa([]);
      return () => { vigente = false; };
    }
    api.get(`/catalogos-siesa/departamentos?paisCodigo=${encodeURIComponent(paisSiesaCodigo)}`)
      .then((lista) => { if (vigente) setDepartamentosSiesa(lista); })
      .catch((error) => { if (vigente) notify(error.message, 'err'); });
    return () => { vigente = false; };
  }, [paisSiesaCodigo]);

  useEffect(() => {
    let vigente = true;
    if (!departamentoSiesaCodigo) {
      setCiudadesSiesa([]);
      return () => { vigente = false; };
    }
    api.get(`/catalogos-siesa/ciudades?departamentoCodigo=${encodeURIComponent(departamentoSiesaCodigo)}`)
      .then((lista) => { if (vigente) setCiudadesSiesa(lista); })
      .catch((error) => { if (vigente) notify(error.message, 'err'); });
    return () => { vigente = false; };
  }, [departamentoSiesaCodigo]);

  const editarExistente = (local) => {
    setEditando(local.id);
    setPaisSiesaCodigo(local.municipioSiesa?.departamento?.paisCodigo || '169');
    setDepartamentoSiesaCodigo(local.municipioSiesa?.departamentoCodigo || '');
    setForm(formDesdeCliente(local));
  };

  // Enter en el documento: trae los datos del tercero desde Siesa para revisarlos y actualizarlos.
  const buscarEnSiesa = async () => {
    const documento = soloDigitos(form.numeroDocumento);
    if (!documento) return notify('Digita la cédula o el NIT', 'err');
    if (DOCUMENTOS_GENERICOS.has(documento)) return notify('El consumidor final no se consulta en Siesa', 'err');
    setBuscandoSiesa(true);
    try {
      const r = await api.get(`/clientes/siesa/tercero/${documento}`);
      if (!r.existe) return setAvisoSiesa({ titulo: 'El tercero no existe en Siesa', mensaje: `No se encontró ningún tercero con el documento ${documento} en Siesa. Puedes completar el formulario para crearlo.` });
      if (!r.datos) return setAvisoSiesa({ titulo: 'Tercero sin datos de cliente', mensaje: `El documento ${documento} existe como tercero en Siesa, pero no como cliente, así que no se pudieron traer sus datos.` });
      // Si el cliente ya esta en el POS se abre en modo edicion para no duplicarlo.
      if (!editando) {
        const locales = await api.get(`/clientes?q=${encodeURIComponent(documento)}`);
        const local = locales.find((c) => soloDigitos(c.numeroDocumento || c.documento) === documento);
        if (local) editarExistente(local);
      }
      const d = r.datos;
      const juridica = esNitEmpresa(documento);
      setForm((actual) => ({
        ...actual,
        tipoCliente: juridica ? 'JURIDICA' : 'NATURAL',
        tipoDocumento: juridica ? 'NIT' : 'CC',
        numeroDocumento: documento,
        ...(juridica
          ? { razonSocial: d.nombre.toUpperCase().slice(0, 50) }
          : {
            primerApellido: d.primerApellido.toUpperCase().slice(0, 15),
            segundoApellido: d.segundoApellido.toUpperCase().slice(0, 15),
            nombres: d.nombres.toUpperCase().slice(0, 20),
          }),
        direccion: (d.direccion || actual.direccion).toUpperCase().slice(0, 40),
        telefono: (d.telefono || actual.telefono).slice(0, 20),
        email: (d.email || actual.email).slice(0, 50),
        municipioSiesaCodigo: d.municipioCodigo || actual.municipioSiesaCodigo,
        ciudad: d.ciudadNombre || actual.ciudad,
        // Condicion de pago de Siesa: los clientes a credito (ej. 01D CREDITO 01 DIAS) no llevan forma de pago al facturar.
        ...(d.condicionPago && {
          condicionPago: d.condicionPago.credito ? 'CREDITO' : 'CONTADO',
          creditoDias: d.condicionPago.credito ? (d.condicionPago.dias ?? actual.creditoDias) : '',
          condicionPagoSiesa: [d.condicionPago.codigo, d.condicionPago.descripcion].filter(Boolean).join(' · '),
        }),
      }));
      if (d.departamentoCodigo) setDepartamentoSiesaCodigo(d.departamentoCodigo);
      notify('Datos traídos de Siesa: revísalos y guarda para actualizarlos');
    } catch (err) {
      setAvisoSiesa({ titulo: 'No se pudo consultar Siesa', mensaje: err.message });
    } finally {
      setBuscandoSiesa(false);
    }
  };

  // Persona natural se identifica con cedula y persona juridica con NIT, como lo pide la creacion de terceros.
  const cambiarTipoPersona = (tipoCliente) => setForm((actual) => ({
    ...actual,
    tipoCliente,
    tipoDocumento: tipoCliente === 'JURIDICA' ? 'NIT' : 'CC',
  }));

  // Datos que se guardan y se envian a Siesa: apellidos combinados y solo los nombres del tipo de persona elegido.
  const datosCliente = () => {
    const juridica = form.tipoCliente === 'JURIDICA';
    return {
      ...form,
      tipoDocumento: form.tipoDocumento || (juridica ? 'NIT' : 'CC'),
      razonSocial: juridica ? form.razonSocial.trim() : '',
      nombres: juridica ? '' : form.nombres.trim(),
      apellidos: juridica ? '' : [form.primerApellido, form.segundoApellido].map((s) => s.trim()).filter(Boolean).join(' '),
      primerApellido: juridica ? '' : form.primerApellido.trim(),
      segundoApellido: juridica ? '' : form.segundoApellido.trim(),
    };
  };

  const guardarCliente = async ({ enviarSiesa = false, actualizar = false } = {}) => {
    const datos = datosCliente();
    const guardado = editando ? await api.put(`/clientes/${editando}`, datos) : await api.post('/clientes', datos);
    const accion = editando ? 'actualizado' : 'agregado';
    let aviso = null;
    if (enviarSiesa) {
      try {
        const r = await api.post('/clientes/siesa/tercero', { ...datos, actualizar });
        aviso = {
          ok: true,
          titulo: r.accion === 'actualizado' ? 'Cliente actualizado con éxito' : 'Cliente creado con éxito',
          mensaje: `El documento ${r.nit} quedó en Siesa como tercero y como cliente (sucursal 001).`,
        };
      } catch (err) {
        aviso = { titulo: 'Siesa no confirmó el cliente', mensaje: `El cliente se ${accion === 'agregado' ? 'guardó' : 'actualizó'} en el POS, pero en Siesa: ${err.message}` };
      }
    } else {
      notify(`Cliente ${accion}`);
    }
    setMostrarForm(false);
    await onGuardado?.(guardado);
    // Con aviso de Siesa la ventana se cierra cuando la cajera lo lee.
    if (aviso) setAvisoSiesa(aviso);
    else onClose?.();
  };

  const guardar = async (e) => {
    e.preventDefault();
    const juridica = form.tipoCliente === 'JURIDICA';
    const documento = String(form.numeroDocumento || '').trim();
    if (!documento) return notify(juridica ? 'Indica el NIT' : 'Indica el número de cédula', 'err');
    if (juridica && !form.razonSocial.trim()) return notify('Indica la razón social', 'err');
    if (!juridica && (!form.primerApellido.trim() || !form.nombres.trim())) return notify('Indica el primer apellido y los nombres', 'err');
    if (!form.direccion.trim()) return notify('Indica la dirección', 'err');
    if (!form.municipioSiesaCodigo) return notify('Selecciona el departamento y la ciudad', 'err');
    if (form.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) return notify('Correo inválido', 'err');
    setGuardando(true);
    try {
      let siesa = null;
      if (MARCA.siesa && !DOCUMENTOS_GENERICOS.has(documento)) {
        try {
          siesa = await api.post('/clientes/siesa/consultar', datosCliente());
        } catch (err) {
          if (!confirm(`No se pudo consultar Siesa: ${err.message}\n\n¿Guardar el cliente solo en el POS?`)) return;
        }
      }
      if (siesa?.disponible && siesa.existe) {
        setConfirmacionSiesa(siesa);
        return;
      }
      await guardarCliente({ enviarSiesa: Boolean(siesa?.disponible) });
    } catch (err) {
      notify(err.message, 'err');
    } finally {
      setGuardando(false);
    }
  };

  // El tercero ya existe en Siesa: actualizarlo con lo digitado (y guardar el cliente) o volver al formulario.
  const confirmarActualizacionSiesa = async () => {
    setGuardando(true);
    try {
      await guardarCliente({ enviarSiesa: true, actualizar: true });
      setConfirmacionSiesa(null);
    } catch (err) {
      notify(err.message, 'err');
    } finally {
      setGuardando(false);
    }
  };

  const cerrarAviso = () => {
    setAvisoSiesa(null);
    if (!mostrarForm) onClose?.();
  };

  return (
    <>
      {mostrarForm && (
        <Modal
          title={editando ? 'Editar cliente' : 'Nuevo cliente'}
          onClose={confirmacionSiesa || avisoSiesa ? undefined : onClose}
          size="lg"
          footer={(
            <>
              <Button variant="secondary" onClick={onClose}>Cancelar</Button>
              <Button variant="primary" type="submit" form="cliente-form" loading={guardando}>
                {editando ? 'Guardar cambios' : 'Agregar cliente'}
              </Button>
            </>
          )}
        >
          <form id="cliente-form" onSubmit={guardar}>
            <p className="mini" style={{ marginTop: 0 }}>
              Datos del tercero que se envían a Siesa (los campos con * son obligatorios).
            </p>
            <div className="grid form-3col" style={{ gap: 12 }}>
              <div className="field">
                <label>Tipo de persona *</label>
                <select value={form.tipoCliente} onChange={(e) => cambiarTipoPersona(e.target.value)}>
                  <option value="NATURAL">Persona natural (cédula)</option>
                  <option value="JURIDICA">Persona jurídica (NIT)</option>
                </select>
              </div>
              <div className="field" style={{ gridColumn: 'span 2' }}>
                <label>{form.tipoCliente === 'JURIDICA' ? 'NIT *' : 'Número de cédula *'}{buscandoSiesa ? ' · buscando en Siesa…' : ''}</label>
                <input
                  value={form.numeroDocumento}
                  onChange={(e) => setForm({ ...form, numeroDocumento: soloDigitos(e.target.value) })}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (MARCA.siesa) buscarEnSiesa(); } }}
                  inputMode="numeric"
                  maxLength={MAX_DOCUMENTO}
                  disabled={buscandoSiesa}
                  placeholder={MARCA.siesa ? 'Solo números · Enter para buscar en Siesa' : 'Solo números'}
                />
              </div>
              {form.tipoCliente === 'JURIDICA' ? (
                <div className="field" style={{ gridColumn: '1 / -1' }}>
                  <label>Razón social *</label>
                  <input value={form.razonSocial} maxLength={50} onChange={(e) => setForm({ ...form, razonSocial: e.target.value.toUpperCase() })} placeholder="Razón social de la empresa" />
                </div>
              ) : (
                <>
                  <div className="field">
                    <label>Primer apellido *</label>
                    <input value={form.primerApellido} maxLength={15} onChange={(e) => setForm({ ...form, primerApellido: e.target.value.toUpperCase() })} placeholder="Primer apellido" />
                  </div>
                  <div className="field">
                    <label>Segundo apellido</label>
                    <input value={form.segundoApellido} maxLength={15} onChange={(e) => setForm({ ...form, segundoApellido: e.target.value.toUpperCase() })} placeholder="Segundo apellido" />
                  </div>
                  <div className="field">
                    <label>Nombres *</label>
                    <input value={form.nombres} maxLength={20} onChange={(e) => setForm({ ...form, nombres: e.target.value.toUpperCase() })} placeholder="Nombres" />
                  </div>
                </>
              )}
              <div className="field" style={{ gridColumn: 'span 2' }}>
                <label>Dirección *</label>
                <input value={form.direccion} maxLength={40} onChange={(e) => setForm({ ...form, direccion: e.target.value.toUpperCase() })} placeholder="Ej. CL 45 # 20-10" />
              </div>
              <div className="field">
                <label>Teléfono</label>
                <input value={form.telefono} maxLength={20} inputMode="tel" onChange={(e) => setForm({ ...form, telefono: e.target.value })} placeholder="Número de teléfono" />
              </div>
              <div className="field">
                <label>Departamento *</label>
                <BuscadorUbicacionSiesa
                  items={departamentosSiesa}
                  value={departamentoSiesaCodigo}
                  placeholder="Seleccionar departamento…"
                  placeholderBusqueda="Buscar código o departamento…"
                  onChange={(codigo) => {
                    setDepartamentoSiesaCodigo(codigo);
                    setForm({ ...form, municipioSiesaCodigo: '', ciudad: '' });
                  }}
                />
              </div>
              <div className="field">
                <label>Ciudad *</label>
                <BuscadorUbicacionSiesa
                  key={departamentoSiesaCodigo}
                  items={ciudadesSiesa}
                  value={form.municipioSiesaCodigo}
                  placeholder="Seleccionar ciudad…"
                  placeholderBusqueda="Buscar código o ciudad…"
                  deshabilitado={!departamentoSiesaCodigo}
                  onChange={(codigo) => {
                    const ciudad = ciudadesSiesa.find((item) => item.codigo === codigo);
                    setForm({ ...form, municipioSiesaCodigo: codigo, ciudad: ciudad?.nombre || '' });
                  }}
                />
              </div>
              <div className="field">
                <label>Correo</label>
                <input type="email" maxLength={50} value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="correo@ejemplo.com" />
              </div>
              <div className="field">
                <label htmlFor="cliente-condicion">Condición de pago</label>
                <select id="cliente-condicion" value={form.condicionPago} onChange={(e) => setForm({ ...form, condicionPago: e.target.value })}>
                  <option value="CONTADO">Contado</option>
                  <option value="CREDITO">Crédito (sin forma de pago al facturar)</option>
                </select>
                {form.condicionPagoSiesa && (
                  <div className="mini" style={{ marginTop: 4 }} title="Condición de pago del cliente en Siesa">
                    Siesa: {form.condicionPagoSiesa}
                  </div>
                )}
              </div>
              {form.condicionPago === 'CREDITO' && (
                <div className="field">
                  <label htmlFor="cliente-credito-dias">Días de crédito</label>
                  <input id="cliente-credito-dias" type="number" min="0" max="365" value={form.creditoDias}
                    onChange={(e) => setForm({ ...form, creditoDias: e.target.value })} placeholder="Ej: 1, 30" />
                </div>
              )}
            </div>
          </form>
        </Modal>
      )}

      {avisoSiesa && (
        <Modal
          title={avisoSiesa.titulo}
          onClose={cerrarAviso}
          size="sm"
          footer={<Button variant="primary" onClick={cerrarAviso} autoFocus>Entendido</Button>}
        >
          <div className="row" style={{ gap: 12, alignItems: 'flex-start' }}>
            <span style={{ color: avisoSiesa.ok ? 'var(--green)' : 'var(--red)', flexShrink: 0 }}><Icon name={avisoSiesa.ok ? 'check' : 'close'} size={28} /></span>
            <p style={{ margin: 0 }}>{avisoSiesa.mensaje}</p>
          </div>
        </Modal>
      )}

      {confirmacionSiesa && (
        <Modal
          title="El cliente ya existe en Siesa"
          subtitle={`Documento ${confirmacionSiesa.tercero.nit} · ${confirmacionSiesa.resultado === 2 ? 'existe como tercero y como cliente' : 'existe como tercero'}`}
          onClose={guardando ? undefined : () => setConfirmacionSiesa(null)}
          size="md"
          footer={(
            <>
              <Button variant="secondary" onClick={() => setConfirmacionSiesa(null)} disabled={guardando}>Cancelar</Button>
              <Button variant="primary" onClick={confirmarActualizacionSiesa} loading={guardando}>Actualizar datos en Siesa</Button>
            </>
          )}
        >
          <p style={{ marginTop: 0 }}>
            ¿Deseas reemplazar los datos del tercero en Siesa con la información digitada? Si cancelas, vuelves al formulario y no se guarda nada.
          </p>
          <table>
            <thead><tr><th>Campo</th><th>Hoy en Siesa</th><th>Información digitada</th></tr></thead>
            <tbody>
              {[
                ['Nombre', confirmacionSiesa.existente?.nombre, confirmacionSiesa.tercero.razon_social],
                ['Dirección', confirmacionSiesa.existente?.direccion, confirmacionSiesa.tercero.direccion],
                ['Teléfono', confirmacionSiesa.existente?.telefono, confirmacionSiesa.tercero.telefono],
                ['Correo', confirmacionSiesa.existente?.email, confirmacionSiesa.tercero.correo_electronico],
              ].map(([campo, actual, nuevo]) => (
                <tr key={campo}>
                  <td style={{ fontWeight: 600 }}>{campo}</td>
                  <td className="mini">{actual || '—'}</td>
                  <td className="mini" style={actual && nuevo && String(actual).toUpperCase() !== String(nuevo).toUpperCase() ? { color: 'var(--red)', fontWeight: 600 } : undefined}>{nuevo || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!confirmacionSiesa.existente && <p className="mini">No se pudieron leer los datos actuales de Siesa; solo se sabe que el tercero existe.</p>}
        </Modal>
      )}
    </>
  );
}
