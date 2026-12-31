# Bitácora de interacción persona–IA

Este proyecto se hace con un asistente de IA (Claude) y un constructor automático (el app builder de AI Studio). Acá se registra cómo se reparte el trabajo y qué enseña cada error, con un fin concreto: **cada incidente tiene que terminar en una regla que el harness pueda hacer cumplir solo**, sin depender de que la persona o el modelo se acuerden.

## Marco: las cuatro competencias

Se usa el marco de AI Fluency de Anthropic (Dakan y Feller), que describe cuatro competencias de quien trabaja con IA. La columna de la derecha dice cómo se aplica en este proyecto.

| Competencia | Qué es | Acá significa |
|---|---|---|
| **Delegación** | Decidir qué trabajo hace la IA y cuál la persona | Dimas decide el objetivo, el alcance, la licencia, qué se publica y qué se acepta en `main`. La IA implementa, mide y documenta. |
| **Descripción** | Comunicarle a la IA con claridad qué se quiere | La especificación y el plan nombran el método, la referencia y la tolerancia. Un pedido que nombra un método sin decir cómo se verifica queda incompleto. |
| **Discernimiento** | Evaluar con ojo crítico lo que la IA entrega | Nada se acepta por su etiqueta. Se acepta por un test contra una referencia externa, y Dimas revisa cada pull request. |
| **Diligencia** | Hacerse responsable de lo que se usa y se publica | Lo que no está validado se declara en el README. Los números de una herramienta no validada no se usan. |

## Reparto de decisiones

| Decide Dimas | Hace la IA sin preguntar | La IA frena y pregunta |
|---|---|---|
| Objetivo y alcance de cada etapa | Leer código y documentación | Una referencia externa que no se consigue |
| Qué entra a `main` | Escribir tests y código en una rama | Un test que falla por una causa que no entiende |
| Licencia y qué se publica | Medir y registrar | Cualquier cambio que afloje una tolerancia |
| Tolerancias cuando no hay antecedente | Abrir pull requests | Una decisión comercial o de autoría |

## Incidentes y reglas

Formato: qué pasó, por qué no se detectó antes, y la regla que lo habría atrapado. Estado de la regla: *propuesta*, *en un test* o *en el harness*.

### I-001 — Cinco herramientas con etiqueta de un método que no corren (31-dic-2026)

**Qué pasó.** La app exportada de AI Studio nombra MMFF94, GFN2-xTB y Vina 1.2.3, pero corre reimplementaciones simplificadas. Se descubrió recién al leer `src/lib/chemistry.ts` línea por línea para otro fin.

**Por qué no se detectó.** La app tiene un auditor que contrasta la etiqueta de un *archivo* con su contenido, pero nada contrasta la etiqueta de un *método* con el código que lo implementa. La interfaz, el manual y el asistente repetían la etiqueta.

**Regla.** Toda cadena que nombra un método de cálculo vive en una constante exportada por el adaptador de ese motor, y ese adaptador tiene un test contra una referencia externa. Un test recorre el código y falla si aparece un nombre de método fuera de esas constantes. *Estado: en el plan de la etapa 0 (`tests/etiquetas.test.ts`).*

### I-002 — La persona describió la app por lo que le pidió, no por lo que tiene (31-dic-2026)

**Qué pasó.** Dimas describió la app como integrada con Firestore y con un wrapper de xtb. El código usa IndexedDB local y no tiene xtb. La descripción correspondía a la especificación, no al resultado.

**Por qué no se detectó.** Entre pedir y recibir no hubo un paso que comparara la especificación con lo entregado.

**Regla.** Al recibir una entrega de un constructor automático, antes de usarla se genera un inventario de dependencias y motores reales (qué bibliotecas importa cada herramienta) y se lo compara con la especificación. *Estado: propuesta.*

### I-003 — Entradas faltantes reemplazadas por una molécula por defecto (31-dic-2026)

**Qué pasó.** Varias funciones, si no encuentran el SMILES de entrada, calculan sobre paracetamol sin avisar.

**Regla.** Una herramienta sin entrada válida falla con un mensaje que nombra el archivo; nunca sustituye la entrada. *Estado: en el plan de la etapa 0.*

### I-004 — La IA diseñó sobre supuestos sin verificar (31-dic-2026)

