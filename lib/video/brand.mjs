// Brand kit specification. Inspired by shorts-generator (logo/handle/end-card burn-in
// clear of Shorts/Reels UI) and ai-shorts-generator (optional branded outro/end card).

export function buildBrandKit({ logoUrl, handle, endCardText, outroDurationMs = 2000, position = 'bottom-right' } = {}) {
  return {
    version: 1,
    logo: logoUrl ? { url: logoUrl, position, opacity: 0.85, scale: 0.12 } : null,
    handle: handle ? { text: handle.startsWith('@') ? handle : `@${handle}`, position: 'bottom-left', opacity: 0.9 } : null,
    endCard: endCardText ? { text: String(endCardText).slice(0, 120), durationMs: outroDurationMs, background: 'fade-black' } : null,
    watermark: { enabled: !!logoUrl, opacity: 0.6 },
  };
}
