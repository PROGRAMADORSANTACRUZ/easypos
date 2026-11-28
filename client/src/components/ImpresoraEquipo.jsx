import { useEffect, useState } from 'react';
import { guardarImpresoraEquipo, impresoraEquipo, listarImpresorasEquipo, puedeElegirImpresoraEquipo } from '../print.js';

// Impresora USB/Windows de este computador para facturas y tirillas (solo en la app de escritorio).
export default function ImpresoraEquipo() {
  const [impresoras, setImpresoras] = useState([]);
  const [elegida, setElegida] = useState(impresoraEquipo);

  useEffect(() => {
    if (!puedeElegirImpresoraEquipo()) return;
    listarImpresorasEquipo().then(setImpresoras).catch(() => setImpresoras([]));
  }, []);

  if (!puedeElegirImpresoraEquipo()) return null;
  const desconectada = elegida && impresoras.length > 0 && !impresoras.some((i) => i.name === elegida);
  return (
    <div className="field" style={{ minWidth: 220, maxWidth: 320, flex: '0 1 260px', marginBottom: 0 }}>
      <label htmlFor="impresora-equipo">Impresora de facturas (este equipo)</label>
      <select
        id="impresora-equipo"
        value={elegida}
        onChange={(e) => { guardarImpresoraEquipo(e.target.value); setElegida(e.target.value); }}
      >
        <option value="">Preguntar cada vez (diálogo)</option>
        {desconectada && <option value={elegida}>{elegida} (no conectada)</option>}
        {impresoras.map((impresora) => (
          <option key={impresora.name} value={impresora.name}>{impresora.displayName}</option>
        ))}
      </select>
    </div>
  );
}