**Qué pasó.** El primer diseño de excipientes se escribió antes de leer el código: suponía un motor xtb disponible. Una versión posterior propuso calcular energías de interacción con un relajador que no tiene ningún término atractivo, con lo cual el resultado nunca podía ser negativo.

**Por qué no se detectó.** El diseño se aprobó como texto; nadie había corrido nada.

**Regla.** Un diseño que apoya un cálculo en un motor existente cita el archivo y la línea del motor, y dice qué términos tiene. Un documento de diseño lista aparte lo que se verificó leyendo o corriendo, y lo que se supone. *Estado: propuesta.*

### I-005 — Referencias citadas de memoria (31-dic-2026)

**Qué pasó.** La IA citó de memoria el método de muestreo de contactos (Fan, Olafson y Blanco, 1992) y varios casos de incompatibilidad fármaco–excipiente para usar como tests. Los marcó como «a confirmar», pero entraron al diseño.

**Regla.** Un valor de referencia no entra a un test hasta que alguien leyó la fuente completa; el test lleva la cita y quién la verificó. Una referencia sin verificar bloquea la tarea que depende de ella. *Estado: propuesta.*

### I-006 — Dos sesiones escribieron el mismo documento (31-dic-2026)

**Qué pasó.** El documento de diseño fue reescrito desde otra sesión mientras ésta lo editaba. La herramienta rechazó la escritura y hubo que releer.

**Regla.** Leer antes de escribir todo documento compartido; el historial de cambios vive en git, no en documentos sueltos. *Estado: la primera parte ya la impone la herramienta; la segunda se cumple al pasar el trabajo a este repositorio.*

### I-007 — Se cambió de rama mientras un subagente trabajaba en la misma copia (31-dic-2026)

**Qué pasó.** Según el documento de estado de Drive («04 - Estado para retomar en otra sesión»), en la sesión que hizo las tareas 0 y 1 se cambió de rama con un subagente trabajando sobre la misma copia del repositorio, y el commit de licencias (`444e8ef`) quedó en la rama equivocada. Esta entrada la escribió otra sesión a partir de esa única línea: no tiene más detalle que ése.

**Regla.** Mientras un subagente trabaja en una copia del repositorio, nadie más cambia de rama ni toca el índice de git en esa copia. *Estado: propuesta.*

### I-008 — El documento de estado daba por hecho trabajo que no estaba en el remoto (31-dic-2026)

**Qué pasó.** El documento de estado decía que las tareas 0 y 1 estaban en la rama `tarea-0-tests` y listaba cinco commits. Una sesión nueva clonó el repositorio a las 10:41 y `git ls-remote origin` devolvió una sola referencia, `refs/heads/main` en `fc852d3`: la rama y los cinco commits existían sólo en el contenedor de la sesión anterior. La sesión nueva no pudo leer el plan ni `LICENCIAS.md` y quedó bloqueada hasta que se subió el trabajo (`5cdf0e9`, 10:43).

**Por qué no se detectó.** El estado se escribió mirando `git log` local. Nada obligaba a subir la rama antes de dar una tarea por cerrada.

**Regla.** Una tarea no se da por cerrada hasta que su commit está en `origin`. Un documento de estado cita la salida de `git ls-remote origin`, no la de `git log` local. *Estado: propuesta.*

### I-009 — Una tarea en curso se cortó y su trabajo a medias se descartó (31-dic-2026)

**Qué pasó.** La tarea 2 (GFN2-xTB) se detuvo mientras corría; la sesión que la ejecutaba no sabe qué la detuvo. Había tres archivos de referencia en `tests/fixtures/` y una dependencia agregada en `package.json`, sin commitear. Esa sesión los descartó para dejar `main` consistente. Los valores de referencia de tblite sobrevivieron sólo porque estaban copiados en el documento de estado, sin el comando que los generó.

**Regla.** Una referencia externa se commitea apenas se genera, junto con el programa, la versión y el comando exacto que la produjo, antes de empezar a implementar contra ella. *Estado: se aplica desde la tarea 2 (`tests/fixtures/xtb-referencia.json`).*

### I-010 — Las tareas 0 y 1 entraron a `main` sin pull request (31-dic-2026)

**Qué pasó.** El README dice que cada tarea entra por un pull request, y el reparto de decisiones dice que Dimas decide qué entra a `main`. Las tareas 0 y 1 entraron por un merge directo (`5cdf0e9`) hecho por la IA al rescatar el trabajo del incidente I-008. La tabla de estado del README no se actualizó en ese merge y siguió describiendo la geometría como falsa.

