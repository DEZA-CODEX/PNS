"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import Lenis from "lenis";

let activeLenis: Lenis | null = null;
let pauseCount = 0;

/**
 * Pause global Lenis scrolling (reference-counted so overlapping modals/drawers stay safe).
 */
export function pauseSmoothScroll() {
  pauseCount += 1;
  activeLenis?.stop();
}

/**
 * Resume global Lenis scrolling once all pause callers have released.
 */
export function resumeSmoothScroll() {
  pauseCount = Math.max(0, pauseCount - 1);
  if (pauseCount === 0) {
    activeLenis?.start();
  }
}

/**
 * Smoothly scroll to a target element, selector, or vertical offset via active Lenis.
 */
export function smoothScrollTo(target: string | number | HTMLElement, offset = 0) {
  if (activeLenis) {
    activeLenis.scrollTo(target, { offset });
    return;
  }
  if (typeof target === "number") {
    window.scrollTo({ top: target + offset, behavior: "auto" });
  } else if (typeof target === "string") {
    const element = document.querySelector<HTMLElement>(target);
    if (element) {
      window.scrollTo({
        top: element.getBoundingClientRect().top + window.scrollY + offset,
        behavior: "auto",
      });
    }
  } else {
    window.scrollTo({
      top: target.getBoundingClientRect().top + window.scrollY + offset,
      behavior: "auto",
    });
  }
}

export function SmoothScroll() {
  const pathname = usePathname();
  const isDisabledRoute =
    (pathname?.startsWith("/admin") ?? false) || (pathname?.startsWith("/convert") ?? false);

  useEffect(() => {
    if (isDisabledRoute) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    gsap.registerPlugin(ScrollTrigger);

    const lenis = new Lenis({
      lerp: pathname === "/gallery" ? 0.09 : 0.075,
      smoothWheel: true,
      wheelMultiplier: 0.95,
      touchMultiplier: pathname === "/gallery" ? 1.4 : 1,
      syncTouch: false,
      allowNestedScroll: pathname !== "/gallery",
      stopInertiaOnNavigate: pathname !== "/gallery",
      respectReducedMotion: true,
      autoRaf: false,
    });

    activeLenis = lenis;
    if (pauseCount > 0) {
      lenis.stop();
    }

    lenis.on("scroll", ScrollTrigger.update);

    const tick = (time: number) => {
      lenis.raf(time * 1000);
    };
    gsap.ticker.add(tick);
    gsap.ticker.lagSmoothing(0);

    const handleAnchorClick = (event: MouseEvent) => {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey ||
        pauseCount > 0
      )
        return;
      const target = event.target;
      if (!(target instanceof Element)) return;
      const anchor = target.closest<HTMLAnchorElement>('a[href^="#"]');
      if (!anchor) return;
      const hash = anchor.getAttribute("href");
      if (!hash || hash === "#") return;
      if (hash === "#top") {
        event.preventDefault();
        lenis.scrollTo(0, { duration: 1.1 });
        return;
      }
      let destination: HTMLElement | null = null;
      try {
        destination = document.getElementById(decodeURIComponent(hash.slice(1)));
      } catch {
        return;
      }
      if (destination) {
        event.preventDefault();
        lenis.scrollTo(destination, { offset: -80, duration: 1.1 });
      }
    };

    document.addEventListener("click", handleAnchorClick);
    ScrollTrigger.refresh();

    return () => {
      document.removeEventListener("click", handleAnchorClick);
      gsap.ticker.remove(tick);
      gsap.ticker.lagSmoothing(500, 33);
      lenis.destroy();
      if (activeLenis === lenis) {
        activeLenis = null;
      }
      pauseCount = 0;
    };
  }, [isDisabledRoute, pathname]);

  return null;
}
