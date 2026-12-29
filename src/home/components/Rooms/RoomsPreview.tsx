"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import type { BookingDetails } from "@/home/components/Booking/BookingWidget";
import { apiFetch } from "@/lib/api-client";
import { safePublicImageUrl } from "@/lib/utils";
import type { PublicRoomType } from "../../../../hotel_management/frontend/types/public";

type RoomsPreviewProps = {
  onBook?: (details?: BookingDetails, initialRoomId?: string) => void;
};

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
  const image = safeImages.length ? safeImages[activeImageIndex % safeImages.length] : undefined;
  useEffect(() => {
    if (
      !active ||
      safeImages.length < 2 ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    )
      return;
    const timer = window.setInterval(
      () => setActiveImageIndex((current) => (current + 1) % safeImages.length),
      6000,
    );
    return () => window.clearInterval(timer);
  }, [active, safeImages.length]);

  return (
    <article
      className="group flex min-w-0 flex-col border border-navy/15 bg-[var(--color-ivory)] transition-[border-color,box-shadow] duration-300 hover:border-gold/70 hover:shadow-xl"
      data-room-type={room.slug}
      data-active={active}
      data-home-reveal
    >
      <button
        type="button"
        aria-label={`Show ${room.name}`}
        aria-pressed={active}
        onClick={onSelect}
        className="relative block aspect-[4/3] w-full overflow-hidden bg-[var(--color-navy)] text-[var(--color-ivory)]"
      >
        {image ? (
          <img
            key={image.id}
            src={image.url}
            alt={image.altText || room.name}
            loading="lazy"
            decoding="async"
            width={1200}
            height={900}
            className="size-full object-cover transition-transform duration-700 group-hover:scale-[1.04] motion-reduce:transform-none"
          />
        ) : (
          <span className="absolute inset-0 grid place-items-center text-sm">
            Room photo unavailable
          </span>
        )}
        <span className="absolute bottom-4 right-4 border border-gold/50 bg-[var(--color-navy)]/90 px-3 py-1.5 text-[0.68rem] uppercase tracking-wider text-[var(--color-ivory)]">
          Up to {room.max_occupancy} guests
        </span>
      </button>
      <div className="flex flex-1 flex-col px-5 pb-6 pt-5 sm:px-6">
        <h3 className="font-display text-[clamp(1.8rem,3vw,2.6rem)] leading-none text-[var(--color-navy)]">
          {room.name}
        </h3>
        <p className="mt-3 line-clamp-2 text-sm leading-relaxed text-muted-foreground">
          {room.description}
        </p>
        {room.bed_configuration ? (
          <p className="mt-3 text-xs font-semibold uppercase tracking-wider text-[var(--color-navy-soft)]">
            {room.bed_configuration}
          </p>
        ) : null}
        <div className="mt-4 flex flex-wrap gap-x-3 gap-y-2 text-[0.72rem] text-muted-foreground">
          {room.amenities.slice(0, 4).map((amenity) => (
            <span key={amenity.id}>{amenity.name}</span>
          ))}
        </div>
        <div className="mt-auto flex flex-wrap items-center justify-between gap-3 pt-5">
          <Link href={`/rooms#room-${room.slug}`} className="text-link">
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

  const changeBy = (direction: number) => {
    if (!rooms.length) return;
    setActiveIndex((current) => (current + direction + rooms.length) % rooms.length);
  };

  return (
    <section id="stay" className="bg-[var(--color-surface-blue-soft)] px-6 py-24 lg:px-12 lg:py-32">
      <div className="mx-auto max-w-[1400px]">
        <h2
          className="mx-auto max-w-4xl text-center font-display text-[clamp(2.6rem,5.7vw,5.4rem)] leading-[0.96] tracking-[-0.02em] text-cream"
          data-home-reveal
        >
          Rooms <span className="italic text-gold">&amp; suites</span>
        </h2>
        <p
          className="mx-auto mt-5 max-w-lg text-center text-sm leading-relaxed text-muted-foreground"
          data-home-reveal
        >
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
              className="mt-12 grid grid-cols-1 gap-6 sm:grid-cols-2 xl:grid-cols-3"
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
              {rooms.map((room) => (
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
