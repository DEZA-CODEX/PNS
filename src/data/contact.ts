export const HOTEL_CONTACT = {
  name: "Hotel PNS Nakshatra",
  shortName: "PNS Nakshatra",
  streetAddress: "No. 171, Arcot Main Road, Rangapuram",
  city: "Vellore",
  region: "Tamil Nadu",
  postalCode: "632009",
  country: "India",
  countryCode: "IN",
  fullAddress: "No. 171, Arcot Main Road, Rangapuram, Vellore - 632009, Tamil Nadu, India",
  shortAddress: "No. 171, Arcot Main Road, Rangapuram, Vellore 632009",
  reservationsPhone: "+91 75984 98603",
  reservationsPhoneHref: "tel:+917598498603",
  whatsappNumber: "917598498603",
  whatsappHref: "https://wa.me/917598498603",
  landlinePrimary: "0416 2266111",
  landlinePrimaryHref: "tel:+914162266111",
  landlineSecondary: "0416 2266222",
  landlineSecondaryHref: "tel:+914162266222",
  email: "fo@hotelpnsnakshatra.com",
  emailHref: "mailto:fo@hotelpnsnakshatra.com",
  mapsShareUrl: "https://maps.app.goo.gl/MhVVYxgfvEiwWW6d8",
  mapsEmbedUrl:
    "https://www.google.com/maps?q=Hotel+PNS+Nakshatra,+No.+171,+Arcot+Main+Road,+Rangapuram,+Vellore+632009&output=embed",
  social: {
    facebook: "https://www.facebook.com/pnsnakshatra",
    instagram: "https://www.instagram.com/hotelpnsnakshatra",
  },
  // Standardised on src/data/dining.ts (flag discrepancy with legacy RoomsPage numbers for hotel team confirmation).
  restaurants: {
    vrindavan: {
      name: "Vrindavan",
      phone: "+91 75984 98603",
      phoneHref: "tel:+917598498603",
    },
    cloud9: {
      name: "Cloud 9",
      phone: "+91 75984 98604",
      phoneHref: "tel:+917598498604",
    },
    clinq: {
      name: "Clinq",
      phone: "+91 75984 98605",
      phoneHref: "tel:+917598498605",
    },
  },
} as const;
