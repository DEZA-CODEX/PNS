"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import logo from "@/assets/pns logo.png";
import logoWebp from "@/assets/pns-logo.webp";
import { apiFetch, apiResourceUrl } from "@/lib/api-client";
import { safePublicImageUrl } from "@/lib/utils";

type NavbarRoom = {
  id: string;
  name: string;
  slug: string;
  images: Array<{ url: string; altText: string; isPrimary: boolean }>;
};
type NavbarBanquetHall = {
  id: string;
  name: string;
  slug: string;
  images: Array<{ url: string; altText: string; isPrimary: boolean }>;
};

const links = [
  { label: "Home", href: "/" },
  { label: "About Us", href: "/about-us" },
  { label: "Rooms", href: "/rooms" },
  { label: "Dining", href: "/dining" },
  { label: "Banquet", href: "/banquet" },
  { label: "Gallery", href: "/gallery" },
  { label: "Contact", href: "/contact" },
];

const galleryLinks = [
  { label: "Rooms", href: "/rooms" },
  { label: "Banquet", href: "/banquet" },
  { label: "Dining", href: "/dining" },
];

const diningLinks = [
  { label: "Vrindavan", href: "/dining#vrindavan", description: "Veg fine dining" },
  { label: "Cloud 9", href: "/dining#cloud-9", description: "Rooftop restaurant" },
  { label: "Clinq", href: "/dining#clinq", description: "Casual bar & lounge" },
];

