export type PublicRoomRatePlan = {
  id: string;
  name: string;
  bookingPolicy: string;
  mealPlan: string;
  basePrice: number | string;
  currency: string;
  taxPercent: number | string;
  checkInTime?: string;
  checkOutTime?: string;
  validFrom?: string | null;
  validTo?: string | null;
};

export type PublicRoomType = {
  id: string;
  name: string;
  slug: string;
  description: string;
  max_adults: number;
  max_children: number;
  max_occupancy: number;
  bed_configuration: string;
  room_size_sqm: number | null;
  amenities: Array<{ id: string; name: string; description: string }>;
  specifications: Array<{ name: string; value: unknown; valueType: string }>;
  images: Array<{ id: string; url: string; altText: string; isPrimary: boolean }>;
  rate_plans: PublicRoomRatePlan[];
};
