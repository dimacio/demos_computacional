# La IA propone, el usuario confirma — plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Que el chat pueda registrar propuestas de ionización, de cambio de criterio y de regla nueva, que sólo el usuario puede aceptar o rechazar, con registro completo en la campaña.

**Architecture:** Un módulo puro `src/lib/propuestas.ts` define el registro y sus reglas de validez; la campaña lo persiste en `Campaign.propuestas`. El chat sólo puede *crear* registros (tres funciones nuevas del modelo); *aplicar* es una función aparte que sólo invoca la interfaz cuando el usuario confirma.

**Tech Stack:** TypeScript, React 19, Vite 8, Vitest (proyectos `node` y `browser`), IndexedDB. `npm install --legacy-peer-deps`.

**Spec:** `docs/superpowers/specs/2026-12-31-ia-propone-design.md`

## Global Constraints

- Ninguna etiqueta, texto, manual o prompt nombra un método o control que no corre.
- La IA nunca aplica: ninguna ruta del chat puede llamar a `aplicarPropuestaCriterio`, `handleDeclararIonizacion` ni escribir `declaracionIonizacion` o el archivo de criterios.
- La IA no puede proponer omitir una declaración.
- Toda propuesta queda registrada: pendiente, aceptada, rechazada o inválida, con motivo.
- El valor esperado de un test no sale del módulo que se testea (hashes con `node:crypto`, cargas contadas a mano).
- No se modifica ningún test existente; no se toca el catálogo de grupos ni S1–S3.
- TDD: cada test primero en rojo. Textos y commits en español.
- Verificación de cada tarea: `npm test`, `npm run lint`; la última además `npm run test:browser` y `npx vite build`.

## Review Focus

1. Propuesta de criterio aceptada después de que el archivo de criterios cambió → no se aplica, pasa a inválida. (Tarea 1)
2. Propuesta de ionización sobre un archivo que después se borró, o cuyo pH de criterios cambió → inválida al aceptar. (Tarea 1)
3. La IA intenta proponer una omisión, un estado que la ventana no ofrece, o un compuesto bloqueado por sal → inválida registrada; el esquema de la función del modelo no tiene campo para omitir. (Tareas 1 y 2)
4. Valor de criterio que deja el archivo inválido (pH fuera de rango, `pka_min` > `pka_max`) → inválida registrada, archivo intacto. (Tarea 1)
5. Campaña vieja sin `propuestas` → carga con lista vacía; exportar e importar conserva todas las propuestas con su estado. (Tarea 1)

---

### Task 1: Registro de propuestas y reglas de validez

**Files:**
- Create: `src/lib/propuestas.ts`
- Modify: `src/types/workspace.ts` (campo `propuestas?: Propuesta[]` en `Campaign`), `src/lib/storage.ts` (normalizar a `[]` al cargar; exportar e importar el campo)
- Test: `tests/propuestas.test.ts`, y un caso en `tests/browser/` para ida y vuelta por IndexedDB

**Interfaces:**
- Consumes: `detectIonizableGroups`, `estructuraParaIonizacion`, `esSalOMezclaCargada` (`src/lib/interlocks.ts`); `resolveCampaignCriteria`, `findCampaignCriteriaFile`, `updateTomlKeyPreservingComments`, `parseCriteriaToml` (`src/lib/criteria.ts`); `reemplazarArchivoCriterios` (`src/lib/campanaBase.ts`); `smilesDeArchivo` (`src/lib/calculos.ts`).
- Produces:

