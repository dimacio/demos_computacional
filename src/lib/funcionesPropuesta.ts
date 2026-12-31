/**
 * Declaración de las tres funciones del modelo que registran propuestas
 * (issue #23). Vive aparte, sin dependencias, para que `server.ts` la importe
 * sin arrastrar los motores de cálculo.
 *
 * Son funciones que sólo REGISTRAN: ninguna tiene un campo para omitir una
 * declaración ni para aplicar nada.
 */

export const FUNCIONES_PROPUESTA = [
  {
    type: 'function' as const,
    name: 'proponer_ionizacion',
    description:
      'Registra una propuesta de estado de ionización para un compuesto: un estado por cada grupo ionizable detectado. Sólo queda registrada y pendiente de confirmación del usuario; no modifica ningún archivo ni ninguna declaración.',
    parameters: {
      type: 'object',
      properties: {
        fileId: { type: 'string', description: 'ID del archivo de ligando (SMILES o MOL) en el árbol.' },
        decisiones: {
          type: 'array',
          description: 'Un elemento por cada grupo ionizable detectado del compuesto; sin repetir grupos.',
          items: {
            type: 'object',
            properties: {
              grupo: { type: 'string', description: 'Tipo del grupo ionizable detectado, p. ej. acido_carboxilico o amina_primaria.' },
              estado: {
                type: 'string',
                enum: ['protonado', 'desprotonado', 'neutro'],
                description: 'Estado propuesto para ese grupo.',
              },
            },
            required: ['grupo', 'estado'],
          },
        },
        motivo: { type: 'string', description: 'Por qué se propone ese estado.' },
      },
      required: ['fileId', 'decisiones', 'motivo'],
    },
  },
  {
    type: 'function' as const,
    name: 'proponer_criterio',
    description:
      'Registra una propuesta de nuevo valor numérico para una clave que ya existe en el archivo de criterios de la campaña (p. ej. ionizacion.pH). Sólo queda registrada y pendiente de confirmación del usuario; no modifica el archivo. No se pueden proponer claves nuevas.',
    parameters: {
      type: 'object',
      properties: {
        clave: { type: 'string', description: 'Clave existente con la forma seccion.clave.' },
        valor: { type: 'number', description: 'Valor numérico propuesto.' },
        motivo: { type: 'string', description: 'Por qué se propone ese valor.' },
      },
      required: ['clave', 'valor', 'motivo'],
    },
  },
  {
    type: 'function' as const,
    name: 'proponer_regla',
    description:
      'Registra por escrito la idea de una regla de control nueva: qué controlar y qué error evitaría. Es sólo un pedido que queda en el registro de la campaña, pendiente de confirmación del usuario; no agrega ningún control.',
    parameters: {
      type: 'object',
      properties: {
        titulo: { type: 'string', description: 'Título corto de la regla.' },
        queControlar: { type: 'string', description: 'Qué se debería controlar.' },
        errorQueEvita: { type: 'string', description: 'Qué error evitaría ese control.' },
        motivo: { type: 'string', description: 'Por qué se propone.' },
      },
      required: ['titulo', 'queControlar', 'errorQueEvita', 'motivo'],
    },
  },
];
