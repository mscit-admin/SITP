import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  // the Gantt chart counts with two files of the server (services/shift.js, workdays.js)
  server: { port: 5174, fs: { allow: ['.', '../backend/src/services'] }, proxy: { '/api': 'http://127.0.0.1:3100' } },
});
