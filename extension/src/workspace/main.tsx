import { createRoot } from 'react-dom/client';
import '../styles/global.css';
import App from './App';

const container = document.getElementById('root');
if (!container) throw new Error('BoardLens workspace root element is missing.');
// The workspace owns side-effecting singletons (vision worker, engine worker,
// capture boot). Rendering once keeps boot and worker lifecycles predictable.
createRoot(container).render(<App />);
