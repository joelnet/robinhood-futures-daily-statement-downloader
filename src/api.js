import puppeteer from 'puppeteer';
import { join } from 'node:path';

const USER_DATA_DIR = join(process.cwd(), '.chrome-profile');
const RH_API_VERSION = '1.431.4';

let browser = null;
let page = null;

export async function initBrowser() {
  if (browser) return;
  browser = await puppeteer.launch({
    headless: true,
    userDataDir: USER_DATA_DIR,
  });
  page = await browser.newPage();
  // Navigate to robinhood.com so requests originate from their domain
  await page.goto('https://robinhood.com', { waitUntil: 'domcontentloaded' });
}

export async function closeBrowser() {
  if (browser) {
    await browser.close();
    browser = null;
    page = null;
  }
}

export async function apiFetch(url, token) {
  await initBrowser();

  const result = await page.evaluate(async (url, token, apiVersion) => {
    try {
      const res = await fetch(url, {
        headers: {
          'Accept': '*/*',
          'Authorization': `Bearer ${token}`,
          'X-Robinhood-API-Version': apiVersion,
        },
      });

      const contentType = res.headers.get('content-type') || '';
      if (!res.ok) {
        const text = await res.text();
        return { error: true, status: res.status, body: text.slice(0, 500) };
      }

      if (contentType.includes('json')) {
        const json = await res.json();
        return { error: false, type: 'json', data: json };
      } else {
        // For binary content, convert to base64
        const buffer = await res.arrayBuffer();
        const bytes = new Uint8Array(buffer);
        let binary = '';
        for (let i = 0; i < bytes.length; i++) {
          binary += String.fromCharCode(bytes[i]);
        }
        return { error: false, type: 'binary', data: btoa(binary) };
      }
    } catch (err) {
      return { error: true, status: 0, body: err.message };
    }
  }, url, token, RH_API_VERSION);

  if (result.error) {
    throw new Error(`API error ${result.status}: ${result.body}`);
  }

  return result;
}

/**
 * Download a PDF via the edocs download endpoint.
 * The endpoint redirects to a presigned S3 URL.
 * We use CDP Fetch to intercept the raw response bytes,
 * bypassing Chrome's built-in PDF viewer.
 */
export async function downloadPdf(url, token) {
  await initBrowser();

  const dlPage = await browser.newPage();
  const client = await dlPage.createCDPSession();

  try {
    // Enable CDP Fetch to intercept requests and responses
    await client.send('Fetch.enable', {
      patterns: [{ requestStage: 'Request' }, { requestStage: 'Response' }],
    });

    let pdfBody = null;

    const done = new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Download timed out')), 30000);

      client.on('Fetch.requestPaused', async (event) => {
        try {
          if (event.responseStatusCode) {
            // Response stage — check if this is the PDF
            const ct = (event.responseHeaders || []).find(h => h.name.toLowerCase() === 'content-type');
            if (ct && ct.value.includes('pdf')) {
              // Get the full response body via CDP
              const { body, base64Encoded } = await client.send('Fetch.getResponseBody', {
                requestId: event.requestId,
              });
              pdfBody = base64Encoded ? Buffer.from(body, 'base64') : Buffer.from(body);
              await client.send('Fetch.fulfillRequest', {
                requestId: event.requestId,
                responseCode: event.responseStatusCode,
                responseHeaders: event.responseHeaders,
                body: body,
              });
              clearTimeout(timeout);
              resolve();
              return;
            }
            // Not a PDF, continue normally
            await client.send('Fetch.continueResponse', { requestId: event.requestId });
          } else {
            // Request stage — add auth header for Robinhood API calls
            if (event.request.url.includes('api.robinhood.com')) {
              const headers = event.request.headers;
              headers['Authorization'] = `Bearer ${token}`;
              headers['X-Robinhood-API-Version'] = '1.431.4';
              await client.send('Fetch.continueRequest', {
                requestId: event.requestId,
                headers: Object.entries(headers).map(([name, value]) => ({ name, value })),
              });
            } else {
              await client.send('Fetch.continueRequest', { requestId: event.requestId });
            }
          }
        } catch (err) {
          // Swallow errors from already-handled requests
        }
      });
    });

    // Trigger the navigation
    dlPage.goto(url).catch(() => {});

    await done;

    if (!pdfBody) {
      throw new Error('No PDF response received');
    }

    return pdfBody;
  } finally {
    await client.detach().catch(() => {});
    await dlPage.close();
  }
}

export async function* fetchAllPages(url, token) {
  let nextUrl = url;
  while (nextUrl) {
    const result = await apiFetch(nextUrl, token);
    if (result.type !== 'json') {
      throw new Error('Expected JSON response for paginated request');
    }
    const data = result.data;
    if (data.results) {
      for (const item of data.results) {
        yield item;
      }
    }
    nextUrl = data.next || null;
  }
}
