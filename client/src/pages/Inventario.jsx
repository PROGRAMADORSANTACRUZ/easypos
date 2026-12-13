import { useEffect, useState } from 'react';
import ExcelJS from 'exceljs';
import { api, money } from '../api.js';
import { abrirVentanaVacia, escribirEImprimir } from '../print.js';
import { Icon } from '../icons.jsx';
import { useAuth, useToast } from '../App.jsx';
import SolicitudCompra from '../components/SolicitudCompra.jsx';
import { PageHeader, Modal, Button, EmptyState } from '../components/ui/index.jsx';
import { MARCA } from '../marca.js';

const vacio = { codigo: '', nombre: '', unidad: 'U', stock: 0, stockMinimo: 0, costo: 0 };

// Columnas y filas del inventario para exportar
function datosInventario(items) {
  return {
    columnas: ['Insumo', 'Unidad', 'Stock', 'Stock mínimo', 'Estado', 'Costo unit.', 'Valor total'],
    filas: (items || []).map((i) => [
      i.nombre,
      i.unidad,
      String(i.stock),
      String(i.stockMinimo),
      i.stock <= i.stockMinimo ? 'BAJO' : 'OK',
      money(i.costo),
      money(i.stock * i.costo),
    ]),
  };
}

async function exportarExcel(items, notify) {
  const { columnas, filas } = datosInventario(items);
  if (!filas.length) return notify('No hay insumos para exportar', 'err');
  const ultima = columnas.length - 1;

  const wb = new ExcelJS.Workbook();
  wb.creator = MARCA.nombre;
  wb.created = new Date();
  const ws = wb.addWorksheet('Inventario actual', { views: [{ state: 'frozen', ySplit: 5 }] });

  const nCols = columnas.length;
  const lastCol = String.fromCharCode(64 + nCols);

  ws.mergeCells(`A1:${lastCol}1`);
  const cMarca = ws.getCell('A1');
  cMarca.value = MARCA.nombreMayusculas;
  cMarca.font = { name: 'Calibri', size: 20, bold: true, color: { argb: 'FFE13626' } };
  cMarca.alignment = { vertical: 'middle' };
  ws.getRow(1).height = 28;

  ws.mergeCells(`A2:${lastCol}2`);
  const cTit = ws.getCell('A2');
  cTit.value = 'Inventario actual';
  cTit.font = { size: 14, bold: true, color: { argb: 'FF111827' } };

  ws.mergeCells(`A3:${lastCol}3`);
  const cSub = ws.getCell('A3');
  cSub.value = `Generado: ${new Date().toLocaleString('es-CO')}`;
  cSub.font = { size: 10, italic: true, color: { argb: 'FF6B7280' } };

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

  filas.forEach((f, r) => {
    const fila = ws.getRow(filaEncabezado + 1 + r);
    const bg = r % 2 === 0 ? 'FFFFFFFF' : 'FFFFF4EC';
    f.forEach((valor, i) => {
      const celda = fila.getCell(i + 1);
      celda.value = valor;
      celda.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bg } };
      celda.alignment = { horizontal: i === ultima ? 'right' : 'left' };
      const esBajo = f[4] === 'BAJO';
      celda.font = i === ultima
        ? { bold: true, color: { argb: 'FFB45309' } }
        : i === 4
          ? { bold: true, color: { argb: esBajo ? 'FFDC2626' : 'FF16A34A' } }
          : { color: { argb: 'FF1F2937' } };
      celda.border = {
        bottom: { style: 'thin', color: { argb: 'FFF1D3BD' } },
        left: { style: 'thin', color: { argb: 'FFF1D3BD' } },
        right: { style: 'thin', color: { argb: 'FFF1D3BD' } },
      };
    });
  });

  columnas.forEach((col, i) => {
    let max = String(col).length;
    filas.forEach((f) => { max = Math.max(max, String(f[i] ?? '').length); });
    ws.getColumn(i + 1).width = Math.min(Math.max(max + 4, 12), 40);
  });

  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'Inventario actual.xlsx';
  a.click();
  URL.revokeObjectURL(url);
}

