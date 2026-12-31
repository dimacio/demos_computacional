/*
 * Worker clásico de Open Babel (WebAssembly). Es propio del proyecto (Apache-2.0),
 * pero vive junto a los binarios GPL-2.0 de Open Babel y es el ÚNICO archivo que
 * los toca: ver LICENCIAS.md. Se sirve tal cual desde public/ y nunca pasa por el
 * empaquetador, de modo que Open Babel no se enlaza con el código de la app.
 *
 * Protocolo (sólo texto cruza la frontera):
 *   entrada  { id, molfile, ph }
 *   salida   { id, ok: true, pdbqt }  |  { id, ok: false, cause }
 *
 * `openbabel.js` es un script clásico de Emscripten viejo: define el global
 * `OpenBabelModule(opts)` y NO expone `.ready`. El objeto que devuelve es
 * "thenable": nunca hay que hacerle `await` ni resolver una Promise con él
 * (queda colgada para siempre).
 */
'use strict';

var base = self.location.href.replace(/[^/]*$/, '');
var avisos = [];
var OB = null;
var inicio = null;

function iniciar() {
  if (inicio) return inicio;
  inicio = new Promise(function (resolver, rechazar) {
    try {
      importScripts(base + 'openbabel.js');
      var mod = OpenBabelModule({
        locateFile: function (f) {
          return base + f;
        },
        print: function (t) {
          avisos.push(String(t));
        },
        printErr: function (t) {
          avisos.push(String(t));
        },
        onAbort: function (que) {
          rechazar(new Error('Open Babel abortó al inicializarse: ' + que));
        },
      });
      var listo = function () {
        OB = mod;
        resolver();
      };
      if (mod.calledRun) listo();
      else mod.onRuntimeInitialized = listo;
    } catch (e) {
      rechazar(e);
    }
  });
  return inicio;
}

function convertir(molfile, ph) {
  var conv = new OB.ObConversionWrapper();
  var mol = new OB.OBMol();
  try {
    conv.setInFormat('', 'mol');
    conv.readString(mol, molfile);
    mol.AddHydrogensWithParam(false, true, ph);
    conv.setOutFormat('', 'pdbqt');
    return conv.writeString(mol, false);
  } finally {
    mol.delete();
    conv.delete();
  }
}

self.onmessage = function (ev) {
  var id = ev.data.id;
  iniciar()
    .then(function () {
      avisos.length = 0;
      var pdbqt = convertir(ev.data.molfile, ev.data.ph);
      self.postMessage({ id: id, ok: true, pdbqt: pdbqt, avisos: avisos.join('\n') });
    })
    .catch(function (e) {
      var causa = e && e.message ? e.message : String(e);
      self.postMessage({ id: id, ok: false, cause: causa, avisos: avisos.join('\n') });
    });
};
