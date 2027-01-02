import { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import Chart from './Chart.jsx';
import {
  api, clearSession, loadSession, NETWORK_ERROR, useCountdown,
} from './connection/index.js';
import { useGameStream } from './hooks/useGameStream.js';
import { PHASE } from './constants.js';
import JoinForm from './JoinForm.jsx';
import NewsBlocks from './NewsBlocks.jsx';
import { useSwipeable } from 'react-swipeable';
import PriceChart from './PriceChart.jsx';
import { t, useT } from './strings.js';
import { formatClock, signed, startupColor } from './ui.js';
import { useTrader } from './useTrader.js';
import RulesModal from './components/RulesModal.jsx';

const STORAGE_CODE = 'join_room_code';
const STORAGE_NAME = 'join_team_name';

export default function Player({ code }) {
  const t = useT();
  const [session, setSession] = useState(() => loadSession(code));
  const [showRules, setShowRules] = useState(false);
  if (!session) {
    return (
      <div className="phone">
        <div className="phone-pad">
          <div className="phone-header">
            <h1 className="phone-title">{t('appName')}</h1>
            <button type="button"
              className="rules-trigger-btn mobile-icon"
              onClick={() => setShowRules(true)}
              title={t('rulesModal') || 'Правила'}>
              ?
            </button>
          </div>
          <JoinForm fixedCode={code} onJoined={(_room, s) => setSession(s)} />
        </div>
        <RulesModal isOpen={showRules} onClose={() => setShowRules(false)} />
      </div>
    );
  }
  return <Game code={code} token={session.token}
    onLost={() => {
      clearSession(code);
      sessionStorage.removeItem(STORAGE_CODE);
      sessionStorage.removeItem(STORAGE_NAME);
      sessionStorage.removeItem(`turn_tab_${code}`);
      sessionStorage.removeItem('host_form_values');
      setSession(null);
    }} />;
}

function Game({ code, token, onLost }) {
  const t = useT();
  const pausedRef = useRef(false);

  // Stable onLost for use in effects/callbacks
  const onLostRef = useRef(onLost);
  onLostRef.current = onLost;

  const [board, setBoard] = useState(null);
  const [me, setMe] = useState(null);
  const [boardError, setBoardError] = useState(null);
  const [toast, setToast] = useState('');
  const toastTimer = useRef();

  // Reset local data before the parent unmounts Game.
  // Without this, there could be a frame with partially stale board/me data (leading to a render crash).
  const lost = useCallback(() => {
    setBoard(null);
    setMe(null);
    onLostRef.current?.();
  }, []);

  const refresh = useCallback(async () => {
    let boardData = null;
    try {
      boardData = await api.board(code);
      setBoard(boardData);
      setBoardError(null);
    } catch (err) {
      setBoardError(err);
    }

    // In the TURN phase, we do not overwrite 'me' until the user has finished entering their trades.
    // In all other phases (LOBBY, RESULTS, FINISHED), we always update it,
    // even if pausedRef.current is true (i.e., trading is no longer active).
    const trading = boardData?.phase === PHASE.TURN && pausedRef.current;
    if (!trading) {
      try {
        const newMe = await api.me(code, token);
        setMe(newMe);
      } catch (err) {
        if (err.status === 401 || err.status === 404) lost();
      }
    }
  }, [code, token, lost]);

  useGameStream(code, refresh);

  useEffect(() => {
    refresh();
  }, [refresh]);

  // Background heartbeat every 10 seconds. If a 401/404 error occurs, the session is considered lost;
  // redirect to JoinForm (otherwise, the app ends up in a "stuck" state, with a flood of 401 errors in the log).
  useEffect(() => {
    const pingServer = async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        await api.me(code, token);
      } catch (err) {
        if (err.status === 401 || err.status === 404) lost();
      }
    };
    pingServer();
    const intervalId = setInterval(pingServer, 10000);
    return () => clearInterval(intervalId);
  }, [code, token, lost]);

  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') refresh();
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
  }, [refresh]);

  const flash = (message) => {
    setToast(message);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(''), 4000);
  };

  const run = async (action) => {
    try {
      return await action();
    } catch (err) {
      if (err.status === 401 || err.status === 404) lost();
      else if (err.code === NETWORK_ERROR) flash(t('connectionLost'));
      else flash(err.message);
      return null;
    }
  };

  const refreshMe = async () => {
    const fresh = await run(() => api.me(code, token));
    if (fresh) setMe(fresh);
  };

  if (!board || !me) {
    return (
      <div className="phone"><div className="phone-pad">
        <p className="muted">{boardError ? t('connectionLost') : t('loading')}</p>
      </div></div>
    );
  }
  return (
    <>
      <GameBody {...{ code, token, board, me, setMe, run, refreshMe, pausedRef, boardError }} />
      {toast && <div className="toast" role="alert">{toast}</div>}
    </>
  );
}

