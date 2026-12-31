#!/usr/bin/env python3
"""Genera la referencia nativa de Open Babel (paquete openbabel-wheel) para PDBQT.

Uso (desde la raíz del repo):  python3 tests/fixtures/generar-referencia-obabel.py
Requiere: pip install --break-system-packages openbabel-wheel rdkit
Salidas (junto a este script): ibuprofeno-mmff.mol, benceno-mmff.mol,
ibuprofeno-pH7.4.nativo.pdbqt, ibuprofeno-pH2.0.nativo.pdbqt,
benceno-pH7.4.nativo.pdbqt, obabel-referencia.json.
Las moléculas se leen de vuelta desde los .mol escritos. No hay marcas de tiempo
dentro de los PDBQT (se verifica en el JSON con la fecha solo como metadato).
"""
import os

for _v in ("OMP_NUM_THREADS", "OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS"):
    os.environ[_v] = "1"

import datetime
import importlib.metadata as md
import json
import platform
import sys
from pathlib import Path

import rdkit
from rdkit import Chem
from rdkit.Chem import AllChem
from openbabel import openbabel as ob

AQUI = Path(__file__).resolve().parent

MOLES = {
    "ibuprofeno-mmff.mol": ("CC(C)Cc1ccc(C(C)C(=O)O)cc1", "ChEMBL CHEMBL521"),
    "benceno-mmff.mol": ("c1ccccc1", None),
}
CASOS = [
    ("ibuprofeno-pH7.4", "ibuprofeno-mmff.mol", 7.4),
    ("ibuprofeno-pH2.0", "ibuprofeno-mmff.mol", 2.0),
    ("benceno-pH7.4", "benceno-mmff.mol", 7.4),
]


NOTAS = [
    "Medido en esta instalacion (openbabel-wheel 3.1.1.23, Open Babel 3.1.0): OBChargeModel.FindType('gasteiger') devuelve un modelo; modelos 'charges' disponibles: eem, eem2015ba, eem2015bm, eem2015bn, eem2015ha, eem2015hm, eem2015hn, eqeq, fromfile, gasteiger, mmff94, none, qeq, qtpie. BABEL_LIBDIR y BABEL_DATADIR no estaban definidas en el entorno; los directorios por defecto del wheel (openbabel/lib/openbabel/3.1.0 y openbabel/share/openbabel/3.1.0, con phmodel.txt) existen. Con nivel de log obWarning no se imprimio ninguna advertencia al escribir el PDBQT.",
    "Medido: tras ReadFile + AddHydrogens, HasPartialChargesPerceived() es False y asi sigue tras escribir el PDBQT por defecto; la columna de cargas sale +0.000 en todos los atomos. Si antes de escribir se consulta atom.GetPartialCharge() (lo que dispara la percepcion de Gasteiger) HasPartialChargesPerceived() pasa a True y el mismo PDBQT sale con cargas no nulas (ibuprofeno pH 7.4: suma -1.001 en una prueba de sondeo, no reproducida en este script). Conclusion medida: con esta secuencia de llamadas el escritor PDBQT no calcula cargas por si mismo; escribe las que el OBMol ya tiene percibidas (0 si nadie las pidio). No es un fallo de plugins: el modelo existe y funciona.",
    "Medido: la CLI del wheel (openbabel/bin/obabel) existe pero sin BABEL_LIBDIR no encuentra plugins ('Unable to find OpenBabel plugins') y no escribe nada; con BABEL_LIBDIR/BABEL_DATADIR apuntando a los directorios del wheel, 'obabel x.mol -opdbqt -p <pH>' da suma de cargas 0 y los mismos TORSDOF (ibuprofeno 4 a pH 7.4, 5 a pH 2.0; benceno 0). La CLI no se usa en el script; es una medicion puntual.",
    "No inspeccionado: el codigo fuente de pdbqtformat (en el wheel solo esta el binario pdbqtformat.so), por lo que no se afirma nada sobre su implementacion mas alla de lo medido.",
    "Medido en sondeo (no parte de este script): ComputeCharges('gasteiger') sobre ibuprofeno pH 7.4 da suma sobre todos los atomos -0.0 si no hubo consulta previa de cargas, y -1.0 (igual a la carga formal -1) si antes se llamo a atom.GetPartialCharge(); la suma de la columna PDBQT fue -0.0 y -0.996 respectivamente. Es decir, el resultado de Gasteiger explicito depende de ese estado previo del OBMol; la variante gasteigerExplicit de este script es la primera (sin consulta previa) y NO conserva la carga formal a pH 7.4. La CLI con --partialcharge gasteiger dio sumas -0.893 (ibuprofeno, pH 7.4 y 2.0 iguales) y -0.372 (benceno), distintas de las de la API.",
    "Variante cargasPercibidas (la que usaran los tests): GetPartialCharge() en todos los atomos antes de escribir. Ver gasteigerEquality por caso para la comparacion medida contra OBChargeModel('gasteiger').",
    "Variante gasteigerExplicit: mismo flujo pero con OBChargeModel.FindType('gasteiger').ComputeCharges(mol) despues de AddHydrogens y antes de WriteString.",
]


