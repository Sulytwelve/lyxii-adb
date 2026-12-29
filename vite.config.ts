import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { publicGuides } from './scripts/public-guides.ts';

export default defineConfig(({ mode, command }) => ({
  plugins: [react(), publicGuides()],
  define: {
    __LYXII_ENABLE_MOCK__: JSON.stringify(command === 'serve' && mode === 'mock'),
  },
  build: {
    target: 'es2023',
    sourcemap: false,
    // Keep small font subsets on the same origin under font-src 'self'.
    assetsInlineLimit: 0,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('@yume-chan/')) {
            return 'tango-adb';
          }
          if (id.includes('react-dom') || id.includes('react/')) {
            return 'react-vendor';
          }
          return undefined;
        },
      },
    },
  },
  server: {
    port: 5173,
    strictPort: false,
  },
}));
