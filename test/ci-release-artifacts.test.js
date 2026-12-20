'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const repoRoot = path.join(__dirname, '..');
const read = (...parts) => fs.readFileSync(path.join(repoRoot, ...parts), 'utf8');

test('Windows CI builds and uploads only the single WorkDaddy Setup artifact', () => {
  const workflow = read('.github', 'workflows', 'windows-package.yml');
  assert.match(workflow, /-Profiles workbuddy-cn/);
  assert.match(workflow, /-SetupOnly/);
  assert.ok(workflow.includes('path: release/windows/WorkDaddy-Setup-${{ steps.version.outputs.version }}.exe'));
  assert.match(workflow, /if-no-files-found: error/);
  assert.match(workflow, /name: Verify Windows artifacts/);
  assert.match(workflow, /Unexpected Windows artifacts/);
  assert.doesNotMatch(workflow, /Portable/);
  assert.doesNotMatch(workflow, /WorkDaddy-AI-Setup/);
  assert.doesNotMatch(workflow, /win64\.zip/);
});

test('Windows build scripts keep the full default build and support SetupOnly', () => {
  const release = read('scripts', 'build-win-release.ps1');
  const installer = read('scripts', 'build-win-installer.ps1');
  assert.match(release, /\[string\[\]\]\$Profiles = @\('workbuddy-cn', 'workbuddy-ai', 'codebuddy-cn', 'codebuddy-intl'\)/);
  assert.match(release, /\[switch\]\$SetupOnly/);
  assert.match(release, /foreach \(\$profile in \$Profiles\)/);
  assert.match(release, /-SetupOnly:\$SetupOnly/);
  assert.match(release, /if \(\$SetupOnly\) \{ return \$setup \}/);
  assert.match(installer, /\[switch\]\$SetupOnly/);
  assert.match(installer, /if \(\$SetupOnly\) \{ return \}/);
  assert.match(installer, /Move-Item -LiteralPath \$zipPath -Destination \$portable -Force/);
});

test('macOS build script supports arch-specific dmg names and shell arch checks', () => {
  const build = read('scripts', 'build-mac-dmg.sh');
  assert.match(build, /ARCH="\$\{WORKDADDY_BUILD_ARCH:-\}"/);
  assert.match(build, /ARCH_SUFFIX="-\$\{ARCH\}"/);
  assert.ok(build.includes('WorkDaddy-${VERSION}${ARCH_SUFFIX}.dmg'));
  assert.match(build, /lipo -archs "\$macho"/);
  assert.match(build, /不含目标架构 \$\{ARCH\}/);
  assert.match(build, /LS_ARCH_PRIORITY="\$\{ARCH_PRIORITY\}"/);
});

test('macOS CI builds both architectures in one job and uploads only when both exist', () => {
  const workflow = read('.github', 'workflows', 'macos-package.yml');
  assert.match(workflow, /runs-on: macos-15-intel/);
  assert.match(workflow, /for arch in arm64 x64; do/);
  assert.match(workflow, /WORKDADDY_BUILD_PROFILE=workbuddy-cn/);
  assert.match(workflow, /WORKDADDY_BUILD_ARCH="\$arch"/);
  assert.match(workflow, /WORKDADDY_SKIP_FINDER=1/);
  assert.ok(workflow.includes('vars.WORKDADDY_APP_SHELL_URL'));
  assert.ok(workflow.includes('WorkDaddy-${BUILD_VERSION}-arm64.dmg'));
  assert.ok(workflow.includes('WorkDaddy-${BUILD_VERSION}-x64.dmg'));
  assert.match(workflow, /name: Verify macOS artifacts/);
  assert.match(workflow, /macOS 产物不符合预期/);
  assert.match(workflow, /name: WorkDaddy-macOS-\$\{\{ steps\.version\.outputs\.version \}\}/);
  assert.ok(workflow.includes('release/macos/WorkDaddy-${{ steps.version.outputs.version }}-arm64.dmg'));
  assert.ok(workflow.includes('release/macos/WorkDaddy-${{ steps.version.outputs.version }}-x64.dmg'));
  assert.equal((workflow.match(/actions\/upload-artifact@/g) || []).length, 1);
  assert.doesNotMatch(workflow, /matrix/);
});
