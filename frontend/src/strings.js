import { useMemo } from 'react';
import { useLang } from './lang.jsx';
import { makeT, t as tGlobal } from './i18n.js';

export { initialLang, setLang, getLang, t } from './i18n.js';

/** Hook that returns a `t` function bound to the current language. */
export function useT() {
  const { lang } = useLang();
  return useMemo(() => makeT(lang), [lang]);
}