function exportarPDF(items, notify) {
  const { columnas, filas } = datosInventario(items);
  if (!filas.length) return notify('No hay insumos para exportar', 'err');
  const ultima = columnas.length - 1;
  const th = columnas.map((c, i) => `<th class="${i === ultima ? 'r' : ''}">${c}</th>`).join('');
  const tr = filas
    .map((f) => `<tr>${f.map((c, i) => `<td class="${i === ultima ? 'r' : ''} ${i === 4 ? (c === 'BAJO' ? 'bajo' : 'ok') : ''}">${String(c).replace(/</g, '&lt;')}</td>`).join('')}</tr>`)
    .join('');
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Inventario actual</title>
  <style>
    @page { size: A4; margin: 16mm; }
    body { font-family: 'Segoe UI', Arial, sans-serif; color: #111; }
    .head { border-bottom: 3px solid #E13626; padding-bottom: 8px; margin-bottom: 16px; }
    .marca { font-size: 22px; font-weight: 900; color: #E13626; letter-spacing: 1px; }
    .marca-logo { height: 30px; display: block; margin-bottom: 4px; }
    h1 { font-size: 18px; margin: 4px 0 2px; }
    .sub { color: #555; font-size: 12px; }
    table { width: 100%; border-collapse: collapse; margin-top: 10px; font-size: 13px; }
    th { background: #E13626; color: #fff; text-align: left; padding: 8px 10px; font-size: 12px; text-transform: uppercase; letter-spacing: .4px; }
    th.r { text-align: right; }
    td { padding: 7px 10px; border-bottom: 1px solid #e5e7eb; }
    tr:nth-child(even) td { background: #f8fafc; }
    .r { text-align: right; }
    .bajo { color: #dc2626; font-weight: 700; }
    .ok { color: #16a34a; font-weight: 700; }
    .pie { margin-top: 18px; color: #888; font-size: 11px; text-align: center; }
  </style></head><body>
    <div class="head">
      <img class="marca-logo" src="${window.location.origin}/logo-oscuro.png" alt="${MARCA.nombre}">
      <h1>Inventario actual</h1>
      <div class="sub">Generado: ${new Date().toLocaleString('es-CO')}</div>
    </div>
    <table><thead><tr>${th}</tr></thead><tbody>${tr}</tbody></table>
    <div class="pie">${MARCA.nombre} ? · Reporte de inventario</div>
  </body></html>`;
  const win = abrirVentanaVacia(900, 700);
  if (!win) return notify('Permite las ventanas emergentes para exportar', 'err');
  escribirEImprimir(win, html);
}

export default function Inventario() {
  const [items, setItems] = useState([]);
  const [busqueda, setBusqueda] = useState('');
  const [form, setForm] = useState(vacio);
  const [editId, setEditId] = useState(null);
  const [detalleSiesa, setDetalleSiesa] = useState(null);
  const [editCosto, setEditCosto] = useState(null); // id del insumo con costo en edicion
  const [costoVal, setCostoVal] = useState('');
  const [modalAbierto, setModalAbierto] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const [actualizandoSiesa, setActualizandoSiesa] = useState(false);
  const [solicitudAbierta, setSolicitudAbierta] = useState(false);
  const { user } = useAuth();
  const puedeSolicitar = ['solicitudes_compra.crear', 'solicitudes_compra.ver'].some((p) => (user?.permisos || []).includes(p));
  const notify = useToast();

  const cargar = async () => {
    try {
      setItems(await api.get('/inventario'));
    } catch (e) {
      notify(e.message, 'err');
    }
  };
  useEffect(() => { cargar(); }, []);

  const guardar = async (e) => {
    e.preventDefault();
    try {
      setGuardando(true);
      if (editId == null) {
        await api.post('/inventario', form);
        notify('Insumo creado');
      } else {
        await api.put(`/inventario/${editId}`, form);
        notify('Insumo actualizado');
      }
      setForm(vacio);
      setEditId(null);
      setModalAbierto(false);
      cargar();
    } catch (err) {
      notify(err.message, 'err');
    } finally {
      setGuardando(false);
    }
  };
  const abrirNuevo = () => { setEditId(null); setForm(vacio); setModalAbierto(true); };
  const abrirEditar = (item) => {
    setEditId(item.id);
    setForm({
      codigo: item.codigo || '',
      nombre: item.nombre || '',
      unidad: item.unidad || 'U',
      stock: item.stock ?? 0,
      stockMinimo: item.stockMinimo ?? 0,
      costo: item.costo ?? 0,
    });
    setModalAbierto(true);
  };

  const ajustar = async (item, cantidad) => {
    try {
      await api.post(`/inventario/${item.id}/ajuste`, { cantidad });
      cargar();
    } catch (err) {
      notify(err.message, 'err');
    }
  };

  const actualizarDesdeSiesa = async () => {
    const referencias = items.filter((item) => item.codigo).length;
    if (!referencias) return notify('No hay referencias para actualizar desde Siesa', 'err');
    if (!confirm(`Se consultarán hasta ${referencias} referencias ya registradas. No se crearán artículos nuevos ni se cambiarán existencias, costos o precios. ¿Continuar?`)) return;
    try {
      setActualizandoSiesa(true);
      const resultado = await api.put('/inventario/siesa/actualizar', {});
      notify(`Siesa: ${resultado.productosActualizados} productos y ${resultado.inventarioActualizados} insumos actualizados. Coincidencias: ${resultado.consultados}/${resultado.referenciasLocales}.`);
      await cargar();
    } catch (err) {
      notify(err.message, 'err');
    } finally {
      setActualizandoSiesa(false);
    }
  };

  const abrirCosto = (item) => { setEditCosto(item.id); setCostoVal(String(item.costo)); };

  const guardarCosto = async (item) => {
    setEditCosto(null);
    if (Number(costoVal) === item.costo) return;
    try {
      await api.put(`/inventario/${item.id}`, { costo: Number(costoVal) });
      notify('Costo actualizado');
      cargar();
    } catch (err) {
      notify(err.message, 'err');
    }
  };

  const eliminar = async (item) => {
    if (!confirm(`¿Eliminar "${item.nombre}"?`)) return;
    try {
      await api.del(`/inventario/${item.id}`);
      notify('Insumo eliminado');
      cargar();
    } catch (err) {
      notify(err.message, 'err');
    }
  };

  const termino = busqueda.trim().toLowerCase();
  const itemsFiltrados = termino
    ? items.filter((item) => [item.codigo, item.nombre].some((valor) => String(valor || '').toLowerCase().includes(termino)))
    : items;

  return (
    <div>
      <PageHeader
        title="Inventario"
        subtitle="Insumos que consumen los productos (kits). El stock baja al facturar."
        actions={(
          <>
            {puedeSolicitar && (
              <Button variant="secondary" icon="compras" onClick={() => setSolicitudAbierta(true)}>
                Solicitud de compra
              </Button>
            )}
            {MARCA.siesa && <Button variant="secondary" icon="reload" onClick={actualizarDesdeSiesa} loading={actualizandoSiesa}>
              Actualizar Siesa
            </Button>}
            <button className="btn-export btn-export-xls" title="Exportar inventario a Excel" onClick={() => exportarExcel(items, notify)}>
              <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden><path fill="currentColor" d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8l-6-6Zm-1 7V3.5L18.5 9H13Z"/><path fill="#fff" d="m8.5 12 1.6 2.4L11.7 12h1.6l-2.4 3.4 2.5 3.6h-1.7l-1.7-2.6-1.7 2.6H6.6l2.5-3.6L6.8 12h1.7Z"/></svg>
              Excel
            </button>
            <button className="btn-export btn-export-pdf" title="Exportar inventario a PDF" onClick={() => exportarPDF(items, notify)}>
              <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden><path fill="currentColor" d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8l-6-6Zm-1 7V3.5L18.5 9H13Z"/><text x="12" y="18" font-size="7" font-weight="700" text-anchor="middle" fill="#fff">PDF</text></svg>
              PDF
            </button>
            <Button variant="primary" icon="add" onClick={abrirNuevo} title="Nuevo insumo" />
          </>
        )}
      />

      <div style={{ maxWidth: 450, marginBottom: 10 }}>
        <input value={busqueda} onChange={(event) => setBusqueda(event.target.value)} placeholder="Buscar por referencia o nombre..." />
      </div>

      <div className="card">
        {items.length === 0 ? (
          <EmptyState
            icon="inventario"
            title="Sin insumos"
            description="Crea tu primer insumo con el botón “+” de arriba."
          />
        ) : itemsFiltrados.length === 0 ? (
          <EmptyState icon="inventario" title="Sin resultados" description="Ningún insumo coincide con la búsqueda." />
        ) : (
          <div className="inventario-tabla-scroll">
          <table>
            <thead>
              <tr><th>Referencia</th><th>Desc. Item</th><th>U.M.</th><th>Existencia</th><th>Costo</th><th>Ajuste</th><th></th></tr>
            </thead>
            <tbody>
              {itemsFiltrados.map((it) => {
                const bajo = it.stock <= it.stockMinimo;
                return (
                  <tr key={it.id}>
                    <td className="mini">{it.codigo || '—'}</td>
                    <td>
                      <div style={{ fontWeight: 600 }}>{it.nombre}</div>
                      <div className="mini">mín. {it.stockMinimo}</div>
                    </td>
                    <td className="mini">{it.unidad}</td>
                    <td>
                      <span className={`badge ${bajo ? 'red' : 'green'}`}>{it.stock}</span>
                    </td>
                    <td>
                      {editCosto === it.id ? (
                        <input
                          type="number"
                          autoFocus
                          style={{ width: 90 }}
                          value={costoVal}
                          onChange={(e) => setCostoVal(e.target.value)}
                          onBlur={() => guardarCosto(it)}
                          onKeyDown={(e) => e.key === 'Enter' && guardarCosto(it)}
                        />
                      ) : (
                        <button className="btn btn-sm" title="Editar costo" onClick={() => abrirCosto(it)}>
                          {money(it.costo)} <Icon name="edit" size={14} />
                        </button>
                      )}
                    </td>
                    <td>
                      <div className="row">
                        <button className="btn btn-sm" onClick={() => ajustar(it, -1)}>−</button>
                        <button className="btn btn-sm" onClick={() => ajustar(it, 1)}>+</button>
                        <button className="btn btn-sm" onClick={() => ajustar(it, 10)}>+10</button>
                      </div>
                    </td>
                    <td>
                      <div className="row" style={{ gap: 6, flexWrap: 'nowrap' }}>
                        <button className="btn btn-sm" title="Editar insumo" onClick={() => abrirEditar(it)}><Icon name="edit" size={16} /></button>
                        {it.siesaId && <button className="btn btn-sm" title="Ver datos Siesa" onClick={() => setDetalleSiesa(it)}>Siesa</button>}
                        <button className="btn btn-red btn-sm" title="Eliminar" onClick={() => eliminar(it)}><Icon name="delete" size={16} /></button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          </div>
        )}
      </div>

      {detalleSiesa && (
        <Modal
          title={`Datos de Siesa · ${detalleSiesa.codigo || detalleSiesa.nombre}`}
          onClose={() => setDetalleSiesa(null)}
          footer={<Button variant="primary" onClick={() => setDetalleSiesa(null)}>Cerrar</Button>}
        >
          <div className="grid form-4col" style={{ gap: 10 }}>
            <div><small>Compañía</small><div>{detalleSiesa.siesaIdCia || '—'}</div></div>
            <div><small>ID Siesa</small><div>{detalleSiesa.siesaId || '—'}</div></div>
            <div><small>Row ID</small><div>{detalleSiesa.siesaRowid || '—'}</div></div>
            <div><small>Descripción</small><div>{detalleSiesa.siesaDescripcion || '—'}</div></div>
            <div><small>Descripción corta</small><div>{detalleSiesa.siesaDescripcionCorta || '—'}</div></div>
            <div><small>Grupo impositivo</small><div>{detalleSiesa.siesaIdGrupoImpositivo || '—'}</div></div>
            <div><small>Tipo inventario</small><div>{detalleSiesa.siesaIdTipoInv || '—'}</div></div>
            <div><small>Unidad inventario</small><div>{detalleSiesa.siesaIdUnidadInventario || '—'}</div></div>
            <div><small>Unidad orden</small><div>{detalleSiesa.siesaIdUnidadOrden || '—'}</div></div>
            <div><small>Segmento costo</small><div>{detalleSiesa.siesaIdSegmentoCosto || '—'}</div></div>
            <div><small>Usuario actualización</small><div>{detalleSiesa.siesaUsuarioActualizacion || '—'}</div></div>
            <div><small>Tipo de ítem</small><div>{detalleSiesa.siesaIndTipoItem ?? '—'}</div></div>
            <div><small>Compra</small><div>{detalleSiesa.siesaIndCompra ?? '—'}</div></div>
            <div><small>Venta</small><div>{detalleSiesa.siesaIndVenta ?? '—'}</div></div>
            <div><small>Manufactura</small><div>{detalleSiesa.siesaIndManufactura ?? '—'}</div></div>
          </div>
        </Modal>
      )}

      {modalAbierto && (
        <Modal
          title={editId == null ? 'Nuevo insumo' : 'Editar insumo'}
          onClose={() => { setModalAbierto(false); setEditId(null); }}
          size="md"
          footer={(
            <>
              <Button variant="secondary" onClick={() => { setModalAbierto(false); setEditId(null); }}>Cancelar</Button>
              <Button variant="primary" type="submit" form="inv-form" loading={guardando}>{editId == null ? 'Crear insumo' : 'Guardar cambios'}</Button>
            </>
          )}
        >
          <form id="inv-form" onSubmit={guardar}>
            <div className="field">
              <label>Referencia</label>
              <input value={form.codigo} onChange={(e) => setForm({ ...form, codigo: e.target.value })} placeholder="Código / referencia" />
            </div>
            <div className="field">
              <label>Desc. Item *</label>
              <input value={form.nombre} onChange={(e) => setForm({ ...form, nombre: e.target.value.toUpperCase() })} required />
            </div>
            <div className="field">
              <label>U.M.</label>
              <input value={form.unidad} onChange={(e) => setForm({ ...form, unidad: e.target.value.toUpperCase() })} placeholder="unidad, gramo, ml..." />
            </div>
            <div className="field">
              <label>Existencia</label>
              <input type="number" value={form.stock} onChange={(e) => setForm({ ...form, stock: e.target.value })} />
            </div>
            <div className="field">
              <label>Costo</label>
              <input type="number" value={form.costo} onChange={(e) => setForm({ ...form, costo: e.target.value })} />
            </div>
            <div className="field">
              <label>Stock mínimo</label>
              <input type="number" value={form.stockMinimo} onChange={(e) => setForm({ ...form, stockMinimo: e.target.value })} />
            </div>
          </form>
        </Modal>
      )}
      {solicitudAbierta && <SolicitudCompra insumos={items} onClose={() => setSolicitudAbierta(false)} />}
    </div>
  );
}
