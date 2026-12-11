// Uploaded files are checked by their real content (the first bytes), not by the name or the
// type the sender claims. Only JPEG, PNG, WebP and (for papers) PDF are accepted.
export type FileKind = { mime: 'image/jpeg' | 'image/png' | 'image/webp' | 'application/pdf'; ext: string };

export function sniff(b: Uint8Array): FileKind | null {
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { mime: 'image/jpeg', ext: 'jpg' };
  if (b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return { mime: 'image/png', ext: 'png' };
  if (b.length > 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return { mime: 'image/webp', ext: 'webp' };
  if (b.length > 5 && b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46 && b[4] === 0x2d) return { mime: 'application/pdf', ext: 'pdf' };
  return null;
}

/** Decodes a data: URL and checks it. Returns the bytes and their real kind, or an error message. */
export function decodeUpload(dataUrl: unknown, opts: { maxBytes: number; allowPdf?: boolean }): { bytes: Uint8Array; kind: FileKind } | { error: string } {
  const m = /^data:[\w/+.-]{3,40};base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl ?? ''));
  if (!m) return { error: 'Send the file as a photo or PDF' };
  if (m[1].length * 0.75 > opts.maxBytes + 4) return { error: `Each file must be under ${Math.round(opts.maxBytes / 1048576)} MB` };
  let bytes: Uint8Array;
  try {
    bytes = Uint8Array.from(atob(m[1]), (c) => c.charCodeAt(0));
  } catch {
    return { error: 'That file could not be read' };
  }
  const kind = sniff(bytes);
  if (!kind || (kind.mime === 'application/pdf' && !opts.allowPdf)) return { error: opts.allowPdf ? 'Files must be JPEG, PNG, WebP or PDF' : 'Photos must be JPEG, PNG or WebP' };
  return { bytes, kind };
}
