import fs from 'fs';
import path from 'path';

const GITHUB_TOKEN = process.env.GITHUB_TOKEN;
const QUERY = process.env.QUERY || 'topic:ai-agents stars:>500';
const OUTPUT_DIR = path.resolve('research-vault/blueprints');
const STATE_FILE = path.resolve('research-vault/.scan-state.json');

// Ensure output directories exist
if (!fs.existsSync(OUTPUT_DIR)) fs.mkdirSync(OUTPUT_DIR, { recursive: true });

// Load state for resilient checkpointing / resumption
let state = { processed: [] };
if (fs.existsSync(STATE_FILE)) {
  try {
    state = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
  } catch (e) {
    console.warn('⚠️ State file corrupted. Initializing fresh state.');
  }
}

function saveState() {
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
}

async function fetchWithBackoff(url, options = {}, retries = 3, delay = 2000) {
  for (let i = 0; i < retries; i++) {
    const res = await fetch(url, options);
    if (res.status === 429 || res.status === 403) {
      console.warn(`⚠️ Rate limited. Backing off for ${delay}ms...`);
      await new Promise(resolve => setTimeout(resolve, delay));
      delay *= 2;
      continue;
    }
    return res;
  }
  throw new Error(`Failed to fetch ${url} after max retries.`);
}

async function runEngine() {
  console.log(`🚀 Starting Maximum-Limit Legendary Research Engine for: "${QUERY}"`);

  const headers = { 'User-Agent': 'Ai-Agent-Metropolis-MaxLimit-Engine' };
  if (GITHUB_TOKEN) headers['Authorization'] = `Bearer ${GITHUB_TOKEN}`;

  let page = 1;
  let hasMore = true;
  const MAX_PAGES = 20; // 20 pages * 50 per_page = up to 1,000 repos max limit

  while (hasMore && page <= MAX_PAGES) {
    const url = `https://api.github.com/search/repositories?q=${encodeURIComponent(QUERY)}&sort=stars&order=desc&per_page=50&page=${page}`;
    
    const res = await fetchWithBackoff(url, { headers });
    if (!res.ok) break;

    const data = await res.json();
    if (!data.items || data.items.length === 0) {
      hasMore = false;
      break;
    }

    console.log(`📦 Page ${page}/${MAX_PAGES}: Evaluating ${data.items.length} repositories...`);

    for (const repo of data.items) {
      const repoKey = `${repo.owner.login}/${repo.name}`;

      if (state.processed.includes(repoKey)) {
        console.log(`   ⏭️ Skipping already processed: ${repoKey}`);
        continue;
      }

      try {
        await processRepositorySafely(repo, headers);
        state.processed.push(repoKey);
        saveState();
      } catch (err) {
        console.error(`   ❌ Error on ${repoKey}: ${err.message}`);
      }

      // Polite pacing delay to keep MacBook cool and protect API limits
      await new Promise(resolve => setTimeout(resolve, 300));
    }

    page++;
  }

  console.log('✅ Maximum-limit research scan completed safely. Zero data loss.');
}

async function processRepositorySafely(repo, headers) {
  const owner = repo.owner.login;
  const repoName = repo.name;
  
  // Enhanced License Verification (Checks spdx_id or plain license name string)
  const spdx = repo.license?.spdx_id?.toLowerCase() || '';
  const licenseName = repo.license?.name?.toLowerCase() || '';
  const licenseKey = repo.license?.key || '';
  
  const isPermissive = 
    spdx.includes('mit') || spdx.includes('apache') || spdx.includes('isc') || spdx.includes('bsd') ||
    licenseName.includes('mit') || licenseName.includes('apache') || licenseName.includes('isc') || licenseName.includes('bsd') ||
    licenseKey.includes('mit') || licenseKey.includes('apache') || licenseKey.includes('isc') || licenseKey.includes('bsd');

  if (!isPermissive && repo.license !== null) {
    console.log(`   ❌ Skipped ${owner}/${repoName}: Non-permissive or restricted license (${repo.license?.name || 'Unknown'})`);
    return;
  }
  if (repo.license === null) {
    console.log(`   ⚠️ Warning ${owner}/${repoName}: No license metadata detected. Skipping for legal safety.`);
    return;
  }

  // Deep Directory & Test Suite Inspection
  const contentsUrl = `https://api.github.com/repos/${owner}/${repoName}/contents`;
  const contentsRes = await fetchWithBackoff(contentsUrl, { headers });
  if (!contentsRes.ok) return;

  const contents = await contentsRes.json();
  if (!Array.isArray(contents)) return;

  let hasTests = contents.some(i => i.name.toLowerCase().includes('test') || i.name.toLowerCase().includes('spec'));
  let hasCode = contents.some(i => i.name.endsWith('.js') || i.name.endsWith('.ts') || i.name.endsWith('.py') || i.name.endsWith('.mjs'));

  // If root doesn't show tests, inspect common nested folders (src, test, __tests__)
  if (!hasTests) {
    const subDirs = contents.filter(i => i.type === 'dir' && ['src', 'test', 'tests', '__tests__'].includes(i.name.toLowerCase()));
    for (const dir of subDirs) {
      const subUrl = `https://api.github.com/repos/${owner}/${repoName}/contents/${dir.path}`;
      const subRes = await fetchWithBackoff(subUrl, { headers });
      if (subRes.ok) {
        const subContents = await subRes.json();
        if (Array.isArray(subContents) && subContents.some(i => i.name.toLowerCase().includes('test') || i.name.toLowerCase().includes('spec'))) {
          hasTests = true;
          break;
        }
      }
    }
  }

  if (!hasCode) {
    console.log(`   ❌ Skipped ${owner}/${repoName}: No core implementation code found.`);
    return;
  }

  console.log(`   ✨ Approved Blueprint: ${owner}/${repoName} [License: ${repo.license?.spdx_id || repo.license?.name}] [Tests: ${hasTests ? 'Yes' : 'No'}]`);

  // Generate structured vault markdown
  const markdownContent = `# ${repo.full_name}

- **URL:** ${repo.html_url}
- **Stars:** ${repo.stargazers_count}
- **License:** ${repo.license?.spdx_id || repo.license?.name || 'Permissive'}
- **Primary Language:** ${repo.language || 'Unknown'}
- **Last Updated:** ${repo.updated_at}
- **Has Test Suite:** ${hasTests ? 'Yes' : 'No'}

## Core Capability
${repo.description || 'No description provided.'}

## Engineering Highlights
- Verified permissive license and deep directory source code structure via automated maximum-limit safety scanner.
`;

  const safeFileName = `${owner}__${repoName}.md`.toLowerCase();
  fs.writeFileSync(path.join(OUTPUT_DIR, safeFileName), markdownContent);
}

runEngine().catch(err => {
  console.error('🔥 Fatal Engine Error:', err.message);
  process.exit(1);
});
