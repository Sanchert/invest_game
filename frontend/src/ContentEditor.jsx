import { useState, useEffect, useRef } from 'react';
import {
  DndContext, closestCenter, PointerSensor, useSensor, useSensors,
} from '@dnd-kit/core';
import {
  SortableContext, verticalListSortingStrategy, useSortable, arrayMove,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import ActiveGames from './ActiveGames.jsx';
import { request, uploadMedia } from './connection/http.js';
import NewsBlocks from './NewsBlocks.jsx';
import { validateNewsText } from './formatNews.js';

const NAME_RE = /^[0-9A-Za-z\u0400-\u04FF_.\-]+$/;

let keyCounter = 0;
const nextKey = () => `news-${++keyCounter}`;

function checkMediaName(file) {
  const name = file.name;
  const stem = name.replace(/\.[^.]+$/, '');
  const ext = (name.match(/\.[^.]+$/)?.[0] || '').toLowerCase();
  if (!['.png', '.jpg', '.jpeg', '.webp', '.gif'].includes(ext)) return 'Неподдерживаемый формат.';
  if (!stem || stem.length > 64) return 'Недопустимая длина имени.';
  if (!NAME_RE.test(stem)) return 'В имени недопустимые символы (пробелы, <>:"/\\|?*).';
  return null;
}

function IconButton({ icon, label, onClick, danger = false, active = false, disabled = false }) {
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

function DragHandle({ dragProps }) {
  return (
    <button
      type="button"
      className="icon-btn"
      aria-label="Перетащить"
      title="Перетащить"
      style={{ cursor: 'grab', touchAction: 'none' }}
      {...dragProps}
    >
      <span aria-hidden="true">⋮⋮</span>
    </button>
  );
}

function SortableNewsItem({ id, children }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id });
  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
  };
  return (
    <div ref={setNodeRef} style={style}>
      {children({ dragProps: { ...attributes, ...listeners } })}
    </div>
  );
}

