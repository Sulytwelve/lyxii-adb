import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode, command }) => ({
  plugins: [react()],
  define: {
    __LYXII_ENABLE_MOCK__: JSON.stringify(command === 'serve' && mode === 'mock'),
  },
  build: {
    target: 'es2023',
    sourcemap: false,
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
