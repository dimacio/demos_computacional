import { INTERLOCKS_ACTIVOS } from '../lib/reglasActivas';
import { DEFINICION_CORRELACION, resultadosDeReferencia } from '../lib/solvatacion/referenciaCalculada';
import { HELP_SCREENSHOTS, HelpScreenshotId } from './helpScreenshots';

export interface HelpBlock {
  type: 'p' | 'steps' | 'bullets' | 'table' | 'note' | 'warn' | 'screenshot';
  text?: string;
  items?: string[];
  headers?: string[];
  rows?: string[][];
  screenshotId?: HelpScreenshotId;
  caption?: string;
}

export interface HelpTopic {
  id: string;
  chapterId: string;
  chapterTitle: string;
  title: string;
  keywords: string[];
  summary: string;
  blocks: HelpBlock[];
  seeAlso?: string[];
}

export const HELP_MANUAL_FILENAME = 'manual_ayuda.html';

export const HELP_TOPICS: HelpTopic[] = [
  // ==========================================================
  // 1. INICIO RÁPIDO
  // ==========================================================
  {
    id: 'que_es',
    chapterId: 'inicio',
    chapterTitle: '1. Inicio rápido',
    title: 'Qué es esto y cómo se organiza la pantalla',
    keywords: ['inicio', 'pantalla', 'paneles', 'interfaz', 'empezar', 'ayuda'],
    summary: 'Tres columnas fijas. Todo lo que ves o preguntás sale de los archivos de la izquierda.',
    blocks: [
      {
        type: 'screenshot',
        screenshotId: 'pantalla_general',
        caption: 'Vista general: ① casillas de contexto a la izquierda, ② chat / inspector al centro, ③ herramientas a la derecha.',
      },
      {
        type: 'table',
        headers: ['Panel', 'Dónde está', 'Para qué sirve'],
        rows: [
          ['Archivos (Sources)', 'Izquierda', 'Lista de tus archivos. La casilla tildada decide qué lee la IA.'],
          ['Chat / Inspector', 'Centro', 'Conversás con la IA o inspeccionás un archivo (3D, tablas, texto, auditoría).'],
          ['Herramientas', 'Derecha', 'Botones de cálculo local (descriptores, geometría 3D, electrónica) y cuaderno.'],
        ],
      },
      {
        type: 'note',
        text: 'Regla de oro: si un archivo no está tildado a la izquierda, la IA no lo ve. Si querés que lo use, tildalo.',
      },
    ],
    seeAlso: ['flujo_5_pasos', 'panel_archivos', 'trazabilidad'],
  },
  {
    id: 'flujo_5_pasos',
    chapterId: 'inicio',
    chapterTitle: '1. Inicio rápido',
    title: 'Flujo mínimo en 5 pasos',
    keywords: ['flujo', 'pasos', 'rapido', 'tutorial', 'empezar'],
    summary: 'Secuencia directa para caracterizar un ligando sin perderse.',
    blocks: [
      {
        type: 'steps',
        items: [
          'Subí tus archivos (.smi o .mol) con el botón «Subir», bajá un compuesto de PubChem o dibujá el ligando con «Dibujar / pegar SMILES».',
          'Hacé clic sobre el archivo .smi para ver su estructura 2D y sus accesos rápidos.',
          'En el panel derecho corré «Descriptores» para masa, cLogP, TPSA y Lipinski.',
          'Corré «Geometría 3D» y «Minimizar» (MMFF94) y mirá el confórmero en el visor 3D.',
          'Corré «Energías electrónicas» (GFN2-xTB) y pedile al chat un resumen con citas.',
        ],
      },
      {
        type: 'note',
        text: 'No hace falta acordarse comandos. Podés apretar el botón a la derecha o pedirlo en castellano en el chat.',
      },
    ],
    seeAlso: ['que_es', 'herramientas_calculo', 'visor_3d'],
  },

  // ==========================================================
  // 2. ARCHIVOS Y FUENTES (SOURCES / RAG)
  // ==========================================================
  {
    id: 'panel_archivos',
    chapterId: 'archivos',
    chapterTitle: '2. Archivos y fuentes',
    title: 'Subir archivos y usar las casillas de contexto (RAG)',
    keywords: ['subir', 'archivos', 'sources', 'rag', 'checkbox', 'casilla', 'pubchem', 'contexto'],
    summary: 'Cada archivo se guarda byte a byte con su hash SHA-256 sin modificar saltos de línea.',
    blocks: [
      {
        type: 'table',
        headers: ['Extensión', 'Qué contiene', 'Qué abre al hacer clic'],
        rows: [
          ['.smi', 'Cadena SMILES del ligando', 'Estructura 2D y accesos a descriptores / 3D'],
          ['.mol / .sdf', 'Geometría 3D del ligando', 'Visor 3D (3Dmol.js) en sticks por elemento'],
          ['.json', 'Descriptores o propiedades electrónicas', 'Tarjetas de métricas con cita a su línea exacta'],
          ['.html', 'Este manual de ayuda (CHM)', 'Visor de ayuda integrado + descarga offline'],
        ],
      },
      {
        type: 'steps',
        items: [
          'Usá «Subir» para cargar archivos desde tu computadora, o «PubChem» para bajar un compuesto por nombre o CID (ej. ibuprofen, 2244).',
          'Tildá la casilla izquierda para incluir el archivo en las respuestas del chat (RAG). Destildala para sacarlo.',
          'Hacé clic en el nombre del archivo para inspeccionarlo. Volvé al chat con «← Volver al chat».',
        ],
      },
    ],
    seeAlso: ['trazabilidad', 'puntos_color', 'manual_rag'],
  },
  {
    id: 'puntos_color',
    chapterId: 'archivos',
    chapterTitle: '2. Archivos y fuentes',
    title: 'Qué significa el punto de color en cada archivo',
    keywords: ['punto', 'color', 'veredicto', 'acepta', 'rechaza', 'no verificable', 'alerta', 'rojo', 'celeste'],
    summary: 'Tres estados posibles, calculados leyendo el contenido interno del archivo.',
    blocks: [
      {
        type: 'screenshot',
        screenshotId: 'archivos_y_puntos',
        caption: 'Panel izquierdo: casilla tildada = en contexto del chat (RAG); punto derecho = veredicto de auditoría por contenido.',
      },
      {
        type: 'table',
        headers: ['Punto', 'Veredicto', 'Significado práctico'],
        rows: [
          ['Celeste', 'Acepta', 'Formato válido y contenido coherente con el nombre del archivo.'],
          ['Terracota', 'Rechaza', 'Contradicción entre lo que dice el nombre y lo que declara el contenido, o archivo inválido.'],
          ['Gris', 'No verificable acá', 'Falta un dato clave para verificar el archivo por contenido.'],
        ],
      },
      {
        type: 'warn',
        text: 'Nunca se confía en el nombre del archivo. Si el punto está en terracota, abrí la pestaña «Auditoría y linaje» antes de usar ese dato.',
      },
    ],
    seeAlso: ['trazabilidad', 'panel_archivos'],
  },
  {
    id: 'trazabilidad',
    chapterId: 'archivos',
    chapterTitle: '2. Archivos y fuentes',
    title: 'Citas clicables, líneas exactas y SHA-256',
    keywords: ['cita', 'linea', 'hash', 'sha256', 'trazabilidad', 'auditoria', 'procedencia'],
    summary: 'Cada número calculado enlaza al archivo y a la línea exacta donde aparece.',
    blocks: [
      {
        type: 'bullets',
        items: [
          'En el inspector: hacé clic sobre cualquier tarjeta de métrica o energía subrayada en celeste para saltar a su línea exacta en la pestaña «Texto».',
          'En el chat: las citas entre corchetes son clicables y abren el archivo en la línea citada.',
          'Pestaña «Auditoría y linaje»: muestra el hash SHA-256 completo, tamaño en bytes, archivos padre y hallazgos de contenido.',
          'Botón «Descargar exacto»: baja los bytes idénticos sin alterar una coma.',
        ],
      },
    ],
    seeAlso: ['panel_archivos', 'puntos_color'],
  },

  // ==========================================================
  // 3. VISOR 3D (3DMOL.JS)
  // ==========================================================
  {
    id: 'visor_3d',
    chapterId: 'visor3d',
    chapterTitle: '3. Visor 3D (3Dmol.js)',
    title: 'Controles, estilos y atajos del visor molecular',
    keywords: ['3d', '3dmol', 'visor', 'stick', 'camara', 'raton', 'conformero'],
    summary: 'Visor molecular nativo con 3Dmol.js sobre los archivos .mol del confórmero.',
    blocks: [
      {
        type: 'table',
        headers: ['Elemento', 'Representación por omisión'],
        rows: [
          ['Molécula', 'Sticks gruesos coloreados por elemento (CPK), con los hidrógenos del confórmero'],
        ],
      },
      {
        type: 'bullets',
        items: [
          'Rotar: arrastrá con botón izquierdo. Zoom: ruedita del mouse. Mover (pan): botón derecho o Ctrl + arrastre.',
          'Abajo: «Encuadrar molécula», que reinicia el encuadre.',
        ],
      },
    ],
    seeAlso: ['herramientas_calculo', 'flujo_5_pasos'],
  },

  // ==========================================================
  // 4. HERRAMIENTAS DE CÁLCULO
  // ==========================================================
  {
    id: 'herramientas_calculo',
    chapterId: 'herramientas',
    chapterTitle: '4. Herramientas de cálculo',
    title: 'Qué hace cada botón del panel derecho',
    keywords: ['herramientas', 'smiles', 'descriptores', 'lipinski', 'minimizar', 'electronica', 'cuaderno'],
    summary: 'Todas las herramientas locales corren en el navegador y dejan un archivo trazado en el árbol.',
    blocks: [
      {
        type: 'table',
        headers: ['Herramienta', 'Entrada', 'Salida'],
        rows: [
          ['Dibujar / pegar SMILES', 'Texto SMILES o dibujo 2D', 'Archivo .smi validado'],
          ['Geometría 3D / Minimizar', '.smi o .mol', 'Confórmero 3D relajado (.mol)'],
          ['Descriptores', '.smi', 'MW, cLogP, TPSA, HBD, HBA, rotables, Lipinski'],
          ['Energías electrónicas', '.smi / .mol', 'HOMO, LUMO, gap y momento dipolar'],
          ['Cuaderno (resumen, informe, guía, línea de tiempo, mapa mental, preguntas)', 'Archivos tildados', 'Documento con citas a archivo y línea'],
          ['Experimento (se graba solo) / Método (se guarda desde un experimento)', 'Los pasos de cálculo que corriste / una receta', 'Archivos .experimento.toml y .metodo.toml; ver «Experimentos y métodos»'],
        ],
      },
      {
        type: 'note',
        text: 'Todo lo que la app muestra sale de un motor que corre de verdad en el navegador: OpenChemLib (2D, descriptores, MMFF94) y GFN2-xTB (occjs). Si un método no corre, no aparece como botón.',
      },
    ],
    seeAlso: ['flujo_5_pasos', 'visor_3d', 'harness', 'experimentos'],
  },
  {
    id: 'harness',
    chapterId: 'herramientas',
    chapterTitle: '4. Herramientas de cálculo',
    // El título lista las reglas desde la misma lista que corre (src/lib/reglasActivas.ts).
    title: `Criterios de la campaña y reglas del harness (${INTERLOCKS_ACTIVOS.map((r) => r.regla).join(', ')})`,
    keywords: ['criterios', 'toml', 'interlock', 'ionizacion', 'protonacion', 'ph', 'pka', 'carga', 'convergencia', 'bloqueo', 'harness'],
    summary:
      'Reglas embebidas en el programa que bloquean un cálculo si no se cumplen, y un archivo de criterios editable cuyo SHA-256 queda en cada resultado.',
    blocks: [
      {
        type: 'bullets',
        items: [
          'Archivo de criterios: toda campaña trae «criterios.toml» en Fuentes y sólo ese archivo gobierna los veredictos (otro .toml se puede ver y editar, pero no gobierna nada, y el inspector lo dice). Hoy tiene una sola sección, [ionizacion], con pH, pka_min y pka_max. Se edita en el inspector, en la grilla o en el texto (los comentarios se conservan); al guardar sube la versión, cambia el SHA-256 y queda una nota de linaje con el hash anterior y el nuevo.',
          '«criterios.toml» no se puede borrar desde la app. Si una campaña llega sin él (importada, o guardada así), se recrea con los valores por omisión y su linaje dice cuándo y con qué hash.',
          'Cada resultado de geometría 3D, minimización y energías electrónicas guarda adentro los veredictos de los interlocks con el nombre y el SHA-256 del archivo de criterios que los gobernó. Si ese hash falta, el auditor rechaza el archivo.',
          'Si «criterios.toml» no es válido, esos cálculos no corren y el mensaje dice por qué. Una salida de geometría o electrónica sin bloque del harness (de una versión anterior, o editada) el auditor la marca «no gobernada».',
        ],
      },
      {
        // Sale de la misma lista que usa el código (src/lib/reglasActivas.ts).
        type: 'table',
        headers: ['Regla', 'Qué exige', 'Qué pasa si no se cumple'],
        rows: INTERLOCKS_ACTIVOS.map((r) => [r.regla, r.titulo, r.siNoSeCumple]),
      },
      {
        // S6: los números salen del caso de referencia empaquetado (src/data/referencia-calculada/resultado-calculado.json).
        type: 'bullets',
        items: [
          `Caso de referencia del ordenamiento de solventes (S6), calculado con el motor de la app: ${
            resultadosDeReferencia()
              .map((r) => `${r.conjunto}: n = ${r.n}, Spearman ${r.spearman}, Kendall ${r.kendall} (${r.temperaturaK} K; ${r.conversion ? 'fracción molar derivada de los valores publicados' : 'fracción molar publicada'})`)
              .join('; ') || 'la app no trae ninguno, y sin él no ordena'
          }. Qué se correlaciona: ${DEFINICION_CORRELACION}. Detalle por solvente y comparación con la línea de comandos: docs/validacion/caso-de-referencia.md.`,
        ],
      },
      {
        type: 'bullets',
        items: [
          'Qué compara S1, en este orden: (1) que cada grupo detectado tenga un estado declarado; (2) grupo por grupo, el estado dibujado (la carga formal en los átomos del grupo: N con +1 = protonado, O o N con −1 = desprotonado, sin carga = neutro) contra el declarado; (3) la carga total de la estructura contra la que implica la declaración. Si algo no coincide, bloquea y dice qué grupo o qué cargas.',
          'Carga permanente sin grupo detectado (piridinio, amonio cuaternario, un N-óxido): si algún átomo tiene carga formal y el catálogo no detecta ningún grupo ionizable, S1 bloquea igual. La ventana pide que confirmes que la especie dibujada, con su carga total, es la que querés calcular (o que la omitas con motivo). La constancia queda en el bloque del archivo de salida y en el linaje como «sin grupos detectados; carga confirmada por el usuario». Sin carga formal y sin grupos (benceno), corre sin ventana. Con carga permanente y un grupo detectado (una betaína) rige la declaración de los grupos. Una sal o mezcla con especies cargadas (más de un fragmento y algún átomo con carga formal, por ejemplo C[N+](C)(C)C.[Cl-]) no se calcula en esta versión y no admite constancia: el motivo lo dice y sugiere dibujar sólo el ion de interés. Las mezclas de fragmentos sin cargas formales no cambian.',
          'Grupos que reconoce: aminas alifáticas, amidinas, guanidinas, ácidos carboxílicos, fosfatos y fosfonatos, sulfonamidas ácidas, tetrazoles y fenoles con atractores.',
        ],
      },
      {
        type: 'bullets',
        items: [
          'Ventana de declaración (S1): muestra cada grupo detectado con su estado dibujado y el estado sugerido al pH de trabajo. Si el pKa aproximado del grupo cae dentro de [pka_min, pka_max], no se preselecciona nada y elegís vos. «Declarar y calcular» queda deshabilitado mientras la declaración no coincida con lo dibujado. La declaración se guarda en el archivo de ligando y viaja dentro del .mol que se genera, así que minimizar ese .mol no la vuelve a pedir.',
          'Un intento bloqueado (S1 o S3) queda anotado, sin números, en el linaje del archivo de entrada: herramienta, regla, motivo, fecha y hash de los criterios.',
          'Omitir: se puede omitir la declaración escribiendo un motivo. El cálculo corre con la carga dibujada, el motivo queda escrito en el resultado y el auditor lo rechaza (y por S2 el chat lo sabe).',
          'Si cambiás el pH en el archivo de criterios, las declaraciones hechas a otro pH dejan de valer y se vuelven a pedir.',
          'Los pKa aproximados del catálogo de grupos son heredados de la versión anterior del programa y no tienen fuente verificada: sirven para sugerir, no deciden nada.',
        ],
      },
      {
        type: 'warn',
        text: 'Cerrar la ventana de declaración no calcula: el programa nunca sigue en silencio con una carga que nadie declaró.',
      },
    ],
    seeAlso: ['herramientas_calculo', 'trazabilidad', 'errores_comunes', 'propuestas_ia', 'experimentos'],
  },
  {
    id: 'experimentos',
    chapterId: 'herramientas',
    chapterTitle: '4. Herramientas de cálculo',
    title: 'Experimentos y métodos: grabar, repetir (R1), comparar y aplicar',
    keywords: ['experimento', 'metodo', 'repetir', 'repeticion', 'r1', 'grabar', 'comparar', 'aplicar', 'receta', 'toml', 'huella', 'firma'],
    summary:
      'Cada cálculo se graba solo en un archivo de experimento que se puede repetir entero. Antes de repetir, la regla R1 lista lo que cambió y pide tu confirmación. De un experimento sale un método que se aplica a otra muestra.',
    blocks: [
      {
        type: 'bullets',
        items: [
          'Experimento: el registro, en un archivo .experimento.toml del árbol, de los pasos que corriste sobre una muestra (un .smi o un .mol). Cada paso se graba solo, con resultado o bloqueado por un control, y dice la herramienta, de dónde tomó la entrada (la muestra o la salida de un paso anterior de ese mismo experimento), los parámetros, el nombre y la versión de cada motor, el archivo de criterios con su SHA-256, la ionización usada, los veredictos de los controles y los valores numéricos de la salida. Un paso bloqueado no deja ningún número.',
          'Un archivo que ningún paso grabado produjo (la salida de una repetición o de un método, o una salida calculada antes de que existieran los experimentos) no se registra como si viniera de la muestra: un paso sobre él empieza su propio experimento, en el que ese archivo es la muestra (por ejemplo etanol_conf3d_rep1.experimento.toml), y los pasos siguientes sobre sus salidas siguen ahí. Así, repetir ese experimento corre desde el archivo que se usó de verdad.',
          'Los pasos que corre el chat con sus funciones de cálculo se graban igual. Los de cuaderno (resumen, informe, etc.) no se graban: no se pueden repetir. Si no se puede grabar un paso que terminó con resultado, el cálculo se hizo igual: su salida queda en el árbol, el paso no queda en el experimento y la app muestra un «AVISO». Si lo que no se puede grabar es un intento bloqueado, no se calculó nada: el intento queda anotado, sin números, en el linaje del archivo de entrada, junto con el «AVISO» de que no quedó en el experimento.',
          'Repetir: en el inspector de un experimento, el botón «Repetir» vuelve a correr todos sus pasos en orden por las mismas funciones gobernadas de siempre. Las salidas son archivos nuevos (sufijo _rep1, _rep2, …) y un experimento nuevo que apunta al original con su SHA-256; el original y sus salidas no se tocan. S1 y S3 siguen valiendo dentro de cada paso: si uno se bloquea, la repetición se detiene ahí, el experimento nuevo registra el bloqueo sin números y los pasos siguientes figuran «no corrido».',
          'Guardar como método: «Guardar como método» saca del experimento un archivo .metodo.toml con la receta (herramientas, entradas y parámetros de todos los pasos, también los bloqueados y los no corridos) y nada más: sin muestra, sin ionización, sin resultados.',
          'Aplicar: en el inspector de un método, «Aplicar a…» corre todos sus pasos sobre la muestra que elijas y graba un experimento nuevo (sufijo _m1, _m2, …) que apunta al método con nombre y SHA-256.',
          'Los dos archivos se leen de forma estricta: una clave desconocida, faltante o de tipo equivocado, una herramienta que la app no tiene o un número de formato de otra versión es un error que nombra el archivo y la clave. Un archivo así se ve en el árbol con su error, pero no ofrece repetir ni aplicar.',
        ],
      },
      {
        type: 'bullets',
        items: [
          'Regla R1 (qué se compara): antes de repetir, la app compara lo registrado con lo vigente y no corre nada hasta tu confirmación si algo difiere. Compara el SHA-256 del archivo de criterios; el nombre y versión de cada motor de cada paso («motor sin registrar» es un paso cuya lista de motores está vacía); el SHA-256 de la muestra; la declaración de ionización de la muestra, no la fecha en que se hizo, sólo si algún paso registró ionización y contra el primero que la registró (un experimento de sólo descriptores no la compara); y si la app escribió el experimento.',
          'Sin diferencias, repite directo. Con diferencias, una ventana las lista todas, cada una con el valor registrado y el vigente. Confirmar corre sólo con esa lista exacta y la deja escrita, con la fecha, en el experimento nuevo y en el linaje; cancelar no corre nada y deja una nota del intento en el linaje del original, sin números. Si la muestra ya no está en la campaña, no se puede repetir: hay un error con su nombre y no hay confirmación posible.',
          'La comparación del resultado no usa ninguna tolerancia: para cada valor numérico dice «idéntico» o «difiere» y muestra los dos valores, el del original y el de la repetición. La comparación sólo existe para los pasos que corrieron con números de los dos lados; dentro de un paso comparado, un valor que falta de un lado cuenta como «difiere» y se muestra «ausente». Un paso detenido o bloqueado muestra «—», sin comparación y sin contarse. «Idéntico» quiere decir idéntico a la precisión con que la app guarda cada valor (redondeado a entre 2 y 8 decimales según la clave): una diferencia menor no se ve. No hay forma de decir que una repetición «pasa»: sólo se ve si cada valor coincide.',
        ],
      },
      {
        type: 'bullets',
        items: [
          '«Escrito por esta app» no es una firma. Es una lista de SHA-256 que guarda la campaña y viaja con la exportación: la app anota el hash de cada experimento que escribe. Eso detecta ediciones a mano y archivos de otra campaña subidos de a uno, que R1 lista como «origen no verificable»; una campaña importada entera trae su propia lista de huellas, y sus experimentos cuentan como escritos por la app. No protege de más: quien edite el archivo de la campaña exportada puede falsificarla, y un experimento restaurado a mano a los bytes exactos de una versión anterior que escribió la app cuenta como escrito por la app si el archivo conserva origen «generado», por ejemplo editando el JSON de la campaña exportada; un archivo vuelto a subir figura como subido y no cuenta.',
          'Un experimento que la app no escribió (subido, editado a mano, traído de otra campaña, o que no se lee) no se continúa: los pasos nuevos van a otro archivo (…experimento-2.toml) y el archivo ajeno no se modifica ni se avala.',
        ],
      },
      {
        type: 'bullets',
        items: [
          'Un método nunca lleva declaración de ionización, constancia ni omisión. Al aplicarlo, la declaración sale del archivo de la muestra; si la muestra la necesita y no la tiene, se abre la ventana de S1 de siempre, una vez por intento de aplicar, antes de correr el primer paso gobernado que parte de la muestra, y recién al declarar corre; si la declaración sigue sin pasar S1, la ventana vuelve a abrirse. Los casos que S1 bloquea por diseño y que ninguna declaración destraba (una sal o mezcla con especies cargadas) no abren la ventana: se graban como bloqueados, sin números, y los pasos siguientes figuran «no corrido». Aplicar un método o repetir un experimento nunca saltea S1 ni S3.',
          'Un método sólo admite los tipos de muestra para los que los parámetros escritos son exactamente los que el motor usa con ese tipo. Hoy los parámetros son la semilla del generador de confórmeros y el tope de iteraciones de MMFF94: «geometry_3d» y «electronic» usan los dos; «minimize» sobre un .smi usa los dos y sobre un .mol sólo el tope (no genera un confórmero, así que la semilla no tiene efecto y no se escribe); «descriptors» no usa ninguno. Un parámetro de más o de menos es un error antes de correr nada, y lo mismo vale al repetir un experimento: no hay valores por defecto silenciosos.',
          '«electronic» (GFN2-xTB) arma su propia geometría desde el SMILES con la semilla registrada y no usa la geometría minimizada de un paso anterior (aplica además el tope de iteraciones de MMFF94 que registra): sus resultados no dependen de que «minimize» haya corrido antes.',
        ],
      },
      {
        type: 'bullets',
        items: [
          'Una repetición en curso no se puede cancelar.',
          'El chat no repite experimentos ni aplica métodos: lo impone el código, porque no existe ninguna función del modelo que lo haga. Repetir y aplicar se hacen sólo desde el inspector. (El chat sí puede leer los archivos de experimento y de método si los tildás como contexto; lo que dice de ellos es una lectura, no una ejecución.)',
          'Las salidas calculadas antes de este cambio no tienen experimento: no se reconstruyen. Una campaña guardada antes carga sin error y sin experimentos inventados.',
          'La versión de cada motor se lee de la librería instalada, no está escrita a mano: si actualizás una librería, R1 lo lista como diferencia al repetir. No se reproduce una versión anterior de un motor: hay una sola instalada.',
          'Por ahora los pasos son los cuatro que ya existen (descriptores, geometría 3D, minimización, energías electrónicas). No hay estados de validación de un método.',
        ],
      },
      {
        type: 'warn',
        text: 'Una repetición sin diferencias que «da lo mismo» no prueba que el método sea correcto: sólo muestra que, con esas condiciones, el programa calcula igual. La medición hecha sobre etanol está en docs/validacion/repeticion-experimentos.md.',
      },
    ],
    seeAlso: ['harness', 'herramientas_calculo', 'trazabilidad'],
  },
  {
    id: 'propuestas_ia',
    chapterId: 'herramientas',
    chapterTitle: '4. Herramientas de cálculo',
    title: 'Propuestas de la IA: la IA propone, vos decidís',
    keywords: ['propuestas', 'ia', 'proponer', 'aceptar', 'rechazar', 'registro', 'ionizacion', 'criterio', 'regla', 'pedido'],
    summary:
      'El chat puede registrar tres tipos de propuesta. La IA no aplica ninguna: cada una queda pendiente hasta que la aceptes o la rechaces desde «Propuestas», en la barra superior, y todas quedan en el registro de la campaña.',
    blocks: [
      {
        type: 'bullets',
        items: [
          'proponer_ionizacion: la IA propone el estado de cada grupo ionizable detectado de un compuesto, con su motivo. Tiene que proponer el estado de la especie dibujada en el archivo: si no coincide con lo dibujado (por ejemplo, desprotonado sobre un carboxilo dibujado como ácido), la propuesta queda inválida desde que se propone, con el motivo registrado, y la IA recibe ese motivo en el chat. «Revisar» abre la ventana de S1 de siempre, completada con lo propuesto y marcada «Propuesta por la IA». Se confirma el estado de la especie dibujada tal como lo propuso la IA; confirmar guarda la declaración en el archivo de ligando y no corre ningún cálculo. El linaje del archivo dice quién propuso y quién confirmó. Cerrar la ventana deja la propuesta pendiente; «Omitir dejando constancia» sigue siendo tuyo y, si lo usás, la propuesta queda rechazada («el usuario omitió la declaración»).',
          'proponer_criterio: la IA propone un valor nuevo para una clave que ya existe en «criterios.toml», con su motivo. Ves la clave, el valor que tenía al proponer, el valor propuesto y el motivo. Si aceptás, el archivo cambia (versión y SHA-256 nuevos) y su linaje registra la propuesta. Si el archivo cambió desde que se propuso, no se aplica: la propuesta pasa a inválida.',
          'proponer_regla: la IA deja por escrito qué controlar, por qué y qué error evitaría. No cambia ningún comportamiento: «Tomar como pedido de desarrollo» sólo la marca así en el registro; la regla no corre hasta que alguien la programe.',
          'Para rechazar hace falta una nota; para aceptar, la nota es opcional. Una propuesta resuelta no se puede volver a resolver.',
          'Antes de aceptar se revalida: si el archivo ya no existe, si el pH de criterios cambió, o si los grupos que muestra la ventana no son los que cubre la propuesta, la propuesta pasa a inválida con el motivo y no se aplica nada.',
          'La IA no puede proponer omitir una declaración, ni claves nuevas de criterios, ni destrabar una sal que S1 bloquea: lo intenta y queda una propuesta inválida, registrada con el motivo.',
          'La lista es historial (pendientes, aceptadas, rechazadas e inválidas) y se exporta con la campaña. «Aceptada» dice qué hiciste con la propuesta; lo que está aplicado hoy se lee de los archivos, y cada propuesta lo muestra en su línea «Hoy…».',
        ],
      },
      {
        type: 'warn',
        text: 'La IA no aplica nada: proponer no cambia ningún archivo ni ninguna declaración. Sólo vos, desde «Propuestas», aplicás una propuesta.',
      },
    ],
    seeAlso: ['harness', 'trazabilidad'],
  },
  {
    id: 'manual_rag',
    chapterId: 'herramientas',
    chapterTitle: '4. Herramientas de cálculo',
    title: 'Cómo usar este manual dentro del chat (RAG) o sin conexión',
    keywords: ['manual', 'chm', 'html', 'descargar', 'offline', 'rag', 'preguntar', 'ayuda'],
    summary: 'Tres formas de usarlo, siempre con el mismo contenido.',
    blocks: [
      {
        type: 'bullets',
        items: [
          'Integrado: abrí «Ayuda» en la barra superior o hacé clic en «manual_ayuda.html» en el panel izquierdo.',
          'Descargable (.html): tocá «Descargar .html» arriba a la derecha. Te baja un archivo único que se abre offline en cualquier navegador con árbol, índice y buscador.',
          'En el RAG (chat): dejá tildada la casilla de «manual_ayuda.html» en Archivos y preguntale al chat cómo usar cualquier función del programa.',
        ],
      },
    ],
    seeAlso: ['panel_archivos', 'que_es'],
  },

  // ==========================================================
  // 5. PROBLEMAS FRECUENTES
  // ==========================================================
  {
    id: 'errores_comunes',
    chapterId: 'problemas',
    chapterTitle: '5. Problemas frecuentes',
    title: 'Solución rápida a problemas comunes',
    keywords: ['error', 'problema', 'no aparece', 'no lee', 'chat', 'solucion'],
    summary: 'Qué mirar primero cuando algo no da lo esperado.',
    blocks: [
      {
        type: 'table',
        headers: ['Síntoma', 'Causa más común', 'Solución'],
        rows: [
          ['La IA dice que no ve mi archivo', 'La casilla izquierda está destildada', 'Tildá el archivo en el panel Archivos y preguntá de nuevo.'],
          ['Un archivo aparece con punto terracota', 'Nombre y contenido se contradicen', 'Abrí «Auditoría y linaje» y revisá los hallazgos del auditor.'],
          ['No veo la molécula en el visor 3D', 'Cámara alejada', 'Hacé clic en «Encuadrar molécula» abajo del visor 3D.'],
          ['Quiero empezar de cero', 'Campaña modificada en el navegador', 'Botón «Campañas» arriba a la derecha → crear campaña nueva.'],
          ['«S1: la estructura tiene carga formal y ningún grupo ionizable detectado …»', 'Piridinio, amonio cuaternario u otra especie con carga permanente', 'Confirmar la carga total en la ventana que se abre (o dejar constancia de que se omite).'],
          ['«S1: … sin estado de ionización declarado»', 'La molécula tiene grupos ionizables', 'Declarar el estado en la ventana que se abre (o dejar constancia de que se omite).'],
          ['«S1: la estructura de entrada tiene carga formal …»', 'La especie dibujada no es la declarada', 'Dibujar la especie cargada con «Dibujar / pegar SMILES» o cambiar la declaración.'],
          ['«S3: … no convergió»', 'MMFF94 o el SCF de GFN2-xTB no convergieron', 'No hay número para esa molécula con ese método; no se reemplaza por otro.'],
          ['«R1: no se repite …» o la ventana «Regla R1»', 'Desde la corrida original cambió el archivo de criterios, un motor, la muestra o la declaración de ionización, o el experimento no lo escribió esta app', 'Leer la lista (cada diferencia con el valor registrado y el vigente) y confirmar o cancelar; cancelar no corre nada.'],
          ['«No se puede repetir: la muestra … ya no está»', 'Se borró el archivo de la muestra del experimento', 'Volver a cargarla con ese nombre; no hay confirmación posible.'],
          ['Un experimento o un método no ofrece «Repetir» ni «Aplicar a…»', 'El archivo no se lee: clave desconocida, faltante o de tipo equivocado, o herramienta que la app no tiene', 'El inspector muestra el error con el archivo y la clave; corregir el archivo.'],
          ['Los cálculos dicen que no vale el archivo de criterios', 'criterios.toml con un error', 'Abrir criterios.toml en Fuentes y corregirlo, o «Restaurar base» y guardar.'],
        ],
      },
    ],
    seeAlso: ['puntos_color', 'trazabilidad', 'visor_3d'],
  },

  // ==========================================================
  // 6. GLOSARIO MÍNIMO
  // ==========================================================
  {
    id: 'glosario',
    chapterId: 'glosario',
    chapterTitle: '6. Glosario mínimo',
    title: 'Términos clave en una línea',
    keywords: ['glosario', 'definicion', 'smiles', 'tpsa', 'clogp', 'sha256', 'mmff94', 'homo', 'lumo'],
    summary: 'Referencia ultracorta de siglas y términos usados en la pantalla.',
    blocks: [
      {
        type: 'table',
        headers: ['Término', 'Qué significa acá'],
        rows: [
          ['MMFF94', 'Campo de fuerzas de OpenChemLib con el que se relaja el confórmero 3D.'],
          ['RMSD (Å)', 'Distancia media entre dos geometrías de la misma molécula.'],
          ['HOMO / LUMO / gap', 'Orbitales frontera y su diferencia, calculados con GFN2-xTB.'],
          ['SMILES', 'Fórmula química en una línea de texto (ej. c1ccccc1 = benceno).'],
          ['cLogP / TPSA', 'Lipofilia calculada y área superficial polar topológica (Å²).'],
          ['SHA-256', 'Huella digital del archivo: cambia si se altera aunque sea un solo byte.'],
          ['Interlock', 'Regla del harness. S1 y S3 bloquean el cálculo y dicen por qué; R1 bloquea la repetición de un experimento hasta que confirmes la lista de diferencias; S2 es una regla que la app le impone al modelo a través del contexto. S4 y S6 no dejan armar un ordenamiento de solventes y dicen por qué; S5 y S7 declaran (no bloquean); S8 rechaza un dato experimental incompleto y S9 identifica cada solvente por su SMILES canónico.'],
          ['Experimento', 'Archivo .experimento.toml con los pasos de cálculo que corriste sobre una muestra, cada uno con sus parámetros, motores, criterios, ionización y resultados. Lo escribe la app.'],
          ['Método', 'Archivo .metodo.toml con la receta de un experimento (herramientas, entradas y parámetros), sin muestra, sin ionización y sin resultados. Se aplica a otra muestra.'],
          ['R1', 'Regla que lista lo que cambió desde la corrida original (criterios, motor, muestra, ionización, origen) y no repite hasta que confirmes la lista.'],
          ['criterios.toml', 'Archivo editable con los valores que leen los interlocks; su SHA-256 queda en cada resultado.'],
        ],
      },
    ],
    seeAlso: ['herramientas_calculo', 'trazabilidad', 'experimentos'],
  },
];

