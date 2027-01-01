# Caso de referencia calculado con el motor de la app

Tarea 7 del plan `docs/superpowers/plans/2026-12-31-solvatacion.md`. Es el resultado que la regla S6 compara con los pasos que se ordenan y que todo ordenamiento muestra (`src/data/referencia-calculada/resultado-calculado.json`).

## Qué se calculó

Para cada solvente de los dos conjuntos experimentales de la app (`src/data/referencia/`), el par soluto–solvente a la temperatura del conjunto, en Chromium sin ventana y por el mismo camino que el panel de solvatación (`ejecutarPaso('solvation', …)` → `calcularSolvatacion` → openCOSMO-RS en un worker nuevo por par), con los parámetros por defecto (semilla 42, tope de 4000 iteraciones). El número que se guarda es el de la salida de la app releída con su lector estricto: `rt_ln_gamma = residual + combinatorial` (kJ/mol).

- Paracetamol, Granberg y Rasmuson 1999, Tabla 1, 26 solventes a 303.15 K.
- Antraceno, Acree 2013, 22 solventes a 298.15 K. La fuente trae 23: 2,2'-oxybispropane (éter diisopropílico) quedó fuera del conjunto porque su estructura no se pudo verificar contra una base de datos (`docs/validacion/solventes-referencia.md`; campo `excluidos` del conjunto). No se calculó.

Motores: openchemlib 9.26.0 y @peterspackman/occjs 0.9.7. Configuración fija: b3lyp/def2-svp, 590 puntos angulares, radio de sonda 0 y volumen de líquido 0 (los de la librería). Un confórmero por molécula, MMFF94, semilla 42, tope 4000 iteraciones.

La geometría de cada molécula la genera la app desde el SMILES canónico de OpenChemLib. El 31-dic, en cambio, la línea de comandos usó geometrías propias del coordinador. Por eso los valores por solvente de esta corrida difieren de los del 31-dic (tabla de abajo, columna «App − 31-dic»), sin que haya cambiado el método ni la configuración.

## Qué se correlaciona (decisión del dueño, issue #18, 1-ene-2027)

El orden calculado se compara con la **fracción molar** del soluto, que es la magnitud con la que RT ln γ se relaciona termodinámicamente.

- Antraceno: Acree publica la fracción molar (x₁); se usa tal cual, sin conversión.
- Paracetamol: Granberg y Rasmuson publican g de paracetamol por kg de solvente. El valor publicado se conserva sin cambios (en el conjunto y en cada par del resultado), y la fracción molar se deriva con

  x₁ = (m/M₁) / (m/M₁ + 1000/M₂)

  donde m es el valor publicado (g de paracetamol por kg de solvente), M₁ la masa molar del paracetamol y M₂ la del solvente (g/mol). m/M₁ son los moles de paracetamol por kg de solvente y 1000/M₂ los moles de solvente en ese kg. Las masas molares no se escriben a mano: las calcula OpenChemLib desde el SMILES del conjunto (`relativeWeight` de la fórmula molecular) y quedan en cada par del resultado, con el nombre y la versión de OpenChemLib.

Controles de la conversión (`tests/solvatacion-fraccion-molar.test.ts`):
- Masas molares contra las fórmulas de ChEBI de `docs/validacion/solventes-referencia.md` con las masas atómicas abreviadas de CIAAW/IUPAC (Abridged Standard Atomic Weights 2024, basadas en Prohaska et al., Pure Appl. Chem. 2022, 94(5), doi:10.1515/pac-2019-0603): misma composición y misma masa a 1 decimal en las 41 moléculas.
- Fracciones molares contra las que calculó el coordinador el 31-dic con un script independiente (`tests/fixtures/paracetamol-fraccion-molar-31dic.json`): las 26 coinciden a 4 cifras significativas (diferencia relativa máxima 8.7e-6, por masas atómicas distintas en la quinta cifra).

