// Cruce entre medios sobre un cierre de caja ya hecho (supervisor + motivo). Recalcula esperados y diferencias.
import { useState } from 'react';
import { api, money } from '../api.js';
import { useToast } from '../App.jsx';
import { Button, Modal } from './ui/index.jsx';

export default function CruceCierreModal({ apertura, onClose, onHecho }) {
  const notify = useToast();
  const medios = (apertura.cuadreMedios?.medios || []).filter((m) => m.esperado != null);
  const conFaltante = medios.filter((m) => m.diferencia < 0);
  const conSobrante = medios.filter((m) => m.diferencia > 0);
  const [desde, setDesde] = useState(conFaltante[0]?.id || '');
  const [hacia, setHacia] = useState(conSobrante[0]?.id || '');
  const sugerido = (d, h) => {
    const falta = medios.find((m) => m.id === d)?.diferencia;
    const sobra = medios.find((m) => m.id === h)?.diferencia;
    return falta < 0 && sobra > 0 ? String(Math.min(-falta, sobra)) : '';
  };
  const [monto, setMonto] = useState(sugerido(conFaltante[0]?.id, conSobrante[0]?.id));
  const [motivo, setMotivo] = useState('');
  const [supervisor, setSupervisor] = useState({ usuario: '', password: '' });
  const [guardando, setGuardando] = useState(false);

  const guardar = async () => {
    setGuardando(true);
    try {
      const actualizada = await api.post(`/aperturas/${apertura.id}/cruces`, {
        cruce: { desde, hacia, monto: Number(monto), motivo: motivo.trim() },
        supervisor,
      });
      notify(`Cruce aplicado. Nueva diferencia: ${actualizada.diferencia == null ? '—' : money(actualizada.diferencia)}`);
      onHecho?.(actualizada);
    } catch (e) {
      notify(e.message, 'err');
    } finally {
      setGuardando(false);
    }
  };

  const valido = desde && hacia && desde !== hacia && Number(monto) > 0 && motivo.trim().length >= 5 && supervisor.usuario.trim() && supervisor.password;

  return (
    <Modal
      title={`Cruce entre medios · Cierre N.º ${apertura.numeroCierre ?? ''}`}
      subtitle="Para cuando un medio sobró y otro faltó por la misma venta (ej. registrada en efectivo y pagada con datáfono)."
      onClose={onClose}
      footer={(
        <>
          <Button variant="secondary" onClick={onClose}>Cancelar</Button>
          <Button variant="primary" onClick={guardar} loading={guardando} disabled={!valido}>Aplicar cruce</Button>
        </>
      )}
    >
      <div className="mini" style={{ marginBottom: 8 }}>
        {medios.map((m) => (
          <div key={m.id} className="row between">
            <span>{m.nombre}</span>
            <span>esperado {money(m.esperado)} · contado {m.contado == null ? '—' : money(m.contado)} · {m.diferencia == null ? '—' : <b style={{ color: m.diferencia === 0 ? 'var(--green)' : 'var(--red)' }}>{money(m.diferencia)}</b>}</span>
          </div>
        ))}
      </div>
      <div className="grid grid-2">
        <div className="field">
          <label htmlFor="cruce-desde">Registrado en (falta)</label>
          <select id="cruce-desde" value={desde} onChange={(e) => { setDesde(e.target.value); setMonto(sugerido(e.target.value, hacia)); }}>
            <option value="">Seleccione…</option>
            {medios.map((m) => <option key={m.id} value={m.id}>{m.nombre}</option>)}
          </select>
        </div>
        <div className="field">
          <label htmlFor="cruce-hacia">Entró por (sobra)</label>
          <select id="cruce-hacia" value={hacia} onChange={(e) => { setHacia(e.target.value); setMonto(sugerido(desde, e.target.value)); }}>
            <option value="">Seleccione…</option>
            {medios.map((m) => <option key={m.id} value={m.id}>{m.nombre}</option>)}
          </select>
        </div>
      </div>
      <div className="field">
        <label htmlFor="cruce-monto">Valor</label>
        <input id="cruce-monto" type="number" min="0" step="0.01" className="sin-flechas" value={monto} onChange={(e) => setMonto(e.target.value)} />
      </div>
      <div className="field">
        <label htmlFor="cruce-motivo">Motivo</label>
        <input id="cruce-motivo" maxLength={250} value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Ej. venta en efectivo pagada con datáfono" />
      </div>
      <div className="grid grid-2">
        <div className="field">
          <label htmlFor="cruce-sup">Usuario supervisor</label>
          <input id="cruce-sup" autoComplete="off" value={supervisor.usuario} onChange={(e) => setSupervisor((s) => ({ ...s, usuario: e.target.value }))} />
        </div>
        <div className="field">
          <label htmlFor="cruce-clave">Contraseña</label>
          <input id="cruce-clave" type="password" autoComplete="new-password" value={supervisor.password} onChange={(e) => setSupervisor((s) => ({ ...s, password: e.target.value }))} />
        </div>
      </div>
      <p className="mini">El cruce queda en el cierre como "posterior al cierre", sale en la tirilla y en auditoría con el supervisor que autorizó.</p>
    </Modal>
  );
}
