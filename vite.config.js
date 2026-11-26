import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  build: {
    target: 'es2020',
    outDir: 'dist',
    minify: 'esbuild',
    rollupOptions: { treeshake: true }
  },
  esbuild: { drop: ['console', 'debugger'] }
});
