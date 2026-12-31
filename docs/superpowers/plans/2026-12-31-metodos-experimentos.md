# Métodos y experimentos: grabar y repetir — plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Que cada cálculo quede grabado en un archivo de experimento que se puede repetir entero con una operación, con un control (`R1`) que se niega a repetir si cambió algo hasta que el usuario lo confirme, y que de un experimento se pueda sacar un método aplicable a otra muestra.

**Architecture:** Un módulo nuevo `src/lib/experimentos/` con cuatro piezas puras: `formato.ts` (tipos, lectura estricta y escritura en TOML), `ejecutor.ts` (corre un paso por las funciones gobernadas de `src/lib/calculos.ts` y devuelve archivo de salida más registro del paso), `registro.ts` (agrega pasos al experimento de una muestra y lleva la lista de huellas escritas por la app) y `repeticion.ts` (regla `R1`, repetir, comparar, métodos). `src/App.tsx` deja de armar los cuatro pasos a mano y llama al ejecutor; la interfaz sólo agrega tres acciones y una ventana.

**Tech Stack:** TypeScript, React 19, Vite 8, Vitest (proyectos `node` y `browser`), IndexedDB. Dependencia nueva: `smol-toml` 1.9.1 (BSD-3-Clause), aprobada por el dueño. `npm install --legacy-peer-deps`.

**Spec:** `docs/superpowers/specs/2026-12-31-metodos-experimentos-design.md`

## Global Constraints

- Ninguna etiqueta, texto, manual o prompt nombra un método o control que no corre.
- Si un motor no carga o un cálculo no converge, la herramienta falla nombrando cuál. Nunca devuelve un número de un método sustituto. Un paso bloqueado o sin convergencia no deja ningún número en el experimento.
- El valor esperado de un test no sale de la salida del módulo que se testea: sale de una fuente externa citada en el test (hashes con `node:crypto`; versiones leídas de `node_modules/<paquete>/package.json`; TOML de ejemplo y estructura esperada escritos a mano en el test).
- No se declara ninguna tolerancia: la comparación de una repetición es «idéntico» o «difiere», con los dos valores.
- Aplicar un método o repetir un experimento nunca saltea S1 ni S3. Un método no lleva declaración de ionización, constancia ni omisión.
- Un parámetro que figura en un método o experimento se le pasa al motor. Clave desconocida, faltante o de tipo equivocado es un error que nombra archivo, clave y qué se esperaba; nunca un valor por defecto silencioso.
- La versión de un motor se lee de la librería instalada, no se escribe a mano.
- No se modifica ningún test existente salvo que el plan lo nombre; si hace falta, se informa cuál y por qué antes de tocarlo. No se toca `parseCriteriaToml`, el catálogo de grupos ni la lógica de S1–S3.
- El chat no repite experimentos ni aplica métodos: ninguna función del modelo en `server.ts` llama a `repetirExperimento` ni a `aplicarMetodo`.
- TDD: cada test primero en rojo. Textos, nombres de archivo de usuario y commits en español.
- Verificación de cada tarea: `npm test` y `npm run lint`; la última además `npm run test:browser` y `npx vite build`.

## Review Focus

1. Experimento editado a mano o traído de otra campaña (su SHA-256 no está en la lista de la campaña) → `R1` lo lista como «origen no verificable» y no corre sin confirmación. (Tareas 4 y 5)
2. La muestra del experimento fue borrada → repetir falla con un error que la nombra; no hay ventana de confirmación ni corre ningún paso. (Tarea 5)
3. TOML de método o experimento con clave desconocida, herramienta desconocida, tipo equivocado o `formato` de otra versión → error con archivo, clave y lo esperado; el archivo se ve en el árbol pero no ofrece repetir ni aplicar. (Tarea 2)
4. Un paso se bloquea a mitad de una repetición (S1 o S3) → la repetición se detiene, el experimento nuevo registra el bloqueo sin números y los pasos siguientes figuran `no_corrido`. (Tarea 5)
5. Campaña guardada antes de este cambio (sin lista de huellas; salidas sin motor registrado) → carga sin error; no se le inventan experimentos; sus salidas no generan diferencias falsas porque no pertenecen a ningún experimento. (Tarea 4)

---

### Task 1: Motor y parámetros registrados en cada salida

