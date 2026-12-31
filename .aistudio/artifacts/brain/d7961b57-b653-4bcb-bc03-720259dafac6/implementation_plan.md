# Plan de correcciones y simplificación — Entorno de Diseño de Ligandos

Tras repasar toda la conversación (especificación v2 de la Cátedra de Química Medicinal FFyB-UBA, decisiones confirmadas en la entrevista inicial y las dos correcciones críticas sobre lectura de archivos reales y densidad visual), este plan detalla los ajustes concretos para que el entorno trabaje con archivos reales de AutoDock-GPU y mantenga la trazabilidad disponible bajo demanda sin sobrecargar la interfaz.

---

## Decisiones confirmadas y criterios rectores

> [!IMPORTANT]
> Se mantienen intactas todas las reglas estructurales de la especificación v2 y las preferencias confirmadas: nombre **Entorno de Diseño de Ligandos**, estética **oscura técnica estilo Maestro y PyMOL**, **campaña precargada completa del TP** con control nulo y brazo 162–167, y **Proponer modificaciones** conectada al mapa de contactos y pose elegida. Se aplican además las dos correcciones pedidas sobre el estado actual.

- **Criterio de lectura de datos reales**: El entorno no puede funcionar solo con archivos `.dlg` sintetizados internamente en formato Vina. Debe leer salidas reales de **AutoDock-GPU** detectando el formato por su contenido y reportar **«No verificable acá»** con el motivo explícito si ningún formato es reconocido (nunca devolver 0 poses en silencio).
- **Criterio visual rector**: *La trazabilidad tiene que estar disponible, no exhibida. Se mira cuando se la busca.*
- **Nota sobre el estado actual de motores**: La detección de formato `.dlg` por contenido y el parser dual (**AutoDock-GPU + Vina**) ya quedaron incorporados en la capa de lógica química y auditoría; resta conectar su visualización y bloqueo explícito en el inspector/herramientas junto con la simplificación completa de la interfaz de tres columnas.

---

## 1. Visión general de las correcciones

### Corrección 1: Lector dual de `.dlg` reales (AutoDock-GPU y Vina) + Veredicto triestado

- **Detección automática por contenido**:
  - **AutoDock-GPU / AutoDock 4**: Detecta líneas prefijadas con `DOCKED:` (`DOCKED: USER    Estimated Free Energy of Binding = ... kcal/mol`, `DOCKED: ATOM` / `DOCKED: HETATM`, `DOCKED: MODEL` / `Run =`) y la sección **`RMSD TABLE`** al final del archivo con columnas `Rank`, `Sub-Rank`, `Run`, `Binding Energy`, `Cluster RMSD` y `Reference RMSD`. También extrae el centro y tamaño de grilla desde `DPF> gridcenter`, `npts` y `spacing` (además de `BOX_CENTER` o `center_x/y/z`).
  - **AutoDock Vina**: Mantiene soporte para bloques `MODEL` / `VINA RESULT:` / `ATOM` / `ENDMDL` y agrupamiento por RMSD.
  - **Formato no reconocido o 0 poses extraídas**: El parser y el auditor de contenido devuelven explícitamente el estado **`no_verificable`** con el motivo detallado (p. ej. falta de bloques `DOCKED:` o `MODEL / VINA RESULT:`). El inspector de `.dlg`, *Leer resultados*, *Ver interacciones*, *Mapa de contactos* y *Comparar con el control nulo* mostrarán el aviso **«No verificable acá»** y el motivo en lugar de presentar tablas vacías o ceros silenciosos.

### Corrección 2: Simplificación visual estilo NotebookLM (3 columnas limpias)

1. **Una sola columna en el centro**:
   - Se elimina la vista dividida permanente (`Chat | Inspector`) que convertía la pantalla en cuatro columnas.
   - Por defecto, el centro muestra exclusivamente el **Chat coordinador** a ancho completo.
   - Al hacer clic en cualquier archivo del panel izquierdo o en cualquier cita numérica del chat, el **Inspector del archivo** se abre cubriendo la columna central con un botón claro **`← Volver al chat`** en su cabecera.
