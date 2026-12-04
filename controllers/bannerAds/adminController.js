// Admin side of banner ads: businesses, ads (feature 1017: three fixed spots, places counted
// from the ads, file checks) and the daily metrics.
import {
  BannerBusiness,
  BannerAd,
  BannerMetrics,
  SPOTS,
  SPOT_IDS,
  VARIANTS,
  AD_STATES,
  STATE_NAMES,
  SHOW_KINDS,
  TAP_TYPES,
  FILE_RULES,
  AD_TIMEZONE,
} from '../../models/bannerAds/index.js';
import cloudinary from '../../utils/cloudinary.js';
import { BANNER_UPLOAD_TYPES } from '../../middlewares/bannerUploadConfig.js';
import { readBannerSettings, recommendedBannerSettings, BANNER_NUMBERS } from '../../services/bannerAds/bannerSettings.js';
import { findFullBuckets, placesFor, bucketName, NATIONAL_BUCKET } from '../../services/bannerAds/places.js';
import { isDay, startOfDay, endOfDay, today, adLabel, daysLeft } from '../../services/bannerAds/adDates.js';
import { PURPOSES, checkFile, allOk, problemsOf } from '../../services/bannerAds/fileChecks.js';
import { bannerFolder, sweepUnusedBannerFilesDaily } from '../../services/bannerAds/unusedFiles.js';

// An ad shows in the "Ending soon" list when it ends within this many days.
const ENDING_SOON_DAYS = 14;

// "BIZ-K3F9" / "AD-K3F9XZ": a short random code a person can read out.
const randomCode = (prefix, length) => `${prefix}-${Math.random().toString(36).slice(2, 2 + length).toUpperCase().padEnd(length, '0')}`;

// Saves a new record under a fresh random code. If the code happens to be taken already (the
// database refuses a duplicate), it quietly tries another one.
const createWithCode = async (Model, field, makeCode, data) => {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await Model.create({ ...data, [field]: makeCode() });
    } catch (error) {
      const clash = error?.code === 11000 && error?.keyPattern?.[field];
      if (!clash || attempt >= 5) throw error;
    }
  }
};

