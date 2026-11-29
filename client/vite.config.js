import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Edicion generica (VITE_MARCA=generico): usa public-generico para no incluir imagenes ni fotos de Santacruz.
const generico = process.env.VITE_MARCA === 'generico';

export default defineConfig({
  plugins: [react()],
  publicDir: generico ? 'public-generico' : 'public',
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://localhost:4010',
    },
  },
});
