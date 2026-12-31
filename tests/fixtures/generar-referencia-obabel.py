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


def escribir_mol(nombre, smiles):
    m = Chem.AddHs(Chem.MolFromSmiles(smiles))
    if AllChem.EmbedMolecule(m, randomSeed=42) != 0:
        raise SystemExit("EmbedMolecule falló para " + smiles)
    rc = AllChem.MMFFOptimizeMolecule(m, mmffVariant="MMFF94", maxIters=2000)
    if rc != 0:
        raise SystemExit(f"MMFFOptimizeMolecule devolvió {rc} para {smiles}")
    (AQUI / nombre).write_text(Chem.MolToMolBlock(m, kekulize=True) , encoding="utf-8")


def pdbqt_nativo(archivo, ph):
    conv = ob.OBConversion()
    conv.SetInFormat("mol")
    conv.SetOutFormat("pdbqt")
    mol = ob.OBMol()
    if not conv.ReadFile(mol, str(AQUI / archivo)):
        raise SystemExit("no se pudo leer " + archivo)
    mol.AddHydrogens(False, True, ph)
    carga_formal = mol.GetTotalCharge()
    return conv.WriteString(mol), carga_formal


def analizar(texto):
    atomos = [l for l in texto.splitlines() if l.startswith(("ATOM", "HETATM"))]
    tipos = [l.split()[-1] for l in atomos]
    cargas = [float(l.split()[-2]) for l in atomos]
    tors = [l for l in texto.splitlines() if l.startswith("TORSDOF")]
    lineas = texto.splitlines()
    return {
        "totalCharge": sum(cargas),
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
        "regenerar": "python3 tests/fixtures/generar-referencia-obabel.py",
        "casos": casos,
    }
    (AQUI / "obabel-referencia.json").write_text(
        json.dumps(ref, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
