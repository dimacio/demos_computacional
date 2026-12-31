#!/usr/bin/env python3
"""Genera la referencia nativa GFN2-xTB (tblite) para agua, efavirenz y paracetamol.

Uso (desde la raíz del repo):  python3 tests/fixtures/generar-referencia-xtb.py
Salidas (junto a este script): agua.xyz, efavirenz-mmff.xyz, paracetamol-mmff.xyz,
xtb-referencia.json. Las energías se calculan leyendo las coordenadas de vuelta
desde los .xyz escritos.
"""
import os

for _v in ("OMP_NUM_THREADS", "OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS"):
    os.environ[_v] = "1"  # un solo hilo: reducciones paralelas cambian los ultimos digitos

import datetime
import importlib.metadata as md
import json
import math
import platform
import sys
from pathlib import Path

import numpy as np
import ase
import ase.units as ase_units
import rdkit
from rdkit import Chem
from rdkit.Chem import AllChem
from tblite.interface import Calculator

AQUI = Path(__file__).resolve().parent
HARTREE_EV = 27.211386245988
BOHR_ANG = 0.52917721067  # bohr = Å / 0.52917721067
ACCURACY = 1.0        # valor por defecto según el docstring de Calculator.set
TEMPERATURA_EH = 9.500e-4  # idem (Hartree)
# a.u. (e*bohr) -> debye, calculado con constantes de ASE: Bohr y Debye estan en e*Angstrom
AU_A_DEBYE = ase_units.Bohr / ase_units.Debye

SYSTEMS = [
    ("agua", "agua.xyz", None),
    ("efavirenz", "efavirenz-mmff.xyz", "O=C1Nc2ccc(Cl)cc2[C@@](C#CC2CC2)(C(F)(F)F)O1"),
    ("paracetamol", "paracetamol-mmff.xyz", "CC(=O)Nc1ccc(O)cc1"),
]


def escribir_xyz(path, simbolos, coords, comentario):
    lineas = [str(len(simbolos)), comentario]
    for s, (x, y, z) in zip(simbolos, coords):
        lineas.append(f"{s:2s} {x:18.12f} {y:18.12f} {z:18.12f}")
    path.write_text("\n".join(lineas) + "\n")


def leer_xyz(path):
    l = path.read_text().splitlines()
    n = int(l[0])
    sim, xyz = [], []
    for linea in l[2:2 + n]:
        p = linea.split()
        sim.append(p[0])
        xyz.append([float(v) for v in p[1:4]])
    return sim, np.array(xyz)


def agua():
    r, ang = 0.9572, 104.52
    semi = math.radians(ang) / 2
    h = r * math.sin(semi), r * math.cos(semi)
    coords = [(0.0, 0.0, 0.0), (h[0], 0.0, h[1]), (-h[0], 0.0, h[1])]
    com = ("agua; r(O-H)=0.9572 A, angulo H-O-H=104.52 grados, O en el origen, plano xz, "
           "simetrica respecto de z (geometria de entrada, sin optimizar); unidades: angstrom")
    return ["O", "H", "H"], coords, com


def desde_smiles(nombre, smiles):
    m = Chem.AddHs(Chem.MolFromSmiles(smiles))
    if AllChem.EmbedMolecule(m, randomSeed=42) != 0:
        sys.exit(f"ABORT: EmbedMolecule fallo para {nombre}")
    rc = AllChem.MMFFOptimizeMolecule(m, mmffVariant="MMFF94", maxIters=2000)
    if rc != 0:
        sys.exit(f"ABORT: MMFF94 no convergio para {nombre} (rc={rc})")
    conf = m.GetConformer()
    sim = [a.GetSymbol() for a in m.GetAtoms()]
    xyz = [tuple(conf.GetAtomPosition(i)) for i in range(m.GetNumAtoms())]
    com = (f"{nombre}; SMILES {smiles}; RDKit {rdkit.__version__} AddHs, EmbedMolecule(randomSeed=42), "
           "MMFFOptimizeMolecule(MMFF94, maxIters=2000, convergio); unidades: angstrom")
    return sim, xyz, com


def xtb(path):
    sim, xyz = leer_xyz(path)
    Z = np.array([Chem.GetPeriodicTable().GetAtomicNumber(s) for s in sim])
    c = Calculator("GFN2-xTB", Z, xyz / BOHR_ANG, charge=0.0)
    c.set("verbosity", 0)
    c.set("accuracy", ACCURACY)
    c.set("temperature", TEMPERATURA_EH)
    res = c.singlepoint()
    e = float(res.get("energy"))
    eps = np.array(res.get("orbital-energies"))
    occ = np.array(res.get("orbital-occupations"))
    ih = int(np.where(occ > 0.5)[0].max())
    homo, lumo = float(eps[ih]), float(eps[ih + 1])
    dip = [float(v) for v in res.get("dipole")]
    return {
        "atoms": len(sim),
        "charge": 0,
        "energyHartree": e,
        "homoEv": homo * HARTREE_EV,
        "lumoEv": lumo * HARTREE_EV,
        "gapEv": (lumo - homo) * HARTREE_EV,
        "homoHartree": homo,
        "lumoHartree": lumo,
        "dipoleAu": dip,
        "dipoleDebye": float(np.linalg.norm(dip)) * AU_A_DEBYE,
    }


def main():
    sistemas = {}
    for clave, fichero, smi in SYSTEMS:
        sim, xyz, com = agua() if smi is None else desde_smiles(clave, smi)
        escribir_xyz(AQUI / fichero, sim, xyz, com)
        d = xtb(AQUI / fichero)
        d["file"] = fichero
        sistemas[clave] = d
    ref = {
        "program": "tblite",
        "programVersion": md.version("tblite"),
        "rdkitVersion": rdkit.__version__,
        "pythonVersion": platform.python_version(),
        "method": "GFN2-xTB",
        "accuracy": ACCURACY,
        "electronicTemperatureHartree": TEMPERATURA_EH,
        "conversions": {"eV_per_Eh": HARTREE_EV, "bohr_in_angstrom": BOHR_ANG,
                        "debye_per_au_dipole": AU_A_DEBYE,
                        "debye_per_au_dipole_source": f"ase.units.Bohr / ase.units.Debye (ASE {ase.__version__}; ambas en e*Angstrom); dipoleAu es el vector de tblite en e*bohr y dipoleDebye su norma",
                        "note": "eV = Eh x 27.211386245988; bohr = Angstrom / 0.52917721067"},
        "date": datetime.date.today().isoformat(),
        "regenerate": "python3 tests/fixtures/generar-referencia-xtb.py",
        "notes": [
            "Hilos fijados a 1 (OMP/OPENBLAS/MKL) para que la salida sea bit a bit reproducible.",
            "Single point neutro, capa cerrada, coordenadas leidas de los .xyz escritos.",
            "accuracy y temperatura: tblite 0.8.0 no permite leerlas del calculador (get() solo "
            "expone angular-momenta, orbital-map, shell-map). Se fijaron explicitamente con "
            "Calculator.set() a los valores por defecto que documenta el docstring de Calculator.set "
            "(accuracy 1.0; temperature 9.500e-4 Eh).",
            "scfIterations omitido: tblite 0.8.0 no lo expone en el resultado (get('iterations') -> no disponible).",
            "HOMO = ultimo orbital con ocupacion > 0.5; LUMO = el siguiente.",
        ],
        "systems": sistemas,
    }
    (AQUI / "xtb-referencia.json").write_text(json.dumps(ref, indent=2, ensure_ascii=False) + "\n")


if __name__ == "__main__":
    main()
