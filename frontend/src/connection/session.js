const key = (code) => `invest:${code.toUpperCase()}`;

export function saveSession(code, session) {
  try {
    sessionStorage.setItem(key(code), JSON.stringify(session));
  } catch {
    /* storage can be blocked; the player just has to rejoin after a refresh */
  }
}

export function loadSession(code) {
  try {
    return JSON.parse(sessionStorage.getItem(key(code)) || 'null');
  } catch {
    return null;
  }
}

export function clearSession(code) {
  try {
    sessionStorage.removeItem(key(code));
  } catch {
    /* ignore */
  }
}