function GameBody({ code, token, board, me, setMe, run, refreshMe, pausedRef, boardError }) {
  const t = useT();
  const prices = useMemo(() => Object.fromEntries((board.startups ?? []).map((s) => [
    s.id, board.phase === PHASE.TURN && s.open ? s.price : null,
  ])), [board]);
  const trader = useTrader({
    me, prices, setMe, refresh: refreshMe, pausedRef,
    send: (startupId, shares) => api.trade(code, token, startupId, shares),
  });
  const shown = trader.view;
  const ctx = { code, token, board, me: shown, setMe, run, refreshMe, trader };
  return (
    <div className={`phone ${board.phase === PHASE.TURN ? 'is-turn' : ''}`}>
      <PhoneHeader board={board} me={shown} />
      <div className="phone-pad">
        {boardError && <p className="notice" role="status">{t('connectionLost')}</p>}
        {board.phase === PHASE.LOBBY && <LobbyView {...ctx} />}
        {board.phase === PHASE.TURN && <TurnView {...ctx} />}
        {board.phase === PHASE.RESULTS && <ResultsView {...ctx} />}
        {board.phase === PHASE.FINISHED && <FinalView {...ctx} />}
      </div>
    </div>
  );
}

function PhoneHeader({ board, me }) {
  const t = useT();
  const left = useCountdown(board.phase_ends_at, board.server_time);
  const timed = board.phase === PHASE.TURN || board.phase === PHASE.RESULTS;
  const pct = timed && left !== null
    ? Math.min(100, (left / (board.phase === PHASE.TURN ? board.turn_seconds : 15)) * 100) : 0;
  const urgent = board.phase === PHASE.TURN && left !== null && left <= 10;
  let label = t('appName');
  if (board.phase === PHASE.TURN) label = t('turnOf', { n: board.turn_no, total: board.turns_total });
  if (board.phase === PHASE.RESULTS) label = t('resultsTitle', { n: board.turn_no });
  if (board.phase === PHASE.FINISHED) label = t('gameOver');
  return (
    <header className="p-head">
      <div className="p-head-row">
        <div>
          <p className="p-team">{me?.name ?? ''}</p>
          <p className="p-phase">
            {label}{timed && left !== null && <> · <span className="tnum">{formatClock(left)}</span></>}
          </p>
        </div>
        <div className="p-cash">
          <span className="tnum p-cash-value">{me?.cash ?? 0}</span>
          <span className="p-cash-label">
            {t('cash')} · {t('capital')} <span className="tnum">{me?.capital ?? 0}</span>
          </span>
        </div>
      </div>
      {timed && <div className="timebar"><i className={urgent ? 'urgent' : ''} style={{ width: `${pct}%` }} /></div>}
    </header>
  );
}

function LobbyView({ code, token, board, me, run, refreshMe }) {
  const t = useT();
  const left = useCountdown(board.countdown_ends_at, board.server_time);
  const toggle = async () => {
    await run(() => (me.ready ? api.unready(code, token) : api.ready(code, token)));
    await refreshMe();
  };
  const leave = async () => {
    const done = await run(async () => { await api.leave(code, token); return true; });
    if (done) {
      clearSession(code);
      sessionStorage.removeItem(STORAGE_CODE);
      sessionStorage.removeItem(STORAGE_NAME);
      sessionStorage.removeItem(`turn_tab_${code}`);
      sessionStorage.removeItem('host_form_values');
      window.location.reload();
    }
  };
  let status = t('waitingReady');
  const teams = board.teams ?? [];
  if (teams.length < board.min_teams) status = t('needTeams', { n: board.min_teams });
  return (
    <section className="stack">
      <div className="panel">
        <p className="muted">{board.countdown_ends_at && left !== null ? t('startingIn', { n: left }) : status}</p>
      </div>
      <div className="panel">
        <h2>{t('teamsJoined')}</h2>
        <ul className="team-list">
          {teams.map((team) => (
            <li key={team.id} className={team.ready ? 'is-ready' : ''}>
              <span>{team.name}</span>
              <span className="tag">{team.ready ? t('ready') : t('waiting')}</span>
            </li>
          ))}
        </ul>
      </div>
      <button className={`btn ${me.ready ? 'ghost' : 'primary'}`} onClick={toggle}>
        {me.ready ? t('notReady') : t('imReady')}
      </button>
      <button className="btn link" onClick={leave}>{t('leaveGame')}</button>
    </section>
  );
}

