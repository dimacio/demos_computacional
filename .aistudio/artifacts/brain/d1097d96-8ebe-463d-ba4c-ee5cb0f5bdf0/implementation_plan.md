# Entorno de Diseño de Ligandos

Un espacio de trabajo científico en una sola pestaña que unifica el árbol de archivos con procedencia verificable, una conversación coordinada por IA que cita cada cifra hasta su archivo de origen y un catálogo completo de herramientas de química medicinal y cuaderno con prompts editables antes de ejecutarse.

---

## Decisiones confirmadas y alcance

> [!IMPORTANT]
> Las siguientes decisiones fueron confirmadas en la etapa de aclaración y rigen el diseño y alcance de esta implementación. Todas las reglas estructurales de la especificación v2 (trazabilidad obligatoria, detección de origen por contenido, tres veredictos, almacenamiento byte a byte y prompts editables) se preservan íntegramente.

- **Identidad**: **Entorno de Diseño de Ligandos** (sobrio, académico, orientado a la Cátedra de Química Medicinal, FFyB-UBA).
- **Estética visual**: **Modo oscuro técnico estilo Maestro y PyMOL**, calibrado para sesiones prolongadas de inspección molecular, tablas numéricas tabulares y visor 3D de alto contraste.
- **Estado inicial**: **Campaña precargada completa del Trabajo Práctico** (receptor con bolsillo catalítico y brazo 162–167, ligando de partida, caja del sitio activo, caja de control nulo, resultados de docking y control nulo, más la opción de crear campañas vacías, subir archivos propios o descargar desde RCSB PDB y PubChem).
- **«Proponer modificaciones»**: **Incluida desde esta versión**, conectada directamente a la pose elegida, las interacciones detectadas y el mapa de contactos ligando × residuo, devolviendo análogos con justificación estructural listos para ingresar al árbol y correr el flujo completo.
- **Fuera de ejecución local (orquestación explícita)**: Dinámica molecular y MM-GBSA no fingen correr en el navegador; aparecen en el catálogo como tareas de orquestación externa (generan archivo de configuración/encargo e importan resultados externos preservando su hash SHA-256 y procedencia).

---

## 1. Visión general y concepto central

- **Qué hace**: Reúne en una sola pestaña las seis etapas dispersas del diseño de ligandos (dibujo 2D/SMILES, geometría 3D y minimización, descriptores fisicoquímicos y energías electrónicas, preparación PDBQT, docking y análisis de clusters, visualización 3D de sitio/cajas/interacciones, mapa de contactos, comparación con control nulo y propuesta de modificaciones) junto con herramientas de cuaderno científico (resumen, informe, guía de estudio, línea de tiempo, mapa mental y preguntas frecuentes).
- **Público objetivo**: Docentes, investigadores y estudiantes de Química Medicinal (FFyB-UBA y grupos académicos sin presupuesto para licencias comerciales como Schrödinger Maestro) que necesitan completar un trabajo práctico de punta a punta desde un enlace, sin instalaciones y retomando campañas semanas después sin perder trazabilidad.
- **Valor diferencial**:
  1. **Un único árbol de archivos**: lo subido, lo descargado de bases públicas y lo generado por cualquier herramienta conviven en el mismo nivel y se seleccionan explícitamente con casillas como fuentes del chat.
  2. **Cero números de memoria**: cada valor numérico en interfaz o chat se construye con procedencia completa (`valor`, `expresión`, `archivo`, `hash SHA-256` y línea) y pasa la prueba del clic. Si la IA introduce una cifra sin respaldo en archivo o herramienta, se marca explícitamente como **Conjetura**.
  3. **Auditoría por contenido, no por nombre**: el sistema inspecciona encabezados, centros de caja y tipos de carga dentro de los bytes del archivo; si el nombre contradice el contenido (por ejemplo, un archivo etiquetado `_null` cuya caja coincide con el sitio activo, o uno etiquetado `gasteiger` con cargas Mulliken), emite un veredicto de **Discrepancia / Rechaza** y detiene la comparación inválida.

---

