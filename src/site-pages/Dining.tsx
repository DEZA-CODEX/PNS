"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDownRight, ArrowUpRight, Phone, X } from "lucide-react";
import { BookingPanel } from "@/components/BookingPanel";
import { Navbar } from "@/components/Navbar";
import { pauseSmoothScroll, resumeSmoothScroll } from "@/components/SmoothScroll";
import { Footer } from "@/sections/Footer";
import type { BookingDetails } from "@/home/components/Booking/BookingWidget";
import { HOTEL_CONTACT } from "@/data/contact";
import { diningExperiences, type DiningExperience, type DiningMenuOverview } from "@/data/dining";
import { useDialogAccessibility } from "@/hooks/useDialogAccessibility";
import { useDiningImageLibrary } from "@/hooks/useDiningImages";
import { safePublicImageUrl } from "@/lib/utils";
import { diningImageRepository, getSelectedDiningImages } from "@/services/roomImageRepository";
import type { DiningImage } from "@/types/roomImages";

function SpatialGallery({
  experience,
  images,
}: {
  experience: DiningExperience;
  images: DiningImage[];
}) {
  const root = useRef<HTMLDivElement>(null);
  const imageKey = `${experience.id}:${images.map((item) => item.id).join("|")}`;
  const [failedState, setFailedState] = useState<{ key: string; ids: string[] }>({
    key: "",
    ids: [],
  });
  const failedImages = useMemo(
    () => new Set(failedState.key === imageKey ? failedState.ids : []),
    [failedState, imageKey],
  );

  const displayImages = useMemo(() => {
    const validManaged = images.flatMap((image) => {
      if (failedImages.has(image.id)) return [];
      const url = safePublicImageUrl(image.url);
      return url ? [{ id: image.id, url, altText: image.altText, managed: true }] : [];
    });
    if (validManaged.length > 0) return validManaged;
    return experience.fallbackImages
      .map((url, idx) => ({
        id: `fallback-${experience.id}-${idx}`,
        url,
        altText: `${experience.name} dining at Hotel PNS Nakshatra`,
        managed: false,
      }))
      .filter((item) => !failedImages.has(item.id));
  }, [experience.fallbackImages, experience.id, experience.name, failedImages, images]);

  const onMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.pointerType !== "mouse" || !root.current) return;
    const bounds = root.current.getBoundingClientRect();
    const rotateX = ((event.clientY - bounds.top) / bounds.height - 0.5) * -4;
    const rotateY = ((event.clientX - bounds.left) / bounds.width - 0.5) * 5;
    root.current.style.setProperty("--dining-rotate-x", `${rotateX}deg`);
    root.current.style.setProperty("--dining-rotate-y", `${rotateY}deg`);
  };

  return (
    <div
      ref={root}
      className={`dining-spatial-gallery dining-spatial-gallery-${experience.tone} dining-spatial-gallery-count-${displayImages.length}`}
      onPointerMove={onMove}
      onPointerLeave={() => {
        root.current?.style.setProperty("--dining-rotate-x", "0deg");
        root.current?.style.setProperty("--dining-rotate-y", "0deg");
      }}
    >
      <div className="dining-spatial-backdrop" />
      {displayImages.length === 0 ? (
        <div className="dining-image-empty" role="status">
          Dining image temporarily unavailable
        </div>
      ) : null}
      {displayImages.map((image, index) => (
        <img
          key={image.id}
          src={image.url}
          alt={image.altText}
          loading={index === 0 ? "eager" : "lazy"}
          width="1200"
          height="900"
          onError={() => {
            if (image.managed) {
              diningImageRepository.reportUnavailable(image.id);
            }
            setFailedState((current) => {
              const ids = current.key === imageKey ? current.ids : [];
              return ids.includes(image.id) ? current : { key: imageKey, ids: [...ids, image.id] };
            });
          }}
          className={`dining-spatial-image dining-spatial-image-${index}`}
        />
      ))}
      <span className="dining-spatial-index">
        {String(diningExperiences.findIndex((item) => item.id === experience.id) + 1).padStart(
          2,
          "0",
        )}{" "}
        / {String(diningExperiences.length).padStart(2, "0")}
      </span>
    </div>
  );
}

