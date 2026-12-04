// Banner ad settings (feature 1017): the values the owner can change on
// Platform Settings > Banner Ads. Stored inside the one platform settings record; anything not
// stored reads as its recommended value, so a fresh database starts on the agreed numbers with
// every spot switched off.
import PlatformSetting, { PLATFORM_SETTINGS_KEY } from '../../models/platformSettingModel.js';

// The three spot switches. Off = visitors see nothing in that spot.
export const BANNER_SWITCHES = ['nationalOn', 'localTopOn', 'inListOn'];

// The eight numbers: recommended value, allowed range, and the words used in messages.
export const BANNER_NUMBERS = {
  secondsPerAd: { recommended: 5, min: 3, max: 15, label: 'Seconds each ad stays on screen', unit: 'seconds' },
  localPlacesPerState: { recommended: 3, min: 1, max: 6, label: 'Local places per state, per spot', unit: 'places' },
  nationalPlaces: { recommended: 3, min: 1, max: 6, label: 'National places', unit: 'places' },
  pictureMaxMb: { recommended: 5, min: 1, max: 10, label: 'Picture weight limit', unit: 'MB' },
  movingMaxMb: { recommended: 5, min: 1, max: 20, label: 'Moving banner weight limit', unit: 'MB' },
  flyerMaxMb: { recommended: 10, min: 1, max: 10, label: 'Menu or flyer weight limit', unit: 'MB' },
  tapVideoMaxSeconds: { recommended: 60, min: 10, max: 180, label: 'Tapped video length limit', unit: 'seconds' },
  tapVideoMaxMb: { recommended: 40, min: 5, max: 100, label: 'Tapped video weight limit', unit: 'MB' },
};
export const BANNER_NUMBER_NAMES = Object.keys(BANNER_NUMBERS);

export const recommendedBannerSettings = () => {
  const out = {};
  for (const name of BANNER_SWITCHES) out[name] = false;
  for (const name of BANNER_NUMBER_NAMES) out[name] = BANNER_NUMBERS[name].recommended;
  return out;
};

const inRange = (name, value) =>
  Number.isInteger(value) && value >= BANNER_NUMBERS[name].min && value <= BANNER_NUMBERS[name].max;

// The stored values merged over the recommended ones. A stored value that is missing or out of
// range reads as recommended, so a bad record can never break the ad form.
export const readBannerSettings = async () => {
  const doc = await PlatformSetting.findOne({ key: PLATFORM_SETTINGS_KEY }).lean();
  const stored = doc?.bannerAds || {};
  const out = recommendedBannerSettings();
  for (const name of BANNER_SWITCHES) {
    if (typeof stored[name] === 'boolean') out[name] = stored[name];
  }
  for (const name of BANNER_NUMBER_NAMES) {
    if (inRange(name, stored[name])) out[name] = stored[name];
  }
  return out;
};

// Checks the names, types and ranges of a change. Returns { update } or { error }.
export const parseBannerSettingsChange = (body = {}) => {
  const update = {};
  for (const name of BANNER_SWITCHES) {
    if (body[name] === undefined) continue;
    if (typeof body[name] !== 'boolean') return { error: `${name} must be true or false` };
    update[name] = body[name];
  }
  for (const name of BANNER_NUMBER_NAMES) {
    if (body[name] === undefined) continue;
    const rule = BANNER_NUMBERS[name];
    if (!inRange(name, body[name])) {
      return { error: `${rule.label} must be a whole number from ${rule.min} to ${rule.max}` };
    }
    update[name] = body[name];
  }
  if (Object.keys(update).length === 0) {
    return { error: `Send at least one of: ${[...BANNER_SWITCHES, ...BANNER_NUMBER_NAMES].join(', ')}` };
  }
  return { update };
};

export const saveBannerSettings = async (update, userId) => {
  const set = { updatedBy: userId };
  for (const [name, value] of Object.entries(update)) set[`bannerAds.${name}`] = value;
  await PlatformSetting.findOneAndUpdate(
    { key: PLATFORM_SETTINGS_KEY },
    { $set: set },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );
  return readBannerSettings();
};
