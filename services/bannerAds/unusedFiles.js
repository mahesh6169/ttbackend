// Clean-up of banner ad files that no ad uses (feature 1017). A file is uploaded the moment it is
// picked on the ad form, before the ad is saved, so a closed tab or a lost connection can leave
// one behind. Once a day the banner ads folder on Cloudinary is listed, and every file older than
// 24 hours that no ad points to is deleted. Only the banner ads folder of THIS environment is
// ever looked at (tagtelugu/banner-ads live, tagtelugudev/banner-ads everywhere else).
import cloudinary from '../../utils/cloudinary.js';
import PlatformSetting, { PLATFORM_SETTINGS_KEY } from '../../models/platformSettingModel.js';
import { BannerAd } from '../../models/bannerAds/index.js';

export const bannerFolder = () => `${process.env.NODE_ENV === 'production' ? 'tagtelugu' : 'tagtelugudev'}/banner-ads`;

const DAY_MS = 24 * 60 * 60 * 1000;
const SHAPES = ['desktop', 'phone', 'box'];

// Every Cloudinary file any ad points to, whatever the ad's status.
export const usedBannerFiles = async () => {
  const used = new Set();
  for (const ad of await BannerAd.find().select('show tap').lean()) {
    for (const shape of SHAPES) {
      for (const kind of ['picture', 'video']) {
        const id = ad.show?.[shape]?.[kind]?.publicId;
        if (id) used.add(id);
      }
    }
    for (const kind of ['file', 'video']) {
      const id = ad.tap?.[kind]?.publicId;
      if (id) used.add(id);
    }
  }
  return used;
};

const listFolder = async (resourceType) => {
  const prefix = `${bannerFolder()}/`;
  const out = [];
  let cursor;
  do {
    const page = await cloudinary.api.resources({ type: 'upload', resource_type: resourceType, prefix, max_results: 500, next_cursor: cursor });
    out.push(...(page.resources || []));
    cursor = page.next_cursor;
  } while (cursor);
  // The prefix is a text match, so make sure nothing outside the folder can slip in.
  return out.filter((file) => file.public_id.startsWith(prefix));
};

// Deletes the unused files older than minAgeMs. At most `max` files a run; the rest wait for the
// next one. Returns what it did.
export const sweepUnusedBannerFiles = async ({ now = Date.now(), minAgeMs = DAY_MS, max = 500 } = {}) => {
  const used = await usedBannerFiles();
  const result = { checked: 0, deleted: 0 };
  for (const resourceType of ['image', 'video']) {
    const files = await listFolder(resourceType);
    result.checked += files.length;
    const unused = files
      .filter((file) => !used.has(file.public_id) && now - new Date(file.created_at).getTime() >= minAgeMs)
      .map((file) => file.public_id)
      .slice(0, max - result.deleted);
    for (let i = 0; i < unused.length; i += 100) {
      const batch = unused.slice(i, i + 100);
      await cloudinary.api.delete_resources(batch, { type: 'upload', resource_type: resourceType });
      result.deleted += batch.length;
    }
  }
  return result;
};

// Runs the sweep in the background when the last one was more than a day ago. Called after each
// upload, so no scheduled job is needed. Never throws and never runs in the test environment
// (tests call sweepUnusedBannerFiles themselves with Cloudinary faked).
export const sweepUnusedBannerFilesDaily = async () => {
  if (process.env.NODE_ENV === 'test') return;
  try {
    const doc = await PlatformSetting.findOne({ key: PLATFORM_SETTINGS_KEY }).select('bannerFilesSweptAt').lean();
    if (doc?.bannerFilesSweptAt && Date.now() - new Date(doc.bannerFilesSweptAt).getTime() < DAY_MS) return;
    await PlatformSetting.updateOne(
      { key: PLATFORM_SETTINGS_KEY },
      { $set: { bannerFilesSweptAt: new Date() } },
      { upsert: true }
    );
    const { checked, deleted } = await sweepUnusedBannerFiles();
    console.log(`Banner ad files tidy-up: ${checked} files in ${bannerFolder()}, ${deleted} unused removed`);
  } catch (error) {
    console.error('Banner ad files tidy-up failed:', error.message);
  }
};