## 2. Experiencia de usuario y diseño visual

### Recorrido principal del usuario (de punta a punta en una pestaña)

1. **Apertura y continuidad de campaña**: Al abrir la aplicación se carga la campaña precargada del Trabajo Práctico (persistida localmente en IndexedDB para retomarse intacta tres semanas después, con opción de cambiar, crear, exportar o importar campañas en formato paquete con todos sus bytes originales).
2. **Selección explícita de fuentes (Panel izquierdo — Archivos)**: El usuario ve todos los archivos en un árbol plano/agrupable por etapa (moléculas, receptores, cajas, dockings, análisis, informes), con nombre, tipo, fecha, procedencia (subido, URL descargada o herramienta + archivo padre), hash abreviado y estado de verificación. Marca con casillas exactamente qué archivos entran al contexto de la conversación. Hacer clic en cualquier archivo abre su **Inspector integrado** en el espacio central (vista 2D SVG, visor 3D WebGL interactivo, tabla de clusters, matriz de contactos, informe Markdown o vista de texto línea por línea con salto directo desde citas).
3. **Coordinación científica (Panel central — Chat e Inspector)**:
   - Permite alternar limpiamente o dividir entre el **Chat coordinador** y el **Inspector de archivo / Visor 3D** sin perder el hilo.
   - Al preguntar (por ejemplo, *«¿Cuál es el clogP del ligando?»* o *«¿Qué le falta a esta molécula para llegar al brazo 162–167?»*), la IA inspecciona únicamente las fuentes marcadas, invoca las herramientas necesarias si falta un cálculo, y devuelve respuestas donde cada número es un enlace interactivo (`−8.24 kcal/mol`) que abre el archivo exacto en la línea o pose correspondiente.
   - Muestra veredictos explícitos con texto y símbolo (nunca solo color): **Acepta**, **Rechaza** o **No verificable acá**.
4. **Catálogo de herramientas con prompt editable (Panel derecho — Herramientas)**:
   - Dividido mediante un selector limpio entre **Química computacional** y **Cuaderno** (sin resumen en audio).
   - Al hacer clic en cualquier herramienta, se abre un **encargo previo editable** donde el usuario ve y puede modificar el prompt del agente, los parámetros clave (p. ej. archivo ligando, receptor, caja, SMILES o tamaño de grilla) y el archivo de salida esperado antes de ejecutar.
   - Al completarse, el artefacto resultante cae inmediatamente en el árbol izquierdo con su hash SHA-256 calculado sobre los bytes exactos y queda seleccionable para la siguiente pregunta.

### Identidad visual y sistema de diseño

- **Dirección estética**: Estación de trabajo científica oscura de precisión inspirada en Maestro, PyMOL e instrumentación de laboratorio. Sin gradientes decorativos, sin tarjetas anidadas dentro de tarjetas, sin cápsulas/pills para metadatos estáticos y sin puntos pulsantes decorativos.
- **Paleta y distribución 60-30-10 (tokens Tailwind)**:
  - **60% Lienzo dominante oscuro**: `--background: #07090E` (obsidiana profunda para el área central y el escenario 3D).
  - **30% Superficies estructurales**: `--surface: #0E131D`, `--surface-elevated: #141B29`, bordes finos de 1px `--border: #1E293B` y texto principal de alto contraste `--foreground: #E6EDF6` con texto secundario `--muted: #8B9BB4`.
  - **10% Acento calibrado**: Cian técnico `--primary: #06B6D4` para acciones primarias, enlaces de citas verificables y selección activa; ámbar de telemetría `--accent: #F59E0B` para advertencias de conjetura, cajas de control nulo y resaltado del brazo 162–167; estados semánticos siempre acompañados de etiqueta textual (`Acepta` en esmeralda `#10B981`, `Rechaza` en carmesí `#F43F5E`, `No verificable acá` en ámbar `#F59E0B`).