**Files:**
- Create: `src/engines/versiones.ts`
- Modify: `src/lib/chemistry.ts`, `src/lib/calculos.ts`, `src/lib/harnessContenido.ts`
- Test: `tests/motores-registrados.test.ts`

**Interfaces:**
- Produces:
  - `interface MotorRegistrado { nombre: string; version: string }`
  - `const MOTORES: { openchemlib: MotorRegistrado; occjs: MotorRegistrado }` — `version` tomada del paquete instalado.
  - `interface ParametrosPaso { semilla: number; max_iteraciones: number }` y `const PARAMETROS_POR_DEFECTO: ParametrosPaso` = `{ semilla: 42, max_iteraciones: 4000 }` (los valores que hoy están fijos: `CONFORMER_SEED` en `chemistry.ts`, `MAX_ITERACIONES` en `ocl3d.ts`).
  - `ContextoCalculo` gana `parametros?: Partial<ParametrosPaso>`.
  - `SalidaGobernada` gana `motores: MotorRegistrado[]` y `parametros: ParametrosPaso` (los efectivos). `BloqueHarness` gana `motores?: MotorRegistrado[]` y `parametros?: ParametrosPaso` (opcionales: los archivos viejos no los traen).
  - `calcularDescriptores(smiles: string, ctx: ContextoCalculo): ComputedDescriptors & { motores: MotorRegistrado[] }` en `calculos.ts` — no aplica ningún interlock (hoy tampoco); sólo agrega el motor.
- Motores por herramienta: `descriptors`, `geometry_3d`, `minimize` → `[MOTORES.openchemlib]`; `electronic` → `[MOTORES.openchemlib, MOTORES.occjs]`.

- [ ] **Step 1: Tests en rojo** (`tests/motores-registrados.test.ts`)
  - `MOTORES.openchemlib.version` es igual al campo `version` leído con `node:fs` de `node_modules/openchemlib/package.json`; lo mismo `MOTORES.occjs` con `node_modules/@peterspackman/occjs/package.json`.
  - `XTB_METHOD` (`src/engines/xtb.ts`) contiene `MOTORES.occjs.version`.
  - `calcularGeometria3D('CCO', 'etanol', ctx)` devuelve `motores` igual a `[MOTORES.openchemlib]` y `parametros` igual a `{ semilla: 42, max_iteraciones: 4000 }`; `leerHarnessDeMol(molBlock)` devuelve esos mismos `motores` y `parametros`.
  - Con `ctx.parametros = { semilla: 7 }`, `parametros.semilla` es 7 y el `molBlock` es distinto del obtenido con semilla 42 (prueba de que el parámetro llega al motor; no compara contra un valor esperado).
  - `minimizarGeometria` con `ctx.parametros = { max_iteraciones: 1 }` sobre un confórmero sin minimizar: falla con S3 o devuelve `iterationsUpperBound` 1 (lo que haga el motor; el test afirma que el tope usado es 1, no 4000).
  - Un `.mol` sin las propiedades nuevas (fixture escrito a mano con sólo `IONIZACION`, `HARNESS_CRITERIOS`, `HARNESS_VEREDICTOS`) se lee sin error, con `motores` y `parametros` indefinidos.
- [ ] **Step 2:** Correr `npx vitest run --project node tests/motores-registrados.test.ts`. Esperado: FALLA (no existe `versiones.ts`).
- [ ] **Step 3:** Implementar. `generate3DConformerMol`, `minimizeGeometry3D` y `computeElectronicProperties` reciben un último argumento opcional `parametros?: Partial<ParametrosPaso>` y lo pasan a `generateConformer(smiles, semilla)` y `minimizeMmff94(molfile, { maxIterations })`. La versión se obtiene importando el `package.json` del paquete o por un `define` de Vite; lo que se elija tiene que funcionar igual en Vitest `node`, Vitest `browser` y `vite build`.
- [ ] **Step 4:** `npm test` y `npm run lint`. Esperado: pasan, incluidos los tests existentes sin modificar.
- [ ] **Step 5:** Commit.

### Task 2: Formato de experimento y de método

**Files:**
- Create: `src/lib/experimentos/formato.ts`
- Modify: `package.json` (dependencia `smol-toml` `1.9.1`), `LICENCIAS.md` (fila nueva), `src/types/workspace.ts` (`FileKind` gana `'experiment' | 'method'`), `src/lib/storage.ts` (`KINDS_VIGENTES`), `src/lib/provenance.ts` (`auditFileContent` para los dos tipos: «aceptado» si se lee, «rechazado» con el error de lectura si no)
- Test: `tests/experimentos-formato.test.ts`