export function Navbar({ onBook }: { onBook: () => void }) {
  const [solid, setSolid] = useState(false);
  const [open, setOpen] = useState(false);
  const [galleryOpen, setGalleryOpen] = useState(false);
  const [rooms, setRooms] = useState<NavbarRoom[]>([]);
  const [roomsLoading, setRoomsLoading] = useState(true);
  const [halls, setHalls] = useState<NavbarBanquetHall[]>([]);
  const [hallsLoading, setHallsLoading] = useState(true);
  const pathname = usePathname();

  useEffect(() => {
    const controller = new AbortController();
    void apiFetch("/hotel/public/rooms", { signal: controller.signal, silent: true })
      .then(async (response) => {
        if (!response.ok) return;
        const payload = (await response.json().catch(() => ({}))) as {
          rooms?: NavbarRoom[];
        };
        if (!controller.signal.aborted) setRooms(payload.rooms ?? []);
      })
      .catch(() => undefined)
      .finally(() => {
        if (!controller.signal.aborted) setRoomsLoading(false);
      });
    return () => controller.abort();
  }, []);

  const roomLinks = rooms.map((room) => ({
    ...room,
    href: `/rooms#room-${encodeURIComponent(room.slug)}`,
    image: safePublicImageUrl(
      apiResourceUrl(
        room.images.find((image) => image.isPrimary)?.url ?? room.images[0]?.url ?? "",
      ),
    ),
  }));

  useEffect(() => {
    const controller = new AbortController();
    void apiFetch("/hotel/public/banquets", { signal: controller.signal, silent: true })
      .then(async (response) => {
        if (!response.ok) return;
        const payload = (await response.json().catch(() => ({}))) as {
          halls?: NavbarBanquetHall[];
        };
        if (!controller.signal.aborted) setHalls(payload.halls ?? []);
      })
      .catch(() => undefined)
      .finally(() => {
        if (!controller.signal.aborted) setHallsLoading(false);
      });
    return () => controller.abort();
  }, []);

  const banquetLinks = halls.map((hall) => ({
    ...hall,
    href: `/banquet#hall-${encodeURIComponent(hall.slug)}`,
    image: safePublicImageUrl(
      apiResourceUrl(
        hall.images.find((image) => image.isPrimary)?.url ?? hall.images[0]?.url ?? "",
      ),
    ),
  }));

  useEffect(() => {
    let rafId = 0;
    const checkScroll = () => {
      rafId = 0;
      const next = window.scrollY > 80;
      setSolid((current) => (current === next ? current : next));
    };
    const onScroll = () => {
      if (!rafId) rafId = window.requestAnimationFrame(checkScroll);
    };
    checkScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setGalleryOpen(false);
        setOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <header
      className={`fixed inset-x-0 top-0 z-[60] transition-all duration-500 ${
        solid
          ? "glass-panel border-x-0 border-t-0 bg-background/88 py-2"
          : "border-b border-border bg-background/68 py-[clamp(0.75rem,2vw,1rem)] backdrop-blur-md"
      }`}
    >
      <nav className="flex w-full items-center justify-between px-[clamp(1rem,3vw,2rem)]">
        <Link href="/" className="navbar-logo-link leading-none" data-cursor="Home">
          <picture>
            <source srcSet={logoWebp.src} type="image/webp" />
            <img
              src={logo.src}
              alt="PNS Nakshatra"
              width={288}
              height={144}
              decoding="async"
              className="h-[clamp(3.25rem,5vw,4.5rem)] w-auto object-contain"
            />
          </picture>
        </Link>

        <ul className="hidden items-center gap-[clamp(1.25rem,3vw,2.5rem)] lg:flex">
          {links.map((l) => (
            <li key={l.href}>
              <div
                className={`group relative ${l.label === "Gallery" && galleryOpen ? "is-open" : ""}`}
              >
                <Link
                  href={l.href}
                  className={`eyebrow text-[calc(var(--type-label)_+_2px)] transition-colors underline-offset-4 decoration-[1px] hover:text-[#000000] hover:underline lg:text-[calc(0.78rem_+_2px)] ${pathname === l.href ? "text-[#000000] underline" : ""}`}
                  data-cursor=""
                >
                  {l.label}
                </Link>
                {l.label === "Gallery" ? (
                  <div className="pointer-events-none absolute left-1/2 top-full z-[70] mt-0 w-[8.8rem] -translate-x-1/2 translate-y-2 border border-gold/40 bg-[var(--color-navy)] p-2 opacity-0 shadow-[var(--shadow-cinema)] transition-all group-hover:pointer-events-auto group-hover:translate-y-0 group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:translate-y-0 group-focus-within:opacity-100 group-[.is-open]:pointer-events-auto group-[.is-open]:translate-y-0 group-[.is-open]:opacity-100">
                    {galleryLinks.map((item) => (
                      <Link
                        key={item.href}
                        href={item.href}
                        onClick={() => setGalleryOpen(false)}
                        className="block px-3 py-2.5 text-[calc(0.75rem_+_2px)] font-semibold uppercase tracking-[0.12em] text-[var(--color-ivory)] transition-colors underline-offset-2 decoration-[1px] hover:bg-[color-mix(in_oklab,var(--color-ivory)_10%,transparent)] hover:text-gold hover:underline focus-visible:bg-[color-mix(in_oklab,var(--color-ivory)_10%,transparent)] focus-visible:text-gold"
                      >
                        {item.label}
                      </Link>
                    ))}
                  </div>
                ) : l.label === "Dining" ? (
                  <div className="pointer-events-none absolute left-1/2 top-full z-[70] mt-0 w-[10.4rem] -translate-x-1/2 translate-y-2 border border-gold/40 bg-[var(--color-navy)] p-3 opacity-0 shadow-[var(--shadow-cinema)] transition-all group-hover:pointer-events-auto group-hover:translate-y-0 group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:translate-y-0 group-focus-within:opacity-100">
                    {diningLinks.map((item) => (
                      <Link
                        key={item.href}
                        href={item.href}
                        className="group/dropdown-item block px-3 py-2 text-[calc(0.75rem_+_2px)] font-semibold uppercase tracking-[0.12em] text-[var(--color-ivory)] transition-colors underline-offset-2 decoration-[1px] hover:bg-[color-mix(in_oklab,var(--color-ivory)_10%,transparent)] hover:text-gold hover:underline focus-visible:bg-[color-mix(in_oklab,var(--color-ivory)_10%,transparent)] focus-visible:text-gold"
                      >
                        <span className="block">{item.label}</span>
                        <span className="mt-1 block text-[calc(0.6rem_+_2px)] font-normal tracking-[0.08em] text-[var(--color-ivory)]/70 group-hover/dropdown-item:text-[var(--color-ivory)]">
                          {item.description}
                        </span>
                      </Link>
                    ))}
                  </div>
                ) : l.label === "Rooms" ? (
                  <div className="pointer-events-none absolute left-1/2 top-full z-[70] mt-0 w-[14.4rem] -translate-x-1/2 translate-y-2 border border-gold/40 bg-[var(--color-navy)] p-3 opacity-0 shadow-[var(--shadow-cinema)] transition-all group-hover:pointer-events-auto group-hover:translate-y-0 group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:translate-y-0 group-focus-within:opacity-100">
                    {roomLinks.map((room) => (
                      <Link
                        key={room.id}
                        href={room.href}
                        className="group/dropdown-item flex items-center gap-3 px-3 py-2 text-[calc(0.75rem_+_2px)] font-semibold uppercase tracking-[0.12em] text-[var(--color-ivory)] transition-colors hover:bg-[color-mix(in_oklab,var(--color-ivory)_10%,transparent)] hover:text-gold focus-visible:bg-[color-mix(in_oklab,var(--color-ivory)_10%,transparent)] focus-visible:text-gold"
                      >
                        {room.image ? (
                          <img
                            src={room.image}
                            alt={room.images.find((image) => image.isPrimary)?.altText || room.name}
                            className="size-14 shrink-0 rounded object-cover"
                          />
                        ) : (
                          <span
                            aria-hidden="true"
                            className="size-14 shrink-0 rounded bg-white/10"
                          />
                        )}
                        <span className="min-w-0 truncate">{room.name}</span>
                      </Link>
                    ))}
                    {!roomsLoading && roomLinks.length === 0 ? (
                      <p className="px-3 py-2 text-xs text-[var(--color-ivory)]/70">
                        No public room types are available.
                      </p>
                    ) : null}
                  </div>
                ) : l.label === "Banquet" ? (
                  <div className="pointer-events-none absolute left-1/2 top-full z-[70] mt-0 w-[12.8rem] -translate-x-1/2 translate-y-2 border border-gold/40 bg-[var(--color-navy)] p-3 opacity-0 shadow-[var(--shadow-cinema)] transition-all group-hover:pointer-events-auto group-hover:translate-y-0 group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:translate-y-0 group-focus-within:opacity-100">
                    {banquetLinks.map((hall) => (
                      <Link
                        key={hall.id}
                        href={hall.href}
                        className="group/dropdown-item flex items-center gap-2 px-1 py-2 text-[calc(0.75rem_+_2px)] font-semibold uppercase tracking-[0.12em] text-[var(--color-ivory)] transition-colors hover:bg-[color-mix(in_oklab,var(--color-ivory)_10%,transparent)] hover:text-gold focus-visible:bg-[color-mix(in_oklab,var(--color-ivory)_10%,transparent)] focus-visible:text-gold"
                      >
                        {hall.image ? (
                          <img
                            src={hall.image}
                            alt={hall.images.find((image) => image.isPrimary)?.altText || hall.name}
                            className="size-12 shrink-0 rounded object-cover"
                          />
                        ) : (
                          <span aria-hidden="true" className="size-12 shrink-0 rounded bg-white/10" />
                        )}
                        <span className="min-w-0 flex-1 truncate">{hall.name}</span>
                      </Link>
                    ))}
                    {!hallsLoading && banquetLinks.length === 0 ? (
                      <p className="px-1 py-2 text-xs text-[var(--color-ivory)]/70">
                        No public banquet halls are available.
                      </p>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </li>
          ))}
        </ul>

        <div className="flex items-center gap-4">
          <button
            type="button"
            onClick={() => onBook()}
            data-cursor=""
            className="luxury-button luxury-button-hover hidden px-5 py-2.5 lg:block"
          >
            Book your stay
          </button>
          <button
            type="button"
            aria-label="Menu"
            aria-expanded={open}
            aria-controls="mobile-navigation"
            onClick={() => setOpen((v) => !v)}
            className="flex size-11 flex-col items-center justify-center gap-1.5 lg:hidden"
          >
            <span className="block h-px w-6 bg-cream" />
            <span className="block h-px w-6 bg-cream" />
            <span className="block h-px w-6 bg-cream" />
          </button>
        </div>
      </nav>

      <div
        id="mobile-navigation"
        hidden={!open}
        inert={!open}
        className={`glass-panel mx-[clamp(1rem,4vw,1.5rem)] mt-3 flex-col gap-5 p-6 lg:hidden ${
          open ? "flex" : "hidden"
        }`}
      >
        {links.map((l) =>
          l.label === "Gallery" ? (
            <div key={l.href} className="border-b border-gold/20 pb-4">
              <div className="flex items-center justify-between gap-3">
                <Link
                  href="/gallery"
                  onClick={() => {
                    setGalleryOpen(false);
                    setOpen(false);
                  }}
                  className={`eyebrow text-[calc(var(--type-label)_+_2px)] transition-colors hover:text-[#000000] ${pathname === l.href ? "text-[#000000] underline" : ""}`}
                  data-cursor=""
                >
                  Gallery
                </Link>
                <button
                  type="button"
                  aria-label="Toggle gallery quick links"
                  aria-expanded={galleryOpen}
                  aria-haspopup="true"
                  onClick={() => setGalleryOpen((value) => !value)}
                  className="eyebrow px-2 py-1 text-[calc(var(--type-label)_+_1px)] text-[var(--color-navy-soft)] transition-colors hover:text-[#000000]"
                >
                  {galleryOpen ? "−" : "+"}
                </button>
              </div>
              {galleryOpen ? (
                <div className="mt-3 grid grid-cols-2 gap-2 pl-3 sm:grid-cols-4">
                  <Link
                    href="/gallery"
                    onClick={() => {
                      setGalleryOpen(false);
                      setOpen(false);
                    }}
                    className="eyebrow text-[calc(var(--type-label)_+_2px)] text-[var(--color-navy-soft)] transition-colors hover:text-[var(--color-navy)] hover:underline"
                  >
                    All photos
                  </Link>
                  {galleryLinks.map((item) => (
                    <Link
                      key={item.href}
                      href={item.href}
                      onClick={() => {
                        setGalleryOpen(false);
                        setOpen(false);
                      }}
                      className="eyebrow text-[calc(var(--type-label)_+_2px)] text-[var(--color-navy-soft)] transition-colors hover:text-[var(--color-navy)] hover:underline"
                    >
                      {item.label}
                    </Link>
                  ))}
                </div>
              ) : null}
            </div>
          ) : l.label === "Dining" ? (
            <div key={l.href} className="border-b border-gold/20 pb-4">
              <Link
                href={l.href}
                onClick={() => setOpen(false)}
                className={`eyebrow text-[calc(var(--type-label)_+_2px)] transition-colors hover:text-[#000000] ${pathname === l.href ? "text-[#000000] underline" : ""}`}
                data-cursor=""
              >
                Dining
              </Link>
              <div className="mt-3 grid grid-cols-3 gap-2 pl-3">
                {diningLinks.map((item) => (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => setOpen(false)}
                    className="eyebrow text-[calc(var(--type-label)_+_2px)] text-[var(--color-navy-soft)] transition-colors underline-offset-2 decoration-[1px] hover:text-[var(--color-navy)] hover:underline"
                  >
                    {item.label}
                  </Link>
                ))}
              </div>
            </div>
          ) : l.label === "Rooms" ? (
            <div key={l.href} className="border-b border-gold/20 pb-4">
              <Link
                href={l.href}
                onClick={() => setOpen(false)}
                className={`eyebrow text-[calc(var(--type-label)_+_2px)] transition-colors hover:text-[#000000] ${pathname === l.href ? "text-[#000000] underline" : ""}`}
                data-cursor=""
              >
                Rooms
              </Link>
              <div className="mt-3 grid gap-2 pl-3">
                {roomLinks.map((room) => (
                  <Link
                    key={room.id}
                    href={room.href}
                    onClick={() => setOpen(false)}
                    className="flex items-center gap-3 text-[calc(var(--type-label)_+_2px)] text-[var(--color-navy-soft)] transition-colors hover:text-[var(--color-navy)] hover:underline"
                  >
                    {room.image ? (
                      <img
                        src={room.image}
                        alt={room.images.find((image) => image.isPrimary)?.altText || room.name}
                        className="size-12 shrink-0 rounded object-cover"
                      />
                    ) : (
                      <span aria-hidden="true" className="size-12 shrink-0 rounded bg-navy/10" />
                    )}
                    <span>{room.name}</span>
                  </Link>
                ))}
                {!roomsLoading && roomLinks.length === 0 ? (
                  <span className="text-sm text-[var(--color-navy-soft)]">
                    No public room types are available.
                  </span>
                ) : null}
              </div>
            </div>
          ) : l.label === "Banquet" ? (
            <div key={l.href} className="border-b border-gold/20 pb-4">
              <Link
                href={l.href}
                onClick={() => setOpen(false)}
                className={`eyebrow text-[calc(var(--type-label)_+_2px)] transition-colors hover:text-[#000000] ${pathname === l.href ? "text-[#000000] underline" : ""}`}
                data-cursor=""
              >
                Banquet
              </Link>
              <div className="mt-3 grid gap-2 pl-3">
                {banquetLinks.map((hall) => (
                  <Link
                    key={hall.id}
                    href={hall.href}
                    onClick={() => setOpen(false)}
                    className="flex items-center gap-3 text-[calc(var(--type-label)_+_2px)] text-[var(--color-navy-soft)] transition-colors hover:text-[var(--color-navy)] hover:underline"
                  >
                    {hall.image ? (
                      <img
                        src={hall.image}
                        alt={hall.images.find((image) => image.isPrimary)?.altText || hall.name}
                        className="size-12 shrink-0 rounded object-cover"
                      />
                    ) : (
                      <span aria-hidden="true" className="size-12 shrink-0 rounded bg-navy/10" />
                    )}
                    <span>{hall.name}</span>
                  </Link>
                ))}
                {!hallsLoading && banquetLinks.length === 0 ? (
                  <span className="text-sm text-[var(--color-navy-soft)]">
                    No public banquet halls are available.
                  </span>
                ) : null}
              </div>
            </div>
          ) : (
            <Link
              key={l.href}
              href={l.href}
              className={`eyebrow text-[calc(var(--type-label)_+_2px)] transition-colors underline-offset-4 decoration-[1px] hover:text-[#000000] hover:underline ${pathname === l.href ? "text-[#000000] underline" : ""}`}
              onClick={() => setOpen(false)}
              data-cursor=""
            >
              {l.label}
            </Link>
          ),
        )}
        <button
          type="button"
          onClick={() => {
            setOpen(false);
            onBook();
          }}
          className="luxury-button luxury-button-hover px-5 py-2.5"
        >
          Book your stay
        </button>
      </div>
    </header>
  );
}