Ordenar por g/kg y por fracción molar no da lo mismo, porque la masa molar del solvente cambia de un solvente a otro. Por eso la tabla de abajo da, para paracetamol, la estadística contra las dos magnitudes. **El 0.82 informado el 31-dic para paracetamol estaba medido contra la fracción molar, mientras que la app tenía guardados los g/kg.** Fue un error del coordinador, y la decisión del dueño lo corrige: la app correlaciona contra la fracción molar.

Antraceno: el 0.912 del 31-dic se citó con 23 solventes, con 2,2'-oxybispropane incluido. Con los 22 del conjunto, la línea de comandos da ρ = 0.9119; con los 23, 0.9121. A tres decimales, las dos cifras son 0.912 (tabla de abajo).

## Cómo se generó

1. Corrida, desde un worktree de git en el commit `c4db3e0` con el árbol limpio (el generador se niega si hay cambios o si encuentra líneas de otro commit):
   ```
   mkdir -p .referencia && nohup npm run referencia > .referencia/corrida.log 2>&1 &
   ```
   `npm run referencia` es `REFERENCIA=1 vitest run --project referencia` (`tests/referencia/generar.browser.test.ts`). El generador escribe una línea por par terminado en `.referencia/pares.jsonl` y, al relanzarlo, saltea los pares que ya tienen línea.
2. **La corrida llevó tres lanzamientos.** La máquina se interrumpió dos veces y cada vez se relanzó el mismo comando en el mismo commit. No se perdió ningún par guardado ni se recalculó ninguno; como mucho se perdió el par que estaba en curso en cada corte. Los dos huecos se ven en los tiempos (bloque generado, «Tiempos y lanzamientos»): 17 pares en el primer lanzamiento, 15 en el segundo y 16 en el tercero. El registro del tercer lanzamiento dice `Tests 18 passed | 32 skipped (50)`: son los 16 pares más los dos controles finales.
3. Resultado: 48 líneas, las 48 `ok`, todas del commit `c4db3e04a3ce4481ff9faea167bb377d789054f0`.
4. Copia de la corrida al repositorio, byte por byte (el archivo de avance no se versiona):
   ```
   cp .referencia/pares.jsonl docs/validacion/datos/caso-de-referencia-pares-c4db3e0.jsonl
   ```
   SHA-256: `52598931d57167434fe2dca38586b8ff81440302d73984013a55de049a589107`.
5. Armado del resultado y del bloque de números de este documento:
   ```
   npm run referencia:resumen
   ```
   Es `tsx scripts/referencia-resumen.mts`. Por omisión lee la copia guardada; con `-- --entrada .referencia/pares.jsonl` lee el archivo de la corrida. Se niega si falta un par, si alguno no está `ok` o si hay líneas de más de un commit. La estadística sale de `estadisticaDePares` de la app, el mismo código con que el lector la vuelve a calcular.

   `tests/solvatacion-referencia-calculada.test.ts` exige dos cosas: que `resultado-calculado.json` sea exactamente lo que da el script con la copia guardada, y que el bloque de abajo sea exactamente lo que genera.

