import heroHotel from "@/assets/hero-bg/hero-hotel.jpg";
import heroArchitecture from "@/assets/hero-bg/image.webp";
import eventsBanquet from "@/assets/events-banquet.jpg";
import roomPremier from "@/assets/room-premier.jpg";
import roomSuite from "@/assets/room-suite.jpg";
import diningVrindavan from "@/assets/dining-vrindavan.jpg";
import diningCloud9 from "@/assets/dining-cloud9.jpg";
import clinqLounge from "@/assets/clinq-lounge.jpg";
import type { DiningType, RoomType } from "@/types/roomImages";

export type GalleryCategory = "All" | "Rooms" | "Dining" | "Hotel" | "Events" | "Exterior";

export type GalleryImage = {
  id: string;
  src: string;
  title: string;
  subtitle?: string;
  category: Exclude<GalleryCategory, "All">;
  alt: string;
  roomType?: RoomType;
  diningType?: DiningType;
};

export const galleryImages: GalleryImage[] = [
  {
    id: "hotel",
    src: heroHotel.src,
    title: "The hotel at evening",
    subtitle: "Illuminated facade against Vellore's dusk skyline",
    category: "Exterior",
    alt: "Hotel PNS Nakshatra illuminated at evening",
  },
  {
    id: "hotel-architecture",
    src: heroArchitecture.src,
    title: "Architectural arrival",
    subtitle: "Contemporary luxury framed with calm symmetry",
    category: "Hotel",
    alt: "Hotel PNS Nakshatra exterior architecture and arrival portico",
  },
  {
    id: "events",
    src: eventsBanquet.src,
    title: "A place to gather",
    subtitle: "Grand banquet halls designed for timeless celebrations",
    category: "Events",
    alt: "Banquet hall at Hotel PNS Nakshatra",
  },
];

export const fallbackRoomGalleryImages: GalleryImage[] = [
  {
    id: "fallback-room-vajra",
    src: roomPremier.src,
    title: "Vajra room",
    subtitle: "Vajra premium accommodation at Hotel PNS Nakshatra",
    category: "Rooms",
    alt: "Vajra room at Hotel PNS Nakshatra",
    roomType: "vajra",
  },
  {
    id: "fallback-room-madhurya",
    src: roomSuite.src,
    title: "Madhurya suite",
    subtitle: "Madhurya suite accommodation at Hotel PNS Nakshatra",
    category: "Rooms",
    alt: "Madhurya suite at Hotel PNS Nakshatra",
    roomType: "madhurya",
  },
];

export const fallbackDiningGalleryImages: GalleryImage[] = [
  {
    id: "fallback-dining-vrindavan",
    src: diningVrindavan.src,
    title: "Vrindavan dining",
    subtitle: "Pure vegetarian fine dining at Hotel PNS Nakshatra",
    category: "Dining",
    alt: "Vrindavan dining at Hotel PNS Nakshatra",
    diningType: "vrindavan",
  },
  {
    id: "fallback-dining-cloud9",
    src: diningCloud9.src,
    title: "Cloud 9 dining",
    subtitle: "Rooftop multi-cuisine dining at Hotel PNS Nakshatra",
    category: "Dining",
    alt: "Cloud 9 rooftop dining at Hotel PNS Nakshatra",
    diningType: "cloud9",
  },
  {
    id: "fallback-dining-clinq",
    src: clinqLounge.src,
    title: "Clinq dining",
    subtitle: "Casual bar and lounge at Hotel PNS Nakshatra",
    category: "Dining",
    alt: "Clinq lounge at Hotel PNS Nakshatra",
    diningType: "clinq",
  },
];