**Regla.** La IA no escribe en `main`: sube una rama y abre un pull request. El pull request que valida un motor actualiza la tabla de estado del README en el mismo cambio. *Estado: propuesta. Consultado el 31-dic, Dimas no sabe si el merge de `5cdf0e9` estuvo autorizado: que la persona no pueda decirlo es en sí el incidente. Desde el pull request #8 la autorización de cada merge queda escrita en el propio pull request.*

### I-011 — Un conteo de electrones escrito de memoria en un test estaba mal (31-dic-2026)

**Qué pasó.** En el test del acetato de la tarea 2, el comentario decía que la molécula neutra tiene 32 electrones y 33 con carga −1. Son 31 y 32: C₂H₃O₂ da 6·2 + 1·3 + 8·2 = 31. La aserción pasaba igual, pero la razón escrita era falsa. Lo encontró la revisión independiente, no el implementador.

**Regla.** Un número químico en un comentario de test se escribe como la cuenta explícita que lo produce, y el test afirma esa cuenta. *Estado: en un test (`tests/engines/xtb.test.ts`, suma de números atómicos del acetato).*

### I-012 — Se declaró «no verificado» algo que se podía verificar (31-dic-2026)

**Qué pasó.** El implementador de la tarea 2 dejó todo el camino del navegador (worker, carga de occjs, cancelación) como «no verificado» porque no corrió Playwright. El controlador probó `npm run test:browser`: fallaba porque faltaba `chromium_headless_shell-1260`; `npx playwright install chromium-headless-shell` lo instaló y los tests de navegador corrieron. El test en Chromium se agregó en una ronda aparte.

**Regla.** Antes de declarar algo «no verificado» se intenta correrlo, y se anota el comando y el error exacto. «No lo corrí» no es una razón. *Estado: propuesta.*

### I-013 — La tabla de estado afirmaba más de lo que el test ejercita (31-dic-2026)

**Qué pasó.** Tras agregar el test de navegador, el README decía que se verificó «la cancelación (termina el worker y el motor sigue andando)». El test aborta a los 50 ms y no puede distinguir si el aborto cayó durante el SCF o durante la carga de occjs. También decía «el agua contra la misma referencia» cuando en el navegador sólo se contrasta energía, HOMO y LUMO, no el dipolo. Lo encontró la segunda revisión.

**Regla.** Cada afirmación de «verificado» en el README nombra la magnitud y el test que la ejercita; lo que el test no puede distinguir va a la lista de «sin verificar». *Estado: propuesta; hoy depende de la revisión.*

### I-014 — Un motor «validado» fallaba con casi cualquier fármaco y entró a `main` dos veces (31-dic-2026)

