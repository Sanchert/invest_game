import { useState, useEffect } from 'react';
import { request } from './connection/http.js';
import { useT } from './strings.js';

export default function ActiveGames({ onRefresh }) {
  const [games, setGames] = useState([]);
  const t = useT();

  const fetchGames = () => {
    request('/games/active')
      .then(data => setGames(data))
      .catch(() => { });
  };

  useEffect(() => {
    fetchGames();
  }, []);

  const finishGame = async (code) => {
    if (!window.confirm(t('forceTerminate', { game_code: code }))) return;
    await request(`/games/${code}/finish`, { method: 'POST' });
    fetchGames();
    if (onRefresh) onRefresh();
  };

  const returnToGame = (code) => {
    localStorage.removeItem('last_active_room');
    window.location.assign(`/board/${code}`);
  };

  if (games.length === 0) return null;

  return (
    <div className="panel active-games-panel">
      <h3 className="active-games-title">{t('unfinishedGames')}</h3>
      <p className="muted active-games-hint">{t('finishTheseGames')}</p>

      <ul className="active-games-list">
        {games.map(g => (
          <li key={g.room_code} className="active-games-item">
            <span className="active-games-code">
              <strong>{g.room_code}</strong> ({g.phase})
            </span>
            <div className="active-games-actions">
              <button
                className="btn primary small"
                onClick={() => returnToGame(g.room_code)}
              >
                {t('returnToGame')}
              </button>
              <button
                className="btn danger small"
                onClick={() => finishGame(g.room_code)}
              >
                {t('finish')}
              </button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
