// The OK / NOT OK checks on a banner ad file (feature 1017). The ad form runs the same checks in
// the browser the moment a file is picked; this is the server's own check on the true facts
// Cloudinary reports after the upload, so a wrong file can never be saved.
import { VARIANTS, FILE_RULES } from '../../models/bannerAds/bannerEnum.js';

export const PURPOSES = ['picture', 'moving', 'flyer', 'tapVideo'];

const MB = 1024 * 1024;
const mb = (bytes) => `${(bytes / MB).toFixed(1)} MB`;
const list = (formats) => [...new Set(formats.map((f) => (f === 'jpeg' ? 'jpg' : f)))].map((f) => f.toUpperCase()).join(', ');

const typeCheck = (format, allowed) => {
  const ok = allowed.includes(String(format || '').toLowerCase());
  return {
    name: 'Type',
    ok,
    value: String(format || 'unknown').toUpperCase(),
    message: ok ? '' : `must be ${list(allowed)}`,
  };
};

const weightCheck = (bytes, limitMb) => {
  const ok = bytes <= limitMb * MB;
  return { name: 'Weight', ok, value: mb(bytes), message: ok ? '' : `limit is ${limitMb} MB` };
};

// Right shape (within the tolerance) and at least the smallest size.
const shapeCheck = (width, height, variant) => {
  const v = VARIANTS[variant];
  const value = `${width || '?'} x ${height || '?'}`;
  if (!width || !height) return { name: 'Size', ok: false, value, message: 'could not read the size' };
  const want = v.min.width / v.min.height;
  const off = Math.abs(width / height - want) / want;
  if (off > FILE_RULES.shapeTolerance) {
    return {
      name: 'Size',
      ok: false,
      value,
      message: `wrong shape - make it ${v.recommended.width} x ${v.recommended.height}`,
    };
  }
  if (width < v.min.width || height < v.min.height) {
    return {
      name: 'Size',
      ok: false,
      value,
      message: `too small - at least ${v.min.width} x ${v.min.height}, best ${v.recommended.width} x ${v.recommended.height}`,
    };
  }
  return { name: 'Size', ok: true, value, message: '' };
};

const lengthCheck = (duration, limitSeconds, grace) => {
  const value = duration ? `${Number(duration).toFixed(1)} seconds` : 'unknown';
  if (!duration) return { name: 'Length', ok: false, value, message: 'could not read the length' };
  const ok = duration <= limitSeconds + grace;
  return { name: 'Length', ok, value, message: ok ? '' : `must be ${limitSeconds} seconds or less` };
};

// meta = { format, bytes, width, height, duration }. Returns the list of checks; the file is
// accepted only when every check is ok.
export const checkFile = ({ purpose, variant, meta, settings }) => {
  if (purpose === 'picture') {
    return [
      typeCheck(meta.format, FILE_RULES.pictureFormats),
      shapeCheck(meta.width, meta.height, variant),
      weightCheck(meta.bytes, settings.pictureMaxMb),
    ];
  }
  if (purpose === 'moving') {
    return [
      typeCheck(meta.format, FILE_RULES.movingFormats),
      lengthCheck(meta.duration, settings.secondsPerAd, FILE_RULES.movingGraceSeconds),
      shapeCheck(meta.width, meta.height, variant),
      weightCheck(meta.bytes, settings.movingMaxMb),
    ];
  }
  if (purpose === 'flyer') {
    return [typeCheck(meta.format, FILE_RULES.flyerFormats), weightCheck(meta.bytes, settings.flyerMaxMb)];
  }
  return [
    typeCheck(meta.format, FILE_RULES.tapVideoFormats),
    lengthCheck(meta.duration, settings.tapVideoMaxSeconds, FILE_RULES.tapVideoGraceSeconds),
    weightCheck(meta.bytes, settings.tapVideoMaxMb),
  ];
};

export const allOk = (checks) => checks.every((c) => c.ok);
export const problemsOf = (checks) => checks.filter((c) => !c.ok).map((c) => `${c.name}: ${c.value} - ${c.message}`);
