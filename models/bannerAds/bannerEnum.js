// Fixed facts about banner ads (feature 1017). The numbers the owner can change (seconds per
// ad, places, file limits, the three spot switches) live in Platform Settings, not here - see
// services/bannerAds/bannerSettings.js.

// States used on business addresses and in the daily metrics ("ALL" = not state specific).
export const AU_STATES = ["NSW", "VIC", "QLD", "WA", "SA", "TAS", "ACT", "NT", "ALL"];

// The states a local ad can be booked for.
export const AD_STATES = ["NSW", "VIC", "QLD", "WA", "SA", "TAS", "ACT", "NT"];
export const STATE_NAMES = {
  NSW: "New South Wales",
  VIC: "Victoria",
  QLD: "Queensland",
  WA: "Western Australia",
  SA: "South Australia",
  TAS: "Tasmania",
  ACT: "Australian Capital Territory",
  NT: "Northern Territory",
};

// active = holds a place (upcoming or running by its dates); paused and ended hold none.
export const BANNER_STATUS = ["active", "paused", "ended"];
export const BUSINESS_STATUS = ["active", "paused"];
export const DEVICE_ENUM = ["desktop", "mobile"];

// Every ad date is a calendar day on this clock, for every state (owner decision 2026-12-04).
export const AD_TIMEZONE = "Australia/Sydney";

// The banner shapes. show = the size on the page, min = the smallest artwork accepted,
// recommended = what to ask the advertiser for (double size, sharp on phones).
export const VARIANTS = {
  desktop: {
    id: "desktop",
    label: "Desktop strip",
    show: { width: 728, height: 90 },
    min: { width: 728, height: 90 },
    recommended: { width: 1456, height: 180 },
  },
  phone: {
    id: "phone",
    label: "Phone strip",
    show: { width: 320, height: 50 },
    min: { width: 320, height: 50 },
    recommended: { width: 640, height: 100 },
  },
  box: {
    id: "box",
    label: "Box",
    show: { width: 300, height: 250 },
    min: { width: 300, height: 250 },
    recommended: { width: 600, height: 500 },
  },
};

// The three spots. national = all of Australia, no state choice. switchName = its on/off
// switch in the banner ad settings; placesSetting = the setting that holds its number of places.
export const SPOTS = {
  NATIONAL: {
    id: "NATIONAL",
    name: "National strip",
    national: true,
    variants: ["desktop", "phone"],
    switchName: "nationalOn",
    placesSetting: "nationalPlaces",
    pages: "Top of the page, above the local top banner: Home, and the list and detail pages of Listings, Events, Deals, Forum and Coupons.",
  },
  LOCAL_TOP: {
    id: "LOCAL_TOP",
    name: "Local top banner",
    national: false,
    variants: ["desktop", "phone"],
    switchName: "localTopOn",
    placesSetting: "localPlacesPerState",
    pages: "Directly under the national strip: Home, and the list and detail pages of Listings, Events, Deals, Forum and Coupons.",
  },
  IN_LIST: {
    id: "IN_LIST",
    name: "In-list box",
    national: false,
    variants: ["box"],
    switchName: "inListOn",
    placesSetting: "localPlacesPerState",
    pages: "Inside the lists of Listings, Events, Deals and Forum, like a sponsored card.",
  },
};
export const SPOT_IDS = Object.keys(SPOTS);

// What shows in the spot, and what a tap does (exactly one).
export const SHOW_KINDS = ["still", "moving"];
export const TAP_TYPES = ["none", "link", "file", "video", "call", "whatsapp"];

// File rules that are fixed (not settings).
export const FILE_RULES = {
  pictureFormats: ["jpg", "jpeg", "png", "webp"],
  movingFormats: ["mp4"],
  flyerFormats: ["pdf", "jpg", "jpeg", "png", "webp"],
  tapVideoFormats: ["mp4"],
  // How far off the exact shape a file may be (3%), so 1456 x 181 is not refused.
  shapeTolerance: 0.03,
  // Video tools rarely export an exact length; this much over is still OK.
  movingGraceSeconds: 0.25,
  tapVideoGraceSeconds: 0.5,
  nameMax: 60,
  descriptionMax: 120,
  linkMax: 500,
};
