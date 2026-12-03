
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { saveFileToDevice } from '../../src/utils/fileDownloader';
import { Capacitor } from '@capacitor/core';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';

vi.mock('@capacitor/core', () => ({
  Capacitor: {
    isNativePlatform: vi.fn(),
    isPluginAvailable: vi.fn()
  }
}));

vi.mock('@capacitor/filesystem', () => ({
  Filesystem: {
    writeFile: vi.fn()
  },
  Directory: {
    Documents: 'DOCUMENTS',
    Cache: 'CACHE'
  }
}));

vi.mock('@capacitor/share', () => ({
  Share: {
    share: vi.fn()
  }
}));

describe('Unified File Downloader (saveFileToDevice)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    globalThis.URL.createObjectURL = vi.fn().mockReturnValue('blob:mock-url');
    globalThis.URL.revokeObjectURL = vi.fn();
  });

  it('triggers browser DOM download when running on web platform', async () => {
    vi.mocked(Capacitor.isNativePlatform).mockReturnValue(false);

    const appendChildSpy = vi.spyOn(document.body, 'appendChild');
    const removeChildSpy = vi.spyOn(document.body, 'removeChild');

    const result = await saveFileToDevice('test.json', '{"hello":"world"}', 'application/json');

    expect(result.success).toBe(true);
    expect(result.saveMethod).toBe('BROWSER_DOWNLOAD');
    expect(result.fallbackFromNative).toBe(false);
    expect(appendChildSpy).toHaveBeenCalled();
    expect(removeChildSpy).toHaveBeenCalled();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:mock-url');
    expect(Filesystem.writeFile).not.toHaveBeenCalled();
  });

  it('writes to Capacitor Filesystem when running on native platform', async () => {
    vi.mocked(Capacitor.isNativePlatform).mockReturnValue(true);
    vi.mocked(Filesystem.writeFile).mockResolvedValue({ uri: 'file:///storage/emulated/0/Documents/VWS_Backups/test.xlsx' });

    const dummyBuffer = new Uint8Array([1, 2, 3, 4]).buffer;
    const result = await saveFileToDevice('test.xlsx', dummyBuffer, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');

    expect(result.success).toBe(true);
    expect(result.saveMethod).toBe('NATIVE_FILESYSTEM');
    expect(result.fallbackFromNative).toBe(false);
    expect(result.path).toBe('file:///storage/emulated/0/Documents/VWS_Backups/test.xlsx');
    expect(Filesystem.writeFile).toHaveBeenCalledWith(expect.objectContaining({
      path: 'VWS_Backups/test.xlsx',
      directory: Directory.Documents,
      recursive: true
    }));
  });

  it('truthfully reports browser fallback when native Filesystem write throws and avoids leaking contents to logs', async () => {
    vi.mocked(Capacitor.isNativePlatform).mockReturnValue(true);
    vi.mocked(Filesystem.writeFile).mockRejectedValue(new Error('Permission denied'));

    const appendChildSpy = vi.spyOn(document.body, 'appendChild');
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const secretMarker = '{"backup":"SENSITIVE_TEST_MARKER_DO_NOT_LOG"}';
    const result = await saveFileToDevice('test.json', secretMarker, 'application/json');

    expect(result.success).toBe(true);
    expect(result.saveMethod).toBe('BROWSER_DOWNLOAD');
    expect(result.fallbackFromNative).toBe(true);
    expect(result.nativeError).toContain('Permission denied');
    expect(result.path).toBeUndefined();
    expect(appendChildSpy).toHaveBeenCalled();
    expect(warnSpy.mock.calls.flat().join(' ')).not.toContain('SENSITIVE_TEST_MARKER_DO_NOT_LOG');
    warnSpy.mockRestore();
  });

  it('saves PDF and triggers native Share sheet on Android when shareAfterSave is true', async () => {
    vi.mocked(Capacitor.isNativePlatform).mockReturnValue(true);
    vi.mocked(Filesystem.writeFile).mockResolvedValue({
      uri: 'file:///storage/emulated/0/Documents/VWS_Backups/VWS_Financial_Report_2026-01-01_to_2026-12-31.pdf'
    });
    vi.mocked(Share.share).mockResolvedValue({ activityType: 'com.adobe.reader' });

    const dummyPdf = new Uint8Array([37, 80, 68, 70]).buffer;
    const result = await saveFileToDevice(
      'VWS_Financial_Report_2026-01-01_to_2026-12-31.pdf',
      dummyPdf,
      'application/pdf',
      { shareAfterSave: true, shareTitle: 'VWS Financial Report' }
    );

    expect(result.success).toBe(true);
    expect(result.saveMethod).toBe('NATIVE_FILESYSTEM');
    expect(result.shared).toBe(true);
    expect(result.shareCancelled).toBe(false);
    expect(Share.share).toHaveBeenCalledWith(
      expect.objectContaining({
        url: 'file:///storage/emulated/0/Documents/VWS_Backups/VWS_Financial_Report_2026-01-01_to_2026-12-31.pdf',
        title: 'VWS Financial Report'
      })
    );
  });

  it('handles native share cancellation without failing an already-saved file and rejects path traversal filenames', async () => {
    vi.mocked(Capacitor.isNativePlatform).mockReturnValue(true);
    vi.mocked(Filesystem.writeFile).mockResolvedValue({
      uri: 'file:///storage/emulated/0/Documents/VWS_Backups/report.pdf'
    });
    vi.mocked(Share.share).mockRejectedValue(new Error('Share canceled'));

    const resCancelled = await saveFileToDevice('report.pdf', new Uint8Array([1, 2]).buffer, 'application/pdf', {
      shareAfterSave: true
    });
    expect(resCancelled.success).toBe(true);
    expect(resCancelled.saveMethod).toBe('NATIVE_FILESYSTEM');
    expect(resCancelled.shared).toBe(false);
    expect(resCancelled.shareCancelled).toBe(true);

    for (const unsafe of ['../secret.json', 'sub/file.json', '..\\evil.txt', '']) {
      const badRes = await saveFileToDevice(unsafe, '{}', 'application/json');
      expect(badRes.success).toBe(false);
      expect(badRes.saveMethod).toBe('NONE');
    }
  });
});