function NewsCard({ startup, index, turnNo }) {
  const t = useT();
  const body = turnNo === 1 ? startup.description : (startup.news ?? startup.description);
  return (
    <article className={`ticket news-card ${startup.open ? '' : 'is-closed'}`}
      style={{ '--accent': startupColor(index) }}>
      <div className="ticket-head">
        <h3>{startup.name}</h3>
        {!startup.open && <span className="tag">{t('closed')}</span>}
      </div>
      <div className="ticket-body">
        {startup.open ? <NewsBlocks text={body} zoomable /> : <p>{t('closedText')}</p>}
      </div>
      {turnNo > 1 && startup.open && startup.news && (
        <details className="about">
          <summary>{t('about')}</summary>
          <NewsBlocks text={startup.description} zoomable />
        </details>
      )}
    </article>
  );
}

function TradeCard({ startup, index, shares, cash, locked, onTap }) {
  const t = useT();
  const price = startup.price;
  const tradable = startup.open && !locked;
  const canBuy = (n) => tradable && price > 0 && cash >= n * price;
  const canSell = (n) => tradable && shares >= n;
  return (
    <article className={`ticket trade-card ${startup.open ? '' : 'is-closed'}`}
      style={{ '--accent': startupColor(index) }}>
      <div className="ticket-head">
        <h3>{startup.name}</h3>
        {!startup.open
          ? <span className="tag">{t('closed')}</span>
          : <p className="price-tag"><span>{t('priceShort')}</span><strong className="tnum">{price}</strong></p>}
      </div>
      {startup.open && (
        <div className="trade">
          <div className="trade-info">
            <span className="tnum trade-shares">{shares}</span>
            <span className="muted">{price === 0 ? t('worthless') : t('shares')}</span>
          </div>
          <div className="stepper" role="group" aria-label={startup.name}>
            <button className="step" disabled={!canSell(5)} onClick={() => onTap(startup.id, -5)}>−5</button>
            <button className="step" disabled={!canSell(1)} onClick={() => onTap(startup.id, -1)} aria-label={t('sell')}>−1</button>
            <button className="step" disabled={!canBuy(1)} onClick={() => onTap(startup.id, 1)} aria-label={t('buy')}>+1</button>
            <button className="step" disabled={!canBuy(5)} onClick={() => onTap(startup.id, 5)}>+5</button>
          </div>
        </div>
      )}
    </article>
  );
}

function TipCard({ tip, color }) {
  return (
    <li className="tip" style={{ '--accent': color }}>
      <strong>{tip.startup_name}</strong>
      <span>{tip.text}</span>
    </li>
  );
}

