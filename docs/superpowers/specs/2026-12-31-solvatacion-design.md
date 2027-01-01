# Solvatación dentro de la app: ordenar solventes para un soluto

Fecha: 31-dic-2026. Issues: #18 (sondeos y mediciones), #6 (experimentos). Estado: **aprobado por el dueño** (Dimas, 31-dic-2026 21:12, «si», a «¿Aprobás el diseño así?», con el cambio de S6 incluido; antes preguntó si correría un experimento de dos horas cada vez que arranca y se le respondió que no: el caso de referencia viene calculado).

Decisiones del dueño (Dimas, 31-dic-2026, chat) que este diseño toma como dadas:

- 12:10 — El foco del producto es la solubilidad; «relativo está bien»: alcanza con ordenar solventes.
- 20:34 — «vamos con solvatación».
- 20:44 — «dale» a: la solvatación va **dentro de la app**, con una **lista corta de solventes elegida por el usuario**; cada par soluto–solvente es un paso de experimento. Buscar una configuración de cálculo más barata queda como mejora posterior.
- Diseño del harness del 31-dic (`2026-12-31-harness-solubilidad-design.md`): las reglas S4–S9 entran con esta herramienta.

## Para qué

Que un fisicoquímico pueda preguntar «¿en cuál de estos solventes se disuelve más este compuesto?» y recibir un orden calculado con un método cuya capacidad de ordenar está medida contra datos experimentales, sabiendo en qué condiciones vale y en cuáles no.

## Lo que se sabe (medido, issue #18)

- **Método:** openCOSMO-RS 24a, implementado en occjs 0.9.7 (`cosmoRsSolvationFreeEnergyInSolventGeometry`). Para cada par calcula, entre otros términos, `residual` y `combinatorial` (kJ/mol); su suma es RT ln γ del soluto a dilución infinita. Menor RT ln γ ⇒ mayor solubilidad esperada, para un mismo sólido y una misma temperatura.
- **Capacidad de ordenar** (un confórmero MMFF94 por molécula, b3lyp/def2-svp, por línea de comandos):

| Soluto | Solventes | Datos | Spearman | Kendall |
|---|---|---|---|---|
| Paracetamol | 26 | Granberg y Rasmuson 1999, Tabla 1, 30 °C | 0.824 | 0.698 |
| Antraceno | 23 | Acree 2013, 298.15 K | 0.912 | 0.787 |

- **Corre en el navegador** con la librería que la app ya carga: etanol en etanol dio en Chromium los mismos valores que por línea de comandos (residual 5.998, total −4.418 kJ/mol) en 29 s contra 32 s.
- **Costo:** domina el soluto y se recalcula en cada par. Etanol (9 átomos) ~30 s; paracetamol (20 átomos) ~300 s por par. La librería permite reutilizar una molécula como solvente, no como soluto; esta instalación no trae solventes precalculados.
- **El cálculo bloquea el hilo donde corre.**
- **Lo que no ordena:** solvente implícito SMD (Spearman 0.24–0.30 con paracetamol). No se ofrece.

## Objetivos

1. **Paso nuevo `solvation`.** Entradas: un soluto y **un** solvente, los dos archivos de estructura de la campaña. Parámetros: temperatura (K), semilla y tope de iteraciones del confórmero (los de siempre, para las dos moléculas). Salida: un archivo con los términos de openCOSMO-RS y el valor que se usa para ordenar, `rt_ln_gamma = residual + combinatorial`, con su bloque del harness. Se graba como paso del experimento del soluto, como los demás.
2. **Fuera del hilo principal y cancelable.** Corre en un worker; «Cancelar» lo termina y el paso no deja número (queda registrado como cancelado, sin salida).
3. **Lista de solventes.** El usuario elige de una lista que trae la app (los solventes de los dos casos de referencia, cada uno con nombre y SMILES) o agrega el suyo como archivo SMILES. «Calcular en estos solventes» encola un paso por solvente y muestra el avance.
4. **Ordenamiento.** Herramienta `solvent_order`: toma los pasos `solvation` con resultado de **un** experimento y escribe un archivo de ordenamiento, de menor a mayor `rt_ln_gamma`, con el valor de cada solvente, las condiciones comunes y el texto del dominio validado.
5. **Reglas S4–S9 activas** (abajo), en código salvo donde se diga.
6. **Caso de referencia incluido.** La app trae los dos conjuntos experimentales (con su procedencia completa) y el resultado del caso de referencia calculado con el motor de esta versión.
7. **Repetible.** `solvation` y `solvent_order` son pasos de experimento: se repiten con «Repetir» bajo R1 y entran en un método.

