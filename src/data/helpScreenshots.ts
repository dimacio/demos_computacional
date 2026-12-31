export type HelpScreenshotId = 'pantalla_general' | 'archivos_y_puntos';

/**
 * Crisp, self-contained annotated UI screenshots matching the exact warm paper/ink/plum
 * interface of Entorno de Diseño de Ligandos. Works identically in the integrated CHM viewer
 * and in the offline downloadable HTML file with zero broken external image dependencies.
 */
export const HELP_SCREENSHOTS: Record<HelpScreenshotId, string> = {
  pantalla_general: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 760 400" role="img" aria-label="Captura de pantalla de los tres paneles del entorno">
  <rect width="760" height="400" fill="#f3f1e8"/>
  <!-- Window frame -->
  <rect x="10" y="10" width="740" height="380" fill="#ffffff" stroke="#e2dfd5" stroke-width="1.2"/>
  <!-- Top Header -->
  <rect x="10" y="10" width="740" height="34" fill="#ffffff" stroke="#e2dfd5" stroke-width="1"/>
  <text x="24" y="31" font-family="system-ui,sans-serif" font-size="10.5" font-weight="700" fill="#15130f">Entorno de Diseño de Ligandos</text>
  <text x="275" y="31" font-family="system-ui,sans-serif" font-size="10" font-weight="600" fill="#684d5e">Espacio</text>
  <line x1="275" y1="43" x2="314" y2="43" stroke="#684d5e" stroke-width="2"/>
  <text x="330" y="31" font-family="system-ui,sans-serif" font-size="10" fill="#6a665e">Visor 3D</text>
  <text x="386" y="31" font-family="system-ui,sans-serif" font-size="10" fill="#6a665e">Auditoría</text>
  <text x="444" y="31" font-family="system-ui,sans-serif" font-size="10" fill="#6a665e">Cargar datos</text>
  <text x="518" y="31" font-family="system-ui,sans-serif" font-size="10" fill="#6a665e">Ayuda</text>
  <rect x="664" y="17" width="74" height="20" fill="#684d5e"/>
  <text x="701" y="30" text-anchor="middle" font-family="system-ui,sans-serif" font-size="9.5" font-weight="600" fill="#ffffff">Campañas</text>

  <!-- Left Panel: Archivos -->
  <rect x="10" y="44" width="188" height="346" fill="#ffffff" stroke="#e2dfd5" stroke-width="1"/>
  <text x="22" y="64" font-family="system-ui,sans-serif" font-size="10.5" font-weight="700" fill="#15130f">Archivos</text>
  <text x="170" y="64" font-family="monospace" font-size="9.5" fill="#6a665e">7/8</text>
  <rect x="20" y="74" width="79" height="20" fill="#f3f1e8" stroke="#e2dfd5"/>
  <text x="60" y="87" text-anchor="middle" font-family="system-ui,sans-serif" font-size="9.5" fill="#15130f">Subir</text>
  <rect x="104" y="74" width="84" height="20" fill="#f3f1e8" stroke="#e2dfd5"/>
  <text x="146" y="87" text-anchor="middle" font-family="system-ui,sans-serif" font-size="9.5" fill="#15130f">PDB / PubChem</text>

  <!-- File rows -->
  <g font-family="system-ui,sans-serif" font-size="9.5">
    <rect x="10" y="106" width="188" height="34" fill="#ffffff" stroke="#e2dfd5" stroke-width="0.6"/>
    <rect x="20" y="117" width="10" height="10" fill="#684d5e"/>
    <text x="22.5" y="125" font-size="8" fill="#ffffff">✓</text>
    <text x="37" y="121" fill="#15130f">ligando_base.smi</text>
    <text x="37" y="132" font-size="8" fill="#6a665e">SMILES</text>
    <circle cx="184" cy="123" r="3.5" fill="#63b4db"/>

    <rect x="10" y="140" width="188" height="34" fill="#f3f1e8" stroke="#e2dfd5" stroke-width="0.6"/>
    <rect x="20" y="151" width="10" height="10" fill="#684d5e"/>
    <text x="22.5" y="159" font-size="8" fill="#ffffff">✓</text>
    <text x="37" y="155" font-weight="600" fill="#684d5e">ligando_conf3d.mol</text>
    <text x="37" y="166" font-size="8" fill="#6a665e">3D MOL</text>
    <circle cx="184" cy="157" r="3.5" fill="#63b4db"/>

    <rect x="10" y="174" width="188" height="34" fill="#ffffff" stroke="#e2dfd5" stroke-width="0.6"/>
    <rect x="20" y="185" width="10" height="10" fill="#684d5e"/>
    <text x="22.5" y="193" font-size="8" fill="#ffffff">✓</text>
    <text x="37" y="189" fill="#15130f">ligando_descriptores.json</text>
    <text x="37" y="200" font-size="8" fill="#6a665e">Descriptores</text>
    <circle cx="184" cy="191" r="3.5" fill="#63b4db"/>

    <rect x="10" y="208" width="188" height="34" fill="#ffffff" stroke="#e2dfd5" stroke-width="0.6"/>
    <rect x="20" y="219" width="10" height="10" fill="#ffffff" stroke="#6a665e"/>
    <text x="37" y="223" fill="#15130f">criterios_campana.toml</text>
    <text x="37" y="234" font-size="8" fill="#6a665e">Criterios TOML</text>
    <circle cx="184" cy="225" r="3.5" fill="#a0523a"/>

    <rect x="10" y="242" width="188" height="34" fill="#ffffff" stroke="#e2dfd5" stroke-width="0.6"/>
    <rect x="20" y="253" width="10" height="10" fill="#684d5e"/>
    <text x="22.5" y="261" font-size="8" fill="#ffffff">✓</text>
    <text x="37" y="257" fill="#15130f">manual_ayuda.html</text>
    <text x="37" y="268" font-size="8" fill="#6a665e">Manual (CHM)</text>
    <circle cx="184" cy="259" r="3.5" fill="#63b4db"/>
  </g>

  <!-- Center Panel: Chat / Inspector -->
  <rect x="198" y="44" width="368" height="346" fill="#f3f1e8"/>
  <rect x="198" y="44" width="368" height="28" fill="#ffffff" stroke="#e2dfd5" stroke-width="1"/>
  <text x="212" y="61" font-family="system-ui,sans-serif" font-size="10" font-weight="600" fill="#15130f">Conversación</text>
  <text x="486" y="61" font-family="monospace" font-size="9" fill="#6a665e">7 fuentes activas</text>

  <!-- User bubble -->
  <rect x="292" y="86" width="260" height="36" fill="#684d5e"/>
  <text x="304" y="102" font-family="system-ui,sans-serif" font-size="9.5" fill="#ffffff">¿Cuál es el clogP y el TPSA de</text>
  <text x="304" y="114" font-family="system-ui,sans-serif" font-size="9.5" fill="#ffffff">ligando_base.smi?</text>

  <!-- Assistant card -->
  <rect x="212" y="134" width="340" height="156" fill="#ffffff" stroke="#e2dfd5"/>
  <text x="224" y="152" font-family="system-ui,sans-serif" font-size="9.5" font-weight="600" fill="#15130f">Diagnóstico basado en tus fuentes:</text>
  <text x="224" y="170" font-family="system-ui,sans-serif" font-size="9.5" fill="#15130f">• Descriptores calculados con OpenChemLib</text>
  <rect x="224" y="176" width="118" height="14" fill="#f3f1e8" stroke="#63b4db" stroke-width="0.8"/>
  <text x="230" y="186" font-family="monospace" font-size="8.5" fill="#684d5e">ligando_descriptores.json · L7</text>
  <text x="224" y="208" font-family="system-ui,sans-serif" font-size="9.5" fill="#15130f">• Cada cifra cita su archivo y su línea exacta.</text>
  <line x1="224" y1="252" x2="540" y2="252" stroke="#e2dfd5"/>
  <text x="224" y="268" font-family="monospace" font-size="8.5" fill="#6a665e">Herramientas corridas: descriptores</text>
  <text x="224" y="281" font-family="monospace" font-size="8.5" fill="#63b4db">Clic en cualquier cita para abrir su línea exacta</text>

  <!-- Chat input -->
  <rect x="212" y="346" width="286" height="30" fill="#ffffff" stroke="#e2dfd5"/>
  <text x="222" y="365" font-family="system-ui,sans-serif" font-size="9.5" fill="#6a665e">Preguntá sobre las fuentes tildadas...</text>
  <rect x="502" y="346" width="50" height="30" fill="#684d5e"/>
  <text x="527" y="365" text-anchor="middle" font-family="system-ui,sans-serif" font-size="9.5" font-weight="600" fill="#ffffff">Enviar</text>

  <!-- Right Panel: Herramientas -->
  <rect x="566" y="44" width="184" height="346" fill="#ffffff" stroke="#e2dfd5" stroke-width="1"/>
  <text x="578" y="64" font-family="system-ui,sans-serif" font-size="10.5" font-weight="700" fill="#15130f">Herramientas</text>
  <g font-family="system-ui,sans-serif" font-size="9.5" fill="#15130f">
    <rect x="576" y="76" width="164" height="24" fill="#f3f1e8" stroke="#e2dfd5"/>
    <text x="586" y="92">Descriptores</text>
    <rect x="576" y="106" width="164" height="24" fill="#f3f1e8" stroke="#e2dfd5"/>
    <text x="586" y="122">Geometría 3D</text>
    <rect x="576" y="136" width="164" height="24" fill="#f3f1e8" stroke="#e2dfd5"/>
    <text x="586" y="152">Minimizar</text>
    <rect x="576" y="166" width="164" height="24" fill="#f3f1e8" stroke="#684d5e"/>
    <text x="586" y="182" font-weight="600" fill="#684d5e">Energías electrónicas</text>
    <rect x="576" y="196" width="164" height="24" fill="#f3f1e8" stroke="#e2dfd5"/>
    <text x="586" y="212">Dibujar / pegar SMILES</text>
    <rect x="576" y="226" width="164" height="24" fill="#f3f1e8" stroke="#e2dfd5"/>
    <text x="586" y="242">Resumen (cuaderno)</text>
    <rect x="576" y="256" width="164" height="24" fill="#f3f1e8" stroke="#e2dfd5"/>
    <text x="586" y="272">Informe (cuaderno)</text>
    <rect x="576" y="286" width="164" height="24" fill="#684d5e"/>
    <text x="586" y="302" font-weight="600" fill="#ffffff">Mapa mental (cuaderno)</text>
  </g>

  <!-- Numbered CHM Callouts -->
  <g font-family="system-ui,sans-serif" font-size="10" font-weight="700">
    <circle cx="25" cy="116" r="10" fill="#a0523a"/>
    <text x="25" y="120" text-anchor="middle" fill="#ffffff">1</text>

    <circle cx="382" cy="134" r="10" fill="#a0523a"/>
    <text x="382" y="138" text-anchor="middle" fill="#ffffff">2</text>

    <circle cx="732" cy="178" r="10" fill="#a0523a"/>
    <text x="732" y="182" text-anchor="middle" fill="#ffffff">3</text>
  </g>

  <!-- Callout Legend strip at bottom -->
  <rect x="10" y="366" width="740" height="24" fill="#15130f" fill-opacity="0.92"/>
  <text x="24" y="382" font-family="system-ui,sans-serif" font-size="9.5" fill="#ffffff">① Casilla tildada = archivo visible para la IA   ② Centro = Chat con citas clicables o Inspector del archivo   ③ Panel derecho = Herramientas</text>
</svg>`,

  archivos_y_puntos: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 760 280" role="img" aria-label="Captura del panel de archivos con casillas RAG y puntos de estado">
  <rect width="760" height="280" fill="#f3f1e8"/>
  <!-- Left: Zoomed file panel -->
  <rect x="18" y="16" width="330" height="248" fill="#ffffff" stroke="#e2dfd5" stroke-width="1.2"/>
  <text x="32" y="38" font-family="system-ui,sans-serif" font-size="11.5" font-weight="700" fill="#15130f">Archivos</text>
  <text x="312" y="38" font-family="monospace" font-size="10" fill="#6a665e">3/5</text>

  <rect x="30" y="48" width="148" height="24" fill="#f3f1e8" stroke="#e2dfd5"/>
  <text x="104" y="64" text-anchor="middle" font-family="system-ui,sans-serif" font-size="10" fill="#15130f">↑ Subir archivos</text>
  <rect x="186" y="48" width="148" height="24" fill="#f3f1e8" stroke="#e2dfd5"/>
  <text x="260" y="64" text-anchor="middle" font-family="system-ui,sans-serif" font-size="10" fill="#15130f">🌐 PDB / PubChem</text>

  <!-- Row 1: Acepta (celeste) -->
  <rect x="18" y="86" width="330" height="44" fill="#f3f1e8" stroke="#e2dfd5"/>
  <rect x="32" y="101" width="13" height="13" fill="#684d5e"/>
  <text x="35.5" y="111" font-size="10" fill="#ffffff">✓</text>
  <text x="56" y="105" font-family="system-ui,sans-serif" font-size="11" font-weight="600" fill="#684d5e">ligando_conf3d.mol</text>
  <text x="56" y="120" font-family="system-ui,sans-serif" font-size="9.5" fill="#6a665e">3D MOL</text>
  <circle cx="328" cy="108" r="5" fill="#63b4db"/>

  <!-- Row 2: Rechaza (terracota) -->
  <rect x="18" y="130" width="330" height="44" fill="#ffffff" stroke="#e2dfd5"/>
  <rect x="32" y="145" width="13" height="13" fill="#ffffff" stroke="#6a665e"/>
  <text x="56" y="149" font-family="system-ui,sans-serif" font-size="11" fill="#15130f">criterios_rotos.toml</text>
  <text x="56" y="164" font-family="system-ui,sans-serif" font-size="9.5" fill="#6a665e">Criterios TOML</text>
  <circle cx="328" cy="152" r="5" fill="#a0523a"/>

  <!-- Row 3: No verificable (gris) -->
  <rect x="18" y="174" width="330" height="44" fill="#ffffff" stroke="#e2dfd5"/>
  <rect x="32" y="189" width="13" height="13" fill="#684d5e"/>
  <text x="35.5" y="199" font-size="10" fill="#ffffff">✓</text>
  <text x="56" y="193" font-family="system-ui,sans-serif" font-size="11" fill="#15130f">notas_sin_formato.json</text>
  <text x="56" y="208" font-family="system-ui,sans-serif" font-size="9.5" fill="#6a665e">Archivo</text>
  <circle cx="328" cy="196" r="5" fill="#6a665e"/>

  <!-- Row 4: Manual CHM -->
  <rect x="18" y="218" width="330" height="44" fill="#ffffff" stroke="#e2dfd5"/>
  <rect x="32" y="233" width="13" height="13" fill="#684d5e"/>
  <text x="35.5" y="243" font-size="10" fill="#ffffff">✓</text>
  <text x="56" y="237" font-family="system-ui,sans-serif" font-size="11" fill="#15130f">manual_ayuda.html</text>
  <text x="56" y="252" font-family="system-ui,sans-serif" font-size="9.5" fill="#6a665e">Manual (CHM)</text>
  <circle cx="328" cy="240" r="5" fill="#63b4db"/>

  <!-- Right side: Annotated callout cards -->
  <line x1="336" y1="108" x2="386" y2="54" stroke="#63b4db" stroke-width="1.5"/>
  <rect x="386" y="24" width="356" height="58" fill="#ffffff" stroke="#e2dfd5"/>
  <rect x="386" y="24" width="4" height="58" fill="#63b4db"/>
  <text x="400" y="44" font-family="system-ui,sans-serif" font-size="10.5" font-weight="700" fill="#15130f">Punto celeste · Acepta</text>
  <text x="400" y="61" font-family="system-ui,sans-serif" font-size="9.5" fill="#6a665e">Formato válido y contenido coherente con el nombre.</text>
  <text x="400" y="74" font-family="system-ui,sans-serif" font-size="9.5" fill="#6a665e">Clic en el nombre para ver métricas, 3D y SHA-256.</text>

  <line x1="336" y1="152" x2="386" y2="128" stroke="#a0523a" stroke-width="1.5"/>
  <rect x="386" y="98" width="356" height="62" fill="#ffffff" stroke="#a0523a"/>
  <rect x="386" y="98" width="4" height="62" fill="#a0523a"/>
  <text x="400" y="118" font-family="system-ui,sans-serif" font-size="10.5" font-weight="700" fill="#a0523a">Punto terracota · Rechaza</text>
  <text x="400" y="135" font-family="system-ui,sans-serif" font-size="9.5" fill="#15130f">Contradicción real entre lo que dice el nombre y lo que</text>
  <text x="400" y="149" font-family="system-ui,sans-serif" font-size="9.5" fill="#15130f">declara el contenido del archivo.</text>

  <line x1="336" y1="196" x2="386" y2="206" stroke="#6a665e" stroke-width="1.5"/>
  <rect x="386" y="176" width="356" height="62" fill="#ffffff" stroke="#e2dfd5"/>
  <rect x="386" y="176" width="4" height="62" fill="#6a665e"/>
  <text x="400" y="196" font-family="system-ui,sans-serif" font-size="10.5" font-weight="700" fill="#15130f">Punto gris · No verificable acá</text>
  <text x="400" y="213" font-family="system-ui,sans-serif" font-size="9.5" fill="#6a665e">Formato que la app no puede verificar por contenido.</text>
  <text x="400" y="227" font-family="system-ui,sans-serif" font-size="9.5" fill="#6a665e">El programa nunca inventa un dato faltante.</text>
</svg>`,

};
