// Places (feature 1017). A spot has a fixed number of places: the national strip has
// "national places" for all of Australia; each local spot has "local places per state" in every
// state. An ad HOLDS a place while it is active (not paused, not ended) and its end date has not
// passed - running today or booked for later. Nothing is stored: places are counted from the ads.
import { BannerAd, BannerBusiness, SPOTS, AD_STATES, STATE_NAMES } from '../../models/bannerAds/index.js';
import { niceDay } from './adDates.js';

// The national strip has one bucket; local spots have one per state.
export const NATIONAL_BUCKET = 'AU';
export const bucketsOf = (spot, states) => (SPOTS[spot].national ? [NATIONAL_BUCKET] : states);
export const bucketName = (bucket) => (bucket === NATIONAL_BUCKET ? 'Australia' : STATE_NAMES[bucket] || bucket);
export const placesFor = (spot, settings) => settings[SPOTS[spot].placesSetting];

// Every ad holding a place in a spot from `now` on, optionally leaving one ad out.
export const holdingAds = async (spot, { now = new Date(), excludeAdId } = {}) => {
  const query = { spot, status: 'active', 'schedule.endAt': { $gte: now } };
  if (excludeAdId) query.adId = { $ne: excludeAdId };
  return BannerAd.find(query).lean();
};

const inBucket = (ad, bucket) => bucket === NATIONAL_BUCKET || (ad.states || []).includes(bucket);

// The busiest moment between `from` and `to` among `ads`: how many overlap at once, which ads,
// and the day the first of them ends. The count can only go up at the start of an ad, so it is
// enough to look at `from` and at each start inside the period.
export const busiest = (ads, from, to) => {
  const moments = [from, ...ads.map((a) => a.schedule.startAt).filter((t) => t > from && t <= to)];
  let best = { count: 0, ads: [], at: from };
  for (const at of moments) {
    const covering = ads.filter((a) => a.schedule.startAt <= at && a.schedule.endAt >= at);
    if (covering.length > best.count) best = { count: covering.length, ads: covering, at };
  }
  if (best.count > 0) {
    best.firstEnd = best.ads.reduce((min, a) => (a.schedule.endDate < min ? a.schedule.endDate : min), best.ads[0].schedule.endDate);
  }
  return best;
};

const businessNames = async (ads) => {
  const ids = [...new Set(ads.map((a) => a.businessId))];
  const businesses = await BannerBusiness.find({ _id: { $in: ids } }).select('name').lean();
  const names = Object.fromEntries(businesses.map((b) => [String(b._id), b.name]));
  return (ad) => names[ad.businessId] || 'Unknown business';
};

// Is there a free place for an ad in this spot, in each of its states, for all of its dates?
// Returns [] when there is room, or one entry per full state with a ready-made sentence.
export const findFullBuckets = async ({ spot, states, startAt, endAt, excludeAdId, settings, now = new Date() }) => {
  const places = placesFor(spot, settings);
  const holding = await holdingAds(spot, { now, excludeAdId });
  const nameOf = await businessNames(holding);
  const from = startAt > now ? startAt : now;
  const full = [];
  for (const bucket of bucketsOf(spot, states)) {
    const peak = busiest(holding.filter((a) => inBucket(a, bucket)), from, endAt);
    if (peak.count < places) continue;
    const who = peak.ads.map(nameOf).join(', ');
    full.push({
      state: bucket,
      stateName: bucketName(bucket),
      taken: peak.count,
      places,
      freeAfter: peak.firstEnd,
      message: `${bucketName(bucket)} is full on ${SPOTS[spot].name} for those dates: ${peak.count} of ${places} places are taken (${who}). The first place frees up after ${niceDay(peak.firstEnd)}.`,
    });
  }
  return full;
};

// The most places held at once, from now on, in any state of a spot (used before the number of
// places is lowered). Returns the busiest bucket, or null when nothing is booked.
export const busiestBucket = async (spot, { now = new Date() } = {}) => {
  const holding = await holdingAds(spot, { now });
  if (holding.length === 0) return null;
  const far = holding.reduce((max, a) => (a.schedule.endAt > max ? a.schedule.endAt : max), now);
  let worst = null;
  for (const bucket of SPOTS[spot].national ? [NATIONAL_BUCKET] : AD_STATES) {
    const ads = holding.filter((a) => inBucket(a, bucket));
    const peak = busiest(ads, now, far);
    if (peak.count === 0) continue;
    const lastEnd = peak.ads.reduce((max, a) => (a.schedule.endDate > max ? a.schedule.endDate : max), peak.ads[0].schedule.endDate);
    if (!worst || peak.count > worst.count) worst = { bucket, count: peak.count, until: lastEnd };
  }
  return worst;
};

// How many ads hold a place (running or booked for later) across all spots.
export const countHoldingAds = async ({ now = new Date() } = {}) =>
  BannerAd.countDocuments({ status: 'active', 'schedule.endAt': { $gte: now } });
