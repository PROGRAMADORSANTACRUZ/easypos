// Marca de la edición que se compila: Asados Santacruz (por defecto) o el POS genérico para vender
// (VITE_MARCA=generico). Vite reemplaza la variable al compilar y lo que no aplica queda fuera del paquete.
import { LOGO_RECIBO } from './logoRecibo.js';

export const ES_GENERICO = import.meta.env?.VITE_MARCA === 'generico';

export const MARCA = ES_GENERICO
  ? {
      nombre: 'POS',
      nombreMayusculas: 'POS',
      titulo: 'POS',
      software: 'Sistema POS',
      // Sin logo por defecto: solo el que el cliente suba en Empresa.
      logoRecibo: null,
      siesa: false,
    }
  : {
      nombre: 'Asados Santacruz',
      nombreMayusculas: 'ASADOS SANTACRUZ',
      titulo: 'Asados Santacruz · POS',
      software: 'SANTACRUZ POS',
      // Software propio: en la factura sale "Software propio" con el NIT de quien lo desarrolla.
      softwarePropioNit: '900326452',
      logoRecibo: LOGO_RECIBO,
      siesa: true,
    };

// Emisor fijo de la factura de venta (no electrónica) del local del Muelle del Río (solo Santacruz).
export const EMISOR_VENTA_LOCAL = ES_GENERICO
  ? null
  : {
      nombre: 'CRISTIAN FABIAN SERRANO MILLAN',
      nit: '1045679622',
      lineas: ['Centro Comercial Muelle del Río, local C 07', 'Calle 118 # 42B-185 Barranquilla'],
    };

// Datos de contacto por defecto del encabezado de la factura electrónica (solo Santacruz).
// nombreComercial: nombre grande de la tirilla; la razón social y el NIT de la compañía van debajo (exigidos por la DIAN).
export const CONTACTO_POR_DEFECTO = ES_GENERICO
  ? { direccion: '', ciudad: '', telefono: '', nombreComercial: '', calidadTributaria: '' }
  : { direccion: 'KM 3 VIA ORIENTAL', ciudad: 'Malambo - Atlántico', telefono: '3105775354', nombreComercial: 'ASADOS SANTACRUZ MALAMBO S.A.S', calidadTributaria: 'RESPONSABLE DE IVA' };

// Encabezado por sede (centro de operacion). La 43 (421) no usa la direccion de Malambo: la toma de Empresa.
export const contactoSede = (centroOperacionCodigo) => (!ES_GENERICO && String(centroOperacionCodigo || '') === '421'
  ? { ...CONTACTO_POR_DEFECTO, direccion: '', ciudad: '', telefono: '', nombreComercial: 'ASADOS SANTACRUZ 43' }
  : CONTACTO_POR_DEFECTO);

// NIT con dígito de verificación DIAN ("900326452 - 0"); si ya trae el dígito se deja como está.
export function nitConDv(nit) {
  const texto = String(nit || '').trim();
  if (!texto || texto.includes('-')) return texto;
  const digitos = texto.replace(/\D/g, '');
  if (!digitos) return texto;
  const primos = [3, 7, 13, 17, 19, 23, 29, 37, 41, 43, 47, 53, 59, 67, 71];
  const suma = digitos.split('').reverse().reduce((acumulado, digito, i) => acumulado + Number(digito) * primos[i], 0) % 11;
  return `${digitos} - ${suma > 1 ? 11 - suma : suma}`;
}