// A name as an exact, case-blind match: brackets and other symbols are read as plain letters.
const exactName = (name) => new RegExp(`^${String(name).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');

// ===== BUSINESS MANAGEMENT =====

// Get all businesses
export const getBusinesses = async (req, res) => {
  try {
    const { search } = req.query;
    const query = {};
    if (search) {
      query.$or = [
        { name: { $regex: search, $options: 'i' } },
        { businessId: { $regex: search, $options: 'i' } },
        { 'contact.email': { $regex: search, $options: 'i' } }
      ];
    }
    
    const found = await BannerBusiness.find(query)
      .sort({ createdAt: -1 })
      .lean();

    // How many ads each business has (any status), for the Ads column and the delete button.
    const counts = await BannerAd.aggregate([{ $group: { _id: '$businessId', count: { $sum: 1 } } }]);
    const countOf = Object.fromEntries(counts.map((c) => [c._id, c.count]));
    const businesses = found.map((b) => ({ ...b, adCount: countOf[String(b._id)] || 0 }));

    res.json({ success: true, businesses });
  } catch (error) {
    console.error('Error fetching businesses:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};

// Get business by ID
export const getBusinessById = async (req, res) => {
  try {
    const { id } = req.params;
    const business = await BannerBusiness.findOne({ businessId: id.toUpperCase() });
    
    if (!business) {
      return res.status(404).json({ success: false, message: 'Business not found' });
    }
    
    // Get ad count for this business
    const adCount = await BannerAd.countDocuments({ businessId: business._id });
    
    res.json({ 
      success: true, 
      business: { ...business.toObject(), adCount }
    });
  } catch (error) {
    console.error('Error fetching business:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};

// The duplicate rules for a business (owner decision 2026-12-04), used when one is created and
// when one is edited (leaving the business itself out):
//  - the same name is refused (capitals, outer spaces and symbols make no difference)
//  - the same ABN is refused (digits compared, so spaces make no difference)
//  - the same email is allowed only after the admin confirms, because one person or agency can
//    properly look after two businesses
// Returns null when all is well, or { status, body } to send back.
const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const digitsOf = (value) => String(value || '').replace(/\D/g, '');

const businessProblem = async (data, { exceptId, confirmSharedEmail } = {}) => {
  const others = exceptId ? { businessId: { $ne: exceptId } } : {};

  if (data.name !== undefined) {
    if (!String(data.name).trim()) return { status: 400, body: { success: false, message: 'Give the business a name.' } };
    if (await BannerBusiness.findOne({ ...others, name: exactName(data.name) })) {
      return { status: 400, body: { success: false, code: 'NAME_IN_USE', message: 'A business with this name already exists' } };
    }
  }

  const abn = digitsOf(data.abn);
  if (abn) {
    const withAbn = await BannerBusiness.find({ ...others, abn: { $nin: [null, ''] } }).select('name abn').lean();
    const same = withAbn.find((b) => digitsOf(b.abn) === abn);
    if (same) {
      return { status: 400, body: { success: false, code: 'ABN_IN_USE', message: `This ABN is already used by ${same.name}. An ABN belongs to one business.` } };
    }
  }

  const email = data.contact?.email === undefined ? undefined : String(data.contact.email).trim().toLowerCase();
  if (email !== undefined) {
    if (!EMAIL_SHAPE.test(email)) {
      return { status: 400, body: { success: false, message: 'Enter a full email address, for example name@business.com.au' } };
    }
    if (confirmSharedEmail !== true) {
      const same = await BannerBusiness.findOne({ ...others, 'contact.email': email }).select('name').lean();
      if (same) {
        return {
          status: 409,
          body: {
            success: false,
            code: 'EMAIL_IN_USE',
            usedBy: same.name,
            message: `This email is already used by ${same.name}. Save anyway?`,
          },
        };
      }
    }
  }
  return null;
};

// Create new business. body.confirmSharedEmail: true = the admin has said yes to sharing an email.
export const createBusiness = async (req, res) => {
  try {
    const { confirmSharedEmail, businessId: ignored, ...businessData } = req.body || {};
    if (businessData.name === undefined) businessData.name = '';
    if (!businessData.contact) businessData.contact = { email: '' };
    if (businessData.contact.email === undefined) businessData.contact.email = '';

    const problem = await businessProblem(businessData, { confirmSharedEmail });
    if (problem) return res.status(problem.status).json(problem.body);

    // The business code is made here, never taken from the form.
    const business = await createWithCode(BannerBusiness, 'businessId', () => randomCode('BIZ', 4), businessData);

    res.status(201).json({ success: true, business });
  } catch (error) {
    console.error('Error creating business:', error);
    res.status(400).json({ success: false, message: error.message });
  }
};

// Update business
export const updateBusiness = async (req, res) => {
  try {
    const id = req.params.id.toUpperCase();
    const { confirmSharedEmail, businessId: ignored, ...updates } = req.body || {};

    const problem = await businessProblem(updates, { exceptId: id, confirmSharedEmail });
    if (problem) return res.status(problem.status).json(problem.body);

    const business = await BannerBusiness.findOneAndUpdate(
      { businessId: id },
      updates,
      { new: true, runValidators: true }
    );

    if (!business) {
      return res.status(404).json({ success: false, message: 'Business not found' });
    }

    res.json({ success: true, business });
  } catch (error) {
    console.error('Error updating business:', error);
    res.status(400).json({ success: false, message: error.message });
  }
};

// Delete business
export const deleteBusiness = async (req, res) => {
  try {
    const { id } = req.params;
    
    // Check if business has ads
    const business = await BannerBusiness.findOne({ businessId: id.toUpperCase() });
    if (!business) {
      return res.status(404).json({ success: false, message: 'Business not found' });
    }
    
    const adCount = await BannerAd.countDocuments({ businessId: business._id });
    if (adCount > 0) {
      return res.status(400).json({ 
        success: false, 
        message: `Cannot delete business with ${adCount} active ads` 
      });
    }
    
    await business.deleteOne();
    res.json({ success: true, message: 'Business deleted successfully' });
  } catch (error) {
    console.error('Error deleting business:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};

// ===== AD MANAGEMENT (feature 1017) =====

const SHAPES = ['desktop', 'phone', 'box'];
const CLOUDINARY_URL = /^https:\/\/res\.cloudinary\.com\/.+/;

// Every place an ad can hold a Cloudinary file.
const ASSET_PATHS = [
  ...SHAPES.flatMap((s) => [`show.${s}.picture`, `show.${s}.video`]),
  'tap.file',
  'tap.video',
];
const assetsOf = (ad) =>
  ASSET_PATHS.map((path) => path.split('.').reduce((o, k) => o?.[k], ad)).filter((a) => a?.publicId);
const adsUsingAsset = (publicId, exceptAdId) => {
  const query = { $or: ASSET_PATHS.map((path) => ({ [`${path}.publicId`]: publicId })) };
  if (exceptAdId) query.adId = { $ne: exceptAdId };
  return BannerAd.countDocuments(query);
};

// Keeps only the known facts of a file the form sends back, or null when it is not a real one.
const cleanAsset = (asset) => {
  if (!asset || typeof asset !== 'object') return null;
  if (typeof asset.url !== 'string' || !CLOUDINARY_URL.test(asset.url)) return null;
  if (typeof asset.publicId !== 'string' || !asset.publicId) return null;
  const out = { url: asset.url, publicId: asset.publicId };
  if (['image', 'video', 'raw'].includes(asset.resourceType)) out.resourceType = asset.resourceType;
  if (typeof asset.format === 'string') out.format = asset.format.toLowerCase();
  for (const key of ['width', 'height', 'bytes', 'duration', 'pages']) {
    if (typeof asset[key] === 'number' && Number.isFinite(asset[key])) out[key] = asset[key];
  }
  if (typeof asset.originalFilename === 'string') out.originalFilename = asset.originalFilename.slice(0, 200);
  return out;
};

// Australian numbers only. Returns the number with spaces and brackets removed, or null.
const cleanPhone = (value, { mobileOnly = false } = {}) => {
  const digits = String(value || '').replace(/[\s()-]/g, '');
  const mobile = /^(\+?61|0)4\d{8}$/;
  const landline = /^(\+?61|0)[2378]\d{8}$/;
  const special = /^(13\d{4}|1[38]00\d{6})$/;
  if (mobile.test(digits)) return digits;
  if (!mobileOnly && (landline.test(digits) || special.test(digits))) return digits;
  return null;
};

// Reads and checks everything the ad form sends. Returns { ad } ready to save, or { errors }.
const readAdBody = async (body, { isNew }) => {
  const errors = [];
  const ad = {};

  ad.name = String(body.name || '').trim();
  if (!ad.name) errors.push('Give the ad a name.');
  else if (ad.name.length > FILE_RULES.nameMax) errors.push(`The ad name can be up to ${FILE_RULES.nameMax} characters.`);

  ad.description = String(body.description || '').trim();
  if (ad.description.length > FILE_RULES.descriptionMax) {
    errors.push(`The description can be up to ${FILE_RULES.descriptionMax} characters.`);
  }

  const business = body.businessId
    ? await BannerBusiness.findOne({ businessId: String(body.businessId).toUpperCase() })
    : null;
  if (!business) errors.push('Choose the business this ad is for.');
  else ad.businessId = String(business._id);

  const spot = SPOTS[body.spot];
  if (!spot) {
    errors.push('Choose a spot: National strip, Local top banner or In-list box.');
    return { errors };
  }
  ad.spot = spot.id;

  if (spot.national) {
    ad.states = [];
  } else {
    const states = Array.isArray(body.states) ? [...new Set(body.states.map((s) => String(s).toUpperCase()))] : [];
    if (states.length === 0) errors.push('Choose at least one state.');
    else if (states.some((s) => !AD_STATES.includes(s))) errors.push('One of the states is not an Australian state.');
    ad.states = AD_STATES.filter((s) => states.includes(s));
  }

  const { startDate, endDate } = body;
  if (!isDay(startDate) || !isDay(endDate)) {
    errors.push('Choose a start date and an end date.');
  } else if (endDate < startDate) {
    errors.push('The end date must be on or after the start date.');
  } else if (isNew && endDate < today()) {
    errors.push('The end date has already passed.');
  } else {
    ad.schedule = { startDate, endDate, startAt: startOfDay(startDate), endAt: endOfDay(endDate) };
  }

  const kind = body.show?.kind;
  if (!SHOW_KINDS.includes(kind)) {
    errors.push('Choose what shows in the spot: a still picture or a moving banner.');
  } else {
    ad.show = { kind };
    for (const shape of spot.variants) {
      const label = VARIANTS[shape].label.toLowerCase();
      const picture = cleanAsset(body.show?.[shape]?.picture);
      const video = kind === 'moving' ? cleanAsset(body.show?.[shape]?.video) : null;
      if (kind === 'moving' && !video) errors.push(`Add the moving banner for the ${label}.`);
      if (!picture) {
        errors.push(kind === 'moving' ? `Add the backup still picture for the ${label}.` : `Add the picture for the ${label}.`);
      }
      ad.show[shape] = { ...(picture ? { picture } : {}), ...(video ? { video } : {}) };
    }
  }

  const type = body.tap?.type;
  if (!TAP_TYPES.includes(type)) {
    errors.push('Choose what happens when the ad is tapped.');
  } else {
    ad.tap = { type };
    if (type === 'link') {
      const url = String(body.tap.url || '').trim();
      if (!/^https?:\/\/[^\s]+\.[^\s]+$/i.test(url)) errors.push('The link must be a full web address starting with https://');
      else if (url.length > FILE_RULES.linkMax) errors.push(`The link can be up to ${FILE_RULES.linkMax} characters.`);
      else ad.tap.url = url;
    }
    if (type === 'call') {
      const phone = cleanPhone(body.tap.phone);
      if (!phone) errors.push('Enter an Australian phone number to call, for example 0412 345 678 or 03 9123 4567.');
      else ad.tap.phone = phone;
    }
    if (type === 'whatsapp') {
      const phone = cleanPhone(body.tap.phone, { mobileOnly: true });
      if (!phone) errors.push('Enter an Australian mobile number for WhatsApp, for example 0412 345 678.');
      else ad.tap.phone = phone;
    }
    if (type === 'file') {
      const file = cleanAsset(body.tap.file);
      if (!file) errors.push('Add the menu or flyer file.');
      else ad.tap.file = file;
    }
    if (type === 'video') {
      const video = cleanAsset(body.tap.video);
      if (!video) errors.push('Add the video that plays when the ad is tapped.');
      else ad.tap.video = video;
    }
  }

  return errors.length > 0 ? { errors } : { ad };
};

// What the admin pages need to know about an ad, on top of what is stored.
const present = (ad, business, now = new Date()) => {
  const plain = typeof ad.toObject === 'function' ? ad.toObject() : ad;
  return {
    ...plain,
    business: business ? { businessId: business.businessId, name: business.name } : null,
    label: adLabel(plain, now),
    daysLeft: daysLeft(plain, now),
    hasRun: (plain.counters?.impressions || 0) > 0 || (plain.counters?.clicks || 0) > 0,
  };
};

const businessesOf = async (ads) => {
  const ids = [...new Set(ads.map((a) => a.businessId))];
  const businesses = await BannerBusiness.find({ _id: { $in: ids } }).select('businessId name').lean();
  return Object.fromEntries(businesses.map((b) => [String(b._id), b]));
};

const spotFull = (res, full) =>
  res.status(409).json({
    success: false,
    code: 'SPOT_FULL',
    message: full.map((f) => f.message).join(' '),
    full,
  });

// GET /admin/bannerAds/config - everything the ad form and the help page read, so no number is
// ever typed into the frontend.
export const getAdConfig = async (req, res) => {
  try {
    res.json({
      success: true,
      settings: await readBannerSettings(),
      recommended: recommendedBannerSettings(),
      numbers: BANNER_NUMBERS,
      spots: SPOT_IDS.map((id) => SPOTS[id]),
      variants: VARIANTS,
      states: AD_STATES.map((code) => ({ code, name: STATE_NAMES[code] })),
      rules: FILE_RULES,
      tapTypes: TAP_TYPES,
      timezone: AD_TIMEZONE,
      today: today(),
    });
  } catch (error) {
    console.error('Error reading banner ad config:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};

// GET /admin/bannerAds/ads  ?businessId=BIZ-XXXX &spot= &state= &label=running|upcoming|paused|ended
export const getAds = async (req, res) => {
  try {
    const { businessId, spot, state, label } = req.query;
    const query = {};
    if (businessId) {
      const business = await BannerBusiness.findOne({ businessId: String(businessId).toUpperCase() });
      query.businessId = business ? String(business._id) : 'none';
    }
    if (spot) query.spot = String(spot).toUpperCase();
    if (state) query.states = String(state).toUpperCase();

    const found = await BannerAd.find(query).sort({ createdAt: -1 }).lean();
    const byId = await businessesOf(found);
    const now = new Date();
    let ads = found.map((ad) => present(ad, byId[ad.businessId], now));
    if (label) ads = ads.filter((ad) => ad.label === label);

    res.json({ success: true, ads });
  } catch (error) {
    console.error('Error fetching ads:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};

// GET /admin/bannerAds/ads/:id
export const getAdById = async (req, res) => {
  try {
    const ad = await BannerAd.findOne({ adId: req.params.id.toUpperCase() }).lean();
    if (!ad) return res.status(404).json({ success: false, message: 'Ad not found' });
    const byId = await businessesOf([ad]);
    res.json({ success: true, ad: present(ad, byId[ad.businessId]) });
  } catch (error) {
    console.error('Error fetching ad:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};

// POST /admin/bannerAds/ads - JSON. Files are uploaded first (uploadAdFile) and sent here as
// the facts that upload returned. A new ad is active (holds a place) unless status is 'paused'.
export const createAd = async (req, res) => {
  try {
    const body = req.body || {};
    const { ad, errors } = await readAdBody(body, { isNew: true });
    if (errors) return res.status(400).json({ success: false, message: errors[0], errors });

    ad.status = body.status === 'paused' ? 'paused' : 'active';
    if (ad.status === 'active') {
      const full = await findFullBuckets({
        spot: ad.spot,
        states: ad.states,
        startAt: ad.schedule.startAt,
        endAt: ad.schedule.endAt,
        settings: await readBannerSettings(),
      });
      if (full.length > 0) return spotFull(res, full);
    }

    if (body.copiedFrom) ad.copiedFrom = String(body.copiedFrom).toUpperCase().slice(0, 20);
    const saved = await createWithCode(BannerAd, 'adId', () => randomCode('AD', 6), ad);
    const byId = await businessesOf([saved]);
    res.status(201).json({ success: true, ad: present(saved, byId[saved.businessId]) });
  } catch (error) {
    console.error('Error creating ad:', error);
    res.status(400).json({ success: false, message: error.message });
  }
};

// PUT /admin/bannerAds/ads/:id - same body as create. An ended ad cannot be changed (use
// "Book again"). Files the ad no longer uses are removed from Cloudinary.
export const updateAd = async (req, res) => {
  try {
    const existing = await BannerAd.findOne({ adId: req.params.id.toUpperCase() });
    if (!existing) return res.status(404).json({ success: false, message: 'Ad not found' });
    if (adLabel(existing) === 'ended') {
      return res.status(400).json({
        success: false,
        message: 'This ad has ended and cannot be changed. Use "Book again" to run it for new dates.',
      });
    }

    const { ad, errors } = await readAdBody(req.body || {}, { isNew: false });
    if (errors) return res.status(400).json({ success: false, message: errors[0], errors });

    if (existing.status === 'active') {
      const full = await findFullBuckets({
        spot: ad.spot,
        states: ad.states,
        startAt: ad.schedule.startAt,
        endAt: ad.schedule.endAt,
        excludeAdId: existing.adId,
        settings: await readBannerSettings(),
      });
      if (full.length > 0) return spotFull(res, full);
    }

    const before = assetsOf(existing.toObject());
    // show and tap are replaced whole: a shape or tap detail the ad no longer has is cleared.
    const { show, tap, ...rest } = ad;
    existing.set(rest);
    existing.set('show.kind', show.kind);
    for (const shape of SHAPES) existing.set(`show.${shape}`, show[shape]);
    for (const key of ['type', 'url', 'phone', 'file', 'video']) existing.set(`tap.${key}`, tap[key]);
    await existing.save();

    const kept = new Set(assetsOf(existing.toObject()).map((a) => a.publicId));
    await removeAssets(before.filter((a) => !kept.has(a.publicId)), existing.adId);

    const byId = await businessesOf([existing]);
    res.json({ success: true, ad: present(existing, byId[existing.businessId]) });
  } catch (error) {
    console.error('Error updating ad:', error);
    res.status(400).json({ success: false, message: error.message });
  }
};

// PATCH /admin/bannerAds/ads/:id/status  body: { action: 'pause' | 'activate' | 'end' }
// Pausing frees the ad's place; activating needs a free place again; ending is final.
export const changeAdStatus = async (req, res) => {
  try {
    const ad = await BannerAd.findOne({ adId: req.params.id.toUpperCase() });
    if (!ad) return res.status(404).json({ success: false, message: 'Ad not found' });
    const { action } = req.body || {};
    const label = adLabel(ad);

    if (!['pause', 'activate', 'end'].includes(action)) {
      return res.status(400).json({ success: false, message: 'action must be pause, activate or end' });
    }
    if (label === 'ended') {
      return res.status(400).json({
        success: false,
        message: 'This ad has ended. Use "Book again" to run it for new dates.',
      });
    }

    if (action === 'pause') {
      ad.status = 'paused';
    } else if (action === 'end') {
      ad.status = 'ended';
      ad.endedAt = new Date();
    } else {
      if (ad.status !== 'paused') return res.status(400).json({ success: false, message: 'This ad is not paused.' });
      const full = await findFullBuckets({
        spot: ad.spot,
        states: ad.states,
        startAt: ad.schedule.startAt,
        endAt: ad.schedule.endAt,
        excludeAdId: ad.adId,
        settings: await readBannerSettings(),
      });
      if (full.length > 0) return spotFull(res, full);
      ad.status = 'active';
    }

    await ad.save();
    const byId = await businessesOf([ad]);
    res.json({ success: true, ad: present(ad, byId[ad.businessId]) });
  } catch (error) {
    console.error('Error changing ad status:', error);
    res.status(400).json({ success: false, message: error.message });
  }
};

// Removes files from Cloudinary unless another ad (a "Book again" copy) still uses them.
// Never throws: a failed clean-up must not fail the save or delete it follows.
const removeAssets = async (assets, exceptAdId) => {
  for (const asset of assets) {
    try {
      if ((await adsUsingAsset(asset.publicId, exceptAdId)) > 0) continue;
      await cloudinary.uploader.destroy(asset.publicId, { resource_type: asset.resourceType || 'image' });
    } catch (error) {
      console.error('Could not remove banner ad file from Cloudinary:', asset.publicId, error.message);
    }
  }
};

// DELETE /admin/bannerAds/ads/:id - only for an ad that was never shown. An ad that has run is
// ended instead, so its numbers stay for the report.
export const deleteAd = async (req, res) => {
  try {
    const ad = await BannerAd.findOne({ adId: req.params.id.toUpperCase() });
    if (!ad) return res.status(404).json({ success: false, message: 'Ad not found' });

    const counted = (ad.counters?.impressions || 0) > 0 || (ad.counters?.clicks || 0) > 0;
    const hasMetrics = (await BannerMetrics.countDocuments({ adId: ad.adId })) > 0;
    if (counted || hasMetrics) {
      return res.status(400).json({
        success: false,
        code: 'AD_HAS_RUN',
        message: 'This ad has been shown to visitors, so it cannot be deleted - its numbers are kept for the report. End it instead.',
      });
    }

    const assets = assetsOf(ad.toObject());
    await ad.deleteOne();
    await removeAssets(assets);
    res.json({ success: true, message: 'Ad deleted' });
  } catch (error) {
    console.error('Error deleting ad:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};

// GET /admin/bannerAds/board - "what runs where" today, and the ads ending in the next 14 days.
export const getBoard = async (req, res) => {
  try {
    const now = new Date();
    const settings = await readBannerSettings();
    const holding = await BannerAd.find({ status: 'active', 'schedule.endAt': { $gte: now } }).lean();
    const byId = await businessesOf(holding);
    const brief = (ad) => ({
      adId: ad.adId,
      name: ad.name,
      businessName: byId[ad.businessId]?.name || 'Unknown business',
      startDate: ad.schedule.startDate,
      endDate: ad.schedule.endDate,
    });

    const spots = SPOT_IDS.map((id) => {
      const spot = SPOTS[id];
      const places = placesFor(id, settings);
      const mine = holding.filter((ad) => ad.spot === id);
      const row = (bucket, ads) => {
        const running = ads.filter((ad) => ad.schedule.startAt <= now);
        const upcoming = ads.filter((ad) => ad.schedule.startAt > now);
        return {
          state: bucket,
          stateName: bucketName(bucket),
          places,
          taken: running.length,
          free: Math.max(places - running.length, 0),
          running: running.map(brief),
          upcoming: upcoming.map(brief),
        };
      };
      return {
        id,
        name: spot.name,
        national: spot.national,
        on: settings[spot.switchName],
        places,
        rows: spot.national
          ? [row(NATIONAL_BUCKET, mine)]
          : AD_STATES.map((state) => row(state, mine.filter((ad) => ad.states.includes(state)))),
      };
    });

    const endingSoon = holding
      .filter((ad) => ad.schedule.startAt <= now && daysLeft(ad, now) <= ENDING_SOON_DAYS)
      .sort((a, b) => (a.schedule.endDate < b.schedule.endDate ? -1 : 1))
      .map((ad) => ({
        ...brief(ad),
        spot: ad.spot,
        spotName: SPOTS[ad.spot].name,
        states: ad.states,
        daysLeft: daysLeft(ad, now),
      }));

    res.json({ success: true, today: today(now), endingSoonDays: ENDING_SOON_DAYS, spots, endingSoon });
  } catch (error) {
    console.error('Error building the banner ad board:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};

// ===== FILE UPLOAD =====

const uploadToCloudinary = (buffer, options) =>
  new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(options, (error, result) => (error ? reject(error) : resolve(result)));
    stream.end(buffer);
  });

// POST /admin/bannerAds/upload - multipart: file, purpose (picture | moving | flyer | tapVideo)
// and, for picture and moving, variant (desktop | phone | box). Replies with the checks, each OK
// or NOT OK. A file that fails any check is not kept.
export const uploadAdFile = async (req, res) => {
  try {
    const { purpose, variant } = req.body || {};
    const file = req.file;
    if (!file) return res.status(400).json({ success: false, code: 'FILE_NOT_OK', message: 'No file was sent.' });
    if (!PURPOSES.includes(purpose)) {
      return res.status(400).json({ success: false, message: 'purpose must be picture, moving, flyer or tapVideo' });
    }
    const shaped = purpose === 'picture' || purpose === 'moving';
    if (shaped && !VARIANTS[variant]) {
      return res.status(400).json({ success: false, message: 'variant must be desktop, phone or box' });
    }

    const settings = await readBannerSettings();
    const format = BANNER_UPLOAD_TYPES[file.mimetype];
    const notOk = (checks) =>
      res.status(400).json({
        success: false,
        code: 'FILE_NOT_OK',
        message: `This file cannot be used. ${problemsOf(checks).join('; ')}.`,
        checks,
      });

    // Type and weight are known before the upload, so a wrong file is refused without sending it on.
    const early = checkFile({ purpose, variant, meta: { format, bytes: file.size }, settings }).filter((c) =>
      ['Type', 'Weight'].includes(c.name)
    );
    if (!allOk(early)) return notOk(early);

    const resourceType = format === 'mp4' ? 'video' : 'image';
    const result = await uploadToCloudinary(file.buffer, {
      folder: bannerFolder(),
      resource_type: resourceType,
    });

    const asset = {
      url: result.secure_url,
      publicId: result.public_id,
      resourceType,
      format: (result.format || format).toLowerCase(),
      width: result.width,
      height: result.height,
      bytes: result.bytes || file.size,
      ...(result.duration ? { duration: Number(result.duration) } : {}),
      ...(result.pages ? { pages: result.pages } : {}),
      originalFilename: file.originalname,
    };

    const checks = checkFile({ purpose, variant, meta: asset, settings });
    if (!allOk(checks)) {
      await cloudinary.uploader.destroy(asset.publicId, { resource_type: resourceType }).catch(() => {});
      return notOk(checks);
    }

    // Once a day, files in the banner ads folder that no ad uses are tidied away in the background.
    sweepUnusedBannerFilesDaily();

    res.status(201).json({ success: true, asset, checks });
  } catch (error) {
    console.error('Error uploading banner ad file:', error);
    res.status(500).json({ success: false, message: 'The file could not be uploaded. Please try again.' });
  }
};

// POST /admin/bannerAds/delete-asset  body: { publicId, resourceType } - for a file that was
// uploaded on the form and then swapped before saving. A file a saved ad uses is never removed.
export const deleteAdFile = async (req, res) => {
  try {
    const { publicId, resourceType } = req.body || {};
    if (typeof publicId !== 'string' || !publicId.startsWith(`${bannerFolder()}/`)) {
      return res.status(400).json({ success: false, message: 'Not a banner ad file.' });
    }
    if ((await adsUsingAsset(publicId)) > 0) {
      return res.json({ success: true, message: 'File is in use by a saved ad; kept.' });
    }
    await cloudinary.uploader.destroy(publicId, { resource_type: resourceType === 'video' ? 'video' : 'image' });
    res.json({ success: true, message: 'File removed' });
  } catch (error) {
    console.error('Error deleting banner ad file:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};

// ===== METRICS =====

// Get metrics with filters
export const getMetrics = async (req, res) => {
  try {
    const { startDate, endDate, businessId, placementId, state } = req.query;
    const query = {};
    
    // Date range filter
    if (startDate || endDate) {
      query.date = {};
      if (startDate) query.date.$gte = startDate;
      if (endDate) query.date.$lte = endDate;
    }
    
    // Convert businessId to MongoDB _id for querying
    if (businessId) {
      console.log('Searching for businessId:', businessId);
      const business = await BannerBusiness.findOne({ businessId: businessId.toUpperCase() });
      if (business) {
        query.businessId = business._id.toString(); // Convert ObjectId to string
        console.log('Found business, using _id:', query.businessId);
      } else {
        console.log('Business not found for businessId:', businessId);
      }
    }
    if (placementId) query.placementId = placementId.toUpperCase();
    if (state) query.state = state;
    
    console.log('Final metrics query:', JSON.stringify(query, null, 2));
    
    const metrics = await BannerMetrics.find(query)
      .sort({ date: -1 })
      .limit(1000) // Limit for performance
      .lean();
      
    console.log('Found metrics:', metrics.length);
    
    // Aggregate totals
    const totals = metrics.reduce((acc, metric) => {
      acc.impressions += metric.impressions;
      acc.clicks += metric.clicks;
      return acc;
    }, { impressions: 0, clicks: 0 });
    
    totals.ctr = totals.impressions > 0 ? (totals.clicks / totals.impressions * 100).toFixed(2) : 0;
    
    res.json({ 
      success: true, 
      metrics,
      totals,
      count: metrics.length
    });
  } catch (error) {
    console.error('Error fetching metrics:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};

// Get metrics by business
export const getMetricsByBusiness = async (req, res) => {
  try {
    const { businessId } = req.params;
    const { startDate, endDate } = req.query;
    
    const business = await BannerBusiness.findOne({ businessId: businessId.toUpperCase() });
    if (!business) {
      return res.status(404).json({ success: false, message: 'Business not found' });
    }
    
    const query = { businessId: business._id };
    if (startDate || endDate) {
      query.date = {};
      if (startDate) query.date.$gte = startDate;
      if (endDate) query.date.$lte = endDate;
    }
    
    const metrics = await BannerMetrics.aggregate([
      { $match: query },
      {
        $group: {
          _id: { date: '$date', adId: '$adId' },
          impressions: { $sum: '$impressions' },
          clicks: { $sum: '$clicks' }
        }
      },
      { $sort: { '_id.date': -1 } }
    ]);
    
    res.json({ success: true, metrics, business: business.name });
  } catch (error) {
    console.error('Error fetching business metrics:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};

// Get metrics by placement
export const getMetricsByPlacement = async (req, res) => {
  try {
    const { placementId } = req.params;
    const { startDate, endDate } = req.query;
    
    const query = { placementId: placementId.toUpperCase() };
    if (startDate || endDate) {
      query.date = {};
      if (startDate) query.date.$gte = startDate;
      if (endDate) query.date.$lte = endDate;
    }
    
    const metrics = await BannerMetrics.aggregate([
      { $match: query },
      {
        $group: {
          _id: { date: '$date', state: '$state' },
          impressions: { $sum: '$impressions' },
          clicks: { $sum: '$clicks' }
        }
      },
      { $sort: { '_id.date': -1 } }
    ]);
    
    res.json({ success: true, metrics, placement: placementId });
  } catch (error) {
    console.error('Error fetching placement metrics:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};
