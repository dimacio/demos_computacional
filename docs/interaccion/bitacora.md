# Bitácora de interacción persona–IA

Este proyecto se hace con un asistente de IA (Claude) y un constructor automático (el app builder de AI Studio). Acá se registra cómo se reparte el trabajo y qué enseña cada error, con un fin concreto: **cada incidente tiene que terminar en una regla que el harness pueda hacer cumplir solo**, sin depender de que la persona o el modelo se acuerden.

## Marco: las cuatro competencias

Se usa el marco de AI Fluency de Anthropic (Dakan y Feller), que describe cuatro competencias de quien trabaja con IA. La columna de la derecha dice cómo se aplica en este proyecto.

| Competencia | Qué es | Acá significa |
|---|---|---|
| **Delegación** | Decidir qué trabajo hace la IA y cuál la persona | Dimas decide el objetivo, el alcance, la licencia, qué se publica y qué se acepta en `main`. La IA implementa, mide y documenta. |
| **Descripción** | Comunicarle a la IA con claridad qué se quiere | La especificación y el plan nombran el método, la referencia y la tolerancia. Un pedido que nombra un método sin decir cómo se verifica queda incompleto. |
| **Discernimiento** | Evaluar con ojo crítico lo que la IA entrega | Nada se acepta por su etiqueta. Se acepta por un test contra una referencia externa, y Dimas revisa cada pull request. |
| **Diligencia** | Hacerse responsable de lo que se usa y se publica | Lo que no está validado se declara en el README. Los números de una herramienta no validada no se usan. |

## Reparto de decisiones

| Decide Dimas | Hace la IA sin preguntar | La IA frena y pregunta |
|---|---|---|
| Objetivo y alcance de cada etapa | Leer código y documentación | Una referencia externa que no se consigue |
| Qué entra a `main` | Escribir tests y código en una rama | Un test que falla por una causa que no entiende |
| Licencia y qué se publica | Medir y registrar | Cualquier cambio que afloje una tolerancia |
| Tolerancias cuando no hay antecedente | Abrir pull requests | Una decisión comercial o de autoría |

## Incidentes y reglas

Formato: qué pasó, por qué no se detectó antes, y la regla que lo habría atrapado. Estado de la regla: *propuesta*, *en un test* o *en el harness*.

### I-001 — Cinco herramientas con etiqueta de un método que no corren (31-dic-2026)

**Qué pasó.** La app exportada de AI Studio nombra MMFF94, GFN2-xTB y Vina 1.2.3, pero corre reimplementaciones simplificadas. Se descubrió recién al leer `src/lib/chemistry.ts` línea por línea para otro fin.

**Por qué no se detectó.** La app tiene un auditor que contrasta la etiqueta de un *archivo* con su contenido, pero nada contrasta la etiqueta de un *método* con el código que lo implementa. La interfaz, el manual y el asistente repetían la etiqueta.

**Regla.** Toda cadena que nombra un método de cálculo vive en una constante exportada por el adaptador de ese motor, y ese adaptador tiene un test contra una referencia externa. Un test recorre el código y falla si aparece un nombre de método fuera de esas constantes. *Estado: en el plan de la etapa 0 (`tests/etiquetas.test.ts`).*

### I-002 — La persona describió la app por lo que le pidió, no por lo que tiene (31-dic-2026)

**Qué pasó.** Dimas describió la app como integrada con Firestore y con un wrapper de xtb. El código usa IndexedDB local y no tiene xtb. La descripción correspondía a la especificación, no al resultado.

**Por qué no se detectó.** Entre pedir y recibir no hubo un paso que comparara la especificación con lo entregado.

**Regla.** Al recibir una entrega de un constructor automático, antes de usarla se genera un inventario de dependencias y motores reales (qué bibliotecas importa cada herramienta) y se lo compara con la especificación. *Estado: propuesta.*

### I-003 — Entradas faltantes reemplazadas por una molécula por defecto (31-dic-2026)

**Qué pasó.** Varias funciones, si no encuentran el SMILES de entrada, calculan sobre paracetamol sin avisar.

**Regla.** Una herramienta sin entrada válida falla con un mensaje que nombra el archivo; nunca sustituye la entrada. *Estado: en el plan de la etapa 0.*

### I-004 — La IA diseñó sobre supuestos sin verificar (31-dic-2026)

**Qué pasó.** El primer diseño de excipientes se escribió antes de leer el código: suponía un motor xtb disponible. Una versión posterior propuso calcular energías de interacción con un relajador que no tiene ningún término atractivo, con lo cual el resultado nunca podía ser negativo.

**Por qué no se detectó.** El diseño se aprobó como texto; nadie había corrido nada.

**Regla.** Un diseño que apoya un cálculo en un motor existente cita el archivo y la línea del motor, y dice qué términos tiene. Un documento de diseño lista aparte lo que se verificó leyendo o corriendo, y lo que se supone. *Estado: propuesta.*

### I-005 — Referencias citadas de memoria (31-dic-2026)

**Qué pasó.** La IA citó de memoria el método de muestreo de contactos (Fan, Olafson y Blanco, 1992) y varios casos de incompatibilidad fármaco–excipiente para usar como tests. Los marcó como «a confirmar», pero entraron al diseño.

**Regla.** Un valor de referencia no entra a un test hasta que alguien leyó la fuente completa; el test lleva la cita y quién la verificó. Una referencia sin verificar bloquea la tarea que depende de ella. *Estado: propuesta.*

### I-006 — Dos sesiones escribieron el mismo documento (31-dic-2026)

**Qué pasó.** El documento de diseño fue reescrito desde otra sesión mientras ésta lo editaba. La herramienta rechazó la escritura y hubo que releer.

**Regla.** Leer antes de escribir todo documento compartido; el historial de cambios vive en git, no en documentos sueltos. *Estado: la primera parte ya la impone la herramienta; la segunda se cumple al pasar el trabajo a este repositorio.*

## Mediciones previas a la etapa 0

Hechas el 31-dic-2026 para saber si los tests del plan se podían correr.

| Qué | Resultado |
|---|---|
| GFN2-xTB nativo disponible | Sí: `tblite` 0.8.0 por `pip` |
| Agua, geometría experimental (r = 0,9572 Å, ángulo 104,52°), energía total GFN2-xTB con `tblite` | −5,070369444 Eh |
| La misma geometría con `@peterspackman/occjs` 0.9.7 (`totalEnergy`) | −5,070369218 Eh |
| Diferencia | 2,3 × 10⁻⁷ Eh, contra una tolerancia declarada en el plan de 1 × 10⁻⁵ Eh |
| Chromium para tests en navegador | Se pudo instalar (Playwright, `chromium-headless-shell` 1260) |

Es un solo sistema y una sola corrida: alcanza para decir que la referencia existe y que el orden de magnitud de la diferencia es el esperado, no para dar por validado el motor.
