/** Language detection and dictionary — no React dependency. */

import en from './locales/en.json';
import ru from './locales/ru.json';

const dictionaries = { en, ru };
const LANGUAGES = ['en', 'ru'];
const FALLBACK_LANG = 'en';

const PLURAL_KEYS = ['zero', 'one', 'two', 'few', 'many', 'other'];

function isPluralObject(value) {
  return (
    value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    PLURAL_KEYS.some((k) => k in value)
  );
}

/** Собираем плоский индекс коротких ключей для обратной совместимости. */
function buildFlatIndex(dict) {
  const index = new Map();

  const walk = (node, prefix) => {
    for (const [key, value] of Object.entries(node)) {
      const path = [...prefix, key];

      if (isPluralObject(value)) {
        register(key, path);
      } else if (value && typeof value === 'object') {
        walk(value, path);
      } else {
        register(key, path);
      }
    }
  };

  const register = (shortKey, path) => {
    if (index.has(shortKey)) {
      index.get(shortKey).ambiguous = true;
    } else {
      index.set(shortKey, { path, ambiguous: false });
    }
  };

  walk(dict, []);
  return index;
}

const flatIndex = buildFlatIndex(en);

function lookupPath(dict, path) {
  let cur = dict;
  for (const part of path) {
    if (cur && typeof cur === 'object' && part in cur) {
      cur = cur[part];
    } else {
      return undefined;
    }
  }
  return cur;
}

function resolveRaw(lang, key) {
  const dict = dictionaries[lang] || dictionaries[FALLBACK_LANG];

  // 1. Точное вхождение в корень или путь через точку
  if (key.includes('.')) {
    const direct = lookupPath(dict, key.split('.'));
    if (direct !== undefined) return direct;
  } else if (Object.prototype.hasOwnProperty.call(dict, key)) {
    return dict[key];
  }

  // 2. Старый плоский ключ -> ищем по обратному индексу
  if (!key.includes('.')) {
    const entry = flatIndex.get(key);
    if (entry && !entry.ambiguous) {
      const value = lookupPath(dict, entry.path);
      if (value !== undefined) return value;
    }
  }

  return undefined;
}

function selectPlural(value, lang, vars) {
  if (!isPluralObject(value)) return value;

  const num = Number(
    vars?.n ?? vars?.count ?? vars?.num ?? vars?.total ?? NaN
  );

  let rule = 'other';
  if (Number.isFinite(num)) {
    try {
      rule = new Intl.PluralRules(lang).select(num);
    } catch {
      rule = 'other';
    }
  }

  return (
    value[rule] ??
    value.other ??
    value.many ??
    value.few ??
    value.one ??
    Object.values(value)[0]
  );
}

function interpolate(text, vars) {
  if (typeof text !== 'string' || !vars) return text;

  let result = text;
  for (const [name, value] of Object.entries(vars)) {
    result = result.replaceAll(`{${name}}`, String(value));
  }
  return result;
}

function translateForLang(lang, key, vars) {
  const order = [lang, FALLBACK_LANG].filter(
    (l, i, arr) => arr.indexOf(l) === i
  );

  for (const l of order) {
    const raw = resolveRaw(l, key);
    if (raw === undefined) continue;

    const selected = selectPlural(raw, l, vars);
    if (selected !== undefined) {
      return interpolate(String(selected), vars);
    }
  }

  return key;
}

/** Detect the initial language from URL, sessionStorage, or browser locale. */
export function initialLang() {
  try {
    if (typeof window !== 'undefined') {
      const saved = sessionStorage.getItem('game_lang');
      if (saved && LANGUAGES.includes(saved)) return saved;
    }
  } catch { }

  if (typeof window !== 'undefined') {
    const requested = new URLSearchParams(window.location.search).get('lang');
    if (requested && LANGUAGES.includes(requested)) return requested;
  }

  const browser =
    typeof navigator !== 'undefined'
      ? (navigator.language || 'en').slice(0, 2)
      : 'en';

  return LANGUAGES.includes(browser) ? browser : 'en';
}

let currentLang = initialLang();

export function setLang(lang) {
  if (dictionaries[lang]) currentLang = lang;
}

export function getLang() {
  return currentLang;
}

export function makeT(lang) {
  return (key, vars) => translateForLang(lang, key, vars);
}

export function t(key, vars) {
  return translateForLang(currentLang, key, vars);
}