function TurnView({ code, token, board, me, setMe, run, refreshMe, trader }) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [tab, setTab] = useState(() => {
    const saved = sessionStorage.getItem(`turn_tab_${code}`);
    return saved ? parseInt(saved, 10) : 0;
  });

  const confirmTimer = useRef();
  const tabsRef = useRef(null);
  const locked = me.ready || busy;

  const startups = board.startups ?? [];
  const teams = board.teams ?? [];
  const insiders = me.insiders ?? [];
  const owned = me.owned ?? {};

  const colorOf = (startupId) => startupColor(startups.findIndex((s) => s.id === startupId));
  const thisTurn = insiders.filter((i) => i.turn === board.turn_no);
  const earlier = insiders.filter((i) => i.turn < board.turn_no);
  const done = teams.filter((x) => x.ready).length;

  const scrollToTabs = () => {
    const el = tabsRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const top = Math.max(0, window.scrollY + rect.top - 8);
    window.scrollTo(0, top);
  };

  useEffect(() => {
    sessionStorage.setItem(`turn_tab_${code}`, String(tab));
  }, [tab, code]);

  const goTo = (index) => {
    setTab(index);
    scrollToTabs();
  };

  const swipeHandlers = useSwipeable({
    onSwipedLeft: () => { if (tab === 0) { setTab(1); scrollToTabs(); } },
    onSwipedRight: () => { if (tab === 1) { setTab(0); scrollToTabs(); } },
    preventScrollOnSwipe: false,
    trackMouse: false,
  });

  const buyTip = async () => {
    setBusy(true);
    try {
      const tradeSuccess = await trader.flushAll();
      if (tradeSuccess) {
        const result = await run(() => api.insider(code, token));
        if (result) {
          setMe(result.me);
        } else {
          await refreshMe();
        }
      }
    } catch (err) {
      console.error('Ошибка покупки инсайда', err);
    } finally {
      setBusy(false);
    }
  };

  const confirm = async () => {
    if (!confirming) {
      setConfirming(true);
      clearTimeout(confirmTimer.current);
      confirmTimer.current = setTimeout(() => setConfirming(false), 4000);
      return;
    }
    setBusy(true);
    try {
      const tradeSuccess = await trader.flushAll();
      if (tradeSuccess) {
        await run(() => api.ready(code, token));
      }
    } catch (err) {
      console.error('Ошибка при завершении хода', err);
    } finally {
      await refreshMe();
      setBusy(false);
      setConfirming(false);
    }
  };

  return (
    <>
      <div className="tabs" role="tablist" ref={tabsRef}>
        <button role="tab" id="tab-news" aria-controls="page-news" aria-selected={tab === 0}
          className="tab" onClick={() => goTo(0)}>{t('tabNews')}</button>
        <button role="tab" id="tab-trade" aria-controls="page-trade" aria-selected={tab === 1}
          className="tab" onClick={() => goTo(1)}>{t('tabTrade')}</button>
      </div>

      <div className="pager" {...swipeHandlers}>
        <div
          className="pager-inner"
          style={{
            transform: `translateX(-${tab * 100}%)`,
            transition: 'transform 0.3s cubic-bezier(0.25, 1, 0.5, 1)',
          }}
        >
          <section className="page" id="page-news" role="tabpanel" aria-labelledby="tab-news">
            {board.turn_no === 1 && <p className="notice">{t('introTurn')}</p>}

            <div className="panel tips">
              <h2>{t('tips')}</h2>
              <p className="muted">{t('tipsHelp')}</p>
              <button className="btn coral" onClick={buyTip}
                disabled={busy || locked || me.cash < me.insider_cost || me.insiders_left === 0 || board.turn_no < 2}>
                {busy && <span className="spinner"></span>}
                {t('buyTip', { cost: me.insider_cost })}
              </button>
              {me.insiders_left === 0 && <p className="muted" role="status">{t('noTipsLeft')}</p>}
              {thisTurn.length > 0 && (
                <ul className="tip-list" aria-label={t('yourTips')}>
                  {thisTurn.map((tip, i) => <TipCard key={`${tip.startup_id}-${i}`} tip={tip} color={colorOf(tip.startup_id)} />)}
                </ul>
              )}
              {earlier.length > 0 && (
                <details className="about">
                  <summary>{t('earlierTips')}</summary>
                  <ul className="tip-list">
                    {earlier.map((tip, i) => <TipCard key={`${tip.turn}-${i}`} tip={tip} color={colorOf(tip.startup_id)} />)}
                  </ul>
                </details>
              )}
            </div>

            {startups.map((s, i) => (
              <NewsCard key={s.id} startup={s} index={i} turnNo={board.turn_no} />
            ))}
          </section>

          <section className="page" id="page-trade" role="tabpanel" aria-labelledby="tab-trade">
            {startups.map((s, i) => (
              <TradeCard key={s.id} startup={s} index={i} shares={owned[s.id] || 0}
                cash={me.cash} locked={locked} onTap={trader.tap} />
            ))}
          </section>
        </div>
      </div>

      <div className="ready-bar">
        {me.ready ? (
          <p className="waiting" role="status">
            {t('waitingOthers')} · {t('teamsDone', { n: done, total: teams.length })}
          </p>
        ) : (
          <>
            {confirming && !busy && <p className="confirm-hint" role="status">{t('confirmAgain')}</p>}
            <button className={`btn ${confirming ? 'coral' : 'primary'}`} onClick={confirm} disabled={busy}>
              {busy && <span className="spinner"></span>}
              {t('confirmDone')}
            </button>
          </>
        )}
      </div>
    </>
  );
}

const byRank = (a, b) => (a.rank ?? 99) - (b.rank ?? 99) || a.name.localeCompare(b.name);

