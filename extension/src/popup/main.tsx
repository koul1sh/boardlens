import { createRoot } from 'react-dom/client';
import '../styles/global.css';
import App from './App';

const container = document.getElementById('root');
if (!container) throw new Error('BoardLens popup root element is missing.');
createRoot(container).render(<App />);
