import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

const MIN_SCALE = 1;
const MAX_SCALE = 5;

const EDGE_MARGIN = 32;
const RUBBER = 0.45;
const MAX_OVERSCROLL = 120;

const INERTIA_FRICTION = 0.0022;
const INERTIA_MIN_SPEED = 0.01;
const INERTIA_MAX_SPEED = 4;
const INERTIA_START_SPEED = 0.05;

const DRAG_THRESHOLD = 3;

export default function Lightbox({ src, alt, onClose }) {
  const [scale, setScale] = useState(1);
  const [pos, setPos] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const [inertia, setInertia] = useState(false);

  const stageRef = useRef(null);
  const imgRef = useRef(null);
  const pointers = useRef(new Map());
  const drag = useRef(null);
  const pinch = useRef(null);

  const posRef = useRef({ x: 0, y: 0 });
  const lastMoveRef = useRef({ x: 0, y: 0, t: 0 });
  const velRef = useRef({ x: 0, y: 0 });
  const inertiaRef = useRef(null);

  const dragStartRef = useRef({ x: 0, y: 0 });
  const draggedRef = useRef(false);
  const suppressClickRef = useRef(false);

  const updatePos = (next) => {
    posRef.current = next;
    setPos(next);
  };

  const stopInertia = () => {
    if (inertiaRef.current) cancelAnimationFrame(inertiaRef.current);
    inertiaRef.current = null;
    setInertia(false);
  };

  const clampScale = (s) => Math.min(MAX_SCALE, Math.max(MIN_SCALE, s));

  const getBounds = (s = scale) => {
    const img = imgRef.current;
    const stage = stageRef.current;
    if (!img || !stage) return { maxX: 0, maxY: 0 };

    const cs = getComputedStyle(stage);
    const padX = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight);
    const padY = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);

    const contentW = stage.clientWidth - padX;
    const contentH = stage.clientHeight - padY;

    const imgW = img.offsetWidth * s;
    const imgH = img.offsetHeight * s;

    const baseX = Math.max(0, (imgW - contentW) / 2);
    const baseY = Math.max(0, (imgH - contentH) / 2);

    return {
      maxX: baseX > 0 ? baseX + EDGE_MARGIN : 0,
      maxY: baseY > 0 ? baseY + EDGE_MARGIN : 0,
    };
  };

  const applyRubber = (value, max) => {
    const abs = Math.abs(value);
    if (abs <= max) return value;
    const over = abs - max;
    const damped = max + Math.min(over * RUBBER, MAX_OVERSCROLL);
    return Math.sign(value) * damped;
  };

  const clampPos = (p, s = scale) => {
    const { maxX, maxY } = getBounds(s);
    return {
      x: Math.max(-maxX, Math.min(maxX, p.x)),
      y: Math.max(-maxY, Math.min(maxY, p.y)),
    };
  };

  const reset = () => {
    stopInertia();
    setScale(1);
    updatePos({ x: 0, y: 0 });
  };

  const zoomBy = (factor) => {
    setScale((s) => clampScale(s * factor));
  };

  const startInertia = (v) => {
    const speed = Math.hypot(v.x, v.y);
    let vel = { ...v };

    if (speed > INERTIA_MAX_SPEED) {
      const k = INERTIA_MAX_SPEED / speed;
      vel.x *= k;
      vel.y *= k;
    }

    setInertia(true);
    let lastT = performance.now();

    const step = (now) => {
      const dt = Math.min(32, Math.max(1, now - lastT));
      lastT = now;

      const p = posRef.current;
      const { maxX, maxY } = getBounds(scale);

      let nx = p.x + vel.x * dt;
      let ny = p.y + vel.y * dt;

      if (nx > maxX) {
        nx = maxX + (nx - maxX) * 0.35;
        vel.x *= 0.4;
      } else if (nx < -maxX) {
        nx = -maxX + (nx + maxX) * 0.35;
        vel.x *= 0.4;
      }

      if (ny > maxY) {
        ny = maxY + (ny - maxY) * 0.35;
        vel.y *= 0.4;
      } else if (ny < -maxY) {
        ny = -maxY + (ny + maxY) * 0.35;
        vel.y *= 0.4;
      }

      updatePos({ x: nx, y: ny });

      const decay = Math.exp(-INERTIA_FRICTION * dt);
      vel.x *= decay;
      vel.y *= decay;

      if (Math.hypot(vel.x, vel.y) > INERTIA_MIN_SPEED) {
        inertiaRef.current = requestAnimationFrame(step);
      } else {
        inertiaRef.current = null;
        setInertia(false);
        updatePos(clampPos(posRef.current, scale));
      }
    };

    inertiaRef.current = requestAnimationFrame(step);
  };

  useEffect(() => {
    stopInertia();
    if (scale <= 1) {
      updatePos({ x: 0, y: 0 });
      return;
    }
    updatePos(clampPos(posRef.current, scale));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scale]);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === '+' || e.key === '=') zoomBy(1.25);
      else if (e.key === '-') zoomBy(0.8);
      else if (e.key === '0') reset();
    };
    window.addEventListener('keydown', onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [onClose]);

  useEffect(() => () => {
    if (inertiaRef.current) cancelAnimationFrame(inertiaRef.current);
  }, []);

  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

  const onWheel = (e) => {
    e.preventDefault();
    zoomBy(e.deltaY < 0 ? 1.15 : 1 / 1.15);
  };

  const onPointerDown = (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;

    stopInertia();
    suppressClickRef.current = false;
    draggedRef.current = false;
    dragStartRef.current = { x: e.clientX, y: e.clientY };

    e.currentTarget.setPointerCapture?.(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    lastMoveRef.current = { x: e.clientX, y: e.clientY, t: performance.now() };
    velRef.current = { x: 0, y: 0 };

    if (pointers.current.size === 2) {
      const [a, b] = Array.from(pointers.current.values());
      pinch.current = { distance: dist(a, b), scale };
      drag.current = null;
      setDragging(false);
      return;
    }

    if (scale > 1) {
      setDragging(true);
      drag.current = { x: e.clientX - posRef.current.x, y: e.clientY - posRef.current.y };
    }
  };

  const onPointerMove = (e) => {
    if (!pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointers.current.size === 2 && pinch.current) {
      const [a, b] = Array.from(pointers.current.values());
      const d = dist(a, b);
      if (pinch.current.distance > 0) {
        setScale(clampScale(pinch.current.scale * (d / pinch.current.distance)));
      }
      velRef.current = { x: 0, y: 0 };
      return;
    }

    if (drag.current && scale > 1) {
      const totalDx = e.clientX - dragStartRef.current.x;
      const totalDy = e.clientY - dragStartRef.current.y;
      if (Math.abs(totalDx) > DRAG_THRESHOLD || Math.abs(totalDy) > DRAG_THRESHOLD) {
        draggedRef.current = true;
      }

      const now = performance.now();
      const last = lastMoveRef.current;
      const dt = Math.max(1, now - last.t);
      const vx = (e.clientX - last.x) / dt;
      const vy = (e.clientY - last.y) / dt;

      velRef.current = {
        x: velRef.current.x * 0.6 + vx * 0.4,
        y: velRef.current.y * 0.6 + vy * 0.4,
      };
      lastMoveRef.current = { x: e.clientX, y: e.clientY, t: now };

      const { maxX, maxY } = getBounds(scale);
      const rawX = e.clientX - drag.current.x;
      const rawY = e.clientY - drag.current.y;

      updatePos({
        x: applyRubber(rawX, maxX),
        y: applyRubber(rawY, maxY),
      });
    }
  };

  const finishDrag = (e) => {
    pointers.current.delete(e.pointerId);
    try {
      e.currentTarget.releasePointerCapture?.(e.pointerId);
    } catch {
      /* noop */
    }

    if (pointers.current.size < 2) pinch.current = null;

    if (pointers.current.size === 0) {
      drag.current = null;
      setDragging(false);

      if (draggedRef.current) {
        suppressClickRef.current = true;
        setTimeout(() => { suppressClickRef.current = false; }, 150);
      }

      if (scale > 1) {
        const v = velRef.current;
        if (Math.hypot(v.x, v.y) > INERTIA_START_SPEED) {
          startInertia(v);
          return;
        }
      }

      updatePos(clampPos(posRef.current, scale));
    }
  };

  const handleOverlayClick = () => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    onClose();
  };

  const noTransition = dragging || inertia;

  return createPortal(
    <div
      className="lightbox"
      onClick={handleOverlayClick}
      onContextMenu={(e) => e.preventDefault()}
      onWheel={onWheel}
      role="dialog"
      aria-modal="true"
    >
      <div
        className="lightbox-toolbar"
        onClick={(e) => e.stopPropagation()}
        onContextMenu={(e) => e.preventDefault()}
      >
        <button type="button" onClick={() => zoomBy(1.25)} aria-label="Увеличить">+</button>
        <button type="button" onClick={() => zoomBy(0.8)} aria-label="Уменьшить">−</button>
        <button type="button" onClick={reset} aria-label="Сбросить масштаб">100%</button>
        <button type="button" onClick={onClose} aria-label="Закрыть">×</button>
      </div>

      <div
        ref={stageRef}
        className="lightbox-stage"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
      >
        <img
          ref={imgRef}
          src={src}
          alt={alt}
          draggable={false}
          onClick={(e) => e.stopPropagation()}
          onDragStart={(e) => e.preventDefault()}
          onDoubleClick={() => (scale > 1 ? reset() : zoomBy(2))}
          style={{
            transform: `translate(${pos.x}px, ${pos.y}px) scale(${scale})`,
            transition: noTransition ? 'none' : 'transform 0.35s cubic-bezier(0.22, 1, 0.36, 1)',
            cursor: scale > 1 ? 'grab' : 'zoom-in',
          }}
        />
      </div>
    </div>,
    document.body
  );
}
