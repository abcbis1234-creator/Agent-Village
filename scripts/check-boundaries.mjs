// Architectural boundary gate (Law E1).
// Enforces layering: orchestrator → (security, memory, tools, evolution) → (video, protocol) → server
// Fails CI on any violation. 0% false positives target (GyroCompass).

import { readFile, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = resolve(fileURLToPath(new URL('.', import.meta.url)));
const ROOT = resolve(__dirname, '..');
const LIB = join(ROOT, 'lib');

const LAYERS = [
  { name: 'core', dirs: ['lib'], allowedImports: ['lib'] },
  { name: 'security', dirs: ['lib/security*.mjs', 'lib/policy.mjs', 'lib/signature.mjs'], allowedImports: ['lib', 'lib/evolution'] },
  { name: 'memory', dirs: ['lib/memory*.mjs', 'lib/archivist.mjs', 'lib/graph-memory.mjs', 'lib/memory-router.mjs'], allowedImports: ['lib', 'lib/evolution'] },
  { name: 'tools', dirs: ['lib/tools.mjs', 'lib/video/tools.mjs'], allowedImports: ['lib', 'lib/evolution'] },
  { name: 'evolution', dirs: ['lib/evolution'], allowedImports: ['lib'] },
  { name: 'video', dirs: ['lib/video'], allowedImports: ['lib', 'lib/evolution'] },
  { name: 'protocol', dirs: ['lib/protocol'], allowedImports: ['lib'] },
  { name: 'orchestrator', dirs: ['lib/orchestrator.mjs', 'lib/agents.mjs', 'lib/scout.mjs', 'lib/verifier.mjs', 'lib/synthesizer.mjs', 'lib/critic.mjs', 'lib/budget.mjs', 'lib/skills.mjs', 'lib/telemetry.mjs', 'lib/orchestration-score.mjs', 'lib/circuit-breaker.mjs', 'lib/liveness.mjs'], allowedImports: ['lib', 'lib/evolution'] },
  { name: 'server', dirs: ['server.mjs', 'bin/*.mjs', 'public/*.js'], allowedImports: ['lib', 'lib/evolution'] },
];

function layerFor(file) {
  const rel = file.replace(ROOT + '/', '');
  for (const layer of LAYERS) {
    for (const pattern of layer.dirs) {
      const regex = new RegExp('^' + pattern.replace(/\*/g, '.*') + '$');
      if (regex.test(rel)) return layer;
    }
  }
  return null;
}

async function findJsFiles(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = [];
  for (const e of entries) {
    if (e.isDirectory() && !e.name.startsWith('.') && e.name !== 'node_modules') {
      files.push(...await findJsFiles(join(dir, e.name)));
    } else if (e.isFile() && (e.name.endsWith('.mjs') || e.name.endsWith('.js'))) {
      files.push(join(dir, e.name));
    }
  }
  return files;
}

function extractImports(content) {
  const imports = [];
  for (const line of content.split('\n')) {
    const m = line.match(/^\s*import\s+.*\s+from\s+['"]([^'"]+)['"]/);
    if (m) imports.push(m[1]);
  }
  return imports;
}

async function check() {
  const files = await findJsFiles(LIB);
  files.push(...(await findJsFiles(ROOT)).filter((f) => f.endsWith('.mjs') || f.endsWith('.js')));
  const violations = [];

  for (const file of files) {
    const layer = layerFor(file);
    if (!layer) continue;
    const content = await readFile(file, 'utf8');
    const imports = extractImports(content);
    for (const imp of imports) {
      if (imp.startsWith('.') || imp.startsWith('node:') || !imp.includes('/')) continue;
      let allowed = false;
      for (const allowedPattern of layer.allowedImports) {
        const regex = new RegExp('^' + allowedPattern.replace(/\*/g, '.*') + '$');
        if (regex.test(imp) || imp.startsWith(allowedPattern.replace('*', ''))) {
          allowed = true;
          break;
        }
      }
      if (!allowed) {
        violations.push({ file: file.replace(ROOT + '/', ''), layer: layer.name, import: imp, allowed: layer.allowedImports });
      }
    }
  }

  if (violations.length) {
    console.error('ARCHITECTURAL BOUNDARY VIOLATIONS:');
    for (const v of violations) {
      console.error(`  ${v.file} (${v.layer}) imports ${v.import} — allowed: ${v.allowed.join(', ')}`);
    }
    process.exit(1);
  }
  console.log('Architectural boundaries OK');
}

check().catch((e) => { console.error(e); process.exit(1); });
