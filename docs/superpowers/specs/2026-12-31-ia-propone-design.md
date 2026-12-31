# La IA propone, el usuario confirma, todo queda registrado

Fecha: 31-dic-2026. Issue: #23. Aprobación del dueño: Dimas, 31-dic 15:52 («Las dos») y 15:54 («Así está bien. Estamos en una etapa de debugging así que mejor que todo quede registrado»).

## Para qué

Que la IA del chat pueda adelantar trabajo de control (declarar la ionización, ajustar un umbral, sugerir una regla) sin poder saltearse el harness: propone, el usuario decide, y cada propuesta —aceptada, rechazada o inválida— queda en el registro de la campaña.

## Objetivos

1. **Propuesta de ionización.** El chat propone el estado de cada grupo detectado de un compuesto, con motivo. Al usuario se le abre la ventana de S1 de siempre, completada con lo propuesto y marcada «propuesta por la IA». Confirma o cambia. S1 no cambia: si lo confirmado no coincide con lo dibujado, bloquea.
2. **Propuesta de cambio de criterio.** La IA propone un valor nuevo para una clave que ya existe en el `criterios.toml` que gobierna, con motivo. El usuario ve valor actual, valor propuesto y motivo, y acepta o rechaza. Al aceptar, el archivo cambia (versión nueva, hash nuevo) y el linaje dice quién propuso, quién confirmó y por qué.
3. **Propuesta de regla nueva.** La IA deja por escrito qué controlar, por qué y qué error evitaría. No cambia ningún comportamiento: es un pedido de desarrollo que queda en el registro y se exporta.
4. **Registro completo.** Toda propuesta se guarda en la campaña con su estado final, fechas, motivo de la IA, nota del usuario y el hash de criterios vigente al proponer. Se exporta e importa con la campaña.

## No objetivos

- La IA no aplica nada sin confirmación del usuario.
- La IA no puede proponer omitir una declaración (omitir es saltear el control; lo decide sólo el usuario desde la ventana).
- La IA no puede destrabar lo que S1 bloquea por diseño (sales y mezclas con especies cargadas, casos que el mecanismo no sabe contar): proponerlo da una propuesta inválida, registrada con su motivo.
- La IA no puede proponer claves nuevas en `criterios.toml` ni reglas ejecutables.
- No se agregan las reglas S4–S9.

## Anti-objetivos

- Una propuesta que se aplica sola, o que se aplica sobre un archivo de criterios distinto del que la IA vio.
- Un rechazo o una propuesta inválida que no deja rastro.
- Un registro que diga «declarada por el usuario» cuando la propuso la IA.

## Enfoques considerados

1. **La IA llama a las mismas acciones que el usuario, con un cartel de confirmación.** Poco código, pero mezcla en un solo paso proponer y aplicar, y un error de cableado aplica sin confirmación.
2. **Registro de propuestas como dato de la campaña, separado de la aplicación.** Elegido: la IA sólo puede crear registros; aplicar es otra función que sólo llama la interfaz al confirmar el usuario. Lo que no se confirmó no existe para los cálculos.
3. **Propuestas como archivos del árbol (un `.json` por propuesta).** Trazable, pero llena el árbol de fuentes y obliga a auditar un tipo de archivo nuevo.

## Reglas de validez (se evalúan al proponer y otra vez al aceptar)

- Ionización: el archivo existe, tiene grupos detectados, no está bloqueado por sal; la propuesta cubre todos los grupos detectados y ninguno que no esté; los estados son los que la ventana ofrece.
- Criterio: la clave existe en el archivo que gobierna; el valor es distinto del actual; el archivo resultante pasa la validación de criterios.
- Vigencia: al aceptar, el hash del archivo de criterios tiene que ser el mismo que cuando se propuso. Si cambió, la propuesta pasa a inválida («el archivo de criterios cambió desde que se propuso») y no se aplica. Para ionización, lo mismo si cambió el pH de criterios o si el archivo ya no existe.
- Una propuesta inválida se registra igual, con el motivo, y el chat recibe ese motivo.

## Qué queda a criterio de quien implementa

Disposición de la lista de propuestas en la interfaz, redacción de los textos (español, sin nombrar nada que no corre), nombres internos no fijados en el plan.