2. **Lista izquierda minimalista (solo nombre, tipo y punto de estado)**:
   - Cada fila muestra únicamente la casilla de selección para contexto, el **nombre del archivo**, su **tipo** (p. ej. `Docking DLG`, `SMILES`, `Receptor PDB`) y un **único punto de color estático** para el estado de auditoría (esmeralda = acepta, rojo = rechaza, ámbar = no verificable acá).
   - El hash SHA-256, el origen completo (URL o herramienta/prompt), la hora de ingreso y los hallazgos detallados de auditoría dejan de mostrarse en la fila y pasan a verse al abrir el archivo en el Inspector.
3. **Panel derecho de herramientas minimalista**:
   - Cada fila del catálogo (tanto en *Química* como en *Cuaderno*) muestra únicamente el **nombre de la herramienta** (con un indicador sutil de despliegue).
   - La descripción completa, los parámetros de entrada y el **prompt editable** aparecen únicamente cuando el usuario hace clic / despliega esa herramienta (en acordeón o panel de encargo antes de lanzar).
4. **Una sola barra de navegación arriba**:
   - Se elimina la segunda barra de navegación que competía sobre el chat (`Espacio / Chat / Dividido / Inspector`).
   - Queda una única barra superior limpia con la marca (*Entorno de Diseño de Ligandos*), navegación principal (*Espacio*, *Visor 3D*, *Auditoría*, *Cargar datos*) y el selector de *Campañas*.

---

## 2. Experiencia de usuario y flujo en 3 columnas

```
┌────────────────────────────────────────────────────────────────────────────┐
│ Entorno de Diseño de Ligandos     Espacio · Visor 3D · Auditoría · Cargar  [Campañas] │
├──────────────────┬───────────────────────────────────┬─────────────────────┤
│     ARCHIVOS     │        COLUMNA CENTRAL ÚNICA      │    HERRAMIENTAS     │
│                  │                                   │  [Química|Cuaderno] │
│ [Subir] [PDB/PC] │  Por defecto: CHAT COORDINADOR    │                     │
│                  │  (ancho completo, citas clicables)│  ▸ Dibujar SMILES   │
│ ☑ receptor.pdb ● │                                   │  ▸ Geometría 3D     │
│   Receptor PDB   │  ───────────────────────────────  │  ▸ Minimizar        │
│ ☑ ligando.smi  ● │  Al hacer clic en archivo o cita: │  ▸ Energ. electrón. │
│   SMILES         │  INSPECTOR DEL ARCHIVO            │  ▸ Descriptores     │
│ ☑ dock_act.dlg ● │  [← Volver al chat]               │  ▸ Preparar PDBQT   │
│   Docking DLG    │  · Vista científica (2D/3D/tabla) │  ▸ Dockear          │
│ ☐ err_gast.pdbqt●│  · Texto línea a línea            │  ▸ Leer resultados  │
│   PDBQT          │  · Trazabilidad (SHA-256, origen, │  ▸ Proponer modif.  │
│                  │    auditoría y hora)              │  ...                │
└──────────────────┴───────────────────────────────────┴─────────────────────┘
```

### Flujo de trazabilidad bajo demanda

- **En la fila del árbol**: solo ves si el archivo está incluido en contexto (casilla), su nombre, su tipo y un punto de color estático de estado (con descripción al pasar el cursor).
- **Al abrir el archivo o pulsar una cifra citada**: la columna central cambia al Inspector mostrando la vista científica (visor 3D WebGL, matriz de contactos, tabla de `RMSD TABLE` o estructura 2D), la pestaña de texto línea por línea resaltada en la línea exacta y la pestaña de auditoría con SHA-256 completo, bytes exactos, linaje y hora.
- **Al pulsar una herramienta**: se despliega su descripción y su prompt editable para revisar o modificar el encargo antes de correrlo. Si el usuario quiere correr el visor 3D global, lo abre desde el panel de herramientas o desde la barra superior única con regreso directo al chat.

---

## 3. Compromisos y decisiones de diseño

- **Acordeón / Encargo desplegable frente a lista expandida**:
  - *Enfoque elegido*: Lista limpia de un solo renglón por herramienta con despliegue al hacer clic (acordeón inline para herramientas rápidas o modal limpio con el prompt editable y selectores de entrada).
  - *Por qué*: Permite escanear las 16 herramientas químicas o las 6 de cuaderno sin ruido visual ni scroll interminable, manteniendo intacta la regla §3.3 de que todo prompt sea visible y editable antes de ejecutarse.
