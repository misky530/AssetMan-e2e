# AssetMan E2E Tests

This directory contains Playwright end-to-end tests for AssetMan business flows.

## Setup

```powershell
npm install
npx playwright install chromium
```

## Configuration

Local credentials are stored in `.env`. The `.env` file is ignored by git.

## Run

```powershell
npm test
```

Run with a visible browser:

```powershell
npm run test:headed
```

Debug interactively:

```powershell
npm run test:debug
```

Record selectors with Playwright codegen:

```powershell
npx playwright codegen http://47.121.143.139:28081/Login?ReturnUrl=%2F
```

## Current Coverage

- Admin creates a test asset in `資產清單`.
- Admin starts the `資產獲得` flow for the test asset.
- User creates and submits a scrap order for the prepared asset.
- Supervisor and DFP approval steps are scaffolded but skipped until their selectors are recorded.
- The removed `文化局審批` button check is scaffolded for the approval flow.
- `財政局報廢文書編號` validation is scaffolded for the final DFP flow.

## Notes

The current version is based on a Playwright codegen recording. Some Radzen-generated element IDs may change between builds, so run `npm run test:debug` or record the failing section again if a locator becomes unstable.

The main executable test currently covers data preparation and User submission:

1. Admin logs in.
2. Admin creates a test asset in `資產清單`.
3. Admin opens `資產獲得` for the recorded asset code.
4. Demo logs in.
5. Demo creates and submits a `資產報廢` order.

The default recorded asset lookup code is `0000924001`. To override it locally, add this to `.env`:

```env
E2E_RECORDED_ASSET_CODE=your-asset-code
```
