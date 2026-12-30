"use client";

import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import { ArrowDown, ArrowRight } from "lucide-react";
import { heroHotelImage } from "@/data/imageManifest";
import { useHeroImages } from "@/hooks/useHeroImages";
import { smoothScrollTo } from "@/components/SmoothScroll";
import { BookingWidget, type BookingDetails } from "@/home/components/Booking/BookingWidget";
import styles from "./Walkthrough.module.css";

const stops = [0, 0.55, 1] as const;
const scenes = [
  {
    title: "An extraordinary arrival.",
    description:
      "Discover Hotel PNS Nakshatra, where grandeur meets grace in the heart of Vellore.",
    action: "Enter the hotel",
    label: "Arrival",
    photoLabel: "Hotel exterior",
  },
  {
    title: "Step into the experience.",
    description:
      "A warm welcome awaits in our light-filled lobby, with inviting spaces to pause and unwind.",
    action: "Explore the room",
    label: "Lobby",
    photoLabel: "Hotel lobby",
  },
  {
    title: "A stay to remember.",
    description: "Relax, recharge and discover the comfort of our guest rooms.",
    action: "Book your stay",
    label: "The stay",
    photoLabel: "Guest room",
  },
] as const;

function clamp(value: number) {
  return Math.max(0, Math.min(1, value));
}

function ease(value: number) {
  const t = clamp(value);
  return t * t * (3 - 2 * t);
}

