// Imprime la tirilla del cierre de caja (el HTML se arma en tirillaCierreHtml.js).
import { api } from './api.js';
import { abrirVentanaVacia, escribirEImprimir, estiloPagina, formatoDe } from './print.js';
import { htmlTirillaCierre } from './tirillaCierreHtml.js';

// Imprime la tirilla de una apertura. La ventana se abre antes de cualquier await para que no la bloqueen.
export async function imprimirCierreCaja(aperturaId, ventana = abrirVentanaVacia()) {
  try {
    const [resumen, empresa, formato] = await Promise.all([
      api.get(`/aperturas/${aperturaId}/resumen-cierre`),
      api.get('/empresa').catch(() => null),
      formatoDe('formatoFactura'),
    ]);
    escribirEImprimir(ventana, htmlTirillaCierre(resumen, { empresa, estilo: estiloPagina(formato) }));
  } catch (error) {
    ventana?.close();
    throw error;
  }
}
