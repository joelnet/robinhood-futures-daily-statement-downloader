import { getAccessToken } from './auth.js';
import { listDocumentTypes, downloadDocuments, probeEndpoints } from './documents.js';
import { closeBrowser } from './api.js';
import { generateReport } from './report.js';

const USAGE = `
Robinhood Futures Daily Statement Downloader

Usage:
  node src/app.js investigate        List available daily statements
  node src/app.js download           Download all daily statements as PDFs
  node src/app.js probe              Probe available edocs endpoints
  node src/app.js report             Generate P&L report from downloaded PDFs
  node src/app.js report --csv       Also save report as CSV

Options:
  --token <token>    Provide Bearer token (or paste when prompted)

How to get your token:
  1. Open https://robinhood.com in Chrome and log in
  2. Open DevTools (F12) → Network tab
  3. Navigate to Account → Statements
  4. Look for any request to api.robinhood.com
  5. Copy the "Authorization" header value (the token after "Bearer ")
`;

function getPositionalArgs() {
  const raw = process.argv.slice(2);
  const positional = [];
  for (let i = 0; i < raw.length; i++) {
    if (raw[i].startsWith('--')) {
      i++; // skip the flag's value too
    } else {
      positional.push(raw[i]);
    }
  }
  return positional;
}

async function main() {
  const args = getPositionalArgs();
  const command = args[0];

  if (!command || command === 'help') {
    console.log(USAGE);
    return;
  }

  if (command === 'report') {
    const csvFlag = process.argv.includes('--csv');
    await generateReport('./downloads', csvFlag ? './report.csv' : null);
    return;
  }

  const token = await getAccessToken();

  try {
    switch (command) {
      case 'investigate':
        await listDocumentTypes(token);
        break;

      case 'download':
        await downloadDocuments(token, './downloads');
        break;

      case 'probe':
        await probeEndpoints(token);
        break;

      default:
        console.log(`Unknown command: ${command}`);
        console.log(USAGE);
    }
  } finally {
    await closeBrowser();
  }
}

main().catch(err => {
  console.error('Error:', err.message);
  process.exit(1);
});