**Interfaces:**
- Produces:

```ts
export const FORMATO_VIGENTE = 1;
export type IdHerramienta = 'descriptors' | 'geometry_3d' | 'minimize' | 'electronic';
export type EntradaPaso = { tipo: 'muestra' } | { tipo: 'paso'; numero: number }; // numero: 1-based, anterior al propio
export interface ArchivoRef { nombre: string; sha256: string }
export interface PasoMetodo { herramienta: IdHerramienta; entrada: EntradaPaso; parametros: Partial<ParametrosPaso> }
export interface PasoRegistrado extends PasoMetodo {
  estado: 'ok' | 'bloqueado' | 'no_corrido';
  fecha: string;
  entradaArchivo?: ArchivoRef;            // ausente sólo en no_corrido
  motores: MotorRegistrado[];
  criterios: ArchivoRef;
  ionizacion?: RegistroIonizacion;        // ausente en descriptors y en no_corrido
  veredictos: VeredictoInterlock[];
  salida?: ArchivoRef & { valores: Record<string, number> };  // sólo en estado ok
  comparacion?: Array<{ clave: string; original: number; nuevo: number; identico: boolean }>; // sólo en repeticiones
}
export type OrigenExperimento =
  | { tipo: 'suelto' }
  | { tipo: 'repeticion'; de: ArchivoRef }
  | { tipo: 'metodo'; metodo: ArchivoRef };
export interface DiferenciaR1 { que: 'criterios' | 'motor' | 'muestra' | 'ionizacion' | 'origen'; paso?: number; registrado: string; vigente: string }
export interface Experimento {
  formato: number; creado: string; muestra: ArchivoRef & { tipo: 'smiles' | 'mol3d' };
  origen: OrigenExperimento;
  constanciaR1?: { fecha: string; diferencias: DiferenciaR1[] };
  pasos: PasoRegistrado[];
}
export interface Metodo { formato: number; creado: string; derivadoDe?: ArchivoRef; tipoMuestra: Array<'smiles' | 'mol3d'>; pasos: PasoMetodo[] }
export class ErrorDeFormato extends Error { archivo: string; clave: string; esperado: string }
export function serializarExperimento(e: Experimento): string;
export function leerExperimento(texto: string, nombreArchivo: string): Experimento; // tira ErrorDeFormato
export function serializarMetodo(m: Metodo): string;
export function leerMetodo(texto: string, nombreArchivo: string): Metodo;           // tira ErrorDeFormato
```

- Reglas de lectura: `formato` distinto de `FORMATO_VIGENTE` → error; herramienta fuera de `IdHerramienta` → error; `entrada.numero` que no apunta a un paso anterior → error; `estado: 'ok'` sin `salida`, o `salida` con estado distinto de `ok` → error; cualquier clave que el tipo no define → error; `parametros` con clave que no sea `semilla` o `max_iteraciones`, o con valor no entero positivo → error. Un método cuyos pasos incluyen `ionizacion` o cualquier clave de `PasoRegistrado` que no sea de `PasoMetodo` → error (un método no lleva declaración).
- `salida.valores`: todos los campos numéricos de primer nivel del resultado del paso, sin el bloque del harness (para `geometry_3d`: `mmff94Energy`; para `minimize`: `initialEnergy`, `finalEnergy`, `deltaEnergy`, `rmsdShift`; para `electronic` y `descriptors`: sus campos numéricos de primer nivel).

- [ ] **Step 1: Tests en rojo**
  - Un TOML de experimento escrito a mano en el test (dos pasos: `geometry_3d` sobre la muestra, `minimize` sobre el paso 1, con comentarios `#`) se lee a una estructura igual a un objeto escrito a mano en el test.
  - Ida y vuelta: `leerExperimento(serializarExperimento(e))` es igual a `e` para un `e` con un paso `ok`, uno `bloqueado` (sin `salida`) y uno `no_corrido`; lo mismo para un método.
  - Un caso por cada regla de lectura de arriba; cada uno verifica `ErrorDeFormato` con `archivo`, `clave` y `esperado` no vacíos y la clave nombrada.
  - Clave repetida en el TOML → error (lo da la librería; el test lo fija).
  - `auditFileContent('x.experimento.toml', 'experiment', bytes)` rechaza con el mensaje del error de formato para un archivo inválido y acepta uno válido.
  - Un archivo `experiment` marcado como contexto llega al modelo como texto por la misma vía que los demás (`armarArchivoParaModelo` en `src/lib/contextoArchivos.ts`), sin tratamiento especial.
  - `LICENCIAS.md` tiene una fila `smol-toml` cuya versión coincide con `node_modules/smol-toml/package.json` y cuya licencia coincide con el campo `license` de ese mismo archivo.