export interface HelpChapter {
  id: string;
  title: string;
  topics: HelpTopic[];
}

export function getHelpChapters(): HelpChapter[] {
  const map = new Map<string, HelpChapter>();
  for (const t of HELP_TOPICS) {
    if (!map.has(t.chapterId)) {
      map.set(t.chapterId, { id: t.chapterId, title: t.chapterTitle, topics: [] });
    }
    map.get(t.chapterId)!.topics.push(t);
  }
  return Array.from(map.values());
}

/**
 * Clean plain-text rendering of the manual used by RAG context preview
 * so the chat model reads 100% dense manual content without HTML/CSS overhead.
 */
export function buildHelpPlainTextForRag(): string {
  const lines: string[] = [
    'MANUAL DE AYUDA — ENTORNO DE DISEÑO DE LIGANDOS (ESTILO CHM)',
    'Documento de referencia rápida integrado en Fuentes (RAG) y descargable en HTML.',
    '',
  ];
  for (const t of HELP_TOPICS) {
    lines.push(`[${t.chapterTitle}] ${t.title}`);
    lines.push(`Resumen: ${t.summary}`);
    for (const b of t.blocks) {
      if (b.type === 'p' && b.text) lines.push(b.text);
      if (b.type === 'note' && b.text) lines.push(`NOTA: ${b.text}`);
      if (b.type === 'warn' && b.text) lines.push(`ATENCION: ${b.text}`);
      if (b.type === 'steps' && b.items) {
        b.items.forEach((it, idx) => lines.push(`  ${idx + 1}. ${it}`));
      }
      if (b.type === 'bullets' && b.items) {
        b.items.forEach((it) => lines.push(`  - ${it}`));
      }
      if (b.type === 'table' && b.headers && b.rows) {
        lines.push(`  | ${b.headers.join(' | ')} |`);
        for (const r of b.rows) {
          lines.push(`  | ${r.join(' | ')} |`);
        }
      }
      if (b.type === 'screenshot' && b.caption) {
        lines.push(`  [Captura de pantalla: ${b.caption}]`);
      }
    }
    lines.push('');
  }
  return lines.join('\n');
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderBlockHtml(b: HelpBlock): string {
  if (b.type === 'screenshot' && b.screenshotId) {
    const svg = HELP_SCREENSHOTS[b.screenshotId];
    if (!svg) return '';
    return `<figure class="shot"><div class="shot-frame">${svg}</div>${
      b.caption ? `<figcaption>${escapeHtml(b.caption)}</figcaption>` : ''
    }</figure>`;
  }
  if (b.type === 'p' && b.text) {
    return `<p>${escapeHtml(b.text)}</p>`;
  }
  if (b.type === 'note' && b.text) {
    return `<div class="callout note"><strong>Nota:</strong> ${escapeHtml(b.text)}</div>`;
  }
  if (b.type === 'warn' && b.text) {
    return `<div class="callout warn"><strong>Atención:</strong> ${escapeHtml(b.text)}</div>`;
  }
  if (b.type === 'steps' && b.items) {
    return `<ol>${b.items.map((it) => `<li>${escapeHtml(it)}</li>`).join('')}</ol>`;
  }
  if (b.type === 'bullets' && b.items) {
    return `<ul>${b.items.map((it) => `<li>${escapeHtml(it)}</li>`).join('')}</ul>`;
  }
  if (b.type === 'table' && b.headers && b.rows) {
    const ths = b.headers.map((h) => `<th>${escapeHtml(h)}</th>`).join('');
    const trs = b.rows
      .map((r) => `<tr>${r.map((c) => `<td>${escapeHtml(c)}</td>`).join('')}</tr>`)
      .join('');
    return `<table><thead><tr>${ths}</tr></thead><tbody>${trs}</tbody></table>`;
  }
  return '';
}

/**
 * Generates a 100% self-contained, offline standalone HTML file styled like a classic
 * CHM (Compiled HTML Help) manual in the app's paper/ink/plum palette.
 */
export function buildStandaloneHelpHtml(): string {
  const chapters = getHelpChapters();
  const topicById = new Map(HELP_TOPICS.map((t) => [t.id, t]));

  const tocHtml = chapters
    .map(
      (ch) => `
      <details open class="ch-group">
        <summary class="ch-title">${escapeHtml(ch.title)}</summary>
        <ul class="ch-list">
          ${ch.topics
            .map(
              (t) =>
                `<li><a href="#${t.id}" data-topic="${t.id}" class="toc-link">${escapeHtml(t.title)}</a></li>`
            )
            .join('')}
        </ul>
      </details>`
    )
    .join('\n');

  const articlesHtml = HELP_TOPICS.map((t, idx) => {
    const prev = idx > 0 ? HELP_TOPICS[idx - 1] : null;
    const next = idx < HELP_TOPICS.length - 1 ? HELP_TOPICS[idx + 1] : null;
    const seeAlsoHtml =
      t.seeAlso && t.seeAlso.length > 0
        ? `<div class="see-also"><strong>Véase también:</strong> ${t.seeAlso
            .map((id) => topicById.get(id))
            .filter(Boolean)
            .map((ref) => `<a href="#${ref!.id}" data-topic="${ref!.id}" class="xref">${escapeHtml(ref!.title)}</a>`)
            .join(' · ')}</div>`
        : '';

    return `
      <article id="${t.id}" class="topic" data-title="${escapeHtml(t.title.toLowerCase())}" data-keywords="${escapeHtml(
      t.keywords.join(' ').toLowerCase()
    )}">
        <div class="crumb">${escapeHtml(t.chapterTitle)}</div>
        <h1>${escapeHtml(t.title)}</h1>
        <p class="lead">${escapeHtml(t.summary)}</p>
        ${t.blocks.map(renderBlockHtml).join('\n')}
        ${seeAlsoHtml}
        <div class="topic-nav">
          <span>${prev ? `<a href="#${prev.id}" data-topic="${prev.id}">← ${escapeHtml(prev.title)}</a>` : ''}</span>
          <span>${next ? `<a href="#${next.id}" data-topic="${next.id}">${escapeHtml(next.title)} →</a>` : ''}</span>
        </div>
      </article>`;
  }).join('\n');

  return `<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Ayuda — Entorno de Diseño de Ligandos (Manual CHM)</title>
  <style>
    :root {
      --papel: #f3f1e8;
      --panel: #ffffff;
      --tinta: #15130f;
      --tenue: #6a665e;
      --raya: #e2dfd5;
      --suave: #d8d5cc;
      --ciruela: #684d5e;
      --celeste: #63b4db;
      --alerta: #a0523a;
    }
    * { box-sizing: border-box; }
    html, body { height: 100%; margin: 0; background: var(--papel); color: var(--tinta); font: 13px/1.55 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
    .app { display: flex; flex-direction: column; height: 100%; }
    .toolbar { height: 42px; background: var(--panel); border-bottom: 1px solid var(--raya); display: flex; align-items: center; justify-content: space-between; padding: 0 14px; gap: 12px; flex-shrink: 0; }
    .brand { font-weight: 700; font-size: 13px; letter-spacing: 0.01em; color: var(--tinta); }
    .tb-actions { display: flex; align-items: center; gap: 6px; }
    .btn { background: var(--papel); border: 1px solid var(--raya); color: var(--tinta); padding: 4px 10px; font-size: 12px; cursor: pointer; }
    .btn:hover { border-color: var(--ciruela); color: var(--ciruela); }
    .btn.primary { background: var(--ciruela); border-color: var(--ciruela); color: #fff; }
    .shell { flex: 1; display: flex; min-height: 0; }
    .sidebar { width: 270px; background: var(--panel); border-right: 1px solid var(--raya); display: flex; flex-direction: column; flex-shrink: 0; }
    .search-box { padding: 10px; border-bottom: 1px solid var(--raya); }
    .search-box input { width: 100%; padding: 6px 8px; border: 1px solid var(--raya); background: var(--papel); color: var(--tinta); font-size: 12px; }
    .search-box input:focus { outline: none; border-color: var(--ciruela); }
    .toc { flex: 1; overflow-y: auto; padding: 8px 10px; }
    .ch-group { margin-bottom: 8px; }
    .ch-title { cursor: pointer; font-weight: 600; font-size: 12px; color: var(--tinta); padding: 3px 2px; list-style: none; }
    .ch-title::before { content: "▸ "; color: var(--tenue); }
    .ch-group[open] > .ch-title::before { content: "▾ "; color: var(--ciruela); }
    .ch-list { list-style: none; margin: 2px 0 0 12px; padding: 0; border-left: 1px solid var(--raya); }
    .ch-list li { margin: 1px 0; }
    .toc-link { display: block; padding: 3px 8px; color: var(--tenue); text-decoration: none; font-size: 12px; }
    .toc-link:hover { color: var(--tinta); background: var(--papel); }
    .toc-link.active { color: var(--ciruela); font-weight: 600; background: var(--papel); border-left: 2px solid var(--ciruela); margin-left: -1px; }
    .content { flex: 1; overflow-y: auto; padding: 24px 32px; background: var(--papel); }
    .topic { display: none; max-width: 780px; background: var(--panel); border: 1px solid var(--raya); padding: 22px 26px; }
    .topic.active { display: block; }
    .crumb { font-size: 11px; color: var(--tenue); font-family: ui-monospace, SFMono-Regular, Menlo, monospace; margin-bottom: 4px; }
    h1 { margin: 0 0 8px 0; font-size: 18px; line-height: 1.3; color: var(--tinta); border-bottom: 1px solid var(--raya); padding-bottom: 8px; }
    .lead { margin: 0 0 14px 0; color: var(--tenue); font-size: 13px; }
    p, li { margin: 6px 0; }
    ol, ul { padding-left: 20px; margin: 8px 0 12px 0; }
    table { width: 100%; border-collapse: collapse; margin: 10px 0 14px 0; font-size: 12px; }
    th, td { border: 1px solid var(--raya); padding: 6px 9px; text-align: left; vertical-align: top; }
    th { background: var(--papel); color: var(--tenue); font-weight: 600; }
    .callout { border: 1px solid var(--raya); border-left: 3px solid var(--celeste); background: var(--papel); padding: 8px 11px; margin: 10px 0; font-size: 12px; }
    .callout.warn { border-left-color: var(--alerta); }
    .shot { margin: 12px 0 14px 0; border: 1px solid var(--raya); background: var(--papel); }
    .shot-frame svg { display: block; width: 100%; height: auto; }
    .shot figcaption { padding: 6px 10px; font-size: 11px; color: var(--tenue); border-top: 1px solid var(--raya); background: var(--panel); }
    .see-also { margin-top: 16px; padding-top: 10px; border-top: 1px solid var(--raya); font-size: 12px; color: var(--tenue); }
    .xref { color: var(--ciruela); text-decoration: none; border-bottom: 1px solid var(--celeste); }
    .xref:hover { color: var(--tinta); }
    .topic-nav { margin-top: 18px; padding-top: 10px; border-top: 1px solid var(--suave); display: flex; justify-content: space-between; font-size: 12px; }
    .topic-nav a { color: var(--ciruela); text-decoration: none; }
    .topic-nav a:hover { text-decoration: underline; }
    @media (max-width: 720px) {
      .shell { flex-direction: column; }
      .sidebar { width: 100%; max-height: 220px; border-right: none; border-bottom: 1px solid var(--raya); }
      .content { padding: 14px; }
    }
    @media print {
      .toolbar, .sidebar, .topic-nav { display: none !important; }
      .topic { display: block !important; border: none; page-break-after: always; }
    }
  </style>
</head>
<body>
  <div class="app">
    <header class="toolbar">
      <div class="brand">Ayuda — Entorno de Diseño de Ligandos</div>
      <div class="tb-actions">
        <button class="btn" id="btnPrev" type="button">← Anterior</button>
        <button class="btn" id="btnNext" type="button">Siguiente →</button>
        <button class="btn primary" type="button" onclick="window.print()">Imprimir</button>
      </div>
    </header>
    <div class="shell">
      <aside class="sidebar">
        <div class="search-box">
          <input id="q" type="search" placeholder="Buscar tema o término..." aria-label="Buscar en el manual" />
        </div>
        <nav class="toc" id="toc">
          ${tocHtml}
        </nav>
      </aside>
      <main class="content" id="content">
        ${articlesHtml}
      </main>
    </div>
  </div>
  <script>
    (function () {
      var topics = Array.prototype.slice.call(document.querySelectorAll('.topic'));
      var links = Array.prototype.slice.call(document.querySelectorAll('.toc-link'));
      var order = topics.map(function (el) { return el.id; });
      var current = order[0];

      function show(id) {
        if (order.indexOf(id) === -1) id = order[0];
        current = id;
        topics.forEach(function (el) { el.classList.toggle('active', el.id === id); });
        links.forEach(function (a) { a.classList.toggle('active', a.getAttribute('data-topic') === id); });
        var c = document.getElementById('content');
        if (c) c.scrollTop = 0;
        if (history.replaceState) history.replaceState(null, '', '#' + id);
      }

      document.addEventListener('click', function (e) {
        var a = e.target.closest ? e.target.closest('[data-topic]') : null;
        if (a) {
          e.preventDefault();
          show(a.getAttribute('data-topic'));
        }
      });

      document.getElementById('btnPrev').addEventListener('click', function () {
        var i = order.indexOf(current);
        if (i > 0) show(order[i - 1]);
      });

      document.getElementById('btnNext').addEventListener('click', function () {
        var i = order.indexOf(current);
        if (i >= 0 && i < order.length - 1) show(order[i + 1]);
      });

      var q = document.getElementById('q');
      q.addEventListener('input', function () {
        var term = q.value.trim().toLowerCase();
        links.forEach(function (a) {
          var id = a.getAttribute('data-topic');
          var art = document.getElementById(id);
          var hay = !term || (art && (art.textContent.toLowerCase().indexOf(term) !== -1 || (art.getAttribute('data-keywords') || '').indexOf(term) !== -1));
          a.parentElement.style.display = hay ? '' : 'none';
        });
      });

      var hash = (location.hash || '').replace(/^#/, '');
      show(hash || order[0]);
    })();
  </script>
</body>
</html>
`;
}
