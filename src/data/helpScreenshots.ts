export type HelpScreenshotId =
  | 'pantalla_general'
  | 'archivos_y_puntos'
  | 'inspector_dlg_clusters'
  | 'control_nulo_auditoria'
  | 'visor_3dmol';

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
    <text x="37" y="121" fill="#15130f">receptor_mpro.pdb</text>
    <text x="37" y="132" font-size="8" fill="#6a665e">Receptor PDB</text>
    <circle cx="184" cy="123" r="3.5" fill="#63b4db"/>

    <rect x="10" y="140" width="188" height="34" fill="#f3f1e8" stroke="#e2dfd5" stroke-width="0.6"/>
    <rect x="20" y="151" width="10" height="10" fill="#684d5e"/>
    <text x="22.5" y="159" font-size="8" fill="#ffffff">✓</text>
    <text x="37" y="155" font-weight="600" fill="#684d5e">docking_activo.dlg</text>
    <text x="37" y="166" font-size="8" fill="#6a665e">Docking DLG</text>
    <circle cx="184" cy="157" r="3.5" fill="#63b4db"/>

    <rect x="10" y="174" width="188" height="34" fill="#ffffff" stroke="#e2dfd5" stroke-width="0.6"/>
    <rect x="20" y="185" width="10" height="10" fill="#684d5e"/>
    <text x="22.5" y="193" font-size="8" fill="#ffffff">✓</text>
    <text x="37" y="189" fill="#15130f">docking_nulo.dlg</text>
    <text x="37" y="200" font-size="8" fill="#6a665e">Docking DLG</text>
    <circle cx="184" cy="191" r="3.5" fill="#63b4db"/>

    <rect x="10" y="208" width="188" height="34" fill="#ffffff" stroke="#e2dfd5" stroke-width="0.6"/>
    <rect x="20" y="219" width="10" height="10" fill="#ffffff" stroke="#6a665e"/>
    <text x="37" y="223" fill="#15130f">falso_gasteiger.pdbqt</text>
    <text x="37" y="234" font-size="8" fill="#a0523a">PDBQT · alerta</text>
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
  <text x="304" y="102" font-family="system-ui,sans-serif" font-size="9.5" fill="#ffffff">¿Qué le falta a esta molécula para</text>
  <text x="304" y="114" font-family="system-ui,sans-serif" font-size="9.5" fill="#ffffff">llegar al brazo 162–167?</text>

  <!-- Assistant card -->
  <rect x="212" y="134" width="340" height="156" fill="#ffffff" stroke="#e2dfd5"/>
  <text x="224" y="152" font-family="system-ui,sans-serif" font-size="9.5" font-weight="600" fill="#15130f">Diagnóstico basado en tus fuentes:</text>
  <text x="224" y="170" font-family="system-ui,sans-serif" font-size="9.5" fill="#15130f">• Pose elegida: cluster #11 (-5.15 kcal/mol, 10/100)</text>
  <rect x="224" y="176" width="118" height="14" fill="#f3f1e8" stroke="#63b4db" stroke-width="0.8"/>
  <text x="230" y="186" font-family="monospace" font-size="8.5" fill="#684d5e">comp05.dlg · L42</text>
  <text x="224" y="208" font-family="system-ui,sans-serif" font-size="9.5" fill="#15130f">• Distancia mínima a Glu166: 4.6 Å (falta ~1.5 Å).</text>
  <text x="224" y="224" font-family="system-ui,sans-serif" font-size="9.5" fill="#15130f">• Sugerencia: extender en para- con grupo dador</text>
  <text x="224" y="238" font-family="system-ui,sans-serif" font-size="9.5" fill="#15130f">  de puente H hacia Glu166.O.</text>
  <line x1="224" y1="252" x2="540" y2="252" stroke="#e2dfd5"/>
  <text x="224" y="268" font-family="monospace" font-size="8.5" fill="#6a665e">Herramientas corridas: leer_resultados · mapa_contactos</text>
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
    <text x="586" y="122">Preparar para docking</text>
    <rect x="576" y="136" width="164" height="24" fill="#f3f1e8" stroke="#e2dfd5"/>
    <text x="586" y="152">Dockear</text>
    <rect x="576" y="166" width="164" height="24" fill="#f3f1e8" stroke="#684d5e"/>
    <text x="586" y="182" font-weight="600" fill="#684d5e">Leer resultados (.dlg)</text>
    <rect x="576" y="196" width="164" height="24" fill="#f3f1e8" stroke="#e2dfd5"/>
    <text x="586" y="212">Ver interacciones</text>
    <rect x="576" y="226" width="164" height="24" fill="#f3f1e8" stroke="#e2dfd5"/>
    <text x="586" y="242">Mapa de contactos</text>
    <rect x="576" y="256" width="164" height="24" fill="#f3f1e8" stroke="#e2dfd5"/>
    <text x="586" y="272">Comparar control nulo</text>
    <rect x="576" y="286" width="164" height="24" fill="#684d5e"/>
    <text x="586" y="302" font-weight="600" fill="#ffffff">Proponer modificaciones</text>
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
  <text x="56" y="105" font-family="system-ui,sans-serif" font-size="11" font-weight="600" fill="#684d5e">comp05.dlg</text>
  <text x="56" y="120" font-family="system-ui,sans-serif" font-size="9.5" fill="#6a665e">Docking DLG</text>
  <circle cx="328" cy="108" r="5" fill="#63b4db"/>

  <!-- Row 2: Rechaza (terracota) -->
  <rect x="18" y="130" width="330" height="44" fill="#ffffff" stroke="#e2dfd5"/>
  <rect x="32" y="145" width="13" height="13" fill="#ffffff" stroke="#6a665e"/>
  <text x="56" y="149" font-family="system-ui,sans-serif" font-size="11" fill="#15130f">ejemplo_gasteiger_erroneo.pdbqt</text>
  <text x="56" y="164" font-family="system-ui,sans-serif" font-size="9.5" fill="#6a665e">PDBQT</text>
  <circle cx="328" cy="152" r="5" fill="#a0523a"/>

  <!-- Row 3: No verificable (gris) -->
  <rect x="18" y="174" width="330" height="44" fill="#ffffff" stroke="#e2dfd5"/>
  <rect x="32" y="189" width="13" height="13" fill="#684d5e"/>
  <text x="35.5" y="199" font-size="10" fill="#ffffff">✓</text>
  <text x="56" y="193" font-family="system-ui,sans-serif" font-size="11" fill="#15130f">encargo_dm_externo.json</text>
  <text x="56" y="208" font-family="system-ui,sans-serif" font-size="9.5" fill="#6a665e">Externo</text>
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
  <text x="400" y="135" font-family="system-ui,sans-serif" font-size="9.5" fill="#15130f">Contradicción real: dice «gasteiger» pero adentro declara</text>
  <text x="400" y="149" font-family="system-ui,sans-serif" font-size="9.5" fill="#15130f">Mulliken (o dice _null y apunta al sitio activo).</text>

  <line x1="336" y1="196" x2="386" y2="206" stroke="#6a665e" stroke-width="1.5"/>
  <rect x="386" y="176" width="356" height="62" fill="#ffffff" stroke="#e2dfd5"/>
  <rect x="386" y="176" width="4" height="62" fill="#6a665e"/>
  <text x="400" y="196" font-family="system-ui,sans-serif" font-size="10.5" font-weight="700" fill="#15130f">Punto gris · No verificable acá</text>
  <text x="400" y="213" font-family="system-ui,sans-serif" font-size="9.5" fill="#6a665e">Cálculo externo (DM / MM-GBSA) o .dlg sin Grid center.</text>
  <text x="400" y="227" font-family="system-ui,sans-serif" font-size="9.5" fill="#6a665e">El programa nunca inventa un dato faltante.</text>
