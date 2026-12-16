import { useState, useEffect, useRef } from 'react';
import ActiveGames from './ActiveGames.jsx';
import { request, uploadMedia } from './connection/http.js'
import NewsBlocks from './NewsBlocks.jsx';
import { validateNewsText } from './formatNews.js';

const NAME_RE = /^[0-9A-Za-z\u0400-\u04FF_.\-]+$/;

function checkMediaName(file) {
  const name = file.name;
  const stem = name.replace(/\.[^.]+$/, '');
  const ext = (name.match(/\.[^.]+$/)?.[0] || '').toLowerCase();
  if (!['.png', '.jpg', '.jpeg', '.webp', '.gif'].includes(ext)) return 'Неподдерживаемый формат.';
  if (!stem || stem.length > 64) return 'Недопустимая длина имени.';
  if (!NAME_RE.test(stem)) return 'В имени недопустимые символы (пробелы, <>:"/\\|?*).';
  return null;
}

function IconButton({
  icon,
  label,
  onClick,
  danger = false,
  active = false,
  disabled = false,
}) {
  return (
    <button
      type="button"
      className={`icon-btn${danger ? ' icon-btn--danger' : ''}${active ? ' is-active' : ''}`}
      onClick={onClick}
      disabled={disabled}
      title={label}
      aria-label={label}
      aria-pressed={active || undefined}
      onMouseDown={(e) => e.preventDefault()}
    >
      <span className={`icon icon--${icon}`} aria-hidden="true" />
    </button>
  );
}

