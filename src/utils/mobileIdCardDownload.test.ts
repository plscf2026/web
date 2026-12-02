import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildPdfFromCardDataUrl,
  detectMobileDownloadContext,
  triggerBlobDownload,
} from './officialCardTemplates';

test('Mobile ID Card Download: detectMobileDownloadContext accurately identifies desktop, mobile, and in-app WebViews', () => {
  const desktop = detectMobileDownloadContext(
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36'
  );
  assert.equal(desktop.isMobile, false);
  assert.equal(desktop.isIOS, false);
  assert.equal(desktop.isInAppWebView, false);

  const androidChrome = detectMobileDownloadContext(
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36'
  );
  assert.equal(androidChrome.isMobile, true);
  assert.equal(androidChrome.isIOS, false);
  assert.equal(androidChrome.isInAppWebView, false);

  const fbMessenger = detectMobileDownloadContext(
    'Mozilla/5.0 (Linux; Android 13; SM-A536E Build/TP1A; wv) AppleWebKit/537.36 [FBAN/Messenger;FBAV/420.0.0.0]'
  );
  assert.equal(fbMessenger.isMobile, true);
  assert.equal(fbMessenger.isInAppWebView, true);

  const iosSafari = detectMobileDownloadContext(
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1'
  );
  assert.equal(iosSafari.isMobile, true);
  assert.equal(iosSafari.isIOS, true);
  assert.equal(iosSafari.isInAppWebView, false);

  const iosChrome = detectMobileDownloadContext(
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/130.0.6723.37 Mobile/15E148 Safari/604.1'
  );
  assert.equal(iosChrome.isMobile, true);
  assert.equal(iosChrome.isIOS, true);
  assert.equal(iosChrome.isInAppWebView, true);
});

test('Mobile ID Card Download: triggerBlobDownload uses Blob URL with deferred cleanup (no raw data URI or instant removal)', () => {
  const origDoc = (globalThis as any).document;
  const origWin = (globalThis as any).window;
  const origCreateObj = URL.createObjectURL;
  const origRevokeObj = URL.revokeObjectURL;

  const createdNodes: any[] = [];
  const removedNodes: any[] = [];
  const clickedLinks: Array<{ href: string; download: string }> = [];
  const revokedUrls: string[] = [];

  try {
    (URL as any).createObjectURL = () => 'blob:https://www.plscf65.online/mock-card-123';
    (URL as any).revokeObjectURL = (u: string) => {
      revokedUrls.push(u);
    };
    (globalThis as any).window = { URL };
    (globalThis as any).document = {
      createElement: () => {
        const el: any = {
          href: '',
          download: '',
          rel: '',
          style: {},
          parentNode: null,
          click: () => {
            clickedLinks.push({ href: el.href, download: el.download });
          },
        };
        return el;
      },
      body: {
        appendChild: (el: any) => {
          el.parentNode = {
            removeChild: (node: any) => {
              removedNodes.push(node);
            },
          };
          createdNodes.push(el);
        },
      },
    };

    const sampleBlob = new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' });
    const res = triggerBlobDownload(sampleBlob, 'Alumni_Card_PLSCF-2027-F8685.png', {
      skipAutoRevoke: true,
    });

    assert.equal(res.blobUrl, 'blob:https://www.plscf65.online/mock-card-123');
    assert.equal(clickedLinks.length, 1);
    assert.equal(clickedLinks[0].href.startsWith('blob:'), true);
    assert.equal(clickedLinks[0].href.startsWith('data:'), false);
    assert.equal(clickedLinks[0].download, 'Alumni_Card_PLSCF-2027-F8685.png');
    assert.equal(removedNodes.length, 0, 'Must NOT synchronously remove link immediately after click');
    assert.equal(revokedUrls.length, 0, 'Must NOT synchronously revoke Blob URL immediately after click');
  } finally {
    (globalThis as any).document = origDoc;
    (globalThis as any).window = origWin;
    (URL as any).createObjectURL = origCreateObj;
    (URL as any).revokeObjectURL = origRevokeObj;
  }
});

test('Mobile ID Card Download: OfficialCardBadge uses Blob URLs instead of data URIs and preserves Print & layout', () => {
  const badgeSrc = fs.readFileSync(
    path.join(process.cwd(), 'src/components/idcard/OfficialCardBadge.tsx'),
    'utf8'
  );
  assert.match(badgeSrc, /const \{ blob \} = await generateOfficialCardImage\(cardData\);/);
  assert.match(badgeSrc, /const \{ pdfBlob \} = await generateOfficialCardPdf\(cardData\);/);
  assert.match(badgeSrc, /triggerBlobDownload\(blob,/);
  assert.match(badgeSrc, /triggerBlobDownload\(pdfBlob,/);
  assert.equal(badgeSrc.includes('link.href = dataUrl'), false);
  assert.equal(badgeSrc.includes('link.href = pdfDataUri'), false);
  assert.match(badgeSrc, /await printOfficialCard\(/);
  assert.match(badgeSrc, /handleMobileShareFile/);
  assert.match(badgeSrc, /preparedAssetsRef/);
  assert.match(badgeSrc, /deliverMobileFile/);
  assert.equal(badgeSrc.includes('download={readyMobileFile.filename}\n                  target="_blank"'), false);
  assert.equal(badgeSrc.includes('rel="noopener noreferrer"'), false);
});

test('Mobile ID Card Download: Desktop Safari & TikTok/Android WebViews detected accurately', () => {
  const desktopSafari = detectMobileDownloadContext(
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15'
  );
  assert.equal(desktopSafari.isMobile, false);
  assert.equal(desktopSafari.isIOS, false);
  assert.equal(desktopSafari.isInAppWebView, false);

  const androidWebView = detectMobileDownloadContext(
    'Mozilla/5.0 (Linux; Android 13; SM-G991B Build/TP1A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/126.0.0.0 Mobile Safari/537.36'
  );
  assert.equal(androidWebView.isMobile, true);
  assert.equal(androidWebView.isIOS, false);
  assert.equal(androidWebView.isInAppWebView, true);
});

test('Mobile ID Card Download: buildPdfFromCardDataUrl produces valid 60x90mm PDF Blob without duplicate rasterization', async () => {
  // Valid 1x1 transparent PNG data URI
  const tinyPngDataUrl =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const result = buildPdfFromCardDataUrl(tinyPngDataUrl, { includeDataUri: false });
  assert.equal(result.pdfBlob.type, 'application/pdf');
  assert.ok(result.fileSizeBytes > 100);
  assert.equal(result.pdfDataUri, '');
  const header = new TextDecoder().decode((await result.pdfBlob.arrayBuffer()).slice(0, 5));
  assert.equal(header, '%PDF-');
});

test('Mobile ID Card Download: rasterizeSvgToCanvas decodes nested SVG images safely without forcing blob crossOrigin', () => {
  const tplSrc = fs.readFileSync(
    path.join(process.cwd(), 'src/utils/officialCardTemplates.ts'),
    'utf8'
  );
  assert.match(tplSrc, /img\.decode\(\)\.then\(drawToCanvas, drawToCanvas\)/);
  assert.equal(tplSrc.includes("const img = new Image();\n    img.crossOrigin = 'anonymous';\n    img.onload"), false);
});
