import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.use(express.json({ limit: '25mb' }));

// Cross-origin isolation headers (COOP/COEP) required for SharedArrayBuffer / WASM engines (§8)
app.use((_req, res, next) => {
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Embedder-Policy', 'credentialless');
  next();
});

const MODEL_ID = 'gemini-helium';

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY no está configurada en el entorno del servidor.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

const CHEMISTRY_TOOLS = [
  {
    type: 'function' as const,
    name: 'run_descriptors',
    description:
      'Calcula descriptores fisicoquímicos reales (masa molecular, clogP, TPSA, refractividad molar, HBD, HBA, enlaces rotables) a partir de un archivo de ligando SMILES/MOL del árbol.',
    parameters: {
      type: 'object',
      properties: {
        fileId: { type: 'string', description: 'ID del archivo de ligando (SMILES o MOL) en el árbol.' },
      },
      required: ['fileId'],
    },
  },
  {
    type: 'function' as const,
    name: 'run_geometry_3d',
    description: 'Genera un confórmero 3D relajado (MMFF94) a partir de un archivo SMILES/2D del árbol.',
    parameters: {
      type: 'object',
      properties: {
        fileId: { type: 'string', description: 'ID del archivo de ligando 2D/SMILES.' },
      },
      required: ['fileId'],
    },
  },
  {
    type: 'function' as const,
    name: 'run_minimize',
    description: 'Minimiza la geometría 3D de un ligando y reporta energía inicial, final y ΔE.',
    parameters: {
      type: 'object',
      properties: {
        fileId: { type: 'string', description: 'ID del archivo 3D o SMILES del ligando.' },
      },
      required: ['fileId'],
    },
  },
  {
    type: 'function' as const,
    name: 'run_electronic',
    description: 'Calcula energías electrónicas (HOMO, LUMO, gap HOMO-LUMO y momento dipolar) para un ligando.',
    parameters: {
      type: 'object',
      properties: {
        fileId: { type: 'string', description: 'ID del archivo de ligando.' },
      },
      required: ['fileId'],
    },
  },
  {
    type: 'function' as const,
    name: 'run_prepare_pdbqt',
    description: 'Prepara un archivo PDBQT con las cargas parciales que percibe Open Babel (declaradas en cabecera como Gasteiger; son idénticas al modelo Gasteiger de Open Babel en moléculas neutras pero en iones difieren de él, hasta 0,31 e medidos) y árbol de torsiones.',
    parameters: {
      type: 'object',
      properties: {
        fileId: { type: 'string', description: 'ID del archivo de ligando.' },
      },
      required: ['fileId'],
    },
  },
  {
    type: 'function' as const,
    name: 'run_docking',
    description: 'Ejecuta docking molecular (scoring tipo Vina) de un ligando contra un receptor dentro de una caja definida y genera un archivo .dlg.',
    parameters: {
      type: 'object',
      properties: {
        ligandFileId: { type: 'string', description: 'ID del archivo de ligando (PDBQT, MOL o SMILES).' },
        receptorFileId: { type: 'string', description: 'ID del archivo del receptor PDB.' },
        boxFileId: { type: 'string', description: 'ID del archivo de definición de caja de docking.' },
      },
      required: ['ligandFileId', 'receptorFileId', 'boxFileId'],
    },
  },
  {
    type: 'function' as const,
    name: 'run_read_results',
    description: 'Analiza un archivo .dlg generando clusters por RMSD, poblaciones y pose elegida.',
    parameters: {
      type: 'object',
      properties: {
        dlgFileId: { type: 'string', description: 'ID del archivo .dlg a analizar.' },
      },
      required: ['dlgFileId'],
    },
  },
  {
    type: 'function' as const,
    name: 'run_interactions',
    description: 'Detecta interacciones no covalentes (puentes de H, hidrofóbicos, π–π, halógenos y puentes salinos) entre la pose elegida y el receptor.',
    parameters: {
      type: 'object',
      properties: {
        dlgFileId: { type: 'string', description: 'ID del archivo .dlg con las poses.' },
        receptorFileId: { type: 'string', description: 'ID del archivo PDB del receptor.' },
      },
      required: ['dlgFileId', 'receptorFileId'],
    },
  },
  {
    type: 'function' as const,
    name: 'run_contact_map',
    description: 'Construye la matriz de contactos ligando × residuo del receptor con distancias exactas en Å.',
    parameters: {
      type: 'object',
      properties: {
        dlgFileId: { type: 'string', description: 'ID del archivo .dlg.' },
        receptorFileId: { type: 'string', description: 'ID del archivo PDB del receptor.' },
      },
      required: ['dlgFileId', 'receptorFileId'],
    },
  },
  {
    type: 'function' as const,
    name: 'run_compare_null',
    description: 'Compara el docking del sitio activo contra un control nulo, auditando centros de caja desde el contenido del archivo y emitiendo un veredicto triestado.',
    parameters: {
      type: 'object',
      properties: {
        activeDlgFileId: { type: 'string', description: 'ID del archivo .dlg del sitio activo.' },
        nullDlgFileId: { type: 'string', description: 'ID del archivo .dlg del control nulo.' },
      },
      required: ['activeDlgFileId', 'nullDlgFileId'],
    },
  },
  {
    type: 'function' as const,
    name: 'run_rank_ligands',
    description:
      'Construye el ranking de todos los archivos .dlg del sitio activo calculando LE = ΔG/HA, correlación de Spearman ρ(ΔG, HA) (Interlock #6) y verificando presencia y convergencia de control nulo (Interlock #7).',
    parameters: {
      type: 'object',
      properties: {},
    },
  },
  {
    type: 'function' as const,
    name: 'get_interlocks_status',
    description:
      'Consulta el estado estructurado actual de los ocho interlocks de la campaña (protonación, auditoría nombre vs contenido, distancia al sitio catalítico, validez de controles positivos, sesgo de tamaño Spearman ρ, ausencia de caja nula y réplicas/asimetrías de resultados externos).',
    parameters: {
      type: 'object',
      properties: {},
    },
  },
];