- [ ] **Step 2:** Correr el archivo de test. Esperado: FALLA.
- [ ] **Step 3:** `npm install --legacy-peer-deps smol-toml@1.9.1 --save-exact`; implementar. La validación de claves es propia (la librería sólo interpreta); el orden de claves al escribir es fijo para que dos escrituras del mismo contenido den el mismo texto.
- [ ] **Step 4:** `npm test`, `npm run lint`. Esperado: pasan.
- [ ] **Step 5:** Commit.

### Task 3: Ejecutor de pasos fuera de la interfaz

**Files:**
- Create: `src/lib/experimentos/ejecutor.ts`
- Modify: `src/App.tsx` (los cuatro bloques `descriptors`, `geometry_3d`, `minimize`, `electronic` de `executeToolAction` pasan a llamar al ejecutor)
- Test: `tests/experimentos-ejecutor.test.ts`

**Interfaces:**
- Consumes: Task 1 (`calcular*`, `MOTORES`, `ParametrosPaso`), Task 2 (`PasoRegistrado`, `EntradaPaso`, `IdHerramienta`).
- Produces:

```ts
export const TIPOS_ADMITIDOS: Record<IdHerramienta, Array<'smiles' | 'mol3d'>>; // los mismos que hoy pasa cada bloque a pickFile
export interface ResultadoPaso {
  archivo: { nombre: string; kind: FileKind; bytes: Uint8Array };
  resumen: string;                 // el mismo texto que hoy arma App.tsx para cada herramienta
  veredictos: VeredictoInterlock[];
  registro: PasoRegistrado;        // estado 'ok'
}
export class PasoBloqueado extends Error { causa: InterlockError; registro: PasoRegistrado } // estado 'bloqueado', sin salida
export function ejecutarPaso(
  herramienta: IdHerramienta, entrada: WorkspaceFile, entradaPaso: EntradaPaso,
  ctx: { files: WorkspaceFile[]; parametros?: Partial<ParametrosPaso>; signal?: AbortSignal; ahora?: string; sufijo?: string }
): Promise<ResultadoPaso>;
```

- Nombres de salida: los de hoy (`${base}_conf3d.mol`, `${base}_minimizado.mol`, `${base}_electronica.json`, `${base}_descriptores.json`), con `ctx.sufijo` insertado antes de la extensión cuando viene.
- Un `InterlockError` del cálculo sale envuelto en `PasoBloqueado` con su `registro`; cualquier otro error sale tal cual (no hay registro de paso para un fallo que no es de un control).
- `sha256` de la salida: de los bytes que se devuelven.

- [ ] **Step 1: Tests en rojo**
  - `ejecutarPaso('geometry_3d', archivoSmiles('CCO'), { tipo: 'muestra' }, ctx)`: `archivo.nombre` termina en `_conf3d.mol`; `registro.estado` es `ok`; `registro.salida.sha256` es igual al SHA-256 de `archivo.bytes` calculado con `node:crypto`; `registro.motores` es `[MOTORES.openchemlib]`; `registro.criterios.sha256` es el SHA-256 del archivo de criterios del `ctx` calculado con `node:crypto`.
  - Muestra con grupo ionizable sin declaración (ácido acético, `CC(=O)O`) → rechaza con `PasoBloqueado`; `registro.estado` es `bloqueado`, no tiene `salida`, y `registro.veredictos[0].regla` es `S1`.
  - `ejecutarPaso('minimize', archivoSmilesSinTipoAdmitido…)`: con un archivo de tipo no admitido (`descriptors`) → error que nombra la herramienta y el tipo; no es `PasoBloqueado`.
  - `resumen` de cada herramienta coincide con el formato de hoy (expresión regular por herramienta, copiada de las cadenas actuales de `App.tsx`).
  - Guarda de fuente: `src/App.tsx` ya no contiene llamadas directas a `calcularGeometria3D(`, `minimizarGeometria(`, `calcularElectronica(` ni `computeDescriptorsFromSmiles(`.