## No objetivos

- Solubilidad absoluta (g/L, fracción molar): sólo orden relativo entre solventes para un mismo soluto.
- Mezclas de solventes, temperatura variable dentro de un ordenamiento, sales, especies cargadas.
- Varios confórmeros por molécula y promedios sobre ellos.
- Una configuración de cálculo más barata (otra base o funcional): mejora posterior; exige volver a medir contra los dos casos.
- Que el chat lance cálculos de solvatación u ordenamientos. Los lee como cualquier fuente.
- Correr el caso de referencia completo en cada campaña (son más de dos horas).
- Solvente implícito SMD, dinámica molecular.

## Anti-objetivos

- Un ordenamiento que mezcla resultados de geometrías, métodos o temperaturas distintas.
- Un ordenamiento mostrado sin decir contra qué fue validado el método y con qué resultado, o con un motor distinto del que se validó sin que el usuario lo sepa.
- Un valor de `rt_ln_gamma` presentado como solubilidad, o una diferencia entre dos solventes presentada como significativa sin respaldo.
- Un solvente identificado sólo por un nombre.
- Un dato experimental sin fuente, tabla, temperatura, unidad y forma sólida.
- Un paso cancelado, bloqueado o que no convergió que deja un número.
- Un tiempo estimado que la app no midió.

## Enfoques considerados

1. **Dentro de la app, lista corta elegida por el usuario.** Elegido por el dueño. Usa el método ya medido, no necesita servidor. Costo: minutos por par con la pestaña abierta.
2. **Calcular afuera e importar.** Rápido de construir; la app deja de bastarse sola y el motor que corre no es el que la app registra.
3. **Buscar antes una configuración más barata.** Puede bajar el tiempo varias veces; cuesta horas de cómputo, puede no dar, y cambia el método validado.

## Reglas

| Regla | Qué exige | Cómo se impone |
|---|---|---|
| S4 | Un ordenamiento sólo compara pasos con el mismo soluto (huella del archivo), la misma temperatura, el mismo método y base, los mismos parámetros de confórmero y el mismo motor (nombre y versión) | Código: `solvent_order` se niega y nombra el paso y el campo que difiere |
| S5 | Se declara qué se hizo con los confórmeros: «un confórmero por molécula, MMFF94, semilla N» | Código: el texto va en cada salida y en el ordenamiento, generado de los parámetros registrados |
| S6 | El ordenamiento sólo se ofrece si el caso de referencia fue calculado con el **mismo motor** (nombre y versión) y la misma configuración que los pasos que se ordenan | Código: si no coincide, `solvent_order` se niega y dice qué versión validó y cuál corre. El resultado del caso de referencia (Spearman y Kendall de cada conjunto) va escrito en todo ordenamiento |
| S7 | Todo ordenamiento declara el dominio validado: dos solutos neutros (paracetamol, antraceno), elementos C, H, N, O en el soluto, los solventes de esas dos tablas, un confórmero, y los peores casos conocidos | Código: texto fijo generado desde los datos de referencia; si el soluto tiene un elemento fuera de C, H, N, O o el solvente no está en las tablas, el ordenamiento lo dice en una línea de «fuera del dominio validado» (no bloquea) |
| S8 | Todo dato experimental lleva fuente (DOI), tabla, temperatura, unidad y forma sólida | Código: el lector de datos de referencia rechaza una fila a la que le falte alguno |
| S9 | El solvente se identifica por SMILES además del nombre | Código: el paso registra nombre, SMILES canónico y huella del archivo del solvente; S4 compara por SMILES canónico |
| S1 | Soluto y solvente tienen que ser neutros y de un solo fragmento; el soluto además pasa por S1 como siempre | Código: una especie con carga formal o más de un fragmento no se calcula |
| S3 | Sin convergencia no hay número | Código: como hoy |

