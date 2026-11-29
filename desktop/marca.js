// Edicion del POS de escritorio. El instalador generico (build-generico.js) deja marca-edicion.json
// dentro del paquete; sin ese archivo es la edicion de Asados Santacruz.
const SANTACRUZ = {
  edicion: 'santacruz',
  nombre: 'Asados Santacruz POS',
  // Nombre por defecto del negocio cuando la Empresa aun no tiene nombre (reservas, etc.).
  nombreNegocio: 'Asados Santacruz',
  appUserModelId: 'com.gruposantacruz.pos',
  // Servidor en la nube por defecto (modo Nube).
  apiUrl: 'https://pos.grupo-santacruz.com',
  // Canal de actualizaciones (archivo <canal>.yml en GitHub Releases).
  canal: 'latest',
};

function cargarMarca() {
  try {
    return { ...SANTACRUZ, ...require('./marca-edicion.json') };
  } catch {
    return SANTACRUZ;
  }
}

module.exports = { MARCA: cargarMarca(), SANTACRUZ };
