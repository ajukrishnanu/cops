import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// In `npm run dev`, forward /api to the local backend so the browser sees one origin (no CORS needed).
// In Docker, nginx does the same job (see nginx.conf).
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: { '/api': process.env.VITE_API_PROXY || 'http://localhost:3000' },
  },
});