export default function ContentEditor({ onRefresh }) {
  const [startups, setStartups] = useState([]);
  const [selectedSlug, setSelectedSlug] = useState('');
  const [form, setForm] = useState(null);
  const [status, setStatus] = useState({ type: '', msg: '' });
  const fileInputRef = useRef(null);
  const [uploadTarget, setUploadTarget] = useState(null);
  const [previewDesc, setPreviewDesc] = useState(false);
  const [previewNews, setPreviewNews] = useState({});
  const descRef = useRef(null);
  const newsRefs = useRef({});
  const lastFocused = useRef({ kind: 'description' });

  const setNewsRef = (index) => (el) => {
    if (el) newsRefs.current[index] = el;
    else delete newsRefs.current[index];
  };

  const insertSnippet = (snippet, target = lastFocused.current) => {
    if (!form) return;

    if (target.kind === 'description') {
      const el = descRef.current;
      const current = form.description || '';
      const start = el ? (el.selectionStart ?? current.length) : current.length;
      const end = el ? (el.selectionEnd ?? current.length) : current.length;
      const next = current.slice(0, start) + snippet + current.slice(end);
      handleChange('description', next);
      requestAnimationFrame(() => {
        if (!el) return;
        const pos = start + snippet.length;
        el.focus();
        el.setSelectionRange(pos, pos);
      });
      return;
    }

    if (target.kind === 'news') {
      const index = target.index;
      const item = form.news[index];
      if (!item) return;
      const el = newsRefs.current[index];
      const current = item.text || '';
      const start = el ? (el.selectionStart ?? current.length) : current.length;
      const end = el ? (el.selectionEnd ?? current.length) : current.length;
      const next = current.slice(0, start) + snippet + current.slice(end);
      updateArrayItem('news', index, 'text', next);
      requestAnimationFrame(() => {
        if (!el) return;
        const pos = start + snippet.length;
        el.focus();
        el.setSelectionRange(pos, pos);
      });
    }
  };

  // const insertTitle = () => insertSnippet('\n[title] Заголовок\n');
  // const insertSub = () => insertSnippet('\n[sub] Подзаголовок\n');
  // const insertUl = () => insertSnippet('\n[ul]\n- Пункт 1\n- Пункт 2\n[/ul]\n');
  // const insertOl = () => insertSnippet('\n[ol]\n1. Пункт 1\n2. Пункт 2\n[/ol]\n');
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

  const openImagePicker = (target) => {
    setUploadTarget(target);
    fileInputRef.current?.click();
  };

  const onFileChange = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !uploadTarget) return;

    const nameError = checkMediaName(file);
    if (nameError) {
      setStatus({ type: 'error', msg: nameError });
      setUploadTarget(null);
      return;
    }

    setStatus({ type: 'loading', msg: 'Загрузка картинки...' });
    try {
      const mediaPath = await uploadMedia(file);
      const snippet = `\n[img] ${mediaPath} | Подпись\n`;
      insertSnippet(snippet, uploadTarget);

      if (uploadTarget.kind === 'description') {
        handleChange('description', (form.description || '') + snippet);
      } else if (uploadTarget.kind === 'news') {
        const current = form.news[uploadTarget.index]?.text || '';
        updateArrayItem('news', uploadTarget.index, 'text', current + snippet);
      }

      setStatus({ type: 'success', msg: 'Картинка добавлена' });
    } catch (err) {
      setStatus({ type: 'error', msg: err.message });
    } finally {
      setUploadTarget(null);
    }
  };

  const prependTitle = (kind, index) => {
    const prefix = '[title] Заголовок\n\n';
    if (kind === 'description') {
      handleChange('description', prefix + (form.description || ''));
    } else {
      const current = form.news[index]?.text || '';
      updateArrayItem('news', index, 'text', prefix + current);
    }
  };

  const handleShutdown = async () => {
    if (!window.confirm("Вы уверены, что хотите ОСТАНОВИТЬ СЕРВЕР? Все игроки будут отключены.")) return;
    
    try {
      await request('/system/shutdown', { method: 'POST' });
    } catch (err) {
      // Сервер отключится, поэтому fetch может выдать ошибку сети (это нормально)
    }
    
    // Заменяем весь экран на сообщение
    document.body.innerHTML = `
      <div style="display:flex; flex-direction:column; align-items:center; justify-content:center; height:100vh; font-family:sans-serif; text-align:center;">
        <h1 style="color:#16264A;">Сервер успешно остановлен</h1>
        <p style="color:#5B6785;">Вы можете закрыть эту вкладку. Окно консоли на ПК тоже можно закрыть.</p>
      </div>
    `;
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      <ActiveGames onRefresh={fetchStartups} />
      <div className="panel">
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          style={{ display: 'none' }}
          onChange={onFileChange}
        />

        <h2>Управление стартапами</h2>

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

          <div className="rich-toolbar">
            <IconButton
              icon="h1"
              label="Вставить заголовок [title]"
              onClick={() => insertSnippet('\n[title] Заголовок\n', { kind: 'description' })}
            />
            <IconButton
              icon="h2"
              label="Вставить подзаголовок [sub]"
              onClick={() => insertSnippet('\n[sub] Подзаголовок\n', { kind: 'description' })}
            />
            <IconButton
              icon="image"
              label="Загрузить картинку [img]"
              onClick={() => openImagePicker({ kind: 'description' })}
            />
            <IconButton
              icon="ul"
              label="Вставить маркированный список [ul]"
              onClick={() => insertSnippet('\n[ul]\n- Пункт 1\n- Пункт 2\n[/ul]\n', { kind: 'description' })}
            />
            <IconButton
              icon="ol"
              label="Вставить нумерованный список [ol]"
              onClick={() => insertSnippet('\n[ol]\n1. Пункт 1\n2. Пункт 2\n[/ol]\n', { kind: 'description' })}
            />
            <IconButton
              icon={previewDesc ? 'eye-closed' : 'eye'}
              label={previewDesc ? 'Скрыть предпросмотр' : 'Показать предпросмотр'}
              active={previewDesc}
              onClick={() => setPreviewDesc((v) => !v)}
            />
          </div>

          <textarea
            ref={descRef}
            value={form.description}
            onFocus={() => { lastFocused.current = { kind: 'description' }; }}
            onChange={(e) => handleChange('description', e.target.value)}
            rows={6}
            placeholder="Текст. Теги: [title], [sub], [img] media/... | подпись, [ul]...[/ul], [ol]...[/ol]"
          />

          {validateNewsText(form.description).length > 0 && (
            <ul className="editor-warnings">
              {validateNewsText(form.description).map((w, idx) => <li key={idx}>{w}</li>)}
            </ul>
          )}

          {previewDesc && (
            <div className="editor-preview">
              <NewsBlocks text={form.description} zoomable={false} />
            </div>
          )}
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
              <IconButton
                icon="trash"
                label="Удалить цену"
                danger
                disabled={form.prices.length <= 2}
                onClick={() => removeArrayItem('prices', i)}
              />
            </div>
          ))}
          <button type="button" className="btn secondary small" onClick={() => addArrayItem('prices', 10)}>+ Цена</button>
          <p className="field-hint" style={{ marginTop: '8px' }}>Максимальный ход для новостей/инсайдов: {maxTurn}</p>
        </fieldset>

        <fieldset className="content-block">
          <legend>Новости (доступны ходы 2..{maxTurn})</legend>
          {form.news.map((n, i) => (
            <div key={i} className="editor-array-item editor-array-item--news">
              <div className="news-row-top">
                <input
                  type="number"
                  min={2}
                  max={maxTurn}
                  value={n.turn}
                  onChange={(e) => {
                    let val = parseInt(e.target.value, 10) || 2;
                    if (val > maxTurn) val = maxTurn;
                    if (val < 2) val = 2;
                    updateArrayItem('news', i, 'turn', val);
                  }}
                />

                <div className="rich-toolbar">
                  <IconButton
                    icon="h1"
                    label="Вставить заголовок [title]"
                    onClick={() => insertSnippet('\n[title] Заголовок\n', { kind: 'news', index: i })}
                  />
                  <IconButton
                    icon="h2"
                    label="Вставить подзаголовок [sub]"
                    onClick={() => insertSnippet('\n[sub] Подзаголовок\n', { kind: 'news', index: i })}
                  />
                  <IconButton
                    icon="image"
                    label="Загрузить картинку [img]"
                    onClick={() => openImagePicker({ kind: 'news', index: i })}
                  />
                  <IconButton
                    icon="ul"
                    label="Вставить маркированный список [ul]"
                    onClick={() => insertSnippet('\n[ul]\n- Пункт 1\n- Пункт 2\n[/ul]\n', { kind: 'news', index: i })}
                  />
                  <IconButton
                    icon="ol"
                    label="Вставить нумерованный список [ol]"
                    onClick={() => insertSnippet('\n[ol]\n1. Пункт 1\n2. Пункт 2\n[/ol]\n', { kind: 'news', index: i })}
                  />
                  <IconButton
                    icon={previewNews[i] ? 'eye-closed' : 'eye'}
                    label={previewNews[i] ? 'Скрыть предпросмотр' : 'Показать предпросмотр'}
                    active={!!previewNews[i]}
                    onClick={() => setPreviewNews((p) => ({ ...p, [i]: !p[i] }))}
                  />
                </div>

                <IconButton
                  icon="trash"
                  label="Удалить новость"
                  danger
                  onClick={() => removeArrayItem('news', i)}
                />
              </div>

              <textarea
                ref={setNewsRef(i)}
                value={n.text}
                onFocus={() => { lastFocused.current = { kind: 'news', index: i }; }}
                placeholder="Текст. [title], [sub], [img] media/... | подпись, [ul]...[/ul], [ol]...[/ol]"
                onChange={(e) => updateArrayItem('news', i, 'text', e.target.value)}
                rows={4}
              />

              {validateNewsText(n.text).length > 0 && (
                <ul className="editor-warnings">
                  {validateNewsText(n.text).map((w, idx) => <li key={idx}>{w}</li>)}
                </ul>
              )}

              {previewNews[i] && (
                <div className="editor-preview">
                  <NewsBlocks text={n.text} zoomable={false} />
                </div>
              )}
            </div>
          ))}
          <button type="button" className="btn secondary small" onClick={() => addArrayItem('news', { turn: 2, text: '' })}>+ Новость</button>
        </fieldset>

        <fieldset className="content-block">
          <legend>Инсайды (доступны ходы 2..{maxTurn})</legend>
          {form.insiders.map((ins, i) => (
            <div key={i} className="editor-array-item">
              <input
                type="number"
                min={2}
                max={maxTurn}
                value={ins.turn}
                onChange={e => {
                    let val = parseInt(e.target.value) || 2;
                    if (val > maxTurn) val = maxTurn;
                    if (val < 2) val = 2;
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
              <IconButton
                icon="trash"
                label="Удалить инсайд"
                danger
                onClick={() => removeArrayItem('insiders', i)}
              />
            </div>
          ))}
          <button type="button" className="btn secondary small" onClick={() => addArrayItem('insiders', { turn: 2, text: '' })}>+ Инсайд</button>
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

        {/* НОВАЯ КНОПКА ОСТАНОВКИ СЕРВЕРА */}
        <div style={{ marginTop: '30px', paddingTop: '20px', borderTop: '1px solid var(--line)' }}>
          <button 
            className="btn danger" 
            onClick={handleShutdown}
            style={{ width: '100%', opacity: 0.8 }}
          >
            Остановить сервер и выйти
          </button>
        </div>
      </div>
    </div>
  );
}