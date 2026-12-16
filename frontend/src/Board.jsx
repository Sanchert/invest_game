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
import NewsBlocks from './NewsBlocks.jsx';
import { getNewsStats } from './formatNews.js';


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
      {/* СТРОКА 1: Заголовки */}
      <div className="qr-caption">{t('scanToJoin')}</div>
      <div className="lobby-join">{t('orOpen')}</div>
      <h2 className="lobby-teams-header">{t('teamsJoined')}</h2>

      {/* СТРОКА 2: Контент */}
      <div className="qr-tile">
        <QrCode text={playerUrl(base, board.room_code)} label={t('scanToJoin')} />
      </div>

      <div className="room-code-container">
        <p className="address-text">{t('address', { address: displayAddress(base)})}</p>
        <p className="room-code">{board.room_code}</p>
      </div>

      <div className="lobby-teams-content">
        {board.teams.length === 0
          ? <p className="muted">{t('noTeamsYet')}</p>
          : <TeamStrip teams={board.teams} />}
      </div>

      {/* СТРОКА 3: Статус */}
      <div className="lobby-status-area">
        {isLocalOnly(base) && <p className="banner" role="status">{t('localOnlyHint')}</p>}
        <p className="lobby-status">{counting ? t('startingIn', { n: left }) : status}</p>
      </div>
    </main>
  );
}

const FIRST_HOLD_MS = 8000;
const PAGE_HOLD_MS = 5000;
const PAGE_SCROLL_MS = 1000;
const SLIDE_MS = 1200;
// Сколько миллисекунд давать на одно слово (400мс = комфортный темп для презентации)
const MS_PER_WORD = 400; 
// Базовое время на осмотр заголовка и цены (перед началом чтения)
const BASE_HOLD_MS = 2000;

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

    const waitForImages = async () => {
      const imgs = Array.from(el.querySelectorAll('img'));
      if (!imgs.length) return;
      await Promise.all(imgs.map((img) => {
        if (img.complete) return Promise.resolve();
        return new Promise((resolve) => {
          const done = () => resolve();
          img.addEventListener('load', done, { once: true });
          img.addEventListener('error', done, { once: true });
          const id = setTimeout(done, 3000);
          timeouts.add(id);
        });
      }));
    };

    (async () => {
      try {
        el.scrollTop = 0;
        await nextFrame();
        await nextFrame();
        if (cancelled) return;

        await waitForImages();
        if (cancelled) return;

        const pages = pageCount(el);
        const { words, images } = getNewsStats(text);
        const wordsPerPage = Math.max(1, Math.ceil(words / pages));
        const imagesPerPage = images / pages;

        const IMAGE_HOLD_MS = 2500;
        const dynamicHoldTime =
          BASE_HOLD_MS + wordsPerPage * MS_PER_WORD + imagesPerPage * IMAGE_HOLD_MS;

        const firstHold = Math.max(FIRST_HOLD_MS, dynamicHoldTime);
        const nextHold = Math.max(PAGE_HOLD_MS, dynamicHoldTime);

        await sleep(firstHold);
        if (cancelled) return;

        if (pages > 1) {
          const maxScroll = el.scrollHeight - el.clientHeight;
          const view = el.clientHeight;
          const overlap = 0.85;

          for (let page = 1; page < pages; page += 1) {
            await animateScroll(Math.min(page * (view * overlap), maxScroll), PAGE_SCROLL_MS);
            if (cancelled) return;
            await sleep(nextHold);
            if (cancelled) return;
          }

          // Обратная прокрутка к началу без пауз, с той же скоростью, что и вперёд
          const currentScroll = el.scrollTop;
          if (currentScroll > 0 && maxScroll > 0) {
            const fullForwardMs = (pages - 1) * PAGE_SCROLL_MS;
            const reverseMs = Math.max(300, (currentScroll / maxScroll) * fullForwardMs);
            await animateScroll(0, reverseMs);
            if (cancelled) return;
          }
        }

        if (!cancelled) onDoneRef.current?.();
      } catch (err) {
        console.error('StartupPanel auto-scroll error:', err);
        if (!cancelled) onDoneRef.current?.();
      }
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
      <div
        ref={bodyRef}
        className={`startup-body ${startup.open ? '' : 'muted'}`}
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
          ? <NewsBlocks text={body} zoomable={false} />
          : <p className="news-paragraph">{t('closedText')}</p>}
      </div>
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

  // ИСПРАВЛЕНИЕ МИГАНИЯ И СКАЧКОВ
  useEffect(() => {
    if (phase !== 'snap') return undefined;

    // Шаг 1: Ждем кадр, когда браузер применит transition: none
    const frame1 = requestAnimationFrame(() => {
      // Шаг 2: Мгновенно телепортируем (React обновит только классы, а не DOM)
      setActiveIdx(total);

      // Шаг 3: Ждем еще один кадр, чтобы телепорт отрисовался, и включаем transition обратно
      const frame2 = requestAnimationFrame(() => {
        setTransition(true);
        setPhase('read');
      });
      
      return () => cancelAnimationFrame(frame2);
    });

    return () => cancelAnimationFrame(frame1);
  }, [phase, total]);

  const displayStartups = loop
    ? [...board.startups, ...board.startups, ...board.startups]
    : board.startups;

  return (
    <>
      <header className="board-top">
        <div className="board-top-left">
          <p className="turn-label">{t('turnOf', { n: board.turn_no, total: board.turns_total })}</p>
          <p className="foot-count">· {t('teamsDone', { n: done, total: board.teams.length })}</p>
        </div>
        <p className={`clock ${urgent ? 'urgent' : ''}`} aria-label={t('timeLeft')}>{formatClock(left)}</p>
      </header>
      <div className="timebar"><i className={urgent ? 'urgent' : ''} style={{ width: `${pct}%` }} /></div>

      <main className={`startup-carousel is-carousel ${phase === 'snap' ? 'is-snapping' : ''}`}>
        <div
          ref={trackRef}
          className={`startup-track ${phase === 'snap' ? 'snapping' : ''}`}
          style={{ 
            '--active-idx': activeIdx,
            '--slide-duration': `${SLIDE_MS}ms`,
            transition: transition ? `transform var(--slide-duration) cubic-bezier(0.25, 1, 0.5, 1)` : 'none'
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
                key={i}
                startup={s}
                index={i % total}
                turnNo={board.turn_no}
                cardState={cardState}
                reading={!loop || (phase === 'read' && i === activeIdx)}
                onDone={loop ? advance : undefined}
                // isSnapping={phase === 'snap'}
              />
            );
          })}
        </div>
      </main>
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
        {board.chart && board.chart.price_turns && (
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
        )}
      </main>
    </>
  );
}
