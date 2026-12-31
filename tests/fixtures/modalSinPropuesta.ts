import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { detectIonizableGroups } from '../../src/lib/interlocks';
import { DeclaracionIonizacionModal, type PedidoDeclaracionIonizacion } from '../../src/components/InterlockModals';

// Pedido fijo para comparar el marcado de la ventana de S1 sin propuesta con el
// que daba la versión anterior a la tarea 3 de issue #23 (commit ede6454).
export function pedidoAcetico(): PedidoDeclaracionIonizacion {
  return {
    fileName: 'acetico.smi',
    smiles: 'CC(=O)O',
    cargaEstructura: 0,
    grupos: detectIonizableGroups('CC(=O)O', 7.4, { pkaMin: 6.4, pkaMax: 8.4 }),
    ph: 7.4,
    criteriosArchivo: 'criterios.toml',
    criteriosSha256: 'a'.repeat(64),
    motivo: 'S1: motivo de prueba.',
  };
}

export function marcadoSinPropuesta(): string {
  return renderToStaticMarkup(
    React.createElement(DeclaracionIonizacionModal, { pedido: pedidoAcetico(), onClose: () => {}, onDeclarar: () => {} })
  );
}
