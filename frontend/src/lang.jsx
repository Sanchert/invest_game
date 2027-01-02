import { createContext, useContext, useEffect, useState } from 'react';
import { setLang as setLangGlobal, initialLang } from './i18n.js';

const LangContext = createContext(null);

const LANG_KEY = 'game_lang';

export function LangProvider({ children }) {
  const [lang, setLangState] = useState(initialLang);

  useEffect(() => {
    setLangGlobal(lang);
    try {
      sessionStorage.setItem(LANG_KEY, lang);
    } catch { }
  }, [lang]);

  const setLang = (next) => {
    setLangGlobal(next);
    setLangState(next);
  };

  return (
    <LangContext.Provider value={{ lang, setLang }}>
      {children}
    </LangContext.Provider>
  );
}

export function useLang() {
  const ctx = useContext(LangContext);
  if (!ctx) {
    throw new Error('useLang must be used within LangProvider');
  }
  return ctx;
}