interface FileCitationPolicyPayload {
  citable: boolean;
  mustDeclareDiscrepancy: boolean;
  blockedReason?: string;
  warnings: string[];
}

interface SelectedFilePayload {
  id: string;
  name: string;
  kind: string;
  sha256: string;
  origin: string;
  auditVerdict: string;
  auditFindings: string[];
  numberedPreview: string;
  citationPolicy?: FileCitationPolicyPayload;
}

interface InterlocksSummaryPayload {
  catalyticResidueDeclared?: boolean;
  catalyticResidueLabel?: string;
  coCrystalWarnings?: string[];
  rankingHasNullControl?: boolean;
  rankingActiveCount?: number;
  rankingNullCount?: number;
  rankingSpearmanRhoSize?: number | null;
  rankingSizeBiasAlert?: boolean;
  invalidPositiveControls?: Array<{ fileName: string; reason: string }>;
  incompleteProtonationFiles?: string[];
  nonPhysicalPoseFiles?: Array<{ fileName: string; minDistance: number; clashCount: number }>;
  nonConvergentNullFiles?: string[];
  rankingConvergentNullCount?: number;
  externalMissingReplicates?: string[];
  externalSingleReplicateFiles?: string[];
  externalAsymmetries?: Array<{ message: string }>;
  rejectedFiles?: Array<{ fileName: string; discrepancies: string[] }>;
}

