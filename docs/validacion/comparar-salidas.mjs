// Compara las salidas de la medición de repetición (docs/validacion/repeticion-experimentos.md).
// Uso: node docs/validacion/comparar-salidas.mjs .vitest/medicion-repeticion.json
// Lee el volcado que escribe tests/browser/experimentos-repeticion.browser.test.ts y, para cada
// repetición k (1 a 3) y cada una de las tres salidas, compara su texto con el del original después de
// reemplazar las marcas de fecha ISO por <FECHA> y de sacar el sufijo `_rep<k>` del texto. Además
// recuenta los valores numéricos que la app comparó como idénticos.
import { readFileSync } from 'node:fs';

const d = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const t = d.textos;
const originales = ['etanol_conf3d.mol', 'etanol_conf3d_minimizado.mol', 'etanol_conf3d_minimizado_electronica.json'];
const normalizar = (x, k) => x.replace(/20\d\d-\d\d-\d\dT[\d:.]+Z/g, '<FECHA>').replaceAll(`_rep${k}`, '');
let distintos = 0;
let comparados = 0;
for (const k of [1, 2, 3]) {
  const reps = [
    `etanol_conf3d_rep${k}.mol`,
    `etanol_conf3d_rep${k}_minimizado_rep${k}.mol`,
    `etanol_conf3d_rep${k}_minimizado_rep${k}_electronica_rep${k}.json`,
  ];
  originales.forEach((o, i) => {
    const igual = normalizar(t[o], 0) === normalizar(t[reps[i]], k);
    console.log(`repetición ${k}: ${reps[i]} ${igual ? 'igual al original (salvo fechas y sufijo)' : 'DIFIERE'}`);
    comparados++;
    if (!igual) distintos++;
  });
}
console.log(`salidas comparadas: ${comparados}; distintas tras normalizar: ${distintos}`);
let valores = 0;
let noIdenticos = 0;
for (const f of d.filas) for (const c of f.comparaciones) for (const x of c) { valores++; if (!x.identico) noIdenticos++; }
console.log(`valores comparados por la app: ${valores}; no idénticos: ${noIdenticos}`);
