"use client";

import { ArrowUpRight, Check, MapPin, Phone } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import type { BookingDetails } from "@/home/components/Booking/BookingWidget";
import { Navbar } from "@/components/Navbar";
import { pauseSmoothScroll, resumeSmoothScroll } from "@/components/SmoothScroll";
import { HOTEL_CONTACT } from "@/data/contact";
import { Footer } from "@/sections/Footer";
import { apiFetch } from "@/lib/api-client";
import { safePublicImageUrl } from "@/lib/utils";
import { RoomReservationPanel } from "./RoomReservationPanel";
import type { PublicRoomType } from "../types/public";

type DisplayRoom = {
  id: string;
  name: string;
  slug: string;
  category: string;
  description: string;
  amenities: string[];
  price: string;
  tax: string;
  detailsUrl: string;
  image: string;
};

const legacyRoomCopy: Record<
  string,
  { category: string; description: string; amenities: string[] }
> = {
  vajra: {
    category: "Premium Rooms",
    description:
      "Our Vajra Premium Rooms are designed to provide a serene and sophisticated environment for our guests.",
    amenities: [
      "Centralized air conditioning",
      "32” LED TV",
      "Mini fridge",
      "In-room dining service",
    ],
  },
  garuda: {
    category: "Luxury Rooms",
    description:
      "Our Garuda Luxury Rooms offer a blend of opulence and comfort, perfect for guests seeking a more spacious and luxurious experience.",
    amenities: [
      "Centralized air conditioning",
      "32” LED TV",
      "24-hour hot water shower",
      "Electronic safety locker",
    ],
  },
  arohana: {
    category: "Balcony Rooms",
    description:
      "The Arohana Balcony Rooms are designed for guests who appreciate the beauty of nature and desire a tranquil retreat.",
    amenities: [
      "Centralized air conditioning",
      "32” LED TV",
      "Office desk and chair",
      "High-speed Wi-Fi",
    ],
  },
  madhurya: {
    category: "Junior Suite",
    description:
      "Our Madhurya Junior Suites are perfect for guests seeking a more spacious and luxurious accommodation.",
    amenities: [
      "Office desk and chair",
      "Bath kit and self-care kit",
      "In-room dining service",
      "Electronic safety locker",
    ],
  },
  maayukha: {
    category: "Suite Rooms",
    description:
      "The Maayukha Suite Rooms are the epitome of luxury and sophistication. These expansive suites are designed to provide the ultimate in comfort and style, with a range of premium amenities and personalized services.",
    amenities: [
      "Electronic safety locker",
      "Office desk and chair",
      "Centralized air conditioning",
      "43” LED TV",
    ],
  },
};

function RoomStage({ rooms, activeIndex }: { rooms: DisplayRoom[]; activeIndex: number }) {
  const [failedImages, setFailedImages] = useState<string[]>([]);
  const safeIndex = rooms.length > 0 ? Math.min(activeIndex, rooms.length - 1) : 0;
  const room = rooms[safeIndex];
  const imageSrc = safePublicImageUrl(room?.image);

  return (
    <div className="room-stage-spatial relative h-[min(75vw,42rem)] min-h-[22rem] w-full [perspective:1200px] lg:sticky lg:top-28">
      <div className="room-stage-oval absolute inset-0 overflow-hidden rounded-full bg-[#051838]">
        {room && imageSrc && !failedImages.includes(imageSrc) ? (
          <img
            key={imageSrc}
            src={imageSrc}
            alt={`${room.name} at Hotel PNS Nakshatra`}
            width="1200"
            height="900"
            loading="eager"
            fetchPriority="high"
            onError={() => {
              setFailedImages((current) =>
                current.includes(imageSrc) ? current : [...current, imageSrc],
              );
            }}
            className="absolute inset-0 size-full transition-[opacity,transform] duration-1000 ease-out"
            style={{ objectFit: "cover", objectPosition: "center" }}
          />
        ) : (
          <div className="absolute inset-0 flex items-center justify-center bg-[radial-gradient(circle_at_75%_35%,rgba(207,140,85,0.18),transparent_34%),linear-gradient(120deg,#051838_0%,#051838_100%)] px-8 text-center text-sm text-cream/75">
            {process.env.NODE_ENV === "development"
              ? `No public image is configured for ${room?.name ?? "this room"}.`
              : null}
          </div>
        )}
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-ink/60 via-transparent to-transparent" />
      </div>
      <div className="pointer-events-none absolute inset-0 rounded-full border border-gold/50 opacity-75" />
      <div className="pointer-events-none absolute inset-x-[20%] bottom-[21%] z-10 flex justify-between border-t border-gold/50 pt-3 text-[0.65rem] uppercase tracking-[0.2em] text-cream/80">
        <span>{room?.name ?? "Hotel rooms"}</span>
        <span>
          {String(rooms.length > 0 ? safeIndex + 1 : 0).padStart(2, "0")} /{" "}
          {String(rooms.length).padStart(2, "0")}
        </span>
      </div>
    </div>
  );
}

