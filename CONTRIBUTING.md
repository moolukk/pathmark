# Contributing to PathMark

Thanks for your interest in improving PathMark!

## Prerequisites

- Node.js `>= 20`
- Google Chrome or Chromium

## Local Setup

```bash
git clone https://github.com/moolukk/pathmark.git
cd pathmark
npm install
npm run build
```

Load the generated `dist/` folder via `chrome://extensions/` → **Developer mode** → **Load unpacked**.

## Running Checks

Before opening a pull request, please verify:

```bash
# Typecheck + production build
npm run build

# Unit tests (Vitest)
npm run test:unit

# End-to-end tests in real Chromium (requires `npx playwright install chromium`)
npm run test:e2e
```

## Pull Request Guidelines

- Keep changes focused and modular.
- Update or add unit/E2E tests when changing recording, annotation, or export behavior.
- Avoid introducing external backend dependencies — PathMark is strictly local-first.
