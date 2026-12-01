import { spawnSync } from 'node:child_process';

const adb = process.platform === 'win32' ? 'adb.exe' : 'adb';
const result = spawnSync(adb, ['reverse', 'tcp:4000', 'tcp:4000'], { stdio: 'inherit' });

if (result.error) {
  console.error('Unable to run adb. Connect the Android device with USB debugging enabled.');
  process.exit(1);
}

if (result.status !== 0) {
  console.error('ADB reverse failed. Confirm that an authorized Android device is connected.');
  process.exit(result.status ?? 1);
}

console.log('✔ Android localhost:4000 now forwards to the Mac backend port 4000.');
