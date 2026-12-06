import { useState, useEffect, useCallback, useLayoutEffect } from 'react';
import Chart from './Chart.jsx';
import PriceChart from './PriceChart.jsx';
import { PHASE } from './constants.js';
import PriceList from './PriceList.jsx';
import QrCode from './QrCode.jsx';
import {
  api, displayAddress, isLocalOnly, playerUrl, useCountdown, useServerAddress,
} from './connection/index.js';
import { formatClock, startupColor } from './ui.js';
import { useT } from './strings.js';
import { useGameStream } from './hooks/useGameStream.js';

function LeaveBoard({ phase }) {
  const t = useT();
  const leave = () => {
    const running = phase === PHASE.TURN || phase === PHASE.RESULTS;
    if (running && !window.confirm(t('leaveBoardConfirm'))) return;
    window.location.assign('/');
  };
  return <button className="leave-board" onClick={leave}>{t('leaveBoard')}</button>;
}

export default function Board({ code }) {
  const t = useT();
  
  // 1. Заменяем usePoll на обычные состояния
  const [board, setBoard] = useState(null);
  const [error, setError] = useState(null);

  // 2. Функция обновления данных
  const refresh = useCallback(async () => {
    try {
      const data = await api.board(code);
      setBoard(data);
      setError(null);
    } catch (err) {
      setError(err);
    }
  }, [code]);

  // 3. Подключаем SSE (сервер пришлет сигнал, мы вызовем refresh)
  useGameStream(code, refresh);

  // 4. Первичная загрузка данных при открытии табло
  useEffect(() => {
    refresh();
  }, [refresh]);

  if (!board) {
    const message = error?.status === 404 ? t('gameNotFound')
      : error ? t('connectionLost') : t('loading');
    return (
      <div className="board board-center">
        <p className="board-message">{message}</p>
        <LeaveBoard phase={PHASE.LOBBY} />
      </div>
    );
  }
  return (
    <div className="board">
      <LeaveBoard phase={board.phase} />
      {error && <div className="banner" role="status">{t('connectionLost')}</div>}
      {board.phase === PHASE.LOBBY && <Lobby board={board} />}
      {board.phase === PHASE.TURN && <TurnView board={board} />}
      {board.phase === PHASE.RESULTS && <ResultsView board={board} />}
      {board.phase === PHASE.FINISHED && <FinalView board={board} />}
    </div>
  );
}

function TeamStrip({ teams }) {
  const t = useT();
  return (
    <ul className="team-strip">
      {teams.map((team) => (
        <li key={team.id} className={team.ready ? 'is-ready' : ''}>
          <span className="dot" aria-hidden="true" />
          {team.name}
          <span className="sr-only">{team.ready ? t('ready') : t('waiting')}</span>
        </li>
      ))}
    </ul>
  );
}

function Lobby({ board }) {
  const t = useT();
  const left = useCountdown(board.countdown_ends_at, board.server_time);
  const base = useServerAddress();
  const counting = board.countdown_ends_at && left !== null;
  let status = t('waitingReady');
  if (board.teams.length < board.min_teams) status = t('needTeams', { n: board.min_teams });
  return (
    <main className="lobby">
      <div className="lobby-main">
        <div className="join-row">
          <figure className="qr-figure">
            <figcaption className="qr-caption">{t('scanToJoin')}</figcaption>
            <div className="qr-tile">
              <QrCode text={playerUrl(base, board.room_code)} label={t('scanToJoin')} />
            </div>
          </figure>
          <div className="join-text">
            <p className="lobby-join">{t('orOpen', { address: displayAddress(base) })}</p>
            {/* <p className="lobby-join">{t('roomCode')}</p> */}
            <p className="room-code">{board.room_code}</p>
          </div>
        </div>
        {isLocalOnly(base) && <p className="banner" role="status">{t('localOnlyHint')}</p>}
        <p className="lobby-status">{counting ? t('startingIn', { n: left }) : status}</p>
      </div>
      <div className="lobby-teams">
        <h2>{t('teamsJoined')}</h2>
        {board.teams.length === 0
          ? <p className="muted">{t('noTeamsYet')}</p>
          : <TeamStrip teams={board.teams} />}
      </div>
    </main>
  );
}

function StartupPanel({ startup, index, turnNo, cardState }) {
  const t = useT();
  const body = turnNo === 1 ? startup.description : (startup.news ?? startup.description); 
  return (
    <article 
      className={`startup-panel ${startup.open ? '' : 'is-closed'} ${cardState}`}
      style={{ '--accent': startupColor(index) }}
    >
      <header className="startup-head">
        <h2>{startup.name}</h2>
        {startup.price != null && (
          <p className="price-tag">
            <span>{t('priceShort')}</span>
            <strong className="tnum">{startup.price}</strong>
          </p>
        )}
      </header>
      {startup.open
        ? <p className="startup-body board-clamp">{body}</p> 
        : <p className="startup-body muted">{t('closedText')}</p>}
    </article>
  );
}

