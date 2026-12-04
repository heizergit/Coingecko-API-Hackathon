"use client";

import { useEffect, useRef, type ReactNode } from "react";

/**
 * Horizontal strip you can drag with the mouse (touch scrolls natively), with a little momentum.
 * A drag never counts as a click on the card underneath.
 */
export function Carousel({ children, label, title }: { children: ReactNode; label: string; title?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const moved = useRef(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let startX = 0, startLeft = 0, lastX = 0, lastT = 0, v = 0, raf = 0, down = false;

    const onDown = (e: PointerEvent) => {
      if (e.pointerType !== "mouse" || e.button !== 0) return;
      cancelAnimationFrame(raf);
      down = true;
      moved.current = false;
      startX = lastX = e.clientX;
      startLeft = el.scrollLeft;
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
      el.scrollLeft = startLeft - dx;
      const t = performance.now();
      v = (e.clientX - lastX) / Math.max(1, t - lastT);
      lastX = e.clientX;
      lastT = t;
    };
    const onUp = () => {
      if (!down) return;
      down = false;
      if (!moved.current) return;
      const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
      const glide = () => {
        v *= 0.94;
        el.scrollLeft -= v * 16;
        if (!reduce && Math.abs(v) > 0.02) raf = requestAnimationFrame(glide);
        else el.classList.remove("dragging");
      };
      glide();
    };

    el.addEventListener("pointerdown", onDown);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    return () => {
      cancelAnimationFrame(raf);
      el.removeEventListener("pointerdown", onDown);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
  }, []);

  const step = (dir: number) => {
    const el = ref.current;
    if (!el) return;
    const card = el.querySelector<HTMLElement>(":scope > *");
    el.scrollBy({ left: dir * ((card?.offsetWidth ?? 300) + 24) * 2, behavior: "smooth" });
  };

  return (
    <div className="carousel-wrap">
      <div className="carousel-nav">
        {title && <h2>{title}</h2>}
        <button type="button" className="btn btn-round" onClick={() => step(-1)} aria-label="Previous stocks">
          <span aria-hidden="true">←</span>
        </button>
        <button type="button" className="btn btn-round" onClick={() => step(1)} aria-label="Next stocks">
          <span aria-hidden="true">→</span>
        </button>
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
        {children}
      </div>
    </div>
  );
}
