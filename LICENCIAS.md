# Licencias

El código propio de este repositorio está bajo **Apache-2.0** (archivo `LICENSE`). Se eligió
permisiva, y no GPL, por dos razones: deja abierta la posibilidad de una versión comercial, y
evita necesitar un acuerdo de contribución (CLA) — bajo Apache-2.0 el aporte de un colaborador
ya queda licenciado de forma que se puede incluir en un producto cerrado, cosa que con GPL no
pasa. Apache-2.0 y no MIT porque incluye una concesión expresa de patentes.

## Componentes de terceros

| Componente | Versión | Licencia | Para qué | Cómo se distribuye |
|---|---|---|---|---|
| OpenChemLib | 9.26.0 (`^9.26.0` en `package.json`) | BSD-3-Clause | SMILES, confórmero 3D, MMFF94 | npm, enlazado |
| RDKit MinimalLib | 2026.9.x | BSD-3-Clause | Descriptores 2D | pendiente de incorporar |
| 3Dmol.js | 3.0.0 (`^3.0.0` en `package.json`; `node_modules/3dmol/package.json` dice 3.0.0) | BSD-3-Clause | Visor 3D | enlazado |
| smol-toml | 1.9.1 (`1.9.1` exacta en `package.json`; `node_modules/smol-toml/package.json` dice 1.9.1) | BSD-3-Clause | Leer y escribir los archivos de experimento y de método (TOML) | npm, enlazado |
| occjs (OCC) | 0.9.7 | GPL-3.0-or-later **O** LGPL-3.0-or-later | GFN2-xTB, solvatación | npm. Se elige la opción **LGPL-3.0-or-later**, que permite enlazar desde código con otra licencia |

## Open Babel: ya no está en el repositorio

Hasta el 31-dic-2026 el repositorio traía Open Babel (WebAssembly: `public/lib/openbabel/`, con
su copia de la GPL versión 2) para escribir archivos PDBQT. Open Babel es **GPL-2.0 con archivos
mezclados** (la mayoría de sus archivos dicen «version 2 of the License», sin «o posterior»), así
que no se podía enlazar: corría en un worker propio, a distancia de brazo, con una restricción de
arquitectura escrita en este mismo archivo. La tabla de arriba también listaba Webina (AutoDock
Vina 1.2.3, Apache-2.0), que nunca llegó a estar en el repositorio.

**No verificado:** de qué paquete salió el `openbabel.wasm` que viajaba en `public/lib/openbabel/`.
El binario no traía cadena de versión; en el repositorio quedó escrito que venía del paquete de
Webina, pero eso no se comprobó leyendo el archivo.

Open Babel salió del repositorio al quitar el acoplamiento molecular
([#19](https://github.com/dimacio/demos_computacional/issues/19)); el último commit que lo
contiene es **`2939505`**, donde también está la verificación archivo por archivo de los
encabezados de licencia de Open Babel que se había hecho el 31-dic-2026.

**Hoy ningún componente de terceros de este repositorio es GPL**, salvo occjs, que se toma bajo
su opción LGPL-3.0-or-later (ver la tabla de arriba). Esto no es asesoramiento legal: es lo que
se puede leer en el repositorio y en los paquetes que declara `package.json`.