- [ ] **Step 2:** Correr. Esperado: FALLA.
- [ ] **Step 3:** Implementar y recablear `App.tsx`. El comportamiento visible no cambia: mismos archivos, mismos textos, misma ventana de S1 (`ejecutarDesdePanel` reconoce `PasoBloqueado` desempaquetando `causa`), mismo `registrarIntentoBloqueado`.
- [ ] **Step 4:** `npm test`, `npm run lint`, `npm run test:browser`. Esperado: pasan sin tocar tests existentes.
- [ ] **Step 5:** Commit.

### Task 4: Grabar cada paso en el experimento de su muestra

**Files:**
- Create: `src/lib/experimentos/registro.ts`
- Modify: `src/types/workspace.ts` (`Campaign.experimentosEscritos?: string[]`), `src/lib/storage.ts` (normalizar a `[]`, exportar e importar), `src/App.tsx` (llamar al registro tras cada paso)
- Test: `tests/experimentos-registro.test.ts`, un caso en `tests/browser/`

**Interfaces:**
- Consumes: Task 2 (formato), Task 3 (`ResultadoPaso`, `PasoBloqueado`).
- Produces:

```ts
export function muestraDe(archivo: WorkspaceFile, files: WorkspaceFile[]): WorkspaceFile;
// sube por origin.parentFileIds[0] mientras el padre sea 'smiles' o 'mol3d'; un archivo sin padre es su propia muestra
export function nombreExperimentoSuelto(muestra: WorkspaceFile): string; // `${base}.experimento.toml`
export function registrarPaso(
  campana: Pick<Campaign, 'files' | 'experimentosEscritos'>, entrada: WorkspaceFile, registro: PasoRegistrado, ahora: string
): Promise<Pick<Campaign, 'files' | 'experimentosEscritos'>>;
export function escritoPorLaApp(archivo: WorkspaceFile, campana: Pick<Campaign, 'experimentosEscritos'>): boolean;
```

- `registrarPaso`: si existe el experimento suelto de la muestra y se lee, agrega el paso y produce una versión nueva del archivo (`version + 1`, `sha256` nuevo, mismo `id`); si no existe, lo crea (`kind: 'experiment'`, `origin.type: 'generated'`, `parentFileIds: [muestra.id]`). Agrega el SHA-256 nuevo a `experimentosEscritos`. `entrada` del paso: `{ tipo: 'muestra' }` si el archivo de entrada es la muestra; si no, `{ tipo: 'paso', numero }` del último paso `ok` cuya `salida.sha256` es el `sha256` de la entrada; si no hay tal paso, `{ tipo: 'muestra' }` con `entradaArchivo` del archivo real (queda dicho de qué archivo salió).
- Si el experimento suelto existe pero no se puede leer (editado a mano y roto), no se pisa: se crea `${base}.experimento-2.toml` (primer número libre) y se sigue ahí.
- En `App.tsx`: tras un `ResultadoPaso` y tras un `PasoBloqueado`, dentro del mismo `updateActiveCampaign` que agrega la salida o el intento bloqueado.

- [ ] **Step 1: Tests en rojo**
  - Tres pasos seguidos (geometría sobre la muestra, minimizar sobre la salida, electrónica sobre la muestra): un solo archivo de experimento con tres pasos; `entrada` del segundo es `{ tipo: 'paso', numero: 1 }`; versión 3; cada SHA-256 intermedio está en `experimentosEscritos`.
  - Paso bloqueado: se agrega con estado `bloqueado` y sin `salida`.
  - `muestraDe` de un `_minimizado.mol` derivado de un `_conf3d.mol` derivado de un `.smi` es el `.smi`.
  - Experimento suelto ilegible → no se modifica (mismo `sha256`), se crea el `-2`.
  - `escritoPorLaApp` es falso para un experimento cuyo contenido se editó (hash con `node:crypto` distinto) y para uno importado como `uploaded`.
  - Campaña sin `experimentosEscritos` (objeto escrito a mano como lo guardaba la versión anterior) → `normalizarCampanaCargada` la deja con `[]` y sin archivos de experimento nuevos. (Review Focus 5)
  - Navegador: guardar en IndexedDB, recargar, exportar e importar conserva el archivo de experimento y `experimentosEscritos`.
