
import '@testing-library/jest-dom';
import * as fs from 'fs';
import * as path from 'path';

const originalFetch = globalThis.fetch?.bind(globalThis);

if (typeof globalThis.fetch === 'function') {
  globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const fontMatch = urlStr.match(/\/fonts\/(calibri\.ttf|calibrib\.ttf)$/i);
    if (fontMatch) {
      const fontPath = path.resolve(process.cwd(), 'public', 'fonts', fontMatch[1]);
      if (fs.existsSync(fontPath)) {
        const fileBuffer = fs.readFileSync(fontPath);
        return new Response(new Uint8Array(fileBuffer), {
          status: 200,
          headers: { 'Content-Type': 'font/ttf' }
        });
      }
    }
    if (originalFetch) {
      return originalFetch(input, init);
    }
    throw new Error(`Fetch not available for ${urlStr}`);
  };
}
