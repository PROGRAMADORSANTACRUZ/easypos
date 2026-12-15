// Corrige los medios de pago de una factura emitida (caja abierta, autorizacion de supervisor y motivo).
import { useState } from 'react';
import { api, money } from '../api.js';
import { Icon } from '../icons.jsx';
import { useToast } from '../App.jsx';
import { Button, Modal } from './ui/index.jsx';

export default function CorregirPagosModal({ factura, medios = [], electronica = true, onClose, onCorregida }) {
  const notify = useToast();
  const total = Math.round(((factura.total || 0) + (factura.propina || 0)) * 100) / 100;
  const [pagos, setPagos] = useState([{ formaPago: '', monto: '' }]);
  const [supervisor, setSupervisor] = useState({ usuario: '', password: '' });
  const [motivo, setMotivo] = useState('');
  const [guardando, setGuardando] = useState(false);

  const suma = Math.round(pagos.reduce((s, p) => s + (Number(p.monto) || 0), 0) * 100) / 100;
  const pendiente = Math.round((total - suma) * 100) / 100;
  const cambiar = (indice, campo, valor) => setPagos((ps) => ps.map((p, i) => (i === indice ? { ...p, [campo]: valor } : p)));
  const valido = pagos.length > 0 && pagos.every((p) => p.formaPago && Number(p.monto) > 0) && pendiente === 0
    && supervisor.usuario.trim() && supervisor.password && motivo.trim().length >= 5;

  const guardar = async () => {
    setGuardando(true);
    try {
      const resultado = await api.put(`/facturas/${factura.id}/pagos${electronica ? '' : '?electronica=false'}`, {
        pagos: pagos.map((p) => ({ formaPago: p.formaPago, monto: Number(p.monto) })),
        supervisor,
        motivo: motivo.trim(),
      });
      notify(`Medios de pago corregidos: ${resultado.metodoPago}`);
      onCorregida?.(resultado);
    } catch (e) {
      notify(e.message, 'err');
    } finally {
      setGuardando(false);
    }
  };

  return (
    <Modal
      title={`Corregir medios de pago · ${factura.prefijo ? `${factura.prefijo}-` : ''}${factura.numeroFactura || ''}`}
      subtitle={`Total a cubrir (con propina): ${money(total)} · actual: ${factura.metodoPago || '—'}`}
      onClose={onClose}
      footer={(
        <>
          <Button variant="secondary" onClick={onClose}>Cancelar</Button>
          <Button variant="primary" onClick={guardar} loading={guardando} disabled={!valido}>Guardar corrección</Button>
        </>
      )}
    >
      <div className="mini" style={{ marginBottom: 8 }}>Registra cómo pagó realmente el cliente. Si dos personas pagaron con el mismo medio, puedes poner dos líneas: se suman.</div>
      {pagos.map((p, i) => (
        <div key={i} className="row" style={{ gap: 8, marginBottom: 6 }}>
          <select value={p.formaPago} onChange={(e) => cambiar(i, 'formaPago', e.target.value)} style={{ flex: 1 }} aria-label={`Medio ${i + 1}`}>
            <option value="">Seleccione el medio…</option>
            {medios.map((m) => <option key={m.codigo} value={m.codigo}>{m.nombre}</option>)}
          </select>
          <input type="number" min="0" step="0.01" className="sin-flechas" style={{ width: 140, textAlign: 'right' }} placeholder="Valor"
            value={p.monto} onChange={(e) => cambiar(i, 'monto', e.target.value)} aria-label={`Valor ${i + 1}`} />
          <button type="button" className="btn btn-sm" title="Quitar" disabled={pagos.length === 1} onClick={() => setPagos((ps) => ps.filter((_, j) => j !== i))}>
            <Icon name="delete" size={15} />
          </button>
        </div>
      ))}
      <div className="row between" style={{ margin: '6px 0 12px' }}>
        <button type="button" className="btn btn-sm" onClick={() => setPagos((ps) => [...ps, { formaPago: '', monto: pendiente > 0 ? String(pendiente) : '' }])}>
          <Icon name="add" size={14} /> Agregar medio
        </button>
        <span className="mini" style={{ color: pendiente === 0 ? 'var(--green)' : 'var(--red)' }}>
          Suma {money(suma)} · {pendiente === 0 ? 'cuadra' : pendiente > 0 ? `faltan ${money(pendiente)}` : `sobran ${money(-pendiente)}`}
        </span>
      </div>
      <div className="field">
        <label htmlFor="corr-motivo">Motivo</label>
        <input id="corr-motivo" maxLength={250} value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Ej. al dividir la cuenta quedaron medios equivocados" />
      </div>
      <div className="grid grid-2">
        <div className="field">
          <label htmlFor="corr-sup">Usuario supervisor</label>
          <input id="corr-sup" autoComplete="off" value={supervisor.usuario} onChange={(e) => setSupervisor((s) => ({ ...s, usuario: e.target.value }))} />
        </div>
        <div className="field">
          <label htmlFor="corr-clave">Contraseña</label>
          <input id="corr-clave" type="password" autoComplete="new-password" value={supervisor.password} onChange={(e) => setSupervisor((s) => ({ ...s, password: e.target.value }))} />
        </div>
      </div>
      <p className="mini">Solo se puede mientras la caja de la factura siga abierta. La corrección queda en auditoría con el supervisor que autorizó.</p>
    </Modal>
  );
}
