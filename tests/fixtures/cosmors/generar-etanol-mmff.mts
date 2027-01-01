// Genera tests/fixtures/cosmors/etanol-mmff-semilla42.xyz con el código de la app
// (ver etanol-mmff-semilla42.LEEME.txt). Uso, desde la raíz del repo:
//   npx tsx tests/fixtures/cosmors/generar-etanol-mmff.mts > tests/fixtures/cosmors/etanol-mmff-semilla42.xyz
import { generateConformer, minimizeMmff94, registerOclResources } from '../../../src/engines/ocl3d';
import { smilesCanonico } from '../../../src/lib/solvatacion/referencia';

await registerOclResources();
const SIMBOLO: Record<number, string> = { 1: 'H', 6: 'C', 8: 'O' };
const canonico = smilesCanonico('CCO');
const m = minimizeMmff94(generateConformer(canonico, 42).molfile, { maxIterations: 4000 });
if (!m.converged) throw new Error('MMFF94 no convergió');
const g = m.geometry;
const n = g.atomicNumbers.length;
const lineas = [String(n), `etanol ${canonico}: confórmero OpenChemLib semilla 42 + MMFF94 tope 4000 iteraciones; angstrom`];
for (let i = 0; i < n; i++) lineas.push(`${SIMBOLO[g.atomicNumbers[i]]} ${g.xyz[3 * i]} ${g.xyz[3 * i + 1]} ${g.xyz[3 * i + 2]}`);
console.log(lineas.join('\n'));