def escribir_mol(nombre, smiles):
    m = Chem.AddHs(Chem.MolFromSmiles(smiles))
    if AllChem.EmbedMolecule(m, randomSeed=42) != 0:
        raise SystemExit("EmbedMolecule falló para " + smiles)
    rc = AllChem.MMFFOptimizeMolecule(m, mmffVariant="MMFF94", maxIters=2000)
    if rc != 0:
        raise SystemExit(f"MMFFOptimizeMolecule devolvió {rc} para {smiles}")
    (AQUI / nombre).write_text(Chem.MolToMolBlock(m, kekulize=True) , encoding="utf-8")


def preparar(archivo, ph):
    conv = ob.OBConversion()
    conv.SetInFormat("mol")
    conv.SetOutFormat("pdbqt")
    mol = ob.OBMol()
    if not conv.ReadFile(mol, str(AQUI / archivo)):
        raise SystemExit("no se pudo leer " + archivo)
    mol.AddHydrogens(False, True, ph)
    return conv, mol


def variante_percibidas(archivo, ph):
    """leer -> AddHydrogens -> GetPartialCharge() en TODOS los atomos, en orden -> escribir."""
    conv, mol = preparar(archivo, ph)
    antes = mol.HasPartialChargesPerceived()
    for at in ob.OBMolAtomIter(mol):
        at.GetPartialCharge()
    despues = mol.HasPartialChargesPerceived()
    return conv.WriteString(mol), antes, despues


def lista_atomos(texto):
    out = []
    for l in texto.splitlines():
        if l.startswith(("ATOM", "HETATM")):
            t = l.split()
            out.append({"serial": int(l[6:11]), "name": l[12:16].strip(),
                        "autodockType": t[-1], "chargeText": t[-2], "charge": float(t[-2])})
    return out


def maxdif(x, y):
    return max(abs(p - q) for p, q in zip(x, y))


def igualdad_gasteiger(archivo, ph):
    """Compara las cargas auto-percibidas con OBChargeModel('gasteiger') sobre TODOS los atomos (sin fusionar H)."""
    _, ma = preparar(archivo, ph)
    a = [x.GetPartialCharge() for x in ob.OBMolAtomIter(ma)]
    _, mb = preparar(archivo, ph)
    modelo = ob.OBChargeModel.FindType("gasteiger")
    modelo.ComputeCharges(mb)
    b = list(modelo.GetPartialCharges())
    b_atomos = [x.GetPartialCharge() for x in ob.OBMolAtomIter(mb)]
    # sondeos de orden / carga formal
    _, mz = preparar(archivo, ph)
    for at in ob.OBMolAtomIter(mz):
        at.SetFormalCharge(0)
    z = [x.GetPartialCharge() for x in ob.OBMolAtomIter(mz)]
    _, m2 = preparar(archivo, ph)
    modelo.ComputeCharges(m2)
    modelo.ComputeCharges(m2)
    dos_veces = list(modelo.GetPartialCharges())
    _, m3 = preparar(archivo, ph)
    m3.GetAtom(1).GetPartialCharge()
    modelo.ComputeCharges(m3)
    consulta_y_modelo = list(modelo.GetPartialCharges())
    res = {
        "nAtomsAllIncludingNonpolarH": len(a),
        "sumAutoPerceived": sum(a),
        "sumComputeCharges": sum(b),
        "maxAbsDiffAutoVsModel": maxdif(a, b),
        "maxAbsDiffAutoVsModelViaAtoms": maxdif(a, b_atomos),
        "formalChargesOnOBMol": [[x.GetIdx(), x.GetFormalCharge()] for x in ob.OBMolAtomIter(ma) if x.GetFormalCharge()],
        "formalChargesReportedByModel": [[i + 1, c] for i, c in enumerate(modelo.GetFormalCharges()) if c] if hasattr(modelo, "GetFormalCharges") else None,
        "maxAbsDiffModelVsAutoWithFormalChargesZeroed": maxdif(b, z),
        "maxAbsDiffComputeTwiceVsOnce": maxdif(b, dos_veces),
        "maxAbsDiffQueryThenComputeVsAuto": maxdif(a, consulta_y_modelo),
        "sumQueryThenCompute": sum(consulta_y_modelo),
        "differsBeyond1e-6": maxdif(a, b) > 1e-6,
    }
    if res["differsBeyond1e-6"]:
        res["perAtomTable"] = [
            {"idx": x.GetIdx(), "atomicNum": x.GetAtomicNum(), "auto": a[x.GetIdx() - 1], "model": b[x.GetIdx() - 1]}
            for x in ob.OBMolAtomIter(ma)]
    return res


