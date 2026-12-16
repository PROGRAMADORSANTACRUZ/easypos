import { useEffect, useMemo, useRef, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { api, money } from '../api.js';
import { MAX_DOCUMENTO, soloDigitos } from '../documento.js';
import { categoriasOrdenadas } from '../categoriasMenu.js';
import { agotado, etiquetaStock } from '../stockVenta.js';

import { Icon } from '../icons.jsx';
import { useAuth, useToast } from '../App.jsx';
import { LoadingState, overlayCierre, Modal, Button } from '../components/ui/index.jsx';
import { formatoDe, estiloPagina, abrirVentanaVacia, escribirEImprimir, logoImpresion } from '../print.js';
import { itemsConPromocion, promocionesVigentes } from '../promociones.js';
import { registrarPrefactura } from '../prefacturas.js';
import { municipiosColombia } from '../municipiosColombia.js';
import { esLlevar, notasSinLlevar, alternarLlevar } from '../llevar.js';
import { CLAVE_LUPA, NIVELES_LUPA, cambiarNivelLupa, nivelLupaGuardado } from '../lupaMesa.js';
import { repartirPorImpresora } from '../impresoraTirillas.js';

// Escapa texto libre antes de insertarlo en el HTML del ticket (evita inyeccion via nombres/observaciones).
const esc = (s) => String(s ?? '').replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c]));
const normalizarCategoriaMenu = (valor) => String(valor || '').trim().toLocaleUpperCase('es');
const sonarPlatoListo = (contexto) => {
  if (!contexto || contexto.state !== 'running') return;
  const frecuencias = [880, 1174, 880];
  frecuencias.forEach((frecuencia, indice) => {
    const inicio = contexto.currentTime + indice * 0.2;
    const oscilador = contexto.createOscillator();
    const volumen = contexto.createGain();
    oscilador.type = 'sine';
    oscilador.frequency.setValueAtTime(frecuencia, inicio);
    volumen.gain.setValueAtTime(0.0001, inicio);
    volumen.gain.exponentialRampToValueAtTime(0.75, inicio + 0.02);
    volumen.gain.exponentialRampToValueAtTime(0.0001, inicio + 0.18);
    oscilador.connect(volumen);
    volumen.connect(contexto.destination);
    oscilador.start(inicio);
    oscilador.stop(inicio + 0.2);
  });
};
const fechaHoraLocalInput = (valor) => {
  if (!valor) return '';
  const fecha = new Date(valor);
  return new Date(fecha.getTime() - fecha.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};
const CLIENTE_RESERVA_VACIO = {
  tipoCliente: 'NATURAL', tipoDocumento: 'CC', numeroDocumento: '', razonSocial: '', documento: '',
  nombres: '', apellidos: '', telefono: '', direccion: '', barrio: '', ciudad: '', email: '',
  municipioCodigo: '', responsableIVA: false, porcentajeEmpleado: '', porcentajeCliente: '',
  condicionPago: 'CONTADO', creditoDias: '', creditoCupo: '',
};

// Abre una ventana de impresión con la comanda en el formato configurado (Parámetros > Empresa).
// En la APK, al tocar Imprimir se reparte por impresora según la categoría de cada producto.
function imprimirComanda(pedido, opts = {}) {
  imprimirComandaAsync(pedido, opts);
}
async function imprimirComandaAsync(pedido, { reimpresion = false, cambios = '' } = {}) {
  if (!pedido) return;
  const ventana = abrirVentanaVacia(); // debe abrirse ya (sincrono) para que el navegador no bloquee el popup
  const opciones = { reimpresion, cambios, formato: await formatoDe('formatoComanda') };
  const html = htmlComanda(pedido, pedido.items || [], opciones);
  const repartir = async (impresoras) => {
    const { grupos, sinImpresora } = repartirPorImpresora(pedido.items || [], impresoras);
    return {
      trabajos: grupos.map(({ impresora, items }) => ({ impresora, html: htmlComanda(pedido, items, { ...opciones, estacion: impresora.nombre }) })),
      sinImpresora: sinImpresora.map((it) => it.producto?.nombre || it.nombre || 'Producto'),
    };
  };
  escribirEImprimir(ventana, html, { repartir });
}

function htmlComanda(pedido, items, { reimpresion = false, cambios = '', formato, estacion = '' }) {
  const titulo = reimpresion ? 'REIMPRESIÓN Y MODIFICACIÓN DE PEDIDO' : 'PEDIDO';
  const fecha = new Date().toLocaleString('es-CO');
  const filas = items
    .map((it) => {
      const nombre = esc((it.producto?.nombre || it.nombre || '').toUpperCase());
      const cant = it.cantidad;
      const importe = money((it.precioUnit || 0) * cant);
      return `<tr><td class="c">${cant}×</td><td class="n">${nombre}</td><td class="p">${importe}</td></tr>`;
    })
    .join('');
  const subtotal = items.reduce((s, it) => s + (it.precioUnit || 0) * it.cantidad, 0);
  const bloqueObs = pedido.observaciones
    ? `<div class="obs"><div class="lbl">Observaciones</div><div class="cambios">${esc(pedido.observaciones)}</div></div>`
    : '';
  const bloqueCambios = reimpresion && cambios
    ? `<div class="sec"><div class="lbl">Cambios</div><div class="cambios">${esc(cambios)}</div></div>`
    : '';

  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${titulo}</title>
  <style>
    ${estiloPagina(formato)}
    body { font-family: 'Segoe UI', Arial, sans-serif; color: #000; font-size: 20px; padding: 3mm 4mm; }
    .logo { display: block; width: 28mm; max-width: 55%; margin: 0 auto 4px; }
    .titulo { text-align: center; font-weight: 800; font-size: 20px; text-transform: uppercase; border-bottom: 1px dashed #000; padding-bottom: 4px; margin-bottom: 6px; line-height: 1.2; }
    .marca { text-align: center; font-size: 20px; font-weight: 800; letter-spacing: 1px; margin-top: 0; }
    .meta { font-size: 20px; margin-bottom: 6px; }
    .meta div { margin: 1px 0; }
    table { width: 100%; border-collapse: collapse; }
    td { padding: 2px 0; vertical-align: top; font-size: 20px; }
    td.c { width: 42px; font-weight: 700; }
    td.n { text-transform: uppercase; }
    td.p { text-align: right; white-space: nowrap; font-weight: 700; }
    .tot { border-top: 1px dashed #000; margin-top: 6px; padding-top: 4px; display: flex; justify-content: space-between; font-weight: 800; font-size: 20px; }
    .sec { margin-top: 6px; border-top: 1px dashed #000; padding-top: 4px; }
    .obs { margin-top: 6px; border: 1px solid #000; border-radius: 3px; padding: 4px 6px; }
    .obs .lbl { font-weight: 800; font-size: 20px; text-transform: uppercase; }
    .lbl { font-weight: 700; font-size: 20px; }
    .cambios { white-space: pre-wrap; font-size: 20px; }
    .pie { text-align: center; margin-top: 8px; font-size: 20px; }
  </style></head><body>
    <div class="titulo">${titulo}</div>
    ${estacion ? `<div class="marca">${esc(estacion.toUpperCase())}</div>` : ''}
    <div class="meta">
      <div><b>Mesa:</b> ${pedido.mesa?.numero ?? ''}</div>
      <div><b>Mesera:</b> ${pedido.mesera?.nombre ?? ''}</div>
      <div><b>Pedido #:</b> ${pedido.id ?? ''}</div>
      <div><b>Fecha:</b> ${fecha}</div>
    </div>
    <table><tbody>${filas}</tbody></table>
    <div class="tot"><span>Subtotal</span><span>${money(subtotal)}</span></div>
    ${bloqueObs}
    ${bloqueCambios}
    <div class="pie">¡Gracias!</div>
  </body></html>`;
}

// Imprime la pre-cuenta (prefactura) que se entrega al cliente con la propina sugerida del 10%
function imprimirPrefactura(pedido) {
  imprimirPrefacturaAsync(pedido);
}
async function imprimirPrefacturaAsync(pedido) {
  if (!pedido) return;
  const ventana = abrirVentanaVacia(); // debe abrirse ya (sincrono) para que el navegador no bloquee el popup
  const fecha = new Date().toLocaleString('es-CO');
  const items = itemsConPromocion((pedido.items || []).map((it) => ({ ...it, precioUnit: it.precioUnit || 0 })), await promocionesVigentes());
  const filas = items
    .map((it) => {
      const nombre = esc((it.producto?.nombre || it.nombre || '').toUpperCase());
      const cant = it.cantidad;
      const importe = money(it.precioOriginal * cant);
      const unit = money(it.precioOriginal);
      const promo = it.descuento > 0
        ? `<tr><td></td><td class="n" colspan="2">PROMO ${esc(String(it.promocion || '').toUpperCase())}</td><td class="p">-${money(it.descuento)}</td></tr>`
        : '';
      return `<tr><td class="c">${cant}</td><td class="n">${nombre}</td><td class="vu">${unit}</td><td class="p">${importe}</td></tr>${promo}`;
    })
    .join('');
  const subtotal = items.reduce((s, it) => s + it.totalLinea, 0);
  const propina = Math.round(subtotal * 0.1);
  const total = subtotal + propina;
  const numeroPrefactura = await registrarPrefactura(pedido, items, { subtotal, propina, total, origen: 'MESERA' });

  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>PRE-CUENTA</title>
  <style>
    ${estiloPagina(await formatoDe('formatoPrefactura'))}
    body { font-family: 'Segoe UI', Arial, sans-serif; color: #000; font-size: 20px; padding: 3mm 4mm; }
    .logo { display: block; width: 28mm; max-width: 55%; margin: 0 auto 4px; }
    .titulo { text-align: center; font-weight: 800; font-size: 20px; text-transform: uppercase; border-bottom: 1px dashed #000; padding-bottom: 4px; margin-bottom: 6px; line-height: 1.2; }
    .meta { font-size: 20px; margin-bottom: 6px; }
    .meta div { margin: 1px 0; }
    table { width: 100%; border-collapse: collapse; }
    thead th { font-size: 20px; text-transform: uppercase; letter-spacing: .3px; color: #444; text-align: left; border-bottom: 1px solid #000; padding-bottom: 2px; }
    thead th.vu, thead th.p { text-align: right; }
    td { padding: 2px 0; vertical-align: top; font-size: 20px; }
    td.c { width: 42px; font-weight: 700; }
    td.n { text-transform: uppercase; line-height: 1.15; }
    td.vu { text-align: right; white-space: nowrap; padding-left: 4px; }
    td.p { text-align: right; white-space: nowrap; font-weight: 700; padding-left: 4px; }
    .detalle-titulo { font-weight: 800; font-size: 20px; text-transform: uppercase; margin: 6px 0 2px; }
    .metodos { text-align: center; font-size: 20px; margin-top: 6px; line-height: 1.4; }
    .lin { display: flex; justify-content: space-between; font-size: 20px; margin: 2px 0; }
    .sep { border-top: 1px dashed #000; margin-top: 6px; padding-top: 4px; }
    .tot { display: flex; justify-content: space-between; font-weight: 800; font-size: 20px; border-top: 1px dashed #000; margin-top: 4px; padding-top: 4px; }
    .obs { border: 1px solid #000; border-radius: 3px; padding: 4px 6px; margin-top: 6px; font-size: 20px; text-align: left; }
    .nota { text-align: center; font-size: 20px; margin-top: 6px; }
    .pie { text-align: center; margin-top: 8px; font-size: 20px; }
  </style></head><body>
    ${await (async () => { const logo = await logoImpresion(); return logo ? `<img class="logo" src="${logo}" alt="Logo">` : ''; })()}
    <div class="titulo">Pre-cuenta</div>
    <div class="meta">
      ${numeroPrefactura ? `<div><b>Prefactura N°:</b> ${numeroPrefactura}</div>` : ''}
      <div><b>Mesa:</b> ${pedido.mesa?.numero ?? ''}</div>
      <div><b>Mesera:</b> ${pedido.mesera?.nombre ?? ''}</div>
      <div><b>Pedido #:</b> ${pedido.id ?? ''}</div>
      <div><b>Fecha:</b> ${fecha}</div>
    </div>
    <div class="detalle-titulo">Detalle de Consumo</div>
    <table>
      <thead><tr><th class="c">Cant.</th><th class="n">Descripción</th><th class="vu">V. Unit.</th><th class="p">Total</th></tr></thead>
      <tbody>${filas}</tbody>
    </table>
    <div class="sep">
      <div class="lin"><span>Subtotal</span><span>${money(subtotal)}</span></div>
      <div class="lin"><span>Impuesto (si aplica)</span><span>${money(0)}</span></div>
      <div class="lin"><span>Servicio Voluntario (10%)</span><span>${money(propina)}</span></div>
    </div>
    <div class="tot"><span>TOTAL A PAGAR</span><span>${money(total)}</span></div>
    ${pedido.observaciones ? `<div class="obs"><b>Observaciones:</b> ${esc(pedido.observaciones)}</div>` : ''}
    <div class="nota">Esta es una precuenta informativa. Solicite su factura para efectos tributarios.</div>
    <div class="metodos"><b>Métodos de pago:</b> Efectivo • Tarjeta Débito • Tarjeta Crédito • Transferencia • QR</div>
    <div class="pie">¡Gracias por su visita!</div>
  </body></html>`;

  // La prefactura sale siempre en la impresora de prefacturas del local, desde cualquier tablet
  escribirEImprimir(ventana, html, { prefactura: true });
}

export default function TomarPedido() {
  const { mesaId } = useParams();
  const { user } = useAuth();
  const navigate = useNavigate();
  const notify = useToast();
  const puede = (codigo) => user?.__dev === true || (user?.permisos || []).includes(codigo);

  const [mesa, setMesa] = useState(null);
  const [productos, setProductos] = useState([]);
  const [pedido, setPedido] = useState(null);      // pedido abierto existente
  // Una mesa ocupada solo la modifica quien la atiende (o un ADMIN); el servidor lo valida igual
  const atiendeOtro = !!pedido?.usuarioId && pedido.usuarioId !== user?.id && user?.__dev !== true && !user?.roles?.includes('ADMIN');
  const puedeCrearPedido = puede('pedidos.crear');
  const puedeEditarPedido = puede('pedidos.editar') && !atiendeOtro;
  const puedeCancelarPedido = puede('pedidos.eliminar') && !atiendeOtro;
  const puedePrefactura = puede('pedidos.prefactura');
  const puedeEditarObservaciones = puede('pedidos.observaciones') && !atiendeOtro;
  const puedeEditarMesa = puede('mesas.editar') && !atiendeOtro;
  // Otra mesera puede solo AGREGAR productos a una mesa ajena; queda registrado quién los agregó.
  const puedeSoloAgregar = atiendeOtro && puede('pedidos.editar') && pedido?.tipo === 'MESA';
  const [agregando, setAgregando] = useState(false);
  const [cancelados, setCancelados] = useState([]); // productos quitados del pedido (historial)
  const [solicitudesMesa00, setSolicitudesMesa00] = useState([]);
  const [cantidadesMoverMesa00, setCantidadesMoverMesa00] = useState({});
  const [estadoEntrega, setEstadoEntrega] = useState(null);
  const [errorEntrega, setErrorEntrega] = useState('');
  const audioPlatoListo = useRef(null);
  const itemsListosAnteriores = useRef(null);
  const [editandoObservaciones, setEditandoObservaciones] = useState(false);
  const [carrito, setCarrito] = useState([]);       // items locales para pedido nuevo
  const [editando, setEditando] = useState(true); // un pedido enviado inicia bloqueado
  const [snapshot, setSnapshot] = useState([]); // items al entrar en modo edicion
  const [cargando, setCargando] = useState(true);
  const [procesando, setProcesando] = useState(false);
  const [mesasLibres, setMesasLibres] = useState([]); // mesas disponibles para mover
  const [moviendo, setMoviendo] = useState(false);    // muestra el selector de mesa
  const [lupa, setLupa] = useState(() => {
    try { return nivelLupaGuardado(localStorage.getItem(CLAVE_LUPA)); } catch { return 1; }
  });
  const ajustarLupa = (paso) => setLupa((actual) => {
    const nivel = cambiarNivelLupa(actual, paso);
    try { localStorage.setItem(CLAVE_LUPA, String(nivel)); } catch { /* sin almacenamiento: solo dura la sesion */ }
    return nivel;
  });
  const [busquedaProd, setBusquedaProd] = useState(''); // filtro por nombre en el menú
  const [filtroCat, setFiltroCat] = useState('ENTRADAS'); // categoría inicial del menú
  const [observaciones, setObservaciones] = useState(''); // nota general del pedido (ej. "sin cebolla")
  const [confirmandoCancelar, setConfirmandoCancelar] = useState(false);
  const [motivoCancelacion, setMotivoCancelacion] = useState('');
  const [mostrarReserva, setMostrarReserva] = useState(false);
  const [guardandoReserva, setGuardandoReserva] = useState(false);
  const [datosReserva, setDatosReserva] = useState(CLIENTE_RESERVA_VACIO);
  const [departamentoReserva, setDepartamentoReserva] = useState('');
  const [fechaReserva, setFechaReserva] = useState('');
  const [personasReserva, setPersonasReserva] = useState(2);
  const [notaReserva, setNotaReserva] = useState('');

  const cargar = async () => {
    try {
      const [mesas, ps, abiertos] = await Promise.all([
        api.get('/mesas'),
        api.get('/productos'),
        api.get('/pedidos?estado=ABIERTO'),
      ]);
      const m = mesas.find((x) => x.id === Number(mesaId));
      setMesa(m);
      setProductos(ps.filter((p) => p.activo !== false && p.precio > 0));
      setMesasLibres(mesas.filter((x) => x.estado === 'LIBRE' && x.id !== Number(mesaId)));
      const abierto = abiertos.find((p) => p.mesaId === Number(mesaId));
      setPedido(abierto || null);
      setEditando(!abierto); // nuevo pedido = editando; pedido existente = bloqueado
      if (abierto) {
        setSolicitudesMesa00(await api.get(`/mesa00/pedidos/${abierto.id}/solicitudes`).catch(() => []));
        setObservaciones(abierto.observaciones || '');
        setEditandoObservaciones(false);
      } else {
        setSolicitudesMesa00([]);
        setEditandoObservaciones(false);
        const prepedido = (m?.reservaItems || []).map((linea) => {
          const producto = ps.find((productoCatalogo) => productoCatalogo.id === linea.productoId);
          return producto ? { producto, cantidad: Number(linea.cantidad) || 1, notas: linea.notas || '' } : null;
        }).filter(Boolean);
        setCarrito(prepedido);
        setObservaciones(m?.reservaNotas || '');
        if ((m?.reservaItems || []).length > prepedido.length) {
          notify('Algunos productos del prepedido ya no están disponibles en el menú.', 'err');
        }
        if (m?.estado === 'RESERVADA') {
          const clienteReserva = m.reservaCliente || {};
          setDatosReserva({
            ...CLIENTE_RESERVA_VACIO,
            ...clienteReserva,
            documento: soloDigitos(clienteReserva.documento || clienteReserva.numeroDocumento),
            numeroDocumento: soloDigitos(clienteReserva.numeroDocumento),
          });
          setDepartamentoReserva(municipiosColombia.find((d) => d.ciudades.some((ciudad) => ciudad.nombre === clienteReserva.ciudad))?.departamento || '');
          setFechaReserva(fechaHoraLocalInput(m.reservaFechaHora));
          setPersonasReserva(m.reservaPersonas || Math.min(2, m.capacidad));
          setNotaReserva(m.reservaNotas || '');
        } else {
          setDatosReserva(CLIENTE_RESERVA_VACIO);
          setDepartamentoReserva('');
          setFechaReserva('');
          setPersonasReserva(Math.min(2, m?.capacidad || 2));
          setNotaReserva('');
        }
      }
    } catch (e) {
      notify(e.message, 'err');
    } finally {
      setCargando(false);
    }
  };

  useEffect(() => { cargar(); }, [mesaId]);

  // Los productos quitados no se borran de la vista: se leen del historial del pedido y se muestran tachados
  useEffect(() => {
    if (!pedido?.id) { setCancelados([]); return undefined; }
    let activo = true;
    api.get(`/pedidos/${pedido.id}/items-cancelados`)
      .then((lista) => { if (activo) setCancelados(lista); })
      .catch(() => { if (activo) setCancelados([]); });
    return () => { activo = false; };
  }, [pedido]);

  useEffect(() => {
    setEstadoEntrega(null);
    setErrorEntrega('');
    if (!pedido?.id) return;
    let activo = true;
    itemsListosAnteriores.current = null;
    // El aviso de plato listo es solo para quien hizo el pedido (pedidos viejos sin usuario: para todos).
    const avisarAlUsuario = !pedido.usuarioId || pedido.usuarioId === user?.id;
    const desbloquearAudio = () => {
      const AudioContexto = window.AudioContext || window.webkitAudioContext;
      if (!AudioContexto) return;
      audioPlatoListo.current ||= new AudioContexto();
      if (audioPlatoListo.current.state === 'suspended') audioPlatoListo.current.resume().catch(() => {});
    };
    window.addEventListener('pointerdown', desbloquearAudio);
    window.addEventListener('keydown', desbloquearAudio);
    const consultar = async () => {
      try {
        const estado = await api.get(`/pedidos/${pedido.id}/entrega`);
        if (!activo) return;
        const itemsListos = Array.isArray(estado.itemsListos) ? estado.itemsListos : [];
        const clavesActuales = new Set(itemsListos.map((item) => `${item.pedidoItemId}:${item.cantidad ?? ''}:${item.fechaListo ?? ''}`));
        const anteriores = itemsListosAnteriores.current;
        if (anteriores && avisarAlUsuario) {
          const nuevos = itemsListos.filter((item) => !anteriores.has(`${item.pedidoItemId}:${item.cantidad ?? ''}:${item.fechaListo ?? ''}`));
          if (nuevos.length) {
            const cantidad = nuevos.length;
            const nombreMesa = mesa?.numero ? `Mesa ${mesa.numero}` : 'El pedido';
            notify(`Cocina marcó ${cantidad} ${cantidad === 1 ? 'plato listo' : 'platos listos'} en ${nombreMesa}. Confirma la entrega.`);
            try { navigator.vibrate?.([350, 120, 350, 120, 500]); } catch {}
            const contexto = audioPlatoListo.current;
            if (contexto?.state === 'suspended') contexto.resume().then(() => sonarPlatoListo(contexto)).catch(() => {});
            else sonarPlatoListo(contexto);
          }
        }
        itemsListosAnteriores.current = clavesActuales;
        setEstadoEntrega(estado);
        setErrorEntrega('');
      } catch (e) {
        if (activo) { setEstadoEntrega(null); setErrorEntrega(e.message); }
      }
    };
    consultar();
    const intervalo = setInterval(consultar, 5000);
    return () => {
      activo = false;
      clearInterval(intervalo);
      window.removeEventListener('pointerdown', desbloquearAudio);
      window.removeEventListener('keydown', desbloquearAudio);
    };
  }, [pedido?.id, pedido?.usuarioId, user?.id]);

  // Categorías y productos filtrados del menú
  const categoriasMenu = categoriasOrdenadas(productos);
  const productosFiltrados = productos.filter((p) => {
    const cat = p.categoria?.nombre || 'Sin categoría';
    const okCat = normalizarCategoriaMenu(cat) === normalizarCategoriaMenu(filtroCat);
    const okBusca = !busquedaProd.trim() || p.nombre.toLowerCase().includes(busquedaProd.trim().toLowerCase());
    return okCat && okBusca;
  });

  // Items a mostrar (pedido existente o carrito local)
  const items = useMemo(() => {
    if (pedido) {
      return pedido.items.map((it) => ({
        id: it.id,
        carritoIndex: null,
        nombre: it.producto.nombre,
        cantidad: it.cantidad,
        cantidadMesa00: it.cantidadMesa00 || 0,
        precioUnit: it.precioUnit,
        notas: it.notas || '',
        agregadoPorId: it.agregadoPorId || null,
        agregadoPorNombre: it.agregadoPorNombre || '',
      }));
    }
    return carrito.flatMap((c, carritoIndex) => (c.cancelado ? [] : [{
      id: `${c.producto.id}-${c.desdeMesa00 ? 'mesa00' : 'normal'}-${carritoIndex}`,
      carritoIndex,
      productoId: c.producto.id,
      nombre: c.producto.nombre,
      cantidad: c.cantidad,
      precioUnit: c.producto.precio,
      cantidadMesa00: c.cantidadMesa00 || 0,
      notas: c.notas || '',
    }]));
  }, [pedido, carrito]);

  const carritoActivo = useMemo(() => carrito.filter((c) => !c.cancelado), [carrito]);

  // Productos cancelados que se siguen mostrando (tachados y en gris) como registro
  const itemsCancelados = useMemo(() => (pedido
    ? cancelados.map((c) => ({ ...c, clave: `${c.id}-${c.fecha}` }))
    : carrito.flatMap((c, indice) => (c.cancelado
      ? [{ clave: `local-${indice}`, nombre: c.producto.nombre, cantidad: c.cantidad, precioUnit: c.producto.precio }]
      : []))), [pedido, cancelados, carrito]);

  const subtotal = items.reduce((s, it) => s + it.precioUnit * it.cantidad, 0);
  const puedeEditar = !pedido ? puedeCrearPedido : editando && puedeEditarPedido;
  const puedeAgregarProductos = puedeEditar || (agregando && puedeSoloAgregar);

  const agregarProducto = async (producto) => {
    if (!puedeAgregarProductos) return;
    if (agotado(producto)) {
      notify(`${producto.nombre} sin inventario`, 'err');
      return;
    }
    if (pedido) {
      try {
        const actualizado = await api.post(`/pedidos/${pedido.id}/items`, { productoId: producto.id, cantidad: 1 });
        setPedido(actualizado);
      } catch (e) {
        notify(e.message, 'err');
      }
    } else {
      setCarrito((prev) => {
        // Las lineas "para llevar" quedan aparte: el mismo producto vuelve a entrar como linea normal.
        const existe = prev.find((c) => c.producto.id === producto.id && !c.desdeMesa00 && !c.cancelado && !esLlevar(c.notas));
        if (existe) return prev.map((c) => (c === existe ? { ...c, cantidad: c.cantidad + 1 } : c));
        return [...prev, { producto, cantidad: 1, cantidadMesa00: 0, desdeMesa00: false }];
      });
    }
  };

  const solicitarTrasladoMesa00 = async (item) => {
    const cantidad = Number(cantidadesMoverMesa00[item.id] || 1);
    if (!Number.isSafeInteger(cantidad) || cantidad < 1) return notify('Indica una cantidad válida', 'err');
    try {
      const solicitud = await api.post(`/mesa00/pedidos/${pedido.id}/solicitudes`, { pedidoItemId: item.id, cantidad });
      setSolicitudesMesa00((actuales) => [...actuales, solicitud]);
      notify('Solicitud enviada al administrador; la comanda no cambió');
    } catch (error) {
      notify(error.message, 'err');
    }
  };

  const quitarItem = async (item) => {
    if (pedido) {
      try {
        const actualizado = await api.del(`/pedidos/${pedido.id}/items/${item.id}`);
        setPedido(actualizado);
      } catch (e) {
        notify(e.message, 'err');
      }
    } else {
      setCarrito((prev) => prev.map((c, indice) => (indice === item.carritoIndex ? { ...c, cancelado: true } : c)));
    }
  };

  // Marca o desmarca un producto del pedido nuevo como "para llevar"
  const alternarLlevarItem = (item) => {
    setCarrito((prev) => prev.map((c, indice) => (indice === item.carritoIndex ? { ...c, notas: alternarLlevar(c.notas) } : c)));
  };

  // Observacion propia de un plato del pedido nuevo (conserva la marca "para llevar")
  const cambiarObsItem = (item, texto) => {
    setCarrito((prev) => prev.map((c, indice) => (indice === item.carritoIndex
      ? { ...c, notas: esLlevar(c.notas) ? (texto ? `LLEVAR · ${texto}` : 'LLEVAR') : texto }
      : c)));
  };

  // Cambia la cantidad de un item en +/-1 (si llega a 0 se cancela y queda tachado)
  const cambiarCantidad = async (item, delta) => {
    const nuevaCant = item.cantidad + delta;
    if (pedido) {
      try {
        const actualizado = nuevaCant <= 0
          ? await api.del(`/pedidos/${pedido.id}/items/${item.id}`)
          : await api.put(`/pedidos/${pedido.id}/items/${item.id}`, { cantidad: nuevaCant });
        setPedido(actualizado);
      } catch (e) {
        notify(e.message, 'err');
      }
    } else {
      setCarrito((prev) =>
        prev.map((c, indice) => {
          if (indice !== item.carritoIndex) return c;
          if (nuevaCant <= 0) return { ...c, cancelado: true };
          return { ...c, cantidad: nuevaCant, cantidadMesa00: Math.min(c.cantidadMesa00 || 0, nuevaCant) };
        })
      );
    }
  };

  const enviarPedido = async () => {
    if (!user?.id) return notify('Inicia sesión para tomar el pedido', 'err');
    if (carritoActivo.length === 0) return notify('Agrega al menos un producto', 'err');
    setProcesando(true);
    try {
      const nuevo = await api.post('/pedidos', {
        mesaId: Number(mesaId),
        items: carritoActivo.map((c) => ({ productoId: c.producto.id, cantidad: c.cantidad, cantidadMesa00: c.cantidadMesa00 || 0, notas: c.notas?.trim() || null })),
        ...(puedeEditarObservaciones && { observaciones: observaciones.trim() || null }),
      });
      setPedido(nuevo);
      setCarrito([]);
      setEditando(false);
      imprimirComanda(nuevo, { reimpresion: false });
      notify('Pedido enviado. Puedes editarlo o ir a facturar.');
    } catch (e) {
      notify(e.message, 'err');
    } finally {
      setProcesando(false);
    }
  };

  const reservarMesa = async (e) => {
    e.preventDefault();
    if (!mesa || mesa.estado !== 'LIBRE') return notify('Esta mesa ya no está disponible para reservar.', 'err');
    if (!datosReserva.nombres.trim() && !datosReserva.razonSocial.trim()) return notify('Indica los nombres o la razón social.', 'err');
    if (datosReserva.condicionPago === 'CREDITO' && !String(datosReserva.creditoDias).trim()) {
      return notify('Indica a cuántos días es el crédito.', 'err');
    }
    setGuardandoReserva(true);
    try {
      const datosCliente = {
        ...datosReserva,
        numeroDocumento: datosReserva.numeroDocumento.trim() || null,
        documento: datosReserva.numeroDocumento.trim() || null,
      };
      let clienteExistente = null;
      if (datosCliente.numeroDocumento) {
        const coincidencias = await api.get(`/clientes?q=${encodeURIComponent(datosCliente.numeroDocumento)}`);
        clienteExistente = coincidencias.find((cliente) =>
          cliente.numeroDocumento === datosCliente.numeroDocumento || cliente.documento === datosCliente.documento);
      }
      const clienteGuardado = clienteExistente
        ? await api.put(`/clientes/${clienteExistente.id}`, datosCliente)
        : await api.post('/clientes', datosCliente);
      const nombreReserva = clienteGuardado.razonSocial
        || [clienteGuardado.nombres, clienteGuardado.apellidos].filter(Boolean).join(' ')
        || clienteGuardado.nombre;
      await api.post(`/mesas/${mesa.id}/reservar`, {
        nombre: nombreReserva,
        telefono: clienteGuardado.telefono,
        fechaHora: new Date(fechaReserva).toISOString(),
        personas: personasReserva,
        clienteId: clienteGuardado.id,
        items: carritoActivo.map((item) => ({ productoId: item.producto.id, cantidad: item.cantidad, notas: item.notas || null })),
        notas: notaReserva.trim() || observaciones.trim() || '',
      });
      notify(`Reserva creada para la mesa ${mesa.numero}`);
      setMostrarReserva(false);
      navigate('/mesas');
    } catch (error) {
      notify(error.message, 'err');
    } finally {
      setGuardandoReserva(false);
    }
  };

  const fechaLocalMinima = () => {
    const ahora = new Date();
    return new Date(ahora.getTime() - ahora.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  };

  // Entra en modo edición y guarda una foto de los items actuales para el diff
  const entrarEdicion = () => {
    setSnapshot(items.map((it) => ({ nombre: it.nombre, cantidad: it.cantidad })));
    setEditando(true);
  };

  // Mesa ajena: solo agregar productos y avisar a cocina/facturación lo agregado.
  const entrarAgregar = () => {
    setSnapshot(items.map((it) => ({ nombre: it.nombre, cantidad: it.cantidad })));
    setAgregando(true);
  };

  const enviarAgregados = async () => {
    const cambios = calcularCambios();
    if (!cambios) {
      setAgregando(false);
      return notify('No agregaste productos');
    }
    setProcesando(true);
    try {
      const actualizado = await api.post(`/pedidos/${pedido.id}/reenviar`, { cambios });
      setPedido(actualizado);
      setAgregando(false);
      imprimirComanda(actualizado, { reimpresion: true, cambios: `${cambios} (agregado por ${user?.nombre || ''})` });
      notify('Productos agregados y enviados');
    } catch (e) {
      notify(e.message, 'err');
    } finally {
      setProcesando(false);
    }
  };

  // Calcula qué cambió respecto al snapshot y arma el texto del log
  const calcularCambios = () => {
    // Suma por producto: el mismo producto puede ir en varias lineas (ej. lo agrego otra mesera).
    const sumar = (lista) => lista.reduce((mapa, it) => mapa.set(it.nombre, (mapa.get(it.nombre) || 0) + it.cantidad), new Map());
    const antes = sumar(snapshot);
    const ahora = sumar(items);
    const cambios = [];
    for (const [nombre, cant] of ahora) {
      const prev = antes.get(nombre);
      if (prev === undefined) cambios.push(`+ ${nombre} x${cant}`);
      else if (prev !== cant) cambios.push(`${nombre} ${prev}→${cant}`);
    }
    for (const [nombre] of antes) {
      if (!ahora.has(nombre)) cambios.push(`− ${nombre}`);
    }
    return cambios.join('; ');
  };

  const reenviarPedido = async () => {
    const cambios = calcularCambios();
    const obsCambio = puedeEditarObservaciones && observaciones.trim() !== (pedido.observaciones || '').trim();
    if (!cambios && !obsCambio) {
      setEditando(false);
      return notify('No hubo cambios');
    }
    setProcesando(true);
    try {
      const actualizado = await api.post(`/pedidos/${pedido.id}/reenviar`, {
        cambios,
        ...(puedeEditarObservaciones && { observaciones: observaciones.trim() || null }),
      });
      setPedido(actualizado);
      setEditando(false);
      setEditandoObservaciones(false);
      imprimirComanda(actualizado, { reimpresion: true, cambios });
      notify('Pedido reenviado a facturación');
    } catch (e) {
      notify(e.message, 'err');
    } finally {
      setProcesando(false);
    }
  };

  const guardarObservaciones = async () => {
    setProcesando(true);
    try {
      const actualizado = await api.put(`/pedidos/${pedido.id}/observaciones`, { observaciones: observaciones.trim() || null });
      setPedido(actualizado);
      setEditandoObservaciones(false);
      notify('Observaciones actualizadas');
    } catch (e) {
      notify(e.message, 'err');
    } finally {
      setProcesando(false);
    }
  };

  const entregarPedido = async (pedidoItemIds) => {
    if (procesando || !pedido || (estadoEntrega?.estadoPedido && estadoEntrega.estadoPedido !== 'ABIERTO')
      || (!Array.isArray(estadoEntrega?.itemsListos) && estadoEntrega?.estadoCocina !== 'LISTO')) return;
    const ids = pedidoItemIds ?? (Array.isArray(estadoEntrega?.itemsListos)
      ? estadoEntrega.itemsListos.filter((estado) => !estado.entregadoAt).map((estado) => Number(estado.pedidoItemId))
      : null);
    if (Array.isArray(ids) && !ids.length) return notify('No hay platos listos pendientes de entrega', 'err');
    setProcesando(true);
    try {
      const resultado = await api.post(`/pedidos/${pedido.id}/entregar`, Array.isArray(ids) ? { pedidoItemIds: ids } : {});
      setEstadoEntrega(resultado);
      notify(resultado.estadoCocina === 'ENTREGADO' ? 'Entrega completa registrada' : 'Plato entregado en mesa');
    } catch (e) {
      notify(e.message, 'err');
    } finally {
      setProcesando(false);
    }
  };

  const cancelarEdicionObservaciones = () => {
    setObservaciones(pedido?.observaciones || '');
    setEditandoObservaciones(false);
  };

  const cancelar = () => {
    if (!pedido) return navigate('/mesas');
    setMotivoCancelacion('');
    setConfirmandoCancelar(true);
  };

  const confirmarCancelar = async (e) => {
    e.preventDefault();
    if (!motivoCancelacion.trim()) return notify('Indica el motivo de cancelación', 'err');
    if (procesando) return;
    setProcesando(true);
    try {
      await api.post(`/pedidos/${pedido.id}/cancelar`, { motivo: motivoCancelacion.trim() });
      setConfirmandoCancelar(false);
      notify('Pedido cancelado');
      navigate('/mesas');
    } catch (e) {
      notify(e.message, 'err');
    } finally {
      setProcesando(false);
    }
  };

  // Mueve el pedido a otra mesa y navega a la nueva
  const cambiarMesa = async (destino) => {
    try {
      await api.post(`/pedidos/${pedido.id}/cambiar-mesa`, { mesaId: destino.id });
      notify(`Pedido movido a la mesa ${destino.numero}`);
      setMoviendo(false);
      navigate(`/mesas/${destino.id}/pedido`);
    } catch (e) {
      notify(e.message, 'err');
    }
  };

  if (cargando) return <LoadingState />;
  if (!mesa) return <p className="empty">Mesa no encontrada.</p>;

  return (
    <div>
      <div className="row between" style={{ gap: 12, flexWrap: 'wrap' }}>
        <div>
          <h1>Mesa {mesa.numero}</h1>
          <p className="subtitle">
            {pedido
              ? <span className="badge orange">Pedido abierto — {editando ? 'editando' : 'guardado'}</span>
              : mesa.estado === 'RESERVADA'
                ? <span className="badge orange">Reserva de {mesa.reservaNombre} — prepedido</span>
                : 'Nuevo pedido'}
          </p>
          {estadoEntrega?.fechaListo && <p className="mini">Plato listo: {new Date(estadoEntrega.fechaListo).toLocaleString('es-CO', { timeZone: 'America/Bogota' })}</p>}
          {estadoEntrega?.entrega && (
            <p className="mini" role="status">Entregado: {new Date(estadoEntrega.entrega.fecha).toLocaleString('es-CO', { timeZone: 'America/Bogota' })}
              {estadoEntrega.entrega.usuarioNombre ? ` · ${estadoEntrega.entrega.usuarioNombre}` : ''}</p>
          )}
          {atiendeOtro && <p className="mini" role="status">Esta mesa la atiende {pedido.mesera?.nombre || pedido.usuario?.nombre}; {puedeSoloAgregar ? 'solo puedes agregar productos (queda registrado a tu nombre).' : 'solo puedes consultarla.'}</p>}
          {errorEntrega && <p className="mini" role="alert">{errorEntrega}</p>}
        </div>
        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          {estadoEntrega?.entrega && <span className="badge green">Entregado</span>}
          <div className="lupa-mesa" role="group" aria-label="Tamaño del menú y la cuenta">
            <button type="button" className="btn" title="Achicar" aria-label="Achicar letra" disabled={lupa === NIVELES_LUPA[0]} onClick={() => ajustarLupa(-1)}>
              <Icon name="lupaMenos" size={18} />
            </button>
            <span className="lupa-mesa__nivel" aria-live="polite">{Math.round(lupa * 100)}%</span>
            <button type="button" className="btn" title="Agrandar" aria-label="Agrandar letra" disabled={lupa === NIVELES_LUPA.at(-1)} onClick={() => ajustarLupa(1)}>
              <Icon name="lupaMas" size={18} />
            </button>
          </div>
          {pedido && puedeEditarPedido && (
            <button className="btn" onClick={() => setMoviendo(true)}><Icon name="swap" size={16} /> Cambiar mesa</button>
          )}
          <button className="btn" onClick={() => navigate('/mesas')}><Icon name="back" size={16} /> Volver a mesas</button>
        </div>
      </div>

      {/* Fuera de la cabecera y mas abajo, para no tocarlo sin querer al bajar las notificaciones del celular */}
      {pedido && puedeEditarPedido && (Array.isArray(estadoEntrega?.itemsListos)
        ? estadoEntrega.itemsListos.some((item) => !item.entregadoAt)
        : estadoEntrega?.estadoCocina === 'LISTO') && estadoEntrega.estadoPedido === 'ABIERTO' && (
        <div className="entregar-platos">
          <Button variant="success" icon="check" disabled={procesando || editando} onClick={() => entregarPedido()}>Entregar platos listos</Button>
        </div>
      )}

      {/* La lupa escala solo el menu y la cuenta; con menos espacio el menu pasa solo a menos columnas */}
      <div className="grid grid-2" style={lupa !== 1 ? { zoom: lupa } : undefined}>
        {/* Menu */}
        <div className="card menu-panel">
          <h3 style={{ marginTop: 0 }}>Menú</h3>
          <input
            className="cliente-picker-search"
            placeholder="Buscar producto…"
            value={busquedaProd}
            onChange={(e) => setBusquedaProd(e.target.value)}
          />
          <div className="menu-cats">
            {categoriasMenu.map((c) => (
              <button key={c} className={`cat-chip ${normalizarCategoriaMenu(filtroCat) === normalizarCategoriaMenu(c) ? 'active' : ''}`} onClick={() => setFiltroCat(c)}>{normalizarCategoriaMenu(c)}</button>
            ))}
          </div>
          {productos.length === 0 ? (
            <p className="empty">No hay productos.</p>
          ) : productosFiltrados.length === 0 ? (
            <p className="empty">Sin productos que coincidan.</p>
          ) : (
            <div className="menu-grid">
              {productosFiltrados.map((p) => (
                <button
                  key={p.id}
                  className={`producto-card${p.foto ? ' con-foto' : ''} ${agotado(p) ? 'agotado' : ''}`}
                  onClick={() => agregarProducto(p)}
                  disabled={agotado(p) || !puedeAgregarProductos}
                >
                  {p.foto && <img src={p.foto} alt={p.nombre} className="pc-foto" />}
                  <div className="pc-cat">{p.categoria?.nombre || 'Sin categoría'}</div>
                  <div className="pc-nombre">{p.nombre}</div>
                  <div className="pc-precio">{money(p.precio)}</div>
                  {p.disponibles != null && (
                    <div className="pc-disp">{etiquetaStock(p, { corto: true })}</div>
                  )}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Cuenta */}
        <div className="card cuenta-panel">
          <h3 style={{ marginTop: 0 }}>Cuenta</h3>

          <div className="field">
            <label>Mesero</label>
            <div className="mesera-card sel" style={{ cursor: 'default' }}>
              <div className="mesera-nombre">{(pedido?.usuario || pedido?.mesera || user)?.nombre}</div>
              {(pedido?.usuario || (!pedido && user))?.usuario && (
                <div className="mini">{(pedido?.usuario || user).usuario}</div>
              )}
            </div>
          </div>

          {items.length === 0 && itemsCancelados.length === 0 ? (
            <p className="empty">Agrega productos del menú.</p>
          ) : (
            <table>
              <tbody>
                {items.map((it) => {
                  const estadoItem = pedido && estadoEntrega?.itemsListos?.find((estado) => Number(estado.pedidoItemId) === Number(it.id)
                    && Number(estado.cantidad ?? it.cantidad) === Number(it.cantidad));
                  return (
                  <tr key={it.id}>
                    <td>
                      <div style={{ fontWeight: 600, textTransform: 'uppercase' }}>
                        {it.nombre}
                        {esLlevar(it.notas) && it.carritoIndex == null && <span className="badge-llevar" style={{ marginLeft: 6 }}>LLEVAR</span>}
                      </div>
                      <div className="mini">{money(it.precioUnit)} c/u</div>
                      {it.agregadoPorNombre && pedido && it.agregadoPorId !== pedido.usuarioId && (
                        <div className="mini" style={{ color: 'var(--orange, #f59e0b)' }}>Agregado por {it.agregadoPorNombre}</div>
                      )}
                      {it.cantidadMesa00 > 0 && <span className="badge blue">Mesa 00 · {it.cantidadMesa00}</span>}
                      {it.carritoIndex != null && puedeEditarObservaciones ? (
                        <input
                          className="obs-plato"
                          aria-label={`Observación de ${it.nombre}`}
                          placeholder="Obs. de este plato (ej. sin cebolla)"
                          maxLength={120}
                          value={notasSinLlevar(it.notas)}
                          onChange={(e) => cambiarObsItem(it, e.target.value)}
                        />
                      ) : notasSinLlevar(it.notas) && <div className="mini">Obs: {notasSinLlevar(it.notas)}</div>}
                      {estadoItem && (
                        <div className="row" style={{ gap: 6, marginTop: 6, flexWrap: 'wrap' }}>
                          <span className={`badge ${estadoItem.entregadoAt ? 'green' : 'orange'}`}>
                            {estadoItem.entregadoAt ? 'Entregado en mesa' : 'Listo en cocina'}
                          </span>
                          {estadoItem.entregadoAt && estadoItem.entregadoNombre && <span className="mini">{estadoItem.entregadoNombre}</span>}
                        </div>
                      )}
                      {pedido && puedeEditarPedido && (() => {
                        const pendientes = solicitudesMesa00.filter((solicitud) => solicitud.pedidoItemId === it.id && solicitud.estado === 'PENDIENTE')
                          .reduce((total, solicitud) => total + solicitud.cantidad, 0);
                        const disponible = Math.max(0, it.cantidad - pendientes);
                        return (
                          <div className="row" style={{ gap: 6, marginTop: 6, flexWrap: 'wrap' }}>
                            {disponible > 0 && <>
                              <input
                                aria-label={`Cantidad de ${it.nombre} para Mesa 00`}
                                type="number" min="1" max={disponible} step="1"
                                value={cantidadesMoverMesa00[it.id] || 1}
                                onChange={(event) => setCantidadesMoverMesa00((actual) => ({ ...actual, [it.id]: event.target.value }))}
                                style={{ width: 72 }}
                              />
                              <button type="button" className="btn btn-sm" disabled={procesando} onClick={() => solicitarTrasladoMesa00(it)}>
                                Solicitar traslado a Mesa 00
                              </button>
                            </>}
                            {solicitudesMesa00.filter((solicitud) => solicitud.pedidoItemId === it.id).map((solicitud) => (
                              <span key={solicitud.id} className="badge orange">
                                Mesa 00 ×{solicitud.cantidad} · {solicitud.estado === 'PENDIENTE' ? 'Pendiente ADMIN' : solicitud.estado.toLowerCase()}
                              </span>
                            ))}
                          </div>
                        );
                      })()}
                    </td>
                    <td>
                      {puedeEditar ? (
                        <div className="qty">
                          <button className="btn btn-sm" onClick={() => cambiarCantidad(it, -1)}>−</button>
                          <span className="qty-num">{it.cantidad}</span>
                          <button className="btn btn-sm" onClick={() => cambiarCantidad(it, 1)}>+</button>
                          {it.carritoIndex != null && (
                            <button
                              type="button"
                              className={`btn btn-sm btn-llevar${esLlevar(it.notas) ? ' activo' : ''}`}
                              aria-pressed={esLlevar(it.notas)}
                              title="Marcar para llevar"
                              onClick={() => alternarLlevarItem(it)}
                            >Llevar</button>
                          )}
                        </div>
                      ) : (
                        <span className="qty-num">×{it.cantidad}</span>
                      )}
                    </td>
                    <td style={{ textAlign: 'right', fontWeight: 700 }}>{money(it.precioUnit * it.cantidad)}</td>
                    <td style={{ width: 30 }}>
                      {puedeEditar && (
                        <button className="btn btn-red btn-sm" title="Quitar" onClick={() => quitarItem(it)}><Icon name="close" size={16} /></button>
                      )}
                    </td>
                  </tr>
                  );
                })}
                {itemsCancelados.map((c) => (
                  <tr key={c.clave} className="item-cancelado">
                    <td>
                      <div className="ic-nombre">{c.nombre}</div>
                      <div className="mini">
                        Cancelado{c.usuarioNombre ? ` por ${c.usuarioNombre}` : ''}
                        {c.fecha ? ` · ${new Date(c.fecha).toLocaleTimeString('es-CO', { timeZone: 'America/Bogota', hour: '2-digit', minute: '2-digit' })}` : ''}
                      </div>
                    </td>
                    <td><span className="qty-num">×{c.cantidad}</span></td>
                    <td className="ic-total">{money(c.precioUnit * c.cantidad)}</td>
                    <td style={{ width: 30 }} />
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {puedeEditarObservaciones && (
            <div style={{ marginTop: 14 }}>
              <label className="mini" style={{ color: 'var(--muted)', display: 'block', marginBottom: 4 }}>Observaciones</label>
              <textarea
                rows={2}
                placeholder="Ej. sin cebolla, para llevar…"
                value={observaciones}
                onChange={(e) => setObservaciones(e.target.value)}
                disabled={!!pedido && !editando && !editandoObservaciones}
                style={{ width: '100%', resize: 'vertical' }}
              />
            </div>
          )}

          <div style={{ marginTop: 14 }}>
            <div className="total-line grand"><span>Subtotal</span><span>{money(subtotal)}</span></div>
          </div>

          <div className="row" style={{ marginTop: 14 }}>
            {!pedido ? (
              <>
                {puedeEditarMesa && mesa.estado === 'LIBRE' && (
                  <button className="btn" style={{ flex: 1 }} disabled={procesando} onClick={() => {
                    setDatosReserva(CLIENTE_RESERVA_VACIO);
                    setDepartamentoReserva('');
                    setFechaReserva('');
                    setPersonasReserva(Math.min(2, mesa.capacidad));
                    setNotaReserva(observaciones);
                    setMostrarReserva(true);
                  }}>
                    <Icon name="clientes" size={16} /> Reservar mesa
                  </button>
                )}
                {puedeCrearPedido && <button className="btn btn-green" style={{ flex: 1 }} disabled={procesando} onClick={enviarPedido}>Enviar pedido</button>}
              </>
            ) : agregando && puedeSoloAgregar ? (
              <button className="btn btn-green" style={{ flex: 1 }} disabled={procesando} onClick={enviarAgregados}>
                <Icon name="reload" size={16} /> Enviar productos agregados
              </button>
            ) : editando && puedeEditarPedido ? (
              <button className="btn btn-green" style={{ flex: 1 }} disabled={procesando} onClick={reenviarPedido}>
                <Icon name="reload" size={16} /> Reenviar pedido
              </button>
            ) : editandoObservaciones ? (
              <>
                <button className="btn" style={{ flex: 1 }} disabled={procesando} onClick={cancelarEdicionObservaciones}>Descartar</button>
                <button className="btn btn-primary" style={{ flex: 1 }} disabled={procesando} onClick={guardarObservaciones}>Guardar observaciones</button>
              </>
            ) : (
              <>
                {puedeEditarPedido && <button className="btn btn-primary" style={{ flex: 1 }} onClick={entrarEdicion}>
                  <Icon name="edit" size={16} /> Editar pedido
                </button>}
                {puedeSoloAgregar && <button className="btn btn-primary" style={{ flex: 1 }} onClick={entrarAgregar}>
                  <Icon name="add" size={16} /> Agregar productos
                </button>}
                {puedeEditarObservaciones && <button className="btn" style={{ flex: 1 }} onClick={() => setEditandoObservaciones(true)}>
                  Editar observaciones
                </button>}
                {puedePrefactura && <button className="btn btn-green" style={{ flex: 1 }} onClick={() => imprimirPrefactura(pedido)}>
                  <Icon name="receipt" size={16} /> Prefactura
                </button>}
              </>
            )}
            {(!pedido && puedeCrearPedido) || (pedido && puedeCancelarPedido)
              ? <button className="btn btn-red" onClick={cancelar}>Cancelar pedido</button>
              : null}
          </div>
        </div>
      </div>

      {moviendo && (
        <div className="modal-overlay" {...overlayCierre(() => setMoviendo(false))}>
          <div className="modal" style={{ maxWidth: 460 }} onClick={(e) => e.stopPropagation()}>
            <div className="row between">
              <h3 style={{ margin: 0 }}>Cambiar de mesa</h3>
              <button className="btn btn-sm" title="Cerrar" onClick={() => setMoviendo(false)}><Icon name="close" size={16} /></button>
            </div>
            <p className="subtitle" style={{ marginTop: 6 }}>
              Mueve el pedido de la mesa {mesa.numero} a una mesa libre. Se registra el movimiento en facturación.
            </p>
            {mesasLibres.length === 0 ? (
              <p className="empty">No hay mesas libres disponibles.</p>
            ) : (
              <div className="grid grid-mesas" style={{ marginTop: 10 }}>
                {mesasLibres.map((m) => (
                  <button key={m.id} type="button" className="card mesa LIBRE" onClick={() => cambiarMesa(m)}>
                    <div className="num">{m.numero}</div>
                    <div className="mini">Cap. {m.capacidad}</div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {mostrarReserva && (
        <Modal
          title={`Reservar mesa ${mesa.numero}`}
          subtitle={`Se guardará el cliente y el prepedido de ${carritoActivo.length} producto(s); no se descuenta inventario hasta enviarlo.`}
          size="lg"
          onClose={() => setMostrarReserva(false)}
          footer={(
            <>
              <Button variant="secondary" onClick={() => setMostrarReserva(false)}>Volver</Button>
              <Button variant="primary" type="submit" form="tomar-reserva-form" disabled={guardandoReserva}>
                {guardandoReserva ? 'Guardando…' : 'Confirmar reserva'}
              </Button>
            </>
          )}
        >
          <form id="tomar-reserva-form" onSubmit={reservarMesa}>
            <div className="grid form-3col" style={{ gap: 12 }}>
              <div className="field">
                <label>Tipo de cliente</label>
                <select value={datosReserva.tipoCliente} onChange={(e) => setDatosReserva({ ...datosReserva, tipoCliente: e.target.value })}>
                  <option value="NATURAL">Persona Natural</option>
                  <option value="JURIDICA">Persona Jurídica</option>
                </select>
              </div>
              <div className="field">
                <label>Tipo de documento</label>
                <select value={datosReserva.tipoDocumento} onChange={(e) => setDatosReserva({ ...datosReserva, tipoDocumento: e.target.value })}>
                  <option value="RC">Registro civil</option>
                  <option value="TI">Tarjeta de identidad</option>
                  <option value="CC">Cédula de ciudadanía</option>
                  <option value="TE">Tarjeta de extranjería</option>
                  <option value="CE">Cédula de extranjería</option>
                  <option value="NIT">NIT</option>
                  <option value="PAS">Pasaporte</option>
                  <option value="DIE">Documento de identificación extranjero</option>
                  <option value="PEP">PEP - Permiso especial de permanencia</option>
                  <option value="NUIP">NUIP</option>
                </select>
              </div>
              <div className="field">
                <label>Número de documento</label>
                <input value={datosReserva.numeroDocumento} onChange={(e) => setDatosReserva({ ...datosReserva, numeroDocumento: soloDigitos(e.target.value) })} inputMode="numeric" maxLength={MAX_DOCUMENTO} placeholder="Solo números (NIT o cédula)" />
              </div>
              <div className="field">
                <label>Razón social</label>
                <input value={datosReserva.razonSocial} onChange={(e) => setDatosReserva({ ...datosReserva, razonSocial: e.target.value.toUpperCase() })} placeholder="Razón social (empresas)" />
              </div>
              <div className="field">
                <label>Nombres</label>
                <input autoFocus value={datosReserva.nombres} onChange={(e) => setDatosReserva({ ...datosReserva, nombres: e.target.value.toUpperCase() })} placeholder="Nombres" />
              </div>
              <div className="field">
                <label>Apellidos</label>
                <input value={datosReserva.apellidos} onChange={(e) => setDatosReserva({ ...datosReserva, apellidos: e.target.value.toUpperCase() })} placeholder="Apellidos" />
              </div>
              <div className="field">
                <label>Teléfono</label>
                <input maxLength={50} value={datosReserva.telefono} onChange={(e) => setDatosReserva({ ...datosReserva, telefono: e.target.value })} placeholder="Número de teléfono" />
              </div>
              <div className="field">
                <label>Correo</label>
                <input type="email" value={datosReserva.email} onChange={(e) => setDatosReserva({ ...datosReserva, email: e.target.value })} placeholder="correo@ejemplo.com" />
              </div>
              <div className="field">
                <label>Municipio</label>
                <select value={departamentoReserva} onChange={(e) => { setDepartamentoReserva(e.target.value); setDatosReserva({ ...datosReserva, ciudad: '', municipioCodigo: '' }); }}>
                  <option value="">Selecciona un municipio…</option>
                  {municipiosColombia.map((d) => <option key={d.departamento} value={d.departamento}>{d.departamento}</option>)}
                </select>
              </div>
              <div className="field">
                <label>Ciudad</label>
                <select
                  disabled={!departamentoReserva}
                  value={datosReserva.ciudad}
                  onChange={(e) => {
                    const ciudad = municipiosColombia.find((d) => d.departamento === departamentoReserva)?.ciudades.find((c) => c.nombre === e.target.value);
                    setDatosReserva({ ...datosReserva, ciudad: ciudad?.nombre || '', municipioCodigo: ciudad?.codigo || '' });
                  }}
                >
                  <option value="">{departamentoReserva ? 'Selecciona una ciudad…' : 'Primero elige el municipio'}</option>
                  {(municipiosColombia.find((d) => d.departamento === departamentoReserva)?.ciudades || []).map((ciudad) => (
                    <option key={ciudad.codigo} value={ciudad.nombre}>{ciudad.nombre}</option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label>Barrio</label>
                <input value={datosReserva.barrio} onChange={(e) => setDatosReserva({ ...datosReserva, barrio: e.target.value.toUpperCase() })} placeholder="Barrio" />
              </div>
              <div className="field">
                <label>Dirección</label>
                <input value={datosReserva.direccion} onChange={(e) => setDatosReserva({ ...datosReserva, direccion: e.target.value.toUpperCase() })} placeholder="Dirección" />
              </div>
              <div className="field">
                <label>Código de municipio</label>
                <input value={datosReserva.municipioCodigo} readOnly disabled placeholder="Se llena al elegir la ciudad" />
              </div>
              <div className="field" style={{ justifyContent: 'flex-end' }}>
                <label className="mini" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <input type="checkbox" checked={datosReserva.responsableIVA} onChange={(e) => setDatosReserva({ ...datosReserva, responsableIVA: e.target.checked })} />
                  Responsable de IVA
                </label>
              </div>
              <div className="field">
                <label>% Empleado / % Cliente</label>
                <div className="grid" style={{ gap: 6, gridTemplateColumns: '1fr 1fr' }}>
                  <input type="number" min="0" max="100" step="0.01" value={datosReserva.porcentajeEmpleado} onChange={(e) => setDatosReserva({ ...datosReserva, porcentajeEmpleado: e.target.value })} placeholder="Empleado" />
                  <input type="number" min="0" max="100" step="0.01" value={datosReserva.porcentajeCliente} onChange={(e) => setDatosReserva({ ...datosReserva, porcentajeCliente: e.target.value })} placeholder="Cliente" />
                </div>
              </div>
              <div className="field">
                <label>Condición de pago</label>
                <div className="mesera-grid">
                  {['CONTADO', 'CREDITO'].map((condicion) => (
                    <button
                      key={condicion}
                      type="button"
                      className={`mesera-card ${datosReserva.condicionPago === condicion ? 'sel' : ''}`}
                      onClick={() => setDatosReserva({ ...datosReserva, condicionPago: condicion })}
                    >
                      <div className="mesera-nombre">{condicion === 'CONTADO' ? 'Contado' : 'Crédito'}</div>
                    </button>
                  ))}
                </div>
              </div>
              {datosReserva.condicionPago === 'CREDITO' ? (
                <>
                  <div className="field">
                    <label>Días de crédito *</label>
                    <input type="number" min="0" required value={datosReserva.creditoDias} onChange={(e) => setDatosReserva({ ...datosReserva, creditoDias: e.target.value })} placeholder="Ej. 30" />
                  </div>
                  <div className="field">
                    <label>Cupo máximo</label>
                    <input type="number" min="0" value={datosReserva.creditoCupo} onChange={(e) => setDatosReserva({ ...datosReserva, creditoCupo: e.target.value })} placeholder="Ej. 500000" />
                  </div>
                </>
              ) : (
                <div className="field">
                  <label>Personas</label>
                  <input type="number" required min="1" max={mesa.capacidad} value={personasReserva} onChange={(e) => setPersonasReserva(e.target.value)} />
                </div>
              )}
              <div className="field">
                <label>Fecha y hora</label>
                <input type="datetime-local" required min={fechaLocalMinima()} value={fechaReserva} onChange={(e) => setFechaReserva(e.target.value)} />
              </div>
              {datosReserva.condicionPago === 'CREDITO' && (
                <div className="field">
                  <label>Personas</label>
                  <input type="number" required min="1" max={mesa.capacidad} value={personasReserva} onChange={(e) => setPersonasReserva(e.target.value)} />
                </div>
              )}
              <div className="field">
                <label>Nota de reserva</label>
                <textarea rows="2" maxLength={500} value={notaReserva} onChange={(e) => setNotaReserva(e.target.value)} />
              </div>
            </div>
            {carritoActivo.length > 0 && (
              <div className="reserva-prepedido">
                <strong>Prepedido</strong>
                {carritoActivo.map((item) => (
                  <div key={item.producto.id}>
                    <span>{item.cantidad}× {item.producto.nombre}</span>
                    <span>{money(item.producto.precio * item.cantidad)}</span>
                  </div>
                ))}
                <div className="total-line"><span>Subtotal estimado</span><strong>{money(subtotal)}</strong></div>
              </div>
            )}
          </form>
        </Modal>
      )}

      {confirmandoCancelar && (
        <Modal
          title="Cancelar pedido"
          size="sm"
          onClose={() => { if (!procesando) setConfirmandoCancelar(false); }}
          footer={(
            <>
              <Button variant="ghost" disabled={procesando} onClick={() => setConfirmandoCancelar(false)}>Volver</Button>
              <Button variant="danger" type="submit" form="cancelar-pedido-form" disabled={procesando || !motivoCancelacion.trim()}>
                {procesando ? 'Cancelando...' : 'Cancelar pedido'}
              </Button>
            </>
          )}
        >
          <form id="cancelar-pedido-form" onSubmit={confirmarCancelar}>
            <div className="field">
              <label htmlFor="motivo-cancelacion">Motivo de cancelación</label>
              <textarea id="motivo-cancelacion" rows={3} maxLength={1000} required disabled={procesando}
                value={motivoCancelacion} onChange={(e) => setMotivoCancelacion(e.target.value)} />
            </div>
          </form>
        </Modal>
      )}

    </div>
  );
}
