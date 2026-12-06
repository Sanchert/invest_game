import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './App.css';
import App from './App.jsx';

// Версия приложения. МЕНЯЙТЕ ЕЁ КАЖДЫЙ РАЗ, КОГДА ОБНОВЛЯЕТЕ КОД.
// Это заставит браузер очистить старые данные при запуске.
const APP_VERSION = '1.1.26';
const savedVersion = sessionStorage.getItem('app_version');

if (savedVersion !== APP_VERSION) {
  // Очищаем ТОЛЬКО данные игр, не трогая auth_token!
  Object.keys(sessionStorage).forEach(key => {
    if (key.startsWith('invest:')) {
      sessionStorage.removeItem(key);
    }
  });
  sessionStorage.setItem('app_version', APP_VERSION);
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
