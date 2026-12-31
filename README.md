# Entorno de Diseño de Ligandos

Espacio de trabajo de química computacional asistido por IA, que corre en el navegador. Cada archivo lleva su procedencia (hash SHA-256, de qué herramienta salió y a partir de qué), cada número que cita el asistente apunta al archivo y la línea de donde salió, y una serie de controles («interlocks») bloquea los errores típicos de una campaña de docking en el punto donde se cometen.

La primera versión la generó el app builder de Google AI Studio a partir de una especificación. El primer commit de este repositorio es esa exportación, sin tocar.

## Estado: qué se puede usar y qué no

**No usar todavía los números de PDBQT ni docking de esta app.** Al leer el código exportado se encontró que cinco herramientas no corrían el método que su etiqueta nombra. Tres ya se reemplazaron; dos siguen así:

| Herramienta | Lo que decía la exportación | Lo que corre hoy | Dónde |
|---|---|---|---|
| Geometría 3D | MMFF94 | **Reemplazado:** confórmero de OpenChemLib minimizado con MMFF94 (`ForceFieldMMFF94`) | `src/engines/ocl3d.ts` |
| Minimizar | `MMFF94_steepest_descent_140_steps` | **Reemplazado:** MMFF94 de OpenChemLib; si no converge, falla | `src/engines/ocl3d.ts` |
| Energías electrónicas | «GFN2-xTB proxy local» | **Reemplazado:** GFN2-xTB real (occjs 0.9.7) sobre la geometría MMFF94, con la carga formal de la estructura; si el SCF no converge no informa HOMO ni LUMO | `src/engines/xtb.ts` |
| Preparar PDBQT | Cargas Gasteiger o Mulliken | Código propio; nada calcula Mulliken | `preparePdbqtFromLigand` en `src/lib/chemistry.ts` |
| Docking | «VINA 1.2.3 (Motor compatible en navegador)» | Función de puntaje tipo Vina reescrita en TypeScript | `runLocalDocking` en `src/lib/chemistry.ts` |

Lo que sí funciona como dice y no depende de esos motores: la procedencia con hash, el auditor que contrasta el nombre de un archivo con su contenido, los interlocks, la política de cita por archivo, el visor 3D (3Dmol.js) y el chat con herramientas.

## Qué se está haciendo

Reemplazar esos cinco motores por los reales —OpenChemLib (MMFF94), GFN2-xTB (occjs), Open Babel y AutoDock Vina (Webina), los mismos que usa y validó [ChEtool](https://github.com/dimacio/modelado_online)— con desarrollo guiado por tests. Cada motor se valida contra una referencia externa: un binario nativo, un dato experimental o la validación ya publicada de ChEtool. Ningún valor esperado sale de la salida del propio módulo.

Cada tarea entra por un pull request. Esta tabla se actualiza cuando un motor queda validado.

| Motor | Estado |
|---|---|
| Geometría 3D y MMFF94 | reemplazado; contrastado en Node contra RDKit 2026.09.3 (`tests/engines/ocl3d.test.ts`) |
| GFN2-xTB | reemplazado; contrastado contra tblite 0.8.0 nativo en agua, efavirenz y paracetamol (energía, HOMO, LUMO y dipolo) en Node (`tests/engines/xtb.test.ts`). En Chromium headless, por el worker real y con occjs servido por la app, el agua se contrastó contra la misma referencia en energía, HOMO y LUMO (el dipolo sólo se verifica en Node). La cancelación se probó así: abortar rechaza con un error del motor (`EngineError` de `xtb`) y el motor se recupera con un worker nuevo (`tests/browser/xtb.test.ts`). Sin verificar: cancelación en pleno SCF (el test no distingue si el aborto cayó durante el SCF o durante la carga de occjs), efavirenz y paracetamol en el navegador, falla de carga de occjs (sin conexión), navegador sin `SharedArrayBuffer`, el botón «Cancelar cálculo» de la interfaz y moléculas grandes en el navegador |
| Preparación de PDBQT | pendiente |
| Docking | pendiente |

Después viene un segundo dominio sobre el mismo núcleo: compatibilidad fármaco–excipiente para tecnología farmacéutica.

## Cómo correrla

Hace falta Node.js y una clave de la API de Gemini.

```
npm install --legacy-peer-deps
cp .env.example .env.local     # y poner GEMINI_API_KEY
npm run dev
```

`--legacy-peer-deps` hace falta porque las versiones de `vite` y `esbuild` que dejó el app builder no coinciden entre sí.

## Cómo se trabaja en este repositorio

En `docs/interaccion/bitacora.md` se registra cómo se reparte el trabajo entre la persona y la IA, qué salió mal y qué regla nueva deja cada error. De ahí salen los interlocks nuevos.

## Licencia

El código propio está bajo Apache-2.0 (`LICENSE`). Los componentes de terceros y sus licencias
están en `LICENCIAS.md`, que además fija una restricción de arquitectura: Open Babel es GPL-2.0
con archivos mezclados, así que se carga a distancia de brazo y no se enlaza.
