import '@fontsource-variable/roboto-flex/standard.css';
import '@fontsource-variable/jetbrains-mono/wght.css';
import '@fontsource-variable/material-symbols-rounded/fill.css';
import './styles/tokens.css';
import './styles/base.css';
import './styles/components.css';

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';

const rootEl = document.getElementById('root');
if (!rootEl) {
  throw new Error('Root mount element #root not found.');
}

createRoot(rootEl).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
