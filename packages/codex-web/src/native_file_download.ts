import type { IncomingMessage } from 'node:http';

// RFC 6750 section 2.2: a native form can carry the same bearer credential
// in its body. This transport is restricted to file downloads; it neither
// creates a public URL nor grants any new file/session access.
export function isNativeFileDownload(method: string, pathname: string): boolean {
  return method === 'POST' && /^\/api\/(?:admin\/)?sessions\/[^/]+\/files\/[^/]+\/download$/u.test(pathname);
}

function formError(statusCode: number, code: string): Error {
  return Object.assign(new Error('The download request could not be authenticated.'), { statusCode, code });
}

export async function readNativeFileDownloadToken(request: IncomingMessage): Promise<string> {
  if (!/^application\/x-www-form-urlencoded(?:\s*;|$)/iu.test(request.headers['content-type'] || '')
    || request.headers.authorization) throw formError(400, 'invalid_download_form');
  const limit = 4096;
  const length = Number(request.headers['content-length']);
  if (Number.isFinite(length) && length > limit) throw formError(413, 'payload_too_large');
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += bytes.byteLength;
    if (size > limit) throw formError(413, 'payload_too_large');
    chunks.push(bytes);
  }
  const fields = new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
  const tokens = fields.getAll('access_token');
  if (tokens.length !== 1 || !tokens[0] || [...fields.keys()].some(key => key !== 'access_token')) {
    throw formError(400, 'invalid_download_form');
  }
  return tokens[0];
}
