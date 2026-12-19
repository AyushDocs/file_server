import '../testing/env.js';
import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import { createHash } from 'node:crypto';
import sharp from 'sharp';
import {
  startServer,
  api,
  createUser,
  upload,
  uploadOk,
  uploadForm,
  waitProcessed,
  sha256,
} from '../testing/server.js';

const PNG_1PX = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64'
);

async function makePng(width, height) {
  return sharp({
    create: { width, height, channels: 3, background: { r: 120, g: 40, b: 200 } },
  })
    .png()
    .toBuffer();
}

describe('file_server API', () => {
  let base;
  let owner; // { user, key }
  let other; // second user for isolation tests

  after(async () => {
    await globalThis.__testTeardown?.();
  });

  describe('bootstrap', () => {
    it('boots the server against the test database', async () => {
      base = await startServer();
      owner = await createUser('owner');
      other = await createUser('other');
      assert.match(owner.key, /^fs_/);
      assert.notEqual(owner.user.id, other.user.id);
    });

    it('GET /health', async () => {
      const res = await fetch(`${base}/health`);
      assert.equal(res.status, 200);
      assert.equal((await res.json()).status, 'ok');
    });

    it('unknown routes return structured 404', async () => {
      const res = await api('/v1/nope');
      assert.equal(res.status, 404);
      assert.equal((await res.json()).error.code, 'not_found');
    });
  });

  describe('compression', () => {
    it('gzip-compresses JSON responses when Accept-Encoding: gzip', async () => {
      // Upload some files first so list response is large enough to compress
      for (let i = 0; i < 5; i++) {
        await uploadOk(owner.key, Buffer.alloc(200, i), {
          filename: `comp-${i}.bin`,
          contentType: 'application/octet-stream',
        });
      }
      const res = await fetch(`${base}/v1/files?limit=10`, {
        headers: {
          authorization: `Bearer ${owner.key}`,
          'accept-encoding': 'gzip',
        },
      });
      assert.equal(res.headers.get('content-encoding'), 'gzip');
      const data = await res.json();
      assert.ok(data.files.length >= 5);
    });
  });

  describe('auth', () => {
    it('rejects missing API key', async () => {
      const res = await api('/v1/files');
      assert.equal(res.status, 401);
      assert.equal((await res.json()).error.code, 'missing_api_key');
    });

    it('rejects invalid API key', async () => {
      const res = await api('/v1/files', { key: 'fs_bogus' });
      assert.equal(res.status, 401);
      assert.equal((await res.json()).error.code, 'invalid_api_key');
    });

    it('admin endpoints reject a wrong token', async () => {
      const res = await fetch(`${base}/v1/admin/users/${owner.user.id}`, {
        headers: { 'x-admin-token': 'wrong' },
      });
      assert.equal(res.status, 403);
    });
  });

  describe('upload + download roundtrip', () => {
    let file;

    it('uploads and returns metadata with matching sha256', async () => {
      const payload = Buffer.from('hello file server roundtrip');
      file = await uploadOk(owner.key, payload, {
        filename: 'hello.txt',
        contentType: 'text/plain',
      });
      assert.equal(file.original_name, 'hello.txt');
      assert.equal(file.mime_type, 'text/plain');
      assert.equal(file.size_bytes, payload.length);
      assert.equal(file.sha256, sha256(payload));
      assert.equal(file.visibility, 'public');
      assert.equal(file.status, 'ready');
    });

    it('streams identical bytes with ETag + Content-Length', async () => {
      const payload = Buffer.from('hello file server roundtrip');
      const res = await fetch(file.url.replace(/^http:\/\/[^/]+/, base));
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('etag'), `"${file.sha256}"`);
      assert.equal(Number(res.headers.get('content-length')), payload.length);
      assert.match(res.headers.get('access-control-allow-origin'), /\*/);
      assert.deepEqual(Buffer.from(await res.arrayBuffer()), payload);
    });

    it('download=1 forces attachment disposition', async () => {
      const url = new URL(file.download_url.replace(/^http:\/\/[^/]+/, base));
      const res = await fetch(url);
      assert.match(res.headers.get('content-disposition'), /^attachment;/);
    });

    it('serves byte ranges (prefix, suffix, mid)', async () => {
      const url = file.url.replace(/^http:\/\/[^/]+/, base);
      const payload = Buffer.from('hello file server roundtrip');

      const mid = await fetch(url, { headers: { range: 'bytes=6-9' } });
      assert.equal(mid.status, 206);
      assert.equal(mid.headers.get('content-range'), `bytes 6-9/${payload.length}`);
      assert.deepEqual(Buffer.from(await mid.arrayBuffer()), payload.subarray(6, 10));

      const suffix = await fetch(url, { headers: { range: 'bytes=-4' } });
      assert.equal(suffix.status, 206);
      assert.deepEqual(Buffer.from(await suffix.arrayBuffer()), payload.subarray(-4));

      const bad = await fetch(url, { headers: { range: 'bytes=9999-' } });
      assert.equal(bad.status, 416);
      assert.equal(bad.headers.get('content-range'), `bytes */${payload.length}`);
    });

    it('metadata endpoint returns the same record', async () => {
      const res = await api(new URL(file.metadata_url).pathname + `?x=1`);
      assert.equal(res.status, 200);
      assert.equal((await res.json()).file.id, file.id);
    });
  });

  describe('content sniffing', () => {
    it('downgrades HTML disguised as PNG to octet-stream', async () => {
      const html = Buffer.from('<!DOCTYPE html><script>alert(1)</script>');
      const file = await uploadOk(owner.key, html, {
        filename: 'evil.png',
        contentType: 'image/png',
      });
      assert.equal(file.mime_type, 'application/octet-stream');

      const res = await fetch(file.url.replace(/^http:\/\/[^/]+/, base));
      assert.equal(res.headers.get('content-type'), 'application/octet-stream');
    });

    it('detects real PNG bytes regardless of declared type', async () => {
      const file = await uploadOk(owner.key, PNG_1PX, {
        filename: 'actually-image.txt',
        contentType: 'text/plain',
      });
      assert.equal(file.mime_type, 'image/png');
    });

    it('enforces the MIME whitelist on sniffed type', async () => {
      const res = await upload(owner.key, Buffer.from([1, 2, 3, 4]), {
        filename: 'data.bin',
        contentType: 'application/x-not-allowed',
      });
      assert.equal(res.status, 415);
      assert.equal((await res.json()).error.code, 'unsupported_media_type');
    });
  });

  describe('limits', () => {
    it('rejects uploads over MAX_FILE_SIZE_MB with 413', async () => {
      const big = Buffer.alloc(2 * 1024 * 1024 + 1, 7);
      const res = await upload(owner.key, big, { filename: 'big.bin' });
      assert.equal(res.status, 413);
      assert.equal((await res.json()).error.code, 'file_too_large');
    });
  });

  describe('listing + stats', () => {
    it('lists own files with pagination totals', async () => {
      const res = await api('/v1/files?limit=2&offset=0', { key: owner.key });
      const data = await res.json();
      assert.equal(res.status, 200);
      assert.ok(data.total >= 3);
      assert.equal(data.files.length, 2);
      assert.ok(data.files.every((f) => f.visibility !== undefined));
    });

    it('never lists another user’s files', async () => {
      const res = await api('/v1/files?limit=100', { key: other.key });
      const data = await res.json();
      assert.equal(data.total, 0);
    });

    it('stats/me aggregates bytes and quota', async () => {
      const res = await api('/v1/files/stats/me', { key: owner.key });
      const s = await res.json();
      assert.equal(s.user_id, owner.user.id);
      assert.ok(s.file_count >= 3);
      assert.ok(s.total_bytes > 0);
      assert.equal(s.quota_bytes, null);
    });
  });

  describe('deletion', () => {
    it('soft-deletes own file, then 404s; other users cannot delete it', async () => {
      const file = await uploadOk(other.key, Buffer.from('delete me'), {
        filename: 'bye.txt',
        contentType: 'text/plain',
      });

      const foreign = await api(`/v1/files/${file.id}`, { method: 'DELETE', key: owner.key });
      assert.equal(foreign.status, 404);

      const del = await api(`/v1/files/${file.id}`, { method: 'DELETE', key: other.key });
      assert.equal(del.status, 204);

      const gone = await fetch(file.url.replace(/^http:\/\/[^/]+/, base));
      assert.equal(gone.status, 404);
    });
  });

  describe('quotas', () => {
    let qUser;

    it('enforces quota_bytes on upload', async () => {
      qUser = await createUser('quota-user', 1000);
      const ok = await upload(qUser.key, Buffer.alloc(600, 1), { filename: 'a.bin' });
      assert.equal(ok.status, 201);

      const over = await upload(qUser.key, Buffer.alloc(600, 2), { filename: 'b.bin' });
      assert.equal(over.status, 413);
      assert.equal((await over.json()).error.code, 'quota_exceeded');
    });

    it('deleting files frees quota', async () => {
      const list = await api('/v1/files', { key: qUser.key });
      const fileId = (await list.json()).files[0].id;
      await api(`/v1/files/${fileId}`, { method: 'DELETE', key: qUser.key });

      const ok = await upload(qUser.key, Buffer.alloc(600, 3), { filename: 'c.bin' });
      assert.equal(ok.status, 201);
    });

    it('PATCH /v1/admin/users/:id updates and clears quota', async () => {
      const set = await api(`/v1/admin/users/${qUser.user.id}`, {
        method: 'PATCH',
        admin: true,
        body: { quota_bytes: 100 },
      });
      assert.equal(set.status, 200);
      assert.equal((await set.json()).user.quota_bytes, 100);

      const over = await upload(qUser.key, Buffer.alloc(600, 4), { filename: 'd.bin' });
      assert.equal(over.status, 413);

      const clear = await api(`/v1/admin/users/${qUser.user.id}`, {
        method: 'PATCH',
        admin: true,
        body: { quota_bytes: null },
      });
      assert.equal(clear.status, 200);
      assert.equal((await clear.json()).user.quota_bytes, null);

      const ok = await upload(qUser.key, Buffer.alloc(600, 5), { filename: 'e.bin' });
      assert.equal(ok.status, 201);
    });
  });

  describe('multipart upload', () => {
    it('assembles parts in order and verifies sha256', async () => {
      const part1 = Buffer.from('A'.repeat(64 * 1024));
      const part2 = Buffer.from('B'.repeat(64 * 1024));
      const part3 = Buffer.from('C'.repeat(1000));

      const create = await api('/v1/files/multipart', {
        method: 'POST',
        key: owner.key,
        body: { file_name: 'assembled.bin', content_type: 'application/octet-stream', part_count: 3 },
      });
      assert.equal(create.status, 201);
      const session = await create.json();

      for (const [n, buf] of [[1, part1], [2, part2], [3, part3]]) {
        const put = await api(`/v1/files/multipart/${session.upload_id}/parts/${n}`, {
          method: 'PUT',
          key: owner.key,
          form: (() => {
            const f = new FormData();
            f.append('file', new Blob([buf]));
            return f;
          })(),
        });
        assert.equal(put.status, 200);
      }

      const complete = await api(`/v1/files/multipart/${session.upload_id}/complete`, {
        method: 'POST',
        key: owner.key,
      });
      assert.equal(complete.status, 201);
      const file = (await complete.json()).file;

      const expected = Buffer.concat([part1, part2, part3]);
      assert.equal(file.size_bytes, expected.length);
      assert.equal(file.sha256, createHash('sha256').update(expected).digest('hex'));

      const dl = await fetch(file.url.replace(/^http:\/\/[^/]+/, base));
      assert.deepEqual(Buffer.from(await dl.arrayBuffer()), expected);
    });

    it('reports missing parts on complete', async () => {
      const create = await api('/v1/files/multipart', {
        method: 'POST',
        key: owner.key,
        body: { file_name: 'gaps.bin', part_count: 3 },
      });
      const { upload_id } = await create.json();

      const put = await api(`/v1/files/multipart/${upload_id}/parts/2`, {
        method: 'PUT',
        key: owner.key,
        form: uploadForm(Buffer.from('x'), 'p2'),
      });
      assert.equal(put.status, 200);

      const complete = await api(`/v1/files/multipart/${upload_id}/complete`, {
        method: 'POST',
        key: owner.key,
      });
      assert.equal(complete.status, 400);
      const err = (await complete.json()).error;
      assert.equal(err.code, 'missing_parts');
      assert.deepEqual(err.missing_parts, [1, 3]);
    });

    it('aborted sessions reject further parts', async () => {
      const create = await api('/v1/files/multipart', {
        method: 'POST',
        key: owner.key,
        body: { file_name: 'abort.bin' },
      });
      const { upload_id } = await create.json();

      const abort = await api(`/v1/files/multipart/${upload_id}`, { method: 'DELETE', key: owner.key });
      assert.equal(abort.status, 204);

      const put = await api(`/v1/files/multipart/${upload_id}/parts/1`, {
        method: 'PUT',
        key: owner.key,
        form: uploadForm(Buffer.from('x'), 'p1'),
      });
      assert.equal(put.status, 404);
    });
  });

  describe('image pipeline', () => {
    it('generates variants for a real image', async () => {
      const png = await makePng(600, 400); // under the 1MP cap
      const file = await uploadOk(owner.key, png, {
        filename: 'photo.png',
        contentType: 'image/png',
      });
      assert.equal(file.status, 'processing');

      const processed = await waitProcessed(owner.key, file.id);
      assert.equal(processed.status, 'ready');

      const list = await api(`/v1/files/${file.id}/variants`);
      const data = await list.json();
      const names = data.variants.map((v) => `${v.name}.${v.format}`);
      for (const expected of ['thumb.webp', 'thumb.avif', 'small.webp', 'small.avif']) {
        assert.ok(names.includes(expected), `missing variant ${expected}`);
      }

      const thumbUrl = data.variants.find((v) => v.name === 'thumb' && v.format === 'webp').url;
      const thumbRes = await fetch(thumbUrl.replace(/^http:\/\/[^/]+/, base));
      assert.equal(thumbRes.status, 200);
      const magic = Buffer.from(await thumbRes.arrayBuffer()).subarray(0, 4);
      assert.deepEqual([...magic], [...Buffer.from('RIFF')]);
      assert.match(thumbRes.headers.get('cache-control'), /immutable/);
    });

    it('fails images over the pixel cap instead of decoding them', async () => {
      const huge = await makePng(1200, 1200); // 1.44MP > 1MP cap
      const file = await uploadOk(owner.key, huge, {
        filename: 'bomb.png',
        contentType: 'image/png',
      });
      const processed = await waitProcessed(owner.key, file.id);
      assert.equal(processed.status, 'failed');
    });
  });

  describe('signed URLs + private visibility', () => {
    let priv; // private file record
    let signed; // sign response

    it('uploads a private file via visibility field', async () => {
      const payload = Buffer.from('top secret content');
      priv = await uploadOk(owner.key, payload, {
        filename: 'secret.txt',
        contentType: 'text/plain',
        visibility: 'private',
      });
      assert.equal(priv.visibility, 'private');
    });

    it('blocks anonymous access without signature', async () => {
      const res = await fetch(priv.url.replace(/^http:\/\/[^/]+/, base));
      assert.equal(res.status, 403);
      assert.equal((await res.json()).error.code, 'signature_required');
    });

    it('lets the owner access their own private file with API key', async () => {
      const res = await api(`/v1/files/${priv.id}`, { key: owner.key });
      assert.equal(res.status, 200);
      assert.equal((await res.text()), 'top secret content');
    });

    it('sign endpoint requires auth and rejects bad expiry', async () => {
      const noKey = await api(`/v1/files/${priv.id}/sign`, { method: 'POST', body: {} });
      assert.equal(noKey.status, 401);

      const badTtl = await api(`/v1/files/${priv.id}/sign`, {
        method: 'POST',
        key: owner.key,
        body: { expires_in: 99999999 },
      });
      assert.equal(badTtl.status, 400);

      const notMine = await api(`/v1/files/${priv.id}/sign`, {
        method: 'POST',
        key: other.key,
        body: {},
      });
      assert.equal(notMine.status, 404);
    });

    it('issues a working signed URL', async () => {
      const res = await api(`/v1/files/${priv.id}/sign`, {
        method: 'POST',
        key: owner.key,
        body: { expires_in: 60 },
      });
      assert.equal(res.status, 200);
      signed = await res.json();
      assert.ok(signed.url.includes('exp='));
      assert.ok(signed.url.includes('sig='));

      const dl = await fetch(signed.url.replace(/^http:\/\/[^/]+/, base));
      assert.equal(dl.status, 200);
      assert.equal(await dl.text(), 'top secret content');
    });

    it('rejects tampered signatures', async () => {
      const url = new URL(signed.url.replace(/^http:\/\/[^/]+/, base));
      url.searchParams.set('sig', Buffer.from('tampered-sig-padding').toString('base64url'));
      const res = await fetch(url);
      assert.equal(res.status, 403);
      assert.equal((await res.json()).error.code, 'invalid_signature');
    });

    it('returns 410 once the signature expires', async () => {
      const res = await api(`/v1/files/${priv.id}/sign`, {
        method: 'POST',
        key: owner.key,
        body: { expires_in: 1 },
      });
      const { url } = await res.json();
      await new Promise((r) => setTimeout(r, 1600));

      const expired = await fetch(url.replace(/^http:\/\/[^/]+/, base));
      assert.equal(expired.status, 410);
      assert.equal((await expired.json()).error.code, 'signature_expired');
    });

    it('gates variants listing and embeds signatures in variant URLs', async () => {
      // private image with variants
      const png = await makePng(300, 200);
      const imgFile = await uploadOk(owner.key, png, {
        filename: 'private.png',
        contentType: 'image/png',
        visibility: 'private',
      });
      await waitProcessed(owner.key, imgFile.id);

      const denied = await fetch(`${base}/v1/files/${imgFile.id}/variants`);
      assert.equal(denied.status, 403);

      const signRes = await api(`/v1/files/${imgFile.id}/sign`, {
        method: 'POST',
        key: owner.key,
        body: { expires_in: 60 },
      });
      const { url: signedListUrl } = await signRes.json();
      // use the signed file URL's query params on the variants route
      const u = new URL(signedListUrl.replace(/^http:\/\/[^/]+/, base));
      const list = await fetch(`${base}/v1/files/${imgFile.id}/variants?${u.searchParams}`);
      assert.equal(list.status, 200);
      const data = await list.json();
      assert.ok(data.variants.every((v) => v.url.includes('sig=')));

      const thumb = data.variants.find((v) => v.name === 'thumb');
      const thumbRes = await fetch(thumb.url.replace(/^http:\/\/[^/]+/, base));
      assert.equal(thumbRes.status, 200);

      const unsignedThumb = await fetch(
        `${base}/v1/files/${imgFile.id}/variants/thumb.webp`
      );
      assert.equal(unsignedThumb.status, 403);
    });

    it('manifest is gated and its source URLs carry the signature', async () => {
      const denied = await fetch(`${base}/v1/files/${priv.id}/manifest`);
      assert.equal(denied.status, 403);

      const allowed = await fetch(signed.metadata_url.replace(/^http:\/\/[^/]+/, base));
      assert.equal(allowed.status, 200);

      const signRes = await api(`/v1/files/${priv.id}/sign`, {
        method: 'POST',
        key: owner.key,
        body: { expires_in: 60 },
      });
      const { url } = await signRes.json();
      const u = new URL(url.replace(/^http:\/\/[^/]+/, base));
      const manifest = await fetch(`${base}/v1/files/${priv.id}/manifest?${u.searchParams}`);
      assert.equal(manifest.status, 200);
      const m = await manifest.json();
      assert.ok(m.sources.length >= 1);
      assert.ok(m.sources.every((s) => s.url.includes('sig=')));
      const src = await fetch(m.sources[0].url.replace(/^http:\/\/[^/]+/, base));
      assert.equal(src.status, 200);
    });

    it('multipart sessions honor visibility', async () => {
      const create = await api('/v1/files/multipart', {
        method: 'POST',
        key: owner.key,
        body: { file_name: 'private-parts.bin', visibility: 'private' },
      });
      const { upload_id } = await create.json();
      await api(`/v1/files/multipart/${upload_id}/parts/1`, {
        method: 'PUT',
        key: owner.key,
        form: uploadForm(Buffer.from('private chunk'), 'p1'),
      });
      const complete = await api(`/v1/files/multipart/${upload_id}/complete`, {
        method: 'POST',
        key: owner.key,
      });
      const file = (await complete.json()).file;
      assert.equal(file.visibility, 'private');

      const anon = await fetch(file.url.replace(/^http:\/\/[^/]+/, base));
      assert.equal(anon.status, 403);
    });

    it('PATCH visibility back to public restores open access', async () => {
      const patch = await api(`/v1/files/${priv.id}`, {
        method: 'PATCH',
        key: owner.key,
        body: { visibility: 'public' },
      });
      assert.equal(patch.status, 200);
      assert.equal((await patch.json()).file.visibility, 'public');

      const anon = await fetch(priv.url.replace(/^http:\/\/[^/]+/, base));
      assert.equal(anon.status, 200);
    });

    it('rejects invalid visibility values', async () => {
      const up = await upload(owner.key, Buffer.from('x'), {
        filename: 'x.txt',
        contentType: 'text/plain',
        visibility: 'sorta-private',
      });
      assert.equal(up.status, 400);
      assert.equal((await up.json()).error.code, 'invalid_visibility');
    });
  });

  describe('admin key management', () => {
    it('issues an extra key and revoking it kills access', async () => {
      const issue = await api(`/v1/admin/users/${other.user.id}/api-keys`, {
        method: 'POST',
        admin: true,
        body: { name: 'laptop' },
      });
      assert.equal(issue.status, 201);
      const { api_key } = await issue.json();

      const works = await api('/v1/files/stats/me', { key: api_key.key });
      assert.equal(works.status, 200);

      const revoke = await api(`/v1/admin/api-keys/${api_key.id}`, { method: 'DELETE', admin: true });
      assert.equal(revoke.status, 200);

      const dead = await api('/v1/files/stats/me', { key: api_key.key });
      assert.equal(dead.status, 401);
    });
  });

  describe('download accounting', () => {
    it('buffers download counts and flushes to stats', async () => {
      const file = await uploadOk(other.key, Buffer.from('count me'), {
        filename: 'counter.txt',
        contentType: 'text/plain',
      });
      const url = file.url.replace(/^http:\/\/[^/]+/, base);
      await fetch(url);
      await fetch(url, { headers: { range: 'bytes=0-3' } });

      await new Promise((r) => setTimeout(r, 5500)); // usage buffer flush interval
      const stats = await api('/v1/files/stats/me', { key: other.key });
      assert.equal((await stats.json()).total_downloads >= 2, true);
    });
  });

  describe('batch download', () => {
    it('returns a zip of selected files', async () => {
      const f1 = await uploadOk(owner.key, Buffer.from('aaa'), { filename: 'a.txt', contentType: 'text/plain' });
      const f2 = await uploadOk(owner.key, Buffer.from('bbb'), { filename: 'b.txt', contentType: 'text/plain' });

      const res = await api('/v1/download', {
        method: 'POST',
        key: owner.key,
        body: { file_ids: [f1.id, f2.id] },
      });
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('content-type'), 'application/zip');
      assert.match(res.headers.get('content-disposition'), /files\.zip/);

      const buf = Buffer.from(await res.arrayBuffer());
      assert.ok(buf.length > 0);
      // ZIP magic number: PK\x03\x04
      assert.deepEqual([...buf.subarray(0, 4)], [0x50, 0x4b, 0x03, 0x04]);
    });

    it('rejects empty or oversized arrays', async () => {
      const empty = await api('/v1/download', { method: 'POST', key: owner.key, body: { file_ids: [] } });
      assert.equal(empty.status, 400);

      const big = await api('/v1/download', { method: 'POST', key: owner.key, body: { file_ids: Array(101).fill(crypto.randomUUID()) } });
      assert.equal(big.status, 400);
    });

    it('other users cannot batch-download your files', async () => {
      const f = await uploadOk(owner.key, Buffer.from('priv'), { filename: 'priv.txt', contentType: 'text/plain' });
      const res = await api('/v1/download', { method: 'POST', key: other.key, body: { file_ids: [f.id] } });
      assert.equal(res.status, 404);
    });
  });

  describe('bundles', () => {
    let bundle;
    let bf1, bf2;

    it('creates a bundle', async () => {
      const res = await api('/v1/bundles', {
        method: 'POST',
        key: owner.key,
        body: { name: 'website-assets', description: 'CSS + JS for homepage' },
      });
      assert.equal(res.status, 201);
      bundle = (await res.json()).bundle;
      assert.equal(bundle.name, 'website-assets');
      assert.equal(bundle.description, 'CSS + JS for homepage');
    });

    it('adds files to bundle', async () => {
      bf1 = await uploadOk(owner.key, Buffer.from('body{}'), { filename: 'style.css', contentType: 'text/plain' });
      bf2 = await uploadOk(owner.key, Buffer.from('console.log()'), { filename: 'app.js', contentType: 'text/plain' });

      const res = await api(`/v1/bundles/${bundle.id}/files`, {
        method: 'POST',
        key: owner.key,
        body: { file_ids: [bf1.id, bf2.id] },
      });
      assert.equal(res.status, 201);
      assert.equal((await res.json()).added, 2);
    });

    it('lists bundles with file counts', async () => {
      const res = await api('/v1/bundles', { key: owner.key });
      assert.equal(res.status, 200);
      const list = (await res.json()).bundles;
      const found = list.find((b) => b.id === bundle.id);
      assert.ok(found);
      assert.equal(found.file_count, 2);
      assert.ok(found.total_bytes > 0);
    });

    it('gets bundle details with file list', async () => {
      const res = await api(`/v1/bundles/${bundle.id}`, { key: owner.key });
      assert.equal(res.status, 200);
      const data = (await res.json()).bundle;
      assert.equal(data.files.length, 2);
      assert.ok(data.files.every((f) => f.original_name !== undefined));
    });

    it('downloads bundle as zip', async () => {
      const res = await api(`/v1/bundles/${bundle.id}/download`, { key: owner.key });
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('content-type'), 'application/zip');
      const buf = Buffer.from(await res.arrayBuffer());
      assert.deepEqual([...buf.subarray(0, 4)], [0x50, 0x4b, 0x03, 0x04]);
    });

    it('removes files from bundle', async () => {
      const res = await api(`/v1/bundles/${bundle.id}/files`, {
        method: 'DELETE',
        key: owner.key,
        body: { file_ids: [bf1.id] },
      });
      assert.equal(res.status, 200);
      assert.equal((await res.json()).removed, 1);

      const detail = await api(`/v1/bundles/${bundle.id}`, { key: owner.key });
      const data = (await detail.json()).bundle;
      assert.equal(data.files.length, 1);
      assert.equal(data.files[0].id, bf2.id);
    });

    it('other users cannot see your bundles', async () => {
      const res = await api(`/v1/bundles/${bundle.id}`, { key: other.key });
      assert.equal(res.status, 404);
    });

    it('deletes bundle', async () => {
      const del = await api(`/v1/bundles/${bundle.id}`, { method: 'DELETE', key: owner.key });
      assert.equal(del.status, 204);

      const gone = await api(`/v1/bundles/${bundle.id}`, { key: owner.key });
      assert.equal(gone.status, 404);
    });
  });

  describe('web UI', () => {
    it('serves the UI at /ui', async () => {
      const res = await fetch(`${base}/ui/`);
      assert.equal(res.status, 200);
      const html = await res.text();
      assert.match(html, /File Server/);
      assert.match(html, /<div id="root"><\/div>/);
      assert.match(html, /src="[^"]+\.js"/);
    });
  });
});
