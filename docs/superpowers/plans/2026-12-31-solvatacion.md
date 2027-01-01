# Solvatación dentro de la app — plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Que el usuario elija un soluto y una lista corta de solventes, la app calcule cada par con openCOSMO-RS en el navegador como pasos de experimento, y una herramienta arme el ordenamiento de solventes bajo las reglas S4–S9.

**Architecture:** Un motor nuevo `src/engines/cosmors*.ts` (núcleo, worker propio por cálculo, fachada cancelable) sobre la función de occjs ya medida. El paso `solvation` entra por las mismas capas que los demás: función gobernada en `src/lib/calculos.ts`, `ejecutarPaso`, cola de registro, formato estricto. El ordenamiento es lógica pura en `src/lib/solvatacion/` que lee pasos de un experimento y los datos de referencia empaquetados en `src/data/referencia/`. La interfaz sólo encola, muestra avance y dibuja tablas.

**Tech Stack:** TypeScript, React 19, Vite 8, Vitest (proyectos `node` y `browser`), occjs 0.9.7 (`cosmoRsSolvationFreeEnergyInSolventGeometry`), OpenChemLib, smol-toml. Sin dependencias nuevas. `npm install --legacy-peer-deps`.

**Spec:** `docs/superpowers/specs/2026-12-31-solvatacion-design.md` (aprobado por Dimas 31-dic 21:12). Mediciones: issue #18.

## Global Constraints

- Ninguna etiqueta, texto, manual o prompt nombra un método o control que no corre. Ningún texto llama «solubilidad» a `rt_ln_gamma`.
- Si un motor no carga o un cálculo no converge, la herramienta falla nombrando cuál. Un paso cancelado, bloqueado o sin convergencia no deja ningún número en ningún lado.
- El valor esperado de un test no sale del módulo que se testea: sale de otra vía de entrada a la misma implementación (la línea de comandos de occ), de las tablas experimentales con su cita, de `node:crypto`, de `node_modules/<paquete>/package.json` o de fixtures escritos a mano.
- **Única tolerancia del plan**, declarada antes de correr: al comparar los términos del motor en la app con los que imprime `occ cosmo-rs` para el mismo par y temperatura, |diferencia| ≤ 0.0005 kJ/mol. Justificación: la línea de comandos imprime tres decimales; 0.0005 es media unidad del último dígito impreso. Ninguna otra comparación numérica usa tolerancia.
- No hay valores por defecto silenciosos: la temperatura se pasa siempre; clave desconocida, faltante o de tipo equivocado es un error con archivo, clave y lo esperado.
- Configuración fija de esta versión, registrada en cada salida: método `b3lyp`, base `def2-svp`, 590 puntos angulares, radio de sonda y volumen de líquido por defecto de la librería (0 y 0), anillos contados con OpenChemLib (conjunto mínimo de anillos) y pasados explícitos.
- Valor para ordenar: `rt_ln_gamma = residual + combinatorial` (kJ/mol). Menor valor, antes en el ordenamiento.
- Soluto y solvente: neutros y de un solo fragmento, o no se calcula. El soluto además pasa por S1 como siempre.
- Los pasos `solvation` corren de a uno. Un worker nuevo por cálculo.
- El chat no lanza `solvation` ni `solvent_order`: `server.ts` no declara funciones para ellos.
- Tests anteriores a esta rama: no se modifican, salvo los tres que este plan nombra (Tareas 3 y 6). Cualquier otro que falle por una razón que no sea un error propio: frenar e informar.
- TDD: cada test primero en rojo, también los de interfaz. Textos y commits en español.
- Verificación de cada tarea: `npm test` y `npm run lint`; las que tocan `src/App.tsx`, componentes o motores, además `npm run test:browser`; la última, además `npx vite build`.

## Supuestos (regla I-022)

