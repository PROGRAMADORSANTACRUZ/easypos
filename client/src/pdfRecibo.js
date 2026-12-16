// Convierte el HTML de la tirilla en un PDF (base64) del ancho del papel, para enviarlo al cliente por correo
// con nuestra representacion grafica en vez de la de Factus. Se dibuja en un iframe oculto para no mezclar estilos.
export async function htmlAPdfBase64(html, { anchoMm = 80 } = {}) {
  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([import('html2canvas'), import('jspdf')]);
  const iframe = document.createElement('iframe');
  const anchoPx = Math.round(anchoMm * 3.78);
  iframe.setAttribute('aria-hidden', 'true');
  Object.assign(iframe.style, { position: 'fixed', left: '-10000px', top: '0', width: `${anchoPx}px`, height: '10px', border: '0' });
  document.body.appendChild(iframe);
  try {
    const doc = iframe.contentDocument;
    doc.open();
    doc.write(html);
    doc.close();
    await new Promise((listo) => {
      const imagenes = [...doc.images].filter((img) => !img.complete);
      if (!imagenes.length) return listo();
      let faltan = imagenes.length;
      const una = () => { faltan -= 1; if (faltan <= 0) listo(); };
      imagenes.forEach((img) => { img.addEventListener('load', una, { once: true }); img.addEventListener('error', una, { once: true }); });
      setTimeout(listo, 5000);
    });
    if (doc.fonts?.ready) await doc.fonts.ready.catch(() => {});
    iframe.style.height = `${doc.body.scrollHeight + 20}px`;
    const lienzo = await html2canvas(doc.body, { scale: 2, useCORS: true, backgroundColor: '#ffffff', windowWidth: anchoPx });
    const altoMm = (lienzo.height / lienzo.width) * anchoMm;
    const pdf = new jsPDF({ unit: 'mm', format: [anchoMm, Math.max(altoMm, 50)], orientation: 'portrait' });
    pdf.addImage(lienzo.toDataURL('image/jpeg', 0.92), 'JPEG', 0, 0, anchoMm, altoMm);
    return pdf.output('datauristring').split(',')[1];
  } finally {
    iframe.remove();
  }
}
