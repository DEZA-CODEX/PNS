import type { StaticImageData } from "next/image";
import heroContainerImages from "@/data/heroContainerImages.generated";
import {
  heroBackgroundImages,
  heroBackgroundImagesByName,
} from "@/data/heroBackgroundImages.generated";

const emptyHeroImage: StaticImageData = {
  src: "data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=",
  width: 1,
  height: 1,
};

export const heroImageManifest: {
  hero_background: StaticImageData[];
  hero_container: StaticImageData[];
} = {
  hero_background: heroBackgroundImages,
  hero_container: heroContainerImages,
};

export const heroHotelImage =
  heroBackgroundImagesByName["hero-hotel.jpg"] ?? heroBackgroundImages[0] ?? emptyHeroImage;
