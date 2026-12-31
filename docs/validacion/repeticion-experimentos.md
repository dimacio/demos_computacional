# Repetición de un experimento sobre etanol, en el navegador

Medición, no test. Sirve para saber qué da hoy una repetición de tres pasos con los motores reales en Chromium; no valida ningún motor ni fija ninguna tolerancia (el diseño no declara ninguna: la comparación es «idéntico» o «difiere», con los dos valores). El test que la produce (`tests/browser/experimentos-repeticion.browser.test.ts`) afirma sólo la estructura (tres pasos `ok`, tres comparaciones presentes, el experimento nuevo con origen `repeticion`); no afirma que los valores coincidan.

## Condiciones

| Qué | Valor |
|---|---|
| Corrida de la que sale la tabla (UTC) | 2026-12-31T23:12:25Z (hora de inicio del comando; una corrida del test, con el original y tres repeticiones). Se hicieron dos corridas más, cada una en una página nueva, que empezaron a las 23:12:30Z y a las 23:12:33Z; no están en la tabla y dieron los mismos valores. En total, tres corridas del test, de las cuales la primera es la de la tabla. Es la segunda medición: la primera (22:43:31Z, sobre el commit `4d097ea`) dio los mismos 20 valores; se volvió a medir porque la ronda de corrección posterior a la revisión final cambió código de `src/lib/` y de `src/engines/` |
| Commit del código medido | `41417c9d1ef7cbbd6f568a8951134ec47518b894` (rama `metodos-experimentos`, último commit de la ronda de corrección final antes de este documento), con el árbol de trabajo limpio. El commit que actualiza este documento es el siguiente en la rama y no cambia código |
| Motor de geometría y descriptores | `openchemlib` 9.26.0 (de `MOTORES`, leído de `node_modules`) |
| Motor electrónico | `@peterspackman/occjs` 0.9.7 (GFN2-xTB; de `MOTORES`) |
| Navegador | Chromium headless de Playwright, `HeadlessChrome/161.0.8219.4` (User-Agent que informó la propia página: `Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/161.0.8219.4 Safari/537.36`); el reporte de Vitest lo nombra `|browser (chromium)|` |
| Vitest | 5.1.2, Node v22.24.0, Linux x86_64 |
| Comando exacto | `npx vitest run --project browser tests/browser/experimentos-repeticion.browser.test.ts` |
| Muestra | `etanol.smi`, `CCO` |
| Criterios | `criterios.toml` de una campaña nueva (`DEFAULT_CRITERIA_TOML`); pH de trabajo 7,4; etanol no tiene grupos ionizables, S1 pasa sin declaración |
| Parámetros | por defecto: semilla 42, tope de iteraciones 4000 (registrados en cada paso) |

## Qué se hizo

Original: geometría 3D, minimizar (sobre la salida del paso 1) y energías electrónicas (la entrada que registra el paso 3 es la salida del paso 2, como al correrlas desde el panel en ese orden), cada paso grabado con `registrarPaso`. Después, tres veces seguidas, `repetirExperimento` sobre el mismo experimento original, sin diferencias de R1 (mismos criterios, motores y muestra), de modo que corrió directo. Cada repetición produjo salidas nuevas (`_rep1`, `_rep2`, `_rep3`) y un experimento nuevo con la comparación valor por valor.

## Resultado: valores numéricos de cada paso

Las tres repeticiones se compararon contra el mismo original. «Idéntico» es igualdad estricta (`===`) de cada número, sin tolerancia.