</svg>`,

  inspector_dlg_clusters: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 760 325" role="img" aria-label="Captura del inspector de archivos .dlg mostrando los dos casos de población">
  <rect width="760" height="325" fill="#f3f1e8"/>

  <!-- Case A: Con población suficiente (comp05.dlg) -->
  <rect x="16" y="14" width="728" height="148" fill="#ffffff" stroke="#e2dfd5" stroke-width="1.2"/>
  <rect x="16" y="14" width="728" height="28" fill="#f3f1e8" stroke="#e2dfd5"/>
  <text x="28" y="32" font-family="monospace" font-size="10.5" font-weight="700" fill="#15130f">Caso A · Con población ≥ 10% (ej. comp05.dlg)</text>
  <text x="430" y="32" font-family="system-ui,sans-serif" font-size="9.5" fill="#6a665e">Agrupamiento: Reagrupado a RMSD ≤ 1.0 Å · 53 clusters</text>

  <!-- 4 Metric cards -->
  <rect x="28" y="54" width="168" height="62" fill="#ffffff" stroke="#684d5e" stroke-width="1.2"/>
  <text x="38" y="70" font-family="system-ui,sans-serif" font-size="9" fill="#6a665e">ΔG pose elegida</text>
  <text x="38" y="92" font-family="monospace" font-size="16" font-weight="700" fill="#15130f">-5.15</text>
  <text x="95" y="92" font-family="monospace" font-size="8.5" fill="#6a665e">kcal/mol (mín. -6.68)</text>
  <text x="38" y="108" font-family="monospace" font-size="8.5" fill="#63b4db">L412 · a9f2c10e</text>

  <rect x="206" y="54" width="168" height="62" fill="#ffffff" stroke="#e2dfd5"/>
  <text x="216" y="70" font-family="system-ui,sans-serif" font-size="9" fill="#6a665e">Cluster elegido (≥10%)</text>
  <text x="216" y="92" font-family="monospace" font-size="16" font-weight="700" fill="#684d5e">#11</text>
  <text x="256" y="92" font-family="monospace" font-size="9" fill="#6a665e">10/100 (10%)</text>
  <text x="216" y="108" font-family="monospace" font-size="8.5" fill="#63b4db">L412 · a9f2c10e</text>

  <rect x="384" y="54" width="168" height="62" fill="#ffffff" stroke="#e2dfd5"/>
  <text x="394" y="70" font-family="system-ui,sans-serif" font-size="9" fill="#6a665e">Corridas / Clusters</text>
  <text x="394" y="92" font-family="monospace" font-size="16" font-weight="700" fill="#15130f">100 / 53</text>
  <text x="486" y="92" font-family="monospace" font-size="8.5" fill="#6a665e">RMSD ≤ 1.0 Å</text>
  <text x="394" y="108" font-family="monospace" font-size="8.5" fill="#63b4db">L98 · a9f2c10e</text>

  <rect x="562" y="54" width="170" height="62" fill="#ffffff" stroke="#e2dfd5"/>
  <text x="572" y="70" font-family="system-ui,sans-serif" font-size="9" fill="#6a665e">Centro caja (Grid center)</text>
  <text x="572" y="92" font-family="monospace" font-size="12.5" font-weight="700" fill="#15130f">10.4, 12.2, 13.8</text>
  <text x="706" y="92" font-family="monospace" font-size="9" fill="#6a665e">Å</text>
  <text x="572" y="108" font-family="monospace" font-size="8.5" fill="#63b4db">L18 · a9f2c10e</text>

  <text x="28" y="142" font-family="system-ui,sans-serif" font-size="9.5" fill="#6a665e">Rank 1 (-6.68) no llega al 10% → se salta al primer cluster con ≥ 10% de corridas: <tspan font-weight="700" fill="#15130f">cluster #11 (-5.15 kcal/mol)</tspan>.</text>

  <!-- Case B: Sin población suficiente (XT7_7LBR_cm5.dlg) -->
  <rect x="16" y="176" width="728" height="135" fill="#ffffff" stroke="#a0523a" stroke-width="1.2"/>
  <rect x="16" y="176" width="728" height="28" fill="#f3f1e8" stroke="#e2dfd5"/>
  <text x="28" y="194" font-family="monospace" font-size="10.5" font-weight="700" fill="#15130f">Caso B · Ningún cluster llega al 10% (ej. XT7_7LBR_cm5.dlg)</text>
  <text x="454" y="194" font-family="system-ui,sans-serif" font-size="9.5" font-weight="600" fill="#a0523a">Sin población suficiente (&lt; 10% · se elige menor ΔG)</text>

  <rect x="28" y="216" width="224" height="58" fill="#ffffff" stroke="#e2dfd5"/>
  <text x="38" y="232" font-family="system-ui,sans-serif" font-size="9" fill="#6a665e">ΔG pose elegida</text>
  <text x="38" y="254" font-family="monospace" font-size="16" font-weight="700" fill="#15130f">-6.42</text>
  <text x="98" y="254" font-family="monospace" font-size="9" fill="#6a665e">kcal/mol</text>

  <rect x="262" y="216" width="268" height="58" fill="#ffffff" stroke="#a0523a"/>
  <text x="272" y="232" font-family="system-ui,sans-serif" font-size="9" font-weight="600" fill="#a0523a">Cluster elegido (sin población)</text>
  <text x="272" y="254" font-family="monospace" font-size="16" font-weight="700" fill="#15130f">#1</text>
  <text x="302" y="254" font-family="monospace" font-size="9" fill="#a0523a">1/100 (1%) · sin población suficiente</text>

  <rect x="540" y="216" width="192" height="58" fill="#ffffff" stroke="#e2dfd5"/>
  <text x="550" y="232" font-family="system-ui,sans-serif" font-size="9" fill="#6a665e">Corridas / Clusters</text>
  <text x="550" y="254" font-family="monospace" font-size="16" font-weight="700" fill="#15130f">100 / 99</text>
  <text x="646" y="254" font-family="monospace" font-size="8.5" fill="#6a665e">RMSD ≤ 1.0 Å</text>

  <text x="28" y="297" font-family="system-ui,sans-serif" font-size="9.5" fill="#15130f">Regla: si ningún cluster alcanza el 10%, <tspan font-weight="700" fill="#a0523a">NO baja por la lista</tspan>. Elige directo el menor ΔG (#1) y avisa «sin población suficiente».</text>
</svg>`,

  control_nulo_auditoria: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 760 270" role="img" aria-label="Captura de pantalla de comparación contra control nulo y auditoría de cajas">
  <rect width="760" height="270" fill="#f3f1e8"/>
  <rect x="16" y="14" width="728" height="242" fill="#ffffff" stroke="#e2dfd5" stroke-width="1.2"/>

  <!-- Verdict banner: Acepta -->
  <rect x="28" y="26" width="704" height="44" fill="#ffffff" stroke="#e2dfd5"/>
  <rect x="28" y="26" width="4" height="44" fill="#63b4db"/>
  <text x="44" y="44" font-family="system-ui,sans-serif" font-size="11" font-weight="700" fill="#15130f">Veredicto: Acepta</text>
  <text x="44" y="60" font-family="system-ui,sans-serif" font-size="9.5" fill="#6a665e">Sitio activo supera al control nulo en -2.40 kcal/mol con cajas separadas 26.8 Å (verificado por Grid center interno).</text>

  <!-- 4 Metric cells -->
  <rect x="28" y="82" width="168" height="58" fill="#ffffff" stroke="#e2dfd5"/>
  <text x="38" y="98" font-family="system-ui,sans-serif" font-size="9" fill="#6a665e">ΔG sitio activo</text>
  <text x="38" y="120" font-family="monospace" font-size="15.5" font-weight="700" fill="#15130f">-7.80</text>
  <text x="95" y="120" font-family="monospace" font-size="9" fill="#6a665e">kcal/mol</text>

  <rect x="206" y="82" width="168" height="58" fill="#ffffff" stroke="#e2dfd5"/>
  <text x="216" y="98" font-family="system-ui,sans-serif" font-size="9" fill="#6a665e">ΔG control nulo</text>
  <text x="216" y="120" font-family="monospace" font-size="15.5" font-weight="700" fill="#15130f">-5.40</text>
  <text x="273" y="120" font-family="monospace" font-size="9" fill="#6a665e">kcal/mol</text>

  <rect x="384" y="82" width="168" height="58" fill="#ffffff" stroke="#684d5e" stroke-width="1.2"/>
  <text x="394" y="98" font-family="system-ui,sans-serif" font-size="9" fill="#6a665e">Margen real (ΔΔG)</text>
  <text x="394" y="120" font-family="monospace" font-size="15.5" font-weight="700" fill="#684d5e">-2.40</text>
  <text x="451" y="120" font-family="monospace" font-size="9" fill="#6a665e">kcal/mol</text>

  <rect x="562" y="82" width="170" height="58" fill="#ffffff" stroke="#e2dfd5"/>
  <text x="572" y="98" font-family="system-ui,sans-serif" font-size="9" fill="#6a665e">Separación de cajas</text>
  <text x="572" y="120" font-family="monospace" font-size="15.5" font-weight="700" fill="#15130f">26.8</text>
  <text x="618" y="120" font-family="monospace" font-size="9" fill="#6a665e">Å</text>

  <!-- Example of RECHAZA banner below -->
  <text x="28" y="166" font-family="monospace" font-size="9.5" fill="#6a665e">Qué pasa si alguien sube un archivo llamado «_null» que en realidad cayó sobre el sitio activo:</text>
  <rect x="28" y="176" width="704" height="58" fill="#ffffff" stroke="#a0523a"/>
  <rect x="28" y="176" width="4" height="58" fill="#a0523a"/>
  <text x="44" y="196" font-family="system-ui,sans-serif" font-size="11" font-weight="700" fill="#a0523a">Veredicto: Rechaza</text>
  <text x="44" y="213" font-family="system-ui,sans-serif" font-size="9.5" fill="#15130f">Discrepancia crítica de caja: «prueba_null_falso.dlg» está etiquetado como control nulo, pero su</text>
  <text x="44" y="226" font-family="system-ui,sans-serif" font-size="9.5" fill="#15130f">Grid center interno (10.4, 12.2, 13.8) cae sobre el sitio activo. Clasificación frenada.</text>