- **Tipografía y rigor numérico (regla 2+1)**:
  - **Interfaz y encabezados**: `IBM Plex Sans` (pesos 400 y 600, compensación óptica sutil en modo oscuro, títulos en caso oración natural sin prefijos técnicos ni mayúsculas gritadas).
  - **Cifras, coordenadas, SMILES, hashes y tablas**: `JetBrains Mono` con `tabular-nums` obligatorio para alineación vertical exacta y separación visual entre valor numérico y unidad (`kcal/mol`, `Å`, `Da`, `Å²`, `eV`, `D`).
- **Barra superior estricta de 3 zonas**:
  - Izquierda: marca en una sola línea (`Entorno de Diseño de Ligandos`).
  - Centro: navegación de campaña y vista (`Campaña`, `Visor 3D`, `Auditoría`, `Cargar datos`).
  - Derecha: acción primaria única (`Importar / Nueva campaña`).
- **Visor 3D Molecular (Three.js / WebGL)**:
  - Representación PBR limpia con `RoomEnvironment`, detección automática de software WebGL (`isSoftwareGl`), renderizado bajo demanda (`requestRender`) y controles de órbita suaves.
  - Muestra el receptor (esqueleto/cinta y residuos clave del bolsillo con etiquetas, destacando el brazo 162–167), ligandos superpuestos en ball-and-stick con colores CPK, líneas de interacción codificadas por geometría (puentes de H, hidrofóbicos, π–π, halógenos, salinos) y cajas de docking en malla wireframe (sitio activo en cian, control nulo en ámbar).
  - Controles del visor consolidados en una barra inferior colapsable para no obstruir la escena 3D.

### Retroalimentación interactiva y estados

- **Prueba del clic**: Cada cifra con procedencia muestra un subrayado técnico sutil; al pasar el cursor revela archivo + hash abreviado + expresión, y al hacer clic abre el archivo de origen y resalta la línea exacta.
- **Estados vacíos y de error**: Si el usuario desmarca todas las fuentes, el chat informa claramente que no hay contexto seleccionado (no adivina). Si ocurre un error en la API de IA o una descarga PDB/PubChem, se muestra la causa exacta sin fabricar resultados simulados.
- **Transiciones**: Micro-interacciones en ≤ 200 ms solo sobre propiedades de composición (`transform`, `opacity`).

---

## 3. Decisiones clave de producto y compromisos

- **Decisión 1: Motor de química determinista 100% en el navegador + IA coordinadora vía servidor proxy**
  - *Enfoque elegido*: Todos los cálculos fisicoquímicos y geométricos (parseo SMILES y representación 2D, descriptores validados, generación 3D y minimización de campo de fuerzas, energías electrónicas HOMO/LUMO/gap/dipolo, asignación de cargas Gasteiger y formato PDBQT, motor de docking y clustering por RMSD, detección geométrica de interacciones, matriz ligando × residuo y comparación contra control nulo) se ejecutan localmente en el navegador sin enviar archivos químicos privados a servidores de cálculo externos. Las llamadas a Gemini (`gemini-helium` mediante Interactions API con function calling) pasan por rutas seguras `/api/*` del servidor Express para proteger `GEMINI_API_KEY`.
  - *Por qué*: Cumple los puntos 2 y 3 del argumento de venta (sin instalación, ejecución local en el navegador) y garantiza respuestas instantáneas, reproducibles y deterministas para todos los números químicos, evitando cualquier alucinación numérica del modelo de lenguaje.
  - *Alternativas consideradas*: Depender exclusivamente de binarios WASM externos de 40 MB por CDN (frágil ante bloqueos de red y tiempos de espera) o delegar cálculos numéricos al LLM (viola la regla central de §3.2). Se configuran además cabeceras COOP/COEP (`same-origin` / `credentialless`) para habilitar `SharedArrayBuffer` y permitir enchufar binarios Vina WASM nativos sin romper la arquitectura.

