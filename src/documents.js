import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { apiFetch, fetchAllPages, downloadPdf } from './api.js';

const EDOCS_BASE = 'https://api.robinhood.com/documents/edocs_v2/rhd/';
const DAILY_STATEMENTS_URL = `${EDOCS_BASE}?edoc_type=rhd_daily_statement&page_size=50`;

export async function listDocumentTypes(token) {
  console.log('Fetching futures daily statements...\n');

  const docs = [];
  for await (const doc of fetchAllPages(DAILY_STATEMENTS_URL, token)) {
    docs.push(doc);
  }

  if (docs.length === 0) {
    console.log('No daily statements found.');
    return docs;
  }

  console.log('=== Sample document ===');
  console.log(JSON.stringify(docs[0], null, 2));

  console.log(`\nFound ${docs.length} daily statements.`);
  const dates = docs.map(d => d.date).sort();
  console.log(`Date range: ${dates[0]} to ${dates[dates.length - 1]}`);

  console.log('\nNext step: node src/app.js download');
  return docs;
}

export async function downloadDocuments(token, outputDir) {
  await mkdir(outputDir, { recursive: true });

  console.log('Fetching list of daily statements...\n');

  const docs = [];
  for await (const doc of fetchAllPages(DAILY_STATEMENTS_URL, token)) {
    docs.push(doc);
  }

  if (docs.length === 0) {
    console.log('No daily statements found.');
    return;
  }

  console.log(`Found ${docs.length} statements. Downloading...\n`);

  let downloaded = 0;
  let skipped = 0;

  for (let i = 0; i < docs.length; i++) {
    const doc = docs[i];
    const filename = `${doc.date}_rhd_daily_statement.pdf`;
    const filepath = join(outputDir, filename);

    const downloadUrl = doc.download_request_url;
    if (!downloadUrl) {
      console.log(`  [${i + 1}/${docs.length}] Skipping ${doc.date} - no download URL`);
      continue;
    }

    try {
      const pdfBuffer = await downloadPdf(downloadUrl, token);
      await writeFile(filepath, pdfBuffer, { flag: 'wx' });
      downloaded++;
      console.log(`  [${i + 1}/${docs.length}] ${filename}`);
    } catch (err) {
      if (err.code === 'EEXIST') {
        skipped++;
        continue;
      }
      console.log(`  [${i + 1}/${docs.length}] Error downloading ${doc.date}: ${err.message.slice(0, 100)}`);
    }
  }

  console.log(`\nDone. Downloaded: ${downloaded}, Skipped (existing): ${skipped}, Total: ${docs.length}`);
}

export async function probeEndpoints(token) {
  const endpoints = [
    `${EDOCS_BASE}?edoc_type=rhd_daily_statement&page_size=3`,
    `${EDOCS_BASE}?edoc_type=rhd_monthly_statement&page_size=3`,
    `${EDOCS_BASE}?edoc_type=rhd_ec_yearly_statement&page_size=3`,
    'https://api.robinhood.com/documents/edocs_v2/rhc/?edoc_type=rhc_statement&page_size=3',
  ];

  console.log('Probing edocs_v2 endpoints...\n');

  for (const url of endpoints) {
    try {
      const result = await apiFetch(url, token);
      const count = result.data.results ? result.data.results.length : '?';
      const hasMore = result.data.next ? ' (has more)' : '';
      console.log(`  ${url}`);
      console.log(`  → ${count} results${hasMore}\n`);
    } catch (err) {
      console.log(`  ${url}`);
      console.log(`  → ERROR: ${err.message.slice(0, 100)}\n`);
    }
  }
}
