"use client";

import { useEffect, useRef } from "react";

export function Cursor() {
  const starRef = useRef<SVGSVGElement>(null);

  useEffect(() => {
    if (!window.matchMedia("(hover: hover) and (pointer: fine)").matches) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const star = starRef.current;
    if (!star) return;

    let targetX = -100;
    let targetY = -100;
    let currentX = -100;
    let currentY = -100;
    let visible = false;
    let rafId = 0;

    const render = () => {
      currentX += (targetX - currentX) * 0.24;
      currentY += (targetY - currentY) * 0.24;
      star.style.transform = `translate3d(${currentX.toFixed(1)}px, ${currentY.toFixed(1)}px, 0) translate(-50%, -50%)`;

      if (Math.abs(targetX - currentX) > 0.25 || Math.abs(targetY - currentY) > 0.25) {
        rafId = window.requestAnimationFrame(render);
      } else {
        currentX = targetX;
        currentY = targetY;
        star.style.transform = `translate3d(${currentX}px, ${currentY}px, 0) translate(-50%, -50%)`;
        rafId = 0;
      }
    };

    const handlePointerMove = (event: PointerEvent) => {
      if (event.pointerType === "touch") return;
      targetX = event.clientX;
      targetY = event.clientY - 10;

      if (!visible) {
        visible = true;
        currentX = targetX;
        currentY = targetY;
        star.style.opacity = "1";
      }

      if (!rafId) {
        rafId = window.requestAnimationFrame(render);
      }
    };

    const handlePointerLeave = () => {
      visible = false;
      star.style.opacity = "0";
      if (rafId) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
    };

    window.addEventListener("pointermove", handlePointerMove, { passive: true });
    document.documentElement.addEventListener("pointerleave", handlePointerLeave);

    return () => {
      window.removeEventListener("pointermove", handlePointerMove);
      document.documentElement.removeEventListener("pointerleave", handlePointerLeave);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, []);

  return (
    <svg
      ref={starRef}
      className="cursor-star"
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
    >
      <path d="m12 2.5 2.9 6.1 6.6.9-4.8 4.7 1.1 6.6-5.8-3.2-5.8 3.2 1.1-6.6-4.8-4.7 6.6-.9L12 2.5Z" />
    </svg>
  );
}
