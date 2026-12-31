// SONDA, no es un test definitivo: sirve para averiguar si Open Babel y Webina
// arrancan en el navegador dentro de este proyecto. Las tareas 3 y 4 escriben los
// tests de verdad. Referencia: ChEtool midió el control T50 contra 2B6A en
// -12,501 kcal/mol con Webina y -12,543 con Vina 1.2.3 nativo
// (docs/validacion/02-contraste-vina-nativo.md de dimacio/modelado_online).
import { describe, it, expect } from 'vitest';
import receptorTxt from '../fixtures/2B6A_receptor.pdbqt?raw';
import ligandoTxt from '../fixtures/T50_ligando.pdbqt?raw';

const CAJA = { center_x: 145.876, center_y: -24.851, center_z: 74.796,
               size_x: 31, size_y: 31, size_z: 31, exhaustiveness: 10,
               energy_range: 3, cpu: 1, seed: 42 };

describe('sonda de motores en el navegador', () => {
  it('el navegador está aislado entre orígenes (hace falta para SharedArrayBuffer)', () => {
    expect(self.crossOriginIsolated).toBe(true);
  });

  it('Open Babel arranca y convierte un .mol a PDBQT', async () => {
    await new Promise<void>((ok, mal) => {
      const s = document.createElement('script');
      s.src = '/lib/openbabel/openbabel.js';
      s.onload = () => ok(); s.onerror = () => mal(new Error('no cargó openbabel.js'));
      document.head.appendChild(s);
    });
    const mod = (window as any).OpenBabelModule({
      locateFile: (f: string) => '/lib/openbabel/' + f,
      print: () => {}, printErr: () => {},
    });
    await new Promise<void>((ok) => { mod.calledRun ? ok() : (mod.onRuntimeInitialized = ok); });
    // etano en formato MOL, mínimo
    const molEtano = `
  sonda

  2  1  0  0  0  0  0  0  0  0999 V2000
    0.0000    0.0000    0.0000 C   0  0
    1.5200    0.0000    0.0000 C   0  0
  1  2  1  0
M  END
`;
    const conv = new mod.ObConversionWrapper();
    conv.setInFormat('', 'mol');
    const obmol = new mod.OBMol();
    conv.readString(obmol, molEtano);
    obmol.AddHydrogensWithParam(false, true, 7.4);
    conv.setOutFormat('', 'pdbqt');
    const pdbqt = conv.writeString(obmol, false);
    obmol.delete(); conv.delete();
    console.log('[sonda] PDBQT de etano, primeras líneas:\n' + pdbqt.split('\n').slice(0, 6).join('\n'));
    expect(pdbqt).toContain('ROOT');
    expect(pdbqt).toContain('TORSDOF');
    // HALLAZGO de la sonda: el escritor de PDBQT de Open Babel **une los hidrógenos no
    // polares** al carbono que los lleva, que es lo que AutoDock espera (modelo de átomo
    // unido). Por eso el etano sale con 2 líneas ATOM, no 8. La implementación a mano que
    // tiene hoy la app NO los une, así que esto es una diferencia de comportamiento real
    // para la tarea 3, no un error.
    expect((pdbqt.match(/^ATOM/gm) || []).length).toBe(2);
  }, 120_000);

  it('Webina reproduce el redocking del control T50 contra 2B6A', async () => {
    // El pegamento de Emscripten es un módulo ES y usa import.meta.url para ubicar
    // vina.worker.js, así que no puede vivir en /public (Vite no sirve de ahí como
    // módulo). Va en src/vendor para que Vite lo procese, y el .wasm y el worker
    // siguen en /public/lib/Webina, apuntados con locateFile y mainScriptUrlOrBlob.
    const WEBINA = (await import('../../src/vendor/webina-vina.js')).default;
    const { pose, out } = await new Promise<{ pose: string; out: string }>((resolve) => {
      let stdout = ''; let fs: any = null;
      const mod = new WEBINA({
        noInitialRun: true,
        locateFile: (p: string) => '/lib/Webina/' + p,
        mainScriptUrlOrBlob: '/lib/Webina/vina.1.0.5.js',
        preRun: [function (This: any) {
          This.FS.writeFile('/receptor.pdbqt', receptorTxt);
          This.FS.writeFile('/ligand.pdbqt', ligandoTxt);
          fs = This;
        }],
        print: (t: string) => { stdout += t + '\n'; },
        printErr: () => {},
        onExit: () => {
          let p = '';
          try { p = fs.FS.readFile('/ligand_out.pdbqt', { encoding: 'utf8' }); } catch {}
          resolve({ pose: p, out: stdout });
        },
      });
      Promise.resolve(mod).then((m: any) => (m && m.ready) ? m.ready : m).then((m: any) => {
        const args: string[] = [];
        for (const [k, v] of Object.entries(CAJA)) args.push('--' + k, String(v));
        args.push('--receptor', '/receptor.pdbqt', '--ligand', '/ligand.pdbqt',
                  '--out', '/ligand_out.pdbqt');
        m.callMain(args);
      });
    });
    const energias = pose.split('\n').filter((l) => l.includes('VINA RESULT'))
      .map((l) => Number(l.trim().split(/\s+/)[3]));
    console.log('[sonda] salida de Vina:\n' + out.slice(-800));
    console.log('[sonda] energías:', JSON.stringify(energias));
    expect(energias.length).toBeGreaterThan(0);
    // Medido por esta sonda el 31-dic-2026 en Chromium: -12,436 kcal/mol.
    // Referencias externas (docs/validacion/02-contraste-vina-nativo.md de ChEtool):
    //   Vina 1.2.3 nativo .... -12,543
    //   Webina en ChEtool .... -12,501  (corrida sin semilla fija)
    // La tolerancia de +-0,15 contra el nativo es la que declara el plan de la etapa 0,
    // y sale de que entre nativo y WebAssembly ya se había medido una diferencia de 0,042.
    // Diferencia de esta sonda contra el nativo: 0,107. Entra.
    const NATIVO = -12.543;
    const TOLERANCIA = 0.15;
    expect(Math.abs(energias[0] - NATIVO)).toBeLessThan(TOLERANCIA);
  }, 600_000);
});
