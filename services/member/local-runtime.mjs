import { randomBytes } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';

export async function startLocalMember(deliver) {
  const runtime = new Miniflare(convertV4MiniflareOptions({
    host: '127.0.0.1',
    modules: ['index', 'ops', 'auth', 'http', 'claims', 'image', 'market', 'staff', 'document-check', 'automated-authority'].map(name => ({
      type: 'ESModule', path: fileURLToPath(new URL('src/' + name + '.mjs', import.meta.url)),
    })),
    compatibilityDate: '2026-03-01',
    d1Databases: ['DB'],
    r2Buckets: ['EVIDENCE'],
    bindings: {
      SYNTHETIC_MODE: 'local',
      SYNTHETIC_EMAILS: 'alice@example.test,bob@example.test,buyer@example.test,challenger@example.test,reviewer@example.test,identity@example.test,seller-review@example.test',
      SYNTHETIC_IDENTITY_REVIEWERS: 'identity@example.test',
      SYNTHETIC_LISTING_REVIEWERS: 'seller-review@example.test',
      SYNTHETIC_DISPUTE_REVIEWERS: 'reviewer@example.test,seller-review@example.test',
      SYNTHETIC_REVIEWERS: 'reviewer@example.test',
      PRIVATE_SECRET: randomBytes(32).toString('hex'),
    },
    serviceBindings: {
      MAILER: async request => {
        await deliver(await request.json());
        return new Response(null, { status: 204 });
      },
      ASSETS: async request => {
        const path = new URL(request.url).pathname === '/' ? '/index.html' : new URL(request.url).pathname;
        const type = path.endsWith('.html') ? 'text/html' : path.endsWith('.css') ? 'text/css' : path.endsWith('.jpg') ? 'image/jpeg' : 'text/javascript';
        return new Response(await readFile(new URL('public' + path, import.meta.url)), { headers: { 'Content-Type': type } });
      },
    },
  }));
  try {
    const db = await runtime.getD1Database('DB');
    const migrations = new URL('migrations/', import.meta.url);
    for (const file of (await readdir(migrations)).filter(name => name.endsWith('.sql')).sort()) {
      const sql = await readFile(new URL(file, migrations), 'utf8');
      await db.batch(sql.split(/;(?!(?:\s*)END;)/).map(part => part.trim()).filter(Boolean).map(part => db.prepare(part)));
    }
    return { runtime, db };
  } catch (error) {
    await runtime.dispose();
    throw error;
  }
}
