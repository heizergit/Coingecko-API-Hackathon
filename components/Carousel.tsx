"use client";

import { Children, cloneElement, isValidElement, useEffect, useRef, type ReactElement, type ReactNode } from "react";

const SPEED = 28; // px per second while it drifts on its own
const RESUME_MS = 2500; // pause after the user scrolled, dragged or clicked an arrow
const HOVER_RESUME_MS = 600; // pause after the mouse left a card

/**
 * Horizontal strip that drifts slowly in an endless loop. The cards are rendered twice and the
 * position wraps by the width of one set, so the loop has no seam.
 * Drag with the mouse (with a little momentum), scroll with touch, wheel or keys, or use the arrows.
 * It pauses while the mouse is on a card (not on the empty edges of the strip) or a card has keyboard
 * focus, and for a moment after any interaction. It stays still for
 * people who prefer reduced motion. A drag never counts as a click on the card underneath.
 */
export function Carousel({ children, label, title }: { children: ReactNode; label: string; title?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const moved = useRef(false);
  const stepRef = useRef<(dir: number) => void>(() => {});

  const items = Children.toArray(children).filter(isValidElement) as ReactElement<Record<string, unknown>>[];
  // the copy is for the eye only: hidden from screen readers and skipped by Tab
  const copies = items.map((c, i) => cloneElement(c, { key: `copy-${i}`, "aria-hidden": true, tabIndex: -1 }));

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    // touch screens keep :hover after a tap, so only devices with a real pointer pause on hover
    const canHover = matchMedia("(hover: hover)").matches;

    let pos = el.scrollLeft; // virtual position as a float; scrollLeft only holds whole pixels
    let lastSet = -1;
    let period = 0;
    let raf = 0, prev = 0;
    let focused = false, down = false;
    let pauseUntil = 0;
    let glideV = 0; // momentum after a drag, px per ms
    let tween: { from: number; to: number; start: number; ms: number } | null = null;
    let startX = 0, startPos = 0, lastX = 0, lastT = 0, v = 0;

    const measure = () => {
      const first = el.children[0] as HTMLElement | undefined;
      const copy = el.children[items.length] as HTMLElement | undefined;
      period = first && copy ? copy.offsetLeft - first.offsetLeft : 0;
      // too few cards to fill the strip twice: no loop, plain scrolling
      if (period && el.scrollWidth - el.clientWidth < period) period = 0;
    };
    const wrap = (p: number) => (period ? ((p % period) + period) % period : Math.max(0, p));
    const apply = () => {
      pos = wrap(pos);
      const px = Math.round(pos);
      if (px !== lastSet) {
        el.scrollLeft = px;
        lastSet = el.scrollLeft;
      }
    };
    const pause = () => (pauseUntil = performance.now() + RESUME_MS);

    const frame = (t: number) => {
      const dt = prev ? Math.min(64, t - prev) : 16;
      prev = t;
      if (tween) {
        const k = Math.min(1, (t - tween.start) / tween.ms);
        const ease = 1 - Math.pow(1 - k, 3);
        pos = tween.from + (tween.to - tween.from) * ease;
        apply();
        if (k === 1) {
          tween = null;
          pause();
        }
      } else if (glideV) {
        glideV *= Math.pow(0.94, dt / 16);
        pos -= glideV * dt;
        apply();
        if (Math.abs(glideV) < 0.02) {
          glideV = 0;
          el.classList.remove("dragging");
          pause();
        }
      } else {
        // ask the browser what is hovered on every frame instead of trusting enter/leave events
        if (canHover && el.querySelector(":scope > :hover")) pauseUntil = Math.max(pauseUntil, t + HOVER_RESUME_MS);
        if (!reduce && period && !focused && !down && t > pauseUntil) {
          pos += (SPEED * dt) / 1000;
          apply();
        }
      }
      raf = requestAnimationFrame(frame);
    };

    // scrolling we did not cause (touch, wheel, keys): follow it, wrap it, and hold the drift
    const onScroll = () => {
      if (Math.abs(el.scrollLeft - lastSet) <= 1) return;
      pos = el.scrollLeft;
      tween = null;
      pause();
      if (period && (pos >= period || pos <= 0)) apply();
      else lastSet = el.scrollLeft;
    };

    const onDown = (e: PointerEvent) => {
      if (e.pointerType !== "mouse" || e.button !== 0) return;
      down = true;
      tween = null;
      glideV = 0;
      moved.current = false;
      startX = lastX = e.clientX;
      startPos = pos;
      lastT = performance.now();
      v = 0;
    };
    const onMove = (e: PointerEvent) => {
      if (!down) return;
      const dx = e.clientX - startX;
      if (!moved.current && Math.abs(dx) > 5) {
        moved.current = true;
        el.classList.add("dragging");
      }
      if (!moved.current) return;
      pos = startPos - dx;
      apply();
      const t = performance.now();
      v = (e.clientX - lastX) / Math.max(1, t - lastT);
      lastX = e.clientX;
      lastT = t;
    };
    const onUp = () => {
      if (!down) return;
      down = false;
      pause();
      if (!moved.current) return;
      if (reduce || Math.abs(v) < 0.05) el.classList.remove("dragging");
      else glideV = v;
    };

    const onTouch = () => pause();
    // keyboard focus only: a mouse click also focuses, but should not stop the drift for good
    const onFocusIn = (e: FocusEvent) => (focused = (e.target as Element).matches(":focus-visible"));
    const onFocusOut = () => (focused = false);

    stepRef.current = (dir: number) => {
      const card = el.children[0] as HTMLElement | undefined;
      const size = (card?.offsetWidth ?? 300) + parseFloat(getComputedStyle(el).columnGap || "24");
      const target = (Math.round(pos / size) + dir * 2) * size;
      glideV = 0;
      tween = { from: pos, to: target, start: performance.now(), ms: reduce ? 1 : 600 };
    };

    measure();
    apply();
    const ro = new ResizeObserver(() => {
      measure();
      apply();
    });
    ro.observe(el);
    raf = requestAnimationFrame(frame);

    el.addEventListener("scroll", onScroll, { passive: true });
    el.addEventListener("pointerdown", onDown);
    el.addEventListener("touchstart", onTouch, { passive: true });
    el.addEventListener("focusin", onFocusIn);
    el.addEventListener("focusout", onFocusOut);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      el.removeEventListener("scroll", onScroll);
      el.removeEventListener("pointerdown", onDown);
      el.removeEventListener("touchstart", onTouch);
      el.removeEventListener("focusin", onFocusIn);
      el.removeEventListener("focusout", onFocusOut);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
  }, [items.length]);

  return (
    <div className="carousel-wrap">
      <div className="carousel-nav">
        {title && <h2>{title}</h2>}
        <div className="carousel-arrows">
          <button type="button" className="btn btn-round btn-prev" onClick={() => stepRef.current(-1)} aria-label="Previous stocks">
            <Arrow />
          </button>
          <button type="button" className="btn btn-round btn-next" onClick={() => stepRef.current(1)} aria-label="Next stocks">
            <Arrow />
          </button>
        </div>
      </div>
      <div
        ref={ref}
        className="carousel"
        role="region"
        aria-label={label}
        tabIndex={0}
        onClickCapture={(e) => {
          if (moved.current) {
            e.preventDefault();
            e.stopPropagation();
            moved.current = false;
          }
        }}
        onDragStart={(e) => e.preventDefault()}
      >
        {items}
        {copies}
      </div>
    </div>
  );
}

/** Right-pointing arrow; the previous button mirrors it in CSS */
function Arrow() {
  return (
    <svg className="arrow-icon" width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true">
      <path d="M3 9h12M10 4l5 5-5 5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
