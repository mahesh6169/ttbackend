// Upload handling for banner ad files (feature 1017): one file per request, held in memory and
// streamed to Cloudinary. Unlike the general multerConfig (pictures only) this also lets through
// MP4 videos and PDF menus / flyers. The real limits (type, size, length, weight) are checked in
// controllers/bannerAds/adminController.js against the banner ad settings.
import multer from 'multer';

export const BANNER_UPLOAD_TYPES = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'video/mp4': 'mp4',
  'application/pdf': 'pdf',
};

// 100 MB = the largest tapped video the settings allow (and Cloudinary's own ceiling).
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 100 * 1024 * 1024, files: 1 },
  fileFilter: (req, file, cb) => {
    if (BANNER_UPLOAD_TYPES[file.mimetype]) return cb(null, true);
    return cb(new Error('This file type is not accepted. Use JPG, PNG, WebP, MP4 or PDF (GIFs are not accepted).'));
  },
}).single('file');

export const bannerUploadMiddleware = (req, res, next) => {
  upload(req, res, (err) => {
    if (!err) return next();
    const message =
      err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE'
        ? 'This file is over 100 MB, which is more than any banner ad file may weigh.'
        : err.message;
    return res.status(400).json({ success: false, code: 'FILE_NOT_OK', message });
  });
};
