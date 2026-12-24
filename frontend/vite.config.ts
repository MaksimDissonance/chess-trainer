import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// В dev-режиме запросы /api уходят на локальный backend (uvicorn на порту 8000).
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      '/api': 'http://127.0.0.1:8000',
    },
  },
});