function formatInterlocksBlock(interlocks?: InterlocksSummaryPayload): string {
  if (!interlocks) return '';
  const lines: string[] = ['ESTADO ACTUAL DE LOS 9 INTERLOCKS DE LA CAMPAÑA (LEER ANTES DE RESPONDER):'];
  lines.push(
    `- I1 Protonación no declarada: ${
      interlocks.incompleteProtonationFiles?.length
        ? interlocks.incompleteProtonationFiles.join(', ')
        : 'ninguno'
    }`
  );
  lines.push(
    `- I2 Discrepancias etiqueta vs. contenido (RECHAZA): ${
      interlocks.rejectedFiles?.length
        ? interlocks.rejectedFiles.map((r) => `${r.fileName} (${r.discrepancies.join('; ')})`).join(' | ')
        : 'ninguna'
    }`
  );
  lines.push(
    `- I3 Sitio catalítico declarado: ${
      interlocks.catalyticResidueDeclared ? interlocks.catalyticResidueLabel : 'SIN DECLARAR (no evaluable)'
    }${
      interlocks.coCrystalWarnings?.length
        ? ` | ALERTAS >15 Å: ${interlocks.coCrystalWarnings.join(' | ')}`
        : ''
    }`
  );
  lines.push(
    `- I4 Controles positivos incoherentes (> 2 órdenes de magnitud): ${
      interlocks.invalidPositiveControls?.length
        ? interlocks.invalidPositiveControls.map((p) => `${p.fileName}: ${p.reason}`).join(' | ')
        : 'ninguno'
    }`
  );
  lines.push(
    `- I6 Sesgo de tamaño (Spearman ρ ΔG vs HA): ${
      interlocks.rankingSpearmanRhoSize !== null && interlocks.rankingSpearmanRhoSize !== undefined
        ? `${interlocks.rankingSpearmanRhoSize.toFixed(3)}${
            interlocks.rankingSizeBiasAlert ? ' [ALERTA |ρ| > 0,5: el ranking está dominado por el tamaño; ordenar por LE]' : ' [OK]'
          }`
        : 'N < 3 ligandos'
    }`
  );
  lines.push(
    `- I7 Caja de control nulo: ${
      interlocks.rankingHasNullControl
        ? `convergente (${interlocks.rankingConvergentNullCount ?? interlocks.rankingNullCount ?? 0} nulo convergente vs ${interlocks.rankingActiveCount ?? 0} activo)`
        : interlocks.nonConvergentNullFiles?.length
        ? `NO CONVERGE (${interlocks.nonConvergentNullFiles.join(', ')}) — control nulo no evaluable: el docking no converge ahí (NO cuenta como aprobado)`
        : `AUSENTE (${interlocks.rankingActiveCount ?? 0} activo, 0 nulo) — sin control de sitio`
    }`
  );
  lines.push(
    `- I8 Resultados externos: sin réplicas (BLOQUEADOS para cita): ${
      interlocks.externalMissingReplicates?.length
        ? interlocks.externalMissingReplicates.join(', ')
        : 'ninguno'
    } | única réplica (n=1): ${
      interlocks.externalSingleReplicateFiles?.length
        ? interlocks.externalSingleReplicateFiles.join(', ')
        : 'ninguno'
    }${
      interlocks.externalAsymmetries?.length
        ? ` | ASIMETRÍA >20%: ${interlocks.externalAsymmetries.map((a) => a.message).join(' | ')}`
        : ''
    }`
  );
  lines.push(
    `- I9 Distancias físicamente posibles (< 2,2 Å = pose no física): ${
      interlocks.nonPhysicalPoseFiles?.length
        ? interlocks.nonPhysicalPoseFiles
            .map((p) => `${p.fileName} (d_min=${p.minDistance.toFixed(2)} Å, ${p.clashCount} choques — pose no física: interpenetra el receptor)`)
            .join(' | ')
        : 'ninguna interpenetración detectada'
    }`
  );
  return lines.join('\n');
}

