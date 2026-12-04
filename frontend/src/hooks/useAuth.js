import { useEffect, useState } from 'react';
import { request } from '../connection/http.js';

export function useAuth() {
  const [auth, setAuth] = useState({ role: 'loading' });

  useEffect(() => {
    let cancelled = false;

    async function init() {
      // 1. Проверяем URL на наличие токена ведущего ПЕРЕД запросом
      const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''));
      const urlToken = hashParams.get('host_token');
      
      if (urlToken) {
        sessionStorage.setItem('auth_token', urlToken);
        window.history.replaceState({}, '', window.location.pathname);
      }

      // 2. Спрашиваем сервер, кто мы (теперь токен уже точно в sessionStorage)
      try {
        const me = await request('/auth/me');
        if (!cancelled) setAuth(me);
      } catch {
        if (!cancelled) setAuth({ role: 'guest' });
      }
    }

    init();
    return () => { cancelled = true; };
  }, []);

  return auth;
}
