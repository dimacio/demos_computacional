import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { registerOclResources } from './engines/ocl3d';

// OpenChemLib necesita sus recursos estáticos antes del primer confórmero. Si
// no cargan, la app arranca igual y las herramientas que los usan fallan con la
// causa (EngineError de `ocl`), sin método sustituto.
registerOclResources()
  .catch((e) => console.error(e))
  .finally(() => createRoot(document.getElementById('root')!).render(<App />));
