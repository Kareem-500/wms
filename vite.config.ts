import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig} from 'vite';

export default defineConfig(() => {
  return {
    base: './',
    plugins: [react(), tailwindcss()],
    define: {
      'process.env.APT_ADMIN_PASSCODE': JSON.stringify(''),
      'process.cwd': '(() => "/")',
    },
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
        'node:sqlite': path.resolve(import.meta.dirname, 'src/browserBackend/nodeSqliteShim.ts'),
        'node:crypto': path.resolve(import.meta.dirname, 'src/browserBackend/nodeCryptoShim.ts'),
        'node:fs': path.resolve(import.meta.dirname, 'src/browserBackend/nodeFsPathShim.ts'),
        'node:path': path.resolve(import.meta.dirname, 'src/browserBackend/nodeFsPathShim.ts'),
        express: path.resolve(import.meta.dirname, 'src/browserBackend/expressShim.ts'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
