import { HOTEL_CONTACT } from "@/data/contact";
import type { DiningType } from "@/types/roomImages";

export type DiningMenuOverview = {
  id: string;
  label: string;
  title: string;
  hours: string;
  highlights: string[];
};

export type DiningExperience = {
  id: "vrindavan" | "cloud-9" | "clinq";
  diningType: DiningType;
  name: string;
  category: string;
  heading: string;
  description: string;
  features: string[];
  phone: string;
  phoneHref: string;
  menuLinks: DiningMenuOverview[];
  fallbackImages: string[];
  tone: "warm" | "rooftop" | "lounge";
};

export const diningExperiences: DiningExperience[] = [
  {
    id: "vrindavan",
    diningType: "vrindavan",
    name: "Vrindavan",
    category: "Pure Vegetarian Fine Dining",
    heading: "Vrindavan — Vegetarian Fine Dining in Vellore",
    description:
      "Vrindavan offers a signature vegetarian fine dining experience in an elegant and serene setting. The restaurant presents a wide variety of nutritious and flavorful vegetarian dishes prepared with carefully selected ingredients. Whether you are looking for a wholesome family meal, a business lunch or an intimate dinner, Vrindavan provides a refined dining environment within Hotel PNS Nakshatra.",
    features: [
      "A la carte menu for lunch and dinner",
      "Elegant and serene ambience",
      "Fresh and locally sourced ingredients",
      "Indian and international vegetarian cuisine",
      "Family gatherings, business lunches and intimate dinners",
    ],
    phone: HOTEL_CONTACT.restaurants.vrindavan.phone,
    phoneHref: HOTEL_CONTACT.restaurants.vrindavan.phoneHref,
    menuLinks: [
      {
        id: "vrindavan-menu",
        label: "View menu overview",
        title: "Vrindavan Vegetarian Menu Highlights",
        hours: "Lunch & Dinner · Pure Vegetarian A la Carte",
        highlights: [
          "Traditional South Indian tiffins, dosas & filter coffee",
          "Wholesome North & South Indian vegetarian thalis",
          "Freshly prepared tandoor breads, paneer & dal signatures",
          "Indo-Chinese & continental vegetarian mains",
          "House-made Indian sweets, fresh juices & desserts",
        ],
      },
    ],
    fallbackImages: [
      "/asset-images/dining/vrindavan/Screenshot%202026-10-15%20183710.webp",
      "/asset-images/dining/vrindavan/Screenshot%202026-10-15%20183721.webp",
      "/asset-images/dining/vrindavan/Screenshot%202026-10-15%20183740.webp",
    ],
    tone: "warm",
  },
  {
    id: "cloud-9",
    diningType: "cloud9",
    name: "Cloud 9",
    category: "Rooftop Multi-Cuisine Restaurant",
    heading: "Cloud 9 — Rooftop Dining Above Vellore",
    description:
      "Cloud 9 is our rooftop dining destination, offering panoramic views of the surrounding landscape and a distinctive dining experience beneath the open sky. The menu brings together multi-cuisine favourites, from traditional Indian dishes to international selections, creating a relaxed setting for breakfast, lunch, dinner and special occasions.",
    features: [
      "Buffet and a la carte options",
      "Breakfast, lunch and dinner",
      "Spectacular rooftop views",
      "Multi-cuisine menu with Indian, Chinese and Continental cuisine",
      "Family outings, romantic dinners and special celebrations",
    ],
    phone: HOTEL_CONTACT.restaurants.cloud9.phone,
    phoneHref: HOTEL_CONTACT.restaurants.cloud9.phoneHref,
    menuLinks: [
      {
        id: "cloud-9-menu",
        label: "View menu overview",
        title: "Cloud 9 Rooftop Menu Highlights",
        hours: "Breakfast, Lunch & Dinner · Buffet & A la Carte",
        highlights: [
          "Char-grilled tandoor & live rooftop grill selections",
          "Regional South Indian & classic North Indian curries",
          "Wok-tossed Asian noodles, rice & starters",
          "Continental grills, pastas & gourmet platters",
          "Mocktails, sundowners & chef's seasonal desserts",
        ],
      },
    ],
    fallbackImages: [
      "/asset-images/dining/cloud9/Screenshot%202026-10-15%20184825.webp",
      "/asset-images/dining/cloud9/Screenshot%202026-10-15%20184841.webp",
      "/asset-images/dining/cloud9/Screenshot%202026-10-15%20184906.webp",
    ],
    tone: "rooftop",
  },
  {
    id: "clinq",
    diningType: "clinq",
    name: "Clinq",
    category: "Lounge & Bar",
    heading: "Clinq — Unwind Into the Evening",
    description:
      "Clinq is a stylish lounge and bar designed for guests who want to unwind in a relaxed, sophisticated atmosphere. With a comfortable lounge setting, a wide selection of beverages and a menu of light bites and snacks, Clinq is suited to casual meetings, social gatherings and leisurely evenings.",
    features: [
      "Open daily from 11:00 AM to 12:00 midnight",
      "Cocktails, mocktails, wines and beers",
      "Casual and inviting lounge atmosphere",
      "Light bites and snacks",
      "Social gatherings, casual meetings and relaxed evenings",
    ],
    phone: HOTEL_CONTACT.restaurants.clinq.phone,
    phoneHref: HOTEL_CONTACT.restaurants.clinq.phoneHref,
    menuLinks: [
      {
        id: "clinq-beverage-menu",
        label: "Beverage menu overview",
        title: "Clinq Beverage Menu Highlights",
        hours: "Daily · 11:00 AM to 12:00 Midnight",
        highlights: [
          "Signature craft cocktails & classic spirits",
          "Curated selection of domestic & imported wines",
          "Chilled draught & bottled beers",
          "Zero-proof botanical mocktails & fresh coolers",
          "Artisanal mixers, soft beverages & coffee",
        ],
      },
      {
        id: "clinq-bar-menu",
        label: "Bar bites overview",
        title: "Clinq Bar Bites & Small Plates",
        hours: "Daily · 11:00 AM to 12:00 Midnight",
        highlights: [
          "Spiced South Indian & tandoor bar skewers",
          "Crispy lounge platters for sharing",
          "Chef's seasoned peanuts, fries & dips",
          "Asian chilli starters & sliders",
          "Hearty late-evening comfort bowls",
        ],
      },
    ],
    fallbackImages: [
      "/asset-images/dining/clinq/Screenshot%202026-10-15%20183436.webp",
      "/asset-images/dining/clinq/Screenshot%202026-10-15%20183457.webp",
      "/asset-images/dining/clinq/Screenshot%202026-10-15%20183541.webp",
    ],
    tone: "lounge",
  },
];
