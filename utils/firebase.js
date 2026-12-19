import admin from 'firebase-admin';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const serviceAccountPath = path.join(__dirname, '../config/serviceAccountKey.json');

const normalizeServiceAccount = (serviceAccount) => {
    if (!serviceAccount.project_id || !serviceAccount.client_email || !serviceAccount.private_key) {
        throw new Error('Firebase service account must include project_id, client_email, and private_key.');
    }
    return {
        ...serviceAccount,
        private_key: serviceAccount.private_key.replace(/\\n/g, '\n'),
    };
};

const initializeFirebase = () => {
    try {
        let serviceAccount;

        if (process.env.FIREBASE_SERVICE_ACCOUNT) {
            serviceAccount = normalizeServiceAccount(
                JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT)
            );
        } else if (process.env.FIREBASE_SERVICE_ACCOUNT_BASE64) {
            const decoded = Buffer.from(
                process.env.FIREBASE_SERVICE_ACCOUNT_BASE64,
                'base64'
            ).toString('utf8');
            serviceAccount = normalizeServiceAccount(JSON.parse(decoded));
        } else if (
            process.env.FIREBASE_PROJECT_ID &&
            process.env.FIREBASE_CLIENT_EMAIL &&
            process.env.FIREBASE_PRIVATE_KEY
        ) {
            serviceAccount = normalizeServiceAccount({
                project_id: process.env.FIREBASE_PROJECT_ID,
                client_email: process.env.FIREBASE_CLIENT_EMAIL,
                private_key: process.env.FIREBASE_PRIVATE_KEY,
            });
        }

        if (serviceAccount) {
            admin.initializeApp({ credential: admin.credential.cert(serviceAccount) });
            console.log('Firebase Admin SDK initialized from environment variables');
            return;
        }

        if (process.env.GOOGLE_APPLICATION_CREDENTIALS) {
            admin.initializeApp({ credential: admin.credential.applicationDefault() });
            console.log('Firebase Admin SDK initialized with application credentials');
            return;
        }

        if (fs.existsSync(serviceAccountPath)) {
            const localServiceAccount = normalizeServiceAccount(
                JSON.parse(fs.readFileSync(serviceAccountPath, 'utf8'))
            );
            admin.initializeApp({ credential: admin.credential.cert(localServiceAccount) });
            console.log('Firebase Admin SDK initialized from local file');
            return;
        }

        console.warn('Firebase credentials are not configured. Push notifications will be disabled.');
    } catch (error) {
        console.error('Firebase credentials could not be loaded. Push notifications are disabled:', error.message);
    }
};

initializeFirebase();

/**
 * Send push notification to specific tokens
 * @param {string|string[]} tokens - FCM tokens
 * @param {string} title - Notification title
 * @param {string} body - Notification body
 * @param {Object} data - Additional data
 */
export const sendPushNotification = async (tokens, title, body, data = {}) => {
    if (!admin.apps.length) return;

    const message = {
        notification: {
            title,
            body
        },
        data: {
            ...data,
            click_action: 'FLUTTER_NOTIFICATION_CLICK' // For Flutter background handling
        },
        tokens: Array.isArray(tokens) ? tokens : [tokens]
    };

    try {
        const response = await admin.messaging().sendEachForMulticast(message);
        console.log('Successfully sent push notification:', response.successCount, 'sent,', response.failureCount, 'failed');
        return response;
    } catch (error) {
        console.error('Error sending push notification:', error);
        return null;
    }
};