function DiningMenuDialog({
  selection,
  onClose,
}: {
  selection: { experience: DiningExperience; menu: DiningMenuOverview } | null;
  onClose: () => void;
}) {
  const open = selection !== null;
  const dialogRef = useDialogAccessibility(open, onClose);

  useEffect(() => {
    if (!open) return;
    pauseSmoothScroll();
    return () => resumeSmoothScroll();
  }, [open]);

  if (!selection) return null;
  const { experience, menu } = selection;
  const whatsappText = encodeURIComponent(
    `Hello Hotel PNS Nakshatra, could you share today's menu and table availability for ${experience.name}?`,
  );

  return (
    <div data-lenis-prevent className="fixed inset-0 z-[90]">
      <button
        type="button"
        aria-label="Close menu dialog"
        onClick={onClose}
        className="absolute inset-0 bg-[#04142f]/80 backdrop-blur-sm"
      />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="dining-menu-dialog-title"
        tabIndex={-1}
        className="absolute left-1/2 top-1/2 max-h-[88vh] w-[min(92vw,600px)] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-2xl border border-[#cda95c]/40 bg-[#051838] p-6 text-white shadow-2xl sm:p-8"
      >
        <button
          type="button"
          aria-label="Close menu"
          onClick={onClose}
          className="absolute right-5 top-5 text-white/75 transition-colors hover:text-gold"
        >
          <X className="size-5" />
        </button>
        <p className="eyebrow text-gold">{experience.name}</p>
        <h2
          id="dining-menu-dialog-title"
          className="mt-2 font-display text-3xl text-white sm:text-4xl"
        >
          {menu.title}
        </h2>
        <p className="mt-2 text-xs uppercase tracking-[0.14em] text-white/70">{menu.hours}</p>
        <ul className="mt-6 space-y-3 border-y border-gold/30 py-5 text-sm text-white/90">
          {menu.highlights.map((item) => (
            <li key={item} className="border-l border-gold/60 pl-3">
              {item}
            </li>
          ))}
        </ul>
        <p className="mt-5 text-xs leading-relaxed text-white/70">
          Seasonal specials and daily menus are confirmed directly by our restaurant team.
        </p>
        <div className="mt-5 flex flex-wrap gap-3">
          <a
            href={experience.phoneHref}
            className="luxury-button luxury-button-hover inline-flex items-center gap-2 px-5 py-2.5"
          >
            <Phone className="size-4" />
            Call {experience.phone}
          </a>
          <a
            href={`${HOTEL_CONTACT.whatsappHref}?text=${whatsappText}`}
            target="_blank"
            rel="noopener noreferrer"
            className="luxury-button-ghost editorial-panel-button px-5 py-2.5"
          >
            Request menu on WhatsApp
          </a>
        </div>
      </div>
    </div>
  );
}

