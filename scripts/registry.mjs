import { setTimeout as sleep } from 'node:timers/promises';
import { retryRead, HttpError } from './github-api.mjs';

export function registryVersion({ name, version }) {
  return retryRead(async () => {
    const response = await fetch(
      `https://registry.npmjs.org/${encodeURIComponent(name)}/${version}`,
      { signal: AbortSignal.timeout(15000) }
    );
    if (response.status === 404) {
      return null;
    }
    if (!response.ok) {
      throw new HttpError(response.status, response.statusText);
    }
    const pkg = await response.json();
    if (pkg.name !== name || pkg.version !== version || !pkg.dist?.integrity) {
      throw new Error('Unexpected npm registry metadata');
    }
    return pkg;
  });
}

// Visibility can lag a successful publish by many minutes (hive-mind #2923).
// Only retry explicit transient rejections. Never publish to poll for visibility.
export async function ensurePublished({ read, publish, delay = sleep }) {
  const existing = await read();
  if (existing) {
    return { existing: true, pkg: existing };
  }
  for (let attempt = 1; ; attempt++) {
    const { status, stderr, error } = publish();
    if (error) {
      throw error;
    }
    if (status === 0 || /E409[\s\S]*previously staged version/i.test(stderr)) {
      break;
    }
    if (
      attempt >= 3 ||
      !/\bE(?:429|5\d\d|AI_AGAIN|CONNREFUSED)\b/.test(stderr)
    ) {
      throw new Error(
        'npm publish failed. Check the registry response and the trusted publisher mapping for release.yml.'
      );
    }
    await delay(10000 * attempt);
    const pkg = await read();
    if (pkg) {
      return { existing: false, pkg };
    }
  }
  const start = Date.now();
  for (let attempt = 0; attempt <= 120; attempt++) {
    if (attempt) {
      await delay(10000);
    }
    const pkg = await read();
    if (pkg) {
      console.log(`Registry visible after ${Date.now() - start}ms`);
      return { existing: false, pkg };
    }
  }
  throw new Error('Registry did not confirm publication within 20 minutes');
}
