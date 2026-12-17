import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, money } from '../api.js';
import { Icon } from '../icons.jsx';
import { useAuth, useToast } from '../App.jsx';
import { LoadingState, Modal, Button } from '../components/ui/index.jsx';
import { platosListos, tienePlatoListo } from '../platosListos.js';

export default function Mesas() {
  const { user } = useAuth();
  const puede = (codigo) => user?.__dev === true || (user?.permisos || []).includes(codigo);
  const puedeTomarPedidos = puede('pedidos.crear');
  // Ventas por mesa en tiempo real: solo administradores.
  const esAdmin = user?.__dev === true || (user?.roles || []).includes('ADMIN');
  const [ventasHoy, setVentasHoy] = useState(new Map());
  const [mesas, setMesas] = useState([]);
  const [filtroEstado, setFiltroEstado] = useState('TOTAL');
  const [cargando, setCargando] = useState(true);
  const [mostrarForm, setMostrarForm] = useState(false);
  const [nueva, setNueva] = useState({ numero: '', capacidad: 4, password: '' });
  const [detalleReserva, setDetalleReserva] = useState(null);
  const navigate = useNavigate();
  const notify = useToast();

  const cargar = async ({ silencioso = false } = {}) => {
    try {
      const [lista, ventas] = await Promise.all([
        api.get('/mesas'),
        esAdmin ? api.get('/mesas/ventas-hoy').catch(() => null) : null,
      ]);
      setMesas(lista);
      if (ventas) setVentasHoy(new Map(ventas.map((v) => [v.mesaId, v])));
    } catch (e) {
      if (!silencioso) notify(e.message, 'err');
    } finally {
      setCargando(false);
    }
  };

  useEffect(() => {
    let actualizando = false;
    const actualizarSilencioso = async () => {
      if (document.visibilityState !== 'visible' || actualizando) return;
      actualizando = true;
      try {
        await cargar({ silencioso: true });
      } finally {
        actualizando = false;
      }
    };
    const alVolver = () => { actualizarSilencioso(); };

    cargar();
    const intervalo = window.setInterval(actualizarSilencioso, 5000);
    document.addEventListener('visibilitychange', alVolver);
    return () => {
      window.clearInterval(intervalo);
      document.removeEventListener('visibilitychange', alVolver);
    };
  }, []);

  const agregarMesa = async (e) => {
    e.preventDefault();
    try {
      await api.post('/mesas', {
        numero: nueva.numero || undefined,
        capacidad: nueva.capacidad,
        password: nueva.password,
      });
      notify('Mesa agregada');
      setNueva({ numero: '', capacidad: 4, password: '' });
      setMostrarForm(false);
      cargar();
    } catch (err) {
      notify(err.message, 'err');
    }
  };

  const cancelarReserva = async (mesa) => {
    try {
      await api.post(`/mesas/${mesa.id}/cancelar-reserva`, {});
      notify(`Reserva de la mesa ${mesa.numero} cancelada`);
      setDetalleReserva(null);
      await cargar();
    } catch (error) {
      notify(error.message, 'err');
    }
  };

  const totalPedido = (mesa) => {
    const p = mesa.pedidos?.[0];
    if (!p) return 0;
    return p.items.reduce((s, it) => s + it.precioUnit * it.cantidad, 0);
  };
  const resumenMesas = [
    { etiqueta: 'Total', estado: 'TOTAL', cantidad: mesas.length },
    { etiqueta: 'Disponibles', estado: 'LIBRE', cantidad: mesas.filter((mesa) => mesa.estado === 'LIBRE').length },
    { etiqueta: 'Ocupadas', estado: 'OCUPADA', cantidad: mesas.filter((mesa) => mesa.estado === 'OCUPADA').length },
    { etiqueta: 'Plato listo', estado: 'PLATO_LISTO', cantidad: mesas.filter(tienePlatoListo).length },
    { etiqueta: 'Reservadas', estado: 'RESERVADA', cantidad: mesas.filter((mesa) => mesa.estado === 'RESERVADA').length },
  ];
  const mesasFiltradas = filtroEstado === 'TOTAL' ? mesas
    : filtroEstado === 'PLATO_LISTO' ? mesas.filter(tienePlatoListo)
      : mesas.filter((mesa) => mesa.estado === filtroEstado);
  const vendidoHoy = [...ventasHoy.values()].reduce((suma, v) => suma + v.total, 0);
  const facturasHoy = [...ventasHoy.values()].reduce((suma, v) => suma + v.facturas, 0);
  const cuentasAbiertas = mesas.reduce((suma, mesa) => suma + totalPedido(mesa), 0);

  return (
    <div>
      <div className="page-header">
        <div className="page-header__text">
          <h1>Mesas</h1>
          <p className="subtitle" style={{ margin: 0 }}>Toca una mesa para tomar el pedido o continuar la cuenta.</p>
        </div>
        <div className="page-header__actions">
          {(puede('facturas.crear') || puede('factura_venta.crear')) && (
            <Button variant="secondary" icon="cart" onClick={() => navigate('/facturas', { state: { abrirDirecta: true } })}>
              Factura directa
            </Button>
          )}
          {puede('mesas.crear') && <Button variant="primary" icon="add" onClick={() => setMostrarForm(true)} title="Agregar mesa" />}
        </div>
      </div>

      {!cargando && mesas.length > 0 && (
        <section className="mesa-resumen" aria-label="Resumen de mesas">
          {resumenMesas.map((dato) => (
            <button
              key={dato.estado}
              type="button"
              className={`mesa-resumen__item mesa-resumen__item--${dato.estado.toLowerCase()}${filtroEstado === dato.estado ? ' is-active' : ''}`}
              aria-pressed={filtroEstado === dato.estado}
              onClick={() => setFiltroEstado(dato.estado)}
            >
              <span>{dato.etiqueta}</span>
              <strong>{dato.cantidad}</strong>
            </button>
          ))}
        </section>
      )}

      {esAdmin && !cargando && mesas.length > 0 && (
        <section className="row" style={{ gap: 12, flexWrap: 'wrap', margin: '0 0 14px' }} aria-label="Ventas por mesa hoy">
          <div className="card" style={{ flex: '1 1 220px', padding: '10px 16px', margin: 0 }}>
            <div className="mini">VENDIDO HOY EN MESAS · {facturasHoy} factura{facturasHoy === 1 ? '' : 's'}</div>
            <div style={{ fontSize: 22, fontWeight: 800, color: 'var(--green)' }}>{money(vendidoHoy)}</div>
          </div>
          <div className="card" style={{ flex: '1 1 220px', padding: '10px 16px', margin: 0 }}>
            <div className="mini">CUENTAS ABIERTAS (POR COBRAR)</div>
            <div style={{ fontSize: 22, fontWeight: 800, color: 'var(--orange, #d97706)' }}>{money(cuentasAbiertas)}</div>
          </div>
        </section>
      )}

      {mostrarForm && (
        <Modal
          title="Nueva mesa"
          subtitle="La creación de mesas requiere contraseña de administrador."
          onClose={() => setMostrarForm(false)}
          size="sm"
          footer={(
            <>
              <Button variant="secondary" onClick={() => setMostrarForm(false)}>Cancelar</Button>
              <Button variant="primary" type="submit" form="mesa-form">Crear mesa</Button>
            </>
          )}
        >
          <form id="mesa-form" onSubmit={agregarMesa}>
            <div className="grid form-2col" style={{ gap: 12 }}>
              <div className="field">
                <label>Número (opcional)</label>
                <input
                  type="number"
                  placeholder="Auto"
                  value={nueva.numero}
                  onChange={(e) => setNueva({ ...nueva, numero: e.target.value })}
                />
              </div>
              <div className="field">
                <label>Capacidad</label>
                <input
                  type="number"
                  value={nueva.capacidad}
                  onChange={(e) => setNueva({ ...nueva, capacidad: e.target.value })}
                />
              </div>
            </div>
            <div className="field">
              <label>Contraseña de administrador</label>
              <input
                type="password"
                value={nueva.password}
                onChange={(e) => setNueva({ ...nueva, password: e.target.value })}
                required
              />
            </div>
          </form>
        </Modal>
      )}

      {detalleReserva && (
        <Modal
          title={`Reserva · Mesa ${detalleReserva.numero}`}
          onClose={() => setDetalleReserva(null)}
          size="sm"
          footer={(
            <>
              {puede('mesas.editar') && <Button variant="secondary" onClick={() => cancelarReserva(detalleReserva)}>Cancelar reserva</Button>}
              {puedeTomarPedidos && <Button variant="primary" onClick={() => navigate(`/mesas/${detalleReserva.id}/pedido`)}>Iniciar pedido</Button>}
            </>
          )}
        >
          <div className="reserva-detalle">
            <strong>{detalleReserva.reservaCliente?.razonSocial || detalleReserva.reservaNombre}</strong>
            {detalleReserva.reservaCliente?.nombres && <span>{[detalleReserva.reservaCliente.nombres, detalleReserva.reservaCliente.apellidos].filter(Boolean).join(' ')}</span>}
            {(detalleReserva.reservaCliente?.tipoDocumento || detalleReserva.reservaCliente?.numeroDocumento) && (
              <span>{[detalleReserva.reservaCliente.tipoDocumento, detalleReserva.reservaCliente.numeroDocumento].filter(Boolean).join(' · ')}</span>
            )}
            <span>{new Date(detalleReserva.reservaFechaHora).toLocaleString('es-CO')}</span>
            <span>{detalleReserva.reservaPersonas} personas</span>
            {(detalleReserva.reservaCliente?.telefono || detalleReserva.reservaTelefono) && <span>{detalleReserva.reservaCliente?.telefono || detalleReserva.reservaTelefono}</span>}
            {detalleReserva.reservaCliente?.email && <span>{detalleReserva.reservaCliente.email}</span>}
            {detalleReserva.reservaCliente?.direccion && <span>{[detalleReserva.reservaCliente.direccion, detalleReserva.reservaCliente.barrio, detalleReserva.reservaCliente.ciudad].filter(Boolean).join(' · ')}</span>}
            {detalleReserva.reservaNotas && <p>{detalleReserva.reservaNotas}</p>}
            {detalleReserva.reservaItems?.length > 0 && (
              <div className="reserva-prepedido">
                <strong>Prepedido</strong>
                {detalleReserva.reservaItems.map((item, indice) => (
                  <div key={`${item.productoId}-${indice}`}>
                    <span>{item.cantidad}× {item.productoNombre}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </Modal>
      )}

      {cargando ? (
        <LoadingState />
      ) : mesas.length === 0 ? (
        <p className="empty">No hay mesas. Ejecuta el seed para cargar datos de ejemplo.</p>
      ) : mesasFiltradas.length === 0 ? (
        <p className="empty">{filtroEstado === 'PLATO_LISTO' ? 'No hay mesas con platos listos.' : `No hay mesas ${filtroEstado.toLowerCase()}.`}</p>
      ) : (
        <div className="grid grid-mesas">
          {mesasFiltradas.map((mesa) => {
            const pedido = mesa.pedidos?.[0];
            const listo = tienePlatoListo(mesa);
            return (
              <div
                key={mesa.id}
                className={`card mesa ${mesa.estado}${listo ? ' LISTO' : ''}`}
                onClick={puedeTomarPedidos ? () => mesa.estado === 'RESERVADA'
                  ? setDetalleReserva(mesa)
                  : navigate(`/mesas/${mesa.id}/pedido`) : undefined}
                style={{ cursor: puedeTomarPedidos ? 'pointer' : 'default' }}
              >
                <div className="num">{mesa.numero}</div>
                <div className="estado">{listo ? 'Plato listo' : mesa.estado}</div>
                {esAdmin && (pedido || ventasHoy.get(mesa.id)) && (
                  <div className="mini" style={{ marginTop: 4, lineHeight: 1.35, textAlign: 'center' }}>
                    {pedido && <div style={{ fontWeight: 700, color: 'var(--orange, #d97706)' }}>Cuenta: {money(totalPedido(mesa))}</div>}
                    {ventasHoy.get(mesa.id) && (
                      <div style={{ fontWeight: 700, color: 'var(--green)' }} title={`${ventasHoy.get(mesa.id).facturas} factura(s) hoy`}>
                        Hoy: {money(ventasHoy.get(mesa.id).total)}
                      </div>
                    )}
                  </div>
                )}
                {mesa.estado === 'RESERVADA' ? (
                  <div className="mini reserva-resumen">
                    {mesa.reservaNombre}<br />
                    {new Date(mesa.reservaFechaHora).toLocaleString('es-CO', { dateStyle: 'short', timeStyle: 'short' })}
                  </div>
                ) : null}
                {pedido && (
                  <div style={{ marginTop: 8, width: '100%' }}>
                    <div className="mini mesa-mesera" title={pedido.mesera?.nombre}>Mesera: {pedido.mesera?.nombre}</div>
                    {listo && (() => {
                      // Solo 3 platos para que la tarjeta no crezca de mas; el resto se resume
                      const platos = platosListos(mesa);
                      return (
                        <>
                          {platos.slice(0, 3).map((plato) => (
                            <div key={plato} className="mini plato-listo" title={plato}>{plato}</div>
                          ))}
                          {platos.length > 3 && <div className="mini plato-listo">+{platos.length - 3} más</div>}
                        </>
                      );
                    })()}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
