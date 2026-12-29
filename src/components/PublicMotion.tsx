"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import styles from "./PublicMotion.module.css";

const selector = "[data-pns-motion], [data-home-reveal], [data-reveal]";
const ease = "cubic-bezier(0.16, 1, 0.3, 1)";

function motionKind(element: HTMLElement) {
  return (
    element.dataset["pnsMotion"] ??
    (element.matches("article") ? "card" : element.querySelector("h2") ? "heading" : "copy")
  );
}

function frames(kind: string): Keyframe[] {
  if (kind === "image") {
    return [
      { opacity: 0.55, clipPath: "inset(0 0 12% 0)" },
      { opacity: 1, clipPath: "inset(0 0 0% 0)" },
    ];
  }
  return [
    { opacity: kind === "hero" ? 0.65 : 0.35, translate: kind === "heading" ? "0 25px" : "0 16px" },
    { opacity: 1, translate: "0 0" },
  ];
}

/** Editorial page motion: visible without JS, no animation of dialogs or utility routes. */
export function PublicMotion() {
  const pathname = usePathname();
  const progress = useRef<HTMLDivElement>(null);
  const disabled =
    pathname === "/gallery" || pathname?.startsWith("/admin") || pathname?.startsWith("/convert");

  useEffect(() => {
    if (disabled) return;
    const main = document.querySelector("main");
    if (!main) return;
    const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
    const smallScreen = window.matchMedia("(max-width: 767px)");
    const seen = new WeakSet<HTMLElement>();
    const pending = new Set<HTMLElement>();
    const running = new Map<HTMLElement, Animation>();
    let frame = 0;

    const updateProgress = () => {
      frame = 0;
      const height = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
      progress.current?.style.setProperty(
        "--pns-progress",
        String(Math.min(1, Math.max(0, window.scrollY / height))),
      );
    };
    const requestProgress = () => {
      if (!frame) frame = window.requestAnimationFrame(updateProgress);
    };
    const observer = new IntersectionObserver(
      (entries) => {
        let order = 0;
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const element = entry.target as HTMLElement;
          observer.unobserve(element);
          pending.delete(element);
          if (seen.has(element) || !element.isConnected) continue;
          seen.add(element);
          if (
            preference.matches ||
            element.contains(document.activeElement) ||
            typeof element.animate !== "function"
          ) {
            element.dataset["pnsMotionState"] = "settled";
            continue;
          }
          const kind = motionKind(element);
          const keyframes =
            smallScreen.matches && kind !== "image"
              ? [
                  { opacity: 0.6, translate: "0 10px" },
                  { opacity: 1, translate: "0 0" },
                ]
              : frames(kind);
          element.dataset["pnsMotionState"] = "playing";
          const animation = element.animate(keyframes, {
            duration: smallScreen.matches
              ? 540
              : kind === "image"
                ? 900
                : kind === "hero"
                  ? 760
                  : 670,
            delay: Math.min(order++ * 55, 165),
            easing: ease,
            fill: "none",
          });
          running.set(element, animation);
          const finish = () => {
            running.delete(element);
            element.dataset["pnsMotionState"] = "settled";
          };
          animation.onfinish = finish;
          animation.oncancel = finish;
        }
      },
      { rootMargin: "0px 0px -6% 0px", threshold: 0.01 },
    );

    const scan = () => {
      if (preference.matches) return;
      for (const element of main.querySelectorAll<HTMLElement>(selector)) {
        if (
          seen.has(element) ||
          pending.has(element) ||
          element.closest('[role="dialog"], [data-lenis-prevent], [aria-hidden="true"]')
        )
          continue;
        if (element.parentElement?.closest(selector)) continue;
        pending.add(element);
        observer.observe(element);
      }
      requestProgress();
    };
    const cancelMotion = () => {
      observer.disconnect();
      pending.clear();
      for (const animation of running.values()) animation.cancel();
      running.clear();
    };
    const onPreference = () => {
      if (preference.matches) cancelMotion();
      else scan();
      requestProgress();
    };
    const onFocus = (event: FocusEvent) => {
      if (!(event.target instanceof Element)) return;
      for (const [element, animation] of running)
        if (element.contains(event.target)) animation.cancel();
    };
    const mutations = new MutationObserver(scan);
    mutations.observe(main, { childList: true, subtree: true });
    const resize = new ResizeObserver(requestProgress);
    resize.observe(main);
    preference.addEventListener("change", onPreference);
    main.addEventListener("focusin", onFocus);
    window.addEventListener("scroll", requestProgress, { passive: true });
    window.addEventListener("resize", requestProgress, { passive: true });
    scan();
    updateProgress();

    return () => {
      cancelMotion();
      mutations.disconnect();
      resize.disconnect();
      preference.removeEventListener("change", onPreference);
      main.removeEventListener("focusin", onFocus);
      window.removeEventListener("scroll", requestProgress);
      window.removeEventListener("resize", requestProgress);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, [disabled, pathname]);

  if (disabled) return null;
  return <div ref={progress} className={styles["progress"]} aria-hidden="true" data-pns-progress />;
}