export function Hero({ onBook }: { onBook: (details?: BookingDetails) => void }) {
  const root = useRef<HTMLElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const layers = useRef<Array<HTMLDivElement | null>>([]);
  const booking = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(0);
  const exteriorImages = useHeroImages("hero_background");
  const interiorImages = useHeroImages("hero_container");
  const exterior =
    exteriorImages.find((slide) => slide.src.includes("hero-hotel"))?.src ??
    (heroHotelImage.src.startsWith("data:")
      ? "/asset-images/hero-bg/hero-hotel.jpg"
      : heroHotelImage.src);
  const lobby = "/asset-images/hero-bg/Screenshot 2026-10-15 184715.png";
  const room = interiorImages[0]?.src ?? "/asset-images/rooms/arohana/room-deluxe.jpg";
  const photos = [exterior, lobby, room];
  const active = scenes[index] ?? scenes[0];

  useEffect(() => {
    const section = root.current;
    const sticky = stage.current;
    if (!section || !sticky) return;
    let visible = true;
    let frame = 0;
    let target = 0;
    let progress = 0;
    let previousTime = 0;
    let previousIndex = -1;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");

    function schedule() {
      if (visible && !frame) frame = window.requestAnimationFrame(tick);
    }

    function updateTarget() {
      target = clamp(
        -section!.getBoundingClientRect().top /
          Math.max(1, section!.offsetHeight - sticky!.offsetHeight),
      );
      schedule();
    }

    function tick(now: number) {
      frame = 0;
      if (!visible) return;
      const dt = previousTime ? Math.max(1, Math.min(250, now - previousTime)) : 16;
      previousTime = now;
      progress = motion.matches
        ? target
        : progress + (target - progress) * (1 - Math.exp(-dt / 85));
      if (Math.abs(target - progress) < 0.001) progress = target;

      const firstCut = ease((progress - 0.34) / 0.14);
      const secondCut = ease((progress - 0.68) / 0.15);
      const opacity = motion.matches
        ? [
            progress < 0.41 ? 1 : 0,
            progress >= 0.41 && progress < 0.755 ? 1 : 0,
            progress >= 0.755 ? 1 : 0,
          ]
        : [1 - firstCut, firstCut * (1 - secondCut), secondCut];
      const movement = [
        clamp(progress / 0.48),
        clamp((progress - 0.34) / 0.49),
        clamp((progress - 0.68) / 0.32),
      ];

      layers.current.forEach((layer, i) => {
        if (!layer) return;
        const amount = movement[i] ?? 0;
        const alpha = opacity[i] ?? 0;
        layer.style.opacity = String(alpha);
        if (motion.matches) {
          layer.style.transform = "scale(1.025)";
        } else {
          // Perspective and dolly-like camera motion applied to the genuine photograph,
          // not a synthetic building, rendered room or invented floor plan.
          const x = i === 0 ? -amount * 2.4 : i === 1 ? (1 - amount) * 2.2 : -amount * 1.5;
          const y = i === 0 ? amount * 1.4 : -amount * 0.7;
          const z = i === 0 ? amount * 190 : amount * 135;
          const angle = (i === 0 ? -1 : 1) * amount * 2.4;
          layer.style.transform =
            "translate3d(" + x + "%," + y + "%," + z + "px) rotateY(" + angle + "deg) scale(1.06)";
        }
      });
      const next = progress < 0.41 ? 0 : progress < 0.755 ? 1 : 2;
      if (previousIndex !== next) {
        previousIndex = next;
        setIndex(next);
      }
      if (progress !== target) schedule();
      else previousTime = 0;
    }

    const observer = new IntersectionObserver(
      ([entry]) => {
        visible = entry?.isIntersecting ?? false;
        if (visible) updateTarget();
        else if (frame) {
          window.cancelAnimationFrame(frame);
          frame = 0;
          previousTime = 0;
        }
      },
      { rootMargin: "100px" },
    );

    sticky.setAttribute("data-walkthrough-ready", "true");
    observer.observe(section);
    const resize = new ResizeObserver(updateTarget);
    resize.observe(sticky);
    window.addEventListener("scroll", updateTarget, { passive: true });
    window.addEventListener("resize", updateTarget, { passive: true });
    motion.addEventListener("change", updateTarget);
    updateTarget();

    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      sticky.removeAttribute("data-walkthrough-ready");
      observer.disconnect();
      resize.disconnect();
      window.removeEventListener("scroll", updateTarget);
      window.removeEventListener("resize", updateTarget);
      motion.removeEventListener("change", updateTarget);
    };
  }, []);

  function goTo(stop: number) {
    const section = root.current;
    const sticky = stage.current;
    if (!section || !sticky) return;
    const offset = section.getBoundingClientRect().top + window.scrollY;
    smoothScrollTo(offset + (section.offsetHeight - sticky.offsetHeight) * (stops[stop] ?? 0));
  }

  function skipToBooking() {
    if (!booking.current) return;
    if (window.matchMedia("(min-width: 1024px)").matches && root.current) {
      smoothScrollTo(root.current.getBoundingClientRect().top + window.scrollY);
    } else {
      smoothScrollTo(booking.current.getBoundingClientRect().top + window.scrollY, -85);
    }
  }

  return (
    <div className={styles["heroWrap"]}>
      <section id="top" ref={root} className={styles["journey"]} aria-label="Hotel walkthrough">
        <div ref={stage} className={styles["stage"]} data-stage={index}>
          <div className={styles["visual"]} aria-hidden="true">
            {photos.map((photo, i) => (
              <div
                key={photo}
                ref={(node) => {
                  layers.current[i] = node;
                }}
                className={styles["film"]}
                data-photo-scene={i}
                style={{ opacity: i === 0 ? 1 : 0 }}
              >
                <Image
                  src={photo}
                  alt=""
                  fill
                  sizes="(max-width: 800px) 800px, 100vw"
                  quality={75}
                  loading={i === 0 ? "eager" : "lazy"}
                  fetchPriority={i === 0 ? "high" : "auto"}
                  className={styles["filmImage"]}
                  style={{ objectPosition: i === 0 ? "60% 55%" : i === 1 ? "62% 50%" : "60% 53%" }}
                />
              </div>
            ))}
          </div>
          <div className={styles["copy"]}>
            <span className={styles["counter"]}>0{index + 1} / 03</span>
            <h1 className={index === 0 ? styles["heading"] : "sr-only"}>
              An extraordinary
              <br />
              arrival.
            </h1>
            {index !== 0 && (
              <h2 className={styles["heading"]}>
                {index === 1 ? (
                  <>
                    Step into
                    <br />
                    the experience.
                  </>
                ) : (
                  <>
                    A stay to
                    <br />
                    remember.
                  </>
                )}
              </h2>
            )}
            <p className={styles["description"]}>{active.description}</p>
            <div className={styles["actions"]}>
              <button
                type="button"
                className={styles["primary"]}
                onClick={() => (index === 2 ? onBook() : goTo(index + 1))}
              >
                {active.action} <ArrowRight size={19} aria-hidden="true" />
              </button>
              <button type="button" className={styles["textButton"]} onClick={skipToBooking}>
                Check availability
              </button>
            </div>
          </div>
          <nav className={styles["steps"]} aria-label="Walkthrough scenes">
            {scenes.map((item, i) => (
              <button
                key={item.label}
                type="button"
                aria-current={index === i ? "step" : undefined}
                onClick={() => goTo(i)}
              >
                <span>0{i + 1}</span> {item.label}
              </button>
            ))}
          </nav>
          <div className={styles["bottom"]}>
            <span>
              <ArrowDown size={14} aria-hidden="true" /> Scroll to explore
            </span>
            <span>{active.photoLabel} · Hotel PNS Nakshatra</span>
          </div>
        </div>
      </section>
      <div ref={booking} id="home-booking" className={styles["booking"]}>
        <div className="mx-auto max-w-[1440px] px-5 py-8 lg:px-10">
          <BookingWidget onBook={onBook} />
        </div>
      </div>
    </div>
  );
}
