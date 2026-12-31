import type { ReglaActiva } from './harnessContenido';

// Reglas del harness activas hoy (diseño 2026-12-31). Sin dependencias: la
// importan la lógica, el manual de ayuda y el prompt del servidor, para que la
// lista que ven el usuario y el modelo sea la misma que corre. S4–S9 no figuran
// hasta que exista el control que las aplique.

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
      'Geometría 3D, minimización y energías electrónicas no corren; el motivo nombra el grupo y los dos estados (dibujado y declarado) o las dos cargas. Una estructura con carga formal y sin grupos ionizables detectados (piridinio, amonio cuaternario) tampoco corre hasta que el usuario confirme su carga total en la ventana: queda como «sin grupos detectados; carga confirmada por el usuario». Una sal o mezcla con especies cargadas (más de un fragmento con carga formal, por ejemplo con su contraión) no se calcula y no admite constancia: se dibuja sólo el ion de interés.',
    gobierna: ['geometry_3d', 'minimize', 'electronic'],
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
    titulo: 'Sin convergencia (geometría MMFF94 o SCF de GFN2-xTB) no hay número',
    siNoSeCumple: 'La herramienta falla nombrando qué no convergió y no escribe ningún número.',
    gobierna: ['geometry_3d', 'minimize', 'electronic'],
  },
  {
    regla: 'R1',
    titulo:
      'Un experimento no se repite si cambiaron los criterios, el motor, la muestra o la ionización desde la corrida original, hasta que el usuario lo confirme viendo la lista',
    siNoSeCumple:
      'No corre ningún paso: la ventana lista cada diferencia con el valor registrado y el vigente, y sólo corre si el usuario confirma esa misma lista (la constancia queda en el experimento nuevo). La marca de «escrito por esta app» detecta ediciones a mano y archivos de otra campaña («origen no verificable»), pero no es una firma. Si la muestra ya no está, no se puede repetir. R1 no reemplaza a ningún control: cada paso de la repetición pasa por los que lo gobiernan hoy (S1 y S3 en geometría 3D, minimización y energías electrónicas; los descriptores no tienen ninguno). Se repite desde el inspector de un experimento: el chat no repite.',
    gobierna: ['repetir_experimento'],
  },
];
