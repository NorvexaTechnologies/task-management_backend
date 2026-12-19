# Firebase Admin credentials

The backend loads environment variables before importing route and controller modules, so Firebase credentials can be placed in `backend/.env` for local development or configured in the hosting provider's environment settings.

For hosted deployments, set `FIREBASE_SERVICE_ACCOUNT` to the complete Firebase service account JSON. Keep the value in the host's secret/environment settings; do not commit it. The loader also accepts `FIREBASE_SERVICE_ACCOUNT_BASE64`, the three variables `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, and `FIREBASE_PRIVATE_KEY`, or `GOOGLE_APPLICATION_CREDENTIALS` pointing to a credential file on the server.

For local development, copy `.env.example` to `.env` and set one credential option, or place the service account file at `config/serviceAccountKey.json`. Both `.env` and the key file are ignored by Git.

After changing hosted environment settings, restart the backend process. Startup logs report whether credentials loaded without printing credential contents.
