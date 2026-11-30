import { useState, useEffect, useMemo } from 'react';
import { useT } from './strings.js';
import { Field } from './Field.jsx';

export default function HostForm() {
  const t = useT();
  
  // Состояния
  const [values, setValues] = useState({ 
    turns: '3', 
    minutes: '10', 
    seconds: '0' 
  });
  const [startups, setStartups] = useState([]);
  const [selectedSlugs, setSelectedSlugs] = useState([]);
  
  const [errors, setErrors] = useState({});
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  // 1. Загружаем список стартапов при открытии
  useEffect(() => {
    fetch('/api/startups', { credentials: 'include' })
      .then(res => res.json())
      .then(data => {
        setStartups(data);
        // По умолчанию выбираем все стартапы (или первые 5)
        setSelectedSlugs(data.map(s => s.slug));
      });
  }, []);

  // 2. Считаем максимальный ход среди ВЫБРАННЫХ стартапов
  const maxTurnAvailable = useMemo(() => {
    if (selectedSlugs.length === 0) return 1;
    const selected = startups.filter(s => selectedSlugs.includes(s.slug));
    return Math.max(...selected.map(s => s.prices.length - 1));
  }, [selectedSlugs, startups]);

  // Следим, чтобы введенное количество ходов не превышало лимит
  useEffect(() => {
    const currentTurns = parseInt(values.turns) || 1;
    if (currentTurns > maxTurnAvailable) {
      setValues(v => ({ ...v, turns: String(maxTurnAvailable) }));
    }
  }, [maxTurnAvailable]);

  const toggleStartup = (slug) => {
    setSelectedSlugs(prev => 
      prev.includes(slug) ? prev.filter(s => s !== slug) : [...prev, slug]
    );
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (selectedSlugs.length === 0) {
      setError('Выберите хотя бы один стартап');
      return;
    }
    setBusy(true);
    setError(null);
    
    try {
      const totalSeconds = (parseInt(values.minutes) || 0) * 60 + (parseInt(values.seconds) || 0);
      const res = await fetch('/api/games', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          turns: parseInt(values.turns),
          turn_seconds: totalSeconds,
          startup_slugs: selectedSlugs
        })
      });
      
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || 'Ошибка создания игры');
      
      window.location.assign(`/board/${data.room_code}`);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="panel" onSubmit={handleSubmit} noValidate>
      <h2>{t('hostTitle')}</h2>
      
      <Field 
        id="host-turns" 
        label={t('turns')} 
        inputMode="numeric" 
        value={values.turns}
        max={maxTurnAvailable}
        onChange={(e) => setValues(v => ({ ...v, turns: e.target.value }))} 
        hint={`Доступно до ${maxTurnAvailable} ходов`}
      />

      <fieldset className="field">
        <legend>{t('turnLength')}</legend>
        <div className="inline">
          <Field id="host-minutes" label={t('minutes')} inputMode="numeric" value={values.minutes}
            onChange={(e) => setValues(v => ({ ...v, minutes: e.target.value }))} />
          <Field id="host-seconds" label={t('seconds')} inputMode="numeric" value={values.seconds}
            onChange={(e) => setValues(v => ({ ...v, seconds: e.target.value }))} />
        </div>
      </fieldset>

      <fieldset className="field">
        <legend>Выберите стартапы для игры</legend>
        <div style={{ maxHeight: '200px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '8px', padding: '5px' }}>
          {startups.map(s => (
            <label key={s.slug} style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer' }}>
              <input 
                type="checkbox" 
                checked={selectedSlugs.includes(s.slug)} 
                onChange={() => toggleStartup(s.slug)} 
              />
              <span>{s.name} <small style={{color: 'var(--muted)'}}>({s.prices.length - 1} ходов)</small></span>
            </label>
          ))}
        </div>
        <p className="field-hint">Выбрано: {selectedSlugs.length} шт.</p>
      </fieldset>

      {error && <p className="error" role="alert">{error}</p>}
      
      <button className="btn primary" disabled={busy || selectedSlugs.length === 0}>
        {busy ? 'Создание...' : t('createGame')}
      </button>
    </form>
  );
}