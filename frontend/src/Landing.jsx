import { useEffect, useState, useMemo } from 'react';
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
import { createPortal } from 'react-dom';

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
    request('/startups')
      .then(data => {
        setAvailableStartups(data);
        setSelectedSlugs(data.map(s => s.slug));
      })
      .catch((err) => {
        setError(t('errLoadStartups')); // 'Не удалось загрузить список стартапов'/'Failed to load the list of startups'
        console.error(err);
      });
  }, []);

  // Считаем максимальный ход среди ВЫБРАННЫХ стартапов
  const maxTurnAvailable = useMemo(() => {
    if (selectedSlugs.length === 0) return 0;
    const selected = availableStartups.filter(s => selectedSlugs.includes(s.slug));
    return Math.max(...selected.map(s => s.news.length + 1));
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
        <p className="field-hint">{t('startupsSelected', {available: maxTurnAvailable, selected: selectedSlugs.length, total: availableStartups.length})}</p>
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
          {t('inGameStartups', {selected: selectedSlugs.length, total: availableStartups.length})}
        </summary>

        <div className="startup-controls">
          <button 
            type="button" 
            className="btn secondary small" 
            onClick={() => setSelectedSlugs(availableStartups.map(s => s.slug))}
          >
            {t('selectAll')}
          </button>
          <button 
            type="button" 
            className="btn secondary small" 
            onClick={() => setSelectedSlugs([])}
          >
            {t('removeAll')}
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
              <small>{t('availableTurns', {availableTurns: s.news.length + 1})}</small>
            </label>
          ))}
        </div>
      </details>

      {valid && <p className="field-hint">{t('gameLasts', { n: Math.max(1, Math.round(totalSeconds / 60)) })}</p>}
      {error && <p className="error" role="alert">{error}</p>}
      {selectedSlugs.length === 0 && <p className="error">{t('selectAtLeastOne')}</p>}
      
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

