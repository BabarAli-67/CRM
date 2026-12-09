/**
 * Shared helpers for viewing / downloading Tech monthly report PDFs
 * (API blobs, http(s) URLs, blob: URLs, and data:/base64 payloads).
 */

export const sanitizePdfFilename = (report, fallback = 'monthly-report.pdf') => {
  const raw =
    report?.originalName ||
    (report?.title ? `${String(report.title).trim()}.pdf` : '') ||
    report?.storedFilename ||
    fallback;
  const cleaned = String(raw)
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return fallback;
  return /\.pdf$/i.test(cleaned) ? cleaned : `${cleaned}.pdf`;
};

/** Prefer inline / remote URL fields when present on a report row. */
export const resolveInlineReportSource = (report) => {
  const candidates = [
    report?.dataUrl,
    report?.data,
    report?.url,
    report?.fileUrl,
    report?.downloadUrl,
    report?.href,
  ];
  for (const value of candidates) {
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return null;
};

const messageFromJsonBlob = async (blob, fallback) => {
  try {
    const text = await blob.text();
    const parsed = JSON.parse(text);
    if (parsed?.message) return String(parsed.message);
  } catch {
    // ignore parse failures
  }
  return fallback;
};

/** Normalize any Blob into an application/pdf Blob or throw a clear Error. */
export const ensurePdfBlob = async (blob) => {
  if (!(blob instanceof Blob)) {
    throw new Error('Report file URL or data is missing.');
  }
  if (blob.size === 0) {
    throw new Error('PDF file is empty or missing.');
  }

  const type = String(blob.type || '').toLowerCase();
  if (type.includes('json') || type.startsWith('text/')) {
    throw new Error(
      await messageFromJsonBlob(blob, 'Failed to load monthly report PDF.')
    );
  }

  if (type.includes('pdf')) return blob;
  return new Blob([blob], { type: 'application/pdf' });
};

export const blobFromInlineSource = async (source) => {
  if (typeof source !== 'string' || !source.trim()) {
    throw new Error('Report file URL or data is missing.');
  }
  const trimmed = source.trim();

  if (trimmed.startsWith('data:')) {
    const response = await fetch(trimmed);
    if (!response.ok) {
      throw new Error('Failed to decode embedded PDF data.');
    }
    return response.blob();
  }

  if (trimmed.startsWith('blob:')) {
    const response = await fetch(trimmed);
    if (!response.ok) {
      throw new Error('Failed to open temporary PDF link.');
    }
    return response.blob();
  }

  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const response = await fetch(trimmed, { credentials: 'include' });
      if (!response.ok) {
        throw new Error('Failed to fetch PDF from URL.');
      }
      return response.blob();
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('Failed')) throw err;
      throw new Error(
        'Could not download this PDF URL (possible cross-origin block). Try View instead.'
      );
    }
  }

  // Raw base64 without data: prefix
  if (/^[A-Za-z0-9+/=\s]+$/.test(trimmed) && trimmed.length > 64) {
    const dataUrl = `data:application/pdf;base64,${trimmed.replace(/\s+/g, '')}`;
    const response = await fetch(dataUrl);
    if (!response.ok) {
      throw new Error('Failed to decode base64 PDF data.');
    }
    return response.blob();
  }

  throw new Error('Unsupported PDF source format.');
};

/**
 * View in a new tab or trigger a real file download.
 * Pass a synchronously opened `previewWindow` (about:blank) to avoid popup blockers.
 */
export const openOrDownloadPdfBlob = async ({
  blob,
  filename,
  download = false,
  previewWindow = null,
}) => {
  const pdfBlob = await ensurePdfBlob(blob);
  const objectUrl = URL.createObjectURL(pdfBlob);
  const safeName = sanitizePdfFilename({ originalName: filename });

  try {
    if (download) {
      const anchor = document.createElement('a');
      anchor.href = objectUrl;
      anchor.download = safeName;
      anchor.rel = 'noopener';
      anchor.style.display = 'none';
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      return;
    }

    if (previewWindow && !previewWindow.closed) {
      previewWindow.location.href = objectUrl;
      return;
    }

    const opened = window.open(objectUrl, '_blank', 'noopener,noreferrer');
    if (!opened) {
      throw new Error('Pop-up blocked. Allow pop-ups to view the PDF.');
    }
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 120_000);
  }
};
