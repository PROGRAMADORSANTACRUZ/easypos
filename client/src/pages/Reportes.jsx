import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import ExcelJS from 'exceljs';
import { api, money } from '../api.js';
import { abrirVentanaVacia, escribirEImprimir } from '../print.js';
import { diaColombia } from '../fechaComercial.js';
import { useToast } from '../App.jsx';
import { LoadingState, Modal, Button } from '../components/ui/index.jsx';
import { htmlReciboVistaPrevia } from './Facturas.jsx';
import { numeroInternoDistinto, numeroOficialFactura } from '../numeroOficial.js';
import { fechaHoraColombia, notaMovimientos, columnasMovimientos, filaMovimiento } from '../reporteMovimientosCaja.js';
import { notaRecogidas, columnasRecogidas, filaRecogida, totalesRecogidas } from '../reporteRecogidasCaja.js';
import DocumentosCaja, { columnasDocumentosCaja, filaDocumentoCaja } from '../components/DocumentosCaja.jsx';
import HistorialFacturasDevoluciones from '../components/HistorialFacturasDevoluciones.jsx';
import { MARCA } from '../marca.js';

const ACCIONES_HISTORIAL = {
  CREAR: 'Pedido creado', AGREGAR_PRODUCTO: 'Producto agregado', CAMBIAR_CANTIDAD: 'Cantidad modificada',
  QUITAR_PRODUCTO: 'Producto retirado', OBSERVACIONES: 'Observaciones modificadas', REENVIAR: 'Pedido reenviado',
  CAMBIAR_MESA: 'Cambio de mesa', CANCELAR: 'Pedido cancelado',
  PLATO_LISTO: 'Plato listo en cocina', ENTREGAR: 'Entregado en mesa', CORTESIA: 'Cortesía registrada',
};

const ESTADOS_HISTORIAL = {
  DESPACHADO: 'Despachado', FACTURADO: 'Facturado', CANCELADO: 'Cancelado', CORTESIA: 'Cortesía',
  EN_COCINA: 'En cocina', PENDIENTE: 'Pendiente',
};

const textoEstadoPedido = (estado) => !estado ? 'Sin estado anterior' : [
  `Mesa ${estado.mesaNumero ?? estado.mesaId ?? '-'}`, estado.estado,
  ...(estado.items || []).map((item) => `${item.cantidad} x ${item.nombre || item.productoId} (${money(item.precioUnit)})${item.notas ? `: ${item.notas}` : ''}`),
  `Observaciones: ${estado.observaciones || 'Sin observaciones'}`,
].join(' | ');

// Valor de la prefactura en un evento del historial: suma de los productos que tenia el pedido en ese momento.
function valorPrefactura(evento) {
  const items = (evento.despues || evento.antes)?.items;
  if (!Array.isArray(items)) return null;
  return items.reduce((suma, item) => suma + (Number(item.cantidad) || 0) * (Number(item.precioUnit) || 0), 0);
}

function EstadoHistorialPedido({ estado }) {
  if (!estado) return <p className="mini">Sin estado anterior.</p>;
  return (
    <div style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
      <p className="mini">Mesa {estado.mesaNumero ?? estado.mesaId ?? '-'} · {estado.estado}</p>
      {(estado.items || []).map((item) => (
        <div key={item.id} style={{ marginBottom: 8 }}>
          <strong>{item.cantidad} × {item.nombre || item.productoId}</strong>
          <div className="mini">{money(item.precioUnit)} · {item.notas || 'Sin notas'}</div>
        </div>
      ))}
      <p className="mini">Observaciones: {estado.observaciones || 'Sin observaciones'}</p>
    </div>
  );
}

// Catálogo de reportes seleccionables
const REPORTES = [
  { id: 'totales', nombre: 'Ventas totales' },
  { id: 'dia', nombre: 'Ventas netas por día' },
  { id: 'semana', nombre: 'Ventas netas por semana' },
  { id: 'mes', nombre: 'Ventas netas por mes' },
  { id: 'prod-dia', nombre: 'Ventas por producto por día' },
  { id: 'prod-semana', nombre: 'Ventas por producto por semana' },
  { id: 'prod-mes', nombre: 'Ventas por producto por mes' },
  { id: 'categoria', nombre: 'Ventas por categoría' },
  { id: 'mesera', nombre: 'Ventas por mesera' },
  { id: 'mesa', nombre: 'Ventas por mesa' },
  { id: 'mesa-dia', nombre: 'Ventas por mesa diaria' },
  { id: 'formapago', nombre: 'Ventas por forma de pago' },
  { id: 'facturas', nombre: 'Detalle de facturas' },
  { id: 'historial-facturas', nombre: 'Historial de facturas y devoluciones' },
  { id: 'resumen-facturas-notas', nombre: 'Resumen de facturas y notas' },
  { id: 'revision-diaria-pdv', nombre: 'Revisión diaria PDV' },
  { id: 'movimientos-caja', nombre: 'Movimientos de caja' },
  { id: 'recogidas-caja', nombre: 'Recogidas de caja (parciales y cierre)' },
  { id: 'documentos-caja', nombre: 'Movimiento de documentos de caja' },
  { id: 'gastos', nombre: 'Gastos de insumos (por producto)' },
  { id: 'insumos', nombre: 'Consumo de insumos' },
  { id: 'compras-insumo', nombre: 'Compras por insumo' },
  { id: 'pedidos-mesa', nombre: 'Pedidos por mesa' },
  { id: 'historial-pedidos', nombre: 'Historial de pedidos' },
  { id: 'cocina', nombre: 'Preparación de cocina' },
  { id: 'prefacturas', nombre: 'Prefacturas impresas (trazabilidad)' },
];
// Reportes que consultan su propio endpoint en lugar del reporte general de ventas.
const REPORTES_PROPIOS = ['historial-pedidos', 'resumen-facturas-notas', 'revision-diaria-pdv', 'movimientos-caja', 'recogidas-caja', 'documentos-caja'];
const CAMPOS_RESUMEN = ['bruto', 'descuentos', 'impuestos', 'neto'];

// Discriminacion de la factura en los reportes de ventas. "Total factura" = venta + propina = lo que reporta la DIAN.
const COLS_DISCRIMINADAS = ['Subtotal', 'Impuesto', 'Total venta', 'Propina', 'Total factura (DIAN)'];
const valoresDiscriminados = (v) => [v.subtotal || 0, v.impuesto || 0, v.total || 0, v.propina || 0, v.totalFactura ?? v.total ?? 0];
const sumaDiscriminada = (filas) => filas.reduce((acc, v) => {
  valoresDiscriminados(v).forEach((valor, i) => { acc[i] += valor; });
  return acc;
}, [0, 0, 0, 0, 0]);
const ThDiscriminadas = () => COLS_DISCRIMINADAS.map((c, i) => <th key={c} style={{ textAlign: 'right', ...(i === 4 && { color: 'var(--green)' }) }}>{c}</th>);
const TdDiscriminadas = ({ v, fuerte = false }) => valoresDiscriminados(v).map((valor, i) => (
  <td key={i} style={{ textAlign: 'right', fontWeight: i >= 2 || fuerte ? 700 : 400, ...(i === 4 && { color: 'var(--green)' }) }}>{money(valor)}</td>
));
const FilaTotalDiscriminada = ({ filas, columnasAntes, etiqueta = 'Total', columnasDespues = 0 }) => {
  const suma = sumaDiscriminada(filas);
  return (
    <tr style={{ background: 'var(--panel-2)' }}>
      <td colSpan={columnasAntes - 1} style={{ fontWeight: 800 }}>{etiqueta}</td>
      <td style={{ fontWeight: 700 }}>{filas.reduce((s, v) => s + (v.facturas || 0), 0)}</td>
      {columnasDespues > 0 && <td colSpan={columnasDespues} />}
      {suma.map((valor, i) => <td key={i} style={{ textAlign: 'right', fontWeight: 800, ...(i === 4 && { color: 'var(--green)' }) }}>{money(valor)}</td>)}
    </tr>
  );
};

// Tabla simple de ventas por periodo
function TablaPeriodo({ datos, maxTotal }) {
  if (!datos?.length) return <p className="empty">Aún no hay ventas.</p>;
  return (
    <table>
      <thead><tr><th>Periodo</th><th>Facturas</th><th>Rango</th><ThDiscriminadas /></tr></thead>
      <tbody>
        {datos.map((v) => (
          <tr key={v.clave}>
            <td>
              <div style={{ fontWeight: 600 }}>{v.clave}</div>
              <div className="barra"><span style={{ width: `${(v.total / maxTotal) * 100}%` }} /></div>
            </td>
            <td>{v.facturas}</td>
            <td className="mini" style={{ fontWeight: 600, maxWidth: 260, whiteSpace: 'normal' }} title="Consecutivos de facturas del periodo (cada bloque seguido)">{v.rango || '—'}</td>
            <TdDiscriminadas v={v} />
          </tr>
        ))}
        {datos.length > 1 && <FilaTotalDiscriminada filas={datos} columnasAntes={2} columnasDespues={1} />}
      </tbody>
    </table>
  );
}

