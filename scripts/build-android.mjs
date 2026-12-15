import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertLocalApiAssets, resolveAndroidApiBaseUrl } from './android-build-policy.mjs';

const mode = process.env.ANDROID_API_MODE;
const useAdbReverse = process.env.ANDROID_API_MODE === 'adb-reverse';
let apiBaseUrl;
try { apiBaseUrl = resolveAndroidApiBaseUrl({ mode, configuredUrl: process.env.VITE_API_BASE_URL }); } catch (error) { console.error(error.message); process.exit(1); }

const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx';

const build = spawnSync(npm, ['run', 'build', '--prefix', 'client'], { stdio: 'inherit', env: { ...process.env, VITE_API_BASE_URL: apiBaseUrl } });
if (build.status !== 0) process.exit(build.status ?? 1);

const readJavaScriptAssets = (directory) => fs.readdirSync(path.join(directory, 'assets'), { recursive: true }).filter((file) => file.endsWith('.js')).map((file) => fs.readFileSync(path.join(directory, 'assets', file), 'utf8'));
const readJavaScriptAssetNames = (directory) => fs.readdirSync(path.join(directory, 'assets'), { recursive: true }).filter((file) => file.endsWith('.js')).sort();
const clientAssetContents = readJavaScriptAssets(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'client', 'dist')).join('\n');
if (useAdbReverse) assertLocalApiAssets(clientAssetContents);

const configPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'capacitor.config.json');
const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
config.server = { ...(config.server ?? {}), androidScheme: apiBaseUrl.startsWith('http://') ? 'http' : 'https' };
fs.writeFileSync(configPath, `${JSON.stringify(config, null, 2)}\n`);
console.log(`✔ Android API mode: ${useAdbReverse ? 'ADB reverse' : apiBaseUrl}`);
console.log(`✔ Android WebView scheme: ${config.server.androidScheme}`);

const sync = spawnSync(npx, ['cap', 'sync', 'android'], { stdio: 'inherit' });
if (sync.status !== 0) process.exit(sync.status ?? 1);

const androidAssetsDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'android', 'app', 'src', 'main', 'assets', 'public');
const androidAssetContents = readJavaScriptAssets(androidAssetsDirectory).join('\n');
if (useAdbReverse) assertLocalApiAssets(androidAssetContents);
const clientDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'client', 'dist');
const clientBundles = readJavaScriptAssetNames(clientDirectory);
const androidBundles = readJavaScriptAssetNames(androidAssetsDirectory);
if (JSON.stringify(clientBundles) !== JSON.stringify(androidBundles)) throw new Error('Capacitor assets do not match the freshly generated client assets.');
console.log(`✔ Verified Android assets: ${apiBaseUrl}`);
