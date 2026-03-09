# Robinhood Futures Daily Statement Downloader

CLI tool to bulk-download Futures & Event Contracts daily statements from Robinhood as PDFs, then parse them into a P&L report.

Robinhood's API blocks direct HTTP requests (CloudFront WAF / TLS fingerprinting), so this tool uses Puppeteer to make API calls through a real Chromium browser. The futures daily statements live on an undocumented `edocs_v2` API endpoint that is separate from the standard `/documents/` endpoint.

## Prerequisites

- Node.js 18+
- Chromium system dependencies (WSL/Linux):

```bash
# Ubuntu dependencies for Chromium
sudo apt-get update && sudo apt-get install -y libnspr4 libnss3 libatk1.0-0 libatk-bridge2.0-0 libcups2 libdrm2 libxkbcommon0 libxcomposite1 libxdamage1 libxrandr2 libgbm1 libpango-1.0-0 libcairo2 libasound2 libatspi2.0-0
```

## Setup

```
npm install
```

## Authentication

The download commands require a Bearer token from an authenticated Robinhood session. On first run it will prompt you to paste one. The `report` command works offline from already-downloaded PDFs.

**To get your token:**

1. Open https://robinhood.com in Chrome and log in
2. Open DevTools (F12) → Network tab
3. Navigate to Account → Statements (or refresh the page)
4. Click any request to `api.robinhood.com`
5. In the Headers tab, find `Authorization: Bearer <token>`
6. Copy the token value

You can also pass it via `--token <token>`. The token is cached to `.auth-token.json` for 12 hours.

## Usage

```
# List available daily statements (count, date range)
npm run investigate

# Download all daily statements as PDFs to ./downloads/
npm run download

# Generate P&L report from downloaded PDFs (no auth needed)
npm run report

# Also save report as CSV
npm run report:csv

# Probe available edocs_v2 endpoints
npm run probe
```

Re-running `download` skips already-downloaded files.

## P&L Report

The `report` command parses all downloaded PDF statements and generates a per-contract P&L summary showing:

- Symbol and description
- Gross P&L (from Purchase and Sale Summary sections)
- Fees (commissions from Trade Confirmation Summary sections)
- Net P&L (gross + fees)
- Settlement status and date

Totals are cross-checked against the Account Summary section of each statement. Use `--csv` to also write the report to `report.csv`.

## Browser Session Persistence

The tool stores its Chromium profile in `.chrome-profile/` so cookies persist between runs. If you need to re-intercept network calls for debugging:

```
node src/intercept.js
```

This opens a visible browser window, lets you log in and navigate, then dumps all captured API calls to `intercepted-calls.json`.

## How It Works

**Downloading:**

1. Launches headless Chromium and navigates to `robinhood.com` (for correct request origin)
2. Lists documents via `GET /documents/edocs_v2/rhd/?edoc_type=rhd_daily_statement` using in-browser `fetch()`
3. For each document, downloads the PDF via CDP (Chrome DevTools Protocol) `Fetch` domain to intercept the raw bytes — necessary because the download URL redirects to a presigned S3 URL, and Chrome's built-in PDF viewer would otherwise intercept the response

**Reporting:**

1. Parses each PDF using `pdf2json` to extract text elements with (x, y) coordinates
2. Identifies sections by matching bold headers (Daily Trade Confirmations, Trade Confirmation Summary, Purchase and Sale Summary, Account Summary)
3. Reconstructs table rows via y-gap clustering and snaps cells to columns by x-position
4. Aggregates P&L and fees per contract symbol across all statements
