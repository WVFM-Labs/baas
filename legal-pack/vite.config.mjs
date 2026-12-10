import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const port = Number(process.env.PORT || 3000);
const extraHosts = (process.env.LEGAL_PACK_ALLOWED_HOSTS || '').split(',').map((host) => host.trim()).filter(Boolean);

export default defineConfig({
  plugins: [react()],
  server: {
    host: '0.0.0.0',
    port,
    allowedHosts: ['localhost', '127.0.0.1', ...extraHosts],
    // The eve agent lives beside the pack and writes its own files; do not
    // restart this dev server when it does.
    watch: { ignored: ['**/legal-agent/**'] },
  },
  build: { outDir: 'dist', emptyOutDir: true },
});
