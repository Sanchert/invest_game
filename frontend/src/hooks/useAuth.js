import { useEffect, useState } from 'react';
import { API_BASE } from '../connection/http.js';

export function useAuth() {
  const [auth, setAuth] = useState({ role: 'loading' });

  useEffect(() => {
    let cancelled = false;
    
    // Берем токен из URL, если он есть (магическая ссылка от start.py)
    const params = new URLSearchParams(window.location.search);
    const urlToken = params.get('host_token');
    
    const url = new URL(`${API_BASE}/auth/me`, window.location.origin);
    if (urlToken) {
      url.searchParams.set('host_token', urlToken);
    }

    fetch(url, { credentials: 'include' })
      .then((res) => res.json())
      .then((data) => {
        if (!cancelled) {
          setAuth(data);
          // Если это ведущий и токен был в URL, очищаем URL для красоты
          if (urlToken && data.role === 'host') {
            window.history.replaceState({}, '', window.location.pathname);
          }
        }
      })
      .catch(() => {
        if (!cancelled) setAuth({ role: 'guest' });
      });

    return () => { cancelled = true; };
  }, []);

  return auth; // Возвращает { role: 'loading' | 'host' | 'player' | 'guest' }
}
