// One banner ad (feature 1017): one business, one spot, its states, its dates, what shows in
// the spot and what a tap does. Places are not stored anywhere - "how many ads hold a place" is
// counted from the ads themselves (services/bannerAds/places.js).
import mongoose from 'mongoose';
import { BANNER_STATUS, SPOT_IDS, SHOW_KINDS, TAP_TYPES, FILE_RULES } from './bannerEnum.js';

// A file on Cloudinary, with the facts read at upload time.
const AssetSchema = new mongoose.Schema({
  url: { type: String, required: true },
  publicId: { type: String, required: true },
  resourceType: { type: String, enum: ['image', 'video', 'raw'], default: 'image' },
  format: { type: String },
  width: { type: Number },
  height: { type: Number },
  bytes: { type: Number },
  duration: { type: Number }, // seconds, videos only
  pages: { type: Number },    // PDFs only
  originalFilename: { type: String },
}, { _id: false });

// What shows for one shape: always a still picture; a video too when the ad is a moving banner
// (the picture is then the loading / reduced-motion backup).
const ShapeSchema = new mongoose.Schema({
  picture: { type: AssetSchema },
  video: { type: AssetSchema },
}, { _id: false });

const BannerAdSchema = new mongoose.Schema({
  adId: { type: String, required: true, unique: true, uppercase: true },
  name: { type: String, required: true, trim: true, maxlength: FILE_RULES.nameMax },
  // Read out by screen readers in place of the picture.
  description: { type: String, trim: true, default: '', maxlength: FILE_RULES.descriptionMax },
  // The business's Mongo _id, kept as a string (as before).
  businessId: { type: String, required: true, ref: 'BannerBusiness' },

  spot: { type: String, enum: SPOT_IDS, required: true },
  // Local spots: the states it is booked for. National strip: always empty.
  states: { type: [String], default: [] },

  schedule: {
    // Calendar days on the Sydney clock, "YYYY-MM-DD".
    startDate: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    endDate: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    // The same two days as moments: start of the start day, end of the end day.
    startAt: { type: Date, required: true },
    endAt: { type: Date, required: true },
  },

  status: { type: String, enum: BANNER_STATUS, default: 'active', required: true },
  endedAt: { type: Date },

  show: {
    kind: { type: String, enum: SHOW_KINDS, required: true, default: 'still' },
    desktop: { type: ShapeSchema },
    phone: { type: ShapeSchema },
    box: { type: ShapeSchema },
  },

  tap: {
    type: { type: String, enum: TAP_TYPES, required: true, default: 'none' },
    url: { type: String, trim: true },   // link
    phone: { type: String, trim: true }, // call / whatsapp
    file: { type: AssetSchema },         // menu or flyer
    video: { type: AssetSchema },        // full-screen video
  },

  counters: {
    impressions: { type: Number, default: 0 },
    clicks: { type: Number, default: 0 },
  },

  // Set by "Book again": the ad this one was copied from.
  copiedFrom: { type: String },
}, {
  timestamps: true,
});

BannerAdSchema.index({ spot: 1, status: 1, 'schedule.endAt': 1 });
BannerAdSchema.index({ businessId: 1 });

const BannerAd = mongoose.model('BannerAd', BannerAdSchema);
export default BannerAd;
