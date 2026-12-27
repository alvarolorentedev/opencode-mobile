import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('live-markdown install-time patch', () => {
  it('passes the React Native 0.88 measureText context through', () => {
    const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
    expect(pkg.dependencies['@expensify/react-native-live-markdown']).toBe('0.1.385');
    const patch = readFileSync('patches/@expensify+react-native-live-markdown+0.1.385.patch', 'utf8');
    expect(patch).toContain(
      'ReactTypefaceUtils.getFontWeightAdjustment(mReactApplicationContext),\n+      mReactApplicationContext,',
    );
    expect(patch).toContain('"peerDependenciesMeta"');
    const installed = JSON.parse(readFileSync('node_modules/@expensify/react-native-live-markdown/package.json', 'utf8'));
    expect(installed.peerDependenciesMeta?.['expensify-common']?.optional).toBe(true);
    const source = readFileSync(
      'node_modules/@expensify/react-native-live-markdown/android/src/reactNativeVersionPatch/CustomMountingManager/latest/com/expensify/livemarkdown/CustomFabricUIManager.java',
      'utf8',
    );
    expect(source).toContain('getFontWeightAdjustment(mReactApplicationContext),\n      mReactApplicationContext,');
  });
});
