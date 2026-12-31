# Entorno de Diseño de Ligandos

Espacio de trabajo de química computacional asistido por IA, que corre en el navegador. Cada archivo lleva su procedencia (hash SHA-256, de qué herramienta salió y a partir de qué), cada número que cita el asistente apunta al archivo y la línea de donde salió, y una serie de controles («interlocks») bloquea los errores típicos de una campaña de docking en el punto donde se cometen.

La primera versión la generó el app builder de Google AI Studio a partir de una especificación. El primer commit de este repositorio es esa exportación, sin tocar.

## Foco del proyecto: solubilidad

Desde el 31-dic-2026 el trabajo de este repositorio se orienta a **problemas de solubilidad**, que es el primer diferencial que se busca construir. El docking quedó descartado ([#16](https://github.com/dimacio/demos_computacional/issues/16)).

- **Qué sirve de lo que ya hay:** la geometría 3D y la minimización con MMFF94 (OpenChemLib) y el cálculo electrónico con GFN2-xTB (occjs), los dos contrastados contra una implementación independiente (ver la tabla de estado), y el harness: procedencia con hash, auditoría por contenido y cita por archivo.
- **Qué no existe todavía:** ninguna herramienta de solubilidad. No está decidido qué método se usa ni contra qué datos experimentales se valida; cuando se decida, entra con las mismas reglas que los motores: referencia externa citada en el test y tolerancia declarada antes de correr.
- **Qué quedó de la etapa anterior:** la app nació como un entorno de campañas de docking, y la interfaz, los interlocks y la campaña de demostración precargada todavía lo son. La herramienta de docking está deshabilitada; el resto de esa interfaz sigue como estaba.

## Estado: qué se puede usar y qué no

**La herramienta de docking está deshabilitada y sus números no se pueden usar.** Al leer el código exportado se encontró que cinco herramientas no corrían el método que su etiqueta nombra. Cuatro ya se reemplazaron; la quinta, el docking, se descartó (decisión del 31-dic-2026, [#16](https://github.com/dimacio/demos_computacional/issues/16)): no se ofrece en el panel de herramientas ni al asistente de chat, y si algo intenta despacharla falla con un mensaje (`tests/docking-deshabilitado.test.ts`). El código del motor falso sigue en el repositorio, sin borrar:

| Herramienta | Lo que decía la exportación | Lo que corre hoy | Dónde |
|---|---|---|---|
| Geometría 3D | MMFF94 | **Reemplazado:** confórmero de OpenChemLib minimizado con MMFF94 (`ForceFieldMMFF94`) | `src/engines/ocl3d.ts` |
| Minimizar | `MMFF94_steepest_descent_140_steps` | **Reemplazado:** MMFF94 de OpenChemLib; si no converge, falla | `src/engines/ocl3d.ts` |
| Energías electrónicas | «GFN2-xTB proxy local» | **Reemplazado:** GFN2-xTB real (occjs 0.9.7) sobre la geometría MMFF94, con la carga formal de la estructura; si el SCF no converge no informa HOMO ni LUMO | `src/engines/xtb.ts` |
| Preparar PDBQT | Cargas Gasteiger o Mulliken | **Reemplazado:** Open Babel (WebAssembly, en su propio worker) sobre la geometría MMFF94; las cargas son las que Open Babel percibe y se etiquetan `Gasteiger` por decisión de la persona responsable del proyecto (31-dic-2026), **con una salvedad para iones**: en moléculas neutras son idénticas al modelo Gasteiger de Open Babel, pero en iones incorporan la carga formal y difieren de la salida de ese modelo (hasta 0,31 e medidos en el anión del ibuprofeno); se contrastaron átomo por átomo contra Open Babel 3.1.0 nativo. La opción Mulliken se quitó: ningún motor de la app la calcula. Con el docking descartado, hoy no tiene ningún consumidor dentro de la app | `src/engines/obabel.ts`, `public/lib/openbabel/` |
| Docking | «VINA 1.2.3 (Motor compatible en navegador)» | **Deshabilitado** (#16): sigue en el repositorio una función de puntaje tipo Vina reescrita en TypeScript, que no es AutoDock Vina; la herramienta no se puede ejecutar desde la app | `runLocalDocking` en `src/lib/chemistry.ts` |

Lo que sí funciona como dice y no depende de esos motores: la procedencia con hash, el auditor que contrasta el nombre de un archivo con su contenido, los interlocks, la política de cita por archivo, el visor 3D (3Dmol.js) y el chat con herramientas.

## Qué se está haciendo

Reemplazar esos motores por los reales —OpenChemLib (MMFF94), GFN2-xTB (occjs) y Open Babel, los mismos que usa y validó [ChEtool](https://github.com/dimacio/modelado_online); el de docking (AutoDock Vina) se descartó, ver #16— con desarrollo guiado por tests. Cada motor se valida contra una referencia externa: un binario nativo, un dato experimental o la validación ya publicada de ChEtool. Ningún valor esperado sale de la salida del propio módulo.

Cada tarea entra por un pull request. Esta tabla se actualiza cuando un motor queda validado.

| Motor | Estado |
|---|---|
| Geometría 3D y MMFF94 | reemplazado; contrastado en Node contra RDKit 2026.09.3 (`tests/engines/ocl3d.test.ts`) |
| GFN2-xTB | reemplazado; contrastado contra tblite 0.8.0 nativo en agua, efavirenz y paracetamol (energía, HOMO, LUMO y dipolo) en Node (`tests/engines/xtb.test.ts`). En Chromium headless, por el worker real y con occjs servido por la app, el agua se contrastó contra la misma referencia en energía, HOMO y LUMO (el dipolo sólo se verifica en Node). La cancelación se probó así: abortar rechaza con un error del motor (`EngineError` de `xtb`) y el motor se recupera con un worker nuevo (`tests/browser/xtb.test.ts`). Sin verificar: cancelación en pleno SCF (el test no distingue si el aborto cayó durante el SCF o durante la carga de occjs), efavirenz y paracetamol en el navegador, falla de carga de occjs (sin conexión), navegador sin `SharedArrayBuffer`, el botón «Cancelar cálculo» de la interfaz y moléculas grandes en el navegador |
| Preparación de PDBQT | reemplazado. Etiqueta de cargas `Gasteiger` por decisión de la persona responsable del proyecto, con la salvedad de que en iones difieren del modelo Gasteiger de Open Babel (hasta 0,31 e en el anión del ibuprofeno; medido contra Open Babel 3.1.0 nativo, `gasteigerEquality` en `tests/fixtures/obabel-referencia.json`). Verificado en Chromium headless, por el worker real de Open Babel (WebAssembly): ibuprofeno a pH 7,4 y a pH 2,0 y benceno, con la geometría exacta del fixture, se contrastaron átomo por átomo (tipo AutoDock igual, carga dentro de 0,001 e, cantidad de átomos y TORSDOF iguales) contra Open Babel 3.1.0 nativo, variante «cargas percibidas» de `tests/fixtures/obabel-referencia.json`; además ROOT/ENDROOT/TORSDOF, REMARK del harness conservados, molfile vacío o ilegible → `EngineError` de `obabel`, y cancelar rechaza y el motor se recupera (`tests/browser/obabel.test.ts`). De punta a punta desde el SMILES del ibuprofeno (confórmero propio, sin referencia átomo por átomo) sólo se contrastan TORSDOF, el multiconjunto de tipos AutoDock y la carga total a pH 7,4 contra esa misma referencia. La discrepancia del Interlock #1 (carga implicada por la protonación vs. la de Open Babel) se escribe en el PDBQT como `REMARK PROTONATION_CHARGE_CHECK` y el auditor la lee del contenido; se probó como lógica pura en Node (`tests/engines/protonacion-carga.test.ts`). No verificado: otras moléculas (nitrógeno, azufre, halógenos, sales, metales) y otros pH; falla de carga del `.wasm` (sin conexión); el flujo completo de la interfaz (botón, modal, archivo creado en la campaña). Con el docking descartado (#16), hoy no tiene ningún consumidor dentro de la app |
| Docking | descartado (decisión del 31-dic-2026); herramienta deshabilitada, ver #16 |

### Defectos conocidos en los motores ya reemplazados

- **[#12](https://github.com/dimacio/demos_computacional/issues/12), abierto.** El adaptador de geometría guarda las coordenadas en dos orientaciones giradas 180° entre sí: el `.mol` que escriben «Geometría 3D» y «Minimizar» y el PDBQT de «Preparar PDBQT» no se superponen. Además el SMILES que va a la procedencia puede declarar un enantiómero que la entrada no especificaba. Distancias, energías y quiralidad no cambian.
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

En `docs/interaccion/bitacora.md` se registra cómo se reparte el trabajo entre la persona y la IA, qué salió mal y qué regla nueva deja cada error. De ahí salen los interlocks nuevos.

## Licencia

El código propio está bajo Apache-2.0 (`LICENSE`). Los componentes de terceros y sus licencias
están en `LICENCIAS.md`, que además fija una restricción de arquitectura: Open Babel es GPL-2.0
con archivos mezclados, así que se carga a distancia de brazo y no se enlaza.