</svg>`,

  visor_3dmol: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 760 360" role="img" aria-label="Captura anotada del visor molecular 3Dmol.js">
  <rect width="760" height="360" fill="#f3f1e8"/>
  <rect x="12" y="12" width="736" height="336" fill="#f3f1e8" stroke="#e2dfd5" stroke-width="1.2"/>

  <!-- Top-left Legend -->
  <rect x="24" y="24" width="462" height="26" fill="#ffffff" fill-opacity="0.96" stroke="#e2dfd5"/>
  <g font-family="monospace" font-size="9.5" fill="#15130f">
    <rect x="34" y="34" width="7" height="7" fill="#b8b3a8"/>
    <text x="46" y="41">Receptor</text>
    <rect x="108" y="34" width="7" height="7" fill="#3a3630"/>
    <text x="120" y="41">Ligando (CPK)</text>
    <rect x="210" y="34" width="7" height="7" fill="#63b4db"/>
    <text x="222" y="41">Puente H</text>
    <rect x="284" y="34" width="7" height="7" fill="#a0523a"/>
    <text x="296" y="41">Brazo 162–167 / Nulo</text>
    <rect x="424" y="34" width="7" height="7" fill="#684d5e"/>
    <text x="436" y="41">π–π</text>
  </g>

  <!-- Protein cartoon ribbons (light gray, full opacity) -->
  <path d="M 85 110 C 125 60, 175 155, 220 112 C 260 72, 295 160, 345 128" fill="none" stroke="#b8b3a8" stroke-width="15" stroke-linecap="round"/>
  <path d="M 85 110 C 125 60, 175 155, 220 112 C 260 72, 295 160, 345 128" fill="none" stroke="#cec9be" stroke-width="5" stroke-linecap="round"/>
  <path d="M 110 235 C 170 250, 220 195, 280 220 C 330 240, 375 210, 420 238" fill="none" stroke="#b8b3a8" stroke-width="13" stroke-linecap="round"/>
  <path d="M 520 82 C 565 118, 610 80, 665 122" fill="none" stroke="#b8b3a8" stroke-width="14" stroke-linecap="round"/>

  <!-- Arm 162-167 beta-strand ribbon (terracotta) -->
  <path d="M 455 118 L 575 190" fill="none" stroke="#a0523a" stroke-width="14" stroke-linecap="butt"/>
  <polygon points="570,174 596,202 558,199" fill="#a0523a"/>

  <!-- Thin secondary binding-site sticks -->
  <g stroke="#8c877c" stroke-width="2.6" stroke-linecap="round">
    <line x1="255" y1="120" x2="282" y2="148"/>
    <line x1="282" y1="148" x2="305" y2="142"/>
    <line x1="295" y1="224" x2="322" y2="195"/>
    <line x1="510" y1="152" x2="478" y2="174"/>
    <line x1="478" y1="174" x2="462" y2="164"/>
  </g>
  <circle cx="305" cy="142" r="3.5" fill="#4a7294"/>
  <circle cx="322" cy="195" r="3.5" fill="#a68c46"/>
  <circle cx="462" cy="164" r="3.5" fill="#b86858"/>

  <!-- Primary ligand in bold CPK element sticks -->
  <g stroke-width="5.2" stroke-linecap="round">
    <!-- Aromatic ring 1 -->
    <line x1="340" y1="165" x2="365" y2="148" stroke="#3a3630"/>
    <line x1="365" y1="148" x2="394" y2="156" stroke="#3a3630"/>
    <line x1="394" y1="156" x2="398" y2="186" stroke="#3a3630"/>
    <line x1="398" y1="186" x2="372" y2="202" stroke="#3a3630"/>
    <line x1="372" y1="202" x2="344" y2="192" stroke="#3a3630"/>
    <line x1="344" y1="192" x2="340" y2="165" stroke="#3a3630"/>
    <!-- Amide linker -->
    <line x1="394" y1="156" x2="422" y2="146" stroke="#2b5cb8"/>
    <line x1="422" y1="146" x2="444" y2="164" stroke="#3a3630"/>
    <line x1="444" y1="164" x2="446" y2="188" stroke="#c9332b"/>
    <!-- Halogen F -->
    <line x1="340" y1="165" x2="318" y2="158" stroke="#2e9e5b"/>
  </g>
  <circle cx="422" cy="146" r="4.5" fill="#2b5cb8"/>
  <circle cx="446" cy="188" r="4.5" fill="#c9332b"/>
  <circle cx="318" cy="158" r="4.5" fill="#2e9e5b"/>

  <!-- Dashed H-bond interaction (celeste) -->
  <line x1="422" y1="146" x2="462" y2="164" stroke="#63b4db" stroke-width="2.4" stroke-dasharray="5 4"/>
  <line x1="305" y1="142" x2="340" y2="165" stroke="#63b4db" stroke-width="2.4" stroke-dasharray="5 4"/>

  <!-- Contact-only residue labels -->
  <rect x="266" y="114" width="46" height="18" fill="#ffffff" stroke="#e2dfd5"/>
  <text x="289" y="126" text-anchor="middle" font-family="monospace" font-size="9.5" font-weight="600" fill="#15130f">His41</text>

  <rect x="294" y="206" width="52" height="18" fill="#ffffff" stroke="#e2dfd5"/>
  <text x="320" y="218" text-anchor="middle" font-family="monospace" font-size="9.5" font-weight="600" fill="#15130f">Cys145</text>

  <rect x="466" y="126" width="54" height="18" fill="#ffffff" stroke="#a0523a"/>
  <text x="493" y="138" text-anchor="middle" font-family="monospace" font-size="9.5" font-weight="600" fill="#a0523a">Glu166</text>

  <!-- Bottom Control Dock -->
  <rect x="52" y="294" width="656" height="40" fill="#ffffff" stroke="#e2dfd5"/>
  <rect x="64" y="304" width="70" height="20" fill="#684d5e"/>
  <text x="99" y="317" text-anchor="middle" font-family="system-ui,sans-serif" font-size="9.5" font-weight="600" fill="#ffffff">Sitio activo</text>
  <text x="144" y="317" font-family="system-ui,sans-serif" font-size="9.5" fill="#6a665e">Brazo 162–167</text>
  <text x="220" y="317" font-family="system-ui,sans-serif" font-size="9.5" fill="#6a665e">Ver cajas</text>
  <line x1="274" y1="302" x2="274" y2="326" stroke="#e2dfd5"/>
  <g font-family="system-ui,sans-serif" font-size="9.5" fill="#15130f">
    <text x="286" y="317">☑ Receptor</text>
    <text x="352" y="317">☐ Superficie</text>
    <text x="424" y="317">☑ Brazo 162–167</text>
    <text x="514" y="317">☑ Interacciones</text>
    <text x="598" y="317" font-weight="700" fill="#684d5e">☐ Agua</text>
    <text x="646" y="317">☑ Etiquetas</text>
  </g>

  <!-- Callouts -->
  <g font-family="system-ui,sans-serif" font-size="9.5" font-weight="700">
    <circle cx="145" cy="96" r="10" fill="#a0523a"/>
    <text x="145" y="100" text-anchor="middle" fill="#ffffff">1</text>

    <circle cx="385" cy="175" r="10" fill="#a0523a"/>
    <text x="385" y="179" text-anchor="middle" fill="#ffffff">2</text>

    <circle cx="614" cy="288" r="10" fill="#a0523a"/>
    <text x="614" y="292" text-anchor="middle" fill="#ffffff">3</text>
  </g>

  <!-- Top-right quick caption box -->
  <rect x="524" y="24" width="212" height="58" fill="#ffffff" stroke="#e2dfd5"/>
  <text x="534" y="40" font-family="system-ui,sans-serif" font-size="9" fill="#15130f">① Receptor: cartoon gris claro (100%)</text>
  <text x="534" y="54" font-family="system-ui,sans-serif" font-size="9" fill="#15130f">② Ligando CPK + etiquetas de contacto</text>
  <text x="534" y="68" font-family="system-ui,sans-serif" font-size="9" fill="#15130f">③ Agua (HOH) oculta por omisión</text>
</svg>`,
};