- **Punto de estado estático frente a metadatos inline**:
  - *Enfoque elegido*: Un punto estático de color semántico (`●` verde/rojo/ámbar, sin animación pulsante) junto al nombre en la fila del árbol, reservando la etiqueta textual completa (*Acepta* / *Rechaza* / *No verificable acá*) y el detalle de discrepancia para la cabecera y pestaña de auditoría del Inspector al abrir el archivo.
  - *Por qué*: Cumple el pedido explícito de reducir la densidad visual a nivel NotebookLM sin sacrificar la detección temprana de archivos con discrepancias (por ejemplo, cargas Mulliken en un archivo llamado `gasteiger` o un `.dlg` de formato desconocido).
- **Consistencia de datos reales en la campaña de ejemplo y archivos subidos**:
  - *Enfoque elegido*: El parser lee de forma nativa tanto archivos `.dlg` reales de **AutoDock-GPU** (`DOCKED: USER Estimated Free Energy of Binding = ...`, `DOCKED: ATOM`, `RMSD TABLE`, `DPF> gridcenter`) como salidas de **Vina**, y la auditoría + herramientas propagan el veredicto `no_verificable` con motivo explícito cuando falta formato o coordenadas de caja.
  - *Por qué*: Garantiza que un archivo real subido desde la cátedra funcione de punta a punta (poses, clusters poblacionales del `RMSD TABLE`, interacciones 3D, mapa de contactos y control nulo) sin depender de archivos sintéticos.

---

## 4. Arquitectura y plan de cambios *(Referencia técnica)*

```
┌────────────────────────────────────────────────────────────────────────────┐
│                        CAPA DE INTERFAZ (3 COLUMNAS)                       │
│  [Barra única superior] → Campañas | Navegación (Espacio / 3D / Auditoría) │
│                                                                            │
│  Árbol Izquierdo          Columna Central Única        Panel Derecho       │
│  (Nombre + Tipo + ●) ───► Chat  ◄──[Volver]──► Inspector  (Solo Nombres;   │
│                           (por defecto)       (al clic)   despliega desc.  │
│                                                           y prompt)        │
└────────────────────────────────────┬───────────────────────────────────────┘
                                     ▼
┌────────────────────────────────────────────────────────────────────────────┐
│                MOTOR DE PARSEO DUAL Y AUDITORÍA POR CONTENIDO              │
│  · AutoDock-GPU: DOCKED: USER Estimated Free Energy + DOCKED: ATOM         │
│                  + RMSD TABLE (Rank/Sub-Rank/Run) + DPF> gridcenter        │
│  · Vina:         MODEL / VINA RESULT: / BOX_CENTER + clustering RMSD       │
│  · Desconocido:  parseStatus='unrecognized' → Veredicto «No verificable acá»│
└────────────────────────────────────────────────────────────────────────────┘
```

### Detalle de estados e interacciones a actualizar

- **Inspector de archivos y herramientas químicas**:
  - Al abrir un `.dlg` con `parseStatus === 'unrecognized'`, muestra un aviso claro de **`Veredicto: No verificable acá`** con el motivo exacto del parser en lugar de tablas vacías con `0.00` o `0 poses`.
  - Al abrir un `.dlg` de **AutoDock-GPU**, muestra el formato detectado por contenido, las corridas (`Run`), el ranking de la `RMSD TABLE`, las poblaciones por cluster y la vista 3D de la pose representativa.
  - En *Leer resultados*, *Ver interacciones* y *Mapa de contactos*, si el `.dlg` no es reconocible, se detienen informando el motivo de no verificabilidad en lugar de fallar silenciosamente.
- **Árbol izquierdo**:
  - Reducir cada fila a: casilla de contexto + ícono sutil + nombre del archivo + tipo en una segunda línea limpia + punto estático de estado a la derecha (ocultando hash, origen y hora de la fila; disponibles dentro del Inspector al hacer clic).
- **Panel derecho de herramientas**:
  - Mostrar solo el nombre de cada herramienta en la lista. Al hacer clic en una herramienta, desplegar su descripción breve y el botón/editor de encargo con su prompt editable y parámetros antes de ejecutar.
- **Columna central y barra única**:
  - Eliminar la barra secundaria (`Espacio / Chat / Dividido / Inspector`) y el modo dividido permanente.
  - Mostrar el Chat en toda la columna central; al seleccionar un archivo o pulsar una cita, abrir el Inspector en esa misma columna con cabecera compacta (`← Volver al chat` + nombre + pestañas *Vista / Texto / Auditoría*).