function TurnView({ board }) {
  const t = useT();
  const left = useCountdown(board.phase_ends_at, board.server_time);
  const pct = left === null ? 0 : Math.min(100, (left / board.turn_seconds) * 100);
  const done = board.teams.filter((x) => x.ready).length;
  const urgent = left !== null && left <= 10;
  const total = board.startups.length;
  const isCarousel = total > 3; 

  const [activeIdx, setActiveIdx] = useState(isCarousel ? total : 0);
  const [transition, setTransition] = useState(true);

  // Сброс позиции ДО отрисовки кадра
  useLayoutEffect(() => {
    if (!isCarousel) return;
    
    // Если доехали до конца второй копии — прыгаем в начало первой без анимации
    if (activeIdx >= total * 2) {
      setTransition(false);
      setActiveIdx(total);
    } 
    // Как только перепрыгнули, включаем анимацию обратно
    else if (!transition) {
      // Небольшой таймаут все же нужен, чтобы браузер "проглотил" сброс
      const timer = setTimeout(() => setTransition(true), 50);
      return () => clearTimeout(timer);
    }
  }, [activeIdx, total, isCarousel, transition]);

  // Автопрокрутка
  useEffect(() => {
    if (!isCarousel) return;
    const interval = setInterval(() => {
      setActiveIdx((prev) => prev + 1);
    }, 8000);
    return () => clearInterval(interval);
  }, [isCarousel]);
  // Бесшовный переход в начало
  useEffect(() => {
    if (!isCarousel) return;
    // Если доехали до конца третьей копии — прыгаем в начало второй
    if (activeIdx >= total * 2) {
      setTransition(false);
      setActiveIdx(total);
    }
  }, [activeIdx, total, isCarousel]);
  // Возвращаем анимацию после прыжка
  useEffect(() => {
    if (!transition) {
      const timer = setTimeout(() => setTransition(true), 50);
      return () => clearTimeout(timer);
    }
  }, [transition]);
  const displayStartups = isCarousel 
    ? [...board.startups, ...board.startups, ...board.startups] 
    : board.startups;
  return (
    <>
      <header className="board-top">
        <p className="turn-label">{t('turnOf', { n: board.turn_no, total: board.turns_total })}</p>
        <p className={`clock ${urgent ? 'urgent' : ''}`} aria-label={t('timeLeft')}>{formatClock(left)}</p>
      </header>
      <div className="timebar"><i className={urgent ? 'urgent' : ''} style={{ width: `${pct}%` }} /></div>
      <main className={`startup-carousel ${isCarousel ? 'is-carousel' : ''}`}>
        <div 
          className="startup-track" 
          style={isCarousel ? { 
            // ИСПРАВЛЕННАЯ ФОРМУЛА: -12vw (половина карточки) - (activeIdx * 26vw)
            transform: `translateX(calc(-13vw - ${activeIdx * 28}vw))`,
            transition: transition ? 'transform 0.6s cubic-bezier(0.25, 1, 0.5, 1)' : 'none'
          } : {}}
        >
          {displayStartups.map((s, i) => {
            let cardState = 'hidden';
            if (isCarousel) {
              if (i === activeIdx) cardState = 'active';
              else if (i === activeIdx - 1 || i === activeIdx + 1) cardState = 'adjacent';
            } else {
              cardState = 'active';
            }
            return (
              <StartupPanel key={`${s.id}-${i}`} startup={s} index={i % total} 
                turnNo={board.turn_no} cardState={cardState} />
            );
          })}
        </div>
      </main>     
      <footer className="board-foot">
        <TeamStrip teams={board.teams} />
        <p className="foot-count">{t('teamsDone', { n: done, total: board.teams.length })}</p>
      </footer>
    </>
  );
}

function sortedByRank(teams) {
  return [...teams].sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99) || a.name.localeCompare(b.name));
}

function RankList({ teams, showScore }) {
  return (
    <ol className="rank-list">
      {sortedByRank(teams).map((team) => (
        <li key={team.id} className={team.rank === 1 ? 'is-first' : ''}>
          <span className="rank-no">{team.rank}</span>
          <span className="rank-name">{team.name}</span>
          {showScore && <span className="rank-score">{team.score >= 0 ? '+' : ''}{team.score}</span>}
        </li>
      ))}
    </ol>
  );
}

function ResultsView({ board }) {
  const t = useT();
  const left = useCountdown(board.phase_ends_at, board.server_time);
  return (
    <>
      <header className="board-top">
        <p className="turn-label">{t('resultsTitle', { n: board.turn_no })}</p>
        <p className="clock small" aria-live="off">{t('nextTurnIn', { n: left ?? '–' })}</p>
      </header>
      <main className="results-grid">
        <section>
          <h2>{t('newPrices')}</h2>
          <PriceList startups={board.startups} />
        </section>
        <section>
          <h2>{t('ranking')}</h2>
          <RankList teams={board.teams} />
        </section>
      </main>
    </>
  );
}

function FinalView({ board }) {
  const t = useT();
  return (
    <>
      <header className="board-top">
        <p className="turn-label">{t('gameOver')}</p>
        <p className="clock small">{t('finalStandings')}</p>
      </header>
      <main className="results-grid">
        <section>
          <h2>{t('profit')}</h2>
          <RankList teams={board.teams} showScore />
        </section>
        <section>
          <h2>{t('chartTitle')}</h2>
          {board.chart && <Chart turns={board.chart.turns} series={board.chart.series} />}
        </section>
        {board.chart && board.chart.price_turns && (
          <section>
            <h2>{t('priceChartTitle')}</h2>
            <PriceChart startups={board.chart.startups}
              price_turns={board.chart.price_turns} />
          </section>
        )}
      </main>
      <section className="final-prices">
        <h2>{t('finalPrices')}</h2>
        <PriceList startups={board.startups} variant="strip" />
      </section>
      <section className="final-insiders">
        <h2>{t('insidersBought')}</h2>
        <div className="insiders-grid">
          {sortedByRank(board.teams).map((team) => (
            <div key={team.id} className="insider-row">
              <span className="insider-name">{team.name}</span>
              <span className="insider-count tnum">{team.insiders_count}</span>
            </div>
          ))}
        </div>
      </section>
    </>
  );
}
