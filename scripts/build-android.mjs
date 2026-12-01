import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const useAdbReverse = process.env.ANDROID_API_MODE === 'adb-reverse';
const apiBaseUrl = useAdbReverse ? 'http://localhost:4000/api' : process.env.VITE_API_BASE_URL;

if (!apiBaseUrl) {
  console.error('VITE_API_BASE_URL is required for Android builds, unless ANDROID_API_MODE=adb-reverse is used.');
  process.exit(1);
}

const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx';

const build = spawnSync(npm, ['run', 'build', '--prefix', 'client'], { stdio: 'inherit', env: { ...process.env, VITE_API_BASE_URL: apiBaseUrl } });
if (build.status !== 0) process.exit(build.status ?? 1);

const configPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'capacitor.config.json');
const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
config.server = { ...(config.server ?? {}), androidScheme: apiBaseUrl.startsWith('http://') ? 'http' : 'https' };
fs.writeFileSync(configPath, `${JSON.stringify(config, null, 2)}\n`);
console.log(`✔ Android API mode: ${useAdbReverse ? 'ADB reverse' : apiBaseUrl}`);
console.log(`✔ Android WebView scheme: ${config.server.androidScheme}`);

const sync = spawnSync(npx, ['cap', 'sync', 'android'], { stdio: 'inherit' });
process.exit(sync.status ?? 1);
