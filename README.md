# TM Vault web application

The React client uses the API gateway for tenant management, protection policies, Recovery and Activity. For local work, keep this checkout beside the backend. Start with the synthetic browser suite. It provides its own API responses and requires no Microsoft login.

## First checkout

Use Node 22 and npm from the frontend directory. Start with a clean checkout without environment files. Install from the committed lockfile.

```bash
node --version
npm ci
npm test
npm run test:auth
npm run test:regressions
npm run lint -- --max-warnings=0
node scripts/test-hook-order.mjs
npm run build -- --manifest
node scripts/check-route-bundles.mjs
```

The build includes TypeScript checks. The bundle check reads the Vite manifest and verifies that deferred pages stay out of the initial JavaScript. No live services are needed for these checks.

## Browser checks

On a Linux host with Chromium system libraries installed, run the following once per checkout or browser version change.

```bash
npx playwright install chromium
unset E2E_URL
npm run test:browser
```

Playwright starts Vite on loopback port 5189 and stops it after testing. Its configuration explicitly lists synthetic suites. If Chromium reports missing system libraries, use the dependency installation step in [.github/workflows/frontend.yml](.github/workflows/frontend.yml) on a disposable runner. Leave the port free and avoid concurrent runs in the same workspace.

## Interactive development

```bash
VITE_API_URL=http://localhost:8080/api/v1 npm run dev -- --host 127.0.0.1
```

This serves the UI. For authenticated flows, point it only at a separately provisioned development gateway. Register the exact UI origin for CORS and callback URLs. Browser requests use cookies. Keep secrets out of Vite variables, the browser bundle and screenshots. Restart Vite after changing its environment and rebuild for deployment.

See the [UI and gateway map](UI_API.md) for the page inventory and request owners.

The route registry is [App.tsx](src/App.tsx). Gateway paths live in [api.ts](src/config/api.ts). Keep the [recovery fixture](src/services/recovery.contract.json) synchronized with the backend fixture in `tests/fixtures`. Compare both checkouts with the backend release diagnostic before pairing builds.
