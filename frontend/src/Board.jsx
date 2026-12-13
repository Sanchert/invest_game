import { useState, useEffect, useCallback, useLayoutEffect, useRef } from 'react';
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
      {board.phase === PHASE.TURN && (
        <TurnView key={`${board.turn_no}-${board.startups.length}`} board={board} />
      )}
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

const FIRST_HOLD_MS = 8000;
const PAGE_HOLD_MS = 5000;
const PAGE_SCROLL_MS = 1000;
const SLIDE_MS = 600;

function pageCount(el) {
  const view = el.clientHeight;
  const full = el.scrollHeight;
  if (view <= 0 || full - view <= 1) return 1;
  return Math.ceil(full / view);
}

function StartupPanel({ startup, index, turnNo, cardState, reading, onDone }) {
  const t = useT();
  const bodyRef = useRef(null);
  const onDoneRef = useRef(onDone);
  const body = turnNo === 1 ? startup.description : (startup.news ?? startup.description);
  const text = startup.open ? body : t('closedText');

  useLayoutEffect(() => {
    if (bodyRef.current) bodyRef.current.scrollTop = 0;
  }, [cardState, text]);

  useEffect(() => {
    onDoneRef.current = onDone;
  });

  useEffect(() => {
    if (!reading) return undefined;
    const el = bodyRef.current;
    if (!el) return undefined;
    let cancelled = false;
    const timeouts = new Set();
    let raf = 0;
    const sleep = (ms) => new Promise((resolve) => {
      const id = setTimeout(() => {
        timeouts.delete(id);
        resolve();
      }, ms);
      timeouts.add(id);
    });
    const nextFrame = () => new Promise((resolve) => {
      raf = requestAnimationFrame(resolve);
    });
    const animateScroll = (to, ms) => new Promise((resolve) => {
      const from = el.scrollTop;
      const start = performance.now();
      const step = (now) => {
        if (cancelled) {
          resolve();
          return;
        }
        const t = Math.min(1, (now - start) / ms);
        el.scrollTop = from + (to - from) * t;
        if (t < 1) raf = requestAnimationFrame(step);
        else resolve();
      };
      raf = requestAnimationFrame(step);
    });

    (async () => {
      el.scrollTop = 0;
      await nextFrame();
      await nextFrame();
      if (cancelled) return;
      const pages = pageCount(el);
      await sleep(FIRST_HOLD_MS);
      if (cancelled) return;
      if (pages > 1) {
        const maxScroll = el.scrollHeight - el.clientHeight;
        const view = el.clientHeight;
        for (let page = 1; page < pages; page += 1) {
          await animateScroll(Math.min(page * view, maxScroll), PAGE_SCROLL_MS);
          if (cancelled) return;
          await sleep(PAGE_HOLD_MS);
          if (cancelled) return;
        }
      }
      onDoneRef.current?.();
    })();

    return () => {
      cancelled = true;
      timeouts.forEach((id) => clearTimeout(id));
      cancelAnimationFrame(raf);
    };
  }, [reading, text]);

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
      <p ref={bodyRef} className={`startup-body ${startup.open ? '' : 'muted'}`}>{text}</p>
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
  const loop = total >= 2;
  const trackRef = useRef(null);

  const [activeIdx, setActiveIdx] = useState(loop ? total : 0);
  const [transition, setTransition] = useState(true);
  const [phase, setPhase] = useState('read');

  const advance = useCallback(() => {
    if (total < 2) return;
    setPhase('slide');
    setTransition(true);
    setActiveIdx((i) => i + 1);
  }, [total]);

  useEffect(() => {
    if (phase !== 'slide' || total < 2) return undefined;
    const track = trackRef.current;
    let doneSliding = false;
    const finish = () => {
      if (doneSliding) return;
      doneSliding = true;
      if (activeIdx >= total * 2) {
        setTransition(false);
        setActiveIdx(total);
        setPhase('snap');
      } else {
        setPhase('read');
      }
    };
    const onEnd = (event) => {
      if (event.target === track && event.propertyName === 'transform') finish();
    };
    track?.addEventListener('transitionend', onEnd);
    const backup = setTimeout(finish, SLIDE_MS + 80);
    return () => {
      doneSliding = true;
      track?.removeEventListener('transitionend', onEnd);
      clearTimeout(backup);
    };
  }, [phase, activeIdx, total]);

  useEffect(() => {
    if (phase !== 'snap') return undefined;
    const id = setTimeout(() => {
      setTransition(true);
      setPhase('read');
    }, 50);
    return () => clearTimeout(id);
  }, [phase]);

  const displayStartups = loop
    ? [...board.startups, ...board.startups, ...board.startups]
    : board.startups;
  return (
    <>
      <header className="board-top">
        <p className="turn-label">{t('turnOf', { n: board.turn_no, total: board.turns_total })}</p>
        <p className={`clock ${urgent ? 'urgent' : ''}`} aria-label={t('timeLeft')}>{formatClock(left)}</p>
      </header>
      <div className="timebar"><i className={urgent ? 'urgent' : ''} style={{ width: `${pct}%` }} /></div>
      <main className="startup-carousel is-carousel">
        <div
          ref={trackRef}
          className="startup-track"
          style={{
            transform: `translateX(calc(-19vw - ${activeIdx * 40}vw))`,
            transition: transition ? 'transform 0.6s cubic-bezier(0.25, 1, 0.5, 1)' : 'none',
          }}
        >
          {displayStartups.map((s, i) => {
            let cardState = 'active';
            if (loop) {
              if (i === activeIdx) cardState = 'active';
              else if (i === activeIdx - 1 || i === activeIdx + 1) cardState = 'adjacent';
              else cardState = 'hidden';
            }
            return (
              <StartupPanel
                key={`${s.id}-${i}`}
                startup={s}
                index={i % total}
                turnNo={board.turn_no}
                cardState={cardState}
                reading={!loop || (phase === 'read' && i === activeIdx)}
                onDone={loop ? advance : undefined}
              />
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
