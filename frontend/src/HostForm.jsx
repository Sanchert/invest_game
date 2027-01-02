import { useEffect, useMemo, useState } from 'react';
import { api, useServerConfig } from './connection/index.js';
import { request } from './connection/http.js';
import Field, { message } from './Field.jsx';
import { useT } from './strings.js';
import { validateGameForm } from './validation.js';

const STORAGE_KEY = 'host_form_values';

export default function HostForm() {
  const t = useT();
  const [availableStartups, setAvailableStartups] = useState([]);
  const [selectedSlugs, setSelectedSlugs] = useState([]);

  const loadDefault = () => {
    const saved = sessionStorage.getItem(STORAGE_KEY);
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (parsed.turns && parsed.minutes && parsed.seconds) return parsed;
      } catch { }
    }
    return { turns: '3', minutes: '10', seconds: '0' };
  };

  const [values, setValues] = useState(loadDefault);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const config = useServerConfig();

  useEffect(() => {
    request('/startups')
      .then(data => {
        setAvailableStartups(data);
        setSelectedSlugs(data.map(s => s.slug));
      })
      .catch((err) => {
        setError('Не удалось загрузить список стартапов');
        console.error(err);
      });
  }, []);

  const maxTurnAvailable = useMemo(() => {
    if (selectedSlugs.length === 0) return 0;
    const selected = availableStartups.filter(s => selectedSlugs.includes(s.slug));
    return Math.max(...selected.map(s => s.news.length + 1));
  }, [selectedSlugs, availableStartups]);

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

  const library = {
    turnsAvailable: maxTurnAvailable || config.turns_available,
    startupsAvailable: availableStartups.length || config.startups_available,
  };

  const validationValues = { ...values, startups: selectedSlugs.length };
  const { errors, valid, turnSeconds, totalSeconds } = validateGameForm(validationValues, library);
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
      const game = await api.createGame({
        turns: Number(values.turns),
        turn_seconds: turnSeconds,
        startup_slugs: selectedSlugs,
      });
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
          Доступно ходов: {maxTurnAvailable}. Выбрано стартапов: {selectedSlugs.length} из {availableStartups.length}.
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

      <details className="startup-details">
        <summary>
          Стартапы в игре (выбрано {selectedSlugs.length} из {availableStartups.length})
        </summary>

        <div className="startup-controls">
          <button type="button" className="btn secondary small"
            onClick={() => setSelectedSlugs(availableStartups.map(s => s.slug))}>
            Выбрать все
          </button>
          <button type="button" className="btn secondary small"
            onClick={() => setSelectedSlugs([])}>
            Снять все
          </button>
        </div>

        <div className="startup-list">
          {availableStartups.map(s => (
            <label key={s.slug} className="startup-item">
              <input type="checkbox" checked={selectedSlugs.includes(s.slug)}
                onChange={() => toggleStartup(s.slug)} />
              <span>{s.name}</span>
              <small>{s.news.length + 1} ходов</small>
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
