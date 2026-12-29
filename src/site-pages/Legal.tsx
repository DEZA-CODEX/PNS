"use client";

import { useState } from "react";
import Link from "next/link";
import { Navbar } from "@/components/Navbar";
import { BookingPanel } from "@/components/BookingPanel";
import { Footer } from "@/sections/Footer";
import { HOTEL_CONTACT } from "@/data/contact";

const defaultBookingDetails = {
  roomTypes: [],
  checkIn: "",
  checkOut: "",
  adults: 2,
  children: 0,
  rooms: 1,
  travelingForWork: false,
  travelingWithPets: false,
};

const legalContent = {
  "/privacy-policy": {
    title: "Privacy Policy",
    text: "Hotel PNS Nakshatra respects your privacy. Information shared through this website is used only to respond to enquiries, reservations and hotel requests.",
  },
  "/terms-and-conditions": {
    title: "Terms and Conditions",
    text: "Website content, availability and reservation details are subject to confirmation by Hotel PNS Nakshatra. Please contact our reservations team for current terms.",
  },
  "/refund-cancellation-policy": {
    title: "Refund & Cancellation Policy",
    text: "Cancellation and refund terms depend on the reservation channel and selected rate. Please contact the reservations team for the policy attached to your booking.",
  },
} as const;

export function Legal({ path }: { path: keyof typeof legalContent }) {
  const [bookingOpen, setBookingOpen] = useState(false);
  const content = legalContent[path];
  return (
    <>
      <Navbar onBook={() => setBookingOpen(true)} />
      <main className="readable-content min-h-[70vh] bg-background px-6 pb-24 pt-40 lg:px-12 lg:pt-52">
        <div className="mx-auto max-w-3xl">
          <p className="eyebrow text-gold">{HOTEL_CONTACT.name}</p>
          <h1
            data-pns-motion="hero"
            className="mt-5 font-display text-[clamp(3.5rem,8vw,7rem)] leading-[0.85] text-ink"
          >
            {content.title}
          </h1>
          <div className="gold-rule mt-8" />
          <p
            data-pns-motion="copy"
            className="mt-8 max-w-2xl text-base leading-relaxed text-muted-foreground"
          >
            {content.text}
          </p>
          <p className="mt-4 max-w-2xl text-sm text-muted-foreground">
            Questions? Reach our desk at{" "}
            <a href={HOTEL_CONTACT.emailHref} className="underline hover:text-gold">
              {HOTEL_CONTACT.email}
            </a>{" "}
            or{" "}
            <a href={HOTEL_CONTACT.reservationsPhoneHref} className="underline hover:text-gold">
              {HOTEL_CONTACT.reservationsPhone}
            </a>
            .
          </p>
          <Link href="/" className="text-link mt-10 inline-block">
            Return home
          </Link>
        </div>
      </main>
      <div className="readable-content">
        <Footer onBook={() => setBookingOpen(true)} />
      </div>
      <BookingPanel
        open={bookingOpen}
        details={defaultBookingDetails}
        onClose={() => setBookingOpen(false)}
      />
    </>
  );
}