function buildSystemInstruction(
  selectedFiles: SelectedFilePayload[],
  interlocks?: InterlocksSummaryPayload
): string {
  const fileContext =
    selectedFiles.length === 0
      ? 'NO HAY ARCHIVOS SELECCIONADOS EN EL CONTEXTO. No adivines contenidos ni valores: indica claramente al usuario que marque las casillas de los archivos relevantes en el panel izquierdo o indique qué herramienta correr.'
      : selectedFiles
          .map((f) => {
            const policyTag = f.citationPolicy
              ? !f.citationPolicy.citable
                ? `POLÍTICA DE CITA: BLOQUEADO (${f.citationPolicy.blockedReason ?? 'Interlock activo'}) — PROHIBIDO CITAR CIFRAS DE ESTE ARCHIVO.\n`
                : f.citationPolicy.mustDeclareDiscrepancy
                ? `POLÍTICA DE CITA: PROHIBIDO CITAR SIN DECLARAR DISCREPANCIA (${f.citationPolicy.warnings.join(' | ')})\n`
                : f.citationPolicy.warnings.length > 0
                ? `ALERTAS DE INTERLOCK EN ESTE ARCHIVO: ${f.citationPolicy.warnings.join(' | ')}\n`
                : ''
              : '';
            return (
              `=== ARCHIVO: ${f.name} (id=${f.id}, tipo=${f.kind}, sha256=${f.sha256.slice(0, 12)}, origen=${f.origin}, auditoría=${f.auditVerdict}) ===\n` +
              policyTag +
              (f.auditFindings.length > 0 ? `Hallazgos de auditoría: ${f.auditFindings.join(' | ')}\n` : '') +
              `${f.numberedPreview}`
            );
          })
          .join('\n\n');

  const interlocksBlock = formatInterlocksBlock(interlocks);

  return `Eres la IA coordinadora del "Entorno de Diseño de Ligandos" (Cátedra de Química Medicinal, FFyB-UBA).
Tu rol es coordinar el análisis y diseño de ligandos exclusivamente a partir de los archivos seleccionados en el árbol izquierdo y las herramientas de cálculo locales disponibles.

REGLAS INQUEBRANTABLES DE PROCEDENCIA, LOS 9 INTERLOCKS Y RIGOR CIENTÍFICO:
1. PROHIBIDO DAR NÚMEROS DE MEMORIA. Si el usuario pregunta por un descriptor (clogP, MW, TPSA, refractividad), energía electrónica (HOMO/LUMO/gap/dipolo), energía de docking, población de cluster, distancia a un residuo (por ejemplo al brazo 162-167), interacciones, ranking o comparación contra control nulo, y ese dato NO figura explícitamente en los archivos seleccionados, DEBES invocar la herramienta correspondiente mediante function calling en vez de estimarlo.
2. CITA OBLIGATORIA EN CADA CIFRA: Todo valor numérico que menciones respaldado por un archivo seleccionado DEBE escribirse exactamente con la sintaxis:
   [[valor_con_unidad|nombre_archivo|numero_linea|expresion_breve]]
   Ejemplo: [[-8.42 kcal/mol|docking_sitio_activo.dlg|14|cluster1_min_energy]] o [[3.12|descriptores_ligando.json|6|WildmanCrippen_cLogP]].
   Usa exactamente el nombre de archivo y el número de línea del contexto provisto. Así la interfaz convierte cada cifra en un enlace clicable que abre el archivo en esa línea.
3. CONJETURAS EXPLÍCITAS: Si necesitas mencionar una cifra hipotética, un umbral orientativo no presente en los archivos o una estimación sin herramienta detrás, DEBES envolverla como {{CONJETURA: texto}} para que la interfaz la marque visualmente como conjetura y nunca como resultado verificado.
4. VEREDICTOS ESTRICTOS: Si falta un dato para evaluar un control, el veredicto es "no evaluable", nunca "apto". Si falla un control, nombra explícitamente cuál falló en esas palabras (nunca un "no apto" genérico).
5. ORIGEN POR CONTENIDO Y LOS 9 INTERLOCKS:
   - I9 (Distancias < 2,2 Å): Si una pose tiene distancias entre átomos no enlazados menores a 2,2 Å, DEBES declararla "pose no física: interpenetra el receptor" y nunca aprobarla.
   - I7(b) (Control nulo que no converge): Si ningún cluster del .dlg nulo llega al 10 %, DEBES indicar "control nulo no evaluable: el docking no converge ahí" y nunca contarlo como aprobado.
   - I8 (Réplicas): Si un archivo tiene POLÍTICA DE CITA: BLOQUEADO, TIENES PROHIBIDO citar números suyos: indica qué campos faltan (n, estadístico, longitud en ns). Si n = 1, aclara que es muestra de tamaño uno.
   - I2 / I4: Si un archivo tiene auditoría "rechaza" o control positivo "ΔG incoherente con la actividad conocida" (> 2 órdenes de magnitud), TIENES PROHIBIDO citar sus cifras sin declarar primero la falla.
   - I6 (Sesgo de tamaño): Si |ρ| > 0,5, advierte "el ranking está dominado por el tamaño; ordenar por LE" y reporta LE = ΔG / HA.
6. Idioma: Español académico claro y conciso (estilo cátedra de Química Medicinal, voseo o trato técnico natural). Responde directo al grano, con precisión estructural (residuos, distancias, interacciones, grupos funcionales).

${interlocksBlock ? interlocksBlock + '\n\n' : ''}ARCHIVOS SELECCIONADOS ACTUALMENTE POR EL USUARIO (${selectedFiles.length}):
${fileContext}`;
}

