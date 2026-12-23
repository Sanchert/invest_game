import { useCallback, useMemo, useRef, useState } from 'react';

export function useTrader({ me, prices, send, setMe, refresh, pausedRef }) {
  const [unsettled, setUnsettled] = useState({});
  const unsent = useRef({});
  const inFlight = useRef(0);
  const flushing = useRef(false);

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
    if (flushing.current) return;
    const price = prices[id];
    if (shares > 0 && (!price || view.cash < shares * price)) return;
    if (shares < 0 && (view.owned[id] || 0) < -shares) return;

    setUnsettled((u) => ({ ...u, [id]: (u[id] || 0) + shares }));
    unsent.current[id] = (unsent.current[id] || 0) + shares;
    updatePaused();
  };

  const flushAll = useCallback(async () => {
    if (flushing.current) return false;
    
    let ids = Object.keys(unsent.current).filter(id => unsent.current[id] !== 0);
    if (ids.length === 0) return true;

    // КРИТИЧЕСКИ ВАЖНО: Сначала продажи (отрицательные), потом покупки (положительные)
    ids.sort((a, b) => unsent.current[a] - unsent.current[b]);

    flushing.current = true;
    inFlight.current += 1;
    updatePaused();
    let hasError = false;

    try {
      for (const id of ids) {
        const delta = unsent.current[id];
        
        try {
          // Отправляем запрос (функция send должна выбрасывать ошибку при неудаче)
          const confirmed = await send(Number(id), delta);
          
          if (confirmed) {
            unsent.current[id] = 0;
            setMe(confirmed);
            setUnsettled((u) => ({ ...u, [id]: (u[id] || 0) - delta }));
          }
        } catch (err) {
          hasError = true;
          break; // Если одна сделка не прошла, останавливаем очередь
        }
      }
    } catch (err) {
      hasError = true;
    } finally {
      flushing.current = false;
      inFlight.current -= 1;
      updatePaused();

      if (hasError) {
        // При ошибке очищаем корзину и синхронизируем реальный баланс с сервером
        unsent.current = {};
        setUnsettled({});
        updatePaused();
        await refresh();
      }
    }

    return !hasError;
  }, [send, setMe, refresh]);

  return { view, tap, flushAll };
}