- **Decisión 2: Procedencia obligatoria a nivel de tipo de dato y almacenamiento byte a byte**
  - *Enfoque elegido*: Cada archivo en el árbol se guarda como `Uint8Array` exacto en IndexedDB sin normalizar saltos de línea (`\r\n` vs `\n`), acompañado de su SHA-256 real calculado vía Web Crypto API y su grafo de linaje (`originType`, `sourceUrl`, `toolId`, `parentFileIds`, `promptUsed`). Los resultados numéricos se emiten únicamente a través de un constructor estricto de `ProvenanceNumber` que exige `{ value, unit, expression, fileId, sha256, lineNumber }`.
  - *Por qué*: Permite pasar la prueba del clic en el 100% de las cifras, auditar discrepancias por contenido interno y retomar una campaña exactamente igual tres semanas después.

- **Decisión 3: Verificador de integridad por contenido y veredictos triestado**
  - *Enfoque elegido*: Al cargar o analizar un archivo `.pdbqt` o `.dlg`, un auditor de contenido extrae el método real de cargas declarado en el cuerpo y el centro real de la grilla (`center_x/y/z`), comparándolos contra la etiqueta del archivo y contra la caja activa/nula. Toda verificación produce exactamente uno de tres veredictos: **Acepta**, **Rechaza** (p. ej. discrepancia nombre vs. contenido o margen nulo insuficiente) o **No verificable acá** (p. ej. archivo externo sin coordenadas de caja o cálculo fuera de navegador como DM/MM-GBSA).
  - *Por qué*: Previene errores silenciosos de etiquetado (como confundir Mulliken con Gasteiger o un falso control nulo) y nunca equipara «no se pudo verificar» con «aprobado».

- **Decisión 4: Prompts editables en todas las herramientas (Química + Cuaderno + Proponer modificaciones)**
  - *Enfoque elegido*: Ninguna herramienta ejecuta a ciegas; cada botón abre un panel de encargo con el prompt completo de la tarea (editable por el usuario), los archivos fuente que consumirá y los parámetros de cálculo. El prompt editado queda registrado en la procedencia del archivo resultante.
  - *Por qué*: Convierte el panel derecho en un catálogo transparente de agentes delegables en lugar de formularios opacos, alineado con la enseñanza universitaria en la cátedra.

---

## 4. Arquitectura técnica y estrategia de datos *(Referencia técnica)*

