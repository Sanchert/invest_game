import { useCallback, useMemo, useRef, useState } from 'react';

export function useTrader({ me, prices, send, setMe, refresh, pausedRef }) {
  const [unsettled, setUnsettled] = useState({});
  const unsent = useRef({});
  const inFlight = useRef(0);
  const flushing = useRef(false); // Защита от параллельных вызовов

  const updatePaused = () => {
    if (pausedRef) {
      pausedRef.current = inFlight.current > 0 || Object.values(unsent.current).some((v) => v !== 0);
    }
  };

  const view = useMemo(() => {
    let cash = me.cash;
    const owned = Object.fromEntries((me.holdings || []).map((h) => [h.startup_id, h.shares]));
    for (const [id, delta] of Object.entries(unsettled)) {
      if (!delta) continue;
      cash -= delta * (prices[id] ?? 0);
      owned[id] = (owned[id] || 0) + delta;
    }
    return { ...me, cash, owned };
  }, [me, unsettled, prices]);

  const tap = (id, shares) => {
    if (flushing.current) return; // Блокируем клики, пока идет отправка
    const price = prices[id];
    if (shares > 0 && (!price || view.cash < shares * price)) return;
    if (shares < 0 && (view.owned[id] || 0) < -shares) return;

    setUnsettled((u) => ({ ...u, [id]: (u[id] || 0) + shares }));
    unsent.current[id] = (unsent.current[id] || 0) + shares;
    updatePaused();
  };

  /** Отправляет всё по очереди. Возвращает true, если всё успешно, false — если была ошибка. */
  const flushAll = useCallback(async () => {
    if (flushing.current) return false;
    
    const ids = Object.keys(unsent.current).filter(id => unsent.current[id] !== 0);
    if (ids.length === 0) return true; // Нечего отправлять

    flushing.current = true;
    inFlight.current += 1;
    updatePaused();
    let hasError = false;

    try {
      for (const id of ids) {
        const delta = unsent.current[id];
        unsent.current[id] = 0; // Очищаем сразу

        // Отправляем ОДИН запрос и ждем ответа
        const confirmed = await send(Number(id), delta);

        if (confirmed) {
          setMe(confirmed);
          setUnsettled((u) => ({ ...u, [id]: (u[id] || 0) - delta }));
        } else {
          // Сервер отказал (недостаточно денег или акций)
          hasError = true;
          break; // Прерываем цикл, дальше отправлять нет смысла
        }
      }
    } catch (err) {
      hasError = true;
    } finally {
      flushing.current = false;
      inFlight.current -= 1;
      updatePaused();

      if (hasError) {
        // Если была ошибка — сбрасываем и берем реальное состояние с сервера
        unsent.current = {};
        setUnsettled({});
        await refresh();
      }
    }

    return !hasError;
  }, [send, setMe, refresh]);

  return { view, tap, flushAll };
}