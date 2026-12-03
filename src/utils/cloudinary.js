const fs = require('fs');
const cloudinary = require('cloudinary').v2;
const { buildUploadUrl } = require('../middlewares/upload.middleware');

let cloudinaryConfigured = false;

/**
 * Check whether all required Cloudinary credentials are present in environment variables.
 * @returns {boolean}
 */
const isCloudinaryConfigured = () => {
  return Boolean(
    process.env.CLOUDINARY_CLOUD_NAME &&
      process.env.CLOUDINARY_API_KEY &&
      process.env.CLOUDINARY_API_SECRET
  );
};

/**
 * Configure Cloudinary SDK once if credentials exist.
 */
const ensureCloudinaryConfig = () => {
  if (cloudinaryConfigured) return true;
  if (!isCloudinaryConfigured()) return false;

  cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET,
    secure: true,
  });
  cloudinaryConfigured = true;
  return true;
};

/**
 * Remove a temporary local upload file safely after cloud upload.
 * @param {string} filePath
 */
const safeRemoveLocalFile = (filePath) => {
  try {
    if (filePath && fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  } catch (error) {
    console.warn(`[Upload] Could not remove temp file ${filePath}: ${error.message}`);
  }
};

/**
 * Upload a Multer file to Cloudinary and return its secure_url.
 * Falls back cleanly to local disk URL (/uploads/...) if Cloudinary env keys are empty.
 * @param {Express.Multer.File|undefined} file
 * @param {string} [folder='general']
 * @returns {Promise<string>}
 */
const resolveUploadedFileUrl = async (file, folder = 'general') => {
  if (!file || !file.path) return '';

  if (!ensureCloudinaryConfig()) {
    return buildUploadUrl(file);
  }

  try {
    const result = await cloudinary.uploader.upload(file.path, {
      folder: `eldercare/${folder}`,
      resource_type: 'auto',
    });
    safeRemoveLocalFile(file.path);
    return result.secure_url;
  } catch (error) {
    console.error(`[Cloudinary] Upload failed, falling back to local disk: ${error.message}`);
    return buildUploadUrl(file);
  }
};

module.exports = {
  isCloudinaryConfigured,
  resolveUploadedFileUrl,
};