**Qué pasó.** `minimizeMmff94` minimizaba en tramos de 50 iteraciones. Medido: las llamadas sucesivas a OpenChemLib no acumulan, la energía final es la de las primeras 50 iteraciones y el código de retorno queda en 1. Toda molécula que necesite más de 50 iteraciones se informaba como no convergida y las herramientas fallaban: ibuprofeno, paracetamol, efavirenz, cafeína, clorpromazina, colesterol, adamantano. Una sola llamada con el tope entero devuelve código 0 en todas. El defecto entró con la tarea 1 y siguió latente al mergear la tarea 2 (pull request #8), que el controlador había verificado.

**Por qué no se detectó.** Los tests de la tarea 1 usaban benceno, etano y acetato, que convergen en menos de 50 iteraciones: justo los casos donde el defecto no se manifiesta. Los de la tarea 2 contrastaban xTB sobre geometrías de archivo y probaban la herramienta completa sólo con acetato. Nadie corrió una herramienta de punta a punta con una molécula tipo fármaco.

**Regla.** Cada motor tiene al menos un test que corre la función de la herramienta de punta a punta, desde el SMILES, con una molécula tipo fármaco. *Estado: en un test para geometría y energías electrónicas (`tests/engines/chemistry-3d.test.ts`, `tests/engines/electronica.test.ts`) y para PDBQT (`tests/browser/obabel.test.ts`); falta «Minimizar».*

### I-015 — La IA no leyó los issues abiertos y abrió un duplicado (31-dic-2026)

**Qué pasó.** Una sesión auditora abrió los issues #9 (el defecto de I-014) y #10 a las 11:19 y 11:20. El controlador encontró el mismo defecto por su cuenta y abrió el #11 a las 11:34, sin haber mirado la lista. Dimas lo señaló.

**Regla.** Antes de empezar una tarea y antes de abrir un issue se lee la lista de issues abiertos. *Estado: propuesta.*

### I-016 — Una energía que deja de bajar se tomó por el mínimo (31-dic-2026)

**Qué pasó.** El issue #9 diagnosticó que OpenChemLib «nunca devuelve 0 aunque la energía esté en su mínimo» y propuso aceptar la geometría cuando la energía deja de bajar. Medido sobre las siete moléculas del issue: la energía estancada queda entre 0,0004 y 1,27 kcal/mol por encima de la que el mismo motor alcanza en una sola llamada. El test propuesto fijaba como valor esperado `67,8015`, que es la energía a medio minimizar de la clorpromazina, tomada de la salida del propio módulo.

**Regla.** Que un valor no cambie entre corridas no prueba que sea el correcto: un mínimo se da por tal cuando lo confirma otra ruta de cálculo (otra forma de llamar al motor, u otra implementación). *Estado: propuesta.*

### I-017 — El plan justificaba un test con un pKa citado de memoria (31-dic-2026)

**Qué pasó.** El plan de la tarea 3 justificaba la carga −1 del ibuprofeno a pH 7,4 con «pKa 4,4», sin fuente. Es el mismo error que I-005, esta vez dentro del plan aprobado.

**Regla.** La de I-005, aplicada también al plan. En la tarea 3 la justificación pasó a ser la carga formal que asigna Open Babel 3.1.0 nativo a cada pH. *Estado: en un test (`tests/browser/obabel.test.ts`).*

### I-018 — La secuencia de llamadas «validada» escribía cargas en cero en otra compilación del mismo programa (31-dic-2026)

**Qué pasó.** Al generar la referencia de la tarea 3 con Open Babel 3.1.0 nativo y la secuencia de llamadas de ChEtool, la columna de cargas del PDBQT salió toda en cero: el escritor no calcula cargas, escribe las que el objeto ya tenga percibidas. La compilación WebAssembly sí las escribe. Además, las cargas percibidas coinciden con el modelo `gasteiger` de Open Babel en moléculas neutras y difieren de él hasta en 0,31 e en el anión, así que la etiqueta «Gasteiger» que pedía el plan afirmaba más de lo medido.

**Regla.** Una etiqueta de método se respalda con una medición contra otra implementación en al menos un caso neutro y uno iónico. Si no coincide en todos, la etiqueta dice lo que se midió. *Estado: en un test (`tests/browser/obabel.test.ts`). El 31-dic-2026 Dimas decidió que la etiqueta sea «Gasteiger» por ahora; lo medido para los iones viaja al lado, en `PDBQT_CHARGE_MODEL_DESCRIPCION`, y un test impide que la etiqueta aparezca sin esa salvedad en las descripciones.*

### I-019 — Al quitar un dominio se fue también el harness (31-dic-2026)

**Qué pasó.** Dimas ordenó «saca todo lo de docking» y, consultado por el borde, «seguí como te parezca con lo demás». Claude resolvió por su cuenta, en la rama `quitar-docking` (issue #19), borrar además el archivo de criterios editable con su hash (`src/lib/criteria.ts`), los nueve interlocks de campaña (`src/lib/interlocks.ts`), sus modales y la declaración de protonación, con el argumento de que todos sus umbrales eran de docking. Dos revisiones independientes juzgaron la rama contra ese alcance y no lo objetaron. Dimas lo frenó a las 14:22: los umbrales eran de docking, pero el mecanismo (criterios versionados, controles que bloquean, declaraciones obligatorias, trazabilidad de condiciones) es el harness que le da valor a la herramienta, para la IA y para el usuario. Nada de esto llegó a `main`.

**Regla.** Antes de borrar un dominio se separa por escrito mecanismo de contenido: el contenido propio del dominio se quita; el mecanismo de control (criterios con hash, interlocks, declaraciones, auditoría, procedencia, control de cambios) no se quita sin una orden que lo nombre. Una delegación abierta («seguí como te parezca») no alcanza para borrar un control. Si un control queda sin reglas vigentes, se lo deja armado y se lleva al dueño la pregunta de qué reglas van. *Estado: en código y en test. El harness volvió en la rama `quitar-docking` con las reglas S1–S3 del diseño aprobado (`docs/superpowers/specs/2026-12-31-harness-solubilidad-design.md`); `tests/harness.test.ts` falla si una campaña nueva no trae el archivo de criterios o si un veredicto no registra su hash.*

### I-020 — La descripción del producto prometía controles que no corren (31-dic-2026)

**Qué pasó.** Claude escribió en el README una sección «Qué es» (commit `3eca648`) y se la mostró a Dimas, que la aprobó. Decía que lo que el auditor rechaza «no se cita», que el chat «cita de dónde sale cada número» y que sin ionización declarada «no hay número». Las dos primeras son reglas del prompt que la interfaz acompaña, no bloqueos en código; la tercera omitía que una omisión con constancia sí deja calcular. La revisión independiente de la rama `ia-propone` lo marcó como hallazgo importante: es la primera regla del proyecto (ninguna etiqueta nombra algo que no corre), violada en el texto que describe el proyecto.

**Regla.** Un texto que describe qué hace el producto (README, manual, descripción de un PR) se contrasta contra el código antes de mostrárselo al dueño, y distingue «lo impone el código» de «se lo exige el prompt al modelo». La aprobación del dueño sobre un texto no reemplaza ese contraste: él aprueba la idea, no verifica el código. *Estado: en un test (`tests/propuestas-correccion.test.ts`, «no dice que lo rechazado «no se cita» sin la salvedad de que es una regla impuesta al modelo»).*

### I-021 — Se le dijo al dueño que la app «ya lee TOML» sin mirar qué TOML lee (31-dic-2026)

**Qué pasó.** Al proponer TOML para métodos y experimentos (issue #6), Claude le dijo a Dimas que «la app ya lee y edita TOML conservando los comentarios, así que no suma una dependencia». Lo dijo a partir de saber que existía `parseCriteriaToml`, sin abrirlo. Al escribir el diseño lo abrió: es un lector hecho a mano que sólo entiende secciones y líneas `clave = valor`; no lee listas de tablas, que es lo que necesita un experimento. La frase era cierta para `criterios.toml` y falsa para lo que se estaba proponiendo, y con ella Dimas evaluó la propuesta. Se detectó antes de implementar; el diseño plantea la dependencia (`smol-toml`) como decisión del dueño.

**Regla.** Una afirmación sobre lo que el código «ya hace», usada como argumento de una propuesta al dueño, se verifica abriendo ese código antes de decirla, y se dice con su alcance («lee este subconjunto»). Vale para el chat igual que I-020 vale para los textos escritos. *Estado: de palabra.*

### I-022 — El plan de métodos y experimentos afirmaba cosas del código que nadie había verificado (31-dic-2026)

**Qué pasó.** El plan que escribió Claude y aprobó Dimas tenía cuatro defectos, y los detectaron los implementadores y los revisores, no el coordinador: (1) mandaba una guarda nueva (la pantalla principal, `App.tsx`, no llama a las funciones de cálculo) que contradecía un test de control existente que exigía lo contrario; (2) el cruce previo del plan dio por cierto que no pueden correr dos pasos a la vez, y el chat y el panel sí pueden; (3) definía los tipos de muestra de un método como la intersección de los que admiten sus pasos, lo que producía métodos que fallaban con un tipo que decían admitir; (4) decía que la energía electrónica no tenía parámetros, y usa la semilla del confórmero. Ninguno llegó a `main`: los tests existentes y las revisiones los frenaron. Dos tests de control existentes se modificaron con autorización del coordinador, trasladando o ampliando el control y no aflojándolo: `tests/harness.test.ts` («App.tsx no llama a los motores sin gobernar» y «los interlocks activos son exactamente…») y `tests/campanas-viejas.test.ts` (lista de tipos vigentes).

**Regla.** Antes de despachar la primera tarea de un plan, el cruce previo busca en `tests/` y en `src/` cada cadena, nombre o supuesto que el plan exige o prohíbe (guardas de fuente, listas exhaustivas, «no puede pasar X») y lo verifica abriendo el código; un supuesto no verificado se escribe en el plan como supuesto. *Estado: de palabra.*

**Revisión final de la rama.** La revisión de toda la rama encontró cuatro defectos más que ninguna revisión por tarea había visto: (F1) el lector aceptaba una comparación con números en un paso bloqueado o no corrido y en experimentos que no son repeticiones; (F2) un paso cuya entrada no salió de ese experimento se grababa «desde la muestra», y repetirlo corría otra cosa o fallaba; (F3) el `.mol` de salida registraba una semilla que el motor no había usado; (F4) una referencia vieja a la campaña podía hacer que la cola de registro perdiera un paso o duplicara un experimento. La nota del coordinador en el registro de la ejecución que daba ese riesgo por descartado («la fusión no borra») era falsa. Se agrega a la regla: una nota del coordinador que descarta un riesgo se escribe con la evidencia que la sostiene (archivo y línea), o se deja como riesgo abierto.

## Cambios de alcance

Decisiones de Dimas que cambian qué se construye. No son incidentes; se anotan para que el historial explique por qué quedó código sin uso.

### 31-dic-2026, 12:10 — Se descarta el docking; el foco pasa a la solubilidad

- **Qué se decidió.** No se hace el docking real (tareas 4 y 5 del plan de la etapa 0, issues #3 y #4). La herramienta de docking, cuyo motor no es AutoDock Vina, se deshabilita sin borrar código (#16). El trabajo se orienta a problemas de solubilidad como primer diferencial.
- **Qué queda sin uso.** «Preparar PDBQT» con Open Babel (tarea 3, mergeada ese mismo día) pierde a su único consumidor; el generador de PDBQT propio (#14) pierde su motivo mientras el docking siga descartado.
- **Qué queda inconsistente y hay que decidir.** La campaña de demostración precargada (`src/data/tpCampaign.ts`) sigue llamando al motor falso al cargarse y genera archivos con la etiqueta de Vina. La interfaz y los interlocks siguen siendo los de una campaña de docking.
- **Qué no está decidido.** El método de solubilidad y los datos contra los que se valida.

### 31-dic-2026, 13:35 — Se quita todo lo de docking, incluidos PDBQT y Open Babel

- **Qué se decidió.** Dimas ordena sacar del código todo lo de docking, no sólo deshabilitarlo: «saca todo lo de docking», incluida la preparación de PDBQT y Open Babel, porque el PDBQT sólo sirve para docking. Issue [#19](https://github.com/dimacio/demos_computacional/issues/19); el producto queda enfocado en solubilidad.
- **Qué salió.** El motor falso `runLocalDocking` y toda la cadena que colgaba de él: lectura de `.dlg` (clusters, poses, RMSD), interacciones, mapa de contactos, comparación contra el control nulo, ranking de ligandos, cajas, la campaña de demostración precargada (`src/data/tpCampaign.ts` queda sólo con el catálogo de herramientas y los dos archivos precargados), los nueve interlocks de campaña (`src/lib/interlocks.ts`), la vista «Selección para MD», los encargos externos (dinámica molecular y MM-GBSA), «Proponer modificaciones», el motor de Open Babel (`src/engines/obabel.ts`, `public/lib/openbabel/`) y `preparePdbqtFromLigand`. El visor 3D quedó reducido a mostrar una molécula sola (el confórmero `.mol`), que es lo único que sigue corriendo.
- **Qué quedó.** Conformador y MMFF94 (OpenChemLib), GFN2-xTB (occjs), el árbol de archivos con procedencia y hash, el auditor por contenido, la cita por archivo y línea, el chat con herramientas y las herramientas de cuaderno.
- **Qué quedó inconsistente.** `criterios_campana.toml` y `src/lib/criteria.ts` seguían declarando umbrales de go/no-go de docking sin gobernar ningún control; salieron en la ronda 1 de correcciones (ver abajo).
- **Dónde está lo borrado.** Último commit con docking: `2939505`. Nada se perdió: está en el historial.

### 31-dic-2026, 16:20 — Ronda 1 de correcciones del recorte (revisión independiente)

- **Qué pasó.** La revisión independiente rechazó el primer recorte: la interfaz y el chat seguían mostrando los umbrales de go/no-go de la etapa anterior a través de `criterios_campana.toml`, y quedaban restos (el rótulo «Receptor» en la descarga de bases públicas, un placeholder que nombraba el formato de resultados, nombres de funciones con «Interlock», estados y funciones sin consumidor).
- **Qué se hizo.** Salió toda la maquinaria de criterios (`src/lib/criteria.ts`, su vista en el inspector, su hallazgo en el auditor y su tipo de archivo); salió la descarga de receptores de RCSB PDB (cliente, modal y endpoint del servidor) y el tipo de archivo `pdb`, que quedaba sin consumidor; el barrido de ausencia pasó a cubrir también el formato de resultados, los interlocks, los umbrales y el receptor.
- **Qué se agregó.** El modelo ahora recibe las discrepancias del auditor (`src/lib/contextoArchivos.ts`): es lo que la regla 4 del prompt le exige declarar antes de citar un archivo rechazado, y antes no las veía. Las campañas guardadas antes del recorte se abren filtrando los archivos de tipos retirados, con aviso visible de cuántos y cuáles.
- **Regla que deja.** Quitar una herramienta no alcanza: hay que seguir el rastro de lo que la configuraba (archivos de criterios, descargas, etiquetas de la interfaz y textos de ayuda), porque es lo que el usuario sigue viendo.

### 31-dic-2026, 17:40 — Ronda 2: los archivos de la etapa anterior no se borran

- **Qué pasó.** La re-revisión marcó un crítico en lo hecho en la ronda 1: filtrar los archivos de tipos retirados al abrir una campaña no alcanzaba, porque cualquier gesto del usuario (marcar una casilla, mandar un mensaje, correr una herramienta) dispara un autoguardado de la campaña ya filtrada. Resultado: se borraban del navegador sin que nadie lo decidiera, y el aviso que decía «no se borraron de tu exportación» era falso.
- **Qué se hizo.** Los archivos retirados se apartan en el propio registro de la campaña (`archivosRetirados`): no se muestran, no van al chat, no se auditan y ninguna herramienta los toca, pero se guardan y se exportan tal cual. `saveCampaign` además conserva lo que ya estaba guardado aunque el objeto que llega no lo traiga (la app no tiene ninguna forma de borrarlos, así que guardar nunca puede significar borrarlos). El aviso ahora dice la verdad: cuántos, de qué tipos, que siguen guardados acá y en la exportación, y que para abrirlos hace falta la versión anterior (commit 2939505).
- **Cómo se probó.** En Chromium, contra el IndexedDB real: guardar una campaña vieja, abrirla, editarla (autoguardado), reabrirla y comprobar que el archivo retirado sigue byte a byte; abrir y guardar tres veces sin duplicar ni anidar; el camino de arranque que agrega el manual de ayuda; exportar e importar; y guardar un objeto al que se le sacó el campo.
- **Regla que deja.** Un filtro de lectura sobre datos que se autoguardan es un borrado diferido. Si algo se oculta pero se conserva, la prueba tiene que ser el viaje completo por el almacenamiento real, no la función pura.

### 31-dic-2026, 15:24 — Alcance del control de ionización (S1)

- **Qué se decidió.** (a) Una estructura con carga formal y sin grupo ionizable detectado (piridinio, amonio cuaternario, N-óxido) también pide constancia antes de calcular (issue #21). (b) Fosfatos con dos cargas, grupos iguales en estados distintos, betaínas y sales con contraión **siguen bloqueados**: «por ahora que no entren»; no se rehace la declaración grupo por grupo con carga propia.
- **Por qué.** Dimas prevé cambiar más adelante a un motor que maneje mejor las cargas; hasta entonces el control falla del lado seguro.
- **Qué queda sin poder calcularse.** Los casos de (b). El catálogo heredado tampoco detecta piridinas, imidazoles ni anilinas neutras: se calculan sin ventana.

### 31-dic-2026, 15:52 — La IA puede proponer; nunca aplica (issue #23)

- **Qué se decidió.** Dimas decide que la IA del chat puede proponer declaraciones de ionización, cambios de criterios y reglas nuevas («Las dos», 15:52; «La IA puede proponer reglas»). La IA nunca aplica: cada propuesta queda pendiente hasta que el usuario la acepta o la rechaza. Todo queda registrado —pendiente, aceptada, rechazada o inválida, con motivo— porque el proyecto está en etapa de depuración («Así está bien. Estamos en una etapa de debugging así que mejor que todo quede registrado», 15:54). Diseño: `docs/superpowers/specs/2026-12-31-ia-propone-design.md`.
- **Qué se construyó.** El registro de propuestas en la campaña (`src/lib/propuestas.ts`), las tres funciones del modelo que sólo registran (`proponer_ionizacion`, `proponer_criterio`, `proponer_regla`) y el panel «Propuestas» de la barra superior, con el contador de pendientes, desde donde el usuario revisa, acepta o rechaza (`src/components/PropuestasPanel.tsx`, `src/lib/propuestasUi.ts`). La propuesta de ionización se revisa en la ventana de S1 de siempre, marcada «Propuesta por la IA»; la de criterio cambia `criterios.toml` sólo si el usuario acepta y el archivo no cambió desde que se propuso; la de regla, aceptada, queda como pedido de desarrollo y no cambia ningún comportamiento.
- **Qué no puede la IA.** Proponer omitir una declaración (un campo con ese sentido invalida la propuesta), proponer claves nuevas de criterios ni destrabar lo que S1 bloquea por diseño (sales y mezclas con especies cargadas).
- **Qué queda abierto.** Las reglas propuestas son pedidos: ninguna corre hasta que se programe y se pruebe como S1–S3.

### 31-dic-2026, 17:26 a 17:47 — Métodos y experimentos: grabar y repetir (issue #6)

- **Qué se decidió.** Dimas, en el chat, el 31-dic-2026: (17:26) los métodos y los experimentos tienen que ser recursos activables; (17:33) «activable» es poder volver a ejecutarlos como una sola operación, como una macro, y pueden estar en fuentes porque son posibles insumos, en un formato tipo JSON o TOML; (17:34) al repetir un experimento cuando cambiaron los criterios o el motor, la app se niega a correr hasta que el usuario confirme que acepta las diferencias; (17:35) la primera versión se construye sobre los pasos que ya existen y la solvatación se suma después; (17:37) el enfoque elegido es grabar y repetir; (17:47) aprobó el diseño con `smol-toml` 1.9.1 como dependencia nueva («ok»). El plan se aprobó a las 18:14.
- **Qué se construyó.** Cada paso de cálculo se graba solo en un experimento de su muestra, con el motor (nombre y versión leídos de la librería instalada), los parámetros, los criterios, la ionización y los veredictos; la regla R1 antes de repetir; la comparación valor por valor, sin tolerancia; guardar un experimento como método y aplicar un método a otra muestra, sin saltear S1 ni S3. Diseño: `docs/superpowers/specs/2026-12-31-metodos-experimentos-design.md`. Medición de una repetición sobre etanol, con lo que dio: `docs/validacion/repeticion-experimentos.md`.
- **Las ocho decisiones del coordinador durante la implementación** (listadas con su motivo al final del diseño, pendientes de revisión del dueño): una entrada de la comparación puede traer sólo un lado; `tipoMuestra` de un método se acota por los parámetros usados; las claves de parámetros son exactas en toda cadena; R1 no compara `declaredAt`; un experimento que la app no escribió no se continúa; un paso bloqueado que no se pudo grabar deja un aviso; los pasos se registran por una cola serializada porque el chat y el panel pueden correr a la vez; los parámetros registrados son sólo los que la herramienta usa con esa entrada.
- **Qué no se hizo.** El chat no repite experimentos ni aplica métodos (no existe la función del modelo); una repetición en curso no se puede cancelar; las salidas calculadas antes de este cambio no tienen experimento; no hay solvatación ni reglas S4–S9.
- **Incidente asociado.** I-022, arriba: el plan afirmaba cosas del código que nadie había verificado.

## Mediciones previas a la etapa 0

Hechas el 31-dic-2026 para saber si los tests del plan se podían correr.

| Qué | Resultado |
|---|---|
| GFN2-xTB nativo disponible | Sí: `tblite` 0.8.0 por `pip` |
| Agua, geometría experimental (r = 0,9572 Å, ángulo 104,52°), energía total GFN2-xTB con `tblite` | −5,070369444 Eh |
| La misma geometría con `@peterspackman/occjs` 0.9.7 (`totalEnergy`) | −5,070369218 Eh |
| Diferencia | 2,3 × 10⁻⁷ Eh, contra una tolerancia declarada en el plan de 1 × 10⁻⁵ Eh |
| Chromium para tests en navegador | Se pudo instalar (Playwright, `chromium-headless-shell` 1260) |

Es un solo sistema y una sola corrida: alcanza para decir que la referencia existe y que el orden de magnitud de la diferencia es el esperado, no para dar por validado el motor.
