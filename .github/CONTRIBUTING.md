# Contributing to Shiru

Thanks for contributing to **Shiru** (Windows Electron + `libmpv`, Android Phone, and Android TV). Please keep changes focused, clean, and verified on the surfaces you touch.

## Prerequisites

- **Node.js 24.15.0** and **pnpm 10.34.1** (`package.json`)
- **Python 3** (for `scripts/foundation/check.py`)
- **Windows desktop builds:** Visual Studio 2022 Build Tools
- **Android builds:** Java 21 (JDK), Android Studio / SDK 36, ADB

## Development Setup

### Desktop (Windows Electron)

```bash
pnpm install --frozen-lockfile
pnpm dev          # start dev build
pnpm build        # build desktop release
```

### Android (Capacitor — Phone & TV)

```bash
pnpm install --frozen-lockfile
cd capacitor
pnpm exec cap doctor
pnpm build:native-win   # first time only on Windows (or pnpm build:native on Linux)
pnpm build:app          # build web + Android bundle
```

## Required Verification Before Opening a PR

1. **Doc & rule integrity:**
   ```bash
   python -I scripts/foundation/check.py
   ```
2. **Offline test & guard suite:**
   ```bash
   pnpm test
   ```
3. **UI changes (`common/**/*.svelte` or CSS):** read [Design Canvas](../docs/03%20-%20Design%20System/Design%20Canvas.md) first and verify:
   ```bash
   node --experimental-default-type=module scripts/svelte-compile-selftest.mjs
   node --experimental-default-type=module scripts/design-canvas-selftest.mjs
   node --experimental-default-type=module scripts/android-guards-selftest.mjs
   ```
4. **Android native changes (`capacitor/android/`):**
   ```bash
   cd capacitor/android && ./gradlew :app:testDebugUnitTest :app:compileDebugKotlin
   ```
5. **Substantial finalized features:** see [Testing & Live Verification](../docs/04%20-%20Platforms%20%26%20Operations/Testing%20%26%20Live%20Verification.md) for offline Electron E2E (`pnpm test:e2e`) and physical hardware smoke (`pnpm test:hardware`).

## Guidelines

- Follow [Shiru Wiki](../docs/00%20-%20Start/Shiru%20Wiki.md), [Active Owner Rules](../docs/05%20-%20Rules%20%26%20State/Active%20Owner%20Rules.md), and [Design Canvas](../docs/03%20-%20Design%20System/Design%20Canvas.md).
- Keep commits focused with conventional prefixes (`feat:`, `fix:`, `refactor:`, `docs:`, `chore:`).
- Do not include or promote pirated content or copyrighted media; Shiru is a local-first personal library manager and media player.
- By contributing, you agree to the [Code of Conduct](CODE_OF_CONDUCT.md) and the [GPLv3 License](../LICENSE).
