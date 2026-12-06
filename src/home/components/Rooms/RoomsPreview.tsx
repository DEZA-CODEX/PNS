"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { PointerEvent } from "react";
import Link from "next/link";
import type { BookingDetails } from "@/home/components/Booking/BookingWidget";
import { apiFetch } from "@/lib/api-client";
import { safePublicImageUrl } from "@/lib/utils";
import type { PublicRoomType } from "../../../../hotel_management/frontend/types/public";

type RoomsPreviewProps = {
  onBook?: (details?: BookingDetails, initialRoomId?: string) => void;
};

function setPanelTilt(element: HTMLElement, event: PointerEvent<HTMLElement>) {
  if (event.pointerType !== "mouse") return;
  const bounds = element.getBoundingClientRect();
  const rotateX = ((event.clientY - bounds.top) / bounds.height - 0.5) * -3;
  const rotateY = ((event.clientX - bounds.left) / bounds.width - 0.5) * 4;
  element.style.setProperty("--panel-rotate-x", `${rotateX}deg`);
  element.style.setProperty("--panel-rotate-y", `${rotateY}deg`);
}

function RoomPanel({
  room,
  active,
  onSelect,
  onBook,
}: {
  room: PublicRoomType;
  active: boolean;
  onSelect: () => void;
  onBook?: RoomsPreviewProps["onBook"];
}) {
  const safeImages = useMemo(
    () =>
      room.images.flatMap((image) => {
        const url = safePublicImageUrl(image.url);
        return url ? [{ ...image, url }] : [];
      }),
    [room.images],
  );
  const [activeImageIndex, setActiveImageIndex] = useState(0);
  const imageIds = safeImages.map((image) => image.id).join("|");
  const safeImageIndex = safeImages.length > 0 ? activeImageIndex % safeImages.length : 0;

  useEffect(() => {
    if (safeImages.length < 2 || window.matchMedia("(prefers-reduced-motion: reduce)").matches)
      return;
    const timer = window.setInterval(
      () => setActiveImageIndex((current) => (current + 1) % safeImages.length),
      6000,
    );
    return () => window.clearInterval(timer);
  }, [imageIds, safeImages.length]);

  return (
    <article
      className={`editorial-carousel-item group relative min-h-[15rem] overflow-hidden border border-gold/40 bg-ink md:min-h-[20rem] ${active ? "editorial-carousel-item-active md:col-span-6 md:row-span-2" : "md:col-span-6"}`}
      data-active={active}
      data-room-type={room.slug}
      data-home-reveal
      onPointerMove={(event) => setPanelTilt(event.currentTarget, event)}
      onPointerLeave={(event) => {
        event.currentTarget.style.setProperty("--panel-rotate-x", "0deg");
        event.currentTarget.style.setProperty("--panel-rotate-y", "0deg");
      }}
    >
      <button
        type="button"
        onClick={onSelect}
        aria-label={`Show ${room.name}`}
        aria-pressed={active}
        className="absolute inset-0 z-10 cursor-pointer"
      />
      {safeImages.length ? (
        safeImages.map((image, index) => (
          <img
            key={image.id}
            src={image.url}
            alt={image.altText}
            loading={active && index === safeImageIndex ? "eager" : "lazy"}
            fetchPriority={active && index === safeImageIndex ? "high" : "auto"}
            width="1200"
            height="800"
            aria-hidden={index !== safeImageIndex}
            className={`absolute inset-0 size-full object-cover object-center transition-[opacity,transform] duration-[1200ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${
              index === safeImageIndex ? "opacity-100" : "opacity-0"
            }`}
          />
        ))
      ) : (
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_75%_35%,rgba(207,140,85,0.18),transparent_34%),linear-gradient(120deg,#051838_0%,#051838_100%)]" />
      )}
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-ink/90 via-ink/15 to-transparent" />
      <div className="pointer-events-none absolute inset-x-6 bottom-6 z-20 md:inset-x-8 md:bottom-8">
        <p className="eyebrow text-gold">Up to {room.max_occupancy} guests</p>
        <h3
          className={`mt-2 font-display leading-none text-[var(--color-ivory)] ${
            active ? "text-5xl md:text-7xl" : "text-4xl"
          }`}
        >
          {room.name}
        </h3>
        <div
          className={`overflow-hidden transition-[max-height,opacity,transform] duration-700 ${
            active ? "mt-4 max-h-52 translate-y-0 opacity-100" : "max-h-0 translate-y-3 opacity-0"
          }`}
        >
          <p className="editorial-panel-copy max-w-xl text-sm leading-relaxed">
            {room.description}
          </p>
          <div className="mt-4 flex flex-wrap gap-x-4 gap-y-2 text-cream/80">
            {room.amenities.map((amenity) => (
              <span key={amenity.id} className="editorial-panel-copy eyebrow text-[0.62rem]">
                {amenity.name}
              </span>
            ))}
            {room.bed_configuration ? (
              <span className="editorial-panel-copy eyebrow text-[0.62rem]">
                {room.bed_configuration}
              </span>
            ) : null}
          </div>
          <div className="pointer-events-auto mt-5 flex flex-wrap items-center gap-4">
            <Link
              href={`/rooms#room-${room.slug}`}
              className="editorial-panel-button luxury-button-ghost px-4 py-2"
            >
              Room details
            </Link>
            {onBook ? (
              <button
                type="button"
                onClick={() => onBook(undefined, room.id)}
                className="luxury-button luxury-button-hover px-4 py-2"
              >
                Book this room
              </button>
            ) : null}
          </div>
        </div>
      </div>
    </article>
  );
}

