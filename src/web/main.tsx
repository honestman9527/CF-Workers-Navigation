import '@/styles.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import App from '@/App';
import { startBootstrapPrefetch } from '@/features/bootstrap/store';

startBootstrapPrefetch();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