- [ ] **Step 2:** Correr. Esperado: FALLA.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** `npm test`, `npm run lint`, `npm run test:browser`.
- [ ] **Step 5:** Commit.

### Task 5: Regla R1, repetir y comparar

**Files:**
- Create: `src/lib/experimentos/repeticion.ts`
- Modify: `src/lib/harnessContenido.ts` (`ReglaActiva` gana `'R1'`), `src/lib/reglasActivas.ts` (entrada `R1`), `src/components/InterlockModals.tsx` (ventana de `R1`), `src/App.tsx` (acción «Repetir» en el inspector de un archivo `experiment`)
- Test: `tests/experimentos-repeticion.test.ts`, `tests/experimentos-ui.test.ts`

**Interfaces:**
- Consumes: Tasks 1–4.
- Produces:

```ts
export class MuestraAusente extends Error { muestra: ArchivoRef }
export function diferenciasR1(
  exp: Experimento, archivoExp: WorkspaceFile, campana: Pick<Campaign, 'files' | 'experimentosEscritos'>
): DiferenciaR1[]; // tira MuestraAusente si no hay archivo con el nombre de la muestra
export function repetirExperimento(
  archivoExp: WorkspaceFile, campana: Pick<Campaign, 'files' | 'experimentosEscritos'>,
  opts: { confirmacion?: { diferencias: DiferenciaR1[] }; signal?: AbortSignal; ahora: string }
): Promise<{ campana: Pick<Campaign, 'files' | 'experimentosEscritos'>; experimento: WorkspaceFile; detenidoEn?: number }>;
export function registrarRepeticionCancelada(files: WorkspaceFile[], archivoExpId: string, diferencias: DiferenciaR1[], ahora: string): WorkspaceFile[];
```

- `diferenciasR1` compara: SHA-256 del archivo de criterios vigente contra el de cada paso (una diferencia `criterios` por valor registrado distinto, no una por paso); `motores` de cada paso contra los de `MOTORES` para esa herramienta (paso sin motores → `registrado: 'motor sin registrar'`); SHA-256 de la muestra; declaración de ionización vigente de la muestra contra `pasos[0].ionizacion.declaracion` del primer paso que la tenga (comparación por `JSON.stringify` de la declaración con claves ordenadas); `escritoPorLaApp` falso → `{ que: 'origen', registrado: 'escrito por esta app', vigente: 'origen no verificable' }`.
- `repetirExperimento`: calcula las diferencias; si hay y `opts.confirmacion` falta o su lista no es igual a la calculada → tira `InterlockError` con veredicto `R1` «bloquea» cuyo motivo lista las diferencias. Si corre: ejecuta cada paso con `ejecutarPaso`, resolviendo la entrada (`muestra` → el archivo de la muestra; `paso N` → la salida nueva del paso N de esta repetición), con `sufijo` `_rep<k>` (k = primer número libre). Si un paso tira `PasoBloqueado`: lo registra y marca los restantes `no_corrido`, devuelve `detenidoEn`. Un paso cuya entrada es un paso bloqueado o no corrido queda `no_corrido`. Las salidas son archivos nuevos. Cada paso `ok` lleva `comparacion` contra `salida.valores` del paso original (clave por clave; `identico` es igualdad estricta de números; un paso original sin `salida` no lleva comparación). El experimento nuevo se llama `${base}.experimento_rep<k>.toml`, `origen: { tipo: 'repeticion', de: { nombre, sha256 del original al repetir } }`, lleva `constanciaR1` si hubo confirmación, y su hash entra a `experimentosEscritos`.
- Entrada `R1` de `INTERLOCKS_ACTIVOS`: `titulo` «Un experimento no se repite si cambiaron los criterios, el motor, la muestra o la ionización desde la corrida original, hasta que el usuario lo confirme viendo la lista»; `siNoSeCumple` dice que no corre ningún paso y que la marca de «escrito por esta app» detecta ediciones a mano pero no es una firma; `gobierna: ['repetir_experimento']`.

