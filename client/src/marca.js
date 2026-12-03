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
      software: 'Sistema POS GRUPO SANTACRUZ',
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
export const CONTACTO_POR_DEFECTO = ES_GENERICO
  ? { direccion: '', ciudad: '', telefono: '' }
  : { direccion: 'KM 3 VIA ORIENTAL', ciudad: 'Malambo - Atlántico', telefono: '3005682955' };
