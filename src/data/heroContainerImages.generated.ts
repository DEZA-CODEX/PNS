import type { StaticImageData } from "next/image";
import heroImage0 from "@/assets/hero-container-img/DSC02845.webp";
import heroImage1 from "@/assets/hero-container-img/DSC02967.webp";
import heroImage2 from "@/assets/hero-container-img/DSC02972.webp";
import heroImage3 from "@/assets/hero-container-img/DSC02978.webp";

export const heroContainerImages: StaticImageData[] = [
  heroImage0,
  heroImage1,
  heroImage2,
  heroImage3,
];
export const heroContainerImagesByName: Record<string, StaticImageData> = {
  "DSC02845.webp": heroImage0,
  "DSC02967.webp": heroImage1,
  "DSC02972.webp": heroImage2,
  "DSC02978.webp": heroImage3,
};

export default heroContainerImages;