**Sobre S6, cambio respecto del diseño del harness.** Aquel texto decía que cada campaña corre el caso de referencia y que «bajo el umbral del archivo de criterios el ordenamiento no se ofrece». Se propone otra cosa, por dos motivos: correrlo en cada campaña son más de dos horas, y un umbral numérico de Spearman no tiene hoy una fuente que lo justifique (regla del proyecto: las tolerancias se declaran con su justificación). La propuesta: el caso de referencia viene calculado con el motor de esta versión; el control es que el motor que corre sea el que se validó; y la correlación medida se muestra siempre junto al ordenamiento para que la juzgue quien lo lee. **Es decisión del dueño** aceptar este cambio o fijar un umbral.

## El caso de referencia

- Datos experimentales en el repositorio, un archivo por conjunto, con cada fila completa (S8) y la forma de citarlo. Los valores ya fueron verificados uno por uno contra los PDF (issue #18), incluida la errata de Acree en diclorometano.
- Resultado calculado: se genera **con el motor de la app en el navegador** (no con la línea de comandos), en una corrida automatizada fuera de la suite normal, y se guarda en el repositorio con motor, versión, configuración, fecha, commit y comando. Es una medición registrada en `docs/validacion/`, no un test.
- Un test compara la versión del motor registrada en ese resultado con la instalada: si se actualiza la librería y no se regenera, falla.
- «Revalidar» desde la app queda fuera de esta versión; se documenta cómo regenerarlo.

## Qué cambia en experimentos y métodos

- Un paso `solvation` tiene **dos entradas**: el soluto (como hoy: la muestra o un paso anterior) y el solvente (un archivo de la campaña, registrado con nombre, SMILES canónico y huella). El formato del experimento y del método gana ese campo, con la lectura estricta de siempre.
- En un método, el solvente es parte de la receta (nombre y SMILES); al aplicarlo se busca en la campaña un archivo con ese SMILES canónico y, si no está, es un error con nombre antes de correr.
- R1 suma una comparación: la huella del archivo de cada solvente.
- `solvent_order` es un paso sin motor de cálculo propio: su entrada son pasos anteriores del mismo experimento; registra de cuáles salió.
- Parámetros que usa `solvation`: `temperatura`, `semilla`, `max_iteraciones`. Método, base y puntos angulares no son parámetros del usuario en esta versión: se registran en la salida como parte del motor.

## Restricciones

- Las reglas no negociables del proyecto y lo ya establecido para experimentos (lectura estricta, sin valores por defecto silenciosos, valores esperados de tests de fuente externa).
- Valor esperado de un test del motor: los términos que da la línea de comandos de occ para el mismo par y temperatura (otra vía de entrada a la misma implementación) y, para el orden, las tablas experimentales. La tolerancia de esa comparación se declara antes de correr, con su justificación, en el plan.
- La temperatura se pasa siempre explícita; no hay temperatura por defecto.
- El número de anillos del soluto se cuenta con OpenChemLib y se registra (la librería contó 0 para paracetamol en un sondeo).
- Textos en español. Ningún texto llama «solubilidad» a `rt_ln_gamma`.

## Qué queda a criterio de quien implementa

Nombres de claves y de archivos; disposición de la lista de solventes y del avance en la interfaz; redacción de los textos de dominio a partir de los datos; cómo se encolan los pasos.

## Riesgos conocidos

- Tiempo: un soluto de 20 átomos son unos 5 minutos por solvente; uno más grande crece rápido (integrales de 4 centros). La app muestra el tiempo transcurrido, no una estimación.
- Memoria del navegador para solutos grandes: no medida.
- Dos solutos de referencia no son una validación general; el dominio declarado lo dice.
- El conteo de anillos y la parametrización 24a (ajustada a superficies de ORCA) pueden diferir de la implementación de referencia; es parte de lo que mide el caso de referencia.

## Decisiones del coordinador tras la revisión de constructor

Un revisor aparte leyó este documento como quien tiene que planificarlo y devolvió ocho preguntas. Ninguna es del dueño; se resuelven acá y él puede corregirlas.

1. **Qué se calcula para cada molécula.** Igual que en lo medido: soluto y solvente pasan los dos por confórmero + MMFF94 de OpenChemLib y por el cálculo cuántico (b3lyp/def2-svp, en vacío y en conductor) dentro de la misma llamada. El comando medido fue `occ cosmo-rs soluto.xyz --solvent-geometry solvente.xyz --rings N --temperature T`. Los ~30 s de etanol en etanol incluyen las dos moléculas.
2. **Worker.** Uno nuevo por paso, que se termina al acabar o al cancelar. Los pasos `solvation` corren de a uno, en cola; no hay dos en paralelo. «Cancelar» termina el que corre y vacía la cola.
3. **Estados.** Se agrega el estado `cancelado` (sin salida, sin números). Un paso que no converge es `bloqueado` por S3, como hoy. La versión del formato no cambia: se mergeó hoy y no hay archivos en uso que otra versión tenga que leer; se deja anotado.
4. **Qué entra al ordenamiento.** Todos los pasos `solvation` con resultado del experimento. Los solventes pedidos que no tienen resultado (cancelados, bloqueados) figuran nombrados como «sin resultado», sin número. Hacen falta al menos dos solventes con resultado. Si el mismo solvente (por SMILES canónico) tiene dos resultados en las mismas condiciones, entra el más reciente y el ordenamiento lo dice, mostrando los dos valores; en condiciones distintas S4 ya se niega.
5. **Método con varios solventes.** N pasos `solvation`, uno por solvente, y un paso `solvent_order` cuya entrada es la lista de esos pasos. La entrada de un paso pasa a admitir una lista de pasos anteriores, sólo para `solvent_order`.
6. **Caso de referencia en la app.** El resultado calculado va empaquetado como dato de la app (se lee al ordenar, para S6 y para escribir Spearman y Kendall). Lo genera quien implementa, con una corrida automatizada en el navegador que puede tardar horas; `docs/validacion/` guarda el cuaderno de esa medición. «Misma configuración» es: motor y versión, método, base, puntos angulares, semilla y tope de iteraciones del confórmero. La temperatura no: cada conjunto de referencia tiene la suya.
7. **Anillos y demás ajustes.** El número de anillos es el del conjunto mínimo de anillos de OpenChemLib (1 para paracetamol, 3 para antraceno, los valores usados en lo medido), se pasa explícito y se registra. Volumen de líquido, radio de sonda y puntos angulares quedan en los valores por defecto de la librería, como en lo medido, y se registran.
8. **Solventes de la lista.** Elegir uno crea su archivo SMILES en la campaña si no hay ya uno con el mismo SMILES canónico; si lo hay, se reutiliza. Así cada solvente tiene huella y entra en R1 como cualquier archivo.

> **Cambio de nombre (31-dic 22:00, decisión del coordinador):** la herramienta y el tipo de archivo que el diseño aprobado llamaba con la palabra inglesa para «ordenamiento por puesto» pasan a llamarse `solvent_order`. Motivo: `tests/sin-docking.test.ts` prohíbe esa palabra en todo `src/` (venía del vocabulario de docking) y el control no se toca. No cambia qué hace la herramienta.

> **Apartamiento del diseño (1-ene-2027, decisión del coordinador tras la revisión de la tarea 6):** el diseño decía que el ordenamiento toma todos los pasos `solvation` en estado ok del experimento del soluto. En el uso real eso traba al soluto: después de calcular a una segunda temperatura, o de actualizar el motor, la regla S4 rechaza la mezcla para siempre y el remedio que declara S6 («volver a calcular») no alcanza, porque los pasos viejos siguen en el mismo experimento. Desde el panel, «Ordenar» pasa sólo los pasos ok del soluto a la temperatura escrita en el panel y hechos con el motor y la configuración instalados, y nombra los que dejó afuera y por qué. En un método, la lista de pasos sigue siendo explícita y S4 sigue rechazando mezclas.