```ts
export type TipoPropuesta = 'ionizacion' | 'criterio' | 'regla';
export type EstadoPropuesta = 'pendiente' | 'aceptada' | 'rechazada' | 'invalida';
interface PropuestaBase {
  id: string; tipo: TipoPropuesta; origen: 'ia';
  motivo: string;                       // el que dio la IA
  estado: EstadoPropuesta;
  creadaEn: string;                     // ISO
  criteriosSha256AlProponer: string | null;
  resueltaEn?: string; notaResolucion?: string;   // nota del usuario o motivo de invalidez
}
export interface PropuestaIonizacion extends PropuestaBase {
  tipo: 'ionizacion'; fileId: string; fileName: string; ph: number;
  decisions: Partial<Record<IonizableGroupType, ProtonationStateChoice>>;
  modificadaPorUsuario?: boolean;       // se fija al aceptar
}
export interface PropuestaCriterio extends PropuestaBase {
  tipo: 'criterio'; clave: string;      // 'seccion.clave', p. ej. 'ionizacion.pH'
  valorActual: string; valorPropuesto: string;
  sha256Antes?: string; sha256Despues?: string;   // se fijan al aceptar
}
export interface PropuestaRegla extends PropuestaBase {
  tipo: 'regla'; titulo: string; queControlar: string; errorQueEvita: string;
}
export type Propuesta = PropuestaIonizacion | PropuestaCriterio | PropuestaRegla;

export function crearPropuestaIonizacion(p: { files: WorkspaceFile[]; fileId: string; decisions: Record<string, string>; motivo: string; ahora: string }): PropuestaIonizacion;
export function crearPropuestaCriterio(p: { files: WorkspaceFile[]; clave: string; valorPropuesto: string; motivo: string; ahora: string }): PropuestaCriterio;
export function crearPropuestaRegla(p: { files: WorkspaceFile[]; titulo: string; queControlar: string; errorQueEvita: string; motivo: string; ahora: string }): PropuestaRegla;
export function revalidar(p: Propuesta, files: WorkspaceFile[]): { vigente: true } | { vigente: false; motivo: string };
export function rechazar<T extends Propuesta>(p: T, nota: string, ahora: string): T;
export function invalidar<T extends Propuesta>(p: T, motivo: string, ahora: string): T;
export async function aplicarPropuestaCriterio(p: PropuestaCriterio, files: WorkspaceFile[], nota: string, ahora: string): Promise<{ files: WorkspaceFile[]; propuesta: PropuestaCriterio }>;
export function aceptarPropuestaIonizacion(p: PropuestaIonizacion, declaracionConfirmada: ProtonationDeclaration, nota: string, ahora: string): PropuestaIonizacion;
export function aceptarPropuestaRegla(p: PropuestaRegla, nota: string, ahora: string): PropuestaRegla;
export function notaDeLinaje(p: Propuesta): string;   // «Propuesta por la IA (id …): …; confirmada por el usuario el …»
```

Las tres `crear…` nunca lanzan: devuelven la propuesta en `pendiente`, o en `invalida` con `notaResolucion` = motivo. `aplicarPropuestaCriterio` y `aceptar…` llaman a `revalidar` primero; si no está vigente devuelven la propuesta en `invalida` y los `files` sin tocar.

- [ ] **Step 1: tests en rojo** (`tests/propuestas.test.ts`), uno por línea:
  - ácido acético `CC(=O)O`: proponer `{acido_carboxilico:'neutro'}` → `pendiente`, `ph` = el del archivo de criterios, `criteriosSha256AlProponer` = sha256 del archivo calculado con `node:crypto`.
  - glicina `NCC(=O)O` con decisión sólo para el carboxilo → `invalida`, la nota nombra el grupo que falta.
  - benceno → `invalida` («sin grupos ionizables detectados»).
  - `CC(=O)[O-].[Na+]` → `invalida`, la nota contiene «sal o mezcla».
  - decisión `'omitir'` o `'bypass'` o un tipo de grupo inexistente → `invalida`.
  - `fileId` inexistente → `invalida`.
  - criterio `ionizacion.pH` `'5.0'` → `pendiente`, `valorActual` `'7.4'`.
  - criterio con clave inexistente (`ranking.umbral`) → `invalida`.
  - criterio `ionizacion.pH` `'15'` y `ionizacion.pka_min` `'11'` (mayor que `pka_max` 10) → `invalida`; el archivo no cambia.
  - criterio igual al valor actual → `invalida`.
  - `aplicarPropuestaCriterio`: el archivo que gobierna pasa a tener el valor nuevo, conserva sus comentarios, su sha256 cambia; la propuesta queda `aceptada` con `sha256Antes`/`sha256Despues` (comparados con `node:crypto`) y el archivo lleva `notaDeLinaje`.
  - Review Focus 1: proponer pH 5.0, editar el archivo a pH 6.0 por fuera, aplicar → `invalida`, archivo en 6.0.
  - Review Focus 2: proponer ionización, quitar el archivo de `files`, `revalidar` → no vigente; proponer ionización, cambiar pH de criterios, `revalidar` → no vigente.
  - `rechazar` guarda nota y fecha y no toca `files`.
  - `aceptarPropuestaIonizacion` con una declaración distinta de la propuesta → `modificadaPorUsuario: true`.
  - `crearPropuestaRegla` → `pendiente`; `aceptarPropuestaRegla` no cambia `files`.
