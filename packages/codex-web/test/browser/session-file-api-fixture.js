import { test as base } from '@playwright/test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { createCodexWebServer } from '../../src/server.ts';
import { loadServiceConfig } from '../../src/config.ts';
import { FileSessionFileStore } from '../../src/session_file_store.ts';

// The UI uses the existing chat fixture, but file requests reach the real API,
// including authentication, scope resolution and filesystem reads.
export const test = base.extend({
  sessionFileApi: async ({}, use) => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'codex-web-browser-files-'));
    const sessions = {};
    let pauseDownload;
    class BrowserFileStore extends FileSessionFileStore {
      async openContent(scope, fileId, options) {
        const content = await super.openContent(scope, fileId, options);
        if (!pauseDownload || options?.preview || options?.range || !content.stream) return content;
        const wait = pauseDownload;
        pauseDownload = null;
        const stream = content.stream;
        return { ...content, stream: Readable.from((async function* () {
          let first = true;
          for await (const chunk of stream) {
            yield chunk;
            if (first) {
              first = false;
              await wait;
            }
          }
        })()) };
      }
    }
    const server = createCodexWebServer({
      config: { ...loadServiceConfig({ homeDir: root, env: {} }), host: '127.0.0.1', port: 0 },
      sessionFileStore: new BrowserFileStore(),
      auth: {
        isConfigured: async () => true,
        verifyToken: async token => token === 'markdown-link-fixture'
          ? { id: 'test-auth', deviceName: 'browser', createdAt: '', lastSeenAt: '' } : null,
        login: async () => { throw new Error('unused'); },
        logout: async () => {},
      },
      runtime: {
        readSession: async id => sessions[id] ?? null,
        readSessionMetadata: async id => sessions[id] ? { ...sessions[id], timeline: [] } : null,
        readSessionTimeline: async id => sessions[id] ?? null,
      },
    });
    try {
      await server.start();
      await use({ root, sessions, baseUrl: server.baseUrl, pauseNextDownload: wait => { pauseDownload = wait; } });
    } finally {
      await server.stop();
      await fs.rm(root, { recursive: true, force: true });
    }
  },
});
