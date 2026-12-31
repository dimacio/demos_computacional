# Entorno de Diseño de Ligandos

Espacio de trabajo de química computacional asistido por IA, que corre en el navegador. Cada archivo lleva su procedencia (hash SHA-256, de qué herramienta salió y a partir de qué) y cada número que cita el asistente apunta al archivo y la línea de donde salió.

La primera versión la generó el app builder de Google AI Studio a partir de una especificación. El primer commit de este repositorio es esa exportación, sin tocar.

## Foco del proyecto: solubilidad

Desde el 31-dic-2026 el trabajo de este repositorio se orienta a **problemas de solubilidad**, que es el primer diferencial que se busca construir. El acoplamiento molecular quedó descartado ([#16](https://github.com/dimacio/demos_computacional/issues/16)) y el 31-dic-2026 se quitó entero del código, junto con la preparación de PDBQT y Open Babel ([#19](https://github.com/dimacio/demos_computacional/issues/19)).

- **Qué sirve de lo que ya hay:** la geometría 3D y la minimización con MMFF94 (OpenChemLib) y el cálculo electrónico con GFN2-xTB (occjs), los dos contrastados contra una implementación independiente (ver la tabla de estado), y el harness: procedencia con hash, auditoría por contenido y cita por archivo.
- **Qué no existe todavía:** ninguna herramienta de solubilidad. No está decidido qué método se usa ni contra qué datos experimentales se valida; cuando se decida, entra con las mismas reglas que los motores: referencia externa citada en el test y tolerancia declarada antes de correr.
- **Qué quedó de la etapa anterior:** el harness de campañas (árbol de archivos con casillas de contexto, inspector, chat con herramientas y auditoría por contenido). Los criterios de go/no-go en TOML también salieron: todos sus umbrales eran de la etapa anterior y ya no gobernaban ningún control. Si la solubilidad necesita criterios configurables, se escriben de nuevo.

## Estado: qué se puede usar y qué no

Al leer el código exportado se encontró que cinco herramientas no corrían el método que su etiqueta nombra. Tres se reemplazaron por motores reales y las otras dos se quitaron de la app (último commit que las contiene: `2939505`):

| Herramienta | Lo que decía la exportación | Lo que corre hoy | Dónde |
|---|---|---|---|
| Geometría 3D | MMFF94 | **Reemplazado:** confórmero de OpenChemLib minimizado con MMFF94 (`ForceFieldMMFF94`) | `src/engines/ocl3d.ts` |
| Minimizar | `MMFF94_steepest_descent_140_steps` | **Reemplazado:** MMFF94 de OpenChemLib; si no converge, falla | `src/engines/ocl3d.ts` |
| Energías electrónicas | «GFN2-xTB proxy local» | **Reemplazado:** GFN2-xTB real (occjs 0.9.7) sobre la geometría MMFF94, con la carga formal de la estructura; si el SCF no converge no informa HOMO ni LUMO | `src/engines/xtb.ts` |
| Preparación de archivos para acoplamiento | Cargas Gasteiger o Mulliken | **Reemplazada primero y quitada después.** El 31-dic-2026 se reemplazó por Open Babel real (WebAssembly, en su propio worker) sobre la geometría MMFF94, contrastado átomo por átomo contra Open Babel 3.1.0 nativo (ibuprofeno a pH 7,4 y 2,0, y benceno); la opción Mulliken se había quitado porque ningún motor la calculaba. Ese mismo día, con el acoplamiento descartado, quedó sin consumidor y salió entera (#19) junto con el motor de Open Babel | antes en `src/engines/obabel.ts` y `public/lib/openbabel/` |
| Acoplamiento molecular | «VINA 1.2.3 (Motor compatible en navegador)» | **Quitado** (#16, #19): era una función de puntaje reescrita en TypeScript, no AutoDock Vina. Se fue con todo lo que dependía de él (lectura de resultados, clusters, interacciones, mapa de contactos, control nulo, ranking, interlocks de campaña y selección para dinámica molecular) | antes en `src/lib/chemistry.ts` y `src/lib/interlocks.ts` |

Lo que sí funciona como dice y no depende de esos motores: la procedencia con hash, el auditor que contrasta el nombre de un archivo con su contenido, la cita por archivo y línea, el visor 3D (3Dmol.js) y el chat con herramientas.

## Qué se está haciendo

Reemplazar esos motores por los reales —OpenChemLib (MMFF94) y GFN2-xTB (occjs), los mismos que usa y validó [ChEtool](https://github.com/dimacio/modelado_online)— con desarrollo guiado por tests. Cada motor se valida contra una referencia externa: un binario nativo, un dato experimental o la validación ya publicada de ChEtool. Ningún valor esperado sale de la salida del propio módulo.

Cada tarea entra por un pull request. Esta tabla se actualiza cuando un motor queda validado.

| Motor | Estado |
|---|---|
| Geometría 3D y MMFF94 | reemplazado; contrastado en Node contra RDKit 2026.09.3 (`tests/engines/ocl3d.test.ts`) |
| GFN2-xTB | reemplazado; contrastado contra tblite 0.8.0 nativo en agua, efavirenz y paracetamol (energía, HOMO, LUMO y dipolo) en Node (`tests/engines/xtb.test.ts`). En Chromium headless, por el worker real y con occjs servido por la app, el agua se contrastó contra la misma referencia en energía, HOMO y LUMO (el dipolo sólo se verifica en Node). La cancelación se probó así: abortar rechaza con un error del motor (`EngineError` de `xtb`) y el motor se recupera con un worker nuevo (`tests/browser/xtb.test.ts`). Sin verificar: cancelación en pleno SCF (el test no distingue si el aborto cayó durante el SCF o durante la carga de occjs), efavirenz y paracetamol en el navegador, falla de carga de occjs (sin conexión), navegador sin `SharedArrayBuffer`, el botón «Cancelar cálculo» de la interfaz y moléculas grandes en el navegador |

### Defectos conocidos en los motores ya reemplazados

- **[#12](https://github.com/dimacio/demos_computacional/issues/12).** La parte de este defecto que comparaba dos orientaciones giradas 180° entre sí desapareció junto con la preparación de PDBQT (#19), porque ya no hay dos escritores de coordenadas. Lo que queda abierto: el SMILES que va a la procedencia puede declarar un enantiómero que la entrada no especificaba. Distancias, energías y quiralidad no cambian.
- **[#9](https://github.com/dimacio/demos_computacional/issues/9), corregido.** Hasta el 31-dic-2026 el minimizador MMFF94 se informaba como no convergido en toda molécula que necesitara más de 50 iteraciones (ibuprofeno, paracetamol, efavirenz, cafeína, colesterol), y «Geometría 3D», «Minimizar» y «Energías electrónicas» fallaban con ellas.

Lo que sigue es la solubilidad (ver «Foco del proyecto», arriba). El dominio de compatibilidad fármaco–excipiente para tecnología farmacéutica, que era el paso siguiente previsto, queda supeditado a esa decisión.

## Cómo correrla

Hace falta Node.js y una clave de la API de Gemini.

```
npm install --legacy-peer-deps
cp .env.example .env.local     # y poner GEMINI_API_KEY
npm run dev
```

`--legacy-peer-deps` hace falta porque las versiones de `vite` y `esbuild` que dejó el app builder no coinciden entre sí.

## Cómo se trabaja en este repositorio

En `docs/interaccion/bitacora.md` se registra cómo se reparte el trabajo entre la persona y la IA, qué salió mal, qué regla nueva deja cada error y los cambios de alcance.

## Licencia

El código propio está bajo Apache-2.0 (`LICENSE`). Los componentes de terceros y sus licencias
están en `LICENCIAS.md`. Desde que salió Open Babel (#19) ya no queda en el repositorio ningún
componente GPL que obligue a separarlo del resto.
