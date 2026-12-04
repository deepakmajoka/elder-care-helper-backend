const User = require('../models/User');
const { initFirebaseAdmin, getMessaging } = require('../config/firebase');

/**
 * Convert notification data payload values to strings as required by FCM HTTP v1.
 * @param {object} data
 * @returns {Record<string, string>}
 */
const stringifyDataPayload = (data = {}) => {
  const formatted = {};
  for (const [key, value] of Object.entries(data)) {
    if (value !== undefined && value !== null) {
      formatted[key] = typeof value === 'string' ? value : JSON.stringify(value);
    }
  }
  return formatted;
};

/**
 * Send a push notification to a single FCM device token via Firebase Admin (HTTP v1 API).
 * Fails safely without throwing if Firebase isn't configured or delivery errors occur.
 * @param {object} params
 * @param {string} params.token
 * @param {string} params.title
 * @param {string} params.body
 * @param {object} [params.data]
 * @returns {Promise<{ sent: boolean, messageId?: string, reason?: string }>}
 */
const sendPushNotification = async ({ token, title, body, data = {} }) => {
  if (!token || !String(token).trim()) {
    return { sent: false, reason: 'missing_device_token' };
  }

  const ready = initFirebaseAdmin();
  if (!ready) {
    console.log(`[FCM:Fallback] To=${String(token).slice(0, 12)}... | ${title}: ${body}`);
    return { sent: false, reason: 'firebase_not_configured' };
  }

  try {
    const message = {
      token: String(token).trim(),
      notification: {
        title: String(title || ''),
        body: String(body || ''),
      },
      data: stringifyDataPayload(data),
      android: {
        priority: 'high',
      },
      apns: {
        payload: {
          aps: {
            sound: 'default',
          },
        },
      },
    };

    const messageId = await getMessaging().send(message);
    return { sent: true, messageId };
  } catch (error) {
    console.error(`[FCM] Error sending push notification: ${error.message}`);
    return { sent: false, reason: error.message };
  }
};

/**
 * Send a push notification to a User document or user ID.
 * @param {string|object} userOrId
 * @param {{ title: string, body: string, data?: object }} payload
 * @returns {Promise<{ sent: boolean, messageId?: string, reason?: string }>}
 */
const sendNotificationToUser = async (userOrId, payload) => {
  try {
    if (!userOrId) {
      return { sent: false, reason: 'missing_user' };
    }

    let token = '';
    if (typeof userOrId === 'object' && userOrId.fcmToken !== undefined) {
      token = userOrId.fcmToken;
    } else {
      const userId = typeof userOrId === 'object' ? userOrId._id : userOrId;
      const user = await User.findById(userId).select('fcmToken');
      token = user?.fcmToken || '';
    }

    return await sendPushNotification({
      token,
      title: payload.title,
      body: payload.body,
      data: payload.data,
    });
  } catch (error) {
    console.error(`[FCM] sendNotificationToUser error: ${error.message}`);
    return { sent: false, reason: error.message };
  }
};

module.exports = {
  initFirebaseAdmin,
  sendPushNotification,
  sendNotificationToUser,
};
