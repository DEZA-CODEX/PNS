import { useEffect, useRef, useState } from "react";
import gsap from "gsap";
import { useHeroImages } from "@/hooks/useHeroImages";

/**
 * Cinematic hotel backdrop: slow ken-burns crossfade between hotel scenes,
 * with a drifting light sweep and gentle pointer parallax.
 */
export function HeroBackdrop() {
  const slides = useHeroImages("hero_background");
  const root = useRef<HTMLDivElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(0);
  const [inView, setInView] = useState(true);

  useEffect(() => {
    const section = root.current;
    if (!section) return;
    const observer = new IntersectionObserver(
      (entries) => {
        setInView(entries[0]?.isIntersecting ?? false);
      },
      { threshold: 0 },
    );
    observer.observe(section);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (
      !inView ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches ||
      slides.length < 2
    ) {
      return;
    }
    const id = window.setInterval(() => {
      setActive((index) => (index + 1) % slides.length);
    }, 6000);
    return () => window.clearInterval(id);
  }, [inView, slides.length]);

  useEffect(() => {
    const el = layer.current;
    if (!el || !inView || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const xTo = gsap.quickTo(el, "x", { duration: 1.1, ease: "power2.out" });
    const yTo = gsap.quickTo(el, "y", { duration: 1.1, ease: "power2.out" });
    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== "mouse") return;
      xTo((e.clientX / window.innerWidth - 0.5) * -28);
      yTo((e.clientY / window.innerHeight - 0.5) * -18);
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    return () => window.removeEventListener("pointermove", onMove);
  }, [inView]);

  const safeActive = slides.length > 0 ? active % slides.length : 0;

  return (
    <div ref={root} className="absolute inset-0 overflow-hidden">
      <div ref={layer} className="absolute -inset-[6%]">
        {slides.map((slide, i) => (
          <img
            key={slide.src}
            src={slide.src}
            alt=""
            loading={i === 0 ? "eager" : "lazy"}
            fetchPriority={i === 0 ? "high" : "auto"}
            decoding="async"
            className={`absolute inset-0 size-full object-cover transition-opacity duration-[1800ms] ease-out ${
              i === safeActive
                ? inView
                  ? "opacity-100 animate-ken-burns"
                  : "opacity-100"
                : "opacity-0"
            }`}
          />
        ))}
      </div>

      <div className="pointer-events-none absolute inset-0 bg-gradient-to-r from-ink/70 via-ink/35 to-ink/10" />
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-ink/55 via-transparent to-transparent" />
      {inView ? <div className="pointer-events-none absolute inset-0 animate-light-sweep" /> : null}
    </div>
  );
}