Verificados abriendo el código o midiendo:
- occjs expone `CosmoRSSettings`, `cosmoRsSolvationFreeEnergyInSolventGeometry(soluto, solvente, ajustes)` y `CosmoRSSolvationResult.energy` con `dielectric, residual, combinatorial, vdw, ring, referenceState, eta, total` (`node_modules/@peterspackman/occjs/dist/index.d.ts`).
- Corre en Chromium y da lo mismo que la línea de comandos para etanol en etanol a 303.15 K: residual 5.998, total −4.418 (issue #18).
- `tests/harness.test.ts:438` fija la lista exacta de reglas activas `['S1','S2','S3','R1']`; `tests/campanas-viejas.test.ts` fija la lista exacta de tipos de archivo (11). Este plan los cambia a propósito (Tareas 3 y 6).
- `parametrosEfectivos` exige enteros positivos y sólo conoce `semilla` y `max_iteraciones` (`src/engines/parametros.ts`): la temperatura obliga a ampliarlo.
- `EntradaPaso` admite hoy una sola entrada; `PasoRegistrado.estado` es `ok | bloqueado | no_corrido` (`src/lib/experimentos/formato.ts`).

**No verificados** (quien implementa los confirma y, si son falsos, frena e informa):
- Que occjs avise cuando el cálculo cuántico interno de `cosmoRs…` no converge. Si no lo avisa, no se puede cumplir «sin convergencia no hay número»: frenar.
- Que un worker nuevo por cálculo pueda cargar occjs repetidas veces sin agotar memoria.
- Memoria y tiempo para solutos de más de 20 átomos.
- Cuánto tarda generar el caso de referencia en el navegador (estimado por lo medido en línea de comandos: unas 2,5 h paracetamol y 4,5 h antraceno, en 2 núcleos compartidos).

## Review Focus

1. Cancelar a mitad de un cálculo → ningún número, paso `cancelado` sin salida, cola vaciada, y el cálculo siguiente corre bien. (Tareas 2, 4 y 6)
2. Soluto o solvente con carga, con más de un fragmento, o el mismo archivo como soluto y solvente cuando no corresponde → bloqueo con nombre, sin número. (Tarea 4)
3. Ordenar pasos con temperaturas, motores, configuración o solutos distintos → S4 se niega nombrando el paso y el campo; motor distinto del validado, o sin caso de referencia → S6 se niega nombrando las dos versiones. (Tarea 5)
4. El mismo solvente dos veces; solventes sin resultado; menos de dos resultados; un solvente escrito con dos SMILES equivalentes. (Tarea 5)
5. Experimentos y métodos escritos antes de esta rama (sin solvente, sin estado `cancelado`) se siguen leyendo; R1 detecta que cambió o falta el archivo de un solvente. (Tareas 3 y 4)

---

### Task 0 (coordinador, antes de despachar): verificación de los SMILES de los solventes

No es una tarea de implementación. El coordinador arma `docs/validacion/solventes-referencia.md`: para cada solvente de las dos tablas, nombre como figura en la fuente, SMILES, y la fuente externa que lo respalda (identificador de ChEMBL o PubChem obtenido por búsqueda, no de memoria). Un solvente cuyo SMILES no se pudo verificar queda marcado y **no entra** a la lista de la app. La Tarea 1 parte de ese archivo.

### Task 1: Datos experimentales de referencia y lista de solventes

**Files:**
- Create: `src/data/referencia/paracetamol-granberg1999.json`, `src/data/referencia/antraceno-acree2013.json`, `src/lib/solvatacion/referencia.ts`
- Test: `tests/solvatacion-referencia.test.ts`

**Interfaces:**
- Produces:

```ts
export interface FilaExperimental { solvente: string; smiles: string; valor: number; nota?: string }
export interface ConjuntoExperimental {
  id: 'paracetamol-granberg1999' | 'antraceno-acree2013';
  soluto: { nombre: string; smiles: string };
  magnitud: 'fraccion_molar' | 'g_por_kg_solvente';
  unidad: string; temperaturaK: number; formaSolida: string;
  fuente: { cita: string; doi: string; tabla: string };
  filas: FilaExperimental[];
}
export class ErrorDeReferencia extends Error { conjunto: string; campo: string }
export function leerConjunto(dato: unknown): ConjuntoExperimental;          // S8: rechaza lo incompleto
export const CONJUNTOS: readonly ConjuntoExperimental[];
export function smilesCanonico(smiles: string): string;                       // OpenChemLib; el mismo para dos escrituras equivalentes
export const SOLVENTES_DE_LISTA: ReadonlyArray<{ nombre: string; smiles: string; conjuntos: string[] }>; // unión por SMILES canónico
```

- Valores: los verificados el 31-dic contra los PDF (issue #18). Granberg y Rasmuson 1999, *J. Chem. Eng. Data* 44, 1391, DOI 10.1021/je990124v, Tabla 1, 30 °C (303.15 K), 26 solventes. Acree 2013, *J. Phys. Chem. Ref. Data* 42, 013105, DOI 10.1063/1.4775402, fracción molar a 298.15 K, 23 solventes; la fila de 2,2,4-trimetilpentano lleva `nota` (Shayanfar, 298.2 K) y la de diclorometano la errata de la fuente. Los PDF están en `/mnt/user-data/uploads/` (`*granberg1999.pdf`, `*acree2013.pdf`): quien implementa vuelve a contrastar cada valor contra el texto del PDF y lo deja dicho en su informe. La forma sólida y el texto exacto de la tabla se toman del PDF; lo que el PDF no diga se escribe «no informada por la fuente», no se inventa.

- [ ] **Step 1: Tests en rojo**
  - `leerConjunto` rechaza, con `ErrorDeReferencia` que nombra el campo, un conjunto sin `doi`, sin `tabla`, sin `temperaturaK`, sin `unidad`, sin `formaSolida`, y una fila sin `smiles` o con `valor` no finito o ≤ 0.
  - `CONJUNTOS` tiene dos conjuntos con 26 y 23 filas; cinco valores de cada uno, escritos a mano en el test con la página del PDF de donde salen, coinciden.
  - `smilesCanonico('OCC') === smilesCanonico('CCO')`; ningún conjunto tiene dos filas con el mismo SMILES canónico.
  - Cada SMILES de `SOLVENTES_DE_LISTA` es una molécula neutra de un solo fragmento (OpenChemLib) y figura en `docs/validacion/solventes-referencia.md`.
- [ ] **Step 2:** Correr. Esperado: FALLA.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** `npm test`, `npm run lint`.
- [ ] **Step 5:** Commit.

### Task 2: Motor openCOSMO-RS cancelable

**Files:**
- Create: `src/engines/cosmors-core.ts`, `src/engines/cosmors.worker.ts`, `src/engines/cosmors.ts`
- Modify: `src/engines/errors.ts` (`EngineName` gana `'cosmors'`), `src/engines/versiones.ts` (nada nuevo: el motor es occjs)
- Test: `tests/engines/cosmors.test.ts`, `tests/browser/cosmors.test.ts`

**Interfaces:**
- Produces:

```ts
export const COSMORS_METHOD: string;        // 'openCOSMO-RS 24a (occjs <versión>; b3lyp/def2-svp)', armado con MOTORES.occjs.version
export const CONFIGURACION_COSMORS: { metodo: 'b3lyp'; base: 'def2-svp'; puntos_angulares: 590; radio_sonda: 0; volumen_liquido: 0 };
export interface EntradaCosmoRs { soluto: Geometry3D; solvente: Geometry3D; temperaturaK: number; anillosSoluto: number }
export interface TerminosCosmoRs {
  dielectric: number; residual: number; combinatorial: number; vdw: number; ring: number;
  referenceState: number; eta: number; total: number; cavityArea: number; cavityVolume: number; numRings: number;
}
export function calcularCosmoRs(e: EntradaCosmoRs): Promise<TerminosCosmoRs>;                                  // cosmors-core: mismo hilo
export function cosmoRs(e: EntradaCosmoRs, opts?: { signal?: AbortSignal }): Promise<TerminosCosmoRs>;         // cosmors: worker nuevo por llamada
```

- `calcularCosmoRs` valida antes de llamar a occjs: temperatura finita y > 0; `anillosSoluto` entero ≥ 0; geometrías con átomos, coordenadas coherentes y carga formal 0 (si no, `EngineError('cosmors', …)`). Escribe en los ajustes los valores de `CONFIGURACION_COSMORS`, la temperatura y los anillos, y verifica que `numRings` devuelto sea el pedido. Cualquier término no finito es `EngineError`. Libera los objetos nativos.
- `cosmoRs`: en el navegador crea un worker, le manda la entrada, y lo termina al responder o al abortar; abortar rechaza con `EngineError('cosmors', 'cálculo cancelado')` marcado como cancelación (propiedad `cancelado: true`). En Node llama al núcleo.
- Convergencia: ver «No verificados». Si occjs informa la falta de convergencia (excepción o bandera), sale como `EngineError` con `noConvergio: true`.

- [ ] **Step 1: Tests en rojo**
  - Node: etanol en etanol (geometría fija escrita en el test) a 303.15 K, `anillosSoluto` 0. El test corre `node node_modules/@peterspackman/occjs/dist/occ-cli.mjs cosmo-rs etanol.xyz --solvent-geometry etanol.xyz --rings 0 --temperature 303.15` en un directorio temporal, lee `residual`, `combinatorial` y `total` de su salida, y exige |diferencia| ≤ 0.0005 con los de `calcularCosmoRs`.
  - Temperatura ausente, 0, negativa o no finita → `EngineError`; carga formal distinta de 0 → `EngineError`; `anillosSoluto` −1 → `EngineError`. Ninguno llega a occjs (espía sobre la carga del módulo).
  - Navegador: el mismo par da términos finitos; abortar a los 2 s rechaza con `cancelado: true`; un segundo cálculo lanzado después termina bien.
- [ ] **Step 2:** Correr. Esperado: FALLA.
- [ ] **Step 3:** Implementar, siguiendo el patrón de `xtb-core.ts`, `xtb.worker.ts` y `xtb.ts`.
- [ ] **Step 4:** `npm test`, `npm run lint`, `npm run test:browser`. Anotar en el informe cuánto tardó cada test de motor.
- [ ] **Step 5:** Commit.

### Task 3: Formato y parámetros para la solvatación

**Files:**
- Modify: `src/engines/parametros.ts`, `src/lib/experimentos/formato.ts`, `src/types/workspace.ts` (`FileKind` gana `'solvation' | 'solvent_order'`), `src/lib/storage.ts` (`KINDS_VIGENTES`), `src/lib/provenance.ts` (auditor e `inferFileKind` de los dos tipos), `src/components/FileTreePanel.tsx` (etiquetas)
- Modify (test anterior a la rama, **autorizado por este plan**): `tests/campanas-viejas.test.ts` — la lista exacta de tipos pasa de 11 a 13, agregando `solvation` y `solvent_order`; nada más.
- Test: `tests/solvatacion-formato.test.ts`

**Interfaces:**
- Produces:

```ts
// parametros.ts
export interface ParametrosPaso { semilla: number; max_iteraciones: number; temperatura?: number }   // temperatura: sólo `solvation`
export type HerramientaConParametros = 'descriptors' | 'geometry_3d' | 'minimize' | 'electronic' | 'solvation' | 'solvent_order';
// clavesUsadas('solvation', *) = ['temperatura', 'semilla', 'max_iteraciones']; clavesUsadas('solvent_order', *) = []
// `temperatura`: número finito > 0 (no entero), sin valor por defecto: parametrosEfectivos NO la completa;
// para una herramienta que la usa y no la recibe, error que nombra la clave.

// formato.ts
export type IdHerramienta = 'descriptors' | 'geometry_3d' | 'minimize' | 'electronic' | 'solvation' | 'solvent_order';
export type EntradaPaso = { tipo: 'muestra' } | { tipo: 'paso'; numero: number } | { tipo: 'pasos'; numeros: number[] };
export interface SolventeReceta { nombre: string; smiles: string }               // smiles canónico
export interface SolventeRegistrado extends SolventeReceta { archivo: ArchivoRef }
// PasoMetodo gana `solvente?: SolventeReceta`; PasoRegistrado gana `solvente?: SolventeRegistrado`
// PasoRegistrado.estado: 'ok' | 'bloqueado' | 'no_corrido' | 'cancelado'
// DiferenciaR1.que gana 'solvente'
```

- Reglas de lectura y escritura nuevas, cada una con `ErrorDeFormato` que nombra la clave: `solvente` obligatorio en `solvation` y prohibido en las demás; `entrada` de tipo `pasos` sólo en `solvent_order`, con al menos dos números, todos de pasos anteriores, sin repetidos, y todos de herramienta `solvation`; `solvent_order` no admite otra entrada; `cancelado` no lleva `salida`, `ionizacion` ni `comparacion`; `temperatura` sólo en `parametros` de `solvation`.
- Un experimento o método escrito antes de esta rama (sin ninguna de estas claves) se lee igual que hoy.

- [ ] **Step 1: Tests en rojo:** un caso por regla, con TOML escrito a mano; ida y vuelta de un experimento con un paso `solvation` `ok`, uno `cancelado` y un `solvent_order`; ida y vuelta de un método con dos `solvation` y un `solvent_order`; los fixtures de `tests/experimentos-formato.test.ts` (anteriores) siguen leyéndose; `parametrosEfectivos` con `temperatura` 303.15 la acepta y con `temperatura` 0, `NaN` o texto la rechaza nombrándola; sin `temperatura` no la inventa.
- [ ] **Step 2:** Correr. Esperado: FALLA.
- [ ] **Step 3:** Implementar. `FORMATO_VIGENTE` no cambia (decisión del diseño, punto 3).
- [ ] **Step 4:** `npm test`, `npm run lint`, `npm run test:browser`.
- [ ] **Step 5:** Commit.

### Task 4: Paso `solvation` gobernado, grabado y repetible

**Files:**
- Modify: `src/lib/calculos.ts`, `src/lib/experimentos/ejecutor.ts`, `src/lib/experimentos/cadena.ts`, `src/lib/experimentos/registro.ts`, `src/lib/experimentos/repeticion.ts`
- Test: `tests/solvatacion-paso.test.ts`

**Interfaces:**
- Consumes: Tareas 1–3.
- Produces:

```ts
// calculos.ts
export function anillosDe(smiles: string): number;   // conjunto mínimo de anillos de OpenChemLib
export async function calcularSolvatacion(
  soluto: { smiles: string }, solvente: { smiles: string; nombre: string },
  ctx: ContextoCalculo & { signal?: AbortSignal }    // ctx.parametros.temperatura obligatoria
): Promise<SolvatacionGobernada>;
export interface SolvatacionGobernada {
  terminos: TerminosCosmoRs; rt_ln_gamma: number; temperaturaK: number;
  soluto: { smiles: string; anillos: number }; solvente: { nombre: string; smiles: string };
  configuracion: typeof CONFIGURACION_COSMORS; confórmeros: string;   // texto de S5
  harness: BloqueHarness;                                              // motores: [openchemlib, occjs]
}
// ejecutor.ts: ContextoPaso gana `solvente?: WorkspaceFile`; ejecutarPaso('solvation', soluto, entrada, ctx)
// salida: `${base}_solv_${baseDelSolvente}.json`, kind 'solvation'
// registro del paso: solvente { nombre, smiles, archivo }, parametros { temperatura, semilla, max_iteraciones },
// salida.valores: los términos finitos más rt_ln_gamma
// PasoCancelado (clase hermana de PasoBloqueado) con registro de estado 'cancelado', sin salida
```

- Bloqueos con nombre, antes de calcular y sin número: soluto o solvente con carga formal o más de un fragmento (regla S1, veredicto «bloquea»); soluto que S1 bloquea por su declaración (como hoy); falta `ctx.solvente`; el solvente no es un archivo `smiles` legible; falta la temperatura.
- El texto de S5 se arma de los parámetros: «un confórmero por molécula, MMFF94, semilla N, tope M iteraciones».
- `cadena.ts`: `correrCadena` resuelve el solvente de cada paso `solvation` buscando en la campaña un archivo `smiles` con ese SMILES canónico; si no hay, error con nombre antes de correr nada (en `verificarCadena`); un paso cancelado detiene la cadena igual que uno bloqueado. `solvent_order` no se ejecuta en esta tarea: `ejecutarPaso` lo rechaza con un error que dice que llega en la Tarea 5 (se reemplaza ahí).
- `repeticion.ts`: `diferenciasR1` suma, por cada paso `solvation`, la comparación de la huella del archivo del solvente con la registrada (`que: 'solvente'`, con el nombre); solvente ausente → error con nombre, sin confirmación posible, como la muestra ausente.
- `registro.ts`: un paso `solvation` se graba en el experimento del **soluto**.

- [ ] **Step 1: Tests en rojo**
  - Etanol en etanol a 303.15 K por `ejecutarPaso`: `registro.salida.valores.rt_ln_gamma` es `residual + combinatorial` de la misma salida, y `residual` cumple la tolerancia contra la línea de comandos (como en la Tarea 2); `registro.solvente.archivo.sha256` es el SHA-256 del archivo del solvente con `node:crypto`; `registro.motores` son OpenChemLib y occjs con las versiones de `node_modules`; el archivo de salida lleva método, base, puntos angulares, anillos y el texto de S5.
  - Cada bloqueo de la lista: sin número, sin archivo nuevo; para los dos de carga y fragmentos, veredicto S1.
  - Abortar con `signal` → `PasoCancelado`, registro `cancelado` sin `salida`.
  - `anillosDe`: paracetamol 1, antraceno 3, etanol 0 (valores contados a mano sobre la estructura, dichos en el test).
  - R1: cambiar el contenido del archivo del solvente da una diferencia `solvente` que lo nombra; borrarlo da el error con nombre; sin cambios, ninguna diferencia.
  - Método con dos `solvation`: aplicado a una muestra cuando falta el archivo de uno de los solventes → error con nombre, `ejecutarPaso` nunca llamado.
- [ ] **Step 2:** Correr. Esperado: FALLA.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** `npm test`, `npm run lint`, `npm run test:browser`.
- [ ] **Step 5:** Commit.

### Task 5: Ordenamiento de solventes y reglas S4–S7

**Files:**
- Create: `src/lib/solvatacion/ordenamiento.ts`, `src/lib/solvatacion/estadistica.ts`, `src/data/referencia-calculada/resultado-calculado.json` (vacío de resultados en esta tarea: `{ "conjuntos": [] }`)
- Modify: `src/lib/experimentos/ejecutor.ts` (`solvent_order`), `src/lib/experimentos/cadena.ts`
- Test: `tests/solvatacion-ordenamiento.test.ts`

**Interfaces:**
- Produces:

```ts
// estadistica.ts
export function spearman(x: number[], y: number[]): number;   // con empates: rangos promedio
export function kendallTauB(x: number[], y: number[]): number;
// ordenamiento.ts
export interface ResultadoDeReferencia {
  conjunto: string; motores: MotorRegistrado[]; configuracion: typeof CONFIGURACION_COSMORS;
  parametros: { semilla: number; max_iteraciones: number }; temperaturaK: number;
  n: number; spearman: number; kendall: number; peoresCasos: Array<{ solvente: string; puestoExperimental: number; puestoCalculado: number }>;
  generado: { fecha: string; commit: string; navegador: string };
}
export class OrdenamientoRechazado extends InterlockError {}   // veredicto de regla S4 o S6
export function armarOrdenamiento(o: {
  experimento: Experimento; pasos: number[];                     // números de pasos `solvation`
  salidas: Map<number, SolvatacionGobernada>;                    // leídas de los archivos de salida de esos pasos
  referencia: ResultadoDeReferencia[]; motoresVigentes: MotorRegistrado[]; ahora: string;
}): Ordenamiento;
export interface Ordenamiento {
  soluto: ArchivoRef & { smiles: string }; temperaturaK: number; configuracion: typeof CONFIGURACION_COSMORS;
  conformeros: string;                                            // S5
  filas: Array<{ puesto: number; solvente: string; smiles: string; rt_ln_gamma: number; paso: number; enTablasDeReferencia: boolean }>;
  sinResultado: Array<{ solvente: string; smiles: string; paso: number; motivo: 'cancelado' | 'bloqueado' | 'no_corrido' }>;
  repetidos: Array<{ solvente: string; pasoUsado: number; pasosDescartados: Array<{ paso: number; rt_ln_gamma: number }> }>;
  validacion: ResultadoDeReferencia[];                            // S6: lo que se validó, tal cual
  dominio: { texto: string; fueraDeDominio: string[] };           // S7
}
```

- S4 (se niega, `OrdenamientoRechazado` con regla `S4`, motivo que nombra paso y campo): pasos con distinta huella de soluto, temperatura, configuración, semilla, tope de iteraciones o motores. Se compara lo registrado en el paso y en su salida.
- S6 (regla `S6`): no hay resultado de referencia, o sus `motores`, `configuracion` o `parametros` no son los de los pasos → se niega diciendo qué se validó y qué corre.
- Menos de dos solventes con resultado → error con nombre (no es S4 ni S6).
- Repetidos: mismo SMILES canónico con más de un resultado → entra el de número de paso mayor; los demás van a `repetidos` con su valor.
- S7: `dominio.texto` se genera de `CONJUNTOS` y `validacion` (solutos, número de solventes, cita, Spearman y Kendall, peores casos, «un confórmero por molécula»); `fueraDeDominio` lista, en una línea cada uno, el soluto con elementos fuera de C, H, N, O y cada solvente cuyo SMILES canónico no está en `SOLVENTES_DE_LISTA`. No bloquea.
- El archivo de ordenamiento es JSON, kind `solvent_order`, nombre `${base}_ordenamiento.json`; el paso se registra con `entrada: { tipo: 'pasos', numeros }`, sin motores, `salida.valores` vacío (los números viven en los pasos de origen; el ordenamiento los cita por paso).

- [ ] **Step 1: Tests en rojo**
  - `spearman` y `kendallTauB`: un ejemplo de cinco puntos resuelto a mano en el comentario del test; y los 26 pares (x experimental, −RT ln γ calculado) de la tabla de paracetamol del issue #18, copiados en el test con su cita, dan 0.824 y 0.698 a tres decimales (valores calculados con SciPy el 31-dic, otra implementación).
  - Ordenamiento de tres salidas escritas a mano: orden por `rt_ln_gamma` creciente, puestos 1–3.
  - S4: un caso por campo que difiere, cada uno nombra paso y campo. S6: sin referencia; con otra versión de occjs; con otra base. Ninguno produce archivo.
  - Repetidos, sin resultado, menos de dos, y `OCC` vs `CCO` como el mismo solvente. (Review Focus 4)
  - `dominio.fueraDeDominio` nombra un soluto con azufre y un solvente fuera de las tablas; el texto no contiene la palabra «solubilidad» aplicada al valor calculado.
- [ ] **Step 2:** Correr. Esperado: FALLA.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** `npm test`, `npm run lint`.
- [ ] **Step 5:** Commit.

### Task 6: Interfaz, cola de solventes y reglas activas

**Files:**
- Create: `src/components/SolvatacionPanel.tsx`, `src/lib/solvatacion/cola.ts`
- Modify: `src/App.tsx`, `src/components/FileInspector.tsx`, `src/data/herramientas-catalogo.ts`, `src/lib/reglasActivas.ts`, `src/lib/harnessContenido.ts` (`ReglaActiva` gana `S4`…`S9`)
- Modify (test anterior a la rama, **autorizado por este plan**): `tests/harness.test.ts` — la lista exacta de reglas activas pasa a `['S1','S2','S3','R1','S4','S5','S6','S7','S8','S9']` y el nombre del test se actualiza; nada más.
- Test: `tests/solvatacion-cola.test.ts`, `tests/solvatacion-ui.test.ts`, `tests/browser/solvatacion-app.test.ts`

**Interfaces:**
- Consumes: Tareas 1–5 y `colaRegistro.ts`.
- Produces:

```ts
// cola.ts (pura, sin React)
export interface EstadoCola { enCurso?: { solvente: string; inicioMs: number }; pendientes: string[]; terminados: Array<{ solvente: string; estado: 'ok' | 'bloqueado' | 'cancelado' | 'error'; segundos: number; detalle?: string }> }
export function crearColaDeSolvatacion(o: {
  correrUno: (solvente: { nombre: string; smiles: string }, signal: AbortSignal) => Promise<'ok' | 'bloqueado' | 'cancelado'>;
  alCambiar: (e: EstadoCola) => void; ahoraMs?: () => number;
}): { encolar(solventes: Array<{ nombre: string; smiles: string }>): void; cancelar(): void; estado(): EstadoCola };
```

- De a uno, en orden. `cancelar()` aborta el que corre y vacía los pendientes. Un error de uno no frena los siguientes; un `cancelado` sí (porque vació la cola).
- Panel: elegir el soluto (archivo de estructura), la temperatura en K (campo obligatorio, sin valor precargado), tildar solventes de `SOLVENTES_DE_LISTA` o agregar un archivo SMILES propio, «Calcular en estos solventes», avance con el solvente en curso y el **tiempo transcurrido** (nunca un estimado), «Cancelar», y «Ordenar» sobre el experimento del soluto. Elegir un solvente de la lista crea su archivo `.smi` en la campaña si no existe uno con ese SMILES canónico (origen `generated`, nota de linaje con el conjunto de donde sale).
- Inspector: una salida `solvation` muestra términos, `rt_ln_gamma`, temperatura, configuración, texto de S5 y motor; un `solvent_order` muestra la tabla ordenada, los «sin resultado», los repetidos, la validación (S6) y el dominio (S7). En ningún lugar se rotula `rt_ln_gamma` como solubilidad.
- `INTERLOCKS_ACTIVOS`: entradas S4–S9 con título y «qué pasa si no se cumple» copiados del cuadro de reglas del diseño; S7 dice que declara y no bloquea. `gobierna`: `solvation` y/o `solvent_order` según corresponda.
- Catálogo: herramientas `solvation` y `solvent_order` (panel). `server.ts` no cambia.

- [ ] **Step 1: Tests en rojo**
  - Cola (nodo): tres solventes corren en orden, nunca dos a la vez (contador de concurrencia máxima = 1); `cancelar()` durante el segundo → primero `ok`, segundo `cancelado`, tercero nunca arranca, `pendientes` vacío; un error en el primero no impide el segundo; los segundos salen del reloj inyectado.
  - Interfaz (render estático): el panel no ofrece calcular sin temperatura; no muestra ningún texto con «estimado»/«faltan»; el inspector de un ordenamiento escrito a mano muestra validación y dominio; ningún rótulo dice «solubilidad» junto a `rt_ln_gamma`.
  - Guardas de fuente: `server.ts` no contiene `solvation` ni `solvent_order`; `SolvatacionPanel.tsx` no llama a `cosmoRs(` ni a `calcularSolvatacion(` directamente (pasa por `ejecutarPaso`).
  - Navegador, con la app montada: etanol como soluto, 303.15 K, dos solventes de la lista (etanol y metanol) → dos salidas, un experimento con dos pasos `solvation`; «Ordenar» se niega por S6 (todavía no hay caso de referencia) con el mensaje que lo dice. (El caso que ordena se prueba en la Tarea 7.)
- [ ] **Step 2:** Correr. Esperado: FALLA.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** `npm test`, `npm run lint`, `npm run test:browser`.
- [ ] **Step 5:** Commit.

### Task 7: Caso de referencia calculado con el motor de la app

**Files:**
- Create: `tests/referencia/generar.browser.test.ts` (fuera de las suites normales: sólo corre con `REFERENCIA=1`), `scripts/referencia-resumen.mjs`, `docs/validacion/caso-de-referencia.md`
- Modify: `vitest.config.ts` (proyecto o condición para esa corrida, con un comando del lado del servidor que agrega cada par terminado a un archivo, para poder retomar), `src/data/referencia-calculada/resultado-calculado.json`, `package.json` (script `referencia`)
- Test: `tests/solvatacion-referencia-calculada.test.ts`

- [ ] **Step 1: Tests en rojo**
  - `resultado-calculado.json` tiene un resultado por conjunto de `CONJUNTOS`; sus `motores` tienen las versiones de `node_modules`; su `configuracion` es `CONFIGURACION_COSMORS`; `n` es el número de filas del conjunto; `spearman` y `kendall` recalculados en el test con `estadistica.ts` a partir de los pares guardados coinciden con los escritos (igualdad exacta: mismo cálculo sobre los mismos números).
  - Con ese resultado, el ordenamiento de la Tarea 6 (etanol en etanol y metanol) ya no se niega por S6. El test de navegador de la Tarea 6 que afirmaba la negativa (escrito en esta rama) se cambia para afirmar que ordena; la negativa por S6 queda cubierta por los tests de nodo de la Tarea 5.
- [ ] **Step 2:** Correr. Esperado: FALLA (archivo vacío).
- [ ] **Step 3: Generar.** `REFERENCIA=1 npm run referencia`: para cada conjunto y cada solvente corre en Chromium el par por el mismo camino que la app (`calcularSolvatacion`), a la temperatura del conjunto, con los parámetros por defecto, y guarda par por par; si se corta, al relanzar saltea los hechos. Es una corrida de horas: se lanza en segundo plano y se informa el avance. Un par que no termina (error o sin convergencia) queda registrado con su causa y **no** se reemplaza por otro cálculo.
- [ ] **Step 4:** `scripts/referencia-resumen.mjs` arma `resultado-calculado.json` y la tabla de `docs/validacion/caso-de-referencia.md`: por conjunto, cada solvente con valor experimental, `rt_ln_gamma`, puesto experimental y calculado, Spearman, Kendall, peores casos, tiempos, fecha, commit, navegador, versiones, comando. Al lado, los valores de línea de comandos del 31-dic (issue #18) y la diferencia, sin juzgarla.
- [ ] **Step 5:** `npm test`, `npm run lint`, `npm run test:browser`. Commit. **Si la correlación obtenida difiere de la del issue #18, o algún par no se pudo calcular, se informa al coordinador: es una decisión del dueño, no un fallo del plan.**

### Task 8: Manual, README, bitácora y medición de punta a punta

**Files:**
- Modify: `src/data/helpManual.ts`, `README.md`, `docs/interaccion/bitacora.md`, `docs/superpowers/specs/2026-12-31-solvatacion-design.md` (sección final con lo que cambió respecto de lo aprobado), `docs/superpowers/specs/2026-12-31-harness-solubilidad-design.md` (nota: S6 quedó como en el diseño de solvatación), `tests/etiquetas.test.ts` (sólo agregar casos)
- Create: `docs/validacion/solvatacion-en-la-app.md`
- Test: `tests/solvatacion-documentacion.test.ts`

- [ ] **Step 1: Tests en rojo:** el manual explica, con cada frase contrastada contra el código: qué calcula el paso y qué es `rt_ln_gamma`; que es un orden relativo y no una solubilidad; la configuración fija; las reglas S4–S9 distinguiendo la que sólo declara (S7); que el caso de referencia viene calculado y no se corre al arrancar; contra qué se validó y con qué resultado (leído de `resultado-calculado.json`, no escrito a mano); los límites (un confórmero, neutros, tiempo, sin cancelación parcial de un par, el chat no lanza estos cálculos). El README lista S4–S9. `etiquetas`: ningún texto de `src/` nombra SMD ni un método de solvatación distinto del que corre.
- [ ] **Step 2:** Correr. Esperado: FALLA.
- [ ] **Step 3:** Escribir. Bitácora: entrada en «Cambios de alcance» con las decisiones del dueño del 31-dic (20:34, 20:44, 21:12) y el cambio de S6.
- [ ] **Step 4: Medición, no test.** En el navegador, paracetamol a 303.15 K en tres solventes de su tabla: tiempo de cada par, valores, y el ordenamiento resultante contra el experimental, en `docs/validacion/solvatacion-en-la-app.md` con fecha, commit, versiones, navegador y comando.
- [ ] **Step 5:** `npm test`, `npm run lint`, `npm run test:browser`, `npx vite build`. Commit.

> **Cambio de nombre (31-dic 22:00, decisión del coordinador):** la herramienta y el tipo de archivo que el diseño aprobado llamaba con la palabra inglesa para «ordenamiento por puesto» pasan a llamarse `solvent_order`. Motivo: `tests/sin-docking.test.ts` prohíbe esa palabra en todo `src/` (venía del vocabulario de docking) y el control no se toca. No cambia qué hace la herramienta.
