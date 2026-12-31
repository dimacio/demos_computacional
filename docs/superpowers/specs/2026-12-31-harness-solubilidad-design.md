# Harness para solubilidad: recuperar el mecanismo de control, con reglas nuevas

Fecha: 31-dic-2026. Issue: #19. Aprobación del dueño: Dimas, 31-dic 14:31 («El borrador de reglas […] está bien. […] tenés que recuperar el harness antes de mergear»).

## Para qué

La herramienta vale por su harness: reglas embebidas en el software que impiden, a la IA y al usuario, repetir errores conocidos, y que dejan trazadas las condiciones de cada experimento. En la rama `quitar-docking` ese mecanismo se borró junto con el docking (incidente I-019). Hay que devolverlo antes de mergear, con reglas de solubilidad en lugar de las de docking.

## Objetivos

1. Vuelve el **mecanismo**: archivo de criterios editable dentro de la campaña, validado, con su hash registrado en cada veredicto; controles que bloquean (interlocks) con sus ventanas de declaración; auditoría y procedencia; campaña con autoguardado y cuaderno (estos últimos nunca se fueron).
2. Las **reglas** son las del borrador aprobado (tabla de abajo).
3. Ninguna regla se muestra si su control no corre (regla del proyecto: ninguna etiqueta nombra algo que no corre).

## No objetivos

- No vuelve nada propio de docking: cajas, poses, receptor, `.dlg`, PDBQT, Open Babel, ranking de ligandos, selección para MD, control nulo de docking.
- No se implementa en esta ronda la herramienta de solvatación ni el ranking de solventes: el método todavía se está eligiendo (issue #18; SMD descartado, openCOSMO-RS en sondeo, solvente explícito como experimento externo).

## Anti-objetivos

- Un archivo de criterios con umbrales que ningún control lee.
- Un control que se pueda saltear sin dejar constancia.
- Reglas escritas en un documento y no en el código.

## Reglas aprobadas y cuándo entran

| # | Regla | Origen | Entra |
|---|---|---|---|
| S1 | Estado de ionización declarado por compuesto y pH antes de calcular; la carga que se pasa al cálculo es la declarada | Interlock 1 original | **Ahora** (gobierna geometría 3D y electrónica xTB) |
| S2 | Un archivo que el auditor rechaza no se cita; sus discrepancias viajan al modelo | Interlock 2 original | **Ahora** (ya está en la rama; se vuelve a enmarcar como interlock) |
| S3 | Sin convergencia (geometría o SCF) no hay número | Regla del dueño | **Ahora** (ya lo hacen los motores; el interlock lo declara y lo testea) |
| S4 | Un ranking sólo compara solventes calculados con la misma geometría, el mismo método y la misma temperatura | Interlock 8 original (asimetría) | Con la herramienta de solvatación |
| S5 | Sobre confórmeros se informa un estadístico declarado, nunca «el primero» | Interlock 8 original (réplicas) | Con la herramienta de solvatación |
| S6 | Cada campaña corre el caso de referencia (paracetamol, 26 solventes, Granberg & Rasmuson 1999, Tabla 1) y registra su correlación; bajo el umbral del archivo de criterios el ranking no se ofrece | Controles positivo y nulo originales | Con la herramienta de solvatación |
| S7 | El ranking declara su dominio validado | Sondeos del 31-dic (issue #18) | Con la herramienta de solvatación |
| S8 | Todo dato experimental lleva fuente (DOI), tabla, temperatura, unidad y forma sólida | Regla de procedencia; I-017 | Con la herramienta de solvatación (al importar datos) |
| S9 | El solvente se identifica por SMILES además del nombre que usa el modelo | Sondeo 2 (`2-butanone` / `butanone`) | Con la herramienta de solvatación |

Las reglas S4–S9 quedan **especificadas acá** y no en el archivo de criterios ni en la UI hasta que exista el control que las aplique. Entran en el plan de la herramienta de solvatación.

## Enfoques considerados

1. **Restaurar todo `criteria.ts` + `interlocks.ts` de `2939505` y vaciar los umbrales de docking.** Rápido, pero deja en pantalla secciones sin control (lo que la revisión ya marcó como crítico).
2. **Restaurar el mecanismo y activar sólo las reglas cuyo control corre hoy (S1–S3); S4–S9 entran con su herramienta.** Elegido: cumple la regla de etiquetas y deja el harness armado y testeado para recibir las reglas que faltan.
3. **Esperar a tener la herramienta de solvatación y restaurar todo junto.** Deja `main` sin harness más tiempo y mezcla dos cambios grandes en una revisión.

## Qué se restaura (desde `2939505`) y cómo queda

- `src/lib/criteria.ts`: parser TOML, validación con mensajes, edición que preserva comentarios, resolución del archivo de la campaña y **hash del archivo en cada veredicto**. Secciones por defecto: sólo `[ionizacion]` (`pH`, `pka_min`, `pka_max`) y las que tengan consumidor real en S1–S3. Nombre del archivo por defecto: decisión del implementador, sin nombrar docking.
- `src/lib/interlocks.ts`: marco de interlocks; detección de grupos ionizables y estado sugerido a un pH; declaración de protonación (sin el chequeo de carga contra PDBQT, que se fue con Open Babel). La carga declarada es la que reciben los motores.
- `src/components/InterlockModals.tsx`: ventana de declaración de ionización; el usuario puede declarar o dejar constancia de que omite, nunca seguir en silencio.
- Precarga del archivo de criterios en campañas nuevas; grilla de umbrales en el inspector; hallazgo del auditor para el archivo de criterios.
- El tipo de archivo de criterios vuelve a ser vigente; una campaña vieja que traiga su archivo de criterios de docking lo conserva apartado (mecanismo de la ronda 2) y recibe el nuevo.

## Tests que tienen que existir (rojo primero)

- Falla si desaparece el archivo de criterios de una campaña nueva, o si un veredicto no registra su hash.
- Editar un umbral cambia el hash y el veredicto siguiente lo refleja.
- Con un grupo ionizable y sin declaración, geometría 3D y electrónica no corren y devuelven el motivo; con declaración, la carga usada es la declarada.
- Toda sección del archivo de criterios por defecto tiene al menos un consumidor en el código (test que recorre las claves).
- El barrido de ausencia de docking sigue en verde.

## Queda a criterio de quien implementa

Nombres de archivos y funciones, forma exacta de la grilla, redacción de los mensajes (en español, sin nombrar métodos que no corren).
