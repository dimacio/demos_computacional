# Métodos y experimentos: grabar y repetir

Fecha: 31-dic-2026. Issue: #6 (reencuadrado). Estado: **aprobado por el dueño** (Dimas, 31-dic-2026 17:47, «ok», a la pregunta «¿Aprobás el diseño con `smol-toml` como dependencia nueva?»).

Decisiones del dueño (Dimas, 31-dic-2026, chat) que este diseño toma como dadas:

- 17:26 — «hay que tener los métodos y los experimentos como recursos activables. Creo que usé un HPLC que tenía ese tipo de gestión de experimentos.»
- 17:33 — «Activable» = se puede volver a ejecutar como una sola operación, como una macro. Método y experimento pueden estar en fuentes porque son posibles insumos. Formato tipo JSON o TOML.
- 17:34 — Al repetir un experimento cuando cambiaron los criterios o el motor: **se niega a correr hasta que el usuario confirme que acepta las diferencias**.
- 17:35 — La primera versión se construye sobre los pasos que ya existen; la solvatación se suma después.
- 17:37 — Enfoque elegido: **grabar y repetir** (enfoque 1 de abajo).

## Para qué

Que todo cálculo quede registrado con sus condiciones de modo que se pueda volver a ejecutar entero con una sola operación, y que al repetirlo la app diga qué cambió desde la corrida original antes de dar un número. Es el mismo propósito del harness: usar la herramienta seguro de lo que se está obteniendo, y no repetir un error por no saber con qué se calculó.

## Vocabulario

- **Paso:** una ejecución de una herramienta de cálculo sobre un archivo. Hoy hay cuatro: `descriptors`, `geometry_3d`, `minimize`, `electronic`.
- **Experimento:** el registro de los pasos corridos sobre una muestra: qué entró, con qué parámetros, criterios, ionización y motor, qué salió y qué dijeron los controles. Lo escribe la app.
- **Método:** la receta sin la muestra: la lista ordenada de pasos con sus parámetros. Se obtiene de un experimento y se aplica a otra muestra.
- **Muestra:** el archivo de estructura (`smiles` o `mol3d`) sobre el que empieza la cadena.

## Objetivos

1. **Grabar.** Cada paso que termina (con resultado o bloqueado por un control) se agrega solo al experimento de su muestra. El usuario no escribe nada.
2. **Repetir.** Desde un experimento, una sola operación vuelve a correr todos sus pasos en orden, por las mismas funciones gobernadas (`src/lib/calculos.ts`), y produce un experimento nuevo que apunta al original.
3. **Control de repetición (regla nueva, `R1`).** Antes de repetir, la app compara lo registrado con lo vigente. Si algo difiere, no corre: muestra la lista de diferencias y pide confirmación del usuario. La confirmación queda escrita en el experimento nuevo, con cada diferencia.
4. **Comparar.** Al terminar una repetición, el experimento nuevo dice, paso por paso, si cada resultado numérico es idéntico al original o difiere, mostrando los dos valores.
5. **Guardar como método.** Desde un experimento se genera un archivo de método: sus pasos y parámetros, sin muestra, sin ionización y sin resultados.
6. **Aplicar un método.** Desde un método, eligiendo una muestra, una sola operación corre todos los pasos y graba el experimento, que apunta al método (nombre y SHA-256).
7. **Motor registrado.** Toda salida de cálculo nueva guarda, junto a criterios e ionización, el motor de cada paso: nombre y versión de la librería que corrió.
8. **Fuentes.** Experimentos y métodos son archivos del árbol, con hash, versión y linaje como los demás; se pueden marcar como contexto del chat, exportar e importar con la campaña.

## No objetivos

- Solvatación y reglas S4–S9: se suman cuando el motor esté dentro de la app. El formato tiene que admitir pasos nuevos sin romper archivos viejos (ver «Formato»).
- El chat no repite experimentos ni aplica métodos en esta versión; los lee como cualquier fuente.
- No se reconstruyen experimentos de salidas calculadas antes de este cambio.
- Las herramientas de cuaderno con IA (resumen, informe, etc.) no se graban: no son repetibles.
- No hay estados de validación de un método («aprobado», «en revisión»).
- No se reproduce una versión anterior de un motor: hay una sola instalada.
- No se juzga con una tolerancia si una repetición «pasa»: sólo idéntico o difiere, con los dos valores. Una tolerancia exige declararla antes con su justificación (regla del proyecto) y hoy no hay fuente para fijarla.

## Anti-objetivos

- Una repetición que da un número habiendo cambiado criterios, motor, muestra o ionización sin que el usuario lo haya visto y confirmado.
- Un método que lleva adentro una declaración de ionización, una constancia de carga o una omisión: aplicar un método nunca saltea S1; si la muestra no tiene declaración, se pide como siempre.
- Un parámetro escrito en un método que el motor no usa (la etiqueta nombraría algo que no corre). Si un parámetro figura, se le pasa al motor; si el motor no lo admite, el método es inválido y lo dice.
- Una clave desconocida o faltante que se resuelve con un valor por defecto silencioso.
- Un experimento que registra un resultado numérico de un paso bloqueado o sin convergencia (S3 sigue valiendo).
- Una versión de motor escrita a mano que no coincide con la librería instalada.

