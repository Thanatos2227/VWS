import React from 'react';
import ReactDOM from 'react-dom/client';
import StandaloneAppShell from './components/standalone/StandaloneAppShell';
import './index.css';

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error('Failed to find root element with id "root".');
}

ReactDOM.createRoot(rootElement).render(
  <React.StrictMode>
    <StandaloneAppShell />
  </React.StrictMode>
);
