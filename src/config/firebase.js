const fs = require('fs');
const path = require('path');
const { initializeApp, getApps, cert } = require('firebase-admin/app');
const { getMessaging } = require('firebase-admin/messaging');

let firebaseInitialized = false;
let initializationAttempted = false;

/**
 * Safely initialize Firebase Admin SDK using:
 * 1. FIREBASE_SERVICE_ACCOUNT_JSON env var
 * 2. FIREBASE_SERVICE_ACCOUNT_PATH env var
 * 3. Root `firebase-service-account.json` file
 * 4. FIREBASE_PROJECT_ID / FIREBASE_CLIENT_EMAIL / FIREBASE_PRIVATE_KEY env vars
 * Gracefully skips initialization if no credentials are present.
 * @returns {boolean}
 */
const initFirebaseAdmin = () => {
  if (firebaseInitialized || getApps().length > 0) {
    firebaseInitialized = true;
    return true;
  }
  if (initializationAttempted) {
    return false;
  }
  initializationAttempted = true;

  try {
    let serviceAccount = null;

    if (process.env.FIREBASE_SERVICE_ACCOUNT_JSON) {
      serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON);
    } else {
      const candidatePath = process.env.FIREBASE_SERVICE_ACCOUNT_PATH
        ? path.resolve(process.cwd(), process.env.FIREBASE_SERVICE_ACCOUNT_PATH)
        : path.resolve(process.cwd(), 'firebase-service-account.json');

      if (fs.existsSync(candidatePath)) {
        serviceAccount = JSON.parse(fs.readFileSync(candidatePath, 'utf8'));
      } else if (
        process.env.FIREBASE_PROJECT_ID &&
        process.env.FIREBASE_CLIENT_EMAIL &&
        process.env.FIREBASE_PRIVATE_KEY
      ) {
        serviceAccount = {
          project_id: process.env.FIREBASE_PROJECT_ID,
          client_email: process.env.FIREBASE_CLIENT_EMAIL,
          private_key: process.env.FIREBASE_PRIVATE_KEY.replace(/\\n/g, '\n'),
        };
      }
    }

    if (!serviceAccount) {
      console.warn(
        '[FCM] firebase-service-account.json not found and Firebase env credentials not set. Push notifications safely skipped in local dev.'
      );
      return false;
    }

    initializeApp({
      credential: cert(serviceAccount),
    });
    firebaseInitialized = true;
    console.log('[FCM] Firebase Admin SDK initialized.');
    return true;
  } catch (error) {
    console.error(`[FCM] Failed to initialize Firebase Admin SDK: ${error.message}`);
    return false;
  }
};

const isFirebaseReady = () => initFirebaseAdmin();

module.exports = {
  initFirebaseAdmin,
  isFirebaseReady,
  getMessaging,
};