## Enfoques considerados

1. **Grabar y repetir.** Elegido por el dueño. La app escribe el experimento sola; el método sale de un experimento. Es literalmente una macro y traza todo lo calculado aunque nunca se usen métodos. Costo: al principio los métodos sólo nacen de algo ya corrido (se pueden editar después).
2. **Receta primero.** El usuario escribe un método y lo aplica. Explícito desde el inicio, pero obliga a escribir antes de calcular y deja sin experimento lo que se corre suelto.
3. **Un método fijo que trae la campaña.** Lo más chico; no da trazabilidad de experimentos.

## Qué es un experimento, en concreto

- **Uno por muestra y por corrida.** Los pasos sueltos que el usuario corre sobre una muestra y sobre los archivos derivados de ella (por linaje, `origin.parentFileIds`) se agregan al experimento abierto de esa muestra. Una repetición o la aplicación de un método crea siempre un experimento nuevo y cerrado.
- **Cada paso registra:** herramienta; de dónde tomó la entrada (la muestra o la salida de un paso anterior, con nombre y SHA-256); parámetros efectivos; motor (nombre y versión); archivo de criterios y su SHA-256; registro de ionización usado (el mismo `RegistroIonizacion` de hoy); veredictos de los controles; archivo de salida (nombre y SHA-256) y sus valores numéricos declarados, o «bloqueado» con el motivo y sin números.
- **Cabecera:** versión del formato, muestra (nombre y SHA-256), origen (`suelto`, `repeticion` de tal experimento, `metodo` tal), fechas, y —si hubo— la constancia de `R1`.

## Regla R1: repetición con diferencias

Se evalúa antes de correr nada. Son diferencias, cada una nombrada con el valor registrado y el vigente:

- el SHA-256 del archivo de criterios;
- el nombre o la versión del motor de algún paso (una salida sin motor registrado cuenta como «motor sin registrar»);
- el SHA-256 de la muestra, o que la muestra ya no esté (en ese caso no se puede repetir: error con nombre, sin confirmación posible);
- la declaración de ionización vigente de la muestra respecto de la registrada;
- que el experimento no haya sido escrito por la app en esta campaña (importado o editado a mano): se dice «origen no verificable».

Sin diferencias, corre directo. Con diferencias, sólo corre tras la confirmación del usuario en una ventana que las lista todas; la constancia (diferencias, fecha) se escribe en el experimento nuevo y en el linaje. Cancelar no corre nada y deja rastro del intento en el linaje del experimento original, sin números. `R1` se agrega a `INTERLOCKS_ACTIVOS` (`src/lib/reglasActivas.ts`), que es de donde leen el manual y el prompt.

`R1` no reemplaza a S1 ni a S3: cada paso de la repetición pasa por ellos como hoy. Si un paso se bloquea, la repetición se detiene ahí, el experimento nuevo registra el bloqueo y los pasos siguientes figuran como «no corrido».

## Parámetros

Entran al método y al experimento los que hoy están fijos en el código y cambian el resultado: la semilla del confórmero (`geometry_3d`) y el tope de iteraciones de MMFF94 (`geometry_3d`, `minimize`). Las funciones gobernadas pasan a recibirlos; sin método, usan los valores actuales, que quedan registrados igual. `electronic` arma su propia geometría desde el SMILES con la misma semilla y el mismo tope (`computeElectronicProperties` en `src/lib/chemistry.ts`), así que registra los dos y también los recibe. `descriptors` no tiene parámetros. (Corregido al escribir el plan, 31-dic 17:50: la primera redacción decía que `electronic` no tenía parámetros.)

## Formato

- **TOML para los dos archivos** (propuesta del coordinador; el dueño preguntó por su ambigüedad y no objetó): admite comentarios y los escribe y lee una persona.
- **Dependencia nueva: `smol-toml`** (versión 1.9.1, licencia BSD-3-Clause, sin dependencias; verificado con `npm view` el 31-dic-2026). **Es decisión del dueño** (licencia y dependencias). Motivo: el lector de TOML que tiene hoy la app (`parseCriteriaToml`) está escrito a mano y sólo entiende secciones y `clave = valor`; un experimento necesita listas de pasos. Alternativas: ampliar el lector propio (riesgo de leer mal un archivo válido) o usar JSON para el experimento, que escribe la app, y TOML sólo para el método (sin dependencia nueva para el registro, pero dos formatos y el experimento sin comentarios).
- `criterios.toml` sigue leyéndose con su lector actual; no se toca en este trabajo.
- Lectura estricta: clave desconocida, faltante o de tipo equivocado es un error que nombra el archivo, la clave y qué se esperaba. Un archivo que no se puede leer se muestra con su error y no se puede repetir ni aplicar.
- Campo `formato` con número de versión en la cabecera. Un paso de una herramienta que la app no conoce hace inválido el archivo con ese motivo (no se saltea).
- Tipos de archivo nuevos en `FileKind` y `KINDS_VIGENTES`: uno para experimento y otro para método.

