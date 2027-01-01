# Solventes y solutos de referencia: estructuras verificadas

Tarea 0 del plan `docs/superpowers/plans/2026-12-31-solvatacion.md`. Hecha por el coordinador el 31-dic-2026 (21:20–21:30, hora de Buenos Aires).

## Qué se verificó y cómo

Para cada nombre, tal como figura en la fuente experimental, se buscó en **ChEBI** (EMBL-EBI, licencia CC BY 4.0) y se aceptó una entrada solo si el nombre de la fuente coincide exactamente (sin distinguir mayúsculas, comas, guiones ni espacios) con el nombre, un nombre IUPAC o un sinónimo de esa entrada. El SMILES, la fórmula, la carga y el InChIKey de la tabla son los que devolvió ChEBI; ninguno se escribió de memoria.

Segundo control, independiente del primero: la fórmula de ChEBI se comparó con el conteo de átomos de la geometría que se usó en las mediciones del 31-dic (`m.xyz`/`solv.xyz` de cada corrida). 48 de 48 pares solvente–conjunto verificados coinciden.

Todas las entradas tienen carga 0.

## Desvíos respecto del plan

- El plan pedía ChEMBL o PubChem. **PubChem respondió «503 ServerBusy» en los cuatro intentos** (21:20, 21:21, 21:25 y 21:26) y ChEMBL no devolvió ninguna entrada para los nombres probados (`2-ethoxyethanol`, `diisopropyl ether`, `2-methyl-2-propanol`). Se usó ChEBI, que es una base curada equivalente para este fin.
- Cuatro nombres no dieron coincidencia exacta buscados tal cual y se hallaron buscando el nombre IUPAC actual (`propan-1-ol`, `butan-2-one`, `2-methylpropan-2-ol`, `oxolane`). En tres, el nombre de la fuente figura entre los sinónimos de la entrada hallada. En **2-methyl-2-propanol no figura**: la entrada (CHEBI:45895, *tert*-butanol, nombre IUPAC 2-methylpropan-2-ol) difiere del nombre de la fuente solo en la posición del localizador, que es la misma molécula en la nomenclatura de 1979 y en la de 1993; la fórmula coincide con la geometría usada. Se acepta y queda señalado.
- **2,2'-oxybispropane (éter diisopropílico) no se pudo verificar**: ChEBI no tiene entrada que coincida y PubChem no respondió. Por la regla del plan, **no entra** a la lista de la app ni al conjunto de antraceno hasta que se verifique. El conjunto de antraceno queda con 22 solventes en vez de 23; el valor experimental y el cálculo del 31-dic siguen en el issue #18.

## Solutos

| Nombre en la fuente | SMILES (ChEBI) | Fórmula | Entrada de ChEBI | InChIKey | Cómo se verificó |
|---|---|---|---|---|---|
| paracetamol | `CC(=O)Nc1ccc(O)cc1` | C8H9NO2 | CHEBI:46195 (paracetamol, 3★) | `RZVAJINKPMORJF-UHFFFAOYSA-N` | nombre de la fuente entre los nombres y sinónimos de la entrada |
| anthracene | `c1ccc2cc3ccccc3cc2c1` | C14H10 | CHEBI:35298 (anthracene, 3★) | `MWPLVEDNUUSJAV-UHFFFAOYSA-N` | nombre de la fuente entre los nombres y sinónimos de la entrada |

## Solventes de Granberg y Rasmuson 1999 (paracetamol, 26)

