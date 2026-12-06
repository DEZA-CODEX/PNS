import type { StaticImageData } from "next/image";
import heroHotel from "@/assets/hero-bg/hero-hotel.jpg";
import heroBgImage from "@/assets/hero-bg/image.webp";
import heroBgScreenshot from "@/assets/hero-bg/Screenshot 2026-10-15 184715.png";
import heroCard1 from "@/assets/hero-container-img/Screenshot 2026-10-15 185103.webp";
import heroCard2 from "@/assets/hero-container-img/Screenshot 2026-10-15 185155.webp";
import heroCard3 from "@/assets/hero-container-img/Screenshot 2026-10-15 185245.webp";
import heroCard4 from "@/assets/hero-container-img/Screenshot 2026-10-15 185305.webp";
import heroCard5 from "@/assets/hero-container-img/Screenshot 2026-10-15 185401.webp";

export const heroImageManifest: {
  hero_background: StaticImageData[];
  hero_container: StaticImageData[];
} = {
  hero_background: [heroHotel, heroBgImage, heroBgScreenshot],
  hero_container: [heroCard1, heroCard2, heroCard3, heroCard4, heroCard5],
};

export const heroHotelImage = heroHotel;