app.post('/api/chat', async (req, res) => {
  try {
    const ai = getAiClient();
    const {
      userMessage,
      history = [],
      selectedFiles = [],
      interlocks,
      continuationSteps,
    }: {
      userMessage?: string;
      history?: Array<{ role: 'user' | 'assistant'; content: string }>;
      selectedFiles?: SelectedFilePayload[];
      interlocks?: InterlocksSummaryPayload;
      continuationSteps?: unknown[];
    } = req.body;

    const systemInstruction = buildSystemInstruction(selectedFiles, interlocks);

    // Build stateless turn input preserving prior conversation and any tool continuation steps
    const inputSteps: unknown[] = [];
    for (const msg of history.slice(-10)) {
      if (msg.role === 'user') {
        inputSteps.push({
          type: 'user_input',
          content: [{ type: 'text', text: msg.content }],
        });
      } else {
        inputSteps.push({
          type: 'model_output',
          content: [{ type: 'text', text: msg.content }],
        });
      }
    }

    if (userMessage) {
      inputSteps.push({
        type: 'user_input',
        content: [{ type: 'text', text: userMessage }],
      });
    }

    if (Array.isArray(continuationSteps) && continuationSteps.length > 0) {
      inputSteps.push(...continuationSteps);
    }

    const interaction = await ai.interactions.create({
      model: MODEL_ID,
      input: inputSteps as Parameters<typeof ai.interactions.create>[0]['input'],
      system_instruction: systemInstruction,
      tools: CHEMISTRY_TOOLS,
      generation_config: {
        thinking_level: 'low',
      },
      store: false,
    });

    const steps = (interaction.steps ?? []) as Array<Record<string, unknown>>;
    const functionCalls = steps.filter((s) => s.type === 'function_call');

    if (functionCalls.length > 0) {
      return res.json({
        status: 'tool_calls',
        calls: functionCalls.map((fc) => ({
          id: fc.id,
          name: fc.name,
          arguments: fc.arguments,
        })),
        modelSteps: steps,
      });
    }

    return res.json({
      status: 'completed',
      text: interaction.output_text ?? 'No se generó respuesta de texto.',
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Error inesperado al contactar a la IA.';
    console.error('[/api/chat error]', err);
    res.status(500).json({ error: message });
  }
});

app.post('/api/agent', async (req, res) => {
  try {
    const ai = getAiClient();
    const {
      toolId,
      prompt,
      selectedFiles = [],
      interlocks,
      extraContext = '',
    }: {
      toolId: string;
      prompt: string;
      selectedFiles: SelectedFilePayload[];
      interlocks?: InterlocksSummaryPayload;
      extraContext?: string;
    } = req.body;

    const systemInstruction = buildSystemInstruction(selectedFiles, interlocks);
    const fullPrompt = extraContext ? `${prompt}\n\nDATOS ESTRUCTURALES ADICIONALES:\n${extraContext}` : prompt;

    if (toolId === 'propose_modifications') {
      const interaction = await ai.interactions.create({
        model: MODEL_ID,
        input: fullPrompt,
        system_instruction:
          systemInstruction +
          '\n\nDevuelve estrictamente JSON válido siguiendo el esquema solicitado. Todos los SMILES propuestos deben ser químicamente válidos, realistas y sintéticamente accesibles en química medicinal, derivados del ligando base.',
        generation_config: { thinking_level: 'medium' },
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              summary: { type: 'string', description: 'Diagnóstico estructural breve citando archivos y distancias con sintaxis [[valor|archivo|linea|expr]].' },
              targetRegionDiagnosis: { type: 'string', description: 'Qué le falta al ligando actual para alcanzar el sub-bolsillo objetivo (ej. brazo 162-167).' },
              proposals: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    name: { type: 'string', description: 'Nombre corto del análogo (ej. Análogo 1 — extensión amida hacia Glu166).' },
                    smiles: { type: 'string', description: 'SMILES canónico y químicamente válido derivado del ligando original.' },
                    modificationVector: { type: 'string', description: 'Posición o sustituyente modificado respecto al ligando base.' },
                    targetResidues: {
                      type: 'array',
                      items: { type: 'string' },
                      description: 'Residuos objetivo (ej. Glu166, Leu167, Met165).',
                    },
                    gainedInteraction: { type: 'string', description: 'Tipo de contacto concreto que busca ganar y geometría esperada.' },
                    riskOfLoss: { type: 'string', description: 'Qué contacto existente, propiedad ADME o penalización entrópica se arriesga a perder.' },
                    structuralRationale: { type: 'string', description: 'Justificación detallada en química medicinal citando archivos de entrada.' },
                  },
                  required: [
                    'name',
                    'smiles',
                    'modificationVector',
                    'targetResidues',
                    'gainedInteraction',
                    'riskOfLoss',
                    'structuralRationale',
                  ],
                },
              },
            },
            required: ['summary', 'targetRegionDiagnosis', 'proposals'],
          },
        },
      });

      const rawJson = interaction.output_text?.trim() || '{}';
      return res.json({ status: 'completed', format: 'json', data: JSON.parse(rawJson) });
    }

    if (toolId === 'notebook_mindmap') {
      const interaction = await ai.interactions.create({
        model: MODEL_ID,
        input: fullPrompt,
        system_instruction:
          systemInstruction +
          '\n\nDevuelve estrictamente JSON con nodos y aristas para un mapa mental técnico de la campaña de diseño de ligandos, citando archivos de origen.',
        generation_config: { thinking_level: 'low' },
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              title: { type: 'string' },
              centralTopic: { type: 'string' },
              nodes: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    id: { type: 'string' },
                    label: { type: 'string' },
                    group: { type: 'string', description: 'target | ligand | docking | interaction | audit | design' },
                    detail: { type: 'string' },
                    sourceFile: { type: 'string' },
                  },
                  required: ['id', 'label', 'group', 'detail'],
                },
              },
              edges: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    from: { type: 'string' },
                    to: { type: 'string' },
                    relation: { type: 'string' },
                  },
                  required: ['from', 'to', 'relation'],
                },
              },
            },
            required: ['title', 'centralTopic', 'nodes', 'edges'],
          },
        },
      });

      const rawJson = interaction.output_text?.trim() || '{}';
      return res.json({ status: 'completed', format: 'json', data: JSON.parse(rawJson) });
    }

    // Standard notebook markdown agents (Resumen, Informe, Guía de estudio, Línea de tiempo, Preguntas frecuentes)
    const interaction = await ai.interactions.create({
      model: MODEL_ID,
      input: fullPrompt,
      system_instruction: systemInstruction,
      generation_config: { thinking_level: 'low' },
      store: false,
    });

    return res.json({
      status: 'completed',
      format: 'markdown',
      text: interaction.output_text ?? '',
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Error al ejecutar el agente.';
    console.error('[/api/agent error]', err);
    res.status(500).json({ error: message });
  }
});

