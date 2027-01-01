/**
 * Catálogo de herramientas que la app ofrece y el único archivo que precarga en
 * una campaña nueva (el manual de ayuda). Antes era `tpCampaign.ts` y armaba la
 * campaña de demostración del TP, que se fue en el recorte del issue #19.
 */
import { ToolDefinition, WorkspaceFile } from '../types/workspace';
import { auditFileContent, computeSha256, textToBytes } from '../lib/provenance';
import { HELP_MANUAL_FILENAME, buildStandaloneHelpHtml } from './helpManual';

export async function createHelpManualFile(now = new Date().toISOString()): Promise<WorkspaceFile> {
  const htmlText = buildStandaloneHelpHtml();
  const bytes = textToBytes(htmlText);
  const sha256 = await computeSha256(bytes);
  const audit = auditFileContent(HELP_MANUAL_FILENAME, 'help_manual', bytes);
  return {
    id: 'f_manual_ayuda_chm',
    name: HELP_MANUAL_FILENAME,
    kind: 'help_manual',
    bytes,
    byteLength: bytes.byteLength,
    sha256,
    createdAt: now,
    version: 1,
    origin: { type: 'preloaded', parentFileIds: [] },
    audit,
    selectedForContext: true,
  };
}

export const TOOL_CATALOG: ToolDefinition[] = [
  // === QUÍMICA COMPUTACIONAL (motores locales del navegador) ===
  {
    id: 'draw_smiles',
    name: 'Dibujar / pegar SMILES',
    shortDesc: 'Estructura 2D interactiva y archivo .smi trazado',
    category: 'chemistry',
    executionMode: 'local_browser',
    defaultPrompt:
      'Construir o pegar un SMILES válido para el ligando de estudio, verificar valencias con OpenChemLib, generar la representación 2D y guardarlo como archivo .smi en el árbol.',
    outputHint: 'nuevo_ligando.smi',
  },
  {
    id: 'geometry_3d',
    name: 'Geometría 3D',
    shortDesc: 'Confórmero relajado (MMFF94) en formato .mol',
    category: 'chemistry',
    executionMode: 'local_browser',
    defaultPrompt:
      'Generar un confórmero 3D a partir del ligando seleccionado y relajarlo con el campo de fuerzas MMFF94 de OpenChemLib; si la minimización no converge, la herramienta falla en vez de informar la geometría.',
    outputHint: '*_conf3d.mol',
  },
  {
    id: 'minimize',
    name: 'Minimizar',
    shortDesc: 'Geometría optimizada con registro de ΔE y RMSD',
    category: 'chemistry',
    executionMode: 'local_browser',
    defaultPrompt:
      'Optimizar la geometría 3D del ligando seleccionado con MMFF94 (OpenChemLib) y registrar energía inicial, final, ΔE y desplazamiento RMSD.',
    outputHint: '*_minimizado.mol',
  },
  {
    id: 'electronic',
    name: 'Energías electrónicas',
    shortDesc: 'HOMO, LUMO, gap y momento dipolar',
    category: 'chemistry',
    executionMode: 'local_browser',
    defaultPrompt:
      'Calcular niveles de orbitales frontera (HOMO, LUMO, gap HOMO-LUMO), dureza química y momento dipolar 3D para evaluar reactividad y polaridad del ligando.',
    outputHint: '*_electronica.json',
  },
  {
    id: 'descriptors',
    name: 'Descriptores',
    shortDesc: 'Masa, clogP, TPSA, refractividad y Lipinski',
    category: 'chemistry',
    executionMode: 'local_browser',
    defaultPrompt:
      'Calcular descriptores fisicoquímicos exactos (masa molecular, cLogP, TPSA, refractividad molar, HBD, HBA, enlaces rotables y criterio de Lipinski) sin estimaciones de memoria.',
    outputHint: '*_descriptores.json',
  },
  // Solvatación y ordenamiento: se usan desde su panel (soluto, temperatura, lista de solventes, cola con avance).
  // El chat no los lanza: server.ts no declara funciones para ellos.
  {
    id: 'solvation',
    name: 'Solvatación',
    shortDesc: 'RT ln γ del soluto en cada solvente elegido (openCOSMO-RS), de a un solvente por paso',
    category: 'chemistry',
    executionMode: 'local_browser',
    defaultPrompt:
      'Calcular con openCOSMO-RS (b3lyp/def2-svp, un confórmero MMFF94 por molécula) el rt_ln_gamma = residual + combinatorial del soluto en cada solvente elegido, a la temperatura indicada en K, un paso por solvente y de a uno por vez.',
    outputHint: '*_solv_<solvente>.json',
  },
  {
    id: 'solvent_order',
    name: 'Ordenar solventes',
    shortDesc: 'Ordenamiento de los solventes calculados para un soluto, de menor a mayor RT ln γ',
    category: 'chemistry',
    executionMode: 'local_browser',
    defaultPrompt:
      'Ordenar los pasos de solvatación del experimento del soluto a la temperatura indicada, de menor a mayor rt_ln_gamma (orden relativo entre solventes), bajo las reglas del ordenamiento de la tabla de reglas activas, con lo que se validó y el dominio validado.',
    outputHint: '*_ordenamiento.json',
  },

  // === HERRAMIENTAS DE CUADERNO (agentes de IA sobre las fuentes marcadas) ===
  {
    id: 'notebook_summary',
    name: 'Resumen',
    shortDesc: 'Síntesis ejecutiva con citas clicables de las fuentes',
    category: 'notebook',
    executionMode: 'ai_agent',
    defaultPrompt:
      'Elaborar una síntesis ejecutiva de las fuentes seleccionadas en el árbol: estado del ligando, descriptores fisicoquímicos, geometría 3D, propiedades electrónicas y próximos pasos experimentales/computacionales. Citar cada cifra con la sintaxis de procedencia.',
    outputHint: 'resumen_campana.md',
  },
  {
    id: 'notebook_report',
    name: 'Informe',
    shortDesc: 'Documento técnico largo del TP con trazabilidad completa',
    category: 'notebook',
    executionMode: 'ai_agent',
    defaultPrompt:
      'Redactar un informe completo de trabajo práctico de Química Medicinal (Introducción estructural, Metodología reproducible, Resultados de descriptores y de geometría 3D, Propiedades electrónicas y Conclusiones). Cada número debe citar su archivo y línea exacta.',
    outputHint: 'informe_tp_completo.md',
  },
  {
    id: 'notebook_study_guide',
    name: 'Guía de estudio',
    shortDesc: 'Preguntas y respuestas para la cátedra basadas en tus datos',
    category: 'notebook',
    executionMode: 'ai_agent',
    defaultPrompt:
      'Crear una guía de estudio para alumnos de la Cátedra de Química Medicinal (FFyB-UBA) con 8 preguntas conceptuales y prácticas directamente ancladas en los archivos seleccionados (qué informa cada descriptor fisicoquímico, qué significa el criterio de Lipinski, qué dice el gap HOMO-LUMO y hasta dónde llega un confórmero MMFF94), incluyendo respuestas modelo con citas.',
    outputHint: 'guia_estudio_catedra.md',
  },
  {
    id: 'notebook_timeline',
    name: 'Línea de tiempo',
    shortDesc: 'Cronología auditable de pasos, versiones y hashes',
    category: 'notebook',
    executionMode: 'ai_agent',
    defaultPrompt:
      'Construir la línea de tiempo cronológica de todo lo hecho en esta campaña a partir de los archivos seleccionados, detallando para cada hito el archivo de entrada, la herramienta aplicada, el artefacto generado, su veredicto de auditoría y qué decisión habilitó.',
    outputHint: 'linea_de_tiempo.md',
  },
  {
    id: 'notebook_mindmap',
    name: 'Mapa mental',
    shortDesc: 'Relaciones visuales interactivas entre conceptos y archivos',
    category: 'notebook',
    executionMode: 'ai_agent',
    defaultPrompt:
      'Extraer las relaciones clave entre el ligando, su estructura 2D y 3D, sus descriptores fisicoquímicos y sus propiedades electrónicas en un mapa mental estructurado con referencia a cada archivo fuente.',
    outputHint: 'mapa_mental.json',
  },
  {
    id: 'notebook_faq',
    name: 'Preguntas frecuentes',
    shortDesc: 'Dudas críticas que los archivos de la campaña contestan',
    category: 'notebook',
    executionMode: 'ai_agent',
    defaultPrompt:
      'Compilar las preguntas frecuentes críticas que un revisor o docente haría sobre esta campaña (convergencia de la minimización, discrepancias entre archivos, propiedades tipo fármaco y alcance de cada método) respondiendo estrictamente con evidencia citada de las fuentes seleccionadas o indicando «No verificable acá» si falta un dato.',
    outputHint: 'preguntas_frecuentes.md',
  },
];
