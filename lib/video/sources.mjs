// Clip sourcing. Two paths:
//  (a) licensed / public-domain stock — allowlisted hosts, safe default;
//  (b) watermark-stripped downloads from social sources — HIGH RISK, off by
//      default, requires VILLAGE_VIDEO_WATERMARK_STRIP=1 plus explicit consent.
// Nothing here downloads blindly: fetch happens in the tool layer after the
// security gate, and every URL is host-checked first.

export const LICENSED_SOURCE_HOSTS = [
  'pexels.com', 'images.pexels.com', 'videos.pexels.com',
  'pixabay.com', 'cdn.pixabay.com', 'videos.pexels.com',
  'wikimedia.org', 'upload.wikimedia.org', 'commons.wikimedia.org',
  'archive.org', 'ia800000.us.archive.org',
  'nasa.gov', 'images-assets.nasa.gov',
  'unsplash.com', 'images.unsplash.com',
];

export const WATERMARK_SOURCE_HOSTS = [
  'tiktok.com', 'www.tiktok.com', 'vm.tiktok.com', 'vt.tiktok.com',
  'pinterest.com', 'www.pinterest.com', 'pinimg.com', 'i.pinimg.com',
];

// Hosts that explicitly grant reuse of their clips/packs in derivative edits,
// typically with attribution. These are the legal source for "editing packs"
// (green-screen, VFX, transition templates) — distinct from licensed stock.
// Attribution requirement is per-host; see assertEditPackUrl.
export const EDIT_PACK_HOSTS = [
  { host: 'mixkit.co', attribution: 'appreciated' },
  { host: 'www.mixkit.co', attribution: 'appreciated' },
  { host: 'videvo.net', attribution: 'required' },
  { host: 'www.videvo.net', attribution: 'required' },
  { host: 'coverr.co', attribution: 'appreciated' },
  { host: 'www.coverr.co', attribution: 'appreciated' },
  { host: 'videezy.com', attribution: 'required' },
  { host: 'www.videezy.com', attribution: 'required' },
];

export function isWatermarkStripEnabled() {
  return process.env.VILLAGE_VIDEO_WATERMARK_STRIP === '1' || process.env.VILLAGE_VIDEO_WATERMARK_STRIP === 'true';
}

export function hostOf(url) {
  try { return new URL(url).hostname.toLowerCase(); } catch { return null; }
}

export function matchesHost(host, allowlist) {
  if (!host) return false;
  return allowlist.some((h) => host === h || host.endsWith(`.${h}`));
}

export function assertLicensedUrl(url) {
  if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) throw new Error('url must be http(s)');
  const host = hostOf(url);
  if (!matchesHost(host, LICENSED_SOURCE_HOSTS)) throw new Error(`not a licensed/public-domain source: ${host}`);
  return host;
}

export function assertEditPackUrl(url) {
  if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) throw new Error('url must be http(s)');
  const host = hostOf(url);
  const pack = EDIT_PACK_HOSTS.find((h) => host === h.host || host.endsWith(`.${h.host}`));
  if (pack) return { host, attribution: pack.attribution, source: 'edit-pack' };
  if (matchesHost(host, LICENSED_SOURCE_HOSTS)) return { host, attribution: 'appreciated', source: 'licensed' };
  throw new Error(`not an edit-pack or licensed source: ${host}`);
}

export function assertWatermarkConsent({ consent, consentId, sourceUrl } = {}) {
  if (!isWatermarkStripEnabled()) {
    throw new Error('watermark stripping is disabled; set VILLAGE_VIDEO_WATERMARK_STRIP=1 and record consent');
  }
  if (consent !== true) throw new Error('watermark stripping requires explicit consent');
  if (typeof consentId !== 'string' || consentId.length < 8) throw new Error('consentId required (>=8 chars)');
  const host = hostOf(sourceUrl);
  if (!matchesHost(host, WATERMARK_SOURCE_HOSTS)) throw new Error(`unsupported watermark source: ${host}`);
  return host;
}

export async function recordWatermarkConsent(store, { user = 'anon', sourceUrl, consentId } = {}) {
  const host = hostOf(sourceUrl);
  await store.writeAudit({
    verdict: 'consent',
    tool: 'video_watermark_strip',
    user,
    sourceHost: host,
    consentId: String(consentId).slice(0, 80),
    note: 'user accepted copyright/ToS responsibility for watermark-stripped clip',
  });
}

// Build a numeric-only ffmpeg filter that hides a watermark region.
// `box` is {x,y,w,h} in pixels. mode:
//   'delogo' — ffmpeg interpolates the region (default, least destructive)
//   'crop'   — `box` is the KEPT region (x,y,w,h of the crop window)
//   'blur'   — approximated with delogo (no split/overlay complexity)
export function watermarkFilter({ mode = 'delogo', box } = {}) {
  const { x, y, w, h } = box ?? {};
  for (const [k, v] of Object.entries({ x, y, w, h })) {
    if (!Number.isInteger(v) || v < 0) throw new Error(`box.${k} must be a non-negative integer`);
  }
  if (w < 2 || h < 2) throw new Error('box width/height must be >= 2');
  if (mode === 'crop') return `crop=${w}:${h}:${x}:${y}`;
  if (mode === 'delogo' || mode === 'blur') return `delogo=x=${x}:y=${y}:w=${w}:h=${h}`;
  throw new Error(`unknown watermark mode: ${mode}`);
}

export function sourcingPolicy() {
  return {
    licensed: { enabled: true, hosts: LICENSED_SOURCE_HOSTS },
    editPacks: { enabled: true, hosts: EDIT_PACK_HOSTS.map((h) => h.host), requiresAttribution: true, risk: 'low' },
    watermarkStrip: { enabled: isWatermarkStripEnabled(), hosts: WATERMARK_SOURCE_HOSTS, requiresConsent: true, risk: 'high' },
  };
}