### Diagrama de arquitectura del sistema

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                   NAVEGADOR (Aplicación SPA React + Vite)                   │
│                                                                             │
│  ┌───────────────────┐  ┌──────────────────────────┐  ┌──────────────────┐  │
│  │  PANEL IZQUIERDO  │  │      PANEL CENTRAL       │  │  PANEL DERECHO   │  │
│  │  Árbol unificado  │  │  Chat IA  │  Inspector   │  │   Herramientas   │  │
│  │                   │  │  + Citas  │  2D / 3D /   │  │  Química (14) +  │  │
│  │  · Casillas ctx   │  │  clicables│  Matriz /    │  │  Cuaderno (6) +  │  │
│  │  · Hash SHA-256   │  │  + Vered. │  Texto+Línea │  │  Prompt editable │  │
│  │  · Auditoría      │  │  (3 est.) │  (Three.js)  │  │  antes de lanzar │  │
│  └─────────┬─────────┘  └─────┬──────────────┬─────┘  └────────┬─────────┘  │
│            │                  │              │                 │            │
│            ▼                  ▼              ▼                 ▼            │
│  ┌───────────────────────────────────────────────────────────────────────┐  │
│  │       ESTADO DE CAMPAÑA + MOTOR DE PROCEDENCIA Y AUDITORÍA            │  │
│  │  · Almacén byte a byte en IndexedDB (sin normalizar fin de línea)     │  │
│  │  · Registro de números verificados (valor + expr + archivo + SHA-256) │  │
│  │  · Validador contenido vs. nombre (cargas, centro de caja, veredicto) │  │
│  └──────────────────┬───────────────────────────────────┬────────────────┘  │
│                     │                                   │                   │
│                     ▼                                   ▼                   │
│  ┌──────────────────────────────────────┐  ┌─────────────────────────────┐  │
│  │   MOTOR DE QUÍMICA LOCAL (Browser)   │  │   CLIENTE HTTP (/api/*)     │  │
│  │  · SMILES / 2D SVG / Descriptores    │  │  · Chat con contexto        │  │
│  │  · 3D MMFF / Minimiz. / Electrónica  │  │  · Agentes de cuaderno      │  │
│  │  · PDBQT / Docking / Clusters        │  │  · Proponer modificaciones  │  │
│  │  · Interacciones / Matriz / Nulo     │  │  · Proxy RCSB PDB / PubChem │  │
│  └──────────────────────────────────────┘  └──────────────┬──────────────┘  │
└───────────────────────────────────────────────────────────┼─────────────────┘
                                                            │ HTTPS / JSON
┌───────────────────────────────────────────────────────────▼─────────────────┐
│                     SERVIDOR EXPRESS (Node / TypeScript)                    │
│  · Cabeceras COOP/COEP para aislamiento de origen cruzado                   │
│  · Rutas /api/chat y /api/agent → @google/genai (Interactions API)          │
│    con modelo gemini-helium + declaraciones de function calling             │
│  · Rutas /api/fetch-pdb y /api/fetch-pubchem para descarga con URL trazada  │
└─────────────────────────────────────────────────────────────────────────────┘
```

### Modelo de datos y estado

- **Campaign**: Identificador único, título, descripción, fecha de creación y última modificación, historial de mensajes de chat, lista de archivos y configuración de campaña activa (persistida automáticamente en IndexedDB y exportable/importable como paquete JSON con bytes en Base64 para preservación exacta).
- **WorkspaceFile**:
  - `id`, `name`, `kind` (`smiles`, `mol2d`, `mol3d`, `pdb`, `pdbqt`, `box`, `dlg`, `descriptors`, `electronic`, `interactions`, `contact_map`, `null_comparison`, `analog_proposal`, `notebook_doc`, `external_job`, `raw`).
  - `bytes: Uint8Array` (contenido exacto sin alterar) y `sha256: string` (hash criptográfico real).
  - `createdAt`, `origin` (`uploaded` | `downloaded` | `generated`), `sourceUrl?`, `toolId?`, `parentFileIds: string[]`, `promptUsed?`.
  - `audit`: `{ verdict: 'acepta' | 'rechaza' | 'no_verificable', detectedMethod?: string, detectedBoxCenter?: [number, number, number], findings: string[] }`.
  - `selectedForContext: boolean` (controlado explícitamente por el usuario con casillas).
- **ProvenanceCitation**: `{ valueDisplay, numericValue?, unit?, expression, fileId, fileName, sha256, lineNumber, verdict, isConjecture? }`.
- **ChatMessage**: `id`, `role`, `content`, `createdAt`, `contextFileIds` (foto exacta de qué archivos se usaron), `citations: ProvenanceCitation[]`, `toolInvocations`, `verdictSummary?`.

### Mapeo interactivo de componentes y estado

- **Árbol de archivos (Izquierda)**:
  - Casillas individuales + «Seleccionar todos / Ninguno» → actualizan `selectedForContext` sin reordenar el árbol.
  - Botones de ingreso: **Subir archivo** (lector binario `ArrayBuffer` byte a byte) y **Descargar de base pública** (modal para PDB ID de RCSB o nombre/CID de PubChem que registra la URL oficial en la procedencia).
  - Clic en fila → abre el archivo en el Inspector central y destaca su linaje (archivos padre e hijos).
  - Indicador de auditoría en texto explícito (`Acepta`, `Rechaza`, `No verificable acá`) → clic abre el detalle de discrepancia contenido vs. nombre.
- **Chat coordinador e Inspector (Centro)**:
  - Barra de pestañas integradas: **Chat**, **Inspector del archivo activo** (renderiza dinámicamente editor/visor 2D SMILES, visor 3D WebGL, tabla de descriptores, energías HOMO/LUMO, tabla de clusters del `.dlg`, matriz interactiva de contactos ligando × residuo, tabla de comparación con control nulo, tarjetas de análogos propuestos o visor de texto crudo con números de línea), y **Vista dividida** (Chat + Inspector simultáneos en pantallas anchas).
  - Enlaces de cita dentro de mensajes y tablas → al hacer clic activan el archivo objetivo en el Inspector, cambian a la pestaña de texto o 3D según corresponda y hacen scroll suave a la línea exacta resaltada.
  - Envío de mensaje → valida que haya contexto o intención de herramienta, envía únicamente metadatos/extractos de los archivos con casilla marcada a `/api/chat`; si el modelo emite una llamada a función (p. ej. `run_descriptors`, `run_docking`, `run_contact_map`, `propose_modifications`), el cliente ejecuta localmente el motor químico, guarda el archivo generado en el árbol izquierdo, calcula su hash y continúa el turno devolviendo cifras 100% respaldadas.
- **Catálogo de herramientas y Modal de Encargo Editable (Derecha)**:
  - **Química computacional (14 herramientas activas + 2 de orquestación externa)**:
    1. *Dibujar / pegar SMILES* (constructor 2D interactivo con plantillas de fragmentos medicinales + editor SMILES en vivo y SVG).
    2. *Geometría 3D* (generación de confórmero 3D y archivo SDF/MOL).
    3. *Minimizar* (optimización geométrica de energía con ΔE trazado).
    4. *Energías electrónicas* (HOMO, LUMO, gap y momento dipolar).
    5. *Descriptores* (MW, cLogP, TPSA, refractividad molar, HBD, HBA, enlaces rotables y regla de Lipinski).
    6. *Preparar para docking* (conversión a PDBQT con cargas parciales declaradas en el encabezado y árbol de torsiones).
    7. *Dockear* (búsqueda de poses dentro de la caja seleccionada con función de puntuación tipo Vina y salida `.dlg` completa línea por línea).
    8. *Leer resultados* (clustering por RMSD, población de clusters, energía media/mínima y selección de pose).
    9. *Ver interacciones* (detección geométrica de puentes de H, contactos hidrofóbicos, π–π, enlaces de halógeno y puentes salinos con distancias en Å).
    10. *Mapa de contactos* (matriz interactiva átomo/fragmento del ligando × residuo del receptor).
    11. *Ver el sitio* (abre el visor 3D WebGL con receptor, brazo 162–167 y ligandos superpuestos).
    12. *Ver las cajas* (superpone caja del sitio activo y caja de control nulo en 3D con dimensiones y centros exactos).
    13. *Comparar con el control nulo* (audita ambos `.dlg` por contenido de caja, calcula ΔΔG y emite veredicto triestado).
    14. *Proponer modificaciones* (cruza pose + interacciones + mapa de contactos + IA para proponer análogos estructurales concretos con SMILES válido, contacto buscado, residuo objetivo, riesgo de pérdida y botón «Incorporar al árbol y evaluar»).
    15. *Dinámica molecular (externo)* y *MM-GBSA (externo)* (generan paquete de encargo para clúster/Colab e importan resultados verificando hash, marcando el estado de ejecución local como `No verificable acá`).
  - **Cuaderno (6 herramientas, todas con prompt editable)**: *Resumen*, *Informe* (con citas clicables), *Guía de estudio* (preguntas y respuestas orientadas al trabajo práctico de cátedra), *Línea de tiempo* (cronología auditable de la campaña), *Mapa mental* (grafo interactivo SVG de conceptos/evidencias) y *Preguntas frecuentes*.

### Secuencias clave e integraciones

- **Flujo de ejecución con trazabilidad**: Usuario selecciona herramienta → edita prompt/parámetros en el encargo → motor local o `/api/agent` ejecuta la tarea → resultado se serializa a bytes exactos → se calcula SHA-256 → el auditor verifica contenido vs. nombre → se inserta en el árbol izquierdo (y se persiste en IndexedDB) → se abre en el Inspector o se enlaza en el Chat.
- **Integración Gemini (`@google/genai`)**: Instanciación exclusiva en servidor (`server.ts`) con `ai.interactions.create`, modelo `gemini-helium`, `store: false` y `tools` de function calling para invocar cálculos locales y responder estrictamente sobre las fuentes seleccionadas, con manejo explícito de errores HTTP propagados a la interfaz.