| Nombre en la fuente | SMILES (ChEBI) | Fórmula | Entrada de ChEBI | InChIKey | Cómo se verificó |
|---|---|---|---|---|---|
| 1,2-ethanediol | `OCCO` | C2H6O2 | CHEBI:30742 (ethylene glycol, 3★) | `LYCAIKOWRPUZTN-UHFFFAOYSA-N` | nombre de la fuente entre los nombres y sinónimos de la entrada |
| 1,4-dioxane | `C1COCCO1` | C4H8O2 | CHEBI:47032 (1,4-dioxane, 3★) | `RYHBNJHYFVUHQT-UHFFFAOYSA-N` | nombre de la fuente entre los nombres y sinónimos de la entrada |
| 1-butanol | `CCCCO` | C4H10O | CHEBI:28885 (butan-1-ol, 3★) | `LRHPLDYGYMQRHN-UHFFFAOYSA-N` | nombre de la fuente entre los nombres y sinónimos de la entrada |
| 1-heptanol | `CCCCCCCO` | C7H16O | CHEBI:43003 (heptan-1-ol, 3★) | `BBMCTIGTTCKYKF-UHFFFAOYSA-N` | nombre de la fuente entre los nombres y sinónimos de la entrada |
| 1-hexanol | `CCCCCCO` | C6H14O | CHEBI:87393 (hexan-1-ol, 3★) | `ZSIAUFGUXNUGDI-UHFFFAOYSA-N` | nombre de la fuente entre los nombres y sinónimos de la entrada |
| 1-octanol | `CCCCCCCCO` | C8H18O | CHEBI:16188 (octan-1-ol, 3★) | `KBPLFHHGFOOTCA-UHFFFAOYSA-N` | nombre de la fuente entre los nombres y sinónimos de la entrada |
| 1-pentanol | `CCCCCO` | C5H12O | CHEBI:44884 (pentan-1-ol, 3★) | `AMQJEAYHLZJPGS-UHFFFAOYSA-N` | nombre de la fuente entre los nombres y sinónimos de la entrada |
| 1-propanol | `CCCO` | C3H8O | CHEBI:28831 (propan-1-ol, 3★) | `BDERNNFJNOPAEC-UHFFFAOYSA-N` | hallado buscando «propan-1-ol»; el nombre de la fuente figura entre los sinónimos de la entrada |
| 2-butanone | `CCC(C)=O` | C4H8O | CHEBI:28398 (butan-2-one, 3★) | `ZWEHNKRNPOVVGH-UHFFFAOYSA-N` | hallado buscando «butan-2-one»; el nombre de la fuente figura entre los sinónimos de la entrada |
| 2-propanol | `CC(C)O` | C3H8O | CHEBI:17824 (propan-2-ol, 3★) | `KFZMGEQAYNKOFK-UHFFFAOYSA-N` | nombre de la fuente entre los nombres y sinónimos de la entrada |
| 4-methyl-2-pentanone | `CC(=O)CC(C)C` | C6H12O | CHEBI:82344 (Methyl isobutyl ketone, 2★) | `NTIZESTWPVYFNL-UHFFFAOYSA-N` | nombre de la fuente entre los nombres y sinónimos de la entrada |
| N,N-dimethylformamide | `[H]C(=O)N(C)C` | C3H7NO | CHEBI:17741 (N,N-dimethylformamide, 3★) | `ZMXDDKWLCZADIW-UHFFFAOYSA-N` | nombre de la fuente entre los nombres y sinónimos de la entrada |
| acetic acid | `CC(=O)O` | C2H4O2 | CHEBI:15366 (acetic acid, 3★) | `QTBSBXVTEAMEQO-UHFFFAOYSA-N` | nombre de la fuente entre los nombres y sinónimos de la entrada |
| acetone | `CC(C)=O` | C3H6O | CHEBI:15347 (acetone, 3★) | `CSCPPACGZOOCGX-UHFFFAOYSA-N` | nombre de la fuente entre los nombres y sinónimos de la entrada |
| acetonitrile | `CC#N` | C2H3N | CHEBI:38472 (acetonitrile, 3★) | `WEVYAHXRMPXWCK-UHFFFAOYSA-N` | nombre de la fuente entre los nombres y sinónimos de la entrada |
| carbon tetrachloride | `ClC(Cl)(Cl)Cl` | CCl4 | CHEBI:27385 (tetrachloromethane, 3★) | `VZGDMQKNWNREIO-UHFFFAOYSA-N` | nombre de la fuente entre los nombres y sinónimos de la entrada |
| chloroform | `[H]C(Cl)(Cl)Cl` | CHCl3 | CHEBI:35255 (chloroform, 3★) | `HEDRZPFGACZZDS-UHFFFAOYSA-N` | nombre de la fuente entre los nombres y sinónimos de la entrada |
| dichloromethane | `[H]C([H])(Cl)Cl` | CH2Cl2 | CHEBI:15767 (dichloromethane, 3★) | `YMWUJEATGCHHMB-UHFFFAOYSA-N` | nombre de la fuente entre los nombres y sinónimos de la entrada |
| diethylamine | `CCNCC` | C4H11N | CHEBI:85259 (diethylamine, 3★) | `HPNMFZURTQLUMO-UHFFFAOYSA-N` | nombre de la fuente entre los nombres y sinónimos de la entrada |
| dimethyl sulfoxide | `CS(C)=O` | C2H6OS | CHEBI:28262 (dimethyl sulfoxide, 3★) | `IAZDPXIOMUYVGZ-UHFFFAOYSA-N` | nombre de la fuente entre los nombres y sinónimos de la entrada |
| ethanol | `CCO` | C2H6O | CHEBI:16236 (ethanol, 3★) | `LFQSCWFLJHTTHZ-UHFFFAOYSA-N` | nombre de la fuente entre los nombres y sinónimos de la entrada |
| ethyl acetate | `CCOC(C)=O` | C4H8O2 | CHEBI:27750 (ethyl acetate, 3★) | `XEKOWRVHYACXOJ-UHFFFAOYSA-N` | nombre de la fuente entre los nombres y sinónimos de la entrada |
| methanol | `CO` | CH4O | CHEBI:17790 (methanol, 3★) | `OKKJLVBELUTLKV-UHFFFAOYSA-N` | nombre de la fuente entre los nombres y sinónimos de la entrada |
| tetrahydrofuran | `C1CCOC1` | C4H8O | CHEBI:26911 (oxolane, 3★) | `WYURNTSHIVDZCO-UHFFFAOYSA-N` | hallado buscando «oxolane»; el nombre de la fuente figura entre los sinónimos de la entrada |
| toluene | `Cc1ccccc1` | C7H8 | CHEBI:17578 (toluene, 3★) | `YXFVVABEGXRONW-UHFFFAOYSA-N` | nombre de la fuente entre los nombres y sinónimos de la entrada |
| water | `[H]O[H]` | H2O | CHEBI:15377 (water, 3★) | `XLYOFNOQVPJJNP-UHFFFAOYSA-N` | nombre de la fuente entre los nombres y sinónimos de la entrada |

