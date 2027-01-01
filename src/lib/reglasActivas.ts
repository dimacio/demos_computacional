import type { ReglaActiva } from './harnessContenido';

// Reglas del harness activas hoy (diseño 2026-12-31 y, para S4–S9, diseño de la
// solvatación del mismo día). Sin dependencias: la importan la lógica, el manual
// de ayuda y el prompt del servidor, para que la lista que ven el usuario y el
// modelo sea la misma que corre. Cada regla de la lista tiene un control en el
// código; dónde corre cada una de S4–S9 está dicho en su entrada.

export interface InterlockActivo {
  regla: ReglaActiva;
  titulo: string;
  /** Qué pasa si no se cumple. */
  siNoSeCumple: string;
  /** Qué gobierna hoy (herramientas del catálogo, o el chat). */
  gobierna: string[];
}

export const INTERLOCKS_ACTIVOS: readonly InterlockActivo[] = [
  {
    regla: 'S1',
    titulo:
      'Estado de ionización declarado por compuesto y pH antes de calcular; la carga que reciben los motores es la declarada',
    siNoSeCumple:
      'Geometría 3D, minimización, energías electrónicas y solvatación no corren; el motivo nombra el grupo y los dos estados (dibujado y declarado) o las dos cargas. Una estructura con carga formal y sin grupos ionizables detectados (piridinio, amonio cuaternario) tampoco corre hasta que el usuario confirme su carga total en la ventana: queda como «sin grupos detectados; carga confirmada por el usuario». Una sal o mezcla con especies cargadas (más de un fragmento con carga formal, por ejemplo con su contraión) no se calcula y no admite constancia: se dibuja sólo el ion de interés. En la solvatación, además, el soluto y el solvente tienen que ser neutros (carga formal total 0) y de un solo fragmento, y el estado declarado del soluto también tiene que ser neutro: si no, el paso queda bloqueado por S1 nombrando cuál de los dos, sin número.',
    gobierna: ['geometry_3d', 'minimize', 'electronic', 'solvation'],
  },
  {
    regla: 'S2',
    titulo: 'Un archivo con discrepancias del auditor no se cita sin declararlas primero',
    siNoSeCumple:
      'Es una regla que la app le impone al modelo a través del contexto: las discrepancias viajan junto al archivo y el prompt le prohíbe citar sus cifras sin declararlas.',
    gobierna: ['chat'],
  },
  {
    regla: 'S3',
    titulo: 'Sin convergencia (geometría MMFF94, SCF de GFN2-xTB o el cálculo cuántico de openCOSMO-RS) no hay número',
    siNoSeCumple:
      'La herramienta falla nombrando qué no convergió y no escribe ningún número. En openCOSMO-RS la señal es el mensaje de error que registra occjs durante el cálculo (la librería no informa la convergencia de otra forma).',
    gobierna: ['geometry_3d', 'minimize', 'electronic', 'solvation'],
  },
  {
    regla: 'R1',
    titulo:
      'Un experimento no se repite si cambiaron los criterios, el motor, la muestra o la ionización desde la corrida original, hasta que el usuario lo confirme viendo la lista',
    siNoSeCumple:
      'No corre ningún paso: la ventana lista cada diferencia con el valor registrado y el vigente, y sólo corre si el usuario confirma esa misma lista (la constancia queda en el experimento nuevo). La marca de «escrito por esta app» detecta ediciones a mano y archivos de otra campaña («origen no verificable»), pero no es una firma. Si la muestra ya no está, no se puede repetir. En un paso solvation también compara la huella del archivo de cada solvente; si el solvente ya no está en la campaña, no se puede repetir. R1 no reemplaza a ningún control: cada paso de la repetición pasa por los que esta lista declara para su herramienta. Se repite desde el inspector de un experimento: el chat no repite.',
    gobierna: ['repetir_experimento'],
  },
  // S4–S9: título («qué exige») y el comienzo de «qué pasa si no se cumple» («cómo se impone») copiados del cuadro
  // de reglas de docs/superpowers/specs/2026-12-31-solvatacion-design.md; lo que sigue precisa lo que corre.
  {
    // Control: armarOrdenamiento en src/lib/solvatacion/ordenamiento.ts.
    regla: 'S4',
    titulo:
      'Un ordenamiento sólo compara pasos con el mismo soluto (huella del archivo), la misma temperatura, el mismo método y base, los mismos parámetros de confórmero y el mismo motor (nombre y versión)',
    siNoSeCumple:
      'solvent_order se niega y nombra el paso y el campo que difiere. También compara, en cada paso, lo que dice su registro con lo que dice su archivo de salida, y exige que el soluto sea la muestra del experimento. Con menos de dos solventes distintos con resultado también se niega. El paso del ordenamiento queda bloqueado, sin archivo ni número.',
    gobierna: ['solvent_order'],
  },
  {
    // Control: textoConformeros en src/lib/calculos.ts (cada salida) y armarOrdenamiento (lo compara y lo copia).
    regla: 'S5',
    titulo: 'Se declara qué se hizo con los confórmeros: «un confórmero por molécula, MMFF94, semilla N»',
    siNoSeCumple:
      'El texto va en cada salida y en el ordenamiento, generado de los parámetros registrados (también dice el tope de iteraciones). Si el texto de una salida no es el que corresponde a sus parámetros, el ordenamiento se niega por S4.',
    gobierna: ['solvation', 'solvent_order'],
  },
  {
    // Control: armarOrdenamiento (contra resultadosDeReferencia() y los motores instalados).
    regla: 'S6',
    titulo:
      'El ordenamiento sólo se ofrece si el caso de referencia fue calculado con el mismo motor (nombre y versión) y la misma configuración que los pasos que se ordenan',
    siNoSeCumple:
      'Si no coincide, solvent_order se niega y dice qué versión validó y cuál corre. El resultado del caso de referencia (Spearman y Kendall de cada conjunto) va escrito en todo ordenamiento. Los motores registrados en los pasos tienen que ser los instalados y, además, iguales a los del resultado de referencia de cada conjunto, con la misma configuración, semilla y tope de iteraciones: un experimento viejo no se vuelve a ordenar después de actualizar el motor (hay que volver a calcular sus pasos). Por eso, desde el panel, «Ordenar» deja afuera los pasos calculados con otro motor, otra configuración o a otra temperatura que la escrita, y los nombra con su motivo; en un método, la lista de pasos es explícita y S4 rechaza la mezcla. Si la app no trae ningún resultado de referencia calculado, no ordena. No hay un umbral de correlación: el número se muestra para que lo juzgue quien lee.',
    gobierna: ['solvent_order'],
  },
  {
    // Control: armarOrdenamiento (dominio y fueraDeDominio, desde CONJUNTOS).
    regla: 'S7',
    titulo:
      'Todo ordenamiento declara el dominio validado: dos solutos neutros (paracetamol, antraceno), elementos C, H, N, O en el soluto, los solventes de esas dos tablas, un confórmero, y los peores casos conocidos',
    siNoSeCumple:
      'Texto fijo generado desde los datos de referencia; si el soluto tiene un elemento fuera de C, H, N, O o el solvente no está en las tablas, el ordenamiento lo dice en una línea de «fuera del dominio validado» (no bloquea). Es una regla que declara: el ordenamiento se arma igual.',
    gobierna: ['solvent_order'],
  },
  {
    // Control: leerConjunto en src/lib/solvatacion/referencia.ts (lee los datos empaquetados al cargar la app).
    regla: 'S8',
    titulo: 'Todo dato experimental lleva fuente (DOI), tabla, temperatura, unidad y forma sólida',
    siNoSeCumple:
      'El lector de datos de referencia rechaza una fila a la que le falte alguno. La fuente, la tabla, la temperatura, la unidad y la forma sólida van una vez por conjunto, y cada fila lleva solvente, SMILES y valor: un conjunto al que le falte cualquiera de ellos se rechaza al cargar el módulo de los datos de referencia, con un error que nombra el conjunto y el campo, y la app no carga: no hay forma de ordenar con un dato incompleto.',
    gobierna: ['solvent_order'],
  },
  {
    // Control: el formato del experimento (src/lib/experimentos/formato.ts) y el ordenamiento.
    regla: 'S9',
    titulo: 'El solvente se identifica por SMILES además del nombre',
    siNoSeCumple:
      'El paso registra nombre, SMILES canónico y huella del archivo del solvente; S4 compara por SMILES canónico. Un paso solvation sin esos datos no se lee. En un método el solvente se busca en la campaña por su SMILES canónico, nunca por el nombre, y el ordenamiento reconoce por SMILES canónico el mismo solvente escrito de dos formas.',
    gobierna: ['solvation', 'solvent_order'],
  },
];
