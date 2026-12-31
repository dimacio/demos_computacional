# Entorno de Diseño de Ligandos

Espacio de trabajo de química computacional asistido por IA, que corre en el navegador. Cada archivo lleva su procedencia (hash SHA-256, de qué herramienta salió y a partir de qué) y cada número que cita el asistente apunta al archivo y la línea de donde salió.

## Qué es

Combina dos diseños que ya probaron funcionar, más una parte propia (descripción acordada con Dimas el 31-dic-2026).

- **De NotebookLM:** el chat trabaja sobre las fuentes de la campaña. El prompt le exige citar archivo y línea de cada cifra, y la interfaz convierte esas citas en enlaces. Lo que el auditor rechaza o no puede respaldar llega al modelo con sus discrepancias, y el prompt le exige declararlas antes de citar; esto es una regla impuesta al modelo, no un bloqueo en código.
- **De GitHub:** cada archivo tiene hash, versión y linaje. La IA propone cambios y el usuario los acepta o rechaza con una nota; queda el historial completo, incluido lo rechazado. El archivo de criterios no se borra y nada lo cambia sin confirmación del usuario.
- **Lo propio:** controles que bloquean el cálculo. Si la ionización no está declarada ni omitida con constancia, o el cálculo no converge, no hay número. Y un cálculo que se graba solo y se puede repetir (ver «Experimentos y métodos»).

La primera versión la generó el app builder de Google AI Studio a partir de una especificación. El primer commit de este repositorio es esa exportación, sin tocar.

## Foco del proyecto: solubilidad

