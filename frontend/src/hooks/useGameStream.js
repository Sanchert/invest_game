import { useEffect, useRef } from 'react';

export function useGameStream(code, onUpdate) {
  const timeoutRef = useRef(null);

  useEffect(() => {
    if (!code) return;
    
    const eventSource = new EventSource(`/api/games/${code}/stream`);
    
    eventSource.onmessage = (event) => {
      const data = JSON.parse(event.data);
      if (data.type === 'update') {
        // Защита от шторма: если сигналы идут чаще, чем раз в 150мс, склеиваем их
        if (timeoutRef.current) clearTimeout(timeoutRef.current);
        timeoutRef.current = setTimeout(() => {
          onUpdate();
        }, 150); 
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        onUpdate();
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      eventSource.close();
      clearTimeout(timeoutRef.current);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [code, onUpdate]);
}