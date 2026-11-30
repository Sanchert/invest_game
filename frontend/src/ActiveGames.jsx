import { useState, useEffect } from 'react';

export default function ActiveGames({ onRefresh }) {
  const [games, setGames] = useState([]);

  const fetchGames = () => {
    fetch('/api/games/active', { credentials: 'include' })
      .then(res => res.json())
      .then(data => setGames(data))
      .catch(() => {});
  };

  useEffect(() => {
    fetchGames();
  }, []);

  const finishGame = async (code) => {
    if (!window.confirm(`Принудительно завершить игру ${code}?`)) return;
    await fetch(`/api/games/${code}/finish`, { method: 'POST', credentials: 'include' });
    fetchGames();
    if (onRefresh) onRefresh(); // Обновляем библиотеку стартапов
  };

  if (games.length === 0) return null;

  return (
    <div className="panel" style={{ border: '1px solid #f5c6cb', background: '#fff3f3' }}>
      <h3 style={{ color: '#B3261E', margin: '0 0 10px 0' }}>Незавершенные игры</h3>
      <p className="muted" style={{ fontSize: '0.9em', marginBottom: '10px' }}>
        Эти игры блокируют редактирование стартапов. Завершите их, чтобы освободить библиотеку.
      </p>
      <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
        {games.map(g => (
          <li key={g.room_code} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
            <span><strong>{g.room_code}</strong> ({g.phase})</span>
            <button className="btn danger small" onClick={() => finishGame(g.room_code)}>Завершить</button>
          </li>
        ))}
      </ul>
    </div>
  );
}