# Licencias

El código propio de este repositorio está bajo **Apache-2.0** (archivo `LICENSE`). Se eligió
permisiva, y no GPL, por dos razones: deja abierta la posibilidad de una versión comercial, y
evita necesitar un acuerdo de contribución (CLA) — bajo Apache-2.0 el aporte de un colaborador
ya queda licenciado de forma que se puede incluir en un producto cerrado, cosa que con GPL no
pasa. Apache-2.0 y no MIT porque incluye una concesión expresa de patentes.

## Componentes de terceros

| Componente | Versión | Licencia | Para qué | Cómo se distribuye |
|---|---|---|---|---|
| OpenChemLib | ^9.26.0 | BSD-3-Clause | SMILES, confórmero 3D, MMFF94 | npm, enlazado |
| RDKit MinimalLib | 2026.9.x | BSD-3-Clause | Descriptores 2D | pendiente de incorporar |
| 3Dmol.js | 2.4.2 | BSD-3-Clause | Visor 3D | enlazado |
| occjs (OCC) | 0.9.7 | GPL-3.0-or-later **O** LGPL-3.0-or-later | GFN2-xTB, solvatación | npm. Se elige la opción **LGPL-3.0-or-later**, que permite enlazar desde código con otra licencia |
| Webina (AutoDock Vina 1.2.3) | 1.0.5 | Apache-2.0 | Docking | WebAssembly servido por la app |
| Open Babel | 3.x | **GPL-2.0, con archivos mezclados** | Conversión a PDBQT | WebAssembly, **a distancia de brazo** (ver abajo) |

## La restricción de Open Babel

El archivo de copyright de Debian para Open Babel 3.1.1 declara el paquete como GPL-2 y aclara
que sólo *algunos* archivos son «versión 2 o posterior». Si hay un solo archivo GPL-2.0-only en
la compilación que se usa, ese binario no se puede combinar con código GPL-3.0 ni absorberse en
un conjunto con otra licencia. **No se verificó archivo por archivo.**

Por eso, mientras Open Babel siga en el proyecto:

- **No se enlaza.** Se carga en un contexto separado (iframe o worker propio), se le pasa texto
  y se recibe texto. Es lo que hace Webina en su propio bundle. En este repositorio corre en un
  worker clásico propio, `public/lib/openbabel/obabel-worker.js`, que se sirve tal cual desde
  `public/` y no pasa por el empaquetador; el adaptador `src/engines/obabel.ts` sólo le manda el
  molfile y el pH y recibe el texto PDBQT o el mensaje de error.
- Viaja con su licencia, sin mezclarse con el resto.
- Ninguna función del núcleo importa símbolos de Open Babel.

Esta es una **restricción de arquitectura, no una preferencia de estilo**: si alguien la
rompe enlazándolo directamente, cambia la licencia efectiva de todo el conjunto.

### Salida prevista

Reemplazar Open Babel por un escritor de PDBQT propio, usando **Meeko** (Forli lab, Scripps)
como implementación de referencia contra la cual validarlo. Meeko es LGPL-2.1-or-later, pero es
Python: no corre en el navegador sin Pyodide. Se usa como generador de los PDBQT de referencia
para los tests, no como dependencia del producto. Ver el registro de validación.