## Solventes de Acree 2013 (antraceno, 23 en la fuente, 22 verificados)

| Nombre en la fuente | SMILES (ChEBI) | Fórmula | Entrada de ChEBI | InChIKey | Cómo se verificó |
|---|---|---|---|---|---|
| 1,2-dimethylbenzene | `Cc1ccccc1C` | C8H10 | CHEBI:28063 (o-xylene, 3★) | `CTQNGGLPUBDAKN-UHFFFAOYSA-N` | nombre de la fuente entre los nombres y sinónimos de la entrada |
| 1,2-ethanediol | `OCCO` | C2H6O2 | CHEBI:30742 (ethylene glycol, 3★) | `LYCAIKOWRPUZTN-UHFFFAOYSA-N` | nombre de la fuente entre los nombres y sinónimos de la entrada |
| 1,3-dimethylbenzene | `Cc1cccc(C)c1` | C8H10 | CHEBI:28488 (m-xylene, 3★) | `IVSZLXZYQVIEFR-UHFFFAOYSA-N` | nombre de la fuente entre los nombres y sinónimos de la entrada |
| 1-hexanol | `CCCCCCO` | C6H14O | CHEBI:87393 (hexan-1-ol, 3★) | `ZSIAUFGUXNUGDI-UHFFFAOYSA-N` | nombre de la fuente entre los nombres y sinónimos de la entrada |
| 1-pentanol | `CCCCCO` | C5H12O | CHEBI:44884 (pentan-1-ol, 3★) | `AMQJEAYHLZJPGS-UHFFFAOYSA-N` | nombre de la fuente entre los nombres y sinónimos de la entrada |
| 2,2,2-trifluoroethanol | `OCC(F)(F)F` | C2H3F3O | CHEBI:42330 (2,2,2-trifluoroethanol, 3★) | `RHQDFWAXVIIEBN-UHFFFAOYSA-N` | nombre de la fuente entre los nombres y sinónimos de la entrada |
| 2,2,4-trimethylpentane | `CC(C)CC(C)(C)C` | C8H18 | CHEBI:62805 (isooctane, 3★) | `NHTMVDHEPJAVLT-UHFFFAOYSA-N` | nombre de la fuente entre los nombres y sinónimos de la entrada |
| 2,2-oxybispropane | — | — | — | — | **NO VERIFICADO: no entra** |
| 2-ethoxyethanol | `CCOCCO` | C4H10O2 | CHEBI:46788 (2-ethoxyethanol, 3★) | `ZNQVEEAIQZEUHB-UHFFFAOYSA-N` | nombre de la fuente entre los nombres y sinónimos de la entrada |
| 2-methoxy-2-methylpropane | `COC(C)(C)C` | C5H12O | CHEBI:27642 (methyl tert-butyl ether, 3★) | `BZLVMXJERCGZMT-UHFFFAOYSA-N` | nombre de la fuente entre los nombres y sinónimos de la entrada |
| 2-methyl-2-propanol | `CC(C)(C)O` | C4H10O | CHEBI:45895 (tert-butanol, 3★) | `DKGAVHZHDRPRBM-UHFFFAOYSA-N` | hallado buscando «2-methylpropan-2-ol»; el nombre de la fuente **no figura** entre los sinónimos de la entrada |
| N,N-dimethylacetamide | `CC(=O)N(C)C` | C4H9NO | CHEBI:84254 (N,N-dimethylacetamide, 3★) | `FXHOOIRPVKKKFG-UHFFFAOYSA-N` | nombre de la fuente entre los nombres y sinónimos de la entrada |
| N,N-dimethylformamide | `[H]C(=O)N(C)C` | C3H7NO | CHEBI:17741 (N,N-dimethylformamide, 3★) | `ZMXDDKWLCZADIW-UHFFFAOYSA-N` | nombre de la fuente entre los nombres y sinónimos de la entrada |
| chlorobenzene | `Clc1ccccc1` | C6H5Cl | CHEBI:28097 (chlorobenzene, 3★) | `MVPPADPHJFYWMZ-UHFFFAOYSA-N` | nombre de la fuente entre los nombres y sinónimos de la entrada |
| decane | `CCCCCCCCCC` | C10H22 | CHEBI:41808 (decane, 3★) | `DIOQZVSQGTUSAI-UHFFFAOYSA-N` | nombre de la fuente entre los nombres y sinónimos de la entrada |
| dichloromethane | `[H]C([H])(Cl)Cl` | CH2Cl2 | CHEBI:15767 (dichloromethane, 3★) | `YMWUJEATGCHHMB-UHFFFAOYSA-N` | nombre de la fuente entre los nombres y sinónimos de la entrada |
| ethanenitrile | `CC#N` | C2H3N | CHEBI:38472 (acetonitrile, 3★) | `WEVYAHXRMPXWCK-UHFFFAOYSA-N` | nombre de la fuente entre los nombres y sinónimos de la entrada |
| ethanol | `CCO` | C2H6O | CHEBI:16236 (ethanol, 3★) | `LFQSCWFLJHTTHZ-UHFFFAOYSA-N` | nombre de la fuente entre los nombres y sinónimos de la entrada |
| methanol | `CO` | CH4O | CHEBI:17790 (methanol, 3★) | `OKKJLVBELUTLKV-UHFFFAOYSA-N` | nombre de la fuente entre los nombres y sinónimos de la entrada |
| methyl ethanoate | `COC(C)=O` | C3H6O2 | CHEBI:77700 (methyl acetate, 3★) | `KXKVLQRXCPHEJC-UHFFFAOYSA-N` | nombre de la fuente entre los nombres y sinónimos de la entrada |
| nonane | `CCCCCCCCC` | C9H20 | CHEBI:32892 (nonane, 3★) | `BKIMMITUMNQMOS-UHFFFAOYSA-N` | nombre de la fuente entre los nombres y sinónimos de la entrada |
| propyl ethanoate | `CCCOC(C)=O` | C5H10O2 | CHEBI:40116 (propyl acetate, 3★) | `YKYONYBAUNKHLG-UHFFFAOYSA-N` | nombre de la fuente entre los nombres y sinónimos de la entrada |
| trichloromethane | `[H]C(Cl)(Cl)Cl` | CHCl3 | CHEBI:35255 (chloroform, 3★) | `HEDRZPFGACZZDS-UHFFFAOYSA-N` | nombre de la fuente entre los nombres y sinónimos de la entrada |

## Archivos de respaldo

Las respuestas crudas de ChEBI quedaron en el directorio de cómputo de la sesión (`solventes_chebi.json`, `solventes_chebi_verif.json`). No están en el repositorio.