- [ ] **Step 2:** `npx vitest run tests/propuestas.test.ts` → falla por módulo inexistente.
- [ ] **Step 3:** implementar `src/lib/propuestas.ts` y el campo en `Campaign`. Los ids: `prop-` + `crypto.randomUUID()`.
- [ ] **Step 4:** tests en verde.
- [ ] **Step 5: persistencia, rojo primero** — Review Focus 5: en `tests/propuestas.test.ts`, exportar con `exportCampaignToJson` una campaña con tres propuestas (una de cada estado) e importarla conserva las tres idénticas; una campaña sin el campo carga con `propuestas: []`. En `tests/browser/`, guardar → reabrir conserva las propuestas.
- [ ] **Step 6:** `npm test && npm run lint` en verde. Commit: `Registro de propuestas de la IA: tipos, validez y persistencia (issue #23)`.

### Task 2: El chat puede proponer (y sólo proponer)

**Files:**
- Modify: `server.ts` (tres `functionDeclarations` y una regla del prompt), `src/App.tsx` (despacho de las llamadas del modelo, cerca de `fnToToolId`), `src/lib/reglasActivas.ts` si el prompt se arma desde ahí
- Test: `tests/propuestas-chat.test.ts`

**Interfaces:**
- Consumes: Task 1 (`crearPropuestaIonizacion`, `crearPropuestaCriterio`, `crearPropuestaRegla`, `Propuesta`).
- Produces: funciones del modelo `proponer_ionizacion { fileId, decisiones: [{grupo, estado}], motivo }`, `proponer_criterio { clave, valor, motivo }`, `proponer_regla { titulo, queControlar, errorQueEvita, motivo }`; y `export function despacharPropuestaDelModelo(llamada: { name: string; args: Record<string, unknown> }, files: WorkspaceFile[], ahora: string): { propuesta: Propuesta; respuestaAlModelo: string } | null` en `src/lib/propuestas.ts` (devuelve `null` si `name` no es una de las tres).

`respuestaAlModelo`: para `pendiente`, «Propuesta registrada (id …). Queda pendiente de que el usuario la confirme; no se aplicó nada.»; para `invalida`, «Propuesta inválida, registrada (id …): <motivo>».

- [ ] **Step 1: tests en rojo:**
  - `despacharPropuestaDelModelo` con cada una de las tres llamadas devuelve la propuesta correspondiente y el texto exacto de arriba; con `run_geometry_3d` devuelve `null`.
  - argumentos mal formados (sin `motivo`, `decisiones` que no es lista) → propuesta `invalida`, nunca excepción.
  - Review Focus 3: los esquemas declarados en `server.ts` no tienen ningún campo llamado `omitir`, `bypass` ni `motivoOmision`, y el `enum` de `estado` es exactamente el de `ProtonationStateChoice`.
  - Global Constraint: en `src/App.tsx`, la rama que atiende las llamadas del modelo no contiene `aplicarPropuestaCriterio`, `aceptarPropuesta`, `handleDeclararIonizacion` ni `handleSaveCriteriaToml` (búsqueda en el texto de esa función) **y**, como comportamiento, tras `despacharPropuestaDelModelo` los `files` devueltos a la campaña son los mismos objetos que entraron.
  - el prompt del servidor contiene la regla nueva y no dice que la IA «declara», «aplica» ni «cambia».
