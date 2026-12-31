# Sonda: hacer andar Open Babel y Vina en este proyecto

31 de diciembre de 2026. Es una **sonda**, no la validación definitiva: sirve para contestar
«¿se puede?» antes de escribir las tareas 3 y 4 del plan de la etapa 0. Los tests de verdad los
escriben esas tareas.

## Respuesta corta

Sí, y ChEtool ya lo había resuelto. El código que funciona está en
`app/index.html` de `dimacio/modelado_online`, líneas 1109 a 1215. Esta sonda lo trae a este
proyecto, resuelve tres obstáculos propios de Vite y mide el control.

## Qué se midió

| Magnitud | Valor |
|---|---|
| Redocking del control T50 contra 2B6A, medido acá en Chromium | **−12,436 kcal/mol** |
| Vina 1.2.3 nativo (referencia de ChEtool) | −12,543 |
| Webina en ChEtool, corrida sin semilla fija | −12,501 |
| Diferencia contra el nativo | 0,107 |
| Tolerancia declarada en el plan | ±0,15 |

Parámetros: caja centrada en (145,876; −24,851; 74,796), 31×31×31 Å, exhaustiveness 10,
`energy_range` 3, `cpu` 1, `seed` 42. Ligando: el primer MODEL de `T50_redock.pdbqt` de ChEtool.
Receptor: `2B6A_receptor.pdbqt` de ChEtool.

La suite completa del navegador, con el docking adentro, tarda unos 40 segundos.

## Los tres obstáculos, y cómo se resolvieron

1. **Vite no sirve un `.js` de `/public` como módulo.** El pegamento de Emscripten de Vina es un
   módulo ES y usa `import.meta.url` para ubicar `vina.worker.js`, así que tampoco sirve un
   `<script>`, ni un blob. Solución: el pegamento va en `src/vendor/webina-vina.js`, donde Vite
   lo procesa, y el `.wasm` y el worker quedan en `public/lib/Webina/`, apuntados con
   `locateFile` y `mainScriptUrlOrBlob`.
2. **Vina necesita `crossOriginIsolated`** (habilita `SharedArrayBuffer`). Ya estaba resuelto:
   `server.ts` pone COOP `same-origin` y COEP `credentialless`, y la tarea 0 configuró el
   proyecto de tests de navegador con las mismas cabeceras. La sonda lo verifica explícitamente.
3. **Open Babel es Emscripten viejo**: no expone `.ready`. Hay que esperar
   `onRuntimeInitialized`, salvo que `calledRun` ya sea verdadero.

## Hallazgo de química, que cambia la tarea 3

**El escritor de PDBQT de Open Babel une los hidrógenos no polares** al carbono que los lleva,
que es el modelo de átomo unido que AutoDock espera. Etano sale con **2 líneas `ATOM`**, no 8.

La implementación a mano que tiene hoy la app **no los une**: lista cada hidrógeno con tipo `H`
y carga 0. O sea que no es sólo que una esté escrita a mano y la otra no: **producen archivos
distintos**, con distinta cantidad de átomos y distinta tipificación. La tarea 3 tiene que
contar con eso, y el interlock que lee átomos pesados hay que volver a mirarlo con la salida
real de Open Babel, no con la de ahora.

## Qué falta

- Esto **no es** la tarea 3 ni la 4: es la prueba de que se puede. Falta escribirlas con TDD,
  con el ligando entrando desde SMILES (la sonda parte de un PDBQT ya hecho) y con la
  preparación del receptor desde PDB.
- Falta medir cuánto cambia el resultado con la semilla: la referencia de ChEtool se corrió sin
  semilla fija, así que los 0,065 de diferencia contra ella pueden ser sólo eso.
- Las licencias no cambian: Open Babel sigue siendo GPL-2.0 con archivos mezclados y sigue
  cargándose a distancia de brazo. Ver `LICENCIAS.md`.
