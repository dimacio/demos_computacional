# Etapa 0 — Red de tests y motores reales: plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Que cada herramienta de cálculo del Entorno de Diseño de Ligandos corra el método que su etiqueta dice, reemplazando los cinco motores reimplementados a mano por los motores reales que ChEtool ya usa y validó, con una batería de tests que lo demuestre.

**Architecture:** Los motores reales entran como adaptadores en `src/engines/`, uno por motor, cada uno con una interfaz chica y sin conocer la interfaz gráfica. `src/lib/chemistry.ts` deja de calcular y pasa a llamar a los adaptadores; `App.tsx` y `server.ts` sólo cambian donde la llamada pasa a ser asíncrona o la etiqueta mentía. El harness (procedencia, auditor, interlocks, chat) no se toca.

**Tech Stack:** TypeScript, React 19, Vite 8, Vitest (nuevo), `openchemlib` 9.26 (ya está), `@peterspackman/occjs` 0.9.7 (GFN2-xTB), Webina 1.0.5 (AutoDock Vina 1.2.3 en WebAssembly) y Open Babel en WebAssembly, estos dos copiados de `dimacio/modelado_online/app/lib/`.

**Spec:** `claude/diseno-entorno-excipientes.md` (proyecto «química medicinal»), secciones 0, 5.4 y 7. Este plan cubre **sólo el paso 0** del orden de trabajo de §7. Los pasos siguientes —separar núcleo y dominio, capa 1, capa 2 y capa 3 de excipientes— van cada uno en su propio plan, porque cada uno entrega software que funciona y se prueba solo.

