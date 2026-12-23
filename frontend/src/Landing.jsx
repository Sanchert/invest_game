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
            className="rules-trigger-btn"
            onClick={() => setShowRules(true)}
            title={t('rules')}
            aria-label={t('rules')}
          >
            <span className="icon icon--rules" aria-hidden="true" />
            <span className="rules-btn-label">{t('rules') || 'Как играть'}</span>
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
      <ReturnToGameButton />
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
          <h2>Гайд ведущего</h2>
          <button className="rules-close" onClick={onClose} aria-label="Закрыть">✕</button>
        </div>

        <div className="rules-body">
          <h3>1. Библиотека стартапов и цены</h3>
          <p>В блоке «Управление стартапами» можно выбрать существующий стартап, создать новый (<b>+ Новый</b>), сохранить или удалить.</p>
          <ul>
            <li><b>Slug</b> — уникальный идентификатор (латиница, цифры, дефис), после создания не меняется.</li>
            <li><b>Стартовая цена (P0)</b> — цена до первого хода. Редактируется по кнопке с карандашом.</li>
            <li><b>Ход 1 · Описание</b> — описание стартапа на первом ходу и «Цена после хода» (P1).</li>
            <li><b>Новости (ходы 2..N)</b> — карточки новостей. Порядок задаётся перетаскиванием за ручку <b>⋮⋮</b>; ход определяется позицией карточки. В каждой карточке задаётся своя «Цена после хода».</li>
            <li><b>Количество ходов</b> = 1 (описание) + число карточек новостей.</li>
            <li><b>Инсайды</b> доступны со 2-го хода; ход указывается в поле слева (от 2 до последнего хода).</li>
          </ul>
          <p>Карточки описания и новостей имеют два режима: просмотр и редактирование. Карандаш — перейти в редактирование, галочка — закончить. В режиме просмотра отображается итоговый рендер с разметкой и картинками.</p>
          <p>Незавершённые игры блокируют редактирование и удаление стартапов. Если виден блок «Незавершённые игры» — завершите их кнопкой <b>Завершить</b>, чтобы освободить библиотеку.</p>

          <h3>2. Разметка описаний и новостей</h3>
          <p>В текстовых полях поддерживаются теги в начале строки:</p>
          <ul>
            <li><code>[title] Текст</code> — заголовок.</li>
            <li><code>[sub] Текст</code> — подзаголовок.</li>
            <li><code>[img] media/файл.png | Подпись</code> — картинка с необязательной подписью.</li>
            <li><code>[img] media/файл.png | !brief Подпись</code> — «декоративная» картинка: не считается за текстовый блок и даёт короткую паузу.</li>
            <li><code>[ul] … [/ul]</code> — маркированный список, пункты начинаются с <code>- </code>.</li>
            <li><code>[ol] … [/ol]</code> — нумерованный список, пункты начинаются с <code>1. </code> или <code>1) </code>.</li>
            <li><code>[pause]</code> — точка паузы в автопрокрутке: докрутить паузу до низа экрана, выдержать, затем пролистнуть её вверх (следующий заголовок появляется ниже градиентной зоны).</li>
          </ul>
          <p>Если нужно вывести буквальную квадратную скобку в начале строки — экранируйте её: <code>\[</code>.</p>
          <p>Кнопки-иконки тулбара работают с выделением:</p>
          <ul>
            <li><b>H1 / H2</b> — добавляют <code>[title]</code> / <code>[sub]</code> в начало каждой выделенной непустой строки; без выделения вставляют заготовку в позицию курсора.</li>
            <li><b>Списки</b> — превращают каждую выделенную строку в пункт <code>[ul]</code> / <code>[ol]</code>; без выделения вставляют шаблонный список.</li>
            <li><b>Картинка</b> — открывает выбор файла и вставляет <code>[img]</code> в позицию курсора, не заменяя выделенный текст.</li>
          </ul>

          <h3>3. Картинки</h3>
          <p>Кнопка-иконка картинки загружает файл в папку <code>media/</code> рядом с <code>InvestGame.exe</code> и вставляет тег <code>[img]</code>.</p>
          <p>Допустимые форматы: png, jpg/jpeg, webp, gif. Имя файла: латиница/кириллица, цифры, <code>_</code>, <code>-</code>, <code>.</code>; без пробелов и символов <code>&lt;&gt;:"/\|?*</code>.</p>
          <p>Одинаковые файлы не дублируются. Если имя уже занято другим содержимым, к нему добавится короткий хеш.</p>
          <p>Модификатор <code>!brief</code> в подписи делает картинку «декоративной»: на табло она получает короткую паузу (800 мс), а её подпись не учитывается в расчёте времени чтения.</p>

          <h3>4. Создание игры</h3>
          <p>В блоке «Открыть табло» укажите количество ходов, длительность хода и выберите стартапы. Нажмите «Создать игру» — откроется табло с QR-кодом и кодом комнаты.</p>
          <p>Игроки сканируют QR или вводят код комнаты на своих телефонах.</p>

          <h3>5. Ход игры</h3>
          <p>На табло карточки стартапов сменяются автоматически; текст прокручивается с паузами под скорость чтения. Тег <code>[pause]</code> задаёт принудительную остановку, а <code>!brief</code> у картинки — короткую паузу.</p>
          <p>В админке видно, сколько команд уже завершили ход. При необходимости игру можно завершить досрочно кнопкой «Завершить» в списке активных игр.</p>
          <p>На экране игрока торговля накапливается локально и отправляется на сервер при подтверждении хода. Если сервер отклонил сделку (не хватает средств), ход не завершается, а баланс подтягивается с сервера.</p>

          <h3>6. Результаты и финал</h3>
          <p>После каждого хода на табло показываются новые цены, рейтинг и график капитала. В конце игры — итоговый рейтинг, график капитала, история цен и число купленных инсайдов.</p>

          <h3>7. Остановка и сброс</h3>
          <p>Остановить сервер можно кнопкой «Остановить сервер и выйти» в админке или закрытием окна консоли.</p>
          <p>Данные хранятся рядом с <code>InvestGame.exe</code>: <code>game.db</code> (база), <code>.host_token</code> (токен ведущего), <code>media/</code> (картинки).</p>
          <p>Чтобы начать с чистого листа, удалите <code>game.db</code>, <code>.host_token</code> и при необходимости папку <code>media/</code>, затем запустите игру заново.</p>

          <h3>8. Частые проблемы</h3>
          <ul>
            <li><b>Телефоны не видят сервер</b>: проверьте, что устройства в одной сети, брандмауэр разрешает приложение, в роутере не включена изоляция клиентов.</li>
            <li><b>Картинка не загрузилась</b>: проверьте формат, имя файла и размер (до 5 МБ).</li>
            <li><b>Закрылась вкладка ведущего</b>: откройте заново ссылку с токеном из консоли (<code>/#host_token=...</code>).</li>
            <li><b>Стартап не редактируется / не удаляется</b>: есть незавершённая игра — завершите её в блоке «Незавершённые игры».</li>
          </ul>
        </div>

        <div className="rules-footer">
          <button className="rules-btn" onClick={onClose}>Понятно</button>
        </div>
      </div>
    </div>,
    document.body
  );
}