function ExperienceSection({
  experience,
  images,
  index,
  onOpenMenu,
}: {
  experience: DiningExperience;
  images: DiningImage[];
  index: number;
  onOpenMenu: (menu: DiningMenuOverview) => void;
}) {
  const lightSurface = index === 1;
  const reserveWhatsApp = `${HOTEL_CONTACT.whatsappHref}?text=${encodeURIComponent(
    `Hello Hotel PNS Nakshatra, I would like to reserve a table at ${experience.name}.`,
  )}`;
  return (
    <section
      id={experience.id}
      className={`dining-experience dining-experience-${experience.tone} ${lightSurface ? "dining-experience-light" : ""} relative overflow-hidden px-6 py-24 lg:px-12 lg:py-36`}
    >
      <div className="mx-auto grid max-w-[1400px] items-center gap-12 lg:grid-cols-[1.05fr_0.95fr] lg:gap-20">
        <div data-pns-motion="copy" className={index % 2 ? "lg:order-2" : ""}>
          <p className="eyebrow text-gold">
            {String(index + 1).padStart(2, "0")} — {experience.category}
          </p>
          <h2
            className={`mt-5 max-w-3xl font-display text-[clamp(3rem,7vw,7rem)] leading-[0.84] ${lightSurface ? "text-ink" : "text-[var(--color-ivory)]"}`}
          >
            {experience.name}
          </h2>
          <h3 className="mt-6 max-w-2xl font-display text-3xl leading-none text-gold lg:text-4xl">
            {experience.heading}
          </h3>
          <p
            className={`mt-7 max-w-xl text-justify text-base leading-relaxed ${lightSurface ? "text-ink/85" : "text-[var(--color-ivory)]/85"}`}
          >
            {experience.description}
          </p>
          <ul
            className={`mt-7 grid max-w-xl gap-3 border-y border-gold/30 py-5 text-sm sm:grid-cols-2 ${lightSurface ? "text-ink/85" : "text-[var(--color-ivory)]/85"}`}
          >
            {experience.features.map((feature) => (
              <li key={feature} className="border-l border-gold/50 pl-3">
                {feature}
              </li>
            ))}
          </ul>
          <div className="mt-7 flex flex-wrap items-center gap-4">
            {experience.menuLinks.map((menu) => (
              <button
                key={menu.id}
                id={menu.id}
                type="button"
                onClick={() => onOpenMenu(menu)}
                className={`dining-button-pop luxury-button-ghost px-5 py-3 ${lightSurface ? "text-ink" : "editorial-panel-button"}`}
              >
                {menu.label}
              </button>
            ))}
            <a
              href={experience.phoneHref}
              className="dining-button-pop luxury-button luxury-button-hover inline-flex items-center gap-2 px-5 py-3"
            >
              <Phone className="size-4" />
              Call {experience.name}
            </a>
            <a
              href={reserveWhatsApp}
              target="_blank"
              rel="noopener noreferrer"
              className={`dining-button-pop text-link ${lightSurface ? "text-ink" : "text-[var(--color-ivory)]"}`}
            >
              Reserve a table <ArrowUpRight className="ml-2 size-4" />
            </a>
          </div>
          <p
            className={`eyebrow mt-5 ${lightSurface ? "text-ink/70" : "text-[var(--color-ivory)]/70"}`}
          >
            <a href={experience.phoneHref} className="hover:text-gold">
              {experience.phone}
            </a>
          </p>
        </div>
        <div data-pns-motion="image" className={index % 2 ? "lg:order-1" : ""}>
          <SpatialGallery experience={experience} images={images} />
        </div>
      </div>
    </section>
  );
}