export default function Landing() {
  const t = useT();
  const auth = useAuth();
  const [refreshKey, setRefreshKey] = useState(0);
  const [showRules, setShowRules] = useState(false);
  const [showHostGuide, setShowHostGuide] = useState(false);

  const isHost = auth.role === 'host';

  return (
    <div className="landing">
      <div className="landing-header">
        <h1>{t('appName')}</h1>
        <div className="header-actions">
          <button
            type="button"
            className="rules-trigger-btn rules-btn"
            onClick={() => setShowRules(true)}
            title={t('rulesModal')}
            aria-label={t('rulesModal')}
          >
            <span className="icon icon--rules" aria-hidden="true" />
            <span className="rules-btn-label">{t('rulesModal')}</span>
          </button>

          {isHost && (
            <button
              type="button"
              className="rules-trigger-btn host-guide-btn"
              onClick={() => setShowHostGuide(true)}
              title={t('hostGuide')}
              aria-label={t('hostGuide')}
            >
              <span className="icon icon--host-guide" aria-hidden="true" />
              <span className="rules-btn-label">{t('hostGuide')}</span>
            </button>
          )}

          <LanguageSwitcher />
        </div>
      </div>

      <AddressBar />

      <div className="landing-grid">
        {isHost ? (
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

      <RulesModal isOpen={showRules} onClose={() => setShowRules(false)} />
      {isHost && (
        <HostGuideModal isOpen={showHostGuide} onClose={() => setShowHostGuide(false)} />
      )}
    </div>
  );
}

export function HostGuideModal({ isOpen, onClose }) {
  const t = useT();
  useEffect(() => {
    const handleEsc = (e) => {
      if (e.key === 'Escape') onClose();
    };
    if (isOpen) document.addEventListener('keydown', handleEsc);
    return () => document.removeEventListener('keydown', handleEsc);
  }, [isOpen, onClose]);

  useEffect(() => {
    if (isOpen) document.body.style.overflow = 'hidden';
    else document.body.style.overflow = 'unset';
    return () => { document.body.style.overflow = 'unset'; };
  }, [isOpen]);

  if (!isOpen) return null;

  return createPortal(
    <div className="rules-overlay" onClick={onClose}>
      <div className="rules-content" onClick={(e) => e.stopPropagation()}>
        <div className="rules-header">
          <h2>{t('hostGuide')}</h2>
          <button className="rules-close" onClick={onClose} aria-label={t('close')}>✕</button>
        </div>

        <div className="rules-body">
          <h3>{t('hostGuideSection1')}</h3>
          <p>{t('hostGuideSection1Text')}</p>
          <ul>
            <li><b>Slug</b> — {t('hostGuideSlug')}</li>
            <li><b>{t('hostGuideStartPrice')}</b> — {t('hostGuideStartPriceText')}</li>
            <li><b>{t('hostGuideTurn1')}</b> — {t('hostGuideTurn1Text')}</li>
            <li><b>{t('hostGuideNews')}</b> — {t('hostGuideNewsText')}</li>
            <li><b>{t('hostGuideTurns')}</b> — {t('hostGuideTurnsText')}</li>
            <li><b>{t('hostGuideInsiders')}</b> — {t('hostGuideInsidersText')}</li>
          </ul>
          <p>{t('hostGuideSection1Mode')}</p>
          <p>{t('hostGuideSection1Block')}</p>

          <h3>{t('hostGuideSection2')}</h3>
          <p>{t('hostGuideSection2Text')}</p>
          <ul>
            <li><code>[title] Текст</code> — {t('hostGuideTitle')}</li>
            <li><code>[sub] Текст</code> — {t('hostGuideSub')}</li>
            <li><code>[img] media/файл.png | Подпись</code> — {t('hostGuideImg')}</li>
            <li><code>[img] media/файл.png | !brief Подпись</code> — {t('hostGuideImgBrief')}</li>
            <li><code>[ul] … [/ul]</code> — {t('hostGuideUl')}</li>
            <li><code>[ol] … [/ol]</code> — {t('hostGuideOl')}</li>
            <li><code>[pause]</code> — {t('hostGuidePause')}</li>
          </ul>
          <p>{t('hostGuideEscape')}</p>
          <p>{t('hostGuideToolbar')}</p>
          <ul>
            <li><b>H1 / H2</b> — {t('hostGuideH1H2')}</li>
            <li><b>{t('hostGuideLists')}</b> — {t('hostGuideListsText')}</li>
            <li><b>{t('hostGuideImgBtn')}</b> — {t('hostGuideImgBtnText')}</li>
          </ul>

          <h3>{t('hostGuideSection3')}</h3>
          <p>{t('hostGuideSection3Text')}</p>
          <p>{t('hostGuideSection3Format')}</p>
          <p>{t('hostGuideSection3Dedup')}</p>
          <p>{t('hostGuideSection3Brief')}</p>

          <h3>{t('hostGuideSection4')}</h3>
          <p>{t('hostGuideSection4Text')}</p>
          <p>{t('hostGuideSection4Players')}</p>

          <h3>{t('hostGuideSection5')}</h3>
          <p>{t('hostGuideSection5Text')}</p>
          <p>{t('hostGuideSection5Admin')}</p>
          <p>{t('hostGuideSection5Trade')}</p>

          <h3>{t('hostGuideSection6')}</h3>
          <p>{t('hostGuideSection6Text')}</p>

          <h3>{t('hostGuideSection7')}</h3>
          <p>{t('hostGuideSection7Text')}</p>
          <p>{t('hostGuideSection7Data')}</p>
          <p>{t('hostGuideSection7Reset')}</p>

          <h3>{t('hostGuideSection8')}</h3>
          <ul>
            <li><b>{t('hostGuidePhone')}</b> — {t('hostGuidePhoneText')}</li>
            <li><b>{t('hostGuideImgError')}</b> — {t('hostGuideImgErrorText')}</li>
            <li><b>{t('hostGuideTab')}</b> — {t('hostGuideTabText')}</li>
            <li><b>{t('hostGuideEdit')}</b> — {t('hostGuideEditText')}</li>
          </ul>
        </div>

        <div className="rules-footer">
          <button className="rules-btn" onClick={onClose}>{t('gotIt')}</button>
        </div>
      </div>
    </div>,
    document.body
  );
}