## Restricciones

- Las reglas no negociables del proyecto (`docs/interaccion/bitacora.md`): ninguna etiqueta nombra un método que no corre; sin convergencia no hay número; los valores esperados de un test salen de una fuente externa citada en el test.
- La versión del motor se toma de la librería instalada (`openchemlib`, `@peterspackman/occjs`), y un test la contrasta contra el `package.json` de la librería en `node_modules`.
- La secuencia de pasos se saca de `src/App.tsx` a un ejecutor en `src/lib/` que puedan llamar la interfaz y los tests; la interfaz deja de armar la secuencia a mano.
- Autoguardado, exportación e importación tratan los archivos nuevos como a los demás.
- Textos en español.

## Qué queda a criterio de quien implementa

Nombres de claves del TOML y de los tipos nuevos; nombres de archivo de experimentos y métodos; disposición de las tres acciones («Repetir», «Guardar como método», «Aplicar a…») en el inspector; redacción de la ventana de `R1`; qué campos de cada salida son sus «valores numéricos declarados» (todos los numéricos del resultado, sin el bloque del harness ni fechas).

## Decisiones del coordinador tras la revisión de constructor

Un revisor aparte leyó este documento como quien tiene que planificarlo y devolvió ocho preguntas. Ninguna cambia el objetivo; se resuelven acá como decisiones del coordinador, que el dueño puede corregir.

1. **Límite de un experimento.** El experimento suelto de una muestra es un registro que crece: cada paso se agrega en el orden en que ocurrió, incluidos los repetidos, y cada paso dice de qué tomó su entrada (la muestra o el paso número N). No se cierra. «Repetir» vuelve a correr todos los pasos registrados, en orden. Los experimentos creados por una repetición o por aplicar un método nacen cerrados: los pasos sueltos posteriores van al experimento suelto, no a ellos.
2. **«Escrito por la app».** La campaña guarda la lista de SHA-256 de los experimentos que la app escribió; viaja con la exportación. Un experimento cuyo hash no está en esa lista es «origen no verificable». Detecta ediciones a mano y archivos traídos de otra campaña; **no** es una firma: quien edite a mano el archivo exportado de la campaña puede falsificarla. El manual lo dice así.
3. **Archivo que cambia.** Cada paso agregado produce una versión nueva del archivo de experimento (hash nuevo), como ya pasa con `criterios.toml`. Una repetición cita el hash del original en el momento de repetir. El rastro de una repetición cancelada va a las notas de linaje del original, que están fuera de sus bytes y no cambian su hash.
4. **Salidas de una repetición.** Son archivos nuevos; los originales no se tocan ni se reemplazan.
5. **Ionización en una cadena.** Las comprobaciones previas ocurren antes de correr el primer paso. Al **aplicar un método**, si la muestra necesita declaración y no la tiene, se abre la ventana de S1 de siempre, una vez, y recién después corre la cadena. Al **repetir**, no se pide: `R1` ya compara la declaración vigente con la registrada, y un paso que el original tuvo bloqueado por falta de declaración se reintenta y se bloquea igual si sigue faltando. Los pasos que parten de un `.mol` generado usan la declaración que ese archivo lleva adentro, como hoy. `R1` compara la declaración vigente de la muestra con la registrada en el primer paso. S1 sigue corriendo dentro de cada paso.
6. **Motor por paso.** Cada paso registra la lista de librerías que intervienen, cada una con nombre y versión (`descriptors`, `geometry_3d` y `minimize`: OpenChemLib; `electronic`: occjs y, si interviene en preparar la geometría, OpenChemLib). `R1` compara la lista entera.
7. **Método sobre una muestra de otro tipo.** Antes de correr se verifica que el primer paso admita el tipo de la muestra (los mismos tipos que hoy acepta cada herramienta). Si no, error con nombre y no corre nada.
8. **Pasos bloqueados.** Un paso bloqueado es un paso de la receta: «Repetir» lo vuelve a intentar y «Guardar como método» lo incluye. En una repetición que se detuvo, los pasos «no corridos» también forman parte de la receta.

## Riesgos conocidos

- Issue #12 abierto (el `xyz` y el molfile de una geometría están girados entre sí): puede hacer que una repetición «difiera» por la entrada que tome cada paso. El ejecutor tiene que encadenar siempre por el mismo archivo que usó la corrida original.
- No se sabe si GFN2-xTB en el navegador da resultados idénticos bit a bit entre corridas; por eso el objetivo 4 informa y no juzga.