- [ ] **Step 2:** correr → rojo.
- [ ] **Step 3:** implementar. En `App.tsx` la propuesta se agrega a `campaign.propuestas` vía `updateActiveCampaign` y `respuestaAlModelo` vuelve como resultado de la función; queda en `toolTraces` del mensaje.
- [ ] **Step 4:** `npm test && npm run lint` en verde. Commit: `El chat puede registrar propuestas; no puede aplicarlas (issue #23)`.

### Task 3: El usuario decide; docs

**Files:**
- Create: `src/components/PropuestasPanel.tsx`
- Modify: `src/App.tsx` (estado, aceptar/rechazar, apertura de la ventana de S1 con propuesta), `src/components/InterlockModals.tsx` (prop opcional `propuesta?: PropuestaIonizacion`: precarga `decisions`, muestra «Propuesta por la IA» y su motivo), `src/data/helpManual.ts`, `README.md`, `docs/interaccion/bitacora.md` («Cambios de alcance», 31-dic 15:52)
- Test: `tests/propuestas-ui.test.ts`, `tests/browser/propuestas.test.ts`

**Interfaces:**
- Consumes: Task 1 completa; `handleDeclararIonizacion`, `contextoDeclaracion`, `setPedidoS1` de `App.tsx`.
- Produces: nada para otras tareas.

Comportamiento:
- El panel lista las propuestas, pendientes primero, con tipo, motivo de la IA, fecha y estado; las resueltas muestran nota y fecha. Cada pendiente tiene «Revisar» (ionización), «Aceptar» (criterio, regla) y «Rechazar»; aceptar y rechazar piden una nota (puede ir vacía al aceptar; obligatoria al rechazar).
- Criterio: antes de aceptar se muestra clave, valor actual, valor propuesto y motivo. Aceptar llama a `aplicarPropuestaCriterio`.
- Ionización: «Revisar» llama a `revalidar`; si está vigente abre la ventana de S1 con `propuesta`; al confirmar corre el camino existente de `handleDeclararIonizacion` y además `aceptarPropuestaIonizacion`, y la nota de linaje del archivo es `notaDeLinaje(p)`. Cerrar la ventana deja la propuesta pendiente. La ventana no ofrece nada nuevo: «Omitir dejando constancia» sigue siendo acción del usuario y, si la usa, la propuesta queda `rechazada` con nota «el usuario omitió la declaración».
- Si `revalidar` dice que no está vigente, la propuesta pasa a `invalida` con ese motivo y se informa.

- [ ] **Step 1: tests en rojo:**
  - navegador: campaña con ácido acético y una propuesta de ionización pendiente → «Revisar» abre la ventana con el estado propuesto seleccionado y el texto «Propuesta por la IA»; confirmar deja la propuesta `aceptada`, el archivo con `declaracionIonizacion` y una nota de linaje que contiene «Propuesta por la IA» y «confirmada por el usuario».
  - navegador: propuesta de criterio pH 5.0 → se ven «7.4» y «5.0»; aceptar cambia el archivo y la propuesta queda `aceptada`; reabrir la campaña conserva todo.
  - navegador: rechazar sin nota no procede; con nota queda `rechazada` y el archivo de criterios no cambió (sha256 igual).
  - nodo: `InterlockModals` sin `propuesta` se comporta igual que antes (los tests existentes no se tocan y siguen en verde).
  - nodo: manual y README describen las tres propuestas y dicen que la IA no aplica.
- [ ] **Step 2:** correr → rojo.
- [ ] **Step 3:** implementar.
- [ ] **Step 4:** `npm test`, `npm run test:browser`, `npm run lint`, `npx vite build` en verde. Commit: `Panel de propuestas: el usuario acepta o rechaza; manual, README y bitácora (issue #23)`.
