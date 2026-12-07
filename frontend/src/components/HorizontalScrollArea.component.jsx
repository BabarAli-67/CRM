import { useEffect, useRef, useState } from 'react';

/** Real controls — table rows / role=button cells still allow drag pan. */
const INTERACTIVE_SELECTOR =
  'a, button, input, select, textarea, label, [contenteditable="true"]';

const DRAG_THRESHOLD_PX = 6;

/**
 * Overflow-x container with hidden scrollbar, wheel→horizontal scroll,
 * and click-drag pan. Clicks on links/buttons/rows still fire when the
 * pointer does not travel past the drag threshold.
 */
export default function HorizontalScrollArea({
  children,
  className = '',
}) {
  const ref = useRef(null);
  const drag = useRef({
    pointerId: null,
    startX: 0,
    scrollLeft: 0,
    dragging: false,
    armed: false,
  });
  const suppressClickRef = useRef(false);
  const [isDragging, setIsDragging] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;

    const onWheel = (e) => {
      if (el.scrollWidth <= el.clientWidth) return;
      if (e.deltaY === 0 && e.deltaX === 0) return;
      const delta =
        Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
      el.scrollLeft += delta;
      e.preventDefault();
    };

    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const endDrag = (e) => {
    const state = drag.current;
    if (state.pointerId == null) return;
    if (e?.pointerId != null && e.pointerId !== state.pointerId) return;
    const el = ref.current;
    if (el && state.pointerId != null) {
      try {
        el.releasePointerCapture(state.pointerId);
      } catch {
        /* already released */
      }
    }
    if (state.dragging) {
      suppressClickRef.current = true;
    }
    state.pointerId = null;
    state.armed = false;
    state.dragging = false;
    setIsDragging(false);
  };

  const onPointerDown = (e) => {
    if (e.button !== 0) return;
    const el = ref.current;
    if (!el || el.scrollWidth <= el.clientWidth) return;
    if (e.target?.closest?.(INTERACTIVE_SELECTOR)) return;

    drag.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      scrollLeft: el.scrollLeft,
      dragging: false,
      armed: true,
    };
  };

  const onPointerMove = (e) => {
    const state = drag.current;
    if (!state.armed || state.pointerId !== e.pointerId) return;
    const el = ref.current;
    if (!el) return;

    const dx = e.clientX - state.startX;
    if (!state.dragging) {
      if (Math.abs(dx) < DRAG_THRESHOLD_PX) return;
      const sel = window.getSelection?.();
      if (sel && sel.type === 'Range' && String(sel).length > 0) {
        state.armed = false;
        state.pointerId = null;
        return;
      }
      state.dragging = true;
      setIsDragging(true);
      try {
        el.setPointerCapture(e.pointerId);
      } catch {
        /* ignore */
      }
      sel?.removeAllRanges?.();
    }

    el.scrollLeft = state.scrollLeft - dx;
    e.preventDefault();
  };

  const onClickCapture = (e) => {
    if (!suppressClickRef.current) return;
    suppressClickRef.current = false;
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <div
      ref={ref}
      className={`overflow-x-auto scrollbar-none touch-pan-x ${
        isDragging ? 'cursor-grabbing select-none' : 'cursor-grab'
      } ${className}`.trim()}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onLostPointerCapture={endDrag}
      onClickCapture={onClickCapture}
    >
      {children}
    </div>
  );
}
