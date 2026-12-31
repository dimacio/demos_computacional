import { defineConfig } from 'vitest/config';
import { playwright } from '@vitest/browser-playwright';

// Mismos encabezados que server.ts:13-17: los motores WebAssembly necesitan
// aislamiento de origen cruzado (SharedArrayBuffer).
const encabezadosAislamiento = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'credentialless',
};

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'node',
          environment: 'node',
          include: ['tests/**/*.test.ts'],
          exclude: ['tests/browser/**', '**/node_modules/**'],
        },
      },
      {
        publicDir: 'public',
        // Pre-empaquetar occjs de entrada: si Vite lo descubre durante la corrida recarga la página y rompe los tests.
        optimizeDeps: { include: ['@peterspackman/occjs'] },
        server: { headers: encabezadosAislamiento },
        test: {
          name: 'browser',
          include: ['tests/browser/**/*.test.ts'],
          browser: {
            enabled: true,
            headless: true,
            provider: playwright(),
            instances: [{ browser: 'chromium' }],
          },
        },
      },
    ],
  },
});
