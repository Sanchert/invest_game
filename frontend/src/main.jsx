import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './App.css';
import App from './App.jsx';

// Версия приложения. МЕНЯЙТЕ ЕЁ КАЖДЫЙ РАЗ, КОГДА ОБНОВЛЯЕТЕ КОД.
// Это заставит браузер очистить старые данные при запуске.
const APP_VERSION = '1.0.2';

const savedVersion = sessionStorage.getItem('app_version');
if (savedVersion !== APP_VERSION) {
  // Очищаем всё старое
  sessionStorage.clear();
  localStorage.removeItem('token'); // на всякий случай
  localStorage.removeItem('host_session');
  
  // Ставим новую версию
  sessionStorage.setItem('app_version', APP_VERSION);
  
  // Если в URL есть токен ведущего, сохраняем его, чтобы не потерять при перезагрузке
  const urlParams = new URLSearchParams(window.location.search);
  const hostToken = urlParams.get('host_token');
  
  // Перезагружаем страницу, чтобы игра стартовала с чистого листа
  if (hostToken) {
    window.location.replace(`/?host_token=${hostToken}`);
  } else {
    window.location.reload();
  }
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
