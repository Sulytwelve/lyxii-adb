import { useEffect, useRef, useState, type PointerEvent } from 'react';

const phone = '(max-width: 520px)';
type Gesture = {
  id: number;
  x: number;
  y: number;
  timer: number;
  previewing: boolean;
  cancelled: boolean;
};

export function usePhoneNavigation(count: number, choose: (index: number) => void) {
  const gesture = useRef<Gesture | null>(null);
  const suppressClick = useRef(false);
  const [preview, setPreview] = useState<{ index: number; position: number } | null>(null);

  function cancel() {
    if (!gesture.current) return;
    clearTimeout(gesture.current.timer);
    gesture.current = null;
    suppressClick.current = true;
    setPreview(null);
  }

  useEffect(() => {
    const viewport = window.visualViewport;
    const adjust = () => {
      cancel();
      const keyboard = matchMedia(phone).matches && viewport?.scale === 1 &&
        window.innerHeight - viewport.height > 100;
      document.documentElement.toggleAttribute('data-phone-keyboard', !!keyboard);
    };
    adjust();
    viewport?.addEventListener('resize', adjust);
    window.addEventListener('resize', adjust);
    window.addEventListener('blur', cancel);
    return () => {
      clearTimeout(gesture.current?.timer);
      viewport?.removeEventListener('resize', adjust);
      window.removeEventListener('resize', adjust);
      window.removeEventListener('blur', cancel);
      document.documentElement.removeAttribute('data-phone-keyboard');
    };
  }, []);

  function locate(e: PointerEvent<HTMLDivElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    if (e.clientY < rect.top - 18 || e.clientY > rect.bottom + 12 ||
        e.clientX < rect.left - 8 || e.clientX > rect.right + 8) return null;
    const position = Math.max(0, Math.min(count - 1, (e.clientX - rect.left) / rect.width * count - 0.5));
    return { index: Math.round(position), position };
  }

  const handlers = {
    onPointerDown(e: PointerEvent<HTMLDivElement>) {
      if (!e.isPrimary || e.button !== 0) return;
      suppressClick.current = false;
      const button = (e.target as HTMLElement).closest('button');
      if (!button || !matchMedia(phone).matches) return;
      const start = locate(e);
      if (!start) return;
      button.setPointerCapture(e.pointerId);
      const current: Gesture = {
        id: e.pointerId, x: e.clientX, y: e.clientY, previewing: false, cancelled: false,
        timer: window.setTimeout(() => {
          current.previewing = true;
          setPreview({ index: start.index, position: start.index });
        }, 340),
      };
      gesture.current = current;
    },
    onPointerMove(e: PointerEvent<HTMLDivElement>) {
      const g = gesture.current;
      if (!g || g.id !== e.pointerId || g.cancelled) return;
      const dx = Math.abs(e.clientX - g.x);
      const dy = Math.abs(e.clientY - g.y);
      if (!g.previewing && Math.max(dx, dy) < 7) return;
      clearTimeout(g.timer);
      const target = locate(e);
      if (!target || (!g.previewing && dy > dx)) {
        g.cancelled = true;
        setPreview(null);
        return;
      }
      g.previewing = true;
      setPreview(target);
    },
    onPointerUp(e: PointerEvent<HTMLDivElement>) {
      const g = gesture.current;
      if (!g || g.id !== e.pointerId) return;
      const target = locate(e);
      cancel();
      // Keep taps and keyboard activation on the native button click path.
      if (!g.cancelled && target) {
        if (g.previewing) choose(target.index);
        else suppressClick.current = false;
      }
    },
    onPointerCancel: cancel,
    onLostPointerCapture: cancel,
    onContextMenu(e: React.MouseEvent) {
      if (gesture.current) e.preventDefault();
    },
    onClickCapture(e: React.MouseEvent) {
      if (suppressClick.current && e.detail > 0) {
        e.stopPropagation();
        suppressClick.current = false;
      }
    },
  };
  return { handlers, preview };
}
