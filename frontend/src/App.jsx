import { LangProvider } from './lang.jsx';
import { useAuth } from './hooks/useAuth.js';
import Board from './Board.jsx';
import Landing from './Landing.jsx';
import Player from './Player.jsx';
import { useT } from './strings.js'

export default function App() {
  return (
    <LangProvider>
      <AppContent />
    </LangProvider>
  );
}

function AppContent() {
  const auth = useAuth();
  const path = window.location.pathname;
  const t = useT();

  if (auth.role === 'loading') {
    return <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100vh', color: 'white' }}>{t('loading')}</div>;
  }

  // Защита роута табло
  const board = path.match(/^\/board\/([A-Za-z0-9]+)\/?$/);
  if (board) {
    if (auth.role !== 'host') {
      return <Landing />;
    }
    return <Board code={board[1].toUpperCase()} />;
  }

  // Защита роута игрока
  const play = path.match(/^\/play\/([A-Za-z0-9]+)\/?$/);
  if (play) {
    return <Player code={play[1].toUpperCase()} />;
  }

  return <Landing />;
}
