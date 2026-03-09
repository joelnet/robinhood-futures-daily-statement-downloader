import puppeteer from 'puppeteer';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ask } from './prompt.js';

const OUTPUT_FILE = 'intercepted-calls.json';
const USER_DATA_DIR = join(process.cwd(), '.chrome-profile');

const browser = await puppeteer.launch({
  headless: false,
  defaultViewport: { width: 1280, height: 900 },
  userDataDir: USER_DATA_DIR,
});
const page = await browser.newPage();

// Collect API calls with full response bodies
const apiCalls = [];
page.on('response', async res => {
  const url = res.url();
  // Skip static assets and analytics
  if (url.includes('.js') || url.includes('.css') || url.includes('.png') || url.includes('.jpg') || url.includes('.svg') || url.includes('.woff')) return;
  if (url.includes('crumbs.robinhood.com') || url.includes('kaizen')) return;
  if (url.includes('cdn.robinhood.com')) return;

  if (
    url.includes('api.robinhood.com') ||
    url.includes('phoenix.robinhood.com') ||
    url.includes('bonfire.robinhood.com') ||
    url.includes('minerva.robinhood.com')
  ) {
    try {
      const ct = res.headers()['content-type'] || '';
      let body = null;
      if (ct.includes('json')) {
        body = await res.json();
      }
      apiCalls.push({ status: res.status(), url, contentType: ct, body });
    } catch {
      apiCalls.push({ status: res.status(), url, contentType: 'unknown', body: null });
    }
  }
});

// Capture auth token
let capturedToken = null;
page.on('request', req => {
  const auth = req.headers()['authorization'];
  if (auth && auth.startsWith('Bearer ') && !capturedToken) {
    capturedToken = auth.replace('Bearer ', '');
  }
});

console.log('Browser opened. Please:');
console.log('  1. Log in to Robinhood');
console.log('  2. Navigate to Account → Statements → Futures & Event Contracts');
console.log('  3. Press Enter in this terminal\n');

await page.goto('https://robinhood.com/login', { waitUntil: 'networkidle2' });

await ask('Press Enter when on the Futures statements page: ');

// Wait for any final API calls
await new Promise(r => setTimeout(r, 3000));

// Write full results to file
const output = { capturedToken, totalCalls: apiCalls.length, calls: apiCalls };
await writeFile(OUTPUT_FILE, JSON.stringify(output, null, 2));

console.log(`\nCaptured ${apiCalls.length} API calls → ${OUTPUT_FILE}`);

await browser.close();
