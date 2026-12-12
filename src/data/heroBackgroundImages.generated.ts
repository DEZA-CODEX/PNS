import type { StaticImageData } from "next/image";
import heroImage0 from "@/assets/hero-bg/Screenshot 2026-10-15 184715.png";
import heroImage1 from "@/assets/hero-bg/compressed_image.jpeg";
import heroImage2 from "@/assets/hero-bg/hero-hotel.jpg";
import heroImage3 from "@/assets/hero-bg/image.webp";

export const heroBackgroundImages: StaticImageData[] = [
  heroImage0,
  heroImage1,
  heroImage2,
  heroImage3,
];
export const heroBackgroundImagesByName: Record<string, StaticImageData> = {
  "Screenshot 2026-10-15 184715.png": heroImage0,
  "compressed_image.jpeg": heroImage1,
  "hero-hotel.jpg": heroImage2,
  "image.webp": heroImage3,
};
