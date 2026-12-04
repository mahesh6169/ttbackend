// Platform Settings > Banner Ads (feature 1017): the three spot switches and the eight numbers,
// with the safeguards that stop a change from hurting an ad that is already booked.
import asyncHandler from 'express-async-handler';
import PlatformSetting, { PLATFORM_SETTINGS_KEY } from '../../models/platformSettingModel.js';
import { SPOTS, SPOT_IDS, FILE_RULES } from '../../models/bannerAds/index.js';
import {
  BANNER_SWITCHES,
  BANNER_NUMBERS,
  BANNER_NUMBER_NAMES,
  readBannerSettings,
  recommendedBannerSettings,
  parseBannerSettingsChange,
  saveBannerSettings,
} from '../../services/bannerAds/bannerSettings.js';
import { busiestBucket, bucketName, countHoldingAds, holdingAds } from '../../services/bannerAds/places.js';
import { niceDay } from '../../services/bannerAds/adDates.js';

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

const reply = async (res, settings) => {
  const doc = await PlatformSetting.findOne({ key: PLATFORM_SETTINGS_KEY }).select('updatedAt').lean();
  res.status(200).json({
    success: true,
    settings,
    recommended: recommendedBannerSettings(),
    numbers: BANNER_NUMBERS,
    switches: BANNER_SWITCHES,
    updatedAt: doc?.updatedAt || null,
  });
};

// Works out what a change would do to booked ads.
// refuse = cannot be saved at all; warnings = saved only after the admin confirms.
const judgeChange = async (current, update) => {
  const warnings = [];
  const now = new Date();

  for (const spotId of SPOT_IDS) {
    const name = SPOTS[spotId].placesSetting;
    if (update[name] === undefined || update[name] === current[name]) continue;
    const busiest = await busiestBucket(spotId, { now });
    if (!busiest) continue;
    if (update[name] < busiest.count) {
      return {
        refuse: `Cannot reduce to ${plural(update[name], 'place')}. ${bucketName(busiest.bucket)} has ${plural(busiest.count, 'ad')} booked on ${SPOTS[spotId].name} until ${niceDay(busiest.until)}. Wait for one to end, or pause one first.`,
      };
    }
    if (update[name] > current[name]) {
      warnings.push(
        `${SPOTS[spotId].name} has booked ads. With ${update[name]} places instead of ${current[name]}, each of them gets a smaller share of the screen time once the extra places are sold.`
      );
    }
  }

  if (update.secondsPerAd !== undefined && update.secondsPerAd < current.secondsPerAd) {
    const booked = await countHoldingAds({ now });
    if (booked > 0) {
      warnings.push(
        `${plural(booked, 'booked ad')} will stay on screen for ${update.secondsPerAd} seconds each turn instead of ${current.secondsPerAd}.`
      );
      let tooLong = 0;
      for (const spotId of SPOT_IDS) {
        for (const ad of await holdingAds(spotId, { now })) {
          if (ad.show?.kind !== 'moving') continue;
          const longest = Math.max(...['desktop', 'phone', 'box'].map((v) => ad.show?.[v]?.video?.duration || 0));
          if (longest > update.secondsPerAd + FILE_RULES.movingGraceSeconds) tooLong += 1;
        }
      }
      if (tooLong > 0) {
        warnings.push(
          `${plural(tooLong, 'moving banner')} ${tooLong === 1 ? 'is' : 'are'} longer than ${update.secondsPerAd} seconds and will be cut short each turn. They keep running; new uploads must fit the new length.`
        );
      }
    }
  }

  return { warnings };
};

const applyChange = async (req, res, update) => {
  const current = await readBannerSettings();
  const { refuse, warnings } = await judgeChange(current, update);
  if (refuse) {
    return res.status(409).json({ success: false, code: 'PLACES_BOOKED', message: refuse });
  }
  if (warnings.length > 0 && req.body?.confirm !== true) {
    return res.status(409).json({
      success: false,
      code: 'CONFIRM_NEEDED',
      message: 'This change affects ads that are already booked.',
      warnings,
    });
  }
  const settings = await saveBannerSettings(update, req.user?.id);
  return reply(res, settings);
};

// GET /api/admin/platform-settings/banner-ads
export const getBannerSettings = asyncHandler(async (req, res) => {
  await reply(res, await readBannerSettings());
});

// PUT /api/admin/platform-settings/banner-ads
// body: any of the switches (true/false) and numbers (whole numbers), plus confirm: true to go
// ahead after a warning.
export const updateBannerSettings = asyncHandler(async (req, res) => {
  const { update, error } = parseBannerSettingsChange(req.body || {});
  if (error) return res.status(400).json({ success: false, message: error });
  return applyChange(req, res, update);
});

// POST /api/admin/platform-settings/banner-ads/reset
// Puts the eight numbers back to their recommended values. The three switches are left alone,
// so a reset can never take running ads off the site or put ads on it.
export const resetBannerSettings = asyncHandler(async (req, res) => {
  const recommended = recommendedBannerSettings();
  const update = {};
  for (const name of BANNER_NUMBER_NAMES) update[name] = recommended[name];
  return applyChange(req, res, update);
});