// Bloques de productos agrupados por periodo
function TablaProductos({ bloques }) {
  if (!bloques?.length) return <p className="empty">Aún no hay ventas.</p>;
  return bloques.map((bloque) => (
    <div key={bloque.clave} style={{ marginBottom: 14 }}>
      <div className="mini" style={{ fontWeight: 700, marginBottom: 4 }}>{bloque.clave}</div>
      <table>
        <tbody>
          {bloque.items.map((it) => (
            <tr key={it.nombre}>
              <td style={{ textTransform: 'uppercase' }}>{it.nombre}</td>
              <td style={{ textAlign: 'center' }}>×{it.cantidad}</td>
              <td style={{ textAlign: 'right', fontWeight: 700 }}>{money(it.total)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  ));
}

const importeResumen = (valor) => valor == null ? 'No disponible' : money(valor);
const notasResumen = [
  'El valor bruto de las facturas corresponde al subtotal registrado; los descuentos no están registrados.',
  'Las notas se registran por su fecha y se atribuyen al cajero y caja de la factura asociada. Su total no desglosa impuesto ni propina.',
  'Se incluyen las notas registradas en todos los estados, incluso pendientes o rechazadas. Actualmente solo pueden vincularse a facturas electrónicas.',
];
const notasRevision = [
  'Ingreso: dinero recibido del cliente. Egreso: vuelto entregado (solo efectivo). Neto: valor cobrado, incluida la propina. En facturas anteriores al 13/11/2026 no se guardó el valor recibido; su ingreso es igual al neto.',
  'Los medios históricos agrupados o sin desglose se muestran tal como están disponibles, sin repartir importes.',
  'Las facturas a crédito no incluyen la deuda no cobrada; solo se muestra la propina registrada.',
];

function agruparResumen(filas) {
  const grupos = new Map();
  for (const fila of filas) {
    const grupo = grupos.get(fila.cajeroId) || {
      cajero: fila.cajero, filas: [], bruto: 0, descuentos: null, impuestos: 0, neto: 0, propina: 0,
    };
    grupo.filas.push(fila);
    for (const campo of ['bruto', 'impuestos', 'neto', 'propina']) {
      grupo[campo] = grupo[campo] == null || fila[campo] == null
        ? null : Math.round((grupo[campo] + fila[campo]) * 100) / 100;
    }
    grupos.set(fila.cajeroId, grupo);
  }
  return [...grupos.entries()].map(([id, grupo]) => ({ id, ...grupo }));
}

function agruparRevision(filas) {
  const sumar = (a, b) => Math.round((a + (b || 0)) * 100) / 100;
  const cajeros = new Map();
  for (const fila of filas) {
    const cajero = cajeros.get(fila.cajeroId) || { id: fila.cajeroId, nombre: fila.cajero, ingreso: 0, egreso: 0, neto: 0, medios: new Map() };
    const medio = cajero.medios.get(fila.medioId) || { id: fila.medioId, nombre: fila.medio, ingreso: 0, egreso: 0, neto: 0, filas: [] };
    medio.filas.push(fila);
    for (const campo of ['ingreso', 'egreso', 'neto']) {
      medio[campo] = sumar(medio[campo], fila[campo]);
      cajero[campo] = sumar(cajero[campo], fila[campo]);
    }
    cajero.medios.set(fila.medioId, medio);
    cajeros.set(fila.cajeroId, cajero);
  }
  return [...cajeros.values()].map((cajero) => ({ ...cajero, medios: [...cajero.medios.values()] }));
}

export default function Reportes() {
  const [rep, setRep] = useState(null);
  const [pedidosMesa, setPedidosMesa] = useState([]);
  const [cocina, setCocina] = useState([]);
  const [prefacturas, setPrefacturas] = useState([]);
  const [searchParams] = useSearchParams();
  const sel = searchParams.get('r') || 'totales';
  const hoy = diaColombia(new Date());
  const [desde, setDesde] = useState(hoy);
  const [hasta, setHasta] = useState(hoy);
  const [motivo, setMotivo] = useState('');
  const [historial, setHistorial] = useState([]);
  const [cargandoHistorial, setCargandoHistorial] = useState(false);
  const [errorHistorial, setErrorHistorial] = useState('');
  const [filtrosHistorial, setFiltrosHistorial] = useState({ desde: hoy, hasta: hoy, motivo: '' });
  const consultaHistorial = useRef(0);
  const [resumen, setResumen] = useState([]);
  const [cargandoResumen, setCargandoResumen] = useState(false);
  const [errorResumen, setErrorResumen] = useState('');
  const [filtrosResumen, setFiltrosResumen] = useState({ desde: hoy, hasta: hoy });
  const consultaResumen = useRef(0);
  const [revision, setRevision] = useState([]);
  const [cargandoRevision, setCargandoRevision] = useState(false);
  const [errorRevision, setErrorRevision] = useState('');
  const [filtrosRevision, setFiltrosRevision] = useState({ desde: hoy, hasta: hoy });
  const [centroRevision, setCentroRevision] = useState('');
  const [cajaRevision, setCajaRevision] = useState('');
  const consultaRevision = useRef(0);
  const [movimientosCaja, setMovimientosCaja] = useState([]);
  const [cargandoMovimientos, setCargandoMovimientos] = useState(false);
  const [errorMovimientos, setErrorMovimientos] = useState('');
  const [filtrosMovimientos, setFiltrosMovimientos] = useState({ desde: hoy, hasta: hoy });
  const [cajeroMovimiento, setCajeroMovimiento] = useState('');
  const [tipoMovimiento, setTipoMovimiento] = useState('');
  const [cajaMovimiento, setCajaMovimiento] = useState('');
  const consultaMovimientos = useRef(0);
  const [recogidas, setRecogidas] = useState([]);
  const [cargandoRecogidas, setCargandoRecogidas] = useState(false);
  const [errorRecogidas, setErrorRecogidas] = useState('');
  const [filtrosRecogidas, setFiltrosRecogidas] = useState({ desde: hoy, hasta: hoy });
  const [cajeroRecogida, setCajeroRecogida] = useState('');
  const [cajaRecogida, setCajaRecogida] = useState('');
  const [tipoRecogida, setTipoRecogida] = useState('');
  const consultaRecogidas = useRef(0);
  const [documentosCaja, setDocumentosCaja] = useState([]);
  const [cargandoDocumentos, setCargandoDocumentos] = useState(false);
  const [errorDocumentos, setErrorDocumentos] = useState('');
  const [filtrosDocumentos, setFiltrosDocumentos] = useState({ desde: hoy, hasta: hoy });
  const consultaDocumentos = useRef(0);
  const notify = useToast();
  // Reportes de ventas: por fecha de venta (POS) o por fecha en que la DIAN valido la factura (cuadra con el archivo DIAN).
  const [agruparPor, setAgruparPor] = useState('venta');
  // Buscador de factura por numero (interno o DIAN) con vista previa e impresion.
  const [numeroBuscado, setNumeroBuscado] = useState('');
  const [buscandoFactura, setBuscandoFactura] = useState(false);
  const [coincidencias, setCoincidencias] = useState(null);
  const [vistaFactura, setVistaFactura] = useState(null);
  const verFactura = async (factura) => {
    setCoincidencias(null);
    const titulo = `Factura ${numeroOficialFactura(factura) || factura.numeroFactura}`;
    setVistaFactura({ titulo, html: null });
    try {
      setVistaFactura({ titulo, html: await htmlReciboVistaPrevia(factura) });
    } catch (e) {
      setVistaFactura(null);
      notify(e.message, 'err');
    }
  };
  const buscarFactura = async (e) => {
    e.preventDefault();
    if (!numeroBuscado.trim()) return;
    setBuscandoFactura(true);
    try {
      const encontradas = await api.get(`/reportes/buscar-factura?numero=${encodeURIComponent(numeroBuscado.trim())}`);
      if (!encontradas.length) notify(`No se encontró la factura ${numeroBuscado.trim()}`, 'err');
      else if (encontradas.length === 1) await verFactura(encontradas[0]);
      else setCoincidencias(encontradas);
    } catch (err) {
      notify(err.message, 'err');
    } finally {
      setBuscandoFactura(false);
    }
  };

  const cargarDocumentos = async (inicio = desde, fin = hasta) => {
    const consulta = ++consultaDocumentos.current;
    const params = new URLSearchParams();
    if (inicio) params.set('desde', inicio);
    if (fin) params.set('hasta', fin);
    setCargandoDocumentos(true);
    setErrorDocumentos('');
    setDocumentosCaja([]);
    try {
      const datos = await api.get(`/reportes/documentos-caja?${params}`);
      if (consulta !== consultaDocumentos.current) return;
      setDocumentosCaja(datos);
      setFiltrosDocumentos({ desde: inicio, hasta: fin });
    } catch (e) {
      if (consulta === consultaDocumentos.current) setErrorDocumentos(e.message);
    } finally {
      if (consulta === consultaDocumentos.current) setCargandoDocumentos(false);
    }
  };

  const cargarRecogidas = async (inicio = desde, fin = hasta) => {
    const consulta = ++consultaRecogidas.current;
    const params = new URLSearchParams();
    if (inicio) params.set('desde', inicio);
    if (fin) params.set('hasta', fin);
    setCargandoRecogidas(true);
    setErrorRecogidas('');
    setRecogidas([]);
    setCajeroRecogida('');
    setCajaRecogida('');
    setTipoRecogida('');
    try {
      const datos = await api.get(`/reportes/recogidas-caja?${params}`);
      if (consulta !== consultaRecogidas.current) return;
      setRecogidas(datos);
      setFiltrosRecogidas({ desde: inicio, hasta: fin });
    } catch (e) {
      if (consulta === consultaRecogidas.current) setErrorRecogidas(e.message);
    } finally {
      if (consulta === consultaRecogidas.current) setCargandoRecogidas(false);
    }
  };

  const cargarMovimientos = async (inicio = desde, fin = hasta) => {
    const consulta = ++consultaMovimientos.current;
    const params = new URLSearchParams();
    if (inicio) params.set('desde', inicio);
    if (fin) params.set('hasta', fin);
    setCargandoMovimientos(true);
    setErrorMovimientos('');
    setMovimientosCaja([]);
    setCajeroMovimiento('');
    setTipoMovimiento('');
    setCajaMovimiento('');
    try {
      const datos = await api.get(`/reportes/movimientos-caja?${params}`);
      if (consulta !== consultaMovimientos.current) return;
      setMovimientosCaja(datos);
      setFiltrosMovimientos({ desde: inicio, hasta: fin });
    } catch (e) {
      if (consulta === consultaMovimientos.current) setErrorMovimientos(e.message);
    } finally {
      if (consulta === consultaMovimientos.current) setCargandoMovimientos(false);
    }
  };

  const cargarRevision = async (inicio = desde, fin = hasta) => {
    const consulta = ++consultaRevision.current;
    const params = new URLSearchParams();
    if (inicio) params.set('desde', inicio);
    if (fin) params.set('hasta', fin);
    setCargandoRevision(true);
    setErrorRevision('');
    setRevision([]);
    setCentroRevision('');
    setCajaRevision('');
    try {
      const datos = await api.get(`/reportes/revision-diaria-pdv?${params}`);
      if (consulta !== consultaRevision.current) return;
      setRevision(datos);
      setFiltrosRevision({ desde: inicio, hasta: fin });
    } catch (e) {
      if (consulta === consultaRevision.current) setErrorRevision(e.message);
    } finally {
      if (consulta === consultaRevision.current) setCargandoRevision(false);
    }
  };

  const cargarResumen = async (inicio = desde, fin = hasta) => {
    const consulta = ++consultaResumen.current;
    const params = new URLSearchParams();
    if (inicio) params.set('desde', inicio);
    if (fin) params.set('hasta', fin);
    setCargandoResumen(true);
    setErrorResumen('');
    setResumen([]);
    try {
      const datos = await api.get(`/reportes/resumen-facturas-notas?${params}`);
      if (consulta !== consultaResumen.current) return;
      setResumen(datos);
      setFiltrosResumen({ desde: inicio, hasta: fin });
    } catch (e) {
      if (consulta === consultaResumen.current) setErrorResumen(e.message);
    } finally {
      if (consulta === consultaResumen.current) setCargandoResumen(false);
    }
  };

  const cargarHistorial = async (inicio = desde, fin = hasta, razon = motivo) => {
    const consulta = ++consultaHistorial.current;
    const params = new URLSearchParams();
    if (inicio) params.set('desde', inicio);
    if (fin) params.set('hasta', fin);
    if (razon.trim()) params.set('motivo', razon.trim());
    setCargandoHistorial(true);
    setErrorHistorial('');
    setHistorial([]);
    try {
      const datos = await api.get(`/reportes/historial-pedidos?${params}`);
      if (consulta !== consultaHistorial.current) return;
      setHistorial(datos);
      setFiltrosHistorial({ desde: inicio, hasta: fin, motivo: razon.trim() });
    } catch (e) {
      if (consulta === consultaHistorial.current) setErrorHistorial(e.message);
    } finally {
      if (consulta === consultaHistorial.current) setCargandoHistorial(false);
    }
  };

  const cargar = () => {
    if (sel === 'historial-pedidos') return cargarHistorial();
    if (sel === 'resumen-facturas-notas') return cargarResumen();
    if (sel === 'revision-diaria-pdv') return cargarRevision();
    if (sel === 'movimientos-caja') return cargarMovimientos();
    if (sel === 'recogidas-caja') return cargarRecogidas();
    if (sel === 'documentos-caja') return cargarDocumentos();
    const params = new URLSearchParams();
    if (desde) params.set('desde', desde);
    if (hasta) params.set('hasta', hasta);
    if (agruparPor === 'dian') params.set('agrupar', 'dian');
    const qs = params.toString();
    api.get(`/reportes${qs ? `?${qs}` : ''}`).then(setRep).catch((e) => notify(e.message, 'err'));
    api.get(`/reportes/pedidos-mesa${qs ? `?${qs}` : ''}`).then(setPedidosMesa).catch(() => setPedidosMesa([]));
    api.get(`/reportes/cocina${qs ? `?${qs}` : ''}`).then(setCocina).catch(() => setCocina([]));
    api.get(`/reportes/prefacturas${qs ? `?${qs}` : ''}`).then(setPrefacturas).catch(() => setPrefacturas([]));
  };

  const limpiar = () => {
    setDesde(hoy);
    setHasta(hoy);
    setMotivo('');
    if (sel === 'historial-pedidos') return cargarHistorial(hoy, hoy, '');
    if (sel === 'resumen-facturas-notas') return cargarResumen(hoy, hoy);
    if (sel === 'revision-diaria-pdv') return cargarRevision(hoy, hoy);
    if (sel === 'movimientos-caja') return cargarMovimientos(hoy, hoy);
    if (sel === 'recogidas-caja') return cargarRecogidas(hoy, hoy);
    if (sel === 'documentos-caja') return cargarDocumentos(hoy, hoy);
    api.get(`/reportes?desde=${hoy}&hasta=${hoy}${agruparPor === 'dian' ? '&agrupar=dian' : ''}`).then(setRep).catch((e) => notify(e.message, 'err'));
    api.get(`/reportes/pedidos-mesa?desde=${hoy}&hasta=${hoy}`).then(setPedidosMesa).catch(() => setPedidosMesa([]));
    api.get(`/reportes/cocina?desde=${hoy}&hasta=${hoy}`).then(setCocina).catch(() => setCocina([]));
    api.get(`/reportes/prefacturas?desde=${hoy}&hasta=${hoy}`).then(setPrefacturas).catch(() => setPrefacturas([]));
  };

  useEffect(() => {
    if (REPORTES_PROPIOS.includes(sel) || !rep) cargar();
  }, [sel]);
  // Al cambiar "Agrupar por" se vuelven a consultar las ventas (no aplica a los reportes con consulta propia).
  const agrupacionInicial = useRef(true);
  useEffect(() => {
    if (agrupacionInicial.current) { agrupacionInicial.current = false; return; }
    if (!REPORTES_PROPIOS.includes(sel)) cargar();
  }, [agruparPor]);
  const usaAgrupacion = !REPORTES_PROPIOS.includes(sel) && !['gastos', 'insumos', 'compras-insumo', 'pedidos-mesa', 'historial-pedidos', 'cocina', 'prefacturas'].includes(sel);

  const maxDia = useMemo(() => Math.max(1, ...(rep?.ventasPorDia || []).map((v) => v.total)), [rep]);
  const maxSemana = useMemo(() => Math.max(1, ...(rep?.ventasPorSemana || []).map((v) => v.total)), [rep]);
  const maxMes = useMemo(() => Math.max(1, ...(rep?.ventasPorMes || []).map((v) => v.total)), [rep]);

  if (sel === 'historial-facturas') {
    return (
      <div>
        <h1>Historial de facturas y devoluciones</h1>
        <p className="subtitle">Facturas y devoluciones del periodo, y las facturas electrónicas que aún no se han enviado a la DIAN.</p>
        <HistorialFacturasDevoluciones />
      </div>
    );
  }
  if (!rep && !REPORTES_PROPIOS.includes(sel)) return <LoadingState label="Cargando reportes…" />;
  const t = rep?.totales;
  const actual = REPORTES.find((r) => r.id === sel);
  const centrosRevision = [...new Map(revision.map((fila) => [JSON.stringify([fila.compania, fila.centro]), `${fila.compania} / ${fila.centro}`])).entries()];
  const cajasRevision = [...new Map(revision.map((fila) => [JSON.stringify(fila.cajaId), fila.caja])).entries()];
  const revisionFiltrada = revision.filter((fila) =>
    (!centroRevision || JSON.stringify([fila.compania, fila.centro]) === centroRevision)
    && (!cajaRevision || JSON.stringify(fila.cajaId) === cajaRevision));
  const cajerosMovimientos = [...new Map(movimientosCaja.map((fila) => [JSON.stringify(fila.cajeroId), fila.cajero])).entries()];
  const cajasMovimientos = [...new Map(movimientosCaja.map((fila) => [JSON.stringify(fila.cajaId), fila.caja])).entries()];
  const movimientosFiltrados = movimientosCaja.filter((fila) =>
    (!cajeroMovimiento || JSON.stringify(fila.cajeroId) === cajeroMovimiento)
    && (!cajaMovimiento || JSON.stringify(fila.cajaId) === cajaMovimiento)
    && (!tipoMovimiento || fila.tipo === tipoMovimiento));
  const cajerosRecogidas = [...new Map(recogidas.map((fila) => [JSON.stringify(fila.cajeroId), fila.cajero])).entries()];
  const cajasRecogidas = [...new Map(recogidas.map((fila) => [JSON.stringify(fila.cajaId), fila.caja])).entries()];
  const recogidasFiltradas = recogidas.filter((fila) =>
    (!cajeroRecogida || JSON.stringify(fila.cajeroId) === cajeroRecogida)
    && (!cajaRecogida || JSON.stringify(fila.cajaId) === cajaRecogida)
    && (!tipoRecogida || fila.tipo === tipoRecogida));
  const reporteAncho = ['movimientos-caja', 'recogidas-caja', 'documentos-caja'].includes(sel);
  const notaExportacion = sel === 'movimientos-caja' ? notaMovimientos : sel === 'recogidas-caja' ? notaRecogidas : null;

  // Construye { columnas, filas } del reporte actual para exportar
  const datosReporte = () => {
    switch (sel) {
      case 'totales':
        return {
          columnas: ['Concepto', 'Valor'],
          filas: [
            ['Ventas totales', money(t.total)],
            ['Facturas', String(t.facturas)],
            ['Unidades vendidas', String(t.unidades)],
            ['Subtotal (neto)', money(t.subtotal)],
            ['Impuesto', money(t.impuesto)],
            ['Propinas', money(t.propina || 0)],
            ['Total facturado (DIAN)', money(t.totalFactura ?? t.total)],
            ...(t.notasCredito > 0 ? [['Notas crédito', `-${money(t.notasCredito)}`]] : []),
            ...(t.notasDebito > 0 ? [['Notas débito', `+${money(t.notasDebito)}`]] : []),
            ...(t.retenciones > 0 ? [['Retenciones', `-${money(t.retenciones)}`]] : []),
            ...(t.notasCredito > 0 || t.notasDebito > 0 || t.retenciones > 0 ? [['Ventas netas', money(t.totalNeto)]] : []),
          ],
        };
      case 'dia':
      case 'semana':
      case 'mes': {
        const fuente = sel === 'dia' ? rep.ventasPorDia : sel === 'semana' ? rep.ventasPorSemana : rep.ventasPorMes;
        return {
          columnas: ['Periodo', 'Facturas', 'Rango', ...COLS_DISCRIMINADAS],
          filas: (fuente || []).map((v) => [v.clave, String(v.facturas), v.rango || '', ...valoresDiscriminados(v).map(money)]),
        };
      }
      case 'prod-dia':
      case 'prod-semana':
      case 'prod-mes': {
        const bloques = sel === 'prod-dia' ? rep.productos.dia : sel === 'prod-semana' ? rep.productos.semana : rep.productos.mes;
        const filas = [];
        (bloques || []).forEach((b) => {
          b.items.forEach((it) => filas.push([b.clave, it.nombre, String(it.cantidad), money(it.total)]));
        });
        return { columnas: ['Periodo', 'Producto', 'Cantidad', 'Total'], filas };
      }
      case 'categoria':
        return {
          columnas: ['Categoría', 'Unidades', 'Total'],
          filas: (rep.porCategoria || []).map((c) => [c.nombre, String(c.cantidad), money(c.total)]),
        };
      case 'mesera':
        return {
          columnas: ['Mesera', 'Facturas', ...COLS_DISCRIMINADAS],
          filas: (rep.porMesera || []).map((m) => [m.nombre, String(m.facturas), ...valoresDiscriminados(m).map(money)]),
        };
      case 'mesa':
        return {
          columnas: ['Mesa', 'Facturas', ...COLS_DISCRIMINADAS],
          filas: (rep.porMesa || []).map((m) => [m.nombre, String(m.facturas), ...valoresDiscriminados(m).map(money)]),
        };
      case 'mesa-dia':
        return {
          columnas: ['Día', 'Mesa', 'Facturas', ...COLS_DISCRIMINADAS],
          filas: (rep.porMesaDia || []).map((m) => [m.dia, m.nombre, String(m.facturas), ...valoresDiscriminados(m).map(money)]),
        };
      case 'formapago':
        return {
          columnas: ['Forma de pago', 'Facturas', 'Total'],
          filas: (rep.porFormaPago || []).map((m) => [m.nombre, String(m.facturas), money(m.total)]),
        };
      case 'facturas':
        return {
          columnas: ['# Factura', 'Fecha', 'Mesa/Cliente', 'Forma de pago', 'DIAN', ...COLS_DISCRIMINADAS],
          filas: (rep.detalle || []).map((d) => [
            `#${d.numero}`,
            fechaHoraColombia(d.fecha),
            d.ubicacion === 'Directa' ? d.cliente : d.ubicacion,
            d.formaPago,
            d.estadoDIAN || '',
            ...valoresDiscriminados(d).map(money),
          ]),
        };
      case 'resumen-facturas-notas':
        return {
          columnas: ['Cajero / fecha', 'T.P.V.', 'Valor bruto', 'Valor descuentos', 'Valor impuestos', 'Valor neto', 'Tipo docto.'],
          filas: resumen.length ? [...agruparResumen(resumen).flatMap((grupo) => [
            [grupo.cajero, '', ...CAMPOS_RESUMEN.map((campo) => importeResumen(grupo[campo])), ''],
            ...grupo.filas.map((fila) => [
              fila.fecha, fila.caja,
              ...CAMPOS_RESUMEN.map((campo) => importeResumen(fila[campo])),
              fila.tipo,
            ]),
          ]), ...notasResumen.map((nota) => [nota, '', '', '', '', '', ''])] : [],
        };
      case 'revision-diaria-pdv':
        return {
          columnas: ['Centro', 'Cajero / medio de pago', 'Moneda', 'Valor ingresado', 'Valor egreso', 'Valor neto', 'T.P.V. / caja', 'Nro documento', 'Fecha'],
          filas: revisionFiltrada.length ? [...agruparRevision(revisionFiltrada).flatMap((cajero) => [
            ['', cajero.nombre, '', money(cajero.ingreso), money(cajero.egreso), money(cajero.neto), '', '', ''],
            ...cajero.medios.flatMap((medio) => [
              ['', `${medio.nombre} (${medio.id})`, '', money(medio.ingreso), money(medio.egreso), money(medio.neto), '', '', ''],
              ...medio.filas.map((fila) => [
                `${fila.compania} / ${fila.centro}`, fila.medio, fila.moneda,
                importeResumen(fila.ingreso), importeResumen(fila.egreso), money(fila.neto),
                fila.caja, fila.documento, fila.fecha,
              ]),
            ]),
          ]), ...notasRevision.map((nota) => [nota, '', '', '', '', '', '', '', ''])] : [],
        };
      case 'documentos-caja':
        return {
          columnas: columnasDocumentosCaja,
          filas: documentosCaja.map(filaDocumentoCaja),
        };
      case 'movimientos-caja':
        return {
          columnas: columnasMovimientos,
          filas: movimientosFiltrados.map(filaMovimiento),
        };
      case 'recogidas-caja': {
        const totales = totalesRecogidas(recogidasFiltradas);
        const vacias = Array(columnasRecogidas.length - 2).fill('');
        return {
          columnas: columnasRecogidas,
          filas: recogidasFiltradas.length ? [
            ...recogidasFiltradas.map(filaRecogida),
            ['Total recogidas parciales', ...vacias.slice(0, 9), money(totales.parciales), ...vacias.slice(9)],
            ['Total recogidas finales', ...vacias.slice(0, 9), money(totales.finales), ...vacias.slice(9)],
          ] : [],
        };
      }
      case 'gastos':
        return {
          columnas: ['Producto', 'Unidades', 'Costo insumos unit.', 'Costo total', 'Venta', 'Utilidad'],
          filas: (rep.gastos?.porProducto || []).map((p) => [
            p.nombre,
            String(p.unidades),
            money(p.costoUnit),
            money(p.costoTotal),
            money(p.ventaTotal),
            money(p.utilidad),
          ]),
        };
      case 'insumos':
        return {
          columnas: ['Insumo', 'Unidad', 'Cantidad consumida', 'Costo total', 'Venta', 'Ganancia', '% Ganancia'],
          filas: (rep.gastos?.porInsumo || []).map((i) => [
            i.nombre,
            i.unidad,
            String(i.cantidad),
            money(i.costoTotal),
            money(i.ventaTotal),
            money(i.utilidad),
            `${(i.ventaTotal > 0 ? (i.utilidad / i.ventaTotal) * 100 : 0).toFixed(1)}%`,
          ]),
        };
      case 'compras-insumo':
        return {
          columnas: ['Insumo', 'Cantidad comprada', 'Costo total'],
          filas: (rep.compras?.porInsumo || []).map((i) => [
            i.nombre,
            String(i.cantidad),
            money(i.costo),
          ]),
        };
      case 'pedidos-mesa':
        return {
          columnas: ['Fecha/Hora', 'Mesa', 'Mesero', 'Producto', 'Cantidad', 'Editado', 'Qué cambió', 'Observaciones'],
          filas: pedidosMesa.map((p) => [
            fechaHoraColombia(p.fecha),
            p.mesa != null ? `Mesa ${p.mesa}` : '-',
            p.mesera || '-',
            p.producto || '-',
            String(p.cantidad),
            p.editado ? 'Sí' : 'No',
            p.cambios || '',
            p.observaciones || '',
          ]),
        };
      case 'historial-pedidos':
        return {
          columnas: ['Fecha/Hora', 'Pedido', 'Mesa', 'Factura', 'Usuario', 'Nombre', 'Acción', 'Valor prefactura', 'Motivo', 'Detalle', 'Antes', 'Después', 'Estado'],
          filas: historial.map((evento) => [
            fechaHoraColombia(evento.fecha), String(evento.pedidoId),
            String(evento.despues?.mesaNumero ?? evento.antes?.mesaNumero ?? evento.despues?.mesaId ?? '-'),
            (evento.facturas || []).map(numeroOficialFactura).join(', '),
            evento.usuarioCuenta, evento.usuarioNombre, ACCIONES_HISTORIAL[evento.accion] || evento.accion,
            valorPrefactura(evento) == null ? '' : money(valorPrefactura(evento)),
            evento.motivo || '', evento.detalle || '', textoEstadoPedido(evento.antes), textoEstadoPedido(evento.despues),
            ESTADOS_HISTORIAL[evento.estado] || 'Pendiente',
          ]),
        };
      case 'cocina':
        return {
          columnas: ['Hora listo', 'Mesa', 'Productos', 'Cocinero', 'Listo'],
          filas: cocina.map((c) => [
            c.fechaListo ? fechaHoraColombia(c.fechaListo) : '-',
            c.mesa != null ? `Mesa ${c.mesa}` : '-',
            c.productos || '',
            c.cocinero || '-',
            c.listo ? 'Sí' : 'No',
          ]),
        };
      case 'prefacturas':
        return {
          columnas: ['N°', 'Fecha', 'Pedido', 'Mesa', 'Mesera', 'Imprimió', 'Origen', 'Productos', 'Subtotal', 'Descuento', 'Propina', 'Total', 'Estado pedido', 'Factura', 'Impresiones del pedido'],
          filas: prefacturas.map((p) => [
            p.consecutivo, fechaHoraColombia(p.fecha), p.pedidoId, p.mesaNumero != null ? `Mesa ${p.mesaNumero}` : p.tipoPedido,
            p.meseraNombre || '', p.usuarioNombre || '', p.origen === 'MESERA' ? 'Mesera' : 'Caja', p.productos,
            money(p.subtotal), money(p.descuento), money(p.propina), money(p.total),
            p.estadoPedido, p.facturas.join(', '), p.impresionesPedido,
          ]),
        };
      default:
        return { columnas: [], filas: [] };
    }
  };

  const rangoDesde = sel === 'historial-pedidos' ? filtrosHistorial.desde : sel === 'resumen-facturas-notas' ? filtrosResumen.desde : sel === 'revision-diaria-pdv' ? filtrosRevision.desde : sel === 'movimientos-caja' ? filtrosMovimientos.desde : sel === 'recogidas-caja' ? filtrosRecogidas.desde : sel === 'documentos-caja' ? filtrosDocumentos.desde : desde;
  const rangoHasta = sel === 'historial-pedidos' ? filtrosHistorial.hasta : sel === 'resumen-facturas-notas' ? filtrosResumen.hasta : sel === 'revision-diaria-pdv' ? filtrosRevision.hasta : sel === 'movimientos-caja' ? filtrosMovimientos.hasta : sel === 'recogidas-caja' ? filtrosRecogidas.hasta : sel === 'documentos-caja' ? filtrosDocumentos.hasta : hasta;
  const rangoTexto = (usaAgrupacion && agruparPor === 'dian' ? 'Por fecha DIAN (solo aceptadas) · ' : '')
    + (rangoDesde || rangoHasta ? `${rangoDesde || '...'} a ${rangoHasta || '...'}` : 'Todo el histórico')
    + (sel === 'historial-pedidos' && filtrosHistorial.motivo ? ` · Motivo: ${filtrosHistorial.motivo}` : '')
    + (sel === 'revision-diaria-pdv' && centroRevision ? ` · Centro: ${centrosRevision.find(([id]) => id === centroRevision)?.[1]}` : '')
    + (sel === 'revision-diaria-pdv' && cajaRevision ? ` · Caja: ${cajasRevision.find(([id]) => id === cajaRevision)?.[1]}` : '')
    + (sel === 'movimientos-caja' && cajeroMovimiento ? ` · Cajero: ${cajerosMovimientos.find(([id]) => id === cajeroMovimiento)?.[1]}` : '')
    + (sel === 'movimientos-caja' && cajaMovimiento ? ` · Caja: ${cajasMovimientos.find(([id]) => id === cajaMovimiento)?.[1]}` : '')
    + (sel === 'movimientos-caja' && tipoMovimiento ? ` · Tipo: ${tipoMovimiento}` : '')
    + (sel === 'recogidas-caja' && cajeroRecogida ? ` · Cajero: ${cajerosRecogidas.find(([id]) => id === cajeroRecogida)?.[1]}` : '')
    + (sel === 'recogidas-caja' && cajaRecogida ? ` · Caja: ${cajasRecogidas.find(([id]) => id === cajaRecogida)?.[1]}` : '')
    + (sel === 'recogidas-caja' && tipoRecogida ? ` · Tipo: ${tipoRecogida === 'FINAL' ? 'Final' : 'Parcial'}` : '');

  const exportarExcel = async () => {
    const { columnas, filas } = datosReporte();
    if (!filas.length) return notify('No hay datos para exportar', 'err');
    const ultima = columnas.length - 1;

    const wb = new ExcelJS.Workbook();
    wb.creator = MARCA.nombre;
    wb.created = new Date();
    const ws = wb.addWorksheet(actual?.nombre?.slice(0, 31) || 'Reporte', {
      views: [{ state: 'frozen', ySplit: 5 }],
    });

    const nCols = columnas.length;
    const lastCol = String.fromCharCode(64 + nCols); // A, B, C...

    // Título POS
    ws.mergeCells(`A1:${lastCol}1`);
    const cMarca = ws.getCell('A1');
    cMarca.value = globalThis.POS_NOMBRE_SEDE || MARCA.nombreMayusculas;
    cMarca.font = { name: 'Calibri', size: 20, bold: true, color: { argb: 'FFE13626' } };
    cMarca.alignment = { vertical: 'middle' };
    ws.getRow(1).height = 28;

    // Nombre del reporte
    ws.mergeCells(`A2:${lastCol}2`);
    const cTit = ws.getCell('A2');
    cTit.value = actual?.nombre || 'Reporte';
    cTit.font = { size: 14, bold: true, color: { argb: 'FF111827' } };

    // Rango y fecha de generación
    ws.mergeCells(`A3:${lastCol}3`);
    const cSub = ws.getCell('A3');
    cSub.value = `Rango: ${rangoTexto}  ·  Generado: ${fechaHoraColombia(new Date())}`;
    cSub.font = { size: 10, italic: true, color: { argb: 'FF6B7280' } };

    // Fila 4 vacía como separador
    const filaEncabezado = 5;
    const header = ws.getRow(filaEncabezado);
    columnas.forEach((col, i) => {
      const celda = header.getCell(i + 1);
      celda.value = col;
      celda.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 12 };
      celda.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF97316' } };
      celda.alignment = { horizontal: i === ultima ? 'right' : 'left', vertical: 'middle' };
      celda.border = {
        top: { style: 'thin', color: { argb: 'FFD97706' } },
        bottom: { style: 'thin', color: { argb: 'FFD97706' } },
        left: { style: 'thin', color: { argb: 'FFD97706' } },
        right: { style: 'thin', color: { argb: 'FFD97706' } },
      };
    });
    header.height = 22;

    // Filas de datos con estilo cebra
    filas.forEach((f, r) => {
      const fila = ws.getRow(filaEncabezado + 1 + r);
      const bg = r % 2 === 0 ? 'FFFFFFFF' : 'FFFFF4EC';
      f.forEach((valor, i) => {
        const celda = fila.getCell(i + 1);
        celda.value = valor;
        celda.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bg } };
        celda.alignment = { horizontal: i === ultima ? 'right' : 'left' };
        celda.font = i === ultima
          ? { bold: true, color: { argb: 'FFB45309' } }
          : { color: { argb: 'FF1F2937' } };
        celda.border = {
          bottom: { style: 'thin', color: { argb: 'FFF1D3BD' } },
          left: { style: 'thin', color: { argb: 'FFF1D3BD' } },
          right: { style: 'thin', color: { argb: 'FFF1D3BD' } },
        };
      });
    });

    if (notaExportacion) {
      const numFila = filaEncabezado + filas.length + 2;
      ws.mergeCells(`A${numFila}:${lastCol}${numFila}`);
      const celda = ws.getCell(`A${numFila}`);
      celda.value = notaExportacion;
      celda.alignment = { wrapText: true, vertical: 'middle' };
      ws.getRow(numFila).height = 30;
    }

    // Ancho automático por columna
    columnas.forEach((col, i) => {
      let max = String(col).length;
      filas.forEach((f) => { max = Math.max(max, String(f[i] ?? '').length); });
      ws.getColumn(i + 1).width = Math.min(Math.max(max + 4, 12), 40);
    });

    const buffer = await wb.xlsx.writeBuffer();
    const blob = new Blob([buffer], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${[actual?.nombre || 'reporte', globalThis.POS_NOMBRE_SEDE].filter(Boolean).join(' - ')}.xlsx`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const exportarPDF = () => {
    const { columnas, filas } = datosReporte();
    if (!filas.length) return notify('No hay datos para exportar', 'err');
    const th = columnas.map((c, i) => `<th class="${i === columnas.length - 1 ? 'r' : ''}">${c}</th>`).join('');
    const tr = filas
      .map((f) => `<tr>${f.map((c, i) => `<td class="${i === f.length - 1 ? 'r' : ''}">${String(c).replace(/</g, '&lt;')}</td>`).join('')}</tr>`)
      .join('');
    const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${[actual?.nombre || 'Reporte', globalThis.POS_NOMBRE_SEDE].filter(Boolean).join(' - ')}</title>
    <style>
      @page { size: ${reporteAncho ? 'A3 landscape' : 'A4'}; margin: 16mm; }
      body { font-family: 'Segoe UI', Arial, sans-serif; color: #111; }
      .head { border-bottom: 3px solid #E13626; padding-bottom: 8px; margin-bottom: 16px; }
      .marca { font-size: 22px; font-weight: 900; color: #E13626; letter-spacing: 1px; }
      .marca-logo { height: 30px; display: block; margin-bottom: 4px; }
      h1 { font-size: 18px; margin: 4px 0 2px; }
      .sub { color: #555; font-size: 12px; }
      table { width: 100%; border-collapse: collapse; margin-top: 10px; font-size: ${reporteAncho ? '7px' : '13px'}; overflow-wrap: anywhere; }
      th { background: #E13626; color: #fff; text-align: left; padding: ${reporteAncho ? '3px' : '8px 10px'}; font-size: ${reporteAncho ? '7px' : '12px'}; text-transform: uppercase; letter-spacing: .4px; }
      td { padding: ${reporteAncho ? '3px' : '7px 10px'}; border-bottom: 1px solid #e5e7eb; }
      tr:nth-child(even) td { background: #f8fafc; }
      .r { text-align: right; }
      .pie { margin-top: 18px; color: #888; font-size: 11px; text-align: center; }
    </style></head><body>
      <div class="head">
        <img class="marca-logo" src="${window.location.origin}/logo-oscuro.png" alt="${MARCA.nombre}">
        <h1>${actual?.nombre || 'Reporte'}</h1>
        ${globalThis.POS_NOMBRE_SEDE ? `<div class="sub"><b>${globalThis.POS_NOMBRE_SEDE}</b></div>` : ''}
        <div class="sub">Rango: ${rangoTexto.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]))} · Generado: ${fechaHoraColombia(new Date())}</div>
      </div>
      <table><thead><tr>${th}</tr></thead><tbody>${tr}</tbody></table>
      ${notaExportacion ? `<p class="sub">${notaExportacion}</p>` : ''}
      <div class="pie">${MARCA.nombre} ? · Reporte de ventas</div>
    </body></html>`;
    const win = abrirVentanaVacia(900, 700);
    if (!win) return notify('Permite las ventanas emergentes para exportar', 'err');
    escribirEImprimir(win, html);
  };

  const contenido = () => {
    switch (sel) {
      case 'totales':
        return (
          <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))' }}>
            <div className="card metric"><div className="metric-label">Ventas totales</div><div className="metric-value">{money(t.total)}</div></div>
            <div className="card metric"><div className="metric-label">Facturas</div><div className="metric-value">{t.facturas}</div></div>
            <div className="card metric"><div className="metric-label">Unidades vendidas</div><div className="metric-value">{t.unidades}</div></div>
            <div className="card metric"><div className="metric-label">Subtotal (neto)</div><div className="metric-value">{money(t.subtotal)}</div></div>
            <div className="card metric"><div className="metric-label">Impuesto</div><div className="metric-value">{money(t.impuesto)}</div></div>
            <div className="card metric"><div className="metric-label">Propinas</div><div className="metric-value">{money(t.propina || 0)}</div></div>
            <div className="card metric"><div className="metric-label">Total facturado (DIAN)</div><div className="metric-value" style={{ color: 'var(--green)' }}>{money(t.totalFactura ?? t.total)}</div></div>
            {t.notasCredito > 0 && <div className="card metric"><div className="metric-label">Notas crédito</div><div className="metric-value">−{money(t.notasCredito)}</div></div>}
            {t.notasDebito > 0 && <div className="card metric"><div className="metric-label">Notas débito</div><div className="metric-value">+{money(t.notasDebito)}</div></div>}
            {t.retenciones > 0 && <div className="card metric"><div className="metric-label">Retenciones</div><div className="metric-value">−{money(t.retenciones)}</div></div>}
            {(t.notasCredito > 0 || t.notasDebito > 0 || t.retenciones > 0) && <div className="card metric"><div className="metric-label">Ventas netas</div><div className="metric-value">{money(t.totalNeto)}</div></div>}
            {rep.compras?.total > 0 && <div className="card metric"><div className="metric-label">Compras ({rep.compras.cantidad})</div><div className="metric-value">−{money(rep.compras.total)}</div></div>}
          </div>
        );
      case 'dia': return <TablaPeriodo datos={rep.ventasPorDia} maxTotal={maxDia} />;
      case 'semana': return <TablaPeriodo datos={rep.ventasPorSemana} maxTotal={maxSemana} />;
      case 'mes': return <TablaPeriodo datos={rep.ventasPorMes} maxTotal={maxMes} />;
      case 'prod-dia': return <TablaProductos bloques={rep.productos.dia} />;
      case 'prod-semana': return <TablaProductos bloques={rep.productos.semana} />;
      case 'prod-mes': return <TablaProductos bloques={rep.productos.mes} />;
      case 'categoria':
        return rep.porCategoria.length === 0 ? <p className="empty">Sin datos.</p> : (
          <table>
            <thead><tr><th>Categoría</th><th>Unidades</th><th style={{ textAlign: 'right' }}>Total</th></tr></thead>
            <tbody>
              {rep.porCategoria.map((c) => (
                <tr key={c.nombre}><td style={{ fontWeight: 600 }}>{c.nombre}</td><td>{c.cantidad}</td><td style={{ textAlign: 'right', fontWeight: 700 }}>{money(c.total)}</td></tr>
              ))}
            </tbody>
          </table>
        );
      case 'mesera':
        return rep.porMesera.length === 0 ? <p className="empty">Sin datos.</p> : (
          <table>
            <thead><tr><th>Mesera</th><th>Facturas</th><ThDiscriminadas /></tr></thead>
            <tbody>
              {rep.porMesera.map((m) => (
                <tr key={m.nombre}><td style={{ fontWeight: 600 }}>{m.nombre}</td><td>{m.facturas}</td><TdDiscriminadas v={m} /></tr>
              ))}
              <FilaTotalDiscriminada filas={rep.porMesera} columnasAntes={2} />
            </tbody>
          </table>
        );
      case 'mesa':
        return (rep.porMesa?.length ?? 0) === 0 ? <p className="empty">Sin datos.</p> : (
          <table>
            <thead><tr><th>Mesa</th><th>Facturas</th><ThDiscriminadas /></tr></thead>
            <tbody>
              {rep.porMesa.map((m) => (
                <tr key={m.nombre}><td style={{ fontWeight: 600 }}>{m.nombre}</td><td>{m.facturas}</td><TdDiscriminadas v={m} /></tr>
              ))}
              <FilaTotalDiscriminada filas={rep.porMesa} columnasAntes={2} />
            </tbody>
          </table>
        );
      case 'mesa-dia': {
        const filasDia = rep.porMesaDia || [];
        if (!filasDia.length) return <p className="empty">Sin datos.</p>;
        const dias = [...new Set(filasDia.map((m) => m.dia))];
        return (
          <table>
            <thead><tr><th>Día</th><th>Mesa</th><th>Facturas</th><ThDiscriminadas /></tr></thead>
            <tbody>
              {dias.map((dia) => {
                const delDia = filasDia.filter((m) => m.dia === dia);
                return [
                  ...delDia.map((m) => (
                    <tr key={`${dia}-${m.nombre}`}><td className="mini">{dia}</td><td style={{ fontWeight: 600 }}>{m.nombre}</td><td>{m.facturas}</td><TdDiscriminadas v={m} /></tr>
                  )),
                  <FilaTotalDiscriminada key={`${dia}-total`} filas={delDia} columnasAntes={3} etiqueta={`Total ${dia}`} />,
                ];
              })}
            </tbody>
          </table>
        );
      }
      case 'formapago':
        return (rep.porFormaPago?.length ?? 0) === 0 ? <p className="empty">Sin datos.</p> : (
          <table>
            <thead><tr><th>Forma de pago</th><th>Facturas</th><th style={{ textAlign: 'right' }}>Total</th></tr></thead>
            <tbody>
              {rep.porFormaPago.map((m) => (
                <tr key={m.nombre}><td style={{ fontWeight: 600 }}>{m.nombre}</td><td>{m.facturas}</td><td style={{ textAlign: 'right', fontWeight: 700 }}>{money(m.total)}</td></tr>
              ))}
            </tbody>
          </table>
        );
      case 'facturas':
        return (rep.detalle?.length ?? 0) === 0 ? <p className="empty">Sin datos.</p> : (
          <table>
            <thead><tr><th># Factura</th><th>Fecha</th><th>Mesa/Cliente</th><th>Forma de pago</th><th>DIAN</th><ThDiscriminadas /></tr></thead>
            <tbody>
              {rep.detalle.map((d) => (
                <tr key={d.numero}>
                  <td style={{ fontWeight: 700 }}>#{d.numero}</td>
                  <td className="mini">{fechaHoraColombia(d.fecha)}</td>
                  <td>{d.ubicacion === 'Directa' ? d.cliente : d.ubicacion}</td>
                  <td>{d.formaPago}</td>
                  <td className="mini">{d.estadoDIAN === 'NO_APLICA' ? 'No electrónica' : (d.estadoDIAN || '—')}</td>
                  <TdDiscriminadas v={d} />
                </tr>
              ))}
              <FilaTotalDiscriminada filas={rep.detalle.map((d) => ({ ...d, facturas: 1 }))} columnasAntes={5} />
            </tbody>
          </table>
        );
      case 'resumen-facturas-notas':
        return cargandoResumen ? <LoadingState label="Cargando resumen…" /> : errorResumen ? <p role="alert">{errorResumen}</p> : (
          <>
            <div style={{ overflowX: 'auto' }}>
              {resumen.length === 0 ? <p className="empty">Sin facturas ni notas en el periodo.</p> : (
                <table>
                  <thead><tr><th>Cajero / fecha</th><th>T.P.V.</th><th style={{ textAlign: 'right' }}>Valor bruto</th><th style={{ textAlign: 'right' }}>Valor descuentos</th><th style={{ textAlign: 'right' }}>Valor impuestos</th><th style={{ textAlign: 'right' }}>Valor neto</th><th>Tipo docto.</th></tr></thead>
                  {agruparResumen(resumen).map((grupo) => (
                    <tbody key={grupo.id}>
                      <tr style={{ fontWeight: 700 }}>
                        <td>{grupo.cajero}</td><td />
                        {CAMPOS_RESUMEN.map((campo) => <td key={campo} style={{ textAlign: 'right' }}>{importeResumen(grupo[campo])}</td>)}
                        <td />
                      </tr>
                      {grupo.filas.map((fila) => (
                        <tr key={JSON.stringify([fila.fecha, fila.cajaId, fila.tipo])}>
                          <td>{fila.fecha}</td><td>{fila.caja}</td>
                          {CAMPOS_RESUMEN.map((campo) => <td key={campo} style={{ textAlign: 'right' }}>{importeResumen(fila[campo])}</td>)}
                          <td>{fila.tipo}</td>
                        </tr>
                      ))}
                    </tbody>
                  ))}
                </table>
              )}
            </div>
            {notasResumen.map((nota) => <p key={nota} className="mini">{nota}</p>)}
          </>
        );
      case 'revision-diaria-pdv':
        return cargandoRevision ? <LoadingState label="Cargando revisión diaria…" /> : errorRevision ? <p role="alert">{errorRevision}</p> : (
          <>
            <div style={{ overflowX: 'auto' }}>
              {revisionFiltrada.length === 0 ? <p className="empty">Sin pagos para los filtros seleccionados.</p> : (
                <table className="tabla-revision">
                  <thead><tr><th>Centro</th><th className="izq">Cajero / medio de pago</th><th>Moneda</th><th>Valor ingresado</th><th>Valor egreso</th><th>Valor neto</th><th>T.P.V. / caja</th><th>Nro documento</th><th>Fecha</th></tr></thead>
                  {agruparRevision(revisionFiltrada).map((cajero) => (
                    <tbody key={cajero.id}>
                      <tr className="fila-cajero">
                        <td /><td className="izq">{cajero.nombre}</td><td /><td>{money(cajero.ingreso)}</td><td>{money(cajero.egreso)}</td><td>{money(cajero.neto)}</td><td /><td /><td />
                      </tr>
                      {cajero.medios.flatMap((medio) => [
                        <tr key={`medio-${medio.id}`} className="fila-medio">
                          <td /><td className="izq">{medio.nombre} ({medio.id})</td><td /><td>{money(medio.ingreso)}</td><td>{money(medio.egreso)}</td><td>{money(medio.neto)}</td><td /><td /><td />
                        </tr>,
                        ...medio.filas.map((fila) => (
                          <tr key={fila.id}>
                            <td>{fila.compania} / {fila.centro}</td><td className="izq detalle">{fila.medio}</td><td>{fila.moneda}</td>
                            <td>{importeResumen(fila.ingreso)}</td><td>{importeResumen(fila.egreso)}</td><td>{money(fila.neto)}</td>
                            <td>{fila.caja}</td><td>{fila.documento}</td><td>{fila.fecha}</td>
                          </tr>
                        )),
                      ])}
                    </tbody>
                  ))}
                </table>
              )}
            </div>
            {notasRevision.map((nota) => <p key={nota} className="mini">{nota}</p>)}
          </>
        );
      case 'documentos-caja':
        return cargandoDocumentos ? <LoadingState label="Cargando documentos de caja…" /> : errorDocumentos ? <p role="alert">{errorDocumentos}</p> : (
          <DocumentosCaja documentos={documentosCaja} />
        );
      case 'movimientos-caja':
        return cargandoMovimientos ? <LoadingState label="Cargando movimientos…" /> : errorMovimientos ? <p role="alert">{errorMovimientos}</p> : (
          <>
            <div style={{ overflowX: 'auto' }}>
              {movimientosFiltrados.length === 0 ? <p className="empty">Sin movimientos para los filtros seleccionados.</p> : (
                <table>
                  <thead><tr>{columnasMovimientos.map((columna) => <th key={columna}>{columna}</th>)}</tr></thead>
                  <tbody>
                    {movimientosFiltrados.map((movimiento) => (
                      <tr key={movimiento.id}>{filaMovimiento(movimiento).map((valor, indice) => (
                        <td key={columnasMovimientos[indice]}>{valor}</td>
                      ))}</tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
            <p className="mini">{notaMovimientos}</p>
          </>
        );
      case 'recogidas-caja': {
        const totales = totalesRecogidas(recogidasFiltradas);
        return cargandoRecogidas ? <LoadingState label="Cargando recogidas…" /> : errorRecogidas ? <p role="alert">{errorRecogidas}</p> : (
          <>
            {recogidasFiltradas.length > 0 && (
              <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', marginBottom: 12 }}>
                <div className="card metric"><div className="metric-label">Recogidas parciales</div><div className="metric-value">{money(totales.parciales)}</div></div>
                <div className="card metric"><div className="metric-label">Recogidas finales (cierres)</div><div className="metric-value">{money(totales.finales)}</div></div>
                <div className="card metric"><div className="metric-label">Total recogido</div><div className="metric-value">{money(totales.parciales + totales.finales)}</div></div>
              </div>
            )}
            <div style={{ overflowX: 'auto' }}>
              {recogidasFiltradas.length === 0 ? <p className="empty">Sin recogidas ni cierres para los filtros seleccionados.</p> : (
                <table>
                  <thead><tr>{columnasRecogidas.map((columna) => <th key={columna}>{columna}</th>)}</tr></thead>
                  <tbody>
                    {recogidasFiltradas.map((fila) => (
                      <tr key={fila.id} style={fila.tipo === 'FINAL' ? { fontWeight: 700 } : undefined}>
                        {filaRecogida(fila).map((valor, indice) => (
                          <td key={columnasRecogidas[indice]} style={indice >= 8 && indice <= 14 ? { textAlign: 'right', whiteSpace: 'nowrap' } : undefined}>{valor}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
            <p className="mini">{notaRecogidas}</p>
          </>
        );
      }
      case 'gastos': {
        const g = rep.gastos || {};
        return (
          <div>
            <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', marginBottom: 16 }}>
              <div className="card metric"><div className="metric-label">Gasto en insumos</div><div className="metric-value">{money(g.totalGasto || 0)}</div></div>
              <div className="card metric"><div className="metric-label">Ventas</div><div className="metric-value">{money(g.totalVenta || 0)}</div></div>
              <div className="card metric"><div className="metric-label">Utilidad bruta</div><div className="metric-value">{money(g.utilidad || 0)}</div></div>
              <div className="card metric"><div className="metric-label">Margen</div><div className="metric-value">{(g.margen || 0).toFixed(1)}%</div></div>
            </div>
            {(g.porProducto?.length ?? 0) === 0 ? <p className="empty">Sin datos.</p> : (
              <table>
                <thead><tr><th>Producto</th><th>Unid.</th><th style={{ textAlign: 'right' }}>Costo unit.</th><th style={{ textAlign: 'right' }}>Costo total</th><th style={{ textAlign: 'right' }}>Venta</th><th style={{ textAlign: 'right' }}>Utilidad</th></tr></thead>
                <tbody>
                  {g.porProducto.map((p) => (
                    <tr key={p.nombre}>
                      <td style={{ fontWeight: 600, textTransform: 'uppercase' }}>{p.nombre}</td>
                      <td>{p.unidades}</td>
                      <td style={{ textAlign: 'right' }}>{money(p.costoUnit)}</td>
                      <td style={{ textAlign: 'right', fontWeight: 700 }}>{money(p.costoTotal)}</td>
                      <td style={{ textAlign: 'right' }}>{money(p.ventaTotal)}</td>
                      <td style={{ textAlign: 'right', fontWeight: 700, color: p.utilidad >= 0 ? 'var(--green)' : 'var(--red)' }}>{money(p.utilidad)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <p className="nota" style={{ marginTop: 10, fontSize: 12, color: 'var(--muted)' }}>
              * El costo se calcula con la receta (insumos) de cada producto. Los productos sin receta cargada aparecen con costo $0.
            </p>
          </div>
        );
      }
      case 'insumos':
        return (rep.gastos?.porInsumo?.length ?? 0) === 0 ? <p className="empty">Sin datos.</p> : (
          <table>
            <thead><tr><th>Insumo</th><th>Unidad</th><th style={{ textAlign: 'right' }}>Cantidad</th><th style={{ textAlign: 'right' }}>Costo total</th><th style={{ textAlign: 'right' }}>Venta</th><th style={{ textAlign: 'right' }}>Ganancia</th><th style={{ textAlign: 'right' }}>% Gan.</th></tr></thead>
            <tbody>
              {rep.gastos.porInsumo.map((i) => {
                const pct = i.ventaTotal > 0 ? (i.utilidad / i.ventaTotal) * 100 : 0;
                return (
                  <tr key={i.nombre}>
                    <td style={{ fontWeight: 600 }}>{i.nombre}</td>
                    <td className="mini">{i.unidad}</td>
                    <td style={{ textAlign: 'right' }}>{i.cantidad}</td>
                    <td style={{ textAlign: 'right' }}>{money(i.costoTotal)}</td>
                    <td style={{ textAlign: 'right' }}>{money(i.ventaTotal)}</td>
                    <td style={{ textAlign: 'right', fontWeight: 700, color: i.utilidad >= 0 ? 'var(--green)' : 'var(--red)' }}>{money(i.utilidad)}</td>
                    <td style={{ textAlign: 'right', fontWeight: 700, color: pct >= 0 ? 'var(--green)' : 'var(--red)' }}>{pct.toFixed(1)}%</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        );
      case 'compras-insumo':
        return (rep.compras?.porInsumo?.length ?? 0) === 0 ? <p className="empty">Sin compras en el periodo.</p> : (
          <table>
            <thead><tr><th>Insumo</th><th style={{ textAlign: 'right' }}>Cantidad comprada</th><th style={{ textAlign: 'right' }}>Costo total</th></tr></thead>
            <tbody>
              {rep.compras.porInsumo.map((i) => (
                <tr key={i.nombre}>
                  <td style={{ fontWeight: 600 }}>{i.nombre}</td>
                  <td style={{ textAlign: 'right' }}>{i.cantidad}</td>
                  <td style={{ textAlign: 'right', fontWeight: 700 }}>{money(i.costo)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        );
      case 'pedidos-mesa':
        return pedidosMesa.length === 0 ? <p className="empty">Sin pedidos en el periodo.</p> : (
          <table>
            <thead><tr><th>Fecha/Hora</th><th>Mesa</th><th>Mesero</th><th>Producto</th><th>Cant.</th><th>Editado</th><th>Qué cambió</th><th>Observaciones</th></tr></thead>
            <tbody>
              {pedidosMesa.map((p) => (
                <tr key={p.consecutivo}>
                  <td className="mini">{fechaHoraColombia(p.fecha)}</td>
                  <td>{p.mesa != null ? `Mesa ${p.mesa}` : '-'}</td>
                  <td>{p.mesera || '-'}</td>
                  <td style={{ textTransform: 'uppercase' }}>{p.producto || '-'}</td>
                  <td style={{ textAlign: 'center' }}>{p.cantidad}</td>
                  <td>{p.editado ? <span className="badge orange">Sí</span> : 'No'}</td>
                  <td className="mini">{p.cambios || ''}</td>
                  <td className="mini">{p.observaciones || ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        );
      case 'historial-pedidos':
        return cargandoHistorial ? <LoadingState label="Cargando historial…" /> : errorHistorial ? <p role="alert">{errorHistorial}</p>
          : historial.length === 0 ? <p className="empty">Sin eventos para los filtros seleccionados.</p> : (
            <div style={{ overflowX: 'auto' }}>
              <table>
                <thead><tr><th>Fecha/Hora</th><th>Pedido</th><th>Mesa</th><th>Factura</th><th>Usuario</th><th>Acción</th><th style={{ textAlign: 'right' }} title="Suma de los productos que tenía el pedido en ese momento">Valor prefactura</th><th>Motivo</th><th>Cambios</th><th title="Estado actual del pedido">Estado</th></tr></thead>
                <tbody>
                  {historial.map((evento) => (
                    <tr key={evento.id}>
                      <td className="mini">{fechaHoraColombia(evento.fecha)}</td>
                      <td>#{evento.pedidoId}</td>
                      <td>{evento.despues?.mesaNumero ?? evento.antes?.mesaNumero ?? evento.despues?.mesaId ?? '-'}</td>
                      <td style={{ fontWeight: 700, whiteSpace: 'nowrap' }}>
                        {evento.facturas?.length ? evento.facturas.map((factura) => <div key={factura.id}>{numeroOficialFactura(factura)}</div>) : '-'}
                      </td>
                      <td><strong>{evento.usuarioNombre}</strong><div className="mini">{evento.usuarioCuenta}</div></td>
                      <td>{ACCIONES_HISTORIAL[evento.accion] || evento.accion}</td>
                      <td style={{ textAlign: 'right', fontWeight: 700, whiteSpace: 'nowrap' }}>{valorPrefactura(evento) == null ? '-' : money(valorPrefactura(evento))}</td>
                      <td style={{ overflowWrap: 'anywhere', minWidth: 140 }}>{evento.motivo || '-'}</td>
                      <td style={{ minWidth: 180 }}>
                        <details>
                          <summary style={{ cursor: 'pointer' }}>Ver cambios</summary>
                          {evento.detalle && <p style={{ overflowWrap: 'anywhere' }}>{evento.detalle}</p>}
                          <h4>Antes</h4><EstadoHistorialPedido estado={evento.antes} />
                          <h4>Después</h4><EstadoHistorialPedido estado={evento.despues} />
                        </details>
                      </td>
                      <td><span className={`badge ${evento.estado === 'CANCELADO' ? 'red' : evento.estado === 'FACTURADO' ? 'green' : evento.estado === 'DESPACHADO' || evento.estado === 'CORTESIA' ? 'blue' : 'orange'}`}>
                        {ESTADOS_HISTORIAL[evento.estado] || 'Pendiente'}
                      </span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
      case 'cocina':
        return cocina.length === 0 ? <p className="empty">Sin preparaciones en el periodo.</p> : (
          <table>
            <thead><tr><th>Hora listo</th><th>Mesa</th><th>Productos</th><th>Cocinero</th><th>Listo</th></tr></thead>
            <tbody>
              {cocina.map((c) => (
                <tr key={c.consecutivo}>
                  <td className="mini">{c.fechaListo ? fechaHoraColombia(c.fechaListo) : '—'}</td>
                  <td>{c.mesa != null ? `Mesa ${c.mesa}` : '-'}</td>
                  <td>{c.productos}</td>
                  <td>{c.cocinero || '-'}</td>
                  <td>{c.listo ? <span className="badge green">Sí</span> : <span className="badge red">No</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        );
      case 'prefacturas': {
        if (prefacturas.length === 0) return <p className="empty">Sin prefacturas impresas en el periodo.</p>;
        const estadoPedido = (p) => (p.estadoPedido === 'FACTURADO'
          ? <span className="badge green">Facturado {p.facturas.join(', ')}</span>
          : p.estadoPedido === 'CANCELADO' ? <span className="badge red">Cancelado</span>
            : p.estadoPedido === 'ABIERTO' ? <span className="badge orange">Abierto</span>
              : <span className="badge gray">{p.estadoPedido}</span>);
        return (
          <>
            <p className="mini" style={{ marginTop: 0 }}>
              {prefacturas.length} prefactura(s) · {money(prefacturas.reduce((s, p) => s + p.total, 0))} en total.
              Las reimpresiones de un mismo pedido aparecen marcadas para revisarlas.
            </p>
            <table>
              <thead><tr><th>N°</th><th>Fecha</th><th>Pedido</th><th>Mesera</th><th>Imprimió</th><th>Productos</th><th style={{ textAlign: 'right' }}>Total</th><th>Pedido terminó</th></tr></thead>
              <tbody>
                {prefacturas.map((p) => (
                  <tr key={p.consecutivo}>
                    <td style={{ fontWeight: 700 }}>{p.consecutivo}</td>
                    <td className="mini" style={{ whiteSpace: 'nowrap' }}>{fechaHoraColombia(p.fecha)}</td>
                    <td>
                      #{p.pedidoId} · {p.mesaNumero != null ? `Mesa ${p.mesaNumero}` : p.tipoPedido}
                      {p.impresionesPedido > 1 && <div><span className="badge orange" title="La pre-cuenta de este pedido se imprimió varias veces">Impresa {p.impresionesPedido} veces</span></div>}
                    </td>
                    <td>{p.meseraNombre || '—'}</td>
                    <td>{p.usuarioNombre || '—'}<div className="mini">{p.origen === 'MESERA' ? 'Mesera' : 'Caja'}</div></td>
                    <td className="mini">{p.productos}</td>
                    <td style={{ textAlign: 'right', fontWeight: 700 }}>
                      {money(p.total)}
                      {p.descuento > 0 && <div className="mini">Desc. −{money(p.descuento)}</div>}
                      {p.propina > 0 && <div className="mini">Propina {money(p.propina)}</div>}
                    </td>
                    <td>{estadoPedido(p)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        );
      }
      default: return null;
    }
  };

  return (
    <div>
      <h1>Reportes de ventas</h1>
      <p className="subtitle">Selecciona un reporte en el menú lateral para verlo.</p>

      <div className="reportes-layout">
        {/* Reporte seleccionado */}
        <div className="card" style={{ minWidth: 0 }}>
          <div className="row between" style={{ flexWrap: 'wrap', gap: 10 }}>
            <h3 style={{ margin: 0 }}>{actual?.nombre}</h3>
            <div className="row" style={{ gap: 8, alignItems: 'flex-end', flexWrap: 'wrap', maxWidth: '100%' }}>
              <form className="row" style={{ gap: 6, alignItems: 'flex-end' }} onSubmit={buscarFactura}>
                <div className="field" style={{ margin: 0 }}>
                  <label htmlFor="reporte-buscar-factura">Buscar factura</label>
                  <input id="reporte-buscar-factura" type="search" value={numeroBuscado} placeholder="Ej: RM1C-452 o 452"
                    onChange={(e) => setNumeroBuscado(e.target.value)} style={{ width: 170 }} />
                </div>
                <button className="btn btn-sm" type="submit" disabled={buscandoFactura || !numeroBuscado.trim()} title="Ver la factura">
                  {buscandoFactura ? 'Buscando…' : '👁 Ver'}
                </button>
              </form>
              {usaAgrupacion && (
                <div className="field" style={{ margin: 0 }}>
                  <label htmlFor="reporte-agrupar" title="Fecha DIAN: solo facturas aceptadas, en el día en que la DIAN las validó (cuadra con el archivo de la DIAN)">Agrupar por</label>
                  <select id="reporte-agrupar" value={agruparPor} onChange={(e) => setAgruparPor(e.target.value)}>
                    <option value="venta">Fecha de venta</option>
                    <option value="dian">Fecha DIAN</option>
                  </select>
                </div>
              )}
              <div className="field" style={{ margin: 0 }}>
                <label htmlFor="reporte-desde">Desde</label>
                <input id="reporte-desde" type="date" value={desde} max={hasta || undefined} onChange={(e) => setDesde(e.target.value)} />
              </div>
              <div className="field" style={{ margin: 0 }}>
                <label htmlFor="reporte-hasta">Hasta</label>
                <input id="reporte-hasta" type="date" value={hasta} min={desde || undefined} onChange={(e) => setHasta(e.target.value)} />
              </div>
              {sel === 'revision-diaria-pdv' && (
                <>
                  <div className="field" style={{ margin: 0 }}>
                    <label htmlFor="revision-centro">Centro de operación</label>
                    <select id="revision-centro" value={centroRevision} onChange={(e) => setCentroRevision(e.target.value)}>
                      <option value="">Todos</option>
                      {centrosRevision.map(([id, nombre]) => <option key={id} value={id}>{nombre}</option>)}
                    </select>
                  </div>
                  <div className="field" style={{ margin: 0 }}>
                    <label htmlFor="revision-caja">T.P.V. / caja</label>
                    <select id="revision-caja" value={cajaRevision} onChange={(e) => setCajaRevision(e.target.value)}>
                      <option value="">Todas</option>
                      {cajasRevision.map(([id, nombre]) => <option key={id} value={id}>{nombre}</option>)}
                    </select>
                  </div>
                </>
              )}
              {sel === 'movimientos-caja' && (
                <>
                  <div className="field" style={{ margin: 0 }}>
                    <label htmlFor="movimiento-cajero">Cajero</label>
                    <select id="movimiento-cajero" value={cajeroMovimiento} onChange={(e) => setCajeroMovimiento(e.target.value)}>
                      <option value="">Todos</option>
                      {cajerosMovimientos.map(([id, nombre]) => <option key={id} value={id}>{nombre}</option>)}
                    </select>
                  </div>
                  <div className="field" style={{ margin: 0 }}>
                    <label htmlFor="movimiento-caja">Caja</label>
                    <select id="movimiento-caja" value={cajaMovimiento} onChange={(e) => setCajaMovimiento(e.target.value)}>
                      <option value="">Todas</option>
                      {cajasMovimientos.map(([id, nombre]) => <option key={id} value={id}>{nombre}</option>)}
                    </select>
                  </div>
                  <div className="field" style={{ margin: 0 }}>
                    <label htmlFor="movimiento-tipo">Tipo</label>
                    <select id="movimiento-tipo" value={tipoMovimiento} onChange={(e) => setTipoMovimiento(e.target.value)}>
                      <option value="">Todos</option><option value="INGRESO">Ingreso</option><option value="EGRESO">Egreso</option><option value="RECOGIDA">Recogida</option>
                    </select>
                  </div>
                </>
              )}
              {sel === 'recogidas-caja' && (
                <>
                  <div className="field" style={{ margin: 0 }}>
                    <label htmlFor="recogida-cajero">Cajero</label>
                    <select id="recogida-cajero" value={cajeroRecogida} onChange={(e) => setCajeroRecogida(e.target.value)}>
                      <option value="">Todos</option>
                      {cajerosRecogidas.map(([id, nombre]) => <option key={id} value={id}>{nombre}</option>)}
                    </select>
                  </div>
                  <div className="field" style={{ margin: 0 }}>
                    <label htmlFor="recogida-caja">Caja</label>
                    <select id="recogida-caja" value={cajaRecogida} onChange={(e) => setCajaRecogida(e.target.value)}>
                      <option value="">Todas</option>
                      {cajasRecogidas.map(([id, nombre]) => <option key={id} value={id}>{nombre}</option>)}
                    </select>
                  </div>
                  <div className="field" style={{ margin: 0 }}>
                    <label htmlFor="recogida-tipo">Tipo</label>
                    <select id="recogida-tipo" value={tipoRecogida} onChange={(e) => setTipoRecogida(e.target.value)}>
                      <option value="">Todas</option><option value="PARCIAL">Parcial</option><option value="FINAL">Final (cierre)</option>
                    </select>
                  </div>
                </>
              )}
              {sel === 'historial-pedidos' && (
                <div className="field" style={{ margin: 0, flex: '1 1 180px', minWidth: 0 }}>
                  <label htmlFor="historial-motivo">Motivo</label>
                  <input id="historial-motivo" type="search" maxLength={1000} value={motivo} placeholder="Buscar motivo…" onChange={(e) => setMotivo(e.target.value)} />
                </div>
              )}
              <button className="btn btn-primary btn-sm" onClick={cargar}>Consultar</button>
              {(desde !== hoy || hasta !== hoy || (sel === 'historial-pedidos' && motivo)) && (
                <button className="btn btn-sm" onClick={limpiar}>Hoy</button>
              )}
              <button className="btn-export btn-export-xls" title="Exportar a Excel" onClick={exportarExcel}>
                <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden><path fill="currentColor" d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8l-6-6Zm-1 7V3.5L18.5 9H13Z"/><path fill="#fff" d="m8.5 12 1.6 2.4L11.7 12h1.6l-2.4 3.4 2.5 3.6h-1.7l-1.7-2.6-1.7 2.6H6.6l2.5-3.6L6.8 12h1.7Z"/></svg>
                Excel
              </button>
              <button className="btn-export btn-export-pdf" title="Exportar a PDF" onClick={exportarPDF}>
                <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden><path fill="currentColor" d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8l-6-6Zm-1 7V3.5L18.5 9H13Z"/><text x="12" y="18" font-size="7" font-weight="700" text-anchor="middle" fill="#fff">PDF</text></svg>
                PDF
              </button>
            </div>
          </div>
          <div className="crud-table-scroll crud-table-scroll--vertical" style={{ marginTop: 14 }} role="region" aria-label={actual?.nombre} tabIndex={0}>{contenido()}</div>
        </div>
      </div>

      {coincidencias && (
        <Modal title={`Facturas con el número ${numeroBuscado.trim()}`} onClose={() => setCoincidencias(null)} size="md">
          <table>
            <thead><tr><th>Factura</th><th>Fecha</th><th>Cliente</th><th style={{ textAlign: 'right' }}>Total</th><th /></tr></thead>
            <tbody>
              {coincidencias.map((f) => (
                <tr key={f.id}>
                  <td>
                    <div style={{ fontWeight: 700 }}>{numeroOficialFactura(f)}</div>
                    {numeroInternoDistinto(f) && <div className="mini">POS: {numeroInternoDistinto(f)}</div>}
                  </td>
                  <td className="mini">{fechaHoraColombia(f.createdAt)}</td>
                  <td>{String(f.cliente?.nombre || f.nombreCliente || 'CONSUMIDOR FINAL').toUpperCase()}</td>
                  <td style={{ textAlign: 'right', fontWeight: 700 }}>{money((Number(f.total) || 0) + (Number(f.propina) || 0))}</td>
                  <td><Button size="sm" onClick={() => verFactura(f)}>👁 Ver</Button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </Modal>
      )}

      {vistaFactura && (
        <Modal
          title={vistaFactura.titulo}
          onClose={() => setVistaFactura(null)}
          size="md"
          footer={(
            <>
              <Button variant="secondary" onClick={() => setVistaFactura(null)}>Cerrar</Button>
              <Button variant="primary" disabled={!vistaFactura.html} onClick={() => escribirEImprimir(abrirVentanaVacia(), vistaFactura.html)}>🖨️ Imprimir</Button>
            </>
          )}
        >
          {vistaFactura.html
            ? <iframe title={vistaFactura.titulo} srcDoc={vistaFactura.html} style={{ width: '100%', height: '65vh', border: '1px solid var(--border)', borderRadius: 8, background: '#fff' }} />
            : <LoadingState label="Cargando factura…" />}
        </Modal>
      )}
    </div>
  );
}
