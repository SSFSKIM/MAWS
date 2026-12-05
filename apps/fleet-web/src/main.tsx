import './jitless';
import { createRoot } from 'react-dom/client';
import { Shell } from './Shell';
import './styles/app.css';

createRoot(document.getElementById('root')!).render(<Shell />);
