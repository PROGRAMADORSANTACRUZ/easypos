import { Fragment, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, money } from '../api.js';
import { Icon } from '../icons.jsx';
import { useToast, useAuth } from '../App.jsx';
import CierreCajaModal from '../components/CierreCajaModal.jsx';
import { imprimirCierreCaja } from '../tirillaCierre.js';
import { htmlTirillaEgreso } from '../tirillaEgresoHtml.js';
import { abrirVentanaVacia, escribirEImprimir, estiloPagina, formatoDe } from '../print.js';
import CruceCierreModal from '../components/CruceCierreModal.jsx';
import { RecogidaCaja, IndicadorRecogida, useRecogidaCaja } from '../components/RecogidaParcialModal.jsx';
import { PageHeader, Modal, Button, EmptyState, LoadingState } from '../components/ui/index.jsx';
import { diaColombia } from '../fechaComercial.js';

const puede = (user, codigo) => (user?.permisos || []).includes(codigo);

export default function Caja() {
  const { user } = useAuth();
  const notify = useToast();
  const navigate = useNavigate();

  const puedeCrear = puede(user, 'caja.crear');
  const puedeAbrir = puede(user, 'caja.abrir');
  const puedeCerrar = puede(user, 'caja.cerrar');

  const [cajas, setCajas] = useState([]);
  const [aperturas, setAperturas] = useState([]);
  const [cuentasContables, setCuentasContables] = useState([]);
  const [cargando, setCargando] = useState(true);
  const [periodoTurnos, setPeriodoTurnos] = useState('todas');
  const [fechasTurnos, setFechasTurnos] = useState({ desde: '', hasta: '' });

  const [valorInicial, setValorInicial] = useState('');
  const [abrirModal, setAbrirModal] = useState(false);
  const [procesando, setProcesando] = useState(false);
  const [cerrando, setCerrando] = useState(null);
  const [cruzando, setCruzando] = useState(null);
  const [tipoMovimiento, setTipoMovimiento] = useState(null);
  const [montoMovimiento, setMontoMovimiento] = useState('');
  const [motivoMovimiento, setMotivoMovimiento] = useState('');
  const [cuentaContableId, setCuentaContableId] = useState('');
  const [guardandoMovimiento, setGuardandoMovimiento] = useState(false);
  const [aperturaPagosAbierta, setAperturaPagosAbierta] = useState(null);
  const [cuadresPagos, setCuadresPagos] = useState({});
  const [cargandoCuadre, setCargandoCuadre] = useState(null);
  const [abrirCajonModal, setAbrirCajonModal] = useState(false);
  const [impresorasCajon, setImpresorasCajon] = useState([]);
  const [impresoraCajon, setImpresoraCajon] = useState('');
  const [supervisorUsuario, setSupervisorUsuario] = useState('');
  const [supervisorPassword, setSupervisorPassword] = useState('');
  const [cargandoImpresorasCajon, setCargandoImpresorasCajon] = useState(false);
  const [abriendoCajon, setAbriendoCajon] = useState(false);

  const cargar = async () => {
    try {
      setCargando(true);
      // Las cuentas se cargan aparte: si el usuario no puede ver alguna lista, igual le aparecen para ingresos y egresos.
      api.get('/aperturas/cuentas-egreso')
        .then((ctas) => setCuentasContables(Array.isArray(ctas) ? ctas : []))
        .catch((e) => notify(`No se pudieron cargar las cuentas contables: ${e.message}`, 'err'));
      const [cs, aps] = await Promise.all([api.get('/cajas'), api.get('/aperturas')]);
      setCajas(cs);
      setAperturas(aps);
    } catch (e) {
      notify(e.message, 'err');
    } finally {
      setCargando(false);
    }
  };
  useEffect(() => { cargar(); }, []);

  // La caja es única: se usa la primera existente.
  const caja = cajas[0] || null;

  const crearCaja = async () => {
    try {
      setProcesando(true);
      await api.post('/cajas', { nombre: 'Caja principal' });
      notify('Caja creada');
      await cargar();
    } catch (err) {
      notify(err.message, 'err');
    } finally {
      setProcesando(false);
    }
  };

  const abrir = async (e) => {
    e.preventDefault();
    try {
      setProcesando(true);
      // Sin caja creada (el cajero no puede crearla) el turno se abre igual, sin caja asociada.
      await api.post('/aperturas', { cajaId: caja?.id || null, valorInicial: Number(valorInicial) || 0 });
      notify('Caja abierta');
      setValorInicial('');
      setAbrirModal(false);
      cargar();
    } catch (err) {
      notify(err.message, 'err');
    } finally {
      setProcesando(false);
    }
  };

  const prepararAperturaCajon = async () => {
    const puente = window.posDesktop?.cashDrawer;
    if (!puente) {
      notify('El cajón USB solo se puede abrir desde la aplicación de escritorio del POS.', 'err');
      return;
    }
    setAbrirCajonModal(true);
    setCargandoImpresorasCajon(true);
    try {
      const lista = await puente.listPrinters();
      setImpresorasCajon(lista);
      setImpresoraCajon(lista.length === 1 ? lista[0].name : '');
    } catch (err) {
      setAbrirCajonModal(false);
      notify(err.message, 'err');
    } finally {
      setCargandoImpresorasCajon(false);
    }
  };

  const cerrarCajonModal = () => {
    setAbrirCajonModal(false);
    setSupervisorUsuario('');
    setSupervisorPassword('');
    setImpresoraCajon('');
  };

  const abrirCajon = async (e) => {
    e.preventDefault();
    const puente = window.posDesktop?.cashDrawer;
    if (!puente) return notify('El cajón USB solo se puede abrir desde la aplicación de escritorio del POS.', 'err');
    if (!impresoraCajon) return notify('Selecciona la impresora térmica conectada al cajón.', 'err');
    try {
      setAbriendoCajon(true);
      await puente.open({
        printerName: impresoraCajon,
        usuario: supervisorUsuario.trim(),
        password: supervisorPassword,
      });
      notify('Comando de apertura enviado');
      cerrarCajonModal();
    } catch (err) {
      notify(err.message, 'err');
    } finally {
      setAbriendoCajon(false);
      setSupervisorPassword('');
    }
  };

  const cerrar = (ap) => setCerrando(ap);
  const imprimirEgreso = (ventana, movimiento, opciones = {}) => Promise.all([api.get('/empresa').catch(() => null), formatoDe('formatoFactura')])
    .then(([empresa, formato]) => escribirEImprimir(ventana, htmlTirillaEgreso(movimiento, { empresa, estilo: estiloPagina(formato), ...opciones })));
  // Reimpresion de un egreso del historial: el total del turno se cuenta hasta ese egreso.
  const reimprimirEgreso = (ap, movimiento, movimientos) => {
    const ventana = abrirVentanaVacia();
    const hasta = movimientos.filter((m) => m.tipo === 'EGRESO' && new Date(m.fecha) <= new Date(movimiento.fecha));
    imprimirEgreso(ventana, {
      ...movimiento,
      apertura: { caja: { nombre: ap.caja?.nombre } },
      totalTipoTurno: hasta.reduce((suma, m) => suma + (Number(m.monto) || 0), 0),
      cantidadTipoTurno: hasta.length,
    }, { reimpresion: true }).catch((err) => { ventana?.close?.(); notify(`No se pudo reimprimir: ${err.message}`, 'err'); });
  };
  const registrarMovimiento = async (e) => {
    e.preventDefault();
    if (!turnoAbierto) return;
    // La ventana de la tirilla del egreso se abre antes de cualquier await (si no, el navegador la bloquea).
    const ventana = tipoMovimiento === 'EGRESO' ? abrirVentanaVacia() : null;
    try {
      setGuardandoMovimiento(true);
      const movimiento = await api.post(`/aperturas/${turnoAbierto.id}/movimientos`, {
        tipo: tipoMovimiento,
        monto: Number(montoMovimiento),
        motivo: motivoMovimiento.trim(),
        cuentaContableId: cuentaContableId || null,
      });
      notify(`${tipoMovimiento === 'INGRESO' ? 'Ingreso' : 'Egreso'} registrado`);
      if (ventana) {
        imprimirEgreso(ventana, movimiento)
          .catch((err) => { ventana.close?.(); notify(`El egreso quedó registrado, pero no se pudo imprimir la tirilla: ${err.message}`, 'err'); });
      }
      setTipoMovimiento(null);
      setMontoMovimiento('');
      setMotivoMovimiento('');
      setCuentaContableId('');
      setCuadresPagos((actuales) => {
        const nuevos = { ...actuales };
        delete nuevos[turnoAbierto.id];
        return nuevos;
      });
      await cargar();
      recogida.revisar();
      if (aperturaPagosAbierta === turnoAbierto.id) {
        const cuadre = await api.get(`/aperturas/${turnoAbierto.id}/cuadre`);
        setCuadresPagos((actuales) => ({ ...actuales, [turnoAbierto.id]: cuadre }));
      }
    } catch (err) {
      ventana?.close?.();
      notify(err.message, 'err');
    } finally {
      setGuardandoMovimiento(false);
    }
  };
  const fmt = (f) => (f ? new Date(f).toLocaleString() : '—');
  const turnoAbierto = aperturas.find((a) => a.estado === 'ABIERTA') || null;
  // Filtro por fecha de apertura (dia de Colombia) del historial de turnos.
  const turnosFiltrados = aperturas.filter((a) => {
    const dia = diaColombia(a.fechaApertura);
    return (!fechasTurnos.desde || dia >= fechasTurnos.desde) && (!fechasTurnos.hasta || dia <= fechasTurnos.hasta);
  });
  const aplicarPeriodoTurnos = (valor) => {
    setPeriodoTurnos(valor);
    const hoy = diaColombia(new Date());
    const hace = (dias) => diaColombia(new Date(Date.now() - dias * 86400000));
    if (valor === 'todas') setFechasTurnos({ desde: '', hasta: '' });
    else if (valor === 'hoy') setFechasTurnos({ desde: hoy, hasta: hoy });
    else if (valor === 'ayer') setFechasTurnos({ desde: hace(1), hasta: hace(1) });
    else if (valor === '7') setFechasTurnos({ desde: hace(6), hasta: hoy });
    else if (valor === 'mes') setFechasTurnos({ desde: `${hoy.slice(0, 7)}-01`, hasta: hoy });
  };

  const recogida = useRecogidaCaja(turnoAbierto?.id);
  const abrirRecogida = () => recogida.abrirManual().catch((err) => notify(err.message, 'err'));
  const recogidaRegistrada = async () => {
    const id = turnoAbierto.id;
    setCuadresPagos((actuales) => {
      const nuevos = { ...actuales };
      delete nuevos[id];
      return nuevos;
    });
    await cargar();
    if (aperturaPagosAbierta === id) {
      try {
        const cuadre = await api.get(`/aperturas/${id}/cuadre`);
        setCuadresPagos((actuales) => ({ ...actuales, [id]: cuadre }));
      } catch (err) {
        notify(err.message, 'err');
      }
    }
  };

  const alternarDesglose = async (ap) => {
    if (aperturaPagosAbierta === ap.id) {
      setAperturaPagosAbierta(null);
      return;
    }
    setAperturaPagosAbierta(ap.id);
    if (cuadresPagos[ap.id]) return;
    try {
      setCargandoCuadre(ap.id);
      const cuadre = await api.get(`/aperturas/${ap.id}/cuadre`);
      setCuadresPagos((actuales) => ({ ...actuales, [ap.id]: cuadre }));
    } catch (error) {
      notify(error.message, 'err');
      setAperturaPagosAbierta(null);
    } finally {
      setCargandoCuadre(null);
    }
  };

  const pagosAgrupados = (desglose = []) => {
    const resumen = new Map();
    for (const pago of desglose) {
      const metodo = /efectivo/i.test(pago.metodo) ? 'Efectivo'
        : /transfer/i.test(pago.metodo) ? 'Transferencia'
          : /tarjeta|datafono|datáfono/i.test(pago.metodo) ? 'Tarjeta'
            : /cr[eé]dito/i.test(pago.metodo) ? 'Crédito'
              : pago.metodo || 'Otros';
      resumen.set(metodo, (resumen.get(metodo) || 0) + pago.monto);
    }
    return ['Efectivo', 'Transferencia', 'Tarjeta', 'Crédito', ...resumen.keys()]
      .filter((metodo, indice, lista) => lista.indexOf(metodo) === indice)
      .map((metodo) => ({ metodo, monto: resumen.get(metodo) || 0 }));
  };

  if (cargando) return <div><PageHeader title="Caja" subtitle="Abre la caja con la base para facturar y dar vueltos." /><LoadingState /></div>;

  return (
    <div>
      <PageHeader title="Caja" subtitle="Abre la caja con la base para poder facturar y dar vueltos." />

      {turnoAbierto ? (
        <div className="card" style={{ marginBottom: 16, borderLeft: '4px solid var(--green)' }}>
          <div className="row between" style={{ flexWrap: 'wrap', gap: 8 }}>
            <div>
              <Icon name="cash" size={16} /> <b>Caja abierta</b> — base <b>{money(turnoAbierto.valorInicial)}</b>
              <span className="mini" style={{ marginLeft: 8 }}>desde {fmt(turnoAbierto.fechaApertura)}</span>
            </div>
            <div className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <IndicadorRecogida estado={recogida.estado} onClick={abrirRecogida} />
              {puedeAbrir && <Button variant="secondary" size="sm" icon="cash" onClick={prepararAperturaCajon}>Abrir cajón</Button>}
              <Button variant="success" size="sm" icon="add" onClick={() => { setCuentaContableId(''); setTipoMovimiento('INGRESO'); }}>Ingreso</Button>
              <Button variant="danger" size="sm" icon="minus" onClick={() => { setCuentaContableId(''); setTipoMovimiento('EGRESO'); }}>Egreso</Button>
              <Button variant="secondary" size="sm" icon="cash" onClick={abrirRecogida}>Recogida parcial</Button>
              {(puede(user, 'facturas.ver') || puede(user, 'factura_venta.ver')) && <Button variant="primary" size="sm" onClick={() => navigate(puede(user, 'facturas.ver') ? '/facturas' : '/cotizaciones')}>Ir a facturar <Icon name="forward" size={14} /></Button>}
              {puedeCerrar && <Button variant="secondary" size="sm" icon="lock" onClick={() => cerrar(turnoAbierto)}>Cerrar caja</Button>}
            </div>
          </div>
        </div>
      ) : !caja && !puedeAbrir ? (
        <div className="card" style={{ marginBottom: 16 }}>
          <EmptyState
            icon="caja"
            title="No hay caja configurada"
            description="Crea la caja del negocio para empezar a abrir turnos."
            action={puedeCrear && <Button variant="primary" icon="add" loading={procesando} onClick={crearCaja} title="Crear caja" />}
          />
        </div>
      ) : (
        <div className="card" style={{ marginBottom: 16, borderLeft: '4px solid var(--primary)' }}>
          <div className="row between" style={{ flexWrap: 'wrap', gap: 8 }}>
            <div>
              <Icon name="lock" size={16} /> <b>No hay caja abierta.</b>{' '}
              {puedeAbrir ? 'Abre un turno con la base inicial.' : 'Pide a un cajero o administrador que abra la caja.'}
            </div>
            {puedeAbrir && (
              <div className="row" style={{ gap: 8 }}>
                <Button variant="secondary" icon="cash" onClick={prepararAperturaCajon}>Abrir cajón</Button>
                <Button variant="primary" icon="cash" onClick={() => setAbrirModal(true)}>Abrir caja</Button>
              </div>
            )}
          </div>
        </div>
      )}

      <div className="card">
        <div className="row between" style={{ flexWrap: 'wrap', gap: 10, alignItems: 'flex-end', marginBottom: 10 }}>
          <h3 style={{ margin: 0 }}>Historial de turnos</h3>
          <div className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' }}>
            <div className="field" style={{ margin: 0 }}>
              <label htmlFor="turnos-periodo">Periodo</label>
              <select id="turnos-periodo" value={periodoTurnos} onChange={(e) => aplicarPeriodoTurnos(e.target.value)}>
                <option value="todas">Todos</option>
                <option value="hoy">Hoy</option>
                <option value="ayer">Ayer</option>
                <option value="7">Últimos 7 días</option>
                <option value="mes">Este mes</option>
                <option value="personalizado">Personalizado</option>
              </select>
            </div>
            <div className="field" style={{ margin: 0 }}>
              <label htmlFor="turnos-desde">Fecha inicial</label>
              <input id="turnos-desde" type="date" value={fechasTurnos.desde} onChange={(e) => { setPeriodoTurnos('personalizado'); setFechasTurnos((f) => ({ ...f, desde: e.target.value })); }} />
            </div>
            <div className="field" style={{ margin: 0 }}>
              <label htmlFor="turnos-hasta">Fecha final</label>
              <input id="turnos-hasta" type="date" value={fechasTurnos.hasta} onChange={(e) => { setPeriodoTurnos('personalizado'); setFechasTurnos((f) => ({ ...f, hasta: e.target.value })); }} />
            </div>
          </div>
        </div>
        {turnosFiltrados.length === 0 ? (
          <EmptyState icon="caja" title="Sin turnos" description={aperturas.length ? 'No hay turnos en las fechas seleccionadas.' : 'Aún no se ha abierto ningún turno de caja.'} />
        ) : (
          <table>
            <thead>
              <tr>
                <th>Usuario</th><th style={{ textAlign: 'right' }}>Base</th>
                <th style={{ textAlign: 'right' }}>Esperado</th><th style={{ textAlign: 'right' }}>Contado</th><th style={{ textAlign: 'right' }}>Dif.</th>
                <th>Apertura</th><th>Cierre</th><th>Estado</th><th>Medios de pago</th><th></th>
              </tr>
            </thead>
            <tbody>
              {turnosFiltrados.map((ap) => (
                <Fragment key={ap.id}>
                <tr>
                  <td>{ap.usuario?.usuario || '—'}</td>
                  <td style={{ textAlign: 'right' }}>{money(ap.valorInicial)}</td>
                  <td style={{ textAlign: 'right' }}>{ap.valorEsperado != null ? money(ap.valorEsperado) : '—'}</td>
                  <td style={{ textAlign: 'right' }}>{ap.valorContado != null ? money(ap.valorContado) : '—'}</td>
                  <td style={{ textAlign: 'right', color: ap.diferencia == null ? undefined : ap.diferencia === 0 ? 'var(--green)' : 'var(--red)' }}>
                    {ap.diferencia != null ? money(ap.diferencia) : '—'}
                  </td>
                  <td className="mini">{fmt(ap.fechaApertura)}</td>
                  <td className="mini">{fmt(ap.fechaCierre)}</td>
                  <td><span className={`badge ${ap.estado === 'ABIERTA' ? 'green' : 'gray'}`}>{ap.estado || '—'}</span></td>
                  <td>
                    <button className="btn btn-sm" onClick={() => alternarDesglose(ap)} aria-expanded={aperturaPagosAbierta === ap.id}>
                      {aperturaPagosAbierta === ap.id ? 'Ocultar' : 'Ver desglose'}
                    </button>
                  </td>
                  <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                    {puedeCerrar && ap.estado === 'ABIERTA' && (
                      <Button variant="secondary" size="sm" onClick={() => cerrar(ap)}>Cerrar</Button>
                    )}
                    {ap.estado === 'CERRADA' && (
                      <button
                        className="btn btn-sm"
                        title={`Reimprimir la tirilla del cierre${ap.numeroCierre ? ` N.º ${ap.numeroCierre}` : ''}`}
                        onClick={() => imprimirCierreCaja(ap.id).catch((err) => notify(err.message, 'err'))}
                      >
                        <Icon name="receipt" size={15} /> Tirilla{ap.numeroCierre ? ` #${ap.numeroCierre}` : ''}
                      </button>
                    )}
                    {ap.estado === 'CERRADA' && puedeCerrar && Array.isArray(ap.cuadreMedios?.medios) && (
                      <button className="btn btn-sm" style={{ marginLeft: 6 }} title="Cruzar el sobrante de un medio con el faltante de otro" onClick={() => setCruzando(ap)}>
                        Cruzar medios
                      </button>
                    )}
                  </td>
                </tr>
                {aperturaPagosAbierta === ap.id && (
                  <tr key={`${ap.id}-pagos`}>
                    <td colSpan={10} style={{ background: 'var(--panel-2)' }}>
                      {cargandoCuadre === ap.id && !cuadresPagos[ap.id] ? <span className="mini">Calculando desglose…</span> : (
                        <div className="row" style={{ gap: 20, flexWrap: 'wrap' }}>
                          {pagosAgrupados(cuadresPagos[ap.id]?.desglosePagos).map(({ metodo, monto }) => (
                            <span key={metodo}><b>{metodo}:</b> {money(monto)}</span>
                          ))}
                          <span><b>Ingresos:</b> {money(cuadresPagos[ap.id]?.totalIngresos || 0)}</span>
                          <span><b>Egresos:</b> {money(cuadresPagos[ap.id]?.totalEgresos || 0)}</span>
                          <span><b>Recogidas:</b> {money(cuadresPagos[ap.id]?.totalRecogidas || 0)}</span>
                        </div>
                      )}
                      {ap.cuadreMedios && (
                        <div style={{ marginTop: 12 }}>
                          <b>Conteo al cierre</b>
                          {[{ nombre: 'Base y movimientos', ...ap.cuadreMedios.base }, ...ap.cuadreMedios.medios].map((medio) => (
                            <div key={medio.id || 'base'} className="mini">
                              {medio.nombre}{medio.id ? ` (${medio.id})` : ''}: esperado {medio.esperado == null ? 'No disponible' : money(medio.esperado)} · contado {medio.contado == null ? '—' : money(medio.contado)} · diferencia {medio.diferencia == null ? '—' : money(medio.diferencia)}
                            </div>
                          ))}
                          {!!ap.cuadreMedios.sinAsignar?.length && <div className="mini">Pagos sin asignar: {ap.cuadreMedios.sinAsignar.map((p) => `${p.metodo}: ${money(p.monto)}`).join(' · ')}</div>}
                        </div>
                      )}
                      {!!cuadresPagos[ap.id]?.movimientos?.length && (
                        <table style={{ marginTop: 12 }}>
                          <thead><tr><th>Tipo</th><th style={{ textAlign: 'right' }}>Monto</th><th>Cuenta</th><th>Motivo</th><th>Usuario</th><th>Fecha</th><th></th></tr></thead>
                          <tbody>{cuadresPagos[ap.id].movimientos.map((movimiento) => (
                            <tr key={movimiento.id}>
                              <td>{movimiento.tipo}</td>
                              <td style={{ textAlign: 'right' }}>{money(movimiento.monto)}</td>
                              <td>{movimiento.cuentaContable ? `${movimiento.cuentaContable.codigo} · ${movimiento.cuentaContable.nombre}` : '—'}</td>
                              <td>{movimiento.motivo}</td>
                              <td>{movimiento.usuario?.usuario || '—'}</td>
                              <td className="mini">{fmt(movimiento.fecha)}</td>
                              <td>
                                {movimiento.tipo === 'EGRESO' && (
                                  <button type="button" className="btn btn-sm" title="Reimprimir tirilla del egreso" onClick={() => reimprimirEgreso(ap, movimiento, cuadresPagos[ap.id].movimientos)}>
                                    <Icon name="receipt" size={14} /> Reimprimir
                                  </button>
                                )}
                              </td>
                            </tr>
                          ))}</tbody>
                        </table>
                      )}
                    </td>
                  </tr>
                )}
                </Fragment>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {abrirModal && (
        <Modal
          title="Abrir caja"
          subtitle="Ingresa la base inicial con la que arranca el turno."
          onClose={() => setAbrirModal(false)}
          size="sm"
          footer={(
            <>
              <Button variant="secondary" onClick={() => setAbrirModal(false)}>Cancelar</Button>
              <Button variant="primary" type="submit" form="abrir-caja-form" loading={procesando}>Abrir caja</Button>
            </>
          )}
        >
          <form id="abrir-caja-form" onSubmit={abrir}>
            <div className="field">
              <label>Base inicial</label>
              <input type="number" step="any" value={valorInicial} onChange={(e) => setValorInicial(e.target.value)} autoFocus placeholder="0" />
            </div>
          </form>
        </Modal>
      )}

      {abrirCajonModal && (
        <Modal
          title="Abrir cajón monedero"
          subtitle="La apertura requiere credenciales de un supervisor."
          onClose={cerrarCajonModal}
          size="sm"
          footer={(
            <>
              <Button variant="secondary" onClick={cerrarCajonModal}>Cancelar</Button>
              <Button
                variant="primary"
                type="submit"
                form="abrir-cajon-form"
                loading={abriendoCajon}
                disabled={cargandoImpresorasCajon || impresorasCajon.length === 0}
              >
                Abrir cajón
              </Button>
            </>
          )}
        >
          <form id="abrir-cajon-form" onSubmit={abrirCajon}>
            <div className="field">
              <label htmlFor="cajon-impresora">Impresora térmica</label>
              <select
                id="cajon-impresora"
                value={impresoraCajon}
                onChange={(e) => setImpresoraCajon(e.target.value)}
                required
                disabled={cargandoImpresorasCajon}
              >
                <option value="">{cargandoImpresorasCajon ? 'Buscando impresoras…' : 'Seleccionar impresora…'}</option>
                {impresorasCajon.map((impresora) => (
                  <option key={impresora.name} value={impresora.name}>{impresora.displayName || impresora.name}</option>
                ))}
              </select>
              {!cargandoImpresorasCajon && impresorasCajon.length === 0 && (
                <small>No se detectaron impresoras instaladas en este equipo.</small>
              )}
              <small>Selecciona la impresora térmica a la que está conectado el cajón por RJ11.</small>
            </div>
            <div className="field">
              <label htmlFor="cajon-supervisor">Usuario supervisor</label>
              <input
                id="cajon-supervisor"
                value={supervisorUsuario}
                onChange={(e) => setSupervisorUsuario(e.target.value)}
                autoComplete="username"
                required
              />
            </div>
            <div className="field">
              <label htmlFor="cajon-password">Contraseña del supervisor</label>
              <input
                id="cajon-password"
                type="password"
                value={supervisorPassword}
                onChange={(e) => setSupervisorPassword(e.target.value)}
                autoComplete="current-password"
                required
              />
            </div>
          </form>
        </Modal>
      )}

      {tipoMovimiento && (
        <Modal
          title={`Registrar ${tipoMovimiento.toLowerCase()}`}
          subtitle={tipoMovimiento === 'INGRESO' ? 'El valor se sumará al efectivo esperado de la caja.' : 'El valor se restará del efectivo esperado de la caja.'}
          onClose={() => setTipoMovimiento(null)}
          size="sm"
          footer={(
            <>
              <Button variant="secondary" onClick={() => setTipoMovimiento(null)}>Cancelar</Button>
              <Button variant={tipoMovimiento === 'INGRESO' ? 'success' : 'danger'} type="submit" form="movimiento-caja-form" loading={guardandoMovimiento}>Guardar {tipoMovimiento.toLowerCase()}</Button>
            </>
          )}
        >
          <form id="movimiento-caja-form" onSubmit={registrarMovimiento}>
            {(() => {
              const esGasto = (cuenta) => ['GASTO', 'COSTO'].includes(String(cuenta.tipo || '').toUpperCase());
              const opciones = cuentasContables.filter((cuenta) => cuenta.activo && (tipoMovimiento === 'EGRESO' ? esGasto(cuenta) : !esGasto(cuenta)));
              return (
                <div className="field">
                  <label htmlFor="movimiento-cuenta">Cuenta contable</label>
                  <select id="movimiento-cuenta" value={cuentaContableId} onChange={(e) => setCuentaContableId(e.target.value)}
                    required={tipoMovimiento === 'EGRESO' || opciones.length > 0}>
                    <option value="">{opciones.length ? 'Seleccionar cuenta…' : 'No hay cuentas activas para este movimiento'}</option>
                    {opciones.map((cuenta) => <option key={cuenta.id} value={cuenta.id}>{cuenta.codigo} · {cuenta.nombre}</option>)}
                  </select>
                </div>
              );
            })()}
            <div className="field">
              <label htmlFor="movimiento-monto">Monto</label>
              <input id="movimiento-monto" type="number" min="1" step="any" value={montoMovimiento} onChange={(e) => setMontoMovimiento(e.target.value)} required autoFocus placeholder="0" />
            </div>
            <div className="field">
              <label htmlFor="movimiento-motivo">Motivo</label>
              <textarea id="movimiento-motivo" maxLength={250} value={motivoMovimiento} onChange={(e) => setMotivoMovimiento(e.target.value)} required rows={3} />
            </div>
          </form>
        </Modal>
      )}

      <RecogidaCaja aperturaId={turnoAbierto?.id} control={recogida} onRegistrada={recogidaRegistrada} />

      {cerrando && (
        <CierreCajaModal
          apertura={cerrando}
          onClose={() => setCerrando(null)}
          onCerrada={() => { setCerrando(null); setCuadresPagos({}); cargar(); }}
        />
      )}
      {cruzando && (
        <CruceCierreModal
          apertura={cruzando}
          onClose={() => setCruzando(null)}
          onHecho={() => { setCruzando(null); cargar(); }}
        />
      )}
    </div>
  );
}
