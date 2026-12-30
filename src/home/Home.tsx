"use client";

import { useCallback, useState } from "react";
import styles from "./HomeTheme.module.css";
import { Navbar } from "@/components/Navbar";
import { BookingPanel } from "@/components/BookingPanel";
import { ContactPanel } from "@/components/ContactPanel";
import { Footer } from "@/sections/Footer";
import { Hero } from "@/home/components/Hero/Hero";
import type { BookingDetails } from "@/home/components/Booking/BookingWidget";
import { AboutPreview } from "@/home/components/About/AboutPreview";
import { RoomsPreview } from "@/home/components/Rooms/RoomsPreview";
import { DiningPreview } from "@/home/components/Dining/DiningPreview";
import { Amenities } from "@/home/components/Amenities/Amenities";
import { Experience } from "@/home/components/Experience/Experience";
import { GalleryPreview } from "@/home/components/Gallery/GalleryPreview";
import { Testimonials } from "@/home/components/Testimonials/Testimonials";
import { LocationPreview } from "@/home/components/Location/LocationPreview";

export function Home({ contactOpen = false }: { contactOpen?: boolean }) {
  const [booking, setBooking] = useState(false);
  const [initialRoomId, setInitialRoomId] = useState<string | undefined>();
  const [contact, setContact] = useState(contactOpen);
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
  const openBooking = useCallback((details?: BookingDetails, roomId?: string) => {
    if (details && Array.isArray(details.roomTypes)) {
      setBookingDetails(details);
    }
    setInitialRoomId(roomId);
    setBooking(true);
  }, []);
  const handleBookClick = useCallback(() => {
    openBooking();
  }, [openBooking]);
  return (
    <>
      <div className={styles["header"]}>
        <Navbar onBook={handleBookClick} />
      </div>
      <main className="readable-content relative">
        <Hero onBook={openBooking} />
        <Amenities />
        <RoomsPreview onBook={openBooking} />
        <AboutPreview />
        <DiningPreview />
        <div className={styles["darkSection"]}>
          <Experience />
        </div>
        <GalleryPreview />
        <Testimonials />
        <LocationPreview />
      </main>
      <div className="readable-content">
        <Footer onBook={handleBookClick} />
      </div>
      <BookingPanel
        open={booking}
        details={bookingDetails}
        initialRoomId={initialRoomId}
        onClose={() => setBooking(false)}
      />
      <ContactPanel open={contact} onClose={() => setContact(false)} />
    </>
  );
}
