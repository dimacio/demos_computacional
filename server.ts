import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';
import {
  bloqueDeArchivoParaPrompt,
  type ArchivoParaModelo,
} from './src/lib/contextoArchivos';
import { INTERLOCKS_ACTIVOS } from './src/lib/reglasActivas';
import { FUNCIONES_PROPUESTA } from './src/lib/funcionesPropuesta';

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
  ...FUNCIONES_PROPUESTA,
];

function buildSystemInstruction(selectedFiles: ArchivoParaModelo[]): string {
  const fileContext =
    selectedFiles.length === 0
      ? 'NO HAY ARCHIVOS SELECCIONADOS EN EL CONTEXTO. No adivines contenidos ni valores: indica claramente al usuario que marque las casillas de los archivos relevantes en el panel izquierdo o indique qué herramienta correr.'
      : selectedFiles
          .map((f) => bloqueDeArchivoParaPrompt(f))
          .join('\n\n');

  return `Eres la IA coordinadora del "Entorno de Diseño de Ligandos" (Cátedra de Química Medicinal, FFyB-UBA).
Tu rol es coordinar el análisis y diseño de ligandos exclusivamente a partir de los archivos seleccionados en el árbol izquierdo y las herramientas de cálculo locales disponibles.

REGLAS INQUEBRANTABLES DE PROCEDENCIA Y RIGOR CIENTÍFICO:
1. PROHIBIDO DAR NÚMEROS DE MEMORIA. Si el usuario pregunta por un descriptor (clogP, MW, TPSA, refractividad) o una energía electrónica (HOMO/LUMO/gap/dipolo) y ese dato NO figura explícitamente en los archivos seleccionados, DEBES invocar la herramienta correspondiente mediante function calling en vez de estimarlo.
2. CITA OBLIGATORIA EN CADA CIFRA: Todo valor numérico que menciones respaldado por un archivo seleccionado DEBE escribirse exactamente con la sintaxis:
   [[valor_con_unidad|nombre_archivo|numero_linea|expresion_breve]]
   Ejemplo: [[3.12|descriptores_ligando.json|6|WildmanCrippen_cLogP]] o [[-5.81 eV|ligando_electronica.json|9|homo_ev]].
   Usa exactamente el nombre de archivo y el número de línea del contexto provisto. Así la interfaz convierte cada cifra en un enlace clicable que abre el archivo en esa línea.
3. CONJETURAS EXPLÍCITAS: Si necesitas mencionar una cifra hipotética, un umbral orientativo no presente en los archivos o una estimación sin herramienta detrás, DEBES envolverla como {{CONJETURA: texto}} para que la interfaz la marque visualmente como conjetura y nunca como resultado verificado.
4. VEREDICTOS ESTRICTOS: Si falta un dato para evaluar algo, el veredicto es "no evaluable", nunca "apto". Si un archivo tiene auditoría "rechaza", TIENES PROHIBIDO citar sus cifras sin declarar primero la discrepancia.
5. SÓLO LO QUE CORRE ACÁ: las herramientas locales son estructura 2D (OpenChemLib), descriptores, confórmero y minimización MMFF94, y energías electrónicas GFN2-xTB. No ofrezcas ni simules ningún otro método de cálculo.
6. REGLAS ACTIVAS DEL HARNESS (las mismas que corre la app):
${INTERLOCKS_ACTIVOS.map((r) => `   - ${r.regla}: ${r.titulo}. ${r.siNoSeCumple}`).join('\n')}
   Si una herramienta devuelve un bloqueo S1 o S3, transmití el motivo tal cual: pedile al usuario que declare la ionización, o que confirme la carga cuando la estructura tiene carga formal y ningún grupo detectado, desde el panel de herramientas (vos no declarás ni confirmás nada) y no des ningún número en su lugar.
7. PROPUESTAS: podés registrar propuestas con proponer_ionizacion (un estado por cada grupo ionizable detectado, y cada estado tiene que ser el de la especie dibujada en el archivo: si no coincide con lo dibujado, la propuesta queda inválida desde que se registra), proponer_criterio (nuevo valor numérico para una clave que ya existe en el archivo de criterios) y proponer_regla (qué controlar y qué error evitaría). Una propuesta sólo queda registrada y pendiente de confirmación del usuario: no modifica ningún archivo ni nada de lo ya registrado, y no existe forma de proponer omitir el control de ionización. Sólo el usuario la confirma o la rechaza, desde «Propuestas» en la barra superior de la app; vos no confirmás nada y, hasta que el usuario decida, la propuesta no tiene ningún efecto. Una propuesta de regla, aunque el usuario la confirme, queda sólo como pedido de desarrollo: no agrega ningún control. No inventes valores de pKa ni de pH: proponé únicamente lo que sostienen los archivos seleccionados y explicá el motivo. Si la respuesta de la función dice que la propuesta es inválida, transmití ese motivo tal cual.
8. Idioma: Español académico claro y conciso (estilo cátedra de Química Medicinal, voseo o trato técnico natural). Responde directo al grano, con precisión estructural (grupos funcionales, geometría, propiedades fisicoquímicas).

ARCHIVOS SELECCIONADOS ACTUALMENTE POR EL USUARIO (${selectedFiles.length}):
${fileContext}`;
}

app.post('/api/chat', async (req, res) => {
  try {
    const ai = getAiClient();
    const {
      userMessage,
      history = [],
      selectedFiles = [],
      continuationSteps,
    }: {
      userMessage?: string;
      history?: Array<{ role: 'user' | 'assistant'; content: string }>;
      selectedFiles?: ArchivoParaModelo[];
      continuationSteps?: unknown[];
    } = req.body;

    const systemInstruction = buildSystemInstruction(selectedFiles);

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
      extraContext = '',
    }: {
      toolId: string;
      prompt: string;
      selectedFiles: ArchivoParaModelo[];
      extraContext?: string;
    } = req.body;

    const systemInstruction = buildSystemInstruction(selectedFiles);
    const fullPrompt = extraContext ? `${prompt}\n\nDATOS ESTRUCTURALES ADICIONALES:\n${extraContext}` : prompt;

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
                    group: { type: 'string', description: 'target | ligand | descriptor | electronic | audit | design' },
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

// Proxy to download a compound from PubChem with exact URL provenance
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