def pdbqt_nativo(archivo, ph, gasteiger=False):
    conv = ob.OBConversion()
    conv.SetInFormat("mol")
    conv.SetOutFormat("pdbqt")
    mol = ob.OBMol()
    if not conv.ReadFile(mol, str(AQUI / archivo)):
        raise SystemExit("no se pudo leer " + archivo)
    mol.AddHydrogens(False, True, ph)
    carga_formal = mol.GetTotalCharge()
    if gasteiger:
        modelo = ob.OBChargeModel.FindType("gasteiger")
        if modelo is None or not modelo.ComputeCharges(mol):
            raise SystemExit("no se pudo calcular Gasteiger")
    return conv.WriteString(mol), carga_formal


def analizar(texto):
    atomos = [l for l in texto.splitlines() if l.startswith(("ATOM", "HETATM"))]
    tipos = [l.split()[-1] for l in atomos]
    cargas = [float(l.split()[-2]) for l in atomos]
    tors = [l for l in texto.splitlines() if l.startswith("TORSDOF")]
    lineas = texto.splitlines()
    return {
        "totalCharge": sum(cargas),
        "partialCharges": cargas,
        "nTorsions": int(tors[0].split()[1]) if tors else None,
        "nAtoms": len(atomos),
        "nHeavyAtoms": sum(1 for t in tipos if t not in ("H", "HD", "HS")),
        "nPolarH": sum(1 for t in tipos if t == "HD"),
        "atomTypes": tipos,
        "hasRoot": "ROOT" in lineas,
        "hasEndroot": "ENDROOT" in lineas,
        "hasTorsdof": bool(tors),
    }


def main():
    for nombre, (smi, _) in MOLES.items():
        escribir_mol(nombre, smi)
    casos = {}
    for clave, archivo, ph in CASOS:
        texto, qf = pdbqt_nativo(archivo, ph)
        (AQUI / f"{clave}.nativo.pdbqt").write_text(texto, encoding="utf-8")
        d = {"inputFile": archivo, "pH": ph}
        d.update(analizar(texto))
        if archivo.startswith("ibuprofeno"):
            d["formalTotalChargeAfterAddHydrogens"] = qf
        texto_g, _ = pdbqt_nativo(archivo, ph, gasteiger=True)
        (AQUI / f"{clave}.nativo-gasteiger.pdbqt").write_text(texto_g, encoding="utf-8")
        g = analizar(texto_g)
        d["gasteigerExplicit"] = {
            "file": f"{clave}.nativo-gasteiger.pdbqt",
            "totalCharge": g["totalCharge"],
            "partialCharges": g["partialCharges"],
            "nTorsions": g["nTorsions"],
            "nAtoms": g["nAtoms"],
        }
        texto_p, antes, despues = variante_percibidas(archivo, ph)
        (AQUI / f"{clave}.nativo-percibidas.pdbqt").write_text(texto_p, encoding="utf-8")
        pp = analizar(texto_p)
        d["cargasPercibidas"] = {
            "file": f"{clave}.nativo-percibidas.pdbqt",
            "procedure": "ReadFile -> AddHydrogens(False,True,pH) -> atom.GetPartialCharge() en todos los atomos en orden -> WriteString",
            "hasPartialChargesPerceivedBefore": antes,
            "hasPartialChargesPerceivedAfter": despues,
            "totalCharge": pp["totalCharge"],
            "nTorsions": pp["nTorsions"],
            "nAtoms": pp["nAtoms"],
            "nHeavyAtoms": pp["nHeavyAtoms"],
            "nPolarH": pp["nPolarH"],
            "atoms": lista_atomos(texto_p),
        }
        d["gasteigerEquality"] = igualdad_gasteiger(archivo, ph)
        casos[clave + ".nativo.pdbqt"] = d
    ref = {
        "program": "Open Babel",
        "version": ob.OBReleaseVersion(),
        "wheel": "openbabel-wheel " + md.version("openbabel-wheel"),
        "rdkit": rdkit.__version__,
        "python": sys.version,
        "platform": platform.platform(),
        "date": datetime.date.today().isoformat(),
        "smiles": {k: v[0] for k, v in MOLES.items()},
        "fuenteIbuprofeno": "ChEMBL CHEMBL521",
        "callSequence": [
            "OBConversion.SetInFormat('mol'); SetOutFormat('pdbqt') (opciones por defecto)",
            "OBConversion.ReadFile(mol, <archivo.mol>)",
            "mol.AddHydrogens(False, True, pH)  # polaronly=False, correctForPH=True",
            "OBConversion.WriteString(mol)",
        ],
        "notes": NOTAS,
        "regenerar": "python3 tests/fixtures/generar-referencia-obabel.py",
        "casos": casos,
    }
    (AQUI / "obabel-referencia.json").write_text(
        json.dumps(ref, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
