import { useEffect, useState, useMemo, useCallback } from 'react';
import CopyButton from './CopyButton.jsx';
import { api, isLocalOnly, useServerAddress, useServerConfig } from './connection/index.js';
import Field, { message } from './Field.jsx';
import JoinForm from './JoinForm.jsx';
import ContentEditor from './ContentEditor.jsx';
import LanguageSwitcher from './LanguageSwitcher.jsx';
import { useT } from './strings.js';
import { validateGameForm } from './validation.js';
import { useAuth } from './hooks/useAuth.js';
import { request } from './connection/http.js';
import RulesModal from './components/RulesModal.jsx';

const STORAGE_KEY = 'host_form_values';

function HostForm() {
  const t = useT();
  
  // --- 1. Состояния для стартапов ---
  const [availableStartups, setAvailableStartups] = useState([]);
  const [selectedSlugs, setSelectedSlugs] = useState([]);

  const loadDefault = () => {
    const saved = sessionStorage.getItem(STORAGE_KEY);
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        // Убрали проверку на parsed.startups, так как теперь это массив
        if (parsed.turns && parsed.minutes && parsed.seconds) return parsed;
      } catch {}
    }
    return { turns: '3', minutes: '10', seconds: '0' };
  };
  
  const [values, setValues] = useState(loadDefault);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const config = useServerConfig();
  
  // Загружаем список всех стартапов при старте
  useEffect(() => {
    request('/startups') // Обратите внимание: без '/api', так как он уже есть в API_BASE
      .then(data => {
        setAvailableStartups(data);
        setSelectedSlugs(data.map(s => s.slug));
      })
      .catch((err) => {
        setError('Не удалось загрузить список стартапов');
        console.error(err);
      });
  }, []);

  // Считаем максимальный ход среди ВЫБРАННЫХ стартапов
  const maxTurnAvailable = useMemo(() => {
    if (selectedSlugs.length === 0) return 0;
    const selected = availableStartups.filter(s => selectedSlugs.includes(s.slug));
    return Math.max(...selected.map(s => s.prices.length - 1));
  }, [selectedSlugs, availableStartups]);

  // Следим, чтобы введенное количество ходов не превышало лимит выбранных стартапов
  useEffect(() => {
    const currentTurns = parseInt(values.turns) || 1;
    if (maxTurnAvailable > 0 && currentTurns > maxTurnAvailable) {
      setValues(v => ({ ...v, turns: String(maxTurnAvailable) }));
    }
  }, [maxTurnAvailable]);

  const toggleStartup = (slug) => {
    setSelectedSlugs(prev => 
      prev.includes(slug) ? prev.filter(s => s !== slug) : [...prev, slug]
    );
  };

  const library = { turnsAvailable: maxTurnAvailable || config.turns_available, startupsAvailable: availableStartups.length || config.startups_available };
  
  // Создаем объект для валидации, подставляя длину выбранных стартапов
  const validationValues = { ...values, startups: selectedSlugs.length };
  const { errors, valid, turnSeconds, totalSeconds } = validateGameForm(validationValues, library);
  
  // Дополнительная валидация: должен быть выбран хотя бы 1 стартап
  const isFormValid = valid && selectedSlugs.length > 0;

  const set = (name) => (event) => setValues((prev) => ({ ...prev, [name]: event.target.value }));

  useEffect(() => {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(values));
  }, [values]);

  const submit = async (event) => {
    event.preventDefault();
    if (!isFormValid || busy) return;
    setBusy(true);
    setError('');
    try {
      // Отправляем новый формат
      const game = await api.createGame({
        turns: Number(values.turns),
        turn_seconds: turnSeconds,
        startup_slugs: selectedSlugs, // <--- Массив выбранных слагов
      });
      // Очищаем старый код при создании новой игры
      localStorage.removeItem('last_active_room');
      window.location.assign(`/board/${game.room_code}`);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  const durationError = errors.duration || errors.minutes || errors.seconds;

  return (
    <form className="panel" onSubmit={submit} noValidate>
      <h2>{t('hostTitle')}</h2>
      <p className="muted">{t('hostText')}</p>
      
      {maxTurnAvailable > 0 && (
        <p className="field-hint">
          {t('libraryInfo', { maxTurn: maxTurnAvailable, selected: selectedSlugs.length, total: availableStartups.length })}
        </p>
      )}

      <Field id="host-turns" label={t('turns')} inputMode="numeric" value={values.turns}
        onChange={set('turns')} error={errors.turns} />
        
      <fieldset className="field">
        <legend>{t('turnLength')}</legend>
        <div className="inline">
          <Field id="host-minutes" label={t('minutes')} inputMode="numeric" value={values.minutes}
            onChange={set('minutes')} error={errors.minutes} />
          <Field id="host-seconds" label={t('seconds')} inputMode="numeric" value={values.seconds}
            onChange={set('seconds')} error={errors.seconds} />
        </div>
        {errors.duration && <p className="field-error" aria-live="polite">{message(durationError, t)}</p>}
      </fieldset>

      {/* --- Список стартапов с чекбоксами --- */}
      <details className="startup-details">
        <summary>
          Стартапы в игре (выбрано {selectedSlugs.length} из {availableStartups.length})
        </summary>

        <div className="startup-controls">
          <button 
            type="button" 
            className="btn secondary small" 
            onClick={() => setSelectedSlugs(availableStartups.map(s => s.slug))}
          >
            Выбрать все
          </button>
          <button 
            type="button" 
            className="btn secondary small" 
            onClick={() => setSelectedSlugs([])}
          >
            Снять все
          </button>
        </div>

        <div className="startup-list">
          {availableStartups.map(s => (
            <label key={s.slug} className="startup-item">
              <input 
                type="checkbox" 
                checked={selectedSlugs.includes(s.slug)} 
                onChange={() => toggleStartup(s.slug)} 
              />
              <span>{s.name}</span>
              <small>{s.prices.length - 1} ходов</small>
            </label>
          ))}
        </div>
      </details>

      {valid && <p className="field-hint">{t('gameLasts', { n: Math.max(1, Math.round(totalSeconds / 60)) })}</p>}
      {error && <p className="error" role="alert">{error}</p>}
      {selectedSlugs.length === 0 && <p className="error">Выберите хотя бы один стартап.</p>}
      
      <button className="btn primary" disabled={!isFormValid || busy}>{t('createGame')}</button>
    </form>
  );
}

function AddressBar() {
  const t = useT();
  const base = useServerAddress();
  return (
    <section className="panel address-bar">
      <div>
        <p className="muted">{t('playersJoinAt')}</p>
        <p className="address-text">{base}</p>
        {isLocalOnly(base) && <p className="error">{t('localOnlyHint')}</p>}
      </div>
      <CopyButton text={base} />
    </section>
  );
}

/** Кнопка "Вернуться в игру" — появляется, если ведущий случайно вышел */
function ReturnToGameButton() {
  const t = useT();
  const [roomCode, setRoomCode] = useState(null);
  const [show, setShow] = useState(false);

  const checkGame = useCallback(async (code) => {
    try {
      const res = await fetch(`/api/games/${code}/board`);
      if (!res.ok) {
        // Игра не найдена или завершена — убираем баннер
        localStorage.removeItem('last_active_room');
        setShow(false);
        return;
      }
      const data = await res.json();
      // Игра завершена — убираем баннер
      if (data.phase === 'FINISHED') {
        localStorage.removeItem('last_active_room');
        setShow(false);
      } else {
        // Игра существует и не завершена — показываем баннер
        setShow(true);
      }
    } catch {
      // Ошибка сети — оставляем баннер как есть
    }
  }, []);

  useEffect(() => {
    const lastRoom = localStorage.getItem('last_active_room');
    if (!lastRoom) {
      setShow(false);
      return;
    }
    setRoomCode(lastRoom);
    // Проверяем сразу и затем каждую секунду
    checkGame(lastRoom);
    const interval = setInterval(() => checkGame(lastRoom), 1000);
    return () => clearInterval(interval);
  }, [checkGame]);

  if (!show || !roomCode) return null;

  const returnToGame = () => {
    // При успешном возврате убираем сохранённый код
    localStorage.removeItem('last_active_room');
    window.location.assign(`/board/${roomCode}`);
  };

  return (
    <div className="return-to-game-banner">
      <p className="muted">{t('returnToGameHint')}</p>
      <button className="btn primary small" onClick={returnToGame}>
        {t('returnToGame')}
      </button>
    </div>
  );
}

export default function Landing() {
  const t = useT();
  const auth = useAuth();
  // ДОБАВЛЯЕМ КЛЮЧ ДЛЯ ОБНОВЛЕНИЯ:
  const [refreshKey, setRefreshKey] = useState(0);
  const [showRules, setShowRules] = useState(false);
  return (
    <div className="landing">
      <div className="landing-header">
        <h1>{t('appName')}</h1>
        {/* Обертка для кнопок в шапке, чтобы они стояли в ряд */}
        <div className="header-actions">
          <button 
            type="button" 
            className="rules-trigger-btn" 
            onClick={() => setShowRules(true)}
          >
            ❓ {t('rules') || 'Как играть'}
          </button>
          <LanguageSwitcher />
        </div>
      </div>
      <AddressBar />
      <ReturnToGameButton />
      <div className="landing-grid">
        {auth.role === 'host' ? (
          <div className="host-dashboard">
            <div className="host-col">
              <HostForm key={refreshKey} />
            </div>
            <div className="host-col">
              <ContentEditor onRefresh={() => setRefreshKey(k => k + 1)} />
            </div>
          </div>
        ) : (
          <JoinForm onJoined={(room) => window.location.assign(`/play/${room}`)} />
        )}
      </div>
      {/* Рендерим модалку в самом низу */}
      <RulesModal isOpen={showRules} onClose={() => setShowRules(false)} />
    </div>
  );
}