export default function ContentEditor({ onRefresh }) {
  const t = useT();
  const [startups, setStartups] = useState([]);
  const [selectedSlug, setSelectedSlug] = useState('');
  const [form, setForm] = useState(null);
  const [status, setStatus] = useState({ type: '', msg: '' });
  const [editing, setEditing] = useState(null); // null | { kind:'description' } | { kind:'news', key }
  const [editingP0, setEditingP0] = useState(false);
  const fileInputRef = useRef(null);
  const [uploadTarget, setUploadTarget] = useState(null);
  const descRef = useRef(null);
  const newsRefs = useRef({});
  const lastFocused = useRef({ kind: 'description' });

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } })
  );

  const setNewsRef = (key) => (el) => {
    if (el) newsRefs.current[key] = el;
    else delete newsRefs.current[key];
  };

  const getTextarea = (target) => {
    if (!target) return null;
    if (target.kind === 'description') return descRef.current;
    if (target.kind === 'news') return newsRefs.current[target.key];
    return null;
  };

  const updateTextarea = (target, result) => {
    if (!result || !target) return;

    if (target.kind === 'description') {
      handleChange('description', result.value);
      requestAnimationFrame(() => {
        const ta = descRef.current;
        if (ta) {
          ta.focus();
          ta.setSelectionRange(result.cursor, result.cursor);
        }
      });
      return;
    }

    if (target.kind === 'news') {
      const idx = form.news.findIndex((n) => n._key === target.key);
      if (idx === -1) return;
      updateArrayItem('news', idx, 'text', result.value);
      requestAnimationFrame(() => {
        const ta = newsRefs.current[target.key];
        if (ta) {
          ta.focus();
          ta.setSelectionRange(result.cursor, result.cursor);
        }
      });
    }
  };

  const applyLineTag = (textarea, tag) => {
    const value = textarea.value;
    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;

    const lines = value.split('\n');
    const lineStarts = [];
    let pos = 0;
    for (let i = 0; i < lines.length; i++) {
      lineStarts.push(pos);
      pos += lines[i].length + 1;
    }

    let firstLine = -1;
    let lastLine = -1;
    for (let i = 0; i < lines.length; i++) {
      const lineStart = lineStarts[i];
      const lineEnd = lineStart + lines[i].length;
      if (start <= lineEnd && end >= lineStart) {
        if (firstLine === -1) firstLine = i;
        lastLine = i;
      }
    }
    if (firstLine === -1) {
      firstLine = lines.length - 1;
      lastLine = lines.length - 1;
    }

    const newLines = [...lines];
    let changed = false;

    for (let i = firstLine; i <= lastLine; i++) {
      const line = newLines[i];
      const trimmedStart = line.trimStart();
      if (trimmedStart.startsWith(`[${tag}]`)) continue;

      if (line.trim() === '') {
        if (firstLine === lastLine && i === firstLine) {
          newLines[i] = `[${tag}] `;
          changed = true;
        }
        continue;
      }

      newLines[i] = `[${tag}] ${line}`;
      changed = true;
    }

    if (!changed) {
      return { value, cursor: start };
    }

    const newValue = newLines.join('\n');

    let newCursor;
    if (start === end) {
      const cursorLine = lines.findIndex((l, idx) =>
        start >= lineStarts[idx] && start <= lineStarts[idx] + l.length
      );
      if (cursorLine >= firstLine && cursorLine <= lastLine) {
        const added = newLines[cursorLine].length - lines[cursorLine].length;
        newCursor = start + added;
      } else {
        newCursor = start;
      }
    } else {
      const addedInFirst = newLines[firstLine].length - lines[firstLine].length;
      newCursor = start + addedInFirst;
    }

    return { value: newValue, cursor: newCursor };
  };

  const applyListTag = (textarea, ordered) => {
    const value = textarea.value;
    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const listTag = ordered ? 'ol' : 'ul';
    const templateItems = ordered ? '1. Пункт 1\n2. Пункт 2' : '- Пункт 1\n- Пункт 2';
    const template = `[${listTag}]\n${templateItems}\n[/${listTag}]`;

    if (start === end) {
      const before = value.slice(0, start);
      const lastNewline = before.lastIndexOf('\n');
      const isAtLineStart = start === lastNewline + 1;
      const prefix = isAtLineStart ? '' : '\n';
      const inserted = `${prefix}${template}\n`;
      const newValue = value.slice(0, start) + inserted + value.slice(end);
      const afterListStart = start + prefix.length + `[${listTag}]\n`.length;
      const afterFirstBullet = afterListStart + (ordered ? '1. ' : '- ').length;
      return { value: newValue, cursor: afterFirstBullet };
    }

    const lines = value.split('\n');
    const lineStarts = [];
    let pos = 0;
    for (let i = 0; i < lines.length; i++) {
      lineStarts.push(pos);
      pos += lines[i].length + 1;
    }

    let firstLine = -1;
    let lastLine = -1;
    for (let i = 0; i < lines.length; i++) {
      const lineStart = lineStarts[i];
      const lineEnd = lineStart + lines[i].length;
      if (start <= lineEnd && end >= lineStart) {
        if (firstLine === -1) firstLine = i;
        lastLine = i;
      }
    }
    if (firstLine === -1) {
      firstLine = lines.length - 1;
      lastLine = lines.length - 1;
    }

    const items = [];
    for (let i = firstLine; i <= lastLine; i++) {
      const trimmed = lines[i].trim();
      if (trimmed) items.push(trimmed);
    }

    if (items.length === 0) {
      const newValue = value.slice(0, start) + `${template}\n` + value.slice(end);
      const afterListStart = start + `[${listTag}]\n`.length;
      const afterFirstBullet = afterListStart + (ordered ? '1. ' : '- ').length;
      return { value: newValue, cursor: afterFirstBullet };
    }

    const listLines = items.map((item, idx) =>
      ordered ? `${idx + 1}. ${item}` : `- ${item}`
    );
    const listBlock = `[${listTag}]\n${listLines.join('\n')}\n[/${listTag}]`;

    const beforeLines = lines.slice(0, firstLine);
    const afterLines = lines.slice(lastLine + 1);
    const newLines = [...beforeLines, ...listBlock.split('\n'), ...afterLines];
    const newValue = newLines.join('\n');

    let newCursor = 0;
    for (let i = 0; i < firstLine; i++) {
      newCursor += lines[i].length + 1;
    }

    return { value: newValue, cursor: newCursor };
  };

  const insertTitle = (target) => {
    const ta = getTextarea(target);
    if (!ta) return;
    updateTextarea(target, applyLineTag(ta, 'title'));
  };

  const insertSub = (target) => {
    const ta = getTextarea(target);
    if (!ta) return;
    updateTextarea(target, applyLineTag(ta, 'sub'));
  };

  const insertUl = (target) => {
    const ta = getTextarea(target);
    if (!ta) return;
    updateTextarea(target, applyListTag(ta, false));
  };

  const insertOl = (target) => {
    const ta = getTextarea(target);
    if (!ta) return;
    updateTextarea(target, applyListTag(ta, true));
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
      const index = form.news.findIndex(n => n._key === target.key);
      if (index === -1) return;
      const item = form.news[index];
      const el = newsRefs.current[target.key];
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

  const fetchStartups = async () => {
    try {
      const data = await request('/startups');
      setStartups(data);
      return data;
    } catch (err) {
      setStatus({ type: 'error', msg: err.message || t('connectionLost') });
      return [];
    }
  };

  const enrichNews = (news = []) => news.map(n => ({ ...n, _key: nextKey() }));

  const selectStartup = (slug, list = startups) => {
    const found = list.find(s => s.slug === slug);
    if (found) {
      setForm({
        ...JSON.parse(JSON.stringify(found)),
        prices: [found.prices[0] ?? 10, found.prices[1] ?? 20],
        news: enrichNews(found.news),
      });
      setSelectedSlug(slug);
      setStatus({ type: '', msg: '' });
      setEditing(null);
    }
  };

  const createNew = () => {
    setForm({
      slug: '',
      name: '',
      description: '',
      prices: [10, 20],
      news: [],
      insiders: [],
    });
    setSelectedSlug('');
    setStatus({ type: '', msg: '' });
    setEditing(null);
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

  const moveNews = (index, dir) => {
    setForm(prev => {
      const target = index + dir;
      if (target < 0 || target >= prev.news.length) return prev;
      return { ...prev, news: arrayMove(prev.news, index, target) };
    });
  };

  const handleDragEnd = (event) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    setForm(prev => {
      const oldIndex = prev.news.findIndex(n => n._key === active.id);
      const newIndex = prev.news.findIndex(n => n._key === over.id);
      if (oldIndex === -1 || newIndex === -1) return prev;
      return { ...prev, news: arrayMove(prev.news, oldIndex, newIndex) };
    });
  };

  const handleSave = async () => {
    setStatus({ type: 'loading', msg: t('editorSaving') });
    try {
      const payload = {
        slug: form.slug,
        name: form.name,
        description: form.description,
        prices: [Number(form.prices[0]) || 0, Number(form.prices[1]) || 0],
        news: form.news.map(({ text, price }) => ({ text, price: Number(price) || 0 })),
        insiders: form.insiders.map(i => ({ turn: Number(i.turn) || 2, text: i.text })),
      };
      await request('/startups', { method: 'POST', body: payload });
      const data = await fetchStartups();
      const savedSlug = form.slug;
      if (data.length > 0) {
        const target = data.find(s => s.slug === savedSlug) || data[0];
        selectStartup(target.slug, data);
      }
      setStatus({ type: 'success', msg: 'Сохранено успешно!' });
      if (onRefresh) onRefresh();
    } catch (err) {
      setStatus({ type: 'error', msg: err.message });
    }
  };

  const handleDelete = async () => {
    if (!selectedSlug) return;
    if (!window.confirm(t('editorDeleteConfirm', { name: form.name }))) return;

    setStatus({ type: 'loading', msg: t('editorDeleting') });
    try {
      await request(`/startups/${selectedSlug}`, { method: 'DELETE' });
      const data = await fetchStartups();
      setSelectedSlug('');
      if (data.length > 0) selectStartup(data[0].slug, data);
      else createNew();
      setStatus({ type: 'success', msg: 'Стартап удалён' });
      if (onRefresh) onRefresh();
    } catch (err) {
      setStatus({ type: 'error', msg: err.message });
    }
  };

  if (!form) {
    return <div className="panel">{t('editorLoadLibrary')}</div>;
  }

  const maxTurn = form.news.length + 1;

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
      setStatus({ type: 'success', msg: 'Картинка добавлена' });
    } catch (err) {
      setStatus({ type: 'error', msg: err.message });
    } finally {
      setUploadTarget(null);
    }
  };

  const handleShutdown = async () => {
    if (!window.confirm("Вы уверены, что хотите ОСТАНОВИТЬ СЕРВЕР? Все игроки будут отключены.")) return;
    try {
      await request('/system/shutdown', { method: 'POST' });
    } catch (err) {
      // Сервер отключается, ошибка сети ожидаема
    }
    document.body.innerHTML = `
      <div style="display:flex; flex-direction:column; align-items:center; justify-content:center; height:100vh; font-family:sans-serif; text-align:center;">
        <h1 style="color:#16264A;">${t('editorServerStopped')}</h1>
        <p style="color:#5B6785;">${t('editorServerStoppedMsg')}</p>
      </div>
    `;
  };

    const toolbar = (target) => (
    <div className="rich-toolbar">
      <IconButton icon="h1"    label="Заголовок [title] (к строкам выделения)"  onClick={() => insertTitle(target)} />
      <IconButton icon="h2"    label="Подзаголовок [sub] (к строкам выделения)" onClick={() => insertSub(target)} />
      <IconButton icon="image" label="Загрузить картинку [img]"  onClick={() => openImagePicker(target)} />
      <IconButton icon="ul"    label="Маркированный список [ul]" onClick={() => insertUl(target)} />
      <IconButton icon="ol"    label="Нумерованный список [ol]"  onClick={() => insertOl(target)} />
    </div>
  );

  const descEditing = editing?.kind === 'description';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      <ActiveGames onRefresh={fetchStartups} />
      <div className="panel">
        <input ref={fileInputRef} type="file" accept="image/*" style={{ display: 'none' }} onChange={onFileChange} />

        <h2>Управление стартапами</h2>

        <div className="editor-list">
          <select value={selectedSlug} onChange={(e) => selectStartup(e.target.value, startups)}>
            <option value="" disabled>{t('editorSelectPlaceholder')}</option>
            {startups.map(s => (
              <option key={s.slug} value={s.slug}>{s.name} ({s.slug})</option>
            ))}
          </select>
          <button className="btn secondary small" onClick={createNew}>+ {t('editorNew')}</button>
        </div>

        <div className="field">
          <span>{t('editorSlug')}</span>
          <input value={form.slug} onChange={e => handleChange('slug', e.target.value)} disabled={!!selectedSlug} placeholder="my-awesome-startup" />
        </div>

        <div className="field">
          <span>{t('editorName')}</span>
          <input value={form.name} onChange={e => handleChange('name', e.target.value)} />
        </div>

        <div className="field">
          <span>Стартовая цена (P0)</span>
          <div className="price-edit-row">
            {editingP0 ? (
              <>
                <input type="number" min="0" value={form.prices[0] ?? 0}
                  onChange={e => handleChange('prices', [parseInt(e.target.value, 10) || 0, form.prices[1] ?? 0])} />
                <IconButton icon="edit-done" label="Готово" onClick={() => setEditingP0(false)} />
              </>
            ) : (
              <>
                <span className="price-chip tnum">{form.prices[0] ?? 0}</span>
                <IconButton icon="edit" label="Редактировать" onClick={() => setEditingP0(true)} />
              </>
            )}
          </div>
        </div>

        <fieldset className="content-block">
          <legend>Описание и новости</legend>

          {/* Закреплённая карточка описания — ход 1 */}
          <div className="editor-array-item editor-array-item--news">
            <div className="news-row-top">
              <span />
              <span className="news-row-turn">Ход 1 · Описание</span>
              <span />
              <div className="news-row-price">
                <span className="news-row-price-label">Цена после хода</span>
                {descEditing ? (
                  <input
                    type="number"
                    min="0"
                    value={form.prices[1] ?? 0}
                    onChange={e => handleChange('prices', [form.prices[0] ?? 0, parseInt(e.target.value, 10) || 0])}
                  />
                ) : (
                  <strong className="tnum">{form.prices[1] ?? 0}</strong>
                )}
              </div>
              {descEditing ? (
                <IconButton icon="edit-done" label="Готово"
                  onClick={() => setEditing(null)} />
              ) : (
                <IconButton icon="edit" label="Редактировать"
                  onClick={() => setEditing({ kind: 'description' })} />
              )}
              <span />
            </div>

            {descEditing ? (
              <>
                {toolbar({ kind: 'description' })}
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
              </>
            ) : (
              <details className="editor-preview-details">
                <summary>Предпросмотр</summary>
                <div className="editor-preview">
                  <NewsBlocks text={form.description} zoomable={false} />
                </div>
              </details>
            )}
          </div>

          {/* Новости — ходы 2..N */}
          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
            <SortableContext items={form.news.map(n => n._key)} strategy={verticalListSortingStrategy}>
              {form.news.map((n, i) => {
                const isEditing = editing?.kind === 'news' && editing.key === n._key;
                return (
                  <SortableNewsItem key={n._key} id={n._key}>
                    {({ dragProps }) => (
                      <div className="editor-array-item editor-array-item--news">
                        <div className="news-row-top">
                          <DragHandle dragProps={dragProps} />
                          <span className="news-row-turn">Ход {i + 2} · Новость</span>
                          <span />
                          <div className="news-row-price">
                            <span className="news-row-price-label">Цена после хода</span>
                            {isEditing ? (
                              <input
                                type="number"
                                min="0"
                                value={n.price ?? 0}
                                onChange={e => updateArrayItem('news', i, 'price', parseInt(e.target.value, 10) || 0)}
                              />
                            ) : (
                              <strong className="tnum">{n.price ?? 0}</strong>
                            )}
                          </div>
                          {isEditing ? (
                            <IconButton icon="edit-done" label="Готово"
                              onClick={() => setEditing(null)} />
                          ) : (
                            <IconButton icon="edit" label="Редактировать"
                              onClick={() => setEditing({ kind: 'news', key: n._key })} />
                          )}
                          <IconButton icon="trash" label="Удалить новость" danger
                            onClick={() => {
                              if (editing?.kind === 'news' && editing.key === n._key) setEditing(null);
                              removeArrayItem('news', i);
                            }} />
                        </div>

                        {isEditing ? (
                          <>
                            {toolbar({ kind: 'news', key: n._key })}
                            <textarea
                              ref={setNewsRef(n._key)}
                              value={n.text}
                              onFocus={() => { lastFocused.current = { kind: 'news', key: n._key }; }}
                              placeholder="Текст. [title], [sub], [img] media/... | подпись, [ul]...[/ul], [ol]...[/ol]"
                              onChange={(e) => updateArrayItem('news', i, 'text', e.target.value)}
                              rows={4}
                            />
                            {validateNewsText(n.text).length > 0 && (
                              <ul className="editor-warnings">
                                {validateNewsText(n.text).map((w, idx) => <li key={idx}>{w}</li>)}
                              </ul>
                            )}
                          </>
                        ) : (
                          <details className="editor-preview-details">
                            <summary>Предпросмотр</summary>
                            <div className="editor-preview">
                              <NewsBlocks text={n.text} zoomable={false} />
                            </div>
                          </details>
                        )}
                      </div>
                    )}
                  </SortableNewsItem>
                );
              })}
            </SortableContext>
          </DndContext>

          <button type="button" className="btn secondary small"
            onClick={() => addArrayItem('news', { text: '', price: 0, _key: nextKey() })}>+ Новость</button>
        </fieldset>

        <fieldset className="content-block">
          <legend>
            Инсайды{form.news.length ? ` (доступны ходы 2..${maxTurn})` : ''}
          </legend>
          {form.insiders.map((ins, i) => (
            <div key={i} className="editor-array-item">
              <input
                type="number"
                min={2}
                max={Math.max(2, maxTurn)}
                value={ins.turn}
                onChange={e => {
                  let val = parseInt(e.target.value, 10) || 2;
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
              <IconButton icon="trash" label="Удалить инсайд" danger
                onClick={() => removeArrayItem('insiders', i)} />
            </div>
          ))}
          <button type="button" className="btn secondary small"
            onClick={() => addArrayItem('insiders', { turn: 2, text: '' })}>+ Инсайд</button>
        </fieldset>

        <div style={{ display: 'flex', gap: '10px', marginTop: '10px' }}>
          <button className="btn primary" onClick={handleSave}
            disabled={status.type === 'loading' || !form.slug} style={{ flex: 1 }}>
            {status.type === 'loading' && <span className="spinner"></span>}
            {status.type === 'loading' ? t('editorSaving') : t('editorSave')}
          </button>

          {selectedSlug && (
            <button className="btn danger" onClick={handleDelete}
              disabled={status.type === 'loading'} style={{ width: 'auto', padding: '0 20px' }}>
              {status.type === 'loading' && <span className="spinner"></span>}
              {t('editorDelete')}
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
            marginBottom: '10px',
          }}>
            {status.msg}
          </div>
        )}

        <div style={{ marginTop: '30px', paddingTop: '20px', borderTop: '1px solid var(--line)' }}>
          <button className="btn danger" onClick={handleShutdown} style={{ width: '100%', opacity: 0.8 }}>
            Остановить сервер и выйти
          </button>
        </div>
      </div>
    </div>
  );
}