- [ ] **Step 1: Tests en rojo**
  - Sin cambios desde la corrida original → `diferenciasR1` es `[]` y `repetirExperimento` corre sin `confirmacion`; el experimento nuevo no tiene `constanciaR1` y `origen.de.sha256` es el SHA-256 del original calculado con `node:crypto`.
  - Una diferencia por cada causa, cada una en su test: criterios editados (pH 7.4 → 6.0); `motores` del paso alterados en un experimento escrito a mano; muestra con contenido cambiado; declaración de ionización cambiada; experimento editado a mano. En cada uno: sin `confirmacion` → `InterlockError` con `regla === 'R1'` y el motivo nombra `registrado` y `vigente`; ningún archivo nuevo en `files`.
  - Con `confirmacion` igual a las diferencias → corre y `constanciaR1.diferencias` es esa lista. Con `confirmacion` de otra lista (una diferencia de menos) → `R1` bloquea.
  - Muestra borrada → `MuestraAusente` con el nombre; con o sin `confirmacion`. (Review Focus 2)
  - Bloqueo a mitad: experimento escrito a mano sobre ácido acético (`CC(=O)O`, sin declaración de ionización en la muestra) con tres pasos: `descriptors` sobre la muestra, `geometry_3d` sobre la muestra, `minimize` sobre el paso 2. Se repite pasando como `confirmacion` las diferencias que devuelve `diferenciasR1`. Resultado: paso 1 `ok`; paso 2 `bloqueado` con veredicto `S1` y sin `salida`; paso 3 `no_corrido` sin `salida`; `detenidoEn` es 2. (Review Focus 4)
  - Las salidas originales siguen en `files` con su `sha256` intacto tras repetir.
  - `comparacion`: comparador probado con dos `valores` escritos a mano (`{ a: 1.5, b: 2 }` vs `{ a: 1.5, b: 2.0001 }`) → `a` idéntico, `b` difiere con los dos valores.
  - `registrarRepeticionCancelada` agrega una nota de linaje al original y no cambia su `sha256`.
  - `tests/experimentos-ui.test.ts`: `INTERLOCKS_ACTIVOS` incluye `R1`; el manual (`src/data/helpManual.ts`) lo nombra; `server.ts` no contiene `repetirExperimento` ni `aplicarMetodo`.
- [ ] **Step 2:** Correr. Esperado: FALLA.
- [ ] **Step 3:** Implementar la lógica y la interfaz: «Repetir» llama a `repetirExperimento`; ante `R1` abre la ventana con la lista; «Confirmar y repetir» vuelve a llamar con `confirmacion`; «Cancelar» llama a `registrarRepeticionCancelada`. Ante `MuestraAusente` muestra el error. Un archivo `experiment` que no se lee no ofrece «Repetir».
- [ ] **Step 4:** `npm test`, `npm run lint`, `npm run test:browser`.
- [ ] **Step 5:** Commit.

### Task 6: Guardar como método y aplicar un método

**Files:**
- Modify: `src/lib/experimentos/repeticion.ts`, `src/App.tsx` (acciones «Guardar como método» en un `experiment` y «Aplicar a…» en un `method`)
- Test: `tests/experimentos-metodo.test.ts`

**Interfaces:**
- Consumes: Tasks 2–5.
- Produces:

```ts
export function metodoDesdeExperimento(exp: Experimento, archivoExp: WorkspaceFile, ahora: string): Metodo;
export class MuestraNoAdmitida extends Error { herramienta: IdHerramienta; tipo: string }
export class FaltaDeclaracion extends Error { causa: InterlockError } // S1 pediría declaración para la muestra
export function aplicarMetodo(
  archivoMetodo: WorkspaceFile, muestra: WorkspaceFile, campana: Pick<Campaign, 'files' | 'experimentosEscritos'>,
  opts: { signal?: AbortSignal; ahora: string }
): Promise<{ campana: Pick<Campaign, 'files' | 'experimentosEscritos'>; experimento: WorkspaceFile; detenidoEn?: number }>;
```

- `metodoDesdeExperimento`: todos los pasos (incluidos bloqueados y no corridos) con `herramienta`, `entrada` y `parametros` solamente; `tipoMuestra`: intersección de `TIPOS_ADMITIDOS` de los pasos cuya entrada es la muestra; `derivadoDe` con nombre y SHA-256 del experimento. Archivo `${base}.metodo.toml`, `kind: 'method'`.
- `aplicarMetodo`: antes de correr nada verifica (a) que el método se lee, (b) que el tipo de la muestra está en `tipoMuestra` → si no, `MuestraNoAdmitida`, (c) que S1 no bloquearía el primer paso gobernado por falta de declaración (usa `contextoDeclaracion` y `evaluarIonizacion` como hoy) → si bloquearía, `FaltaDeclaracion` y la interfaz abre la ventana de S1 de siempre para la muestra, y al declarar vuelve a aplicar. Después corre como una repetición: mismos nombres con sufijo `_m<k>`, mismo manejo de bloqueo a mitad, experimento `${base}.experimento_m<k>.toml` con `origen: { tipo: 'metodo', metodo: { nombre, sha256 } }`. No hay `comparacion`.

- [ ] **Step 1: Tests en rojo**
  - Método derivado de un experimento de tres pasos con un paso bloqueado: tres pasos; el texto serializado no contiene `ionizacion`, `salida`, `sha256` de la muestra ni `veredictos`.
  - `leerMetodo(serializarMetodo(metodoDesdeExperimento(e)))` es igual al método.
  - Aplicar a una muestra sin grupos ionizables (etanol) → experimento con `origen.tipo === 'metodo'` y `origen.metodo.sha256` igual al SHA-256 del archivo de método con `node:crypto`; tantas salidas nuevas como pasos `ok`.
  - Aplicar a una muestra con grupo ionizable sin declaración → `FaltaDeclaracion`; ningún archivo nuevo. Con declaración válida → corre.
  - Método escrito a mano con `tipoMuestra = ["mol3d"]`, aplicado a una muestra `smiles` → `MuestraNoAdmitida` que nombra herramienta y tipo; ningún archivo nuevo.
  - Método editado a mano con `semilla = 7` → el paso registrado lleva `parametros.semilla` 7 y la salida difiere de la de semilla 42.
  - Método con clave desconocida → la acción «Aplicar a…» no se ofrece (el archivo figura rechazado por el auditor con el error de formato).
- [ ] **Step 2:** Correr. Esperado: FALLA.
- [ ] **Step 3:** Implementar lógica e interfaz.
- [ ] **Step 4:** `npm test`, `npm run lint`, `npm run test:browser`.
- [ ] **Step 5:** Commit.

### Task 7: Manual, README, bitácora y medición en el navegador

**Files:**
- Modify: `src/data/helpManual.ts`, `README.md`, `docs/interaccion/bitacora.md` (entrada en «Cambios de alcance»), `tests/etiquetas.test.ts` (sólo agregar casos)
- Create: `docs/validacion/repeticion-experimentos.md`, `tests/browser/experimentos-repeticion.browser.test.ts`
- Test: los anteriores

- [ ] **Step 1: Tests en rojo**
  - El manual explica grabar, repetir, `R1`, comparar, guardar como método y aplicar, y dice textualmente que la marca de «escrito por esta app» no es una firma y que la comparación no usa tolerancia.
  - El README lista `R1` entre las reglas activas y no afirma que el chat pueda repetir o aplicar.
  - `tests/etiquetas.test.ts` (caso nuevo): el texto de un experimento generado no nombra ningún motor cuya versión no esté en `MOTORES`.
  - Navegador: sobre etanol (`CCO`), grabar geometría 3D, minimizar y energías electrónicas, y repetir. El test afirma la estructura (tres pasos `ok`, tres comparaciones presentes, experimento nuevo con `origen.tipo === 'repeticion'`), **no** que los valores sean idénticos.
- [ ] **Step 2:** Correr. Esperado: FALLA.
- [ ] **Step 3:** Escribir los textos. Entrada de bitácora con las decisiones del dueño del 31-dic (17:26 a 17:47) y las ocho decisiones del coordinador.
- [ ] **Step 4: Medición, no test.** Con el test de navegador, volcar a `docs/validacion/repeticion-experimentos.md` la tabla `clave | original | repetición | idéntico` de los tres pasos sobre etanol, tres repeticiones, con fecha, commit, versiones de `MOTORES`, navegador y el comando exacto. Si algo difiere entre corridas, se anota tal cual y se informa al coordinador: es un hallazgo para el dueño, no un fallo del plan.
- [ ] **Step 5:** `npm test`, `npm run lint`, `npm run test:browser`, `npx vite build`. Esperado: pasan. Commit.
