import { useState, useEffect } from 'react';
import ActiveGames from './ActiveGames.jsx';
import { request } from './connection/http.js'

export default function ContentEditor({ onRefresh }) {
  const [startups, setStartups] = useState([]);
  const [selectedSlug, setSelectedSlug] = useState('');
  const [form, setForm] = useState(null);
  const [status, setStatus] = useState({ type: '', msg: '' });

  // Теперь возвращает данные, чтобы вызывающий код мог сразу ими воспользоваться
  const fetchStartups = async () => {
    try {
      const data = await request('/startups');
      setStartups(data);
      return data;
    } catch (err) {
      setStatus({ type: 'error', msg: err.message || 'Не удалось загрузить список' });
      return [];
    }
  };

  const selectStartup = (slug, list = startups) => {
    const found = list.find(s => s.slug === slug);
    if (found) {
      setForm(JSON.parse(JSON.stringify(found)));
      setSelectedSlug(slug);
      setStatus({ type: '', msg: '' });
    }
  };

  const createNew = () => {
    setForm({
      slug: '',
      name: '',
      description: '',
      prices: [10, 20],
      news: [],
      insiders: []
    });
    setSelectedSlug('');
    setStatus({ type: '', msg: '' });
  };

  useEffect(() => {
    fetchStartups().then(data => {
      if (data.length > 0) selectStartup(data[0].slug, data);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleChange = (field, value) => setForm(prev => ({ ...prev, [field]: value }));

  const updateArrayItem = (arrayName, index, field, value) => {
    setForm(prev => {
      const newArray = [...prev[arrayName]];
      newArray[index] = { ...newArray[index], [field]: value };
      return { ...prev, [arrayName]: newArray };
    });
  };

  const addArrayItem = (arrayName, defaultItem) => {
    setForm(prev => ({ ...prev, [arrayName]: [...prev[arrayName], defaultItem] }));
  };

  const removeArrayItem = (arrayName, index) => {
    setForm(prev => {
      const newArray = [...prev[arrayName]];
      newArray.splice(index, 1);
      return { ...prev, [arrayName]: newArray };
    });
  };

  const handleImageChange = (index, file) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (e) => {
      updateArrayItem('news', index, 'image', e.target.result);
    };
    reader.readAsDataURL(file);
  };

  const handleSave = async () => {
    setStatus({ type: 'loading', msg: 'Сохранение...' });
    try {
      await request('/startups', { method: 'POST', body: form });
      const data = await fetchStartups();
      const savedSlug = form.slug;
      // Перевыбираем сохранённый стартап (важно для нового) или первый из списка
      if (data.length > 0) {
        const target = data.find(s => s.slug === savedSlug) || data[0];
        selectStartup(target.slug, data);
      }
      setStatus({ type: 'success', msg: 'Сохранено успешно!' });
      if (onRefresh) {
        onRefresh();
      }
    } catch (err) {
      setStatus({ type: 'error', msg: err.message });
    }
  };

  const handleDelete = async () => {
    if (!selectedSlug) return;
    if (!window.confirm(`Вы уверены, что хотите навсегда удалить стартап "${form.name}"?`)) return;

    setStatus({ type: 'loading', msg: 'Удаление...' });
    try {
      await request(`/startups/${selectedSlug}`, {
        method: 'DELETE',
      });

      // Сначала обновляем список, потом решаем, что показать в форме
      const data = await fetchStartups();
      setSelectedSlug('');

      if (data.length > 0) {
        selectStartup(data[0].slug, data);
      } else {
        createNew(); // список пуст — открываем пустую форму для создания
      }

      // Статус ставим после selectStartup/createNew, т.к. они сбрасывают его в пустой
      setStatus({ type: 'success', msg: 'Стартап удалён' });
      if (onRefresh) {
        onRefresh();
      }
    } catch (err) {
      setStatus({ type: 'error', msg: err.message });
      throw new Error(err.message || 'Ошибка удаления');
    }
  };

  if (!form) {
    return <div className="panel">Загрузка библиотеки...</div>;
  }

  const maxTurn = form.prices.length - 1;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      <ActiveGames onRefresh={fetchStartups} />
      <div className="panel">
        <h2>Управление стартапами</h2>

        {status.msg && (
          <div style={{
            padding: '10px',
            borderRadius: 'var(--radius)',
            background: status.type === 'error' ? '#fdecea' : '#e8f5e9',
            color: status.type === 'error' ? '#B3261E' : '#2E7D32',
            fontWeight: 600,
            marginBottom: '10px'
          }}>
            {status.msg}
          </div>
        )}

        <div className="editor-list">
          <select value={selectedSlug} onChange={(e) => selectStartup(e.target.value, startups)}>
            <option value="" disabled>Выберите стартап</option>
            {startups.map(s => (
              <option key={s.slug} value={s.slug}>{s.name} ({s.slug})</option>
            ))}
          </select>
          <button className="btn secondary small" onClick={createNew}>+ Новый</button>
        </div>

        <div className="field">
          <span>Slug (уникальный ID)</span>
          <input value={form.slug} onChange={e => handleChange('slug', e.target.value)} disabled={!!selectedSlug} placeholder="my-awesome-startup" />
        </div>

        <div className="field">
          <span>Название</span>
          <input value={form.name} onChange={e => handleChange('name', e.target.value)} />
        </div>

        <div className="field">
          <span>Описание</span>
          <textarea value={form.description} onChange={e => handleChange('description', e.target.value)} rows={3} />
        </div>

        <fieldset className="content-block">
          <legend>Цены по ходам (включая стартовую и финальную)</legend>
          {form.prices.map((p, i) => (
            <div key={i} className="editor-array-item">
              <span style={{ width: '30px', color: 'var(--muted)' }}>T{i}</span>
              <input type="number" min="0" value={p} onChange={e => {
                const newPrices = [...form.prices];
                newPrices[i] = parseInt(e.target.value) || 0;
                handleChange('prices', newPrices);
              }} />
              <button type="button" className="btn danger small" onClick={() => removeArrayItem('prices', i)} disabled={form.prices.length <= 2}>x</button>
            </div>
          ))}
          <button type="button" className="btn secondary small" onClick={() => addArrayItem('prices', 10)}>+ Цена</button>
          <p className="field-hint" style={{ marginTop: '8px' }}>Максимальный ход для новостей/инсайдов: {maxTurn}</p>
        </fieldset>

        <fieldset className="content-block">
          <legend>Новости (доступны ходы 2..{maxTurn})</legend>
          {form.news.map((n, i) => (
            <div key={i} className="content-block" style={{ border: '1px solid var(--line)', borderRadius: 'var(--radius)', padding: '12px', marginTop: '8px' }}>
              <div className="editor-array-item">
                <input
                      type="number"
                      min={2}
                      max={maxTurn}
                      value={n.turn}
                      onChange={e => {
                          let val = parseInt(e.target.value) || 2;
                          if (val > maxTurn) val = maxTurn;
                          if (val < 2) val = 2;
                          updateArrayItem('news', i, 'turn', val);
                      }}
                />
                <textarea 
                      value={n.text} 
                      placeholder="Текст новости" 
                      onChange={e => updateArrayItem('news', i, 'text', e.target.value)} 
                      rows={3}
                      style={{ flex: 1, resize: 'vertical', minHeight: '80px', maxHeight: '250px' }}
                  />
                <button type="button" className="btn danger small" onClick={() => removeArrayItem('news', i)}>x</button>
              </div>
              <div className="editor-array-item" style={{ marginTop: '6px', alignItems: 'center' }}>
                <span style={{ fontSize: '.85rem', color: 'var(--muted)', minWidth: '3ch' }}>Фото</span>
                <input
                  type="file"
                  accept="image/*"
                  onChange={e => handleImageChange(i, e.target.files?.[0] ?? null)}
                  style={{ fontSize: '.85rem', flex: 1 }}
                />
                {n.image && (
                  <button type="button" className="btn secondary small"
                    onClick={() => updateArrayItem('news', i, 'image', null)}
                    style={{ width: 'auto', padding: '4px 10px', fontSize: '.8rem' }}>
                    ✕
                  </button>
                )}
              </div>
            </div>
          ))}
          <button type="button" className="btn secondary small" onClick={() => addArrayItem('news', { turn: 2, text: '' })}>+ Новость</button>
        </fieldset>

        <fieldset className="content-block">
          <legend>Инсайды (доступны ходы 1..{maxTurn})</legend>
          {form.insiders.map((ins, i) => (
            <div key={i} className="editor-array-item">
              <input
                type="number"
                min={1}
                max={maxTurn}
                value={ins.turn}
                onChange={e => {
                    let val = parseInt(e.target.value) || 1;
                    if (val > maxTurn) val = maxTurn;
                    if (val < 1) val = 1;
                    updateArrayItem('insiders', i, 'turn', val);
                }}
              />
              <textarea 
                value={ins.text} 
                placeholder="Текст инсайда" 
                onChange={e => updateArrayItem('insiders', i, 'text', e.target.value)} 
                rows={3}
                style={{ flex: 1, resize: 'vertical', minHeight: '80px', maxHeight: '250px' }}
              />
              <button type="button" className="btn danger small" onClick={() => removeArrayItem('insiders', i)}>x</button>
            </div>
          ))}
          <button type="button" className="btn secondary small" onClick={() => addArrayItem('insiders', { turn: 1, text: '' })}>+ Инсайд</button>
        </fieldset>

        <div style={{ display: 'flex', gap: '10px', marginTop: '10px' }}>
          <button className="btn primary" onClick={handleSave} disabled={status.type === 'loading' || !form.slug} style={{ flex: 1 }}>
            {status.type === 'loading' && <span className="spinner"></span>}
            {status.type === 'loading' ? 'Сохранение...' : 'Сохранить стартап'}
          </button>

          {selectedSlug && (
            <button className="btn danger" onClick={handleDelete} disabled={status.type === 'loading'} style={{ width: 'auto', padding: '0 20px' }}>
              {status.type === 'loading' && <span className="spinner"></span>}
              Удалить
            </button>
          )}
        </div>
      </div>
    </div>
  );
}