import { fileURLToPath } from 'node:url';

import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // Only for the components: it is how `shadcn add` writes their imports.
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  // Two pages: the panel of a restaurant, and the administration of who operates the service.
  build: { rolldownOptions: { input: ['index.html', 'admin.html'] } },
  // Same origin as in production, where the API serves the panel: the cookie works the same.
  server: { proxy: { '/api': 'http://localhost:3000' } },
});