function GainList({ startups, gains, total }) {
  const t = useT();
  const byId = Object.fromEntries((gains ?? []).map((g) => [g.startup_id, g]));
  const tone = (n) => (n > 0 ? 'up' : n < 0 ? 'down' : '');
  return (
    <>
      <ul className="gain-list">
        {(startups ?? []).map((s, i) => {
          const g = byId[s.id];
          const known = s.price != null && s.prev_price != null;
          return (
            <li key={s.id} style={{ '--accent': startupColor(i) }}>
              <div className="gain-main">
                <span className="price-name">{s.name}</span>
                <span className="gain-detail tnum">
                  {known ? `${s.prev_price} → ${s.price}` : t('closed')}
                  {' · '}
                  {g ? `${g.shares} × ${signed(s.price - s.prev_price)}` : t('noShares')}
                </span>
              </div>
              <span className={`gain tnum ${g ? tone(g.gain) : 'none'}`}>{g ? signed(g.gain) : '—'}</span>
            </li>
          );
        })}
      </ul>
      <p className="gain-total">
        <span>{t('turnTotal')}</span>
        <strong className={`tnum ${tone(total ?? 0)}`}>{signed(total ?? 0)}</strong>
      </p>
    </>
  );
}

function ResultsView({ board, me }) {
  const t = useT();
  const left = useCountdown(board.phase_ends_at, board.server_time);
  const teams = board.teams ?? [];
  return (
    <section className="stack">
      <div className="panel center">
        <p className="muted">{t('yourPlace')}</p>
        <p className="big-rank tnum">{me.rank ?? '–'}</p>
        <p className="muted">{t('nextTurnIn', { n: left ?? '–' })}</p>
      </div>
      <div className="panel">
        <h2>{t('turnGain')}</h2>
        <GainList startups={board.startups ?? []} gains={me.turn_gains ?? []} total={me.turn_gain ?? 0} />
      </div>
      <div className="panel">
        <h2>{t('ranking')}</h2>
        <ol className="rank-list">
          {[...teams].sort(byRank).map((team) => (
            <li key={team.id} className={team.name === me?.name ? 'is-me' : ''}>
              <span className="rank-no">{team.rank}</span>
              <span className="rank-name">{team.name}</span>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

function FinalView({ board, me, code }) {
  const t = useT();
  const teams = board.teams ?? [];
  const chart = board.chart;
  const scoreText = me?.score == null ? '–' : `${me.score >= 0 ? '+' : ''}${me.score}`;
  return (
    <section className="stack">
      <div className="panel center">
        <p className="muted">{t('yourPlace')}</p>
        <p className="big-rank tnum">{me.rank ?? '–'}</p>
        <p className="muted">{t('profit')}</p>
        <p className="big-score tnum">{scoreText}</p>
      </div>
      <div className="panel">
        <h2>{t('finalStandings')}</h2>
        <ol className="rank-list">
          {[...teams].sort(byRank).map((team) => (
            <li key={team.id} className={team.name === me?.name ? 'is-me' : ''}>
              <span className="rank-no">{team.rank}</span>
              <span className="rank-name">{team.name}</span>
              <span className="rank-score tnum">
                {team.score == null ? '' : `${team.score >= 0 ? '+' : ''}${team.score}`}
              </span>
            </li>
          ))}
        </ol>
      </div>
      <div className="panel">
        <h2>{t('insidersBought')}</h2>
        <div className="insiders-grid">
          {[...board.teams].sort(byRank).map((team) => (
            <div key={team.id} className={`insider-row ${team.name === me?.name ? 'is-me' : ''}`}>
              <span className="insider-name">{team.name}</span>
              <span className="insider-count tnum">{team.insiders_count ?? 0}</span>
            </div>
          ))}
        </div>
      </div>
      {chart && Array.isArray(chart.series) && chart.series.length > 0 && (
        <div className="panel">
          <h2>{t('chartTitle')}</h2>
          <Chart turns={chart.turns ?? []} series={chart.series} highlight={me?.name} />
        </div>
      )}
      {chart && Array.isArray(chart.price_turns) && chart.price_turns.length > 0
        && Array.isArray(chart.startups) && chart.startups.length > 0 && (
          <div className="panel">
            <h2>{t('priceChartTitle')}</h2>
            <PriceChart startups={chart.startups} price_turns={chart.price_turns} />
          </div>
        )}
      <button className="btn ghost" onClick={() => {
        sessionStorage.removeItem(STORAGE_CODE);
        sessionStorage.removeItem(STORAGE_NAME);
        sessionStorage.removeItem(`turn_tab_${code}`);
        sessionStorage.removeItem('host_form_values');
        window.location.assign('/');
      }}>{t('startOver')}</button>
    </section>
  );
}