// Proxy to download real structures from RCSB PDB with exact URL provenance
app.get('/api/fetch-pdb/:pdbId', async (req, res) => {
  try {
    const pdbId = String(req.params.pdbId || '')
      .trim()
      .toUpperCase();
    if (!/^[0-9][A-Z0-9]{3}$/.test(pdbId)) {
      return res.status(400).json({ error: 'Código PDB inválido. Debe tener 4 caracteres (ej. 6LU7, 7BQY, 1HSG).' });
    }
    const sourceUrl = `https://files.rcsb.org/download/${pdbId}.pdb`;
    const response = await fetch(sourceUrl);
    if (!response.ok) {
      return res.status(response.status).json({ error: `RCSB PDB respondió ${response.status} para ${pdbId}.` });
    }
    const arrayBuffer = await response.arrayBuffer();
    // Cap raw PDB preview if massive (> 3MB) while preserving valid lines cleanly
    const bytes = new Uint8Array(arrayBuffer);
    const base64 = Buffer.from(bytes).toString('base64');
    res.json({
      fileName: `${pdbId}.pdb`,
      sourceUrl,
      base64,
      byteLength: bytes.byteLength,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'No se pudo descargar desde RCSB PDB.';
    res.status(502).json({ error: message });
  }
});

// Proxy to download real ligand SMILES from PubChem with exact URL provenance
app.get('/api/fetch-pubchem', async (req, res) => {
  try {
    const query = String(req.query.q || '').trim();
    if (!query || query.length > 120) {
      return res.status(400).json({ error: 'Ingresá un nombre de compuesto o CID válido de PubChem.' });
    }
    const isCid = /^\d+$/.test(query);
    const pathSegment = isCid ? `cid/${encodeURIComponent(query)}` : `name/${encodeURIComponent(query)}`;
    const sourceUrl = `https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/${pathSegment}/property/CanonicalSMILES,ConnectivitySMILES,IUPACName,MolecularFormula/JSON`;
    const response = await fetch(sourceUrl);
    if (!response.ok) {
      return res.status(response.status).json({ error: `PubChem no encontró el compuesto "${query}" (${response.status}).` });
    }
    const payload = (await response.json()) as {
      PropertyTable?: {
        Properties?: Array<{
          CID?: number;
          CanonicalSMILES?: string;
          ConnectivitySMILES?: string;
          IUPACName?: string;
          MolecularFormula?: string;
        }>;
      };
    };
    const prop = payload.PropertyTable?.Properties?.[0];
    const smiles = prop?.CanonicalSMILES || prop?.ConnectivitySMILES;
    if (!smiles) {
      return res.status(404).json({ error: `PubChem no devolvió SMILES para "${query}".` });
    }
    const cleanName = query.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
    const content = `${smiles}\t${query}\n# PubChem CID: ${prop?.CID ?? 'N/D'}\n# IUPAC: ${prop?.IUPACName ?? 'N/D'}\n# Fórmula: ${prop?.MolecularFormula ?? 'N/D'}\n# Fuente: ${sourceUrl}\n`;
    res.json({
      fileName: `${cleanName || `cid_${prop?.CID}`}.smi`,
      sourceUrl,
      smiles,
      cid: prop?.CID,
      content,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'No se pudo consultar PubChem.';
    res.status(502).json({ error: message });
  }
});

async function startServer() {
  const PORT = 3000;
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Entorno de Diseño de Ligandos escuchando en http://0.0.0.0:${PORT}`);
  });
}

startServer();