export function Rooms() {
  const [activeIndex, setActiveIndex] = useState(0);
  const [booking, setBooking] = useState(false);
  const [selectedRoomId, setSelectedRoomId] = useState<string | undefined>();
  const [managedRooms, setManagedRooms] = useState<PublicRoomType[]>([]);
  const [roomsLoading, setRoomsLoading] = useState(true);
  const [roomsError, setRoomsError] = useState<string | null>(null);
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
  const showcase = useRef<HTMLDivElement>(null);
  const displayRooms: DisplayRoom[] = managedRooms.map((room) => {
    const rate = room.rate_plans[0];
    const legacyCopy = legacyRoomCopy[room.slug];
    return {
      id: room.id,
      name: room.name,
      slug: room.slug,
      category: legacyCopy?.category ?? "Room",
      description:
        room.description || legacyCopy?.description || "Hotel accommodation at PNS Nakshatra.",
      amenities: room.amenities.length
        ? room.amenities.map((amenity) => amenity.name)
        : (legacyCopy?.amenities ?? []),
      price: rate
        ? new Intl.NumberFormat("en-IN", {
            style: "currency",
            currency: rate.currency,
            maximumFractionDigits: 0,
          }).format(Number(rate.basePrice))
        : "Contact us",
      tax: rate ? `${rate.taxPercent}% tax` : "Rate on request",
      detailsUrl: "#room-comparison",
      image: room.images.find((image) => image.isPrimary)?.url ?? room.images[0]?.url ?? "",
    };
  });
  const roomFeatures = Array.from(
    new Set([
      ...managedRooms.flatMap((room) => room.amenities.map((amenity) => amenity.name)),
      ...managedRooms.flatMap((room) =>
        room.specifications.map((specification) => specification.name),
      ),
      ...managedRooms.map((room) => "Bed configuration"),
      ...managedRooms.map((room) => "Room size"),
    ]),
  );
  const openBooking = (details?: BookingDetails, roomId?: string) => {
    if (details && Array.isArray(details.roomTypes)) setBookingDetails(details);
    setSelectedRoomId(typeof roomId === "string" ? roomId : undefined);
    setBooking(true);
  };

  useEffect(() => {
    if (!booking) return;
    pauseSmoothScroll();
    return () => resumeSmoothScroll();
  }, [booking]);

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
            payload.detail ??
              payload.error?.message ??
              "Room availability is temporarily unavailable.",
          );
        }
        setManagedRooms(payload.rooms ?? []);
      })
      .catch((reason: unknown) => {
        if (controller.signal.aborted) return;
        setRoomsError(reason instanceof Error ? reason.message : "Rooms could not be loaded.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setRoomsLoading(false);
      });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const element = showcase.current;
    if (!element || managedRooms.length === 0) return;
    let rafId = 0;
    const updateActive = () => {
      rafId = 0;
      const cards = [...element.querySelectorAll<HTMLElement>("[data-room-index]")];
      if (cards.length === 0) return;
      const midpoint = window.innerHeight * 0.48;
      let nearest = 0;
      let nearestDistance = Number.POSITIVE_INFINITY;
      cards.forEach((card, index) => {
        const distance = Math.abs(card.getBoundingClientRect().top - midpoint);
        if (distance < nearestDistance) {
          nearest = index;
          nearestDistance = distance;
        }
      });
      setActiveIndex((current) => (current === nearest ? current : nearest));
    };
    const onScroll = () => {
      if (!rafId) rafId = window.requestAnimationFrame(updateActive);
    };
    updateActive();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [managedRooms.length]);

  return (
    <div className="readable-content bg-background">
      <Navbar onBook={() => openBooking()} />
      <main>
        <section className="dark-surface relative isolate min-h-screen overflow-hidden pb-10 pt-36 lg:pt-44">
          <div className="absolute inset-0 -z-10 bg-[radial-gradient(circle_at_75%_35%,rgba(207,140,85,0.18),transparent_34%),linear-gradient(120deg,#051838_0%,#051838_58%,#051838_100%)]" />
          <div className="mx-auto grid max-w-[1440px] items-center gap-10 px-6 lg:grid-cols-[0.75fr_1.25fr] lg:px-12">
            <div
              data-pns-motion="hero"
              className="relative z-10 flex w-full flex-col items-start text-left"
            >
              <p className="eyebrow block w-full text-left text-gold">Our accommodations</p>
              <h1 className="mt-5 block w-full text-left font-display text-[clamp(4rem,10vw,10rem)] leading-[0.8] text-white">
                Stay
                <br />
                <span className="block text-left italic text-gold">with us.</span>
              </h1>
              <p className="mt-6 block w-full max-w-lg text-left italic text-gold">
                Spend your comfortable stay in the heart of beautiful Vellore.
              </p>
              <a
                href="#rooms"
                className="luxury-button luxury-button-hover mt-8 inline-flex px-6 py-3"
              >
                Explore rooms
              </a>
            </div>
            <div data-pns-motion="image" className="relative min-h-[22rem]">
              <RoomStage rooms={displayRooms} activeIndex={activeIndex} />
            </div>
          </div>
          <div className="relative z-10 mx-auto mt-8 max-w-[1240px] px-4 lg:px-10">
            <button
              type="button"
              onClick={() => openBooking()}
              className="luxury-button luxury-button-hover px-6 py-4"
            >
              Choose dates and check availability
            </button>
          </div>
        </section>

        <section className="mx-auto max-w-[1400px] px-6 py-28 lg:px-12 lg:py-40">
          <p className="eyebrow text-gold">Welcome to PNS Nakshatra</p>
          <h2
            data-pns-motion="heading"
            className="mt-5 max-w-none font-display text-[clamp(1.6rem,7vw,6.5rem)] leading-[0.86] text-ink"
          >
            <span className="whitespace-nowrap">Luxury rooms designed</span>{" "}
            <span className="italic text-gold">around your stay.</span>
          </h2>
          <p className="mt-8 max-w-2xl text-justify text-base leading-relaxed text-muted-foreground">
            At Hotel PNS Nakshatra, we take pride in offering a diverse range of luxurious rooms in
            Vellore, thoughtfully designed to meet the needs of every traveler.
          </p>
          <p className="mt-3 max-w-2xl text-justify text-sm leading-relaxed text-muted-foreground">
            From thoughtfully designed premium rooms to expansive suites, each accommodation
            combines comfort, convenience and contemporary elegance.
          </p>
        </section>

        <section id="rooms" className="dark-surface bg-ink px-6 py-24 lg:px-12 lg:py-32">
          <div className="mx-auto max-w-[1400px]">
            <div className="mb-10 max-w-xl">
              <p className="italic text-white">The room collection</p>
              <h2
                data-pns-motion="heading"
                className="mt-4 font-display text-5xl text-white lg:text-7xl"
              >
                Find your <span className="italic text-white">space.</span>
              </h2>
            </div>
            <div ref={showcase} className="grid gap-8 lg:grid-cols-[0.88fr_1.12fr] lg:gap-16">
              <RoomStage rooms={displayRooms} activeIndex={activeIndex} />
              <div>
                {roomsLoading ? (
                  <p className="py-16 text-sm text-white/70" role="status">
                    Loading rooms...
                  </p>
                ) : roomsError ? (
                  <p className="py-16 text-sm text-red-200" role="alert">
                    {roomsError}
                  </p>
                ) : managedRooms.length === 0 ? (
                  <p className="py-16 text-sm text-white/70">
                    No public rooms are currently available.
                  </p>
                ) : (
                  displayRooms.map((room, index) => (
                    <article
                      id={`room-${room.slug}`}
                      key={room.id}
                      className="flex min-h-[31rem] flex-col justify-center border-t border-gold/40 py-16 text-[var(--color-ivory)] lg:min-h-[42rem] lg:py-24"
                      data-room-index={index}
                      data-pns-motion="card"
                    >
                      <p className="eyebrow text-gold">
                        {String(index + 1).padStart(2, "0")} /{" "}
                        {String(displayRooms.length).padStart(2, "0")} · {room.category}
                      </p>
                      <h3 className="mt-4 font-display text-[clamp(3.2rem,7vw,7rem)] leading-[0.86] text-[var(--color-ivory)]">
                        {room.name}
                      </h3>
                      <p className="mt-7 max-w-lg text-base leading-relaxed text-[var(--color-ivory)]/80">
                        {room.description}
                      </p>
                      {room.amenities.length ? (
                        <ul className="mt-8 grid max-w-lg gap-x-8 gap-y-3 border-y border-gold/30 py-5 text-sm text-[var(--color-ivory)]/85 sm:grid-cols-2">
                          {room.amenities.map((amenity) => (
                            <li key={amenity} className="flex gap-2">
                              <Check className="mt-1 size-3.5 shrink-0 text-gold" />
                              {amenity}
                            </li>
                          ))}
                        </ul>
                      ) : null}
                      <div className="mt-7 flex flex-wrap items-end justify-between gap-5">
                        <div>
                          <p className="eyebrow text-[var(--color-ivory)]/85">
                            From {room.price} / night
                          </p>
                          <p className="mt-1 text-xs text-[var(--color-ivory)]/70">{room.tax}</p>
                        </div>
                        <div className="flex flex-wrap gap-4">
                          <a href={room.detailsUrl} className="luxury-button-ghost px-5 py-3">
                            Room details <ArrowUpRight className="ml-2 inline size-4" />
                          </a>
                          <button
                            type="button"
                            onClick={() => openBooking(undefined, room.id)}
                            className="luxury-button luxury-button-hover px-5 py-3"
                          >
                            Book this room
                          </button>
                        </div>
                      </div>
                    </article>
                  ))
                )}
              </div>
            </div>
          </div>
        </section>

        <section
          id="room-comparison"
          className="mx-auto max-w-[1400px] px-6 py-24 lg:px-12 lg:py-36"
        >
          <p className="eyebrow text-gold">Find your perfect stay</p>
          <h2
            data-pns-motion="heading"
            className="mt-4 max-w-3xl font-display text-5xl leading-none text-ink lg:text-7xl"
          >
            A considered <span className="italic text-gold">comparison.</span>
          </h2>
          <div data-pns-motion="copy" className="mt-12 overflow-x-auto border-y border-border">
            <table className="w-full min-w-[760px] text-left text-sm">
              <thead>
                <tr className="border-b border-border text-ink">
                  <th className="py-5 pr-6 font-normal">Comfort detail</th>
                  {managedRooms.map((room) => (
                    <th key={room.id} className="px-4 py-5 font-display text-xl font-normal">
                      {room.name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {roomFeatures.map((amenity) => (
                  <tr key={amenity} className="border-b border-border/70">
                    <th className="py-4 pr-6 font-normal text-muted-foreground">{amenity}</th>
                    {managedRooms.map((room) => (
                      <td key={room.id} className="px-4 py-4 text-center">
                        {amenity === "Bed configuration"
                          ? room.bed_configuration || "—"
                          : amenity === "Room size"
                            ? room.room_size_sqm
                              ? `${room.room_size_sqm} sqm`
                              : "—"
                            : room.amenities.some((item) => item.name === amenity)
                              ? "Included"
                              : (() => {
                                  const spec = room.specifications.find(
                                    (item) => item.name === amenity,
                                  );
                                  if (!spec) return "—";
                                  return typeof spec.value === "boolean"
                                    ? spec.value
                                      ? "Yes"
                                      : "No"
                                    : typeof spec.value === "object" && spec.value !== null
                                      ? JSON.stringify(spec.value)
                                      : String(spec.value);
                                })()}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="dark-surface bg-ink px-6 py-28 lg:px-12 lg:py-40">
          <div className="mx-auto max-w-[1100px] text-center">
            <p className="eyebrow text-white">Your stay, your space</p>
            <h2
              data-pns-motion="heading"
              className="mt-5 font-display text-[clamp(3rem,8vw,8rem)] leading-[0.84] text-white"
            >
              Choose how you <span className="italic text-white">stay.</span>
            </h2>
            <p className="mx-auto mt-7 max-w-xl text-base leading-relaxed text-white">
              Choose the accommodation that fits your journey and experience comfort, convenience
              and refined comfort at Hotel PNS Nakshatra.
            </p>
            <div className="mt-9 flex flex-wrap justify-center gap-4">
              <button
                type="button"
                onClick={() => openBooking()}
                className="luxury-button luxury-button-hover px-6 py-4"
              >
                Check availability
              </button>
              <button
                type="button"
                onClick={() => openBooking()}
                className="luxury-button-ghost px-6 py-4"
              >
                Reserve now
              </button>
            </div>
          </div>
        </section>

        <section className="mx-auto grid max-w-[1400px] gap-10 px-6 py-24 lg:grid-cols-[0.8fr_1.2fr] lg:px-12 lg:py-32">
          <div>
            <p className="eyebrow text-gold">Get in touch</p>
            <h2
              data-pns-motion="heading"
              className="mt-4 font-display text-6xl leading-none text-ink"
            >
              Meet us
              <br />
              <span className="italic text-gold">in Vellore.</span>
            </h2>
            <a
              href={HOTEL_CONTACT.mapsShareUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="text-link mt-8"
            >
              Get directions <ArrowUpRight className="ml-2 size-4" />
            </a>
          </div>
          <div
            data-pns-motion="copy"
            className="grid gap-7 text-sm text-muted-foreground sm:grid-cols-2"
          >
            <div>
              <p className="eyebrow text-ink">{HOTEL_CONTACT.name}</p>
              <p className="mt-3 leading-relaxed">
                Hotel PNS Nakshatra is a symbol of elegance and sophistication, a contemporary
                3-star luxury hotel situated in the vibrant city of Vellore.
              </p>
              <p className="mt-4 leading-relaxed">
                No. 171, Arcot Main Road,
                <br />
                Rangapuram,
                <br />
                Vellore - 632009,
                <br />
                Tamil Nadu, India.
              </p>
            </div>
            <div className="space-y-3">
              <p className="eyebrow text-ink">Reservations</p>
              <div className="flex items-center gap-2">
                <Phone className="size-4 shrink-0 text-gold" aria-hidden="true" />
                <span>
                  <a href={HOTEL_CONTACT.landlinePrimaryHref} className="hover:text-gold">
                    {HOTEL_CONTACT.landlinePrimary}
                  </a>{" "}
                  /{" "}
                  <a href={HOTEL_CONTACT.landlineSecondaryHref} className="hover:text-gold">
                    {HOTEL_CONTACT.landlineSecondary}
                  </a>
                </span>
              </div>
              <a
                href={HOTEL_CONTACT.reservationsPhoneHref}
                className="flex items-center gap-2 hover:text-gold"
              >
                <Phone className="size-4 text-gold" aria-hidden="true" />
                {HOTEL_CONTACT.reservationsPhone}
              </a>
              <a href={HOTEL_CONTACT.emailHref} className="block break-all hover:text-gold">
                {HOTEL_CONTACT.email}
              </a>
              <p className="pt-3 leading-relaxed">
                {HOTEL_CONTACT.restaurants.clinq.name} - Bar:{" "}
                <a href={HOTEL_CONTACT.restaurants.clinq.phoneHref} className="hover:text-gold">
                  {HOTEL_CONTACT.restaurants.clinq.phone}
                </a>
                <br />
                {HOTEL_CONTACT.restaurants.vrindavan.name} Veg Restaurant:{" "}
                <a href={HOTEL_CONTACT.restaurants.vrindavan.phoneHref} className="hover:text-gold">
                  {HOTEL_CONTACT.restaurants.vrindavan.phone}
                </a>
                <br />
                {HOTEL_CONTACT.restaurants.cloud9.name} - Rooftop Restaurant:{" "}
                <a href={HOTEL_CONTACT.restaurants.cloud9.phoneHref} className="hover:text-gold">
                  {HOTEL_CONTACT.restaurants.cloud9.phone}
                </a>
              </p>
              <a
                href={HOTEL_CONTACT.mapsShareUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-2 pt-2 hover:text-gold"
              >
                <MapPin className="size-4 text-gold" aria-hidden="true" />
                Get directions
              </a>
            </div>
          </div>
        </section>
      </main>
      <Footer onBook={() => openBooking()} />
      {booking ? (
        <RoomReservationPanel
          key={selectedRoomId ?? "default-room"}
          open={booking}
          details={bookingDetails}
          rooms={managedRooms}
          initialRoomId={selectedRoomId}
          onClose={() => setBooking(false)}
        />
      ) : null}
    </div>
  );
}
