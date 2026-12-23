import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './App.css';
import App from './App.jsx';
import ErrorBoundary from './ErrorBoundary.jsx';

// Версия приложения. МЕНЯЙТЕ ЕЁ КАЖДЫЙ РАЗ, КОГДА ОБНОВЛЯЕТЕ КОД.
const APP_VERSION = '2.1.3';
const savedVersion = sessionStorage.getItem('app_version');

if (savedVersion !== APP_VERSION) {
  Object.keys(sessionStorage).forEach((key) => {
    if (key.startsWith('invest:')) {
      sessionStorage.removeItem(key);
    }
  });
  sessionStorage.setItem('app_version', APP_VERSION);
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
