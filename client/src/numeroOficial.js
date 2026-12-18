// Numero oficial de una factura electronica: el consecutivo que asigna Factus/DIAN (numeroFactus), que manda sobre
// el numero interno del POS. RM1C452 se muestra como RM1C-452. Sin aceptar (o en pruebas SETP) se usa el del POS.
export function numeroOficialFactura(f) {
  const dian = String(f?.numeroFactus || '').trim();
  const interno = f?.numeroFactura != null && f.numeroFactura !== ''
    ? `${f.prefijo ? `${f.prefijo}-` : ''}${f.numeroFactura}`
    : '';
  if (!dian || f?.estadoDIAN !== 'ACEPTADA' || /^SETP/i.test(dian)) return interno;
  const prefijo = String(f.prefijo || '');
  if (prefijo && dian.toUpperCase().startsWith(prefijo.toUpperCase())) return `${prefijo}-${dian.slice(prefijo.length)}`;
  const partes = dian.match(/^(.*?)(\d+)$/);
  return partes && partes[1] ? `${partes[1]}-${partes[2]}` : dian;
}

// true si el numero DIAN es distinto del interno del POS (para mostrar "POS: RM1C-449" como referencia).
export function numeroInternoDistinto(f) {
  const interno = f?.numeroFactura != null ? `${f.prefijo ? `${f.prefijo}-` : ''}${f.numeroFactura}` : '';
  return Boolean(interno) && numeroOficialFactura(f) !== interno ? interno : null;
}
