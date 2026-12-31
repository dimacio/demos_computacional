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
          ['Herramientas', 'Derecha', 'Botones de cálculo local (descriptores, clusters, contactos) y cuaderno.'],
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
    keywords: ['flujo', 'pasos', 'rapido', 'tutorial', 'empezar', 'tp'],
    summary: 'Secuencia directa para evaluar un ligando sin perderse.',
    blocks: [
      {
        type: 'steps',
        items: [
          'Subí tus archivos (.pdb, .pdbqt, .dlg o .smi) con el botón «Subir» o usá la campaña precargada.',
          'Hacé clic sobre un archivo .dlg para ver al instante su ΔG elegida, población, centro de caja y vista 3D.',
          'En el panel derecho corré «Leer resultados» → «Ver interacciones» → «Mapa de contactos».',
          'Corré «Comparar con el control nulo» para verificar si el sitio activo gana contra el fondo inespecífico.',
          'Pedile al chat (o usá «Proponer modificaciones») qué cambiar para acercarte al brazo 162–167.',
        ],
      },
      {
        type: 'note',
        text: 'No hace falta acordarse comandos. Podés apretar el botón a la derecha o pedirlo en castellano en el chat.',
      },
    ],
    seeAlso: ['que_es', 'leer_dlg', 'control_nulo'],
  },

  // ==========================================================
  // 2. ARCHIVOS Y FUENTES (SOURCES / RAG)
  // ==========================================================
  {
    id: 'panel_archivos',
    chapterId: 'archivos',
    chapterTitle: '2. Archivos y fuentes',
    title: 'Subir archivos y usar las casillas de contexto (RAG)',
    keywords: ['subir', 'archivos', 'sources', 'rag', 'checkbox', 'casilla', 'pdb', 'pubchem', 'contexto'],
    summary: 'Cada archivo se guarda byte a byte con su hash SHA-256 sin modificar saltos de línea.',
    blocks: [
      {
        type: 'table',
        headers: ['Extensión', 'Qué contiene', 'Qué abre al hacer clic'],
        rows: [
          ['.smi', 'Cadena SMILES del ligando', 'Estructura 2D y accesos a descriptores / 3D'],
          ['.mol / .sdf', 'Geometría 3D del ligando', 'Visor 3D (3Dmol.js) en sticks por elemento'],
          ['.pdb / .pdbqt', 'Receptor o ligando preparado', 'Visor 3D + auditoría de cargas en cabecera'],
          ['.dlg', 'Salida de AutoDock-GPU o Vina', 'Resumen de clusters, ΔG elegida, tabla y visor 3D'],
          ['.json', 'Cajas, descriptores, clusters, contactos', 'Tablas, matrices o cajas 3D según el tipo'],
          ['.html', 'Este manual de ayuda (CHM)', 'Visor de ayuda integrado + descarga offline'],
        ],
      },
      {
        type: 'steps',
        items: [
          'Usá «Subir» para cargar archivos desde tu computadora, o «PDB / PubChem» para bajar por código (ej. 6LU7).',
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
          ['Terracota', 'Rechaza', 'Contradicción entre nombre y contenido (ej. dice _null pero cae en sitio activo, o dice Gasteiger y trae Mulliken).'],
          ['Gris', 'No verificable acá', 'Falta un dato clave (ej. .dlg sin centro de caja) o es un cálculo externo (DM / MM-GBSA).'],
        ],
      },
      {
        type: 'warn',
        text: 'Nunca se confía en el nombre del archivo. Si el punto está en terracota, abrí la pestaña «Auditoría y linaje» antes de usar ese dato.',
      },
    ],
    seeAlso: ['control_nulo', 'trazabilidad'],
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
  // 3. LEER RESULTADOS (.DLG)
  // ==========================================================
  {
    id: 'leer_dlg',
    chapterId: 'dlg',
    chapterTitle: '3. Leer resultados (.dlg)',
    title: 'Formatos .dlg soportados (AutoDock-GPU y Vina)',
    keywords: ['dlg', 'autodock', 'gpu', 'vina', 'docked', 'rmsd table', 'grid center', 'poses'],
    summary: 'Detecta el formato automáticamente leyendo el contenido del archivo.',
    blocks: [
      {
        type: 'table',
        headers: ['Motor', 'Qué busca adentro del .dlg', 'Qué extrae'],
        rows: [
          ['AutoDock-GPU / AD4', 'DOCKED:, Estimated Free Energy of Binding, RMSD TABLE, Grid center', 'Las N corridas (ej. 100), clusters, centro de caja y coordenadas 3D'],
          ['AutoDock Vina', 'MODEL, VINA RESULT:, BOX_CENTER', 'Todas las poses, afinidades, RMSD y centro de caja'],
          ['Otro / corrupto', 'Ninguno de los anteriores', 'Devuelve «No verificable acá» en lugar de inventar poses'],
        ],
      },
      {
        type: 'note',
        text: 'El centro de caja se lee de la línea «Grid center» (AutoDock-GPU) o «BOX_CENTER» (Vina). Ese dato permite distinguir sitio activo vs. control nulo.',
      },
    ],
    seeAlso: ['regla_clusters', 'sin_poblacion', 'control_nulo'],
  },
  {
    id: 'regla_clusters',
    chapterId: 'dlg',
    chapterTitle: '3. Leer resultados (.dlg)',
    title: 'Agrupamiento (1,0 Å) y criterio de elección de pose',
    keywords: ['cluster', 'rmsd', '1.0', '2.0', 'poblacion', '10%', 'rank', 'elegida', 'comp05'],
    summary: 'Regla fija de Química Medicinal: corte 1,0 Å de RMSD y filtro mínimo de 10% de población.',
    blocks: [
      {
        type: 'screenshot',
        screenshotId: 'inspector_dlg_clusters',
        caption: 'Inspector de .dlg: arriba, caso con cluster ≥ 10% (comp05.dlg → #11); abajo, caso sin población suficiente (XT7 → #1 sin bajar).',
      },
      {
        type: 'steps',
        items: [
          'Si la RMSD TABLE del .dlg ya está agrupada a ≤ 1,0 Å, se usa tal cual viene.',
          'Si la RMSD TABLE vino con el corte por omisión de 2,0 Å (demasiado ancho), se reagrupa automáticamente a 1,0 Å sobre átomos pesados y se declara arriba de la tabla.',
          'Entre todos los clusters con población ≥ 10% de las corridas (ej. ≥ 10 de 100), se elige el de menor ΔG.',
          'Si querés ver la tabla sin reagrupar (2,0 Å), tildá la casilla «Usar RMSD TABLE original sin reagrupar» en la barra del .dlg.',
        ],
      },
      {
        type: 'note',
        text: 'Ejemplo real: si rank 1 tiene -6,68 kcal/mol pero sólo 4/100 corridas y rank 11 tiene -5,15 kcal/mol con 10/100, la pose elegida es rank 11 (-5,15 kcal/mol).',
      },
    ],
    seeAlso: ['sin_poblacion', 'leer_dlg'],
  },
  {
    id: 'sin_poblacion',
    chapterId: 'dlg',
    chapterTitle: '3. Leer resultados (.dlg)',
    title: 'Qué pasa cuando NINGÚN cluster llega al 10%',
    keywords: ['sin poblacion', 'insuficiente', '10%', 'rank 1', 'menor dg', 'fallback', 'disperso'],
    summary: 'Se elige igual el de menor ΔG de todos (rank 1) y se marca «sin población suficiente».',
    blocks: [
      {
        type: 'bullets',
        items: [
          'Si ningún cluster alcanza el 10% de las corridas, el programa NO baja por la lista buscando un cluster peor con 2 o 3 corridas.',
          'Elige directamente el cluster de menor ΔG (rank 1) y muestra la alerta «Sin población suficiente» en terracota.',
          'Interpretación química: el docking no convergió en un modo dominante; tratá esa ΔG con cautela.',
        ],
      },
      {
        type: 'table',
        headers: ['Situación', 'Cluster elegido', 'Etiqueta'],
        rows: [
          ['Hay al menos un cluster ≥ 10%', 'Menor ΔG entre los ≥ 10%', 'Con población suficiente'],
          ['Ningún cluster llega al 10%', 'Menor ΔG total (rank 1)', 'Sin población suficiente'],
        ],
      },
    ],
    seeAlso: ['regla_clusters', 'leer_dlg'],
  },

  // ==========================================================
  // 4. CONTROL NULO Y AUDITORÍA
  // ==========================================================
  {
    id: 'control_nulo',
    chapterId: 'auditoria',
    chapterTitle: '4. Control nulo y auditoría',
    title: 'Cómo funciona la comparación contra el control nulo',
    keywords: ['control nulo', 'null', 'ddg', 'margen', 'caja', 'senuelo', 'comparar', 'veredicto'],
    summary: 'Comprueba si tu ligando realmente prefiere el sitio activo frente a una superficie control.',
    blocks: [
      {
        type: 'screenshot',
        screenshotId: 'control_nulo_auditoria',
        caption: 'Comparación contra control nulo: veredicto Acepta con ΔΔG y distancia entre cajas (arriba) vs. Rechaza ante un falso _null (abajo).',
      },
      {
        type: 'steps',
        items: [
          'Asegurate de tener dos archivos .dlg en el árbol: uno del sitio activo y otro del control nulo.',
          'Hacé clic en «Comparar con el control nulo» en el panel derecho.',
          'El programa lee el centro de caja dentro de cada .dlg, calcula la distancia entre cajas (Å) y el margen ΔΔG = ΔG(activo) − ΔG(nulo).',
        ],
      },
      {
        type: 'table',
        headers: ['Chequeo', 'Si falla pasa esto'],
        rows: [
          ['Discrepancia de caja (falso _null)', 'Veredicto RECHAZA. Frena la comparación.'],
          ['Falta Grid center en algún .dlg', 'Veredicto NO VERIFICABLE ACÁ.'],
          ['ΔΔG más negativo que el fondo', 'Muestra el margen real con citas a ambos .dlg.'],
        ],
      },
    ],
    seeAlso: ['ocho_interlocks', 'puntos_color', 'leer_dlg'],
  },
  {
    id: 'ocho_interlocks',
    chapterId: 'auditoria',
    chapterTitle: '4. Control nulo y auditoría',
    title: 'Los nueve interlocks y la vista «Selección para MD»',
    keywords: ['interlock', 'seleccion md', 'md', 'protonacion', 'ph', 'sitio catalitico', 'control positivo', 'redocking', 'spearman', 'le', 'caja nula', 'replicas', 'asimetria', 'interpenetra', 'no fisica', '2.2'],
    summary: 'Nueve controles automáticos antes de enviar compuestos a dinámica molecular, más exportación con hashes SHA-256.',
    blocks: [
      {
        type: 'table',
        headers: ['#', 'Interlock', 'Criterio que frena'],
        rows: [
          ['I1', 'Protonación', 'Grupo ionizable (pKa 6–10) y q_total = Σ q_i ≈ 0 sin declarar → «protonación no declarada».'],
          ['I2', 'Etiqueta vs. contenido', 'Cargas o centro de caja internos contradicen el nombre del archivo → «Rechaza».'],
          ['I3', 'Sitio catalítico', 'Distancia d = ‖c − r‖ entre centro de caja y residuo catalítico > 15 Å → «la caja no cubre el sitio catalítico».'],
          ['I4', 'Control positivo', 'Kᵢ = exp(ΔG/RT) difiere > 2 órdenes de magnitud (> 100×) contra IC50/Ki → «ΔG incoherente con la actividad conocida».'],
          ['I5', 'Criterio de pose', 'Clusters a 1,0 Å, filtro ≥ 10%; si ninguno llega, elige menor ΔG global marcado «sin población suficiente».'],
          ['I6', 'Sesgo de tamaño', 'Spearman ρ(ΔG, HA) con |ρ| > 0,5 → «el ranking está dominado por el tamaño; ordenar por LE» (LE = ΔG / HA).'],
          ['I7', 'Control de sitio nulo', 'Sin .dlg nulo → «sin control de sitio». Si ningún cluster del nulo llega al 10% → «control nulo no evaluable: el docking no converge ahí».'],
          ['I8', 'Réplicas', 'Exige n, estadístico y longitud (ns); bloquea cita sin ellos, alerta n = 1 y asimetría > 20%.'],
          ['I9', 'Distancias físicas', 'Cualquier distancia no enlazada < 2,2 Å en interacciones o poses → «pose no física: interpenetra el receptor».'],
        ],
      },
      {
        type: 'note',
        text: 'En la pestaña superior «Selección MD» ves los 9 campos juntos (Ligando, ΔG, %, HA, LE, ΔG nulo, Δ, Protonación y Veredicto) y podés exportar el informe con todos los controles y hashes SHA-256 en .md o .json. Si falta un dato para evaluar un control, el veredicto es siempre «no evaluable», nunca «apto».',
      },
    ],
    seeAlso: ['control_nulo', 'regla_clusters', 'errores_comunes'],
  },

  // ==========================================================
  // 5. VISOR 3D (3DMOL.JS)
  // ==========================================================
  {
    id: 'visor_3d',
    chapterId: 'visor3d',
    chapterTitle: '5. Visor 3D (3Dmol.js)',
    title: 'Controles, estilos y atajos del visor molecular',
    keywords: ['3d', '3dmol', 'visor', 'cartoon', 'stick', 'agua', 'hoh', 'superficie', 'etiquetas', 'camara', 'raton'],
    summary: 'Visor molecular nativo con 3Dmol.js sobre archivos PDB, PDBQT y MOL reales.',
    blocks: [
      {
        type: 'screenshot',
        screenshotId: 'visor_3dmol',
        caption: 'Visor 3Dmol.js: receptor en cartoon gris claro, ligando en sticks CPK, etiquetas sólo en residuos en contacto y agua oculta por omisión.',
      },
      {
        type: 'table',
        headers: ['Elemento', 'Representación por omisión'],
        rows: [
          ['Receptor (proteína)', 'Cartoon gris claro, opacidad completa'],
          ['Brazo 162–167', 'Cartoon destacado en terracota (opcional)'],
          ['Residuos del sitio activo', 'Sticks finos secundarios (≤ 5 Å del ligando o en contacto)'],
          ['Ligando', 'Sticks gruesos coloreados por elemento (CPK)'],
          ['Agua (HOH)', 'Oculta por omisión (tildá «Agua» para verla)'],
          ['Etiquetas', 'Sólo sobre los residuos que hacen contacto con el ligando'],
        ],
      },
      {
        type: 'bullets',
        items: [
          'Rotar: arrastrá con botón izquierdo. Zoom: ruedita del mouse. Mover (pan): botón derecho o Ctrl + arrastre.',
          'Botones de foco abajo: «Sitio activo», «Brazo 162–167», «Ver cajas» y botón de reinicio.',
          'Casillas de capas: Receptor, Superficie, Brazo 162–167, Interacciones, Cajas, Agua, Superponer poses y Etiquetas.',
        ],
      },
    ],
    seeAlso: ['herramientas_calculo', 'flujo_5_pasos'],
  },

  // ==========================================================
  // 6. HERRAMIENTAS DE CÁLCULO Y DISEÑO
  // ==========================================================
  {
    id: 'herramientas_calculo',
    chapterId: 'herramientas',
    chapterTitle: '6. Herramientas y diseño',
    title: 'Qué hace cada botón del panel derecho',
    keywords: ['herramientas', 'smiles', 'descriptores', 'lipinski', 'minimizar', 'electronica', 'pdbqt', 'interacciones', 'contactos', 'modificaciones'],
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
          ['Preparar para docking', '.smi / .mol', '.pdbqt con cargas declaradas y torsiones'],
          ['Dockear (deshabilitada, #16)', 'Ligando + receptor + caja', 'No se ofrece: el motor no es AutoDock Vina. Los .dlg ya existentes se siguen leyendo'],
          ['Leer resultados', '.dlg', 'Clusters a 1,0 Å y pose elegida'],
          ['Ver interacciones', '.dlg + receptor', 'Puentes H, hidrofóbicos, π–π, halógenos, salinos'],
          ['Mapa de contactos', '.dlg + receptor', 'Matriz átomo × residuo y distancia al brazo 162–167'],
          ['Proponer modificaciones', 'Ligando + contactos + pose', '3 análogos con SMILES, ganancia esperada y riesgo'],
        ],
      },
      {
        type: 'note',
        text: 'Dinámica molecular (DM) y MM-GBSA no corren en el navegador: generan un paquete externo con SHA-256 marcado «No verificable acá» hasta que importes el resultado.',
      },
    ],
    seeAlso: ['flujo_5_pasos', 'visor_3d'],
  },
  {
    id: 'manual_rag',
    chapterId: 'herramientas',
    chapterTitle: '6. Herramientas y diseño',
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
  // 7. PROBLEMAS FRECUENTES
  // ==========================================================
  {
    id: 'errores_comunes',
    chapterId: 'problemas',
    chapterTitle: '7. Problemas frecuentes',
    title: 'Solución rápida a problemas comunes',
    keywords: ['error', 'problema', 'no aparece', 'cero poses', 'no lee', 'chat', 'agua', 'cartoon', 'solucion'],
    summary: 'Qué mirar primero cuando algo no da lo esperado.',
    blocks: [
      {
        type: 'table',
        headers: ['Síntoma', 'Causa más común', 'Solución'],
        rows: [
          ['La IA dice que no ve mi archivo', 'La casilla izquierda está destildada', 'Tildá el archivo en el panel Archivos y preguntá de nuevo.'],
          ['El .dlg marca «Sin población suficiente»', 'Ningún cluster llegó al 10% a 1,0 Å', 'Es normal en dockings dispersos: el programa usa rank 1 (menor ΔG) y te avisa.'],
          ['Un archivo aparece con punto terracota', 'Nombre y contenido se contradicen', 'Abrí «Auditoría y linaje»: revisá cargas (Gasteiger/Mulliken) o centro de caja.'],
          ['No veo el ligando en el visor 3D', 'Cámara alejada o receptor sin poses', 'Hacé clic en «Sitio activo» abajo del visor 3D.'],
          ['Quiero empezar de cero el TP', 'Campaña modificada en el navegador', 'Botón «Campañas» arriba a la derecha → restaurar campaña TP.'],
        ],
      },
    ],
    seeAlso: ['puntos_color', 'sin_poblacion', 'visor_3d'],
  },

  // ==========================================================
  // 8. GLOSARIO MÍNIMO
  // ==========================================================
  {
    id: 'glosario',
    chapterId: 'glosario',
    chapterTitle: '8. Glosario mínimo',
    title: 'Términos clave en una línea',
    keywords: ['glosario', 'definicion', 'dg', 'ddg', 'rmsd', 'smiles', 'tpsa', 'clogp', 'sha256', 'pdbqt'],
    summary: 'Referencia ultracorta de siglas y términos usados en la pantalla.',
    blocks: [
      {
        type: 'table',
        headers: ['Término', 'Qué significa acá'],
        rows: [
          ['ΔG (kcal/mol)', 'Energía libre estimada de unión. Más negativa = mejor afinidad predicha.'],
          ['ΔΔG', 'Diferencia ΔG(sitio activo) − ΔG(control nulo). Mide selectividad sobre el fondo.'],
          ['RMSD (Å)', 'Distancia media entre dos poses del ligando. Se agrupa a ≤ 1,0 Å.'],
          ['Población (%)', 'Fracción de corridas que caen en el mismo cluster. Umbral de confianza: ≥ 10%.'],
          ['Brazo 162–167', 'Hebra Met162–Leu167 del bolsillo catalítico usada como objetivo de diseño en el TP.'],
          ['SMILES', 'Fórmula química en una línea de texto (ej. c1ccccc1 = benceno).'],
          ['cLogP / TPSA', 'Lipofilia calculada y área superficial polar topológica (Å²).'],
          ['SHA-256', 'Huella digital del archivo: cambia si se altera aunque sea un solo byte.'],
        ],
      },
    ],
    seeAlso: ['regla_clusters', 'control_nulo', 'trazabilidad'],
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