export function RoomsPreview({ onBook }: RoomsPreviewProps) {
  const [rooms, setRooms] = useState<PublicRoomType[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const swipeStart = useRef<number | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void apiFetch("/hotel/public/rooms", { signal: controller.signal, silent: true })
      .then(async (response) => {
        const payload = (await response.json().catch(() => ({}))) as {
          detail?: string;
          error?: { message?: string };
          rooms?: PublicRoomType[];
        };
        if (!response.ok) {
          throw new Error(
            payload.detail ?? payload.error?.message ?? "Room types could not be loaded.",
          );
        }
        setRooms(payload.rooms ?? []);
      })
      .catch((reason: unknown) => {
        if (controller.signal.aborted) return;
        setError(reason instanceof Error ? reason.message : "Room types could not be loaded.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, []);

  const orderedRooms = useMemo(() => {
    if (!rooms.length) return [];
    const activeRoom = rooms[activeIndex] ?? rooms[0];
    return activeRoom ? [activeRoom, ...rooms.filter((_, index) => index !== activeIndex)] : [];
  }, [activeIndex, rooms]);

  const changeBy = (direction: number) => {
    if (!rooms.length) return;
    setActiveIndex((current) => (current + direction + rooms.length) % rooms.length);
  };

  return (
    <section id="stay" className="bg-[var(--color-surface-blue-soft)] px-6 py-24 lg:px-12 lg:py-32">
      <div className="mx-auto max-w-[1400px]">
        <h2
          className="max-w-4xl font-display text-[clamp(2.8rem,7vw,6rem)] leading-[0.86] tracking-[-0.02em] text-cream"
          data-home-reveal
        >
          Rooms <span className="italic text-gold">&amp; suites</span>
        </h2>
        <p className="mt-7 max-w-lg text-sm leading-relaxed text-muted-foreground" data-home-reveal>
          Browse active room types and their current facilities.
        </p>
        {loading ? (
          <p
            role="status"
            className="mt-12 rounded-lg border border-gold/40 p-6 text-sm text-cream"
          >
            Loading available room types...
          </p>
        ) : error ? (
          <p
            role="alert"
            className="mt-12 rounded-lg border border-red-700/35 bg-red-50/75 p-6 text-sm text-red-900"
          >
            {error}{" "}
            <Link href="/rooms#rooms" className="font-semibold underline underline-offset-4">
              View Rooms
            </Link>
          </p>
        ) : rooms.length === 0 ? (
          <p className="mt-12 rounded-lg border border-gold/40 p-6 text-sm text-cream">
            No public room types are currently available.
          </p>
        ) : (
          <>
            <div
              role="region"
              aria-roledescription="carousel"
              className="editorial-carousel editorial-carousel-rooms mt-12 grid gap-3 md:auto-rows-[minmax(12rem,1fr)] md:grid-cols-12 md:gap-4"
              onPointerDown={(event) => {
                if (event.pointerType === "touch") swipeStart.current = event.clientX;
              }}
              onPointerUp={(event) => {
                if (swipeStart.current === null) return;
                const distance = event.clientX - swipeStart.current;
                swipeStart.current = null;
                if (Math.abs(distance) > 40) changeBy(distance < 0 ? 1 : -1);
              }}
              onKeyDown={(event) => {
                if (event.key === "ArrowRight") changeBy(1);
                if (event.key === "ArrowLeft") changeBy(-1);
              }}
              tabIndex={0}
              aria-label="Room showcase"
            >
              {orderedRooms.map((room) => (
                <RoomPanel
                  key={room.id}
                  room={room}
                  active={room.id === rooms[activeIndex]?.id}
                  onSelect={() => setActiveIndex(rooms.findIndex((item) => item.id === room.id))}
                  {...(onBook ? { onBook } : {})}
                />
              ))}
            </div>
            <div className="mt-6 flex items-center justify-between border-t border-gold/40 pt-4">
              <p className="eyebrow">
                {String(activeIndex + 1).padStart(2, "0")} / {String(rooms.length).padStart(2, "0")}{" "}
                · {rooms[activeIndex]?.max_occupancy} guests
              </p>
              <div role="group" className="flex gap-1" aria-label="Room selection">
                {rooms.map((room, index) => (
                  <button
                    key={room.id}
                    type="button"
                    onClick={() => setActiveIndex(index)}
                    onFocus={() => setActiveIndex(index)}
                    aria-label={`Select ${room.name}`}
                    aria-pressed={activeIndex === index}
                    className="flex size-6 items-center justify-center rounded-full"
                  >
                    <span
                      aria-hidden="true"
                      className={`size-2 rounded-full border border-gold transition-colors ${
                        activeIndex === index ? "bg-gold" : "bg-transparent"
                      }`}
                    />
                  </button>
                ))}
              </div>
            </div>
          </>
        )}
      </div>
    </section>
  );
}
