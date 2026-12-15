import test from 'node:test';
import assert from 'node:assert/strict';
import { assertLocalApiAssets, localApiUrl, resolveAndroidApiBaseUrl } from '../scripts/android-build-policy.mjs';

test('ADB reverse Android builds always use localhost', () => {
  assert.equal(resolveAndroidApiBaseUrl({ mode: 'adb-reverse', configuredUrl: 'http://192.168.20.6:4000/api' }), localApiUrl);
  assert.doesNotThrow(() => assertLocalApiAssets(`const api = '${localApiUrl}';`));
});

test('local Android builds reject stale LAN API addresses', () => {
  assert.throws(() => assertLocalApiAssets('const api = "http://192.168.20.6:4000/api";'), /stale or non-local/);
  assert.throws(() => assertLocalApiAssets('const api = "http://10.0.0.5:4000/api";'), /stale or non-local/);
});

test('production Android builds require an explicit configured API URL', () => {
  assert.equal(resolveAndroidApiBaseUrl({ mode: 'production', configuredUrl: 'https://pos.example.com/api/' }), 'https://pos.example.com/api');
  assert.throws(() => resolveAndroidApiBaseUrl({ mode: 'production' }), /ANDROID_API_MODE=adb-reverse/);
  assert.throws(() => resolveAndroidApiBaseUrl({ configuredUrl: 'https://pos.example.com/api' }), /ANDROID_API_MODE=adb-reverse/);
});