> **Cambio de alcance, 31-dic-2026 (decisión de Dimas):** se descarta la función de docking y el foco pasa a la solubilidad. Las **tareas 4 y 5 quedan canceladas** (issues #3 y #4, cerrados como no planificados) y la herramienta de docking se deshabilita sin borrar código (#16). Las tareas 0 a 3 están hechas y en `main`. Las tareas 6 y 7 hay que replantearlas sin docking. El texto de las tareas 4 y 5 se conserva abajo como registro de lo que se había planeado.

## Global Constraints

- **Ninguna etiqueta de método puede nombrar un método que no es el que corre.** Cadenas prohibidas en `src/` y `server.ts` al terminar: `proxy local`, `Motor compatible`, `MMFF94_steepest_descent_140_steps`, `LigandoLab3D`.
- **Ningún motor cae en silencio a otro.** Si un WebAssembly no carga o un cálculo no converge, la herramienta falla con un mensaje que dice cuál; nunca devuelve un número de un método sustituto.
- **Ninguna entrada faltante se reemplaza por una molécula por defecto.** El SMILES de paracetamol `CC(=O)Nc1ccc(O)cc1` usado como relleno desaparece del código.
- **El valor esperado de un test nunca sale de la salida del módulo que se testea.** Sale de una fuente externa citada en el propio test: binario nativo, literatura o la validación de ChEtool en `docs/validacion/`.
- **Las tolerancias se declaran antes de correr**, en el test, con su justificación en un comentario.
- Versiones fijadas: `@peterspackman/occjs` exactamente `0.9.7`; Webina `1.0.5`; `openchemlib` `^9.26.0` (la que ya está).
- Los binarios WebAssembly se sirven desde la propia app (`public/lib/`), no desde una CDN.
- Se conservan los encabezados COOP/COEP que `server.ts:13-17` ya pone.
- El formato de los archivos de salida conserva las líneas `REMARK` que el auditor (`provenance.ts:303`) y los interlocks leen: `SMILES`, `CHARGE_MODEL`, `BOX_NAME`, `BOX_ROLE_DECLARED`, `BOX_CENTER`, `BOX_SIZE`, `EXHAUSTIVENESS`, `PH_TRABAJO`, `PROTONATION_STATE`.
- Idioma de mensajes, etiquetas y documentación: español rioplatense, como el resto de la app.
- Licencias: occjs es `GPL-3.0-or-later OR LGPL-3.0-or-later`; Open Babel es GPL-2.0; Webina es Apache-2.0. Cada binario viaja con su licencia.

## Review Focus

1. **SMILES vacío, inválido o archivo sin SMILES** → la herramienta falla con «No se pudo leer una estructura de `<archivo>`»; no genera ningún archivo. (Tarea 1)
2. **Molécula con carga neta** (carboxilato, amonio) → la carga total se pasa a xTB; un cálculo con carga equivocada no puede salir con veredicto «acepta». (Tarea 2)
3. **SCF que no converge, o elemento que GFN2 o MMFF94 no parametrizan** → veredicto `no_verificable` con la causa; ningún HOMO/LUMO en el archivo. (Tareas 1 y 2)
4. **El WebAssembly no carga** (sin conexión en la primera visita, 33 MB de occjs, navegador sin `SharedArrayBuffer`) → error que nombra el motor y la causa; la interfaz no queda colgada. (Tareas 2 y 4)
5. **Molécula grande o docking largo** → el cálculo corre fuera del hilo principal y la interfaz sigue respondiendo; se puede cancelar. (Tareas 2 y 4)

---

## Estructura de archivos

```
src/engines/
  ocl3d.ts        confórmero 3D y MMFF94 con OpenChemLib
  xtb.ts          GFN2-xTB con occjs
  obabel.ts       conversión a PDBQT con Open Babel
  vina.ts         docking con Webina
  errors.ts       EngineError: { engine, cause }
public/lib/Webina/      copiado de modelado_online/app/lib/Webina/
public/lib/openbabel/   copiado de modelado_online/app/lib/openbabel/
tests/
  engines/*.test.ts     corren en Node
  browser/*.test.ts     corren en Chromium (obabel, vina)
  fixtures/             geometrías, receptor, poses y valores de referencia
  etiquetas.test.ts     cadenas prohibidas
docs/validacion/etapa0-motores.md   registro de lo medido
LICENCIAS.md
```

`src/lib/chemistry.ts` (2.052 líneas) pierde `relaxCoordinatesMMFF`, `jacobiEigenvalues`, la función de puntaje y `runLocalDocking`; conserva los lectores de archivos, `detectInteractions`, `checkPoseStericClashes`, `buildContactMatrix`, `compareActiveVsNull` y `parseDlgFile`.

---

### Task 0: Repositorio y corredor de tests

**Files:**
- Create: `vitest.config.ts`, `tests/humo.test.ts`, `tests/etiquetas.test.ts`
- Modify: `package.json`

**Interfaces:**
- Produces: scripts `npm test` (proyecto `node`) y `npm run test:browser` (proyecto `browser`, Chromium con Playwright, sirviendo `public/` con los encabezados COOP `same-origin` y COEP `credentialless`).

- [ ] **Step 1:** `git init` sobre el contenido del zip `untitled_10.zip`; primer commit «app de AI Studio tal como se exportó». Ese commit es la línea de base contra la que se compara todo.
- [ ] **Step 2:** Agregar `vitest`, `@vitest/browser` y `playwright` como dependencias de desarrollo. `vitest.config.ts` con dos proyectos: `node` (`tests/**/*.test.ts` salvo `tests/browser/`) y `browser`.
- [ ] **Step 3: Test de humo.** `tests/humo.test.ts`: `computeSha256(textToBytes('abc'))` da `ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad` (vector estándar de SHA-256). Correr `npm test`; esperado: pasa. Prueba que el corredor ve el código de la app.
- [ ] **Step 4: Test de etiquetas, que tiene que fallar.** `tests/etiquetas.test.ts` lee todos los archivos de `src/` y `server.ts` y exige que ninguno contenga `proxy local`, `Motor compatible`, `MMFF94_steepest_descent_140_steps`, `LigandoLab3D` ni `CC(=O)Nc1ccc(O)cc1`. Correr; esperado: FALLA listando cada archivo y línea. Queda en rojo hasta la Tarea 6; se marca con `test.fails` y se le saca la marca ahí.
- [ ] **Step 5:** Commit.

### Task 1: Geometría 3D y minimización reales (OpenChemLib)

**Files:**
- Create: `src/engines/ocl3d.ts`, `src/engines/errors.ts`, `tests/engines/ocl3d.test.ts`
- Modify: `src/lib/chemistry.ts:174` (`generate3DConformerMol`), `:461` (`minimizeGeometry3D`)

**Interfaces:**
- Produces:
  - `class EngineError extends Error { engine: 'ocl'|'xtb'|'obabel'|'vina'; cause: string }`
  - `generateConformer(smiles: string, seed: number): Geometry3D`
  - `minimizeMmff94(molfile: string): { geometry: Geometry3D; initialEnergy: number; finalEnergy: number; iterations: number; converged: boolean }`
  - `type Geometry3D = { atomicNumbers: number[]; xyz: number[]; molfile: string; smiles: string; formalCharge: number }` — `xyz` en ångström, plano, con hidrógenos explícitos.
  - Constante `OCL_METHOD = 'MMFF94 (OpenChemLib ForceFieldMMFF94)'`.

- [ ] **Step 1: Tests que fallan.**
  - `generateConformer('c1ccccc1', 42)`: 12 átomos (6 C + 6 H); las seis distancias C–C entre 1,38 y 1,41 Å (benceno, 1,397 Å experimental). Tolerancia ±0,02 Å: es la precisión de MMFF94 en aromáticos.
  - `generateConformer('CC', 42)`: 8 átomos; C–C entre 1,50 y 1,54 Å; los ángulos H–C–H entre 105° y 112°.
  - `generateConformer('', 42)` y `generateConformer('no-es-smiles', 42)` tiran `EngineError` con `engine: 'ocl'`.
  - `generateConformer('[Fe]', 42)` seguido de `minimizeMmff94` tira `EngineError` cuya `cause` nombra el elemento.
  - `generateConformer('CC(=O)[O-]', 42).formalCharge === -1`.
  - Misma semilla, mismas coordenadas.
  - `minimizeMmff94` sobre un benceno con un carbono corrido 0,3 Å: `finalEnergy < initialEnergy` y las distancias C–C vuelven al rango de arriba.
- [ ] **Step 2:** Correr `npm test -- ocl3d`; esperado: FALLA por módulo inexistente.
- [ ] **Step 3:** Implementar con `OCL.ConformerGenerator(seed).getOneConformerAsMolecule` y `OCL.ForceFieldMMFF94(mol, 'MMFF94').minimise()`. En Node, `OCL.Resources.registerFromNodejs()` antes del primer uso; en el navegador, el registro equivalente de recursos estáticos al arrancar la app.
- [ ] **Step 4:** `generate3DConformerMol` y `minimizeGeometry3D` pasan a llamar a estas funciones. El bloque MOL de salida lleva `METHOD: MMFF94 (OpenChemLib ForceFieldMMFF94)` y la línea de programa deja de decir `LigandoLab3D`. Se borra el relleno con paracetamol de `minimizeGeometry3D`.
- [ ] **Step 5:** Correr `npm test`; esperado: pasa. Commit.

### Task 2: Cálculo electrónico real (GFN2-xTB con occjs)

**Files:**
- Create: `src/engines/xtb.ts`, `src/engines/xtb.worker.ts`, `tests/engines/xtb.test.ts`, `tests/fixtures/xtb-referencia.json`, `tests/fixtures/agua.xyz`, `tests/fixtures/efavirenz-mmff.xyz`
- Modify: `src/lib/chemistry.ts:596-680` (`ElectronicProperties`, `computeElectronicProperties`), `src/App.tsx:455-475`, `package.json`

**Interfaces:**
- Consumes: `Geometry3D`, `EngineError` (Tarea 1).
- Produces:
  - `gfn2SinglePoint(g: Geometry3D): Promise<Gfn2Result>`
  - `type Gfn2Result = { energyHartree: number; homoEv: number; lumoEv: number; gapEv: number; dipoleDebye: number; converged: boolean; iterations: number; charge: number; method: 'GFN2-xTB (occjs 0.9.7)' }`
  - `computeElectronicProperties(smiles: string): Promise<ElectronicProperties>` — ahora asíncrona; `ElectronicProperties.method` toma el valor de arriba y gana los campos `energyHartree`, `converged` y `charge`.

- [ ] **Step 1: Generar la referencia externa.** La genera un agente distinto del que implementa. Corre GFN2-xTB **nativo** (`xtb` 6.x o `tblite`) sobre `agua.xyz` y `efavirenz-mmff.xyz` y escribe en `xtb-referencia.json`, por sistema: energía total, HOMO, LUMO, y programa y versión usados. Si no se consigue un binario nativo en el entorno, la tarea se detiene y se avisa: no se sustituye por la salida de occjs.
- [ ] **Step 2: Tests que fallan.**
  - Para cada sistema de la referencia: `|energyHartree − ref| ≤ 1e-5` Eh; `|homoEv − ref| ≤ 0,01` eV; `|lumoEv − ref| ≤ 0,01` eV. Justificación en el comentario: mismo método y misma geometría sólo pueden diferir por criterio de convergencia.
  - `converged === true` en los dos.
  - Acetato (`CC(=O)[O-]`, geometría de la Tarea 1): `charge === -1`.
  - Geometría con dos átomos a 0,3 Å: la promesa se rechaza con `EngineError` (`engine: 'xtb'`) o resuelve con `converged: false`; en ningún caso devuelve HOMO/LUMO con `converged: true`.
  - Molécula de 60 átomos: resuelve (el corte en 42 átomos del código viejo ya no existe).
  - `method === 'GFN2-xTB (occjs 0.9.7)'`.
- [ ] **Step 3:** Correr; esperado: FALLA.
- [ ] **Step 4:** Implementar con `loadOCC`, `OCC.Molecule`, `OCC.XtbCalculator.fromMolecule(mol, OCC.XtbMethod.GFN2)` y `singlePoint()`, como `modelado_online/app/index.html:735-752`. Atención, anotado en el código de ChEtool: el constructor de `Molecule` toma ångström y `positions()` devuelve bohr. El dipolo se reconstruye con cargas más dipolos atómicos, igual que ahí. La carga total sale de `Geometry3D.formalCharge`.
- [ ] **Step 5:** En el navegador el cálculo corre en `xtb.worker.ts`; occjs se carga recién al primer uso (son 33 MB) y los archivos `.wasm` y `.data` se sirven desde la app. Falla de carga → `EngineError` con la causa.
- [ ] **Step 6:** `App.tsx:455` espera la promesa; si `converged` es falso, el archivo se crea con veredicto `no_verificable` y sin HOMO/LUMO/gap. El resumen deja de mostrar números en ese caso.
- [ ] **Step 7:** Correr `npm test`; esperado: pasa. Commit.

### Task 3: Preparación de PDBQT real (Open Babel)

**Files:**
- Create: `src/engines/obabel.ts`, `tests/browser/obabel.test.ts`, `public/lib/openbabel/*`
- Modify: `src/lib/chemistry.ts:682-740` (`preparePdbqtFromLigand`), `src/App.tsx:477-570`

**Interfaces:**
- Consumes: `Geometry3D`, `EngineError`.
- Produces:
  - `ligandToPdbqt(g: Geometry3D, ph: number): Promise<{ pdbqt: string; totalCharge: number; nTorsions: number }>`
  - `preparePdbqtFromLigand(smiles, ligandName, protonation?): Promise<{ pdbqtText: string; nTorsions: number; totalCharge: number }>` — asíncrona y **sin el parámetro `chargeModel`**.
  - Constante `PDBQT_CHARGE_MODEL = 'Gasteiger'`.

- [ ] **Step 1: Tests que fallan** (Chromium).
  - Ibuprofeno a pH 7,4: el PDBQT tiene `ROOT`, `ENDROOT` y `TORSDOF`; `totalCharge` entre −1,05 y −0,95 (carboxilato desprotonado; pKa 4,4 contra pH 7,4).
  - Ibuprofeno a pH 2,0: `totalCharge` entre −0,05 y 0,05.
  - Benceno: `nTorsions === 0`.
  - La suma de la columna de cargas del PDBQT coincide con `totalCharge` a ±0,01.
  - El texto conserva los `REMARK` `SMILES`, `CHARGE_MODEL: Gasteiger` y `PH_TRABAJO`.
- [ ] **Step 2:** Correr `npm run test:browser -- obabel`; esperado: FALLA.
- [ ] **Step 3:** Copiar `modelado_online/app/lib/openbabel/` a `public/lib/openbabel/`. Implementar como `ligandoAPDBQT` de `modelado_online/app/index.html:1150-1165`: `ObConversionWrapper`, entrada `mol`, `AddHydrogensWithParam(false, true, ph)`, salida `pdbqt`. Los `REMARK` del harness se anteponen al texto que devuelve Open Babel.
- [ ] **Step 4: La opción «Mulliken» se quita** de la interfaz y de la herramienta: Open Babel escribe cargas de Gasteiger y ningún motor de la app calcula Mulliken para un PDBQT. Si la declaración de protonación del interlock I1 implica una carga total distinta de la que dio Open Babel a ese pH, el archivo se crea con esa discrepancia en `audit.discrepancies`; no se corrige ninguna de las dos en silencio.
- [ ] **Step 5:** Correr; esperado: pasa. Commit.

### Task 4: Docking real (Webina) — CANCELADA (31-dic-2026)

**Files:**
- Create: `src/engines/vina.ts`, `tests/browser/vina.test.ts`, `public/lib/Webina/*`, `tests/fixtures/2B6A_receptor.pdbqt`, `tests/fixtures/T50_ligando.pdbqt`
- Modify: `src/lib/chemistry.ts:882-1065` (se borra `runLocalDocking` y la función de puntaje), `src/App.tsx:675-713`, `src/types/workspace.ts` (tipo de caja)

**Interfaces:**
- Consumes: `ligandToPdbqt` (Tarea 3), `EngineError`.
- Produces:
  - `runVina(p: { receptorPdbqt: string; ligandPdbqt: string; center: [number,number,number]; size: [number,number,number]; exhaustiveness: number; seed: number; cpu: number; signal?: AbortSignal }): Promise<{ posesPdbqt: string; stdout: string; energies: number[] }>`
  - Constante `VINA_ENGINE = 'AutoDock Vina 1.2.3 (Webina 1.0.5, WebAssembly)'`.

- [ ] **Step 1: Fixtures.** Copiar `2B6A_receptor.pdbqt` de `modelado_online/app/datos/`. `T50_ligando.pdbqt` es el primer `MODEL` de `modelado_online/docs/validacion/datos/T50_redock.pdbqt`.
- [ ] **Step 2: Tests que fallan** (Chromium).
  - **Contraste con el nativo.** T50 contra 2B6A, centro `[145.876, -24.851, 74.796]`, tamaño `[31, 31, 31]`, exhaustiveness 10, semilla 42: la mejor energía cumple `|ΔG − (−12,543)| ≤ 0,15` kcal/mol. Referencia: Vina nativo 1.2.3, `docs/validacion/02-contraste-vina-nativo.md` de ChEtool, donde Webina dio −12,501. Tolerancia: tres veces y media la diferencia ya medida entre nativo y WebAssembly.
  - Misma semilla y `cpu: 1`: dos corridas dan las mismas energías.
  - `energies` está ordenado de menor a mayor y su largo coincide con la cantidad de `MODEL` de `posesPdbqt`.
  - `parseDlgFile` (`chemistry.ts:1509`) lee la salida, la reconoce como formato `vina` y devuelve la misma cantidad de poses y las mismas energías.
  - Receptor vacío → `EngineError` con `engine: 'vina'`.
  - `signal` abortado a los 2 s → la promesa se rechaza y el worker termina.
- [ ] **Step 3:** Correr; esperado: FALLA.
- [ ] **Step 4:** Copiar `modelado_online/app/lib/Webina/` a `public/lib/Webina/`. Implementar como `modelado_online/app/index.html:1180-1206`: escribir `/receptor.pdbqt` y `/ligand.pdbqt` en el sistema de archivos del módulo, `callMain` con los argumentos, leer `/ligand_out.pdbqt` al salir. Se agrega `--seed`.
- [ ] **Step 5:** El archivo de salida de la herramienta es el PDBQT de poses de Vina con los `REMARK` del harness adelante, más `REMARK ENGINE: AutoDock Vina 1.2.3 (Webina 1.0.5, WebAssembly)` y `REMARK SEED`. El resumen informa la cantidad real de poses, no «9 poses generadas».
- [ ] **Step 6:** `App.tsx:675`: la semilla es un campo de la herramienta, por defecto 42, y queda en la procedencia.
- [ ] **Step 7:** Correr; esperado: pasa. Commit.

### Task 5: Receptor de PDB a PDBQT — CANCELADA (31-dic-2026)

**Files:**
- Modify: `src/engines/obabel.ts`, `src/App.tsx:675-713`, `tests/browser/obabel.test.ts`
- Create: `tests/fixtures/2B6A.pdb`

**Interfaces:**
- Produces: `receptorToPdbqt(pdbText: string, ph: number): Promise<string>` — rígido, sin `ROOT` ni `TORSDOF`.

Hoy la herramienta de docking toma el receptor como `.pdb`; Vina necesita PDBQT, y en ChEtool los receptores ya vienen convertidos.

- [ ] **Step 1: Tests que fallan.**
  - `receptorToPdbqt` sobre `2B6A.pdb` (bajado de RCSB, cadena de proteína sin ligando ni aguas): no contiene `ROOT`; cada línea `ATOM` tiene tipo AutoDock en la última columna; la cantidad de átomos pesados coincide con la del PDB de entrada.
  - Redocking de T50 contra ese receptor convertido, mismos parámetros que la Tarea 4: `|ΔG − (−12,543)| ≤ 0,5` kcal/mol. Tolerancia más ancha que en la Tarea 4 porque la preparación del receptor (hidrógenos, cargas) no es la misma que la del archivo validado.
- [ ] **Step 2:** Correr; esperado: FALLA.
- [ ] **Step 3:** Implementar con Open Babel: entrada `pdb`, hidrógenos polares a `ph`, salida `pdbqt` con la opción de receptor rígido (`r`).
- [ ] **Step 4: Compuerta.** Si el envoltorio WebAssembly de Open Babel no expone opciones de salida, o el redocking queda fuera de tolerancia, **no se afloja el test**: la herramienta de docking pasa a exigir un receptor `.pdbqt` y lo dice en su mensaje, y la conversión queda anotada como pendiente en `docs/validacion/etapa0-motores.md` con lo que se midió.
- [ ] **Step 5:** `App.tsx:675` acepta receptor `.pdbqt` directo o `.pdb` convertido; el archivo convertido se guarda en el árbol con su procedencia (padre: el `.pdb`).
- [ ] **Step 6:** Correr; esperado: pasa, o compuerta aplicada. Commit.

### Task 6: Etiquetas, descripciones y manual

**Files:**
- Modify: `server.ts:33-170` (`CHEMISTRY_TOOLS`), `src/data/helpManual.ts`, `src/components/ToolsPanel.tsx`, `src/lib/chemistry.ts`, `tests/etiquetas.test.ts`

- [ ] **Step 1:** Sacarle `test.fails` a `tests/etiquetas.test.ts`. Correr; esperado: FALLA con lo que quede.
- [ ] **Step 2:** Las descripciones de `run_geometry_3d`, `run_minimize`, `run_electronic`, `run_prepare_pdbqt` y `run_docking` en `server.ts` nombran el motor con las constantes `OCL_METHOD`, `Gfn2Result.method`, `PDBQT_CHARGE_MODEL` y `VINA_ENGINE`. El manual (`helpManual.ts`) dice lo mismo.
- [ ] **Step 3:** Borrar de `chemistry.ts` el código muerto: `relaxCoordinatesMMFF`, `idealBondLength`, `jacobiEigenvalues`, la función de puntaje y `mulberry32` si ya nadie lo usa.
- [ ] **Step 4: Test agregado a `etiquetas.test.ts`:** cada constante de método aparece en al menos una descripción de `CHEMISTRY_TOOLS`.
- [ ] **Step 5:** Correr `npm test`, `npm run test:browser` y `npm run lint`; esperado: los tres pasan. Commit.

### Task 7: Registro de validación y licencias

**Files:**
- Create: `docs/validacion/etapa0-motores.md`, `LICENCIAS.md`

- [ ] **Step 1:** `LICENCIAS.md`: tabla de componentes con versión, licencia y origen (occjs `GPL-3.0-or-later OR LGPL-3.0-or-later`; Open Babel GPL-2.0; Webina Apache-2.0; OpenChemLib BSD-3-Clause; 3Dmol BSD-3-Clause), y la advertencia de `modelado_online/app/lib/LEEME.md` sobre distribuir Open Babel junto al resto.
- [ ] **Step 2:** `docs/validacion/etapa0-motores.md`, estilo cuaderno de laboratorio: por motor, qué se reemplazó (archivo y línea del código viejo), con qué, el valor de referencia y su fuente, la tolerancia declarada, el valor obtenido, la fecha, el commit y el comando exacto para repetirlo. Incluye lo que no se pudo verificar y la compuerta de la Tarea 5 si se aplicó.
- [ ] **Step 3: Verificación en el navegador real.** `npm run dev`, abrir la app, y con el TP demo correr Geometría 3D, Minimizar, Energías electrónicas, Preparar PDBQT y Docking. Anotar en el registro el tiempo de cada una y que la interfaz no se congela durante xTB ni durante el docking. Esto no lo cubre ningún test automático.
- [ ] **Step 4:** Commit.

---

## Qué queda afuera de este plan

- Los descriptores (`run_descriptors`): hoy usan `MoleculeProperties` de OpenChemLib, que es real; ChEtool usa RDKit y lo validó contra el RDKit de línea de comandos. Unificarlos es una decisión aparte.
- Los hallazgos de QA de la app que no son de motores (capturas dibujadas del manual, cobertura de interlocks).
- Todo el dominio de excipientes.