| Paso | Herramienta | Clave | Original | Repetición 1 | Repetición 2 | Repetición 3 | Idéntico en las tres |
|---|---|---|---|---|---|---|---|
| 1 | `geometry_3d` | `mmff94Energy` | -1.52 | -1.52 | -1.52 | -1.52 | sí |
| 1 | `geometry_3d` | `formalCharge` | 0 | 0 | 0 | 0 | sí |
| 1 | `geometry_3d` | `cargaUsada` | 0 | 0 | 0 | 0 | sí |
| 2 | `minimize` | `initialEnergy` | -1.517 | -1.517 | -1.517 | -1.517 | sí |
| 2 | `minimize` | `finalEnergy` | -1.517 | -1.517 | -1.517 | -1.517 | sí |
| 2 | `minimize` | `deltaEnergy` | 0 | 0 | 0 | 0 | sí |
| 2 | `minimize` | `rmsdShift` | 0 | 0 | 0 | 0 | sí |
| 2 | `minimize` | `iterationsUpperBound` | 4000 | 4000 | 4000 | 4000 | sí |
| 2 | `minimize` | `formalCharge` | 0 | 0 | 0 | 0 | sí |
| 2 | `minimize` | `cargaUsada` | 0 | 0 | 0 | 0 | sí |
| 3 | `electronic` | `charge` | 0 | 0 | 0 | 0 | sí |
| 3 | `electronic` | `nElectrons` | 26 | 26 | 26 | 26 | sí |
| 3 | `electronic` | `energyHartree` | -11.39128108 | -11.39128108 | -11.39128108 | -11.39128108 | sí |
| 3 | `electronic` | `iterations` | 10 | 10 | 10 | 10 | sí |
| 3 | `electronic` | `homoEv` | -11.1019 | -11.1019 | -11.1019 | -11.1019 | sí |
| 3 | `electronic` | `lumoEv` | 1.1939 | 1.1939 | 1.1939 | 1.1939 | sí |
| 3 | `electronic` | `gapEv` | 12.2958 | 12.2958 | 12.2958 | 12.2958 | sí |
| 3 | `electronic` | `dipoleDebye` | 1.793 | 1.793 | 1.793 | 1.793 | sí |
| 3 | `electronic` | `hardnessEv` | 6.1479 | 6.1479 | 6.1479 | 6.1479 | sí |
| 3 | `electronic` | `chemicalPotentialEv` | -4.954 | -4.954 | -4.954 | -4.954 | sí |

**Lectura exacta.** Los 20 valores numéricos de los tres pasos (3 + 7 + 10) dieron igual en las tres repeticiones: 60 comparaciones, 0 diferencias. La propia comparación que escribió la app en cada experimento nuevo dice lo mismo (3, 7 y 10 entradas por paso, todas «idéntico», ninguna «ausente»).

## Lo que esta medición no dice

- **Los números que se comparan ya vienen redondeados por la app antes de grabarse**: `mmff94Energy` a 2 decimales, las energías de `minimize` y `rmsdShift` a 3, `energyHartree` a 8, HOMO, LUMO, gap, dureza y potencial químico a 4 y el dipolo a 3 (`src/lib/chemistry.ts`). Una diferencia por debajo de ese redondeo no se vería en la tabla.
- **Los archivos de salida no son idénticos byte a byte, y se sabe por qué.** Los SHA-256 de las salidas de cada repetición difieren de los del original. Se comparó el texto de las nueve salidas de las repeticiones (tres `.mol` de geometría, tres `.mol` minimizados y tres `.json` electrónicos) con el de las del original: tras reemplazar las marcas de fecha ISO por `<FECHA>` (la línea «Generado con OpenChemLib (…)» lleva la hora real de cada corrida, y el bloque del harness lleva la fecha que se le pasó a cada paso) y sacar el sufijo `_repN`, los nueve textos son iguales a los del original, coordenadas incluidas (cuatro decimales). Es decir: lo único que cambia entre corridas es la fecha y el nombre. Se reproduce con `node docs/validacion/comparar-salidas.mjs .vitest/medicion-repeticion.json` después de correr el comando de arriba; la salida de la corrida de la tabla (y de las otras dos) fue:

```
salidas comparadas: 9; distintas tras normalizar: 0
valores comparados por la app: 60; no idénticos: 0
```

  (el script imprime además una línea por salida; las tres corridas dieron lo mismo).
- **Es una sola molécula chica (9 átomos con hidrógenos) y un solo navegador.** No dice nada de moléculas más grandes, de otros navegadores ni de otra versión de `occjs` u `openchemlib`; la pregunta del diseño («no se sabe si GFN2-xTB en el navegador da resultados idénticos bit a bit entre corridas») queda respondida sólo para este caso y a la precisión de redondeo de arriba.
- **Las tres repeticiones de la tabla corrieron en la misma página, una después de otra.** Las otras dos corridas (páginas nuevas, 23:12:30Z y 23:12:33Z) dieron los mismos valores y el mismo navegador.
- **Una repetición idéntica no prueba que el valor sea correcto**, sólo que el programa calcula lo mismo con las mismas condiciones. La validación de los motores contra referencias externas está en `tests/engines/` y en el README.
