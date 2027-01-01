import { defineConfig } from 'vitest/config';
import { playwright } from '@vitest/browser-playwright';
import { referenciaAgregarPar, referenciaContexto, referenciaLeerAvance } from './tests/referencia/comandos.ts';

// Mismos encabezados que server.ts:13-17: los motores WebAssembly necesitan
// aislamiento de origen cruzado (SharedArrayBuffer).
const encabezadosAislamiento = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'credentialless',
};

const navegador = {
  publicDir: 'public',
  // Pre-empaquetar occjs de entrada: si Vite lo descubre durante la corrida recarga la página y rompe los tests.
  optimizeDeps: { include: ['@peterspackman/occjs'] },
  server: { headers: encabezadosAislamiento },
};
const chromium = () => ({ enabled: true, headless: true, provider: playwright(), instances: [{ browser: 'chromium' as const }] });

// Caso de referencia (Tarea 7): la corrida de horas y los tests que esperan su
// resultado existen como proyectos SÓLO con REFERENCIA=1; `npm test` y
// `npm run test:browser` no los recogen (tests/referencia/ queda fuera de `node`).
const proyectosDeReferencia =
  process.env.REFERENCIA === '1'
    ? [
        {
          ...navegador,
          test: {
            name: 'referencia',
            include: ['tests/referencia/generar.browser.test.ts'],
            // Sin capturas de fallo: un par que no termina no deja archivos (el motivo va en su línea).
            browser: { ...chromium(), screenshotFailures: false, commands: { referenciaLeerAvance, referenciaAgregarPar, referenciaContexto } },
          },
        },
        {
          test: {
            name: 'referencia-pendiente',
            environment: 'node' as const,
            include: ['tests/referencia/solvatacion-referencia-calculada.test.ts'],
          },
        },
      ]
    : [];

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'node',
          environment: 'node',
          include: ['tests/**/*.test.ts'],
          exclude: ['tests/browser/**', 'tests/referencia/**', '**/node_modules/**'],
        },
      },
      {
        ...navegador,
        test: {
          name: 'browser',
          include: ['tests/browser/**/*.test.ts'],
          browser: chromium(),
        },
      },
      ...proyectosDeReferencia,
    ],
  },
});
