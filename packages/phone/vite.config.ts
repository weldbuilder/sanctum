import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import { defineConfig } from 'vite';

// The phone layout is served by the Sanctum backend under /p/.
export default defineConfig({
  base: '/p/',
  plugins: [react(), tailwindcss()],
  define: {
    'process.env.IS_PREACT': JSON.stringify(false),
  },
  resolve: {
    dedupe: ['react', 'react-dom'],
    alias: {
      '@aerie/shared': path.resolve(__dirname, 'src/aerie-shared/index.ts'),
      '@sanctum/shared': path.resolve(__dirname, '../shared/src/index.ts'),
      '@': path.resolve(__dirname, '.'),
    },
  },
  build: {
    outDir: 'build',
    emptyOutDir: true,
  },
  server: {
    port: 5174,
    proxy: {
      '/api': 'http://127.0.0.1:3099',
      '/ws': { target: 'ws://127.0.0.1:3099', ws: true },
    },
  },
});