export function Dining() {
  const [booking, setBooking] = useState(false);
  const [activeMenu, setActiveMenu] = useState<{
    experience: DiningExperience;
    menu: DiningMenuOverview;
  } | null>(null);
  const [selectedId, setSelectedId] = useState(diningExperiences[0]!.id);
  const { images: diningImageLibrary, displayCounts } = useDiningImageLibrary();
  const [bookingDetails, setBookingDetails] = useState<BookingDetails>({
    roomTypes: [],
    checkIn: "",
    checkOut: "",
    adults: 2,
    children: 0,
    rooms: 1,
    travelingForWork: false,
    travelingWithPets: false,
  });
  const openBooking = (details?: BookingDetails) => {
    if (details && Array.isArray(details.roomTypes)) setBookingDetails(details);
    setBooking(true);
  };

  useEffect(() => {
    const sections = diningExperiences.map((experience) => ({
      id: experience.id,
      element: document.getElementById(experience.id),
    }));
    let rafId = 0;
    const updateSelected = () => {
      rafId = 0;
      let bestId = sections[0]?.id;
      let bestDistance = Infinity;
      for (const section of sections) {
        const top = Math.abs(section.element?.getBoundingClientRect().top ?? Infinity);
        if (top < bestDistance) {
          bestDistance = top;
          bestId = section.id;
        }
      }
      if (bestId) {
        const nextId = bestId;
        setSelectedId((current) => (current === nextId ? current : nextId));
      }
    };
    const onScroll = () => {
      if (!rafId) rafId = window.requestAnimationFrame(updateSelected);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, []);

  return (
    <div className="readable-content min-h-screen bg-background">
      <Navbar onBook={() => openBooking()} />
      <main>
        <section className="dining-hero dark-surface relative overflow-hidden px-6 pb-20 pt-40 lg:px-12 lg:pb-28 lg:pt-52">
          <div className="dining-hero-grid" />
          <div className="mx-auto grid max-w-[1400px] items-center gap-12 lg:grid-cols-[0.8fr_1.2fr]">
            <div data-pns-motion="hero" className="relative z-10">
              <p className="eyebrow text-gold">Dining at Nakshatra</p>
              <h1 className="mt-5 max-w-3xl font-display text-[clamp(4rem,10vw,10rem)] leading-[0.78] text-[var(--color-ivory)]">
                Good evenings <span className="italic text-gold">begin here.</span>
              </h1>
              <p className="mt-8 max-w-lg text-justify text-base leading-relaxed text-[var(--color-ivory)]/85">
                Discover three distinctive dining experiences, each with its own atmosphere,
                character and culinary identity.
              </p>
              <div className="mt-8 flex flex-wrap gap-4">
                <a
                  href="#vrindavan"
                  className="dining-button-pop luxury-button luxury-button-hover inline-flex items-center gap-2 px-6 py-3"
                >
                  Explore dining <ArrowDownRight className="size-4" />
                </a>
                <button
                  type="button"
                  onClick={() => openBooking()}
                  className="dining-button-pop luxury-button-ghost editorial-panel-button px-6 py-3"
                >
                  Book a stay
                </button>
              </div>
            </div>
            <div data-pns-motion="image" className="relative z-10 hidden lg:block">
              {(() => {
                const heroExperience =
                  diningExperiences.find((item) => item.id === selectedId) ?? diningExperiences[0]!;
                const images = getSelectedDiningImages(
                  diningImageLibrary,
                  "diningHero",
                  heroExperience.diningType,
                ).slice(0, displayCounts[heroExperience.diningType].diningHero);
                return <SpatialGallery experience={heroExperience} images={images} />;
              })()}
            </div>
          </div>
          <div className="relative z-10 mx-auto mt-16 flex max-w-[1400px] flex-wrap gap-5 border-t border-gold/30 pt-5">
            {diningExperiences.map((experience) => (
              <a
                key={experience.id}
                href={`#${experience.id}`}
                className={`eyebrow transition-colors ${selectedId === experience.id ? "text-gold" : "text-[var(--color-ivory)]/70 hover:text-gold"}`}
              >
                0{diningExperiences.indexOf(experience) + 1} {experience.name}
              </a>
            ))}
          </div>
        </section>

        {diningExperiences.map((experience, index) => (
          <ExperienceSection
            key={experience.id}
            experience={experience}
            images={getSelectedDiningImages(
              diningImageLibrary,
              "diningPage",
              experience.diningType,
            ).slice(0, displayCounts[experience.diningType].diningPage)}
            index={index}
            onOpenMenu={(menu) => setActiveMenu({ experience, menu })}
          />
        ))}
      </main>
      <Footer onBook={() => openBooking()} />
      <BookingPanel open={booking} details={bookingDetails} onClose={() => setBooking(false)} />
      <DiningMenuDialog selection={activeMenu} onClose={() => setActiveMenu(null)} />
    </div>
  );
}
