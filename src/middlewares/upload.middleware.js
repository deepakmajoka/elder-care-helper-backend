const fs = require('fs');
const path = require('path');
const multer = require('multer');
const AppError = require('../utils/appError');

const UPLOAD_ROOT = path.resolve(process.cwd(), process.env.UPLOAD_DIR || 'uploads');
const MAX_FILE_SIZE_MB = Number(process.env.MAX_FILE_SIZE_MB) || 5;

const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'application/pdf',
]);

const UPLOAD_FOLDER_MAP = {
  receipt: 'receipts',
  photo: 'proofs',
  proof: 'proofs',
  aadhaar: 'kyc',
  idCard: 'kyc',
  selfie: 'kyc',
  aadhaarUrl: 'kyc',
  idCardUrl: 'kyc',
  selfieUrl: 'kyc',
  profilePhoto: 'profiles',
};

/**
 * Ensure destination upload directory exists before writing files.
 * @param {string} dirPath
 */
const ensureDirExists = (dirPath) => {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
  }
};

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    try {
      const folder = UPLOAD_FOLDER_MAP[file.fieldname] || 'general';
      const targetDir = path.join(UPLOAD_ROOT, folder);
      ensureDirExists(targetDir);
      cb(null, targetDir);
    } catch (error) {
      cb(error);
    }
  },
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const baseName = path
      .basename(file.originalname, ext)
      .replace(/[^a-zA-Z0-9_-]/g, '_')
      .slice(0, 40);
    const uniqueSuffix = `${Date.now()}-${Math.round(Math.random() * 1e9)}`;
    cb(null, `${baseName || 'file'}-${uniqueSuffix}${ext}`);
  },
});

const fileFilter = (req, file, cb) => {
  if (ALLOWED_MIME_TYPES.has(file.mimetype)) {
    return cb(null, true);
  }
  return cb(
    new AppError(
      'Unsupported file type. Allowed formats: JPEG, JPG, PNG, WEBP, and PDF.',
      400
    ),
    false
  );
};

const upload = multer({
  storage,
  fileFilter,
  limits: {
    fileSize: MAX_FILE_SIZE_MB * 1024 * 1024,
  },
});

/**
 * Build a relative public URL path (/uploads/...) for a Multer uploaded file.
 * @param {Express.Multer.File|undefined} file
 * @returns {string}
 */
const buildUploadUrl = (file) => {
  if (!file || !file.path) return '';
  const relativePath = path.relative(UPLOAD_ROOT, file.path).split(path.sep).join('/');
  return `/uploads/${relativePath}`;
};

module.exports = {
  upload,
  UPLOAD_ROOT,
  buildUploadUrl,
};
