const LOCAL_API_URL = 'http://localhost:4000/api';
const PRIVATE_API_URL = /https?:\/\/(?:localhost|127\.0\.0\.1|10\.(?:\d{1,3}\.){2}\d{1,3}|192\.168\.(?:\d{1,3}\.)\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.(?:\d{1,3}\.)\d{1,3}):\d+\/api/g;

export const resolveAndroidApiBaseUrl = ({ mode, configuredUrl }) => {
  if (mode === 'adb-reverse') return LOCAL_API_URL;
  if (mode === 'production' && configuredUrl?.trim()) return configuredUrl.trim().replace(/\/+$/, '');
  throw new Error('Set ANDROID_API_MODE=adb-reverse for local testing or ANDROID_API_MODE=production with VITE_API_BASE_URL for production builds.');
};

export const assertLocalApiAssets = (contents, expectedUrl = LOCAL_API_URL) => {
  const privateUrls = contents.match(PRIVATE_API_URL) ?? [];
  const staleUrls = privateUrls.filter((url) => url !== expectedUrl);
  if (staleUrls.length) throw new Error(`Android local build contains stale or non-local API URL(s): ${[...new Set(staleUrls)].join(', ')}`);
  if (!contents.includes(expectedUrl)) throw new Error(`Android assets do not contain the expected local API URL: ${expectedUrl}`);
};

export const localApiUrl = LOCAL_API_URL;
