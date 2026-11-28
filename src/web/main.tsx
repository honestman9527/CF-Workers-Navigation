import '@nav/styles.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import App from '@nav/App';
import { startBootstrapPrefetch } from '@nav/features/bootstrap/store';

startBootstrapPrefetch();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
