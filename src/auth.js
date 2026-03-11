import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ask } from './prompt.js';

const TOKEN_FILE = join(process.cwd(), '.auth-token.json');

async function loadCachedToken() {
  try {
    const data = JSON.parse(await readFile(TOKEN_FILE, 'utf8'));
    if (data.access_token && data.expires_at > Date.now()) {
      return data.access_token;
    }
  } catch {
    // No cached token or invalid file
  }
  return null;
}

async function saveToken(accessToken) {
  const data = {
    access_token: accessToken,
    // Cache for 30 days to match Robinhood's "remember me" session
    expires_at: Date.now() + 30 * 24 * 60 * 60 * 1000,
  };
  await writeFile(TOKEN_FILE, JSON.stringify(data, null, 2), 'utf8');
}

export async function getAccessToken() {
  // Check for --token CLI flag
  const tokenFlagIndex = process.argv.indexOf('--token');
  if (tokenFlagIndex !== -1 && process.argv[tokenFlagIndex + 1]) {
    const token = process.argv[tokenFlagIndex + 1].replace(/^Bearer\s+/i, '');
    await saveToken(token);
    return token;
  }

  const cached = await loadCachedToken();
  if (cached) {
    console.log('Using cached auth token.');
    return cached;
  }

  console.log('No token provided. To get your Bearer token:');
  console.log('  1. Open https://robinhood.com in Chrome and log in');
  console.log('  2. Open DevTools (F12) → Network tab');
  console.log('  3. Navigate to Account → Statements (or refresh the page)');
  console.log('  4. Click any request to api.robinhood.com');
  console.log('  5. In the Headers tab, find "Authorization: Bearer <token>"');
  console.log('  6. Copy just the token part (after "Bearer ")\n');

  let token = await ask('Paste your Bearer token: ');
  token = token.trim().replace(/^Bearer\s+/i, '');
  if (!token) {
    console.error('No token provided.');
    process.exit(1);
  }

  await saveToken(token);
  console.log('Token cached.\n');
  return token;
}
