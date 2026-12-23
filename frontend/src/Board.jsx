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


function LeaveBoard({ phase, code }) {
  const t = useT();
  const leave = () => {
    const running = phase === PHASE.TURN || phase === PHASE.RESULTS;
    if (running && !window.confirm(t('leaveBoardConfirm'))) return;
    // Сохраняем код комнаты перед выходом, чтобы можно было вернуться
    localStorage.setItem('last_active_room', code);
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
        <LeaveBoard phase={PHASE.LOBBY} code={code} />
      </div>
    );
  }
  return (
    <div className="board">
      <LeaveBoard phase={board.phase} code={code} />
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

const SLIDE_MS = 1200;
const FIRST_HOLD_MS  = 4000; // pause on the first screen of the card
const PAGE_HOLD_MS   = 3000; // minimum pause on any screen
const PAGE_SCROLL_MS = 800;  // длительность одного плавного скролла
const BASE_HOLD_MS   = 1000; // duration of a single smooth scroll
const MS_PER_WORD    = 250;  // reading speed (~240 words/min)
const IMAGE_HOLD_MS  = 1500; // addition for one fully visible image
const BRIEF_HOLD_MS  = 800;  // pause if there is no "readable" content on the screen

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

      imgs.forEach((img) => {
        try { img.loading = 'eager'; } catch { /* noop */ }
      });

      await Promise.all(imgs.map((img) => {
        if (img.complete && img.naturalWidth > 0) return Promise.resolve();
        return new Promise((resolve) => {
          let finished = false;
          const finish = () => {
            if (finished) return;
            finished = true;
            resolve();
          };
          img.addEventListener('load', finish, { once: true });
          img.addEventListener('error', finish, { once: true });
          const id = setTimeout(finish, 5000);
          timeouts.add(id);
        });
      }));
    };

    const countWords = (s) =>
      String(s || '').trim().split(/\s+/).filter(Boolean).length;

    /** How many words/images are visible in the given viewport band.
     *  topOffset / bottomOffset — смещения от верха контейнера (0..clientHeight).
     *  По умолчанию — весь вьюпорт. */
    const measureVisibleContent = (topOffset = 0, bottomOffset = null) => {
      const cRect = el.getBoundingClientRect();
      const viewTop = cRect.top + topOffset;
      const viewBottom = cRect.top + (bottomOffset == null ? el.clientHeight : bottomOffset);

      let words = 0;
      let images = 0;

      const range = document.createRange();
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
        acceptNode(node) {
          if (!node.nodeValue || !node.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
          if (node.parentElement?.closest('.news-figure--brief')) {
            return NodeFilter.FILTER_REJECT;
          }
          return NodeFilter.FILTER_ACCEPT;
        },
      });

      let node;
      while ((node = walker.nextNode())) {
        const totalWords = countWords(node.nodeValue);
        if (!totalWords) continue;

        range.selectNodeContents(node);
        const rects = range.getClientRects();

        let totalHeight = 0;
        let visibleHeight = 0;

        for (const r of rects) {
          if (r.height <= 0) continue;
          totalHeight += r.height;

          const interTop = Math.max(r.top, viewTop);
          const interBottom = Math.min(r.bottom, viewBottom);
          if (interBottom > interTop) visibleHeight += interBottom - interTop;
        }

        if (totalHeight > 0 && visibleHeight > 0) {
          words += totalWords * (visibleHeight / totalHeight);
        }
      }

      el.querySelectorAll('img').forEach((img) => {
        if (img.classList.contains('news-image--brief')) return;

        const r = img.getBoundingClientRect();
        if (r.height <= 0) return;

        const interTop = Math.max(r.top, viewTop);
        const interBottom = Math.min(r.bottom, viewBottom);

        if (interBottom > interTop) {
          images += (interBottom - interTop) / r.height;
        }
      });

      return { words, images };
    };

    const holdForVisible = (deltaTop = null) => {
      const view = el.clientHeight;

      let topOffset = 0;
      let bottomOffset = view;
      if (typeof deltaTop === 'number' && deltaTop > 0) {
        topOffset = Math.max(0, view - deltaTop);
      }

      let words = 0;
      let images = 0;
      try {
        ({ words, images } = measureVisibleContent(topOffset, bottomOffset));
      } catch (err) {
        console.warn('[StartupPanel] measureVisibleContent failed:', err);
        return PAGE_HOLD_MS;
      }

      const hasOverflow = el.scrollHeight - el.clientHeight > 4;

      if (words < 0.5 && images < 0.1) {
        return hasOverflow ? PAGE_HOLD_MS : BRIEF_HOLD_MS;
      }

      const hold = BASE_HOLD_MS + words * MS_PER_WORD + images * IMAGE_HOLD_MS;
      return Math.max(PAGE_HOLD_MS, hold);
    };

    const getOffsetTop = (node) => {
      const elRect = el.getBoundingClientRect();
      const nodeRect = node.getBoundingClientRect();
      const scale = el.offsetHeight > 0 ? elRect.height / el.offsetHeight : 1;
      return (nodeRect.top - elRect.top) / scale + el.scrollTop;
    };

    const PAUSE_GAP = 24;

    const refreshGeometry = () => {
      const view = el.clientHeight;
      const stepPx = Math.max(1, Math.round(view * 0.85));
      const maxScrollNow = el.scrollHeight - el.clientHeight;

      const pauses = Array.from(el.querySelectorAll('[data-pause="true"]'))
        .map((node) => {
          const top = getOffsetTop(node);
          const cs = getComputedStyle(node);
          const height = node.offsetHeight
            + (parseFloat(cs.marginTop) || 0)
            + (parseFloat(cs.marginBottom) || 0);

          return {
            top,
            before: Math.max(0, top - view),
            after: Math.max(0, Math.min(maxScrollNow, top + height - PAUSE_GAP)),
          };
        })
        .sort((a, b) => a.top - b.top);

      return { view, stepPx, maxScrollNow, pauses };
    };

    (async () => {
      try {
        el.scrollTop = 0;
        await nextFrame();
        await nextFrame();
        if (cancelled) return;

        await waitForImages();
        await nextFrame();
        await sleep(80);
        if (cancelled) return;

        let initialHold = holdForVisible();
        if (initialHold > BRIEF_HOLD_MS) {
          initialHold = Math.max(FIRST_HOLD_MS, initialHold);
        }
        await sleep(initialHold);
        if (cancelled) return;

        let steps = 0;
        const MAX_STEPS = 80;

        while (!cancelled && steps < MAX_STEPS) {
          const { view, stepPx, maxScrollNow, pauses } = refreshGeometry();
          const current = el.scrollTop;

          if (current >= maxScrollNow - 2) break;

          const nextPause = pauses.find((p) => p.after > current + 2);

          let target = null;
          let isPauseAfter = false;

          if (nextPause) {
            const { before, after } = nextPause;
            if (current < before - 1) {
              const nextNormal = Math.min(current + stepPx, maxScrollNow);
              target = nextNormal >= before - 1 ? before : nextNormal;
            } else if (current < after - 1) {
              target = after;
              isPauseAfter = true;
            } else {
              target = Math.min(current + stepPx, maxScrollNow);
            }
          } else {
            target = Math.min(current + stepPx, maxScrollNow);
          }

          if (target === null) break;
          if (Math.abs(target - current) < 1) {
            if (isPauseAfter) break;
            break;
          }

          const prevTop = el.scrollTop;
          await animateScroll(target, PAGE_SCROLL_MS);
          const deltaTop = Math.abs(el.scrollTop - prevTop);
          steps++;

          await sleep(holdForVisible(deltaTop));
          if (cancelled) return;
        }

        if (steps > 0 && el.scrollTop > 0) {
          const { stepPx } = refreshGeometry();
          const speed = stepPx / PAGE_SCROLL_MS;
          const reverseMs = Math.max(300, Math.min(6000, el.scrollTop / speed));
          await animateScroll(0, reverseMs);
          if (cancelled) return;
        }

        await sleep(300);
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
