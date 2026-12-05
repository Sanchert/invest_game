import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './App.css';
import App from './App.jsx';

// Версия приложения. МЕНЯЙТЕ ЕЁ КАЖДЫЙ РАЗ, КОГДА ОБНОВЛЯЕТЕ КОД.
// Это заставит браузер очистить старые данные при запуске.
const APP_VERSION = '1.1.21';

const savedVersion = sessionStorage.getItem('app_version');
if (savedVersion !== APP_VERSION) {
  sessionStorage.removeItem('auth_token');   // только хост-токен
  // invest:ABC НЕ трогаем — игроки остаются в своих командах
  sessionStorage.setItem('app_version', APP_VERSION);
  // reload не нужен
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
