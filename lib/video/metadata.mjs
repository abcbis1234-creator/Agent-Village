// Per-platform metadata generator. Inspired by ai-shorts-generator (per-platform
// titles/descriptions/hashtags) and openshorts (AI titles, thumbnails, descriptions
// with chapters, one-click publish).

const PLATFORM_LIMITS = {
  tiktok: { titleMax: 150, descMax: 2200, hashtags: 8, aspect: '9:16' },
  reels: { titleMax: 125, descMax: 2200, hashtags: 10, aspect: '9:16' },
  shorts: { titleMax: 100, descMax: 5000, hashtags: 15, aspect: '9:16' },
  youtube: { titleMax: 100, descMax: 5000, hashtags: 15, aspect: '16:9' },
};

export function buildMetadata({ title = '', topic = '', platform = 'tiktok', tags = [] } = {}) {
  const lim = PLATFORM_LIMITS[platform] ?? PLATFORM_LIMITS.tiktok;
  const baseTitle = String(title || topic || 'Untitled').slice(0, lim.titleMax);
  const hashtagList = Array.from(new Set([
    ...tags.map((t) => String(t).replace(/^#/, '').toLowerCase()),
    ...String(topic).toLowerCase().split(/\s+/).filter((w) => w.length > 3).slice(0, 5),
  ])).slice(0, lim.hashtags).map((t) => `#${t}`);
  const description = `${String(topic).slice(0, 200)}\n\n${hashtagList.join(' ')}`.slice(0, lim.descMax);
  return {
    platform,
    aspect: lim.aspect,
    title: baseTitle,
    description,
    hashtags: hashtagList,
    thumbnailSpec: {
      aspect: lim.aspect,
      textOverlay: baseTitle.slice(0, 40),
      safeZone: 'center',
    },
  };
}

export function listPlatforms() {
  return Object.keys(PLATFORM_LIMITS);
}
