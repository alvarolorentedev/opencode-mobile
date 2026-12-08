#!/usr/bin/env node
// Build a standalone Android APK for a local emulator.
//
// This is a development build, not a release artifact: the production variant
// (embedded JS bundle, no Metro server), signed with the generated debug
// keystore, targeting the emulator's ABI. Release artifacts remain
// arm64-v8a-only (ADR 0019); see ADR 0071 for the emulator build.
//
// The ABI defaults to the host architecture (x86_64 on Intel/AMD, arm64-v8a on
// Apple Silicon). Override it with a comma-separated list:
//
//   OPENCODE_ANDROID_ARCHITECTURES=arm64-v8a,x86_64 npm run build:emulator:android
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';

const require = createRequire(import.meta.url);
const {
  defaultEmulatorArchitecture,
  formatArchitectures,
  parseArchitectures,
} = require('./android-architectures.cjs');

const repoRoot = process.cwd();
const androidDir = path.join(repoRoot, 'android');
const gradlePropertiesPath = path.join(androidDir, 'gradle.properties');
const builtApk = path.join(androidDir, 'app', 'build', 'outputs', 'apk', 'release', 'app-release.apk');
const outputDir = path.join(repoRoot, 'output', 'emulator');
const outputApk = path.join(outputDir, 'opencode-mobile-emulator.apk');

function fail(message) {
  console.error(message);
  process.exit(1);
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { encoding: 'utf8', stdio: 'inherit', ...options });
  if (result.status !== 0) {
    fail(`Command failed: ${command} ${args.join(' ')}`);
  }
  return result.stdout ?? '';
}

let architectures;
try {
  architectures = parseArchitectures(process.env.OPENCODE_ANDROID_ARCHITECTURES, {
    fallback: [defaultEmulatorArchitecture()],
  });
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
}
if (architectures.length === 0) {
  fail('No Android architecture selected; refusing to build an APK without native libraries.');
}

const abiList = formatArchitectures(architectures);
console.log(`Building the Android emulator APK for ${abiList} (development build, not a release artifact).`);

// Expo SDK 54+ deprecated --non-interactive; CI=1 forces the same non-interactive mode.
run('npx', ['expo', 'prebuild', '--platform', 'android', '--clean'], {
  cwd: repoRoot,
  env: { ...process.env, CI: '1', EXPO_APP_VARIANT: 'production' },
});

// The config plugin writes the release ABI into the generated properties, so
// replace it here as well: a plain `./gradlew assembleRelease` from android/
// then reproduces this build instead of silently producing an arm64 APK.
const gradleProperties = fs.readFileSync(gradlePropertiesPath, 'utf8');
const architectureProperty = `reactNativeArchitectures=${abiList}`;
const nextGradleProperties = /^reactNativeArchitectures=.*$/m.test(gradleProperties)
  ? gradleProperties.replace(/^reactNativeArchitectures=.*$/m, architectureProperty)
  : `${gradleProperties.trimEnd()}\n${architectureProperty}\n`;
fs.writeFileSync(gradlePropertiesPath, nextGradleProperties);

if (!new RegExp(`^reactNativeArchitectures=${abiList}$`, 'm').test(nextGradleProperties)) {
  fail('android/gradle.properties does not contain the requested reactNativeArchitectures value.');
}

run('./gradlew', ['assembleRelease', `-PreactNativeArchitectures=${abiList}`], {
  cwd: androidDir,
  env: { ...process.env, EXPO_APP_VARIANT: 'production' },
});

if (!fs.existsSync(builtApk)) {
  fail(`Gradle did not produce ${builtApk}`);
}

// Fail loudly instead of shipping an APK that cannot load its native libraries
// on the emulator (the published arm64-only APK fails exactly this way).
const entries = run('unzip', ['-Z1', builtApk], { stdio: ['ignore', 'pipe', 'inherit'] })
  .split('\n')
  .map((entry) => entry.trim())
  .filter(Boolean);
for (const abi of architectures) {
  if (!entries.includes(`lib/${abi}/libreactnative.so`)) {
    fail(`${path.relative(repoRoot, builtApk)} is missing lib/${abi}/libreactnative.so.`);
  }
}

fs.mkdirSync(outputDir, { recursive: true });
fs.copyFileSync(builtApk, outputApk);

console.log('');
console.log(`Android emulator build complete: ${path.relative(repoRoot, outputApk)}`);
console.log(`Install it with: adb install -r ${path.relative(repoRoot, outputApk)}`);
