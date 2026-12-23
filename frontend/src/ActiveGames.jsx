import { useState, useEffect } from 'react';
import { request } from './connection/http.js';
import { useT } from './strings.js';

export default function ActiveGames({ onRefresh }) {
  const t = useT();
  const [games, setGames] = useState([]);
  const [error, setError] = useState(null);

  const fetchGames = () => {
    request('/games/active')
      .then(data => {
        setGames(data);
        setError(null);
      })
      .catch(() => setError(t('connectionLost')));
  };

  useEffect(() => {
    fetchGames();
  }, []);

  const finishGame = async (code) => {
    if (!window.confirm(t('activeGamesFinishConfirm', { code }))) return;
    await request(`/games/${code}/finish`, { method: 'POST' });
    fetchGames();
    if (onRefresh) onRefresh(); // Обновляем библиотеку стартапов
  };

  if (games.length === 0) return null;

  return (
    <div className="panel" style={{ border: '1px solid #f5c6cb', background: '#fff3f3' }}>
      <h3 style={{ color: '#B3261E', margin: '0 0 10px 0' }}>{t('activeGamesTitle')}</h3>
      <p className="muted" style={{ fontSize: '0.9em', marginBottom: '10px' }}>
        {t('activeGamesHint')}
      </p>
      {error && <p className="error" style={{ fontSize: '0.9em', margin: '0 0 8px 0' }}>{error}</p>}
      <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
        {games.map(g => (
          <li key={g.room_code} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
            <span><strong>{g.room_code}</strong> ({g.phase})</span>
            <button className="btn danger small" onClick={() => finishGame(g.room_code)}>{t('activeGamesFinish')}</button>
          </li>
        ))}
      </ul>
    </div>
  );
}
