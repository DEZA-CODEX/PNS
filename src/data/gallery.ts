import heroHotel from "@/assets/hero-bg/hero-hotel.jpg";
import heroArchitecture from "@/assets/hero-bg/image.webp";
import eventsBanquet from "@/assets/events-banquet.jpg";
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
