import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  // Same origin as in production, where the API serves the panel: the cookie works the same.
  server: { proxy: { '/api': 'http://localhost:3000' } },
});