Desde el 31-dic-2026 el trabajo de este repositorio se orienta a **problemas de solubilidad**, que es el primer diferencial que se busca construir. El acoplamiento molecular quedó descartado ([#16](https://github.com/dimacio/demos_computacional/issues/16)) y el 31-dic-2026 se quitó entero del código, junto con la preparación de PDBQT y Open Babel ([#19](https://github.com/dimacio/demos_computacional/issues/19)).

- **Qué sirve de lo que ya hay:** la geometría 3D y la minimización con MMFF94 (OpenChemLib) y el cálculo electrónico con GFN2-xTB (occjs), los dos contrastados contra una implementación independiente (ver la tabla de estado), y el harness: procedencia con hash, auditoría por contenido y cita por archivo.
- **Qué no existe todavía:** ninguna herramienta de solubilidad. No está decidido qué método se usa ni contra qué datos experimentales se valida; cuando se decida, entra con las mismas reglas que los motores: referencia externa citada en el test y tolerancia declarada antes de correr.
- **Qué quedó de la etapa anterior:** el árbol de archivos con casillas de contexto, el inspector, el chat con herramientas y la auditoría por contenido. Los umbrales de go/no-go de la etapa anterior salieron; el mecanismo que los aplicaba (criterios versionados con hash, interlocks, declaraciones) se había ido con ellos por error y volvió con reglas de solubilidad (ver «Harness», abajo; incidente I-019 en `docs/interaccion/bitacora.md`).

## Harness: criterios e interlocks

Reglas embebidas en el código que bloquean un cálculo si no se cumplen, para que ni el usuario ni la IA repitan errores conocidos, y que dejan trazadas las condiciones de cada resultado. Diseño aprobado: [`docs/superpowers/specs/2026-12-31-harness-solubilidad-design.md`](docs/superpowers/specs/2026-12-31-harness-solubilidad-design.md).

- **Archivo de criterios.** Toda campaña trae `criterios.toml` en Fuentes (`src/lib/criteria.ts`) y sólo ese archivo, identificado por su nombre, gobierna los veredictos; otro `.toml` se puede ver y editar pero no gobierna nada (el inspector lo dice). `criterios.toml` no se puede borrar desde la app; si una campaña llega sin él, se recrea con los valores por omisión y su linaje dice cuándo y con qué hash. Hoy tiene sólo `[ionizacion]` (`pH`, `pka_min`, `pka_max`), porque es la única sección que algún control lee (`tests/harness.test.ts` recorre las claves y busca su consumidor). Se edita en el inspector conservando los comentarios; cada guardado sube la versión y cambia el SHA-256. Con el archivo inválido los cálculos se bloquean: no se cae a valores por omisión. Una campaña vieja que trae el archivo de criterios de la etapa anterior (`criterios_campana.toml`) lo conserva apartado y recibe el nuevo.
- **Veredictos con hash.** Cada resultado de geometría 3D, minimización y energías electrónicas guarda adentro (propiedades del `.mol`, clave `harness` del `.json`) los veredictos de los interlocks con el nombre y el SHA-256 del archivo de criterios. Si falta el hash, el auditor rechaza el archivo; si una salida de geometría o electrónica no trae ningún bloque del harness (versión anterior o editada), la marca «no gobernada». Al cargar de IndexedDB y al importar, todo se re-audita por contenido.
- **Intentos bloqueados.** Un cálculo que S1 o S3 bloquea deja una nota, sin números, en el linaje del archivo de entrada: herramienta, regla, motivo, fecha y hash de los criterios.

| Regla | Qué exige | Estado |
|---|---|---|
| S1 | Estado de ionización declarado por compuesto y pH antes de calcular; la carga que reciben MMFF94 y GFN2-xTB es la declarada. S1 compara, en este orden: (1) que cada grupo detectado tenga decisión; (2) **grupo por grupo**, el estado dibujado (carga formal en los átomos del grupo: N con +1 = protonado, O o N con −1 = desprotonado, sin carga = neutro) contra el declarado; (3) la carga total de la estructura contra la que implica la declaración. Si algo no coincide, bloquea nombrando el grupo y los dos estados, o las dos cargas. No genera la especie: hay que dibujarla. Omitir se puede, con motivo, y el auditor rechaza el resultado. **Carga permanente sin grupo detectado** (piridinio, amonio cuaternario, un N-óxido): si algún átomo tiene carga formal y el catálogo no detecta ningún grupo ionizable, S1 también bloquea hasta que el usuario confirme en la ventana que la especie dibujada, con su carga total, es la que quiere calcular (o la omita con motivo); la constancia queda en el bloque del archivo de salida y en el linaje como «sin grupos detectados; carga confirmada por el usuario». Sin carga formal y sin grupos (benceno), corre sin ventana. Si hay carga permanente y además un grupo detectado (una betaína), rige la declaración de los grupos. **Sales y mezclas con especies cargadas** (más de un fragmento y algún átomo con carga formal, p. ej. `C[N+](C)(C)C.[Cl-]`): S1 las bloquea sin posibilidad de constancia («sal o mezcla con especies cargadas»; esta versión no las calcula) y sugiere dibujar sólo el ion de interés; las mezclas sin cargas formales no cambian. Esto vale también si la sal tiene un grupo detectado (acetato de sodio): la ventana de declaración no se abre, porque declarar no la destrabaría; se informa el bloqueo. | **Activa** (`src/lib/interlocks.ts`, `src/lib/calculos.ts`, ventana en `src/components/InterlockModals.tsx`) |
| S2 | Un archivo con discrepancias del auditor no se cita sin declararlas: es una regla que la app le impone al modelo a través del contexto (las discrepancias viajan junto al archivo), no un bloqueo en código | **Activa** (`src/lib/contextoArchivos.ts`, regla 4 del prompt) |
| S3 | Sin convergencia (MMFF94 o SCF de GFN2-xTB) no hay número | **Activa** (motores + `src/lib/calculos.ts`) |
| R1 | Un experimento no se repite si cambiaron los criterios, el motor, la muestra o la declaración de ionización desde la corrida original, hasta que el usuario confirme la lista de diferencias. Que el experimento no lo haya escrito esta app cuenta como una diferencia más («origen no verificable»). Si la muestra ya no está, no se puede repetir. No reemplaza a S1 ni a S3: cada paso de la repetición pasa por ellos. | **Activa** (`src/lib/experimentos/repeticion.ts`, ventana en `src/components/InterlockModals.tsx`) |
| S4–S9 | Ranking sólo entre solventes comparables, estadístico sobre confórmeros, caso de referencia con correlación mínima, dominio validado, procedencia de datos experimentales, solvente por SMILES | **Especificadas** en el diseño; entran con la herramienta de solvatación. No figuran en el archivo de criterios ni en la interfaz hasta que exista el control que las aplique |

Los pKa aproximados del catálogo de grupos ionizables son heredados del commit `2939505`, sin fuente verificada: sólo sugieren el estado en la ventana de declaración; no deciden nada.

## Experimentos y métodos: grabar, repetir, aplicar

Diseño: [`docs/superpowers/specs/2026-12-31-metodos-experimentos-design.md`](docs/superpowers/specs/2026-12-31-metodos-experimentos-design.md) (issue [#6](https://github.com/dimacio/demos_computacional/issues/6)); incluye, al final, los cambios que se decidieron durante la implementación y que el dueño todavía tiene que revisar. Formato en TOML (`smol-toml`). Manual: tema «Experimentos y métodos» de la ayuda.

- **Grabar.** Cada paso de cálculo (descriptores, geometría 3D, minimización, energías electrónicas) que termina, con resultado o bloqueado por S1 o S3, se agrega solo a un archivo `.experimento.toml` de su muestra (`src/lib/experimentos/registro.ts`). Cada paso guarda herramienta, de dónde tomó la entrada (la muestra o la salida de un paso anterior de ese mismo experimento), parámetros, nombre y versión de cada motor, el archivo de criterios con su SHA-256, la ionización usada, los veredictos y los valores numéricos de la salida; un paso bloqueado no guarda números. Un archivo que ningún paso grabado produjo (la salida de una repetición o de un método, o una salida anterior a los experimentos) no se registra como si viniera de la muestra: un paso sobre él empieza su propio experimento, con ese archivo como muestra. La versión de cada motor se lee de la librería instalada (`src/engines/versiones.ts`). Lo impone el código: ningún paso corre sin pasar por las funciones gobernadas de `src/lib/calculos.ts`.
- **Repetir.** «Repetir», en el inspector de un experimento, vuelve a correr todos los pasos en orden y deja un experimento nuevo que apunta al original, con salidas nuevas (el original no se toca). Antes de correr, R1 lista lo que cambió y pide confirmación; la lista confirmada queda escrita en el experimento nuevo. La comparación, valor por valor, dice «idéntico» o «difiere» con los dos valores, sin tolerancia: no hay un umbral con el que una repetición «pase», porque ninguna tolerancia tiene hoy una fuente que la fije. La comparación sólo existe para los pasos que corrieron con números de los dos lados; dentro de un paso comparado, un valor que falta de un lado cuenta como «difiere» y se muestra «ausente». Un paso detenido o bloqueado muestra «—», sin comparación y sin contarse. «Idéntico» quiere decir idéntico a la precisión con que la app guarda cada valor (redondeado a entre 2 y 8 decimales según la clave): una diferencia menor no se ve.
- **Método.** «Guardar como método» saca de un experimento la receta (herramientas, entradas y parámetros), sin muestra, sin ionización y sin resultados; «Aplicar a…» la corre sobre otra muestra. Un método nunca lleva declaración de ionización: al aplicarlo, S1 la pide con la ventana de siempre si la muestra la necesita, y lo que S1 bloquea por diseño queda grabado como bloqueado, sin números. Aplicar un método o repetir un experimento nunca saltea S1 ni S3.
- **«Escrito por esta app» no es una firma.** La campaña guarda la lista de SHA-256 de los experimentos que escribió; eso detecta ediciones a mano y archivos de otra campaña subidos de a uno (una campaña importada entera trae su propia lista de huellas, y sus experimentos cuentan como escritos por la app), pero quien edite el archivo exportado de la campaña puede falsificarla, y un archivo restaurado a mano a los bytes exactos de una versión anterior que escribió la app cuenta como escrito por ella si el archivo conserva origen «generado», por ejemplo editando el JSON de la campaña exportada; un archivo vuelto a subir figura como subido y no cuenta. Un experimento que la app no escribió no se continúa: los pasos nuevos van a otro archivo.
- **Qué lo impone el código y qué no.** Lo impone el código: R1 antes de repetir, la lectura estricta de los dos formatos (clave desconocida, faltante o de tipo equivocado es un error que nombra archivo y clave), que los parámetros escritos sean exactamente los que el motor usa, y que el chat no repite experimentos ni aplica métodos (ninguna función del modelo en `server.ts` lo hace; `tests/experimentos-ui.test.ts` lo verifica). No lo impone el código: que el modelo, al leer un experimento como fuente, lo describa bien; para eso sólo rige S2 y las reglas del prompt.
- **Límites.** Una repetición en curso no se puede cancelar. Las salidas calculadas antes de este cambio no tienen experimento y no se reconstruyen. La energía electrónica arma su propia geometría desde el SMILES con la semilla registrada y no usa la geometría de un paso anterior. Medición de repetición sobre etanol, con lo que dio: [`docs/validacion/repeticion-experimentos.md`](docs/validacion/repeticion-experimentos.md).

## Propuestas de la IA: la IA propone, el usuario decide

Diseño: [`docs/superpowers/specs/2026-12-31-ia-propone-design.md`](docs/superpowers/specs/2026-12-31-ia-propone-design.md) (issue [#23](https://github.com/dimacio/demos_computacional/issues/23)). El chat tiene tres funciones que sólo **registran** una propuesta en la campaña (`src/lib/propuestas.ts`); la IA no aplica ninguna. Cada propuesta queda pendiente hasta que el usuario la acepta o la rechaza desde **Propuestas**, en la barra superior, que muestra cuántas hay pendientes (`src/components/PropuestasPanel.tsx`, manejadores en `src/lib/propuestasUi.ts`).

- **`proponer_ionizacion`**: un estado por cada grupo ionizable detectado, con motivo. El estado tiene que ser el de la especie dibujada: si no coincide con lo dibujado (mismo criterio que S1, `discrepanciaDeDeclaracion`, en las dos lecturas de un `.mol`), la propuesta queda inválida desde que se propone, con el motivo registrado y devuelto a la IA; al revisar una pendiente se vuelve a comprobar. «Revisar» abre la ventana de S1 de siempre, completada con lo propuesto y marcada «Propuesta por la IA»; confirmar guarda la declaración en el archivo (no corre ningún cálculo) y el linaje dice quién propuso, quién confirmó y si se cambió algo. Cerrar la ventana la deja pendiente; si el usuario usa «Omitir dejando constancia», la propuesta queda rechazada. Si los grupos que mostraría la ventana no son los que cubre la propuesta (por ejemplo un `.mol` cuyo molfile no coincide con su SMILES), pasa a inválida y la ventana no se abre.
- **`proponer_criterio`**: valor nuevo para una clave que ya existe en `criterios.toml`. El usuario ve clave, valor al proponer, valor propuesto y motivo; aceptar cambia el archivo (versión y SHA-256 nuevos, con la propuesta en el linaje). Si el archivo cambió desde que se propuso, no se aplica y la propuesta pasa a inválida.
- **`proponer_regla`**: qué controlar, por qué y qué error evitaría. No cambia ningún comportamiento: «aceptar» la toma como **pedido de desarrollo** en el registro.

Rechazar exige una nota; aceptar no. La IA no puede proponer omitir una declaración (un campo con ese sentido invalida la propuesta), ni claves nuevas de criterios, ni destrabar una sal que S1 bloquea; los campos de texto tienen un tope de 4000 caracteres. Toda propuesta —pendiente, aceptada, rechazada o inválida, con su motivo— queda en la campaña y se exporta con ella. La lista es historial: lo aplicado se lee de los archivos.

## Estado: qué se puede usar y qué no

Al leer el código exportado se encontró que cinco herramientas no corrían el método que su etiqueta nombra. Tres se reemplazaron por motores reales y las otras dos se quitaron de la app (último commit que las contiene: `2939505`):

| Herramienta | Lo que decía la exportación | Lo que corre hoy | Dónde |
|---|---|---|---|
| Geometría 3D | MMFF94 | **Reemplazado:** confórmero de OpenChemLib minimizado con MMFF94 (`ForceFieldMMFF94`) | `src/engines/ocl3d.ts` |
| Minimizar | `MMFF94_steepest_descent_140_steps` | **Reemplazado:** MMFF94 de OpenChemLib; si no converge, falla | `src/engines/ocl3d.ts` |
| Energías electrónicas | «GFN2-xTB proxy local» | **Reemplazado:** GFN2-xTB real (occjs, en la versión que fija `package.json`) sobre la geometría MMFF94, con la carga formal de la estructura, que el interlock S1 exige que sea la declarada; si el SCF no converge la herramienta falla (S3) | `src/engines/xtb.ts` |
| Preparación de archivos para acoplamiento | Cargas Gasteiger o Mulliken | **Reemplazada primero y quitada después.** El 31-dic-2026 se reemplazó por Open Babel real (WebAssembly, en su propio worker) sobre la geometría MMFF94, contrastado átomo por átomo contra Open Babel 3.1.0 nativo (ibuprofeno a pH 7,4 y 2,0, y benceno); la opción Mulliken se había quitado porque ningún motor la calculaba. Ese mismo día, con el acoplamiento descartado, quedó sin consumidor y salió entera (#19) junto con el motor de Open Babel | antes en `src/engines/obabel.ts` y `public/lib/openbabel/` |
| Acoplamiento molecular | «VINA 1.2.3 (Motor compatible en navegador)» | **Quitado** (#16, #19): era una función de puntaje reescrita en TypeScript, no AutoDock Vina. Se fue con todo lo que dependía de él (lectura de resultados, clusters, interacciones, mapa de contactos, control nulo, ranking, los interlocks de docking y selección para dinámica molecular). El mecanismo de interlocks volvió con reglas de solubilidad (ver «Harness») | antes en `src/lib/chemistry.ts` y `src/lib/interlocks.ts` |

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