Los valores de la línea de comandos del 31-dic (issue #18) que se comparan abajo están copiados en `docs/validacion/datos/linea-de-comandos-31dic.json`, con su origen. No estaban en el repositorio. La diferencia por solvente se informa sin juzgarla.

## Números

<!-- Desde acá hasta la marca de fin lo escribe scripts/referencia-resumen.mts: no editar a mano. -->

Corrida: 48 pares, todos `ok`; commit `c4db3e04a3ce4481ff9faea167bb377d789054f0`; navegador `Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/161.0.8219.4 Safari/537.36`.

Qué se correlaciona (texto fijo de la app, `DEFINICION_CORRELACION`): Spearman y Kendall tau-b entre la fracción molar experimental del soluto (mayor = más soluto disuelto) y −rt_ln_gamma (mayor = antes en el ordenamiento); magnitud experimental de cada conjunto: paracetamol: la fracción molar derivada de los valores publicados (g de paracetamol por kg de solvente), que se conservan al lado: x₁ = (m/M₁) / (m/M₁ + 1000/M₂), con m = g de soluto por kg de solvente (el valor publicado), M₁ = masa molar del soluto y M₂ = masa molar del solvente, en g/mol, calculadas por OpenChemLib (relativeWeight de la fórmula molecular) desde el SMILES del conjunto; anthracene: la fracción molar publicada (fracción molar del soluto (x1)), sin conversión; puesto experimental 1 = mayor fracción molar, puesto calculado 1 = menor rt_ln_gamma; los iguales comparten el puesto.

### paracetamol (`paracetamol-granberg1999`), 303.15 K, n = 26

Fuente: Granberg, R. A.; Rasmuson, Å. C. Solubility of Paracetamol in Pure Solvents. J. Chem. Eng. Data 1999, 44, 1391-1395. DOI 10.1021/je990124v. Valor publicado: g de paracetamol por kg de solvente.
Valor de validación: fracción molar derivada del publicado, x₁ = (m/M₁) / (m/M₁ + 1000/M₂), con m = g de soluto por kg de solvente (el valor publicado), M₁ = masa molar del soluto y M₂ = masa molar del solvente, en g/mol, calculadas por OpenChemLib (relativeWeight de la fórmula molecular) desde el SMILES del conjunto. M₁ (paracetamol) = 151.16446 g/mol; M₂ de cada solvente en la tabla (redondeadas a 5 decimales para mostrarlas; el archivo guarda el número completo); masas de openchemlib 9.26.0.

| Solvente | SMILES | Publicado | M₂ (g/mol) | x₁ de validación | rt_ln_gamma app (kJ/mol) | Puesto exp. | Puesto calc. app | Dif. de puesto | rt_ln_gamma 31-dic (kJ/mol) | App − 31-dic (kJ/mol) | Puesto calc. 31-dic | Segundos |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| water | `O` | 17.39 | 18.01488 | 0.00206815 | 22.367 | 22 | 22 | 0 | 21.965 | 0.402 | 22 | 288 |
| methanol | `CO` | 371.61 | 32.04176 | 0.0730173 | 10.933 | 4 | 7 | 3 | 10.802 | 0.131 | 7 | 298.3 |
| ethanol | `CCO` | 232.75 | 46.06864 | 0.0662343 | 12.462 | 6 | 10 | 4 | 11.294 | 1.168 | 8 | 319.5 |
| 1,2-ethanediol | `OCCO` | 144.3 | 62.06764 | 0.0559350 | 11.750 | 7 | 9 | 2 | 15.060 | -3.310 | 20 | 311.7 |
| 1-propanol | `CCCO` | 132.77 | 60.09552 | 0.0501364 | 12.885 | 9 | 12 | 3 | 12.723 | 0.162 | 11 | 327.9 |
| 2-propanol | `CC(C)O` | 135.01 | 60.09552 | 0.0509392 | 12.859 | 8 | 11 | 3 | 11.722 | 1.137 | 9 | 331.3 |
| 1-butanol | `CCCCO` | 93.64 | 74.1224 | 0.0439000 | 14.031 | 10 | 13 | 3 | 12.747 | 1.284 | 12 | 343.5 |
| 1-pentanol | `CCCCCO` | 67.82 | 88.14928 | 0.0380437 | 14.680 | 12 | 16 | 4 | 13.217 | 1.463 | 13 | 380 |
| 1-hexanol | `CCCCCCO` | 49.71 | 102.17616 | 0.0325081 | 15.309 | 13 | 19 | 6 | 14.961 | 0.348 | 18 | 409.5 |
| 1-heptanol | `CCCCCCCO` | 37.43 | 116.20304 | 0.0279684 | 15.816 | 16 | 20 | 4 | 16.370 | -0.554 | 21 | 476.8 |
| 1-octanol | `CCCCCCCCO` | 27.47 | 130.22992 | 0.0231186 | 16.027 | 17 | 21 | 4 | 14.512 | 1.515 | 16 | 564.8 |
| acetone | `CC(C)=O` | 111.65 | 58.07964 | 0.0411331 | 9.632 | 11 | 6 | -5 | 9.495 | 0.137 | 6 | 322.3 |
| 2-butanone | `CCC(C)=O` | 69.99 | 72.10652 | 0.0323071 | 11.594 | 14 | 8 | -6 | 11.854 | -0.260 | 10 | 352.6 |
| 4-methyl-2-pentanone | `CC(C)CC(C)=O` | 17.81 | 100.16028 | 0.0116631 | 14.298 | 18 | 14 | -4 | 14.425 | -0.127 | 15 | 437 |
| tetrahydrofuran | `C1COCC1` | 155.37 | 72.10652 | 0.0689989 | 5.643 | 5 | 4 | -1 | 5.995 | -0.352 | 4 | 321.6 |
| 1,4-dioxane | `C1OCCOC1` | 17.08 | 88.10552 | 0.00985688 | 7.417 | 19 | 5 | -14 | 7.757 | -0.340 | 5 | 346 |
| ethyl acetate | `CCOC(C)=O` | 10.73 | 88.10552 | 0.00621506 | 14.992 | 21 | 18 | -3 | 14.996 | -0.004 | 19 | 349.3 |
| acetonitrile | `CC#N` | 32.83 | 41.05282 | 0.00883709 | 14.985 | 20 | 17 | -3 | 14.925 | 0.060 | 17 | 296.1 |
| diethylamine | `CCNCC` | 1316.9 | 73.13834 | 0.389186 | -2.965 | 1 | 2 | 1 | -3.303 | 0.338 | 2 | 344.8 |
| N,N-dimethylformamide | `CN(C)C=O` | 1012.02 | 73.09458 | 0.328569 | 4.273 | 3 | 3 | 0 | 4.241 | 0.032 | 3 | 337.2 |
| dimethyl sulfoxide | `CS(C)=O` | 1132.56 | 78.13464 | 0.369246 | -5.367 | 2 | 1 | -1 | -5.324 | -0.043 | 1 | 316.6 |
| acetic acid | `CC(O)=O` | 82.72 | 60.05176 | 0.0318159 | 14.362 | 15 | 15 | 0 | 14.092 | 0.270 | 14 | 317.2 |
| dichloromethane | `ClCCl` | 0.32 | 84.93288 | 0.000179762 | 26.527 | 26 | 24 | -2 | 26.634 | -0.107 | 24 | 304.2 |
| chloroform | `ClC(Cl)Cl` | 1.54 | 119.37794 | 0.00121470 | 24.505 | 23 | 23 | 0 | 24.205 | 0.300 | 23 | 311.5 |
| carbon tetrachloride | `ClC(Cl)(Cl)Cl` | 0.89 | 153.823 | 0.000904833 | 36.674 | 24 | 26 | 2 | 36.834 | -0.160 | 26 | 313.6 |
| toluene | `CC1=CC=CC=C1` | 0.34 | 92.14052 | 0.000207200 | 30.757 | 25 | 25 | 0 | 30.929 | -0.172 | 25 | 380.7 |

Dif. de puesto = puesto calculado − puesto experimental. rt_ln_gamma 31-dic = residual + combinatorial impresos por `occ cosmo-rs` (tres decimales).

Peores casos (los que guarda el archivo, hasta 3): 1,4-dioxane (`C1OCCOC1`) puesto experimental 19, calculado 5; 1-hexanol (`CCCCCCO`) puesto experimental 13, calculado 19; 2-butanone (`CCC(C)=O`) puesto experimental 14, calculado 8.

Tiempo por par (pared, en Chromium): mínimo 288 s, máximo 564.8 s, media 350.1 s; total 9102.0 s (2.53 h). Primer par terminado: 2027-01-01T05:06:15.664Z; último: 2027-01-01T07:36:52.167Z.

### anthracene (`antraceno-acree2013`), 298.15 K, n = 22

Fuente: Acree, W. E., Jr. IUPAC-NIST Solubility Data Series. 98. Solubility of Polycyclic Aromatic Hydrocarbons in Pure and Organic Solvent Mixtures—Revised and Updated. Part 3. Neat Organic Solvents. J. Phys. Chem. Ref. Data 2013, 42, 013105. DOI 10.1063/1.4775402. Valor publicado: fracción molar del soluto (x1).
Valor de validación: la fracción molar publicada, sin conversión (es el mismo número).
Excluidos del conjunto: 2,2'-oxybispropane (estructura no verificada contra una base de datos (ver docs/validacion/solventes-referencia.md)).

| Solvente | SMILES | Publicado | x₁ de validación | rt_ln_gamma app (kJ/mol) | Puesto exp. | Puesto calc. app | Dif. de puesto | rt_ln_gamma 31-dic (kJ/mol) | App − 31-dic (kJ/mol) | Puesto calc. 31-dic | Segundos |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 1,2-dimethylbenzene | `CC1=CC=CC=C1C` | 0.008458 | 0.00845800 | 11.803 | 5 | 6 | 1 | 11.703 | 0.100 | 7 | 610.6 |
| 1,2-ethanediol | `OCCO` | 0.0000715 | 0.0000715000 | 19.772 | 22 | 22 | 0 | 24.350 | -4.578 | 22 | 498.1 |
| 1,3-dimethylbenzene | `CC1=CC(C)=CC=C1` | 0.007956 | 0.00795600 | 12.002 | 6 | 9 | 3 | 11.855 | 0.147 | 9 | 630.2 |
| 1-hexanol | `CCCCCCO` | 0.001483 | 0.00148300 | 14.824 | 14 | 16 | 2 | 14.454 | 0.370 | 14 | 598 |
| 1-pentanol | `CCCCCO` | 0.001097 | 0.00109700 | 15.078 | 16 | 17 | 1 | 14.745 | 0.333 | 15 | 558.8 |
| 2,2,2-trifluoroethanol | `OCC(F)(F)F` | 0.0000865 | 0.0000865000 | 16.353 | 21 | 19 | -2 | 15.439 | 0.914 | 17 | 553.6 |
| 2,2,4-trimethylpentane | `CC(C)CC(C)(C)C` | 0.001187 | 0.00118700 | 13.656 | 15 | 12 | -3 | 13.380 | 0.276 | 11 | 801.1 |
| 2-ethoxyethanol | `CCOCCO` | 0.002921 | 0.00292100 | 12.719 | 11 | 11 | 0 | 15.575 | -2.856 | 18 | 574.2 |
| 2-methoxy-2-methylpropane | `CC(C)(C)OC` | 0.00305 | 0.00305000 | 11.641 | 10 | 4 | -6 | 11.540 | 0.101 | 4 | 636.7 |
| 2-methyl-2-propanol | `CC(C)(C)O` | 0.00043 | 0.000430000 | 14.657 | 19 | 15 | -4 | 14.750 | -0.093 | 16 | 546.6 |
| N,N-dimethylacetamide | `CC(N(C)C)=O` | 0.01267 | 0.0126700 | 11.359 | 1 | 1 | 0 | 11.174 | 0.185 | 1 | 572 |
| N,N-dimethylformamide | `CN(C)C=O` | 0.007839 | 0.00783900 | 11.823 | 7 | 7 | 0 | 11.697 | 0.126 | 6 | 519.5 |
| chlorobenzene | `ClC1=CC=CC=C1` | 0.009962 | 0.00996200 | 11.693 | 3 | 5 | 2 | 11.622 | 0.071 | 5 | 547.7 |
| decane | `CCCCCCCCCC` | 0.002345 | 0.00234500 | 14.122 | 12 | 13 | 1 | 13.770 | 0.352 | 12 | 894.2 |
| dichloromethane | `ClCCl` | 0.009387 | 0.00938700 | 11.565 | 4 | 3 | -1 | 11.506 | 0.059 | 3 | 503.2 |
| ethanenitrile | `CC#N` | 0.00083 | 0.000830000 | 16.161 | 17 | 18 | 1 | 15.835 | 0.326 | 19 | 483.8 |
| ethanol | `CCO` | 0.00046 | 0.000460000 | 16.691 | 18 | 20 | 2 | 16.433 | 0.258 | 20 | 507.2 |
| methanol | `CO` | 0.000243 | 0.000243000 | 18.584 | 20 | 21 | 1 | 18.502 | 0.082 | 21 | 475.5 |
| methyl ethanoate | `CC(OC)=O` | 0.003639 | 0.00363900 | 12.281 | 9 | 10 | 1 | 12.173 | 0.108 | 10 | 507.5 |
| nonane | `CCCCCCCCC` | 0.002085 | 0.00208500 | 14.144 | 13 | 14 | 1 | 13.838 | 0.306 | 13 | 759.1 |
| propyl ethanoate | `CCCOC(C)=O` | 0.00588 | 0.00588000 | 11.877 | 8 | 8 | 0 | 11.755 | 0.122 | 8 | 583.3 |
| trichloromethane | `ClC(Cl)Cl` | 0.01084 | 0.0108400 | 11.435 | 2 | 2 | 0 | 11.353 | 0.082 | 2 | 510.1 |

Dif. de puesto = puesto calculado − puesto experimental. rt_ln_gamma 31-dic = residual + combinatorial impresos por `occ cosmo-rs` (tres decimales).

Peores casos (los que guarda el archivo, hasta 3): 2-methoxy-2-methylpropane (`CC(C)(C)OC`) puesto experimental 10, calculado 4; 2-methyl-2-propanol (`CC(C)(C)O`) puesto experimental 19, calculado 15; 1,3-dimethylbenzene (`CC1=CC(C)=CC=C1`) puesto experimental 6, calculado 9.

Tiempo por par (pared, en Chromium): mínimo 475.5 s, máximo 894.2 s, media 585.0 s; total 12871.0 s (3.58 h). Primer par terminado: 2027-01-01T07:47:02.768Z; último: 2027-01-01T12:43:47.204Z.

### Estadística: esta corrida y la línea de comandos del 31-dic, mismos solventes

Calculada con `estadistica.ts` de la app (Spearman con rangos promedio; Kendall tau-b), frente a −rt_ln_gamma. Para la línea de comandos se usa el mismo eje experimental (el publicado o la fracción molar derivada aquí). La última columna es lo que guarda `resultado-calculado.json` (3 decimales).

| Soluto | Cálculo | Magnitud experimental | n | Spearman ρ | Kendall τb | Guardado (ρ / τb) |
|---|---|---|---|---|---|---|
| paracetamol | app (esta corrida) | fracción molar derivada | 26 | 0.8489 | 0.7169 | 0.849 / 0.717 |
| paracetamol | línea de comandos 31-dic | fracción molar derivada | 26 | 0.8243 | 0.6985 | — |
| paracetamol | app (esta corrida) | publicado (g de paracetamol por kg de solvente) | 26 | 0.8393 | 0.7169 | — |
| paracetamol | línea de comandos 31-dic | publicado (g de paracetamol por kg de solvente) | 26 | 0.8085 | 0.6738 | — |
| anthracene | app (esta corrida) | fracción molar publicada | 22 | 0.9469 | 0.8442 | 0.947 / 0.844 |
| anthracene | línea de comandos 31-dic | fracción molar publicada | 22 | 0.9119 | 0.7835 | — |
| anthracene | línea de comandos 31-dic, con 2,2-oxybispropane (fuera del conjunto) | fracción molar publicada | 23 | 0.9121 | 0.7866 | — |

### Tiempos y lanzamientos

Suma de los tiempos por par: 21973.0 s (6.10 h). Primer par terminado: 2027-01-01T05:06:15.664Z; último: 2027-01-01T12:43:47.204Z.
Huecos de más de 60 s entre pares consecutivos (el generador corre los pares seguidos, así que cada hueco es una corrida cortada y relanzada): entre la línea 17 (paracetamol-granberg1999:ethyl acetate, terminó 2027-01-01T06:44:27.790Z) y la 18 (paracetamol-granberg1999:acetonitrile) pasaron 222.5 s sin cálculo; entre la línea 32 (antraceno-acree2013:2,2,2-trifluoroethanol, terminó 2027-01-01T08:34:21.604Z) y la 33 (antraceno-acree2013:2,2,4-trimethylpentane) pasaron 5543.8 s sin cálculo.

<!-- Fin del bloque generado. -->
