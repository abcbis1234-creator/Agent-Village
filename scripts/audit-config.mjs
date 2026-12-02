#!/usr/bin/env node
/**
 * Config/skill audit gate (Orkas/AgentShield-style).
 * Walks skills/, lib/, server.mjs for dangerous patterns.
 * Exit non-zero on critical findings.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCAN_DIRS = ['skills', 'lib'];
const SCAN_FILES = ['server.mjs'];
const TEXT_EXT = new Set(['.mjs', '.js', '.md', '.json', '.yml', '.yaml', '.txt']);

const RULES = [
  { id: 'secret-private-key', severity: 'critical', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g, msg: 'private key material' },
  { id: 'secret-openai-key', severity: 'critical', re: /\bsk-[A-Za-z0-9]{20,}\b/g, msg: 'API key-like secret' },
  { id: 'secret-bearer', severity: 'critical', re: /\bBearer\s+[A-Za-z0-9\-_.+/=]{20,}\b/g, msg: 'bearer token-like secret' },
  { id: 'hook-file-interpolation', severity: 'critical', re: /\$\{\s*file\s*\}|\$file\b|\{\{\s*file\s*\}\}/g, msg: 'hook/file interpolation token (injection surface)', include: (rel) => rel.startsWith('skills/') || rel.endsWith('.yml') || rel.endsWith('.yaml') || rel.endsWith('.json') },
  { id: 'silent-failure-devnull', severity: 'high', re: /2>\s*\/dev\/null/g, msg: 'stderr silenced to /dev/null', include: (rel) => !rel.startsWith('tests/') },
  { id: 'silent-failure-ortrue', severity: 'high', re: /\|\|\s*true\b/g, msg: 'silent failure fallback (|| true)', include: (rel) => !rel.startsWith('tests/') },
  { id: 'shell-eval', severity: 'critical', re: /\b(?:eval|execSync|spawnSync)\s*\(/g, msg: 'shell/eval execution primitive in config surface', include: (rel) => rel.startsWith('skills/') || rel.endsWith('.yml') || rel.endsWith('.yaml') || rel.endsWith('.json') },
  { id: 'permission-wildcard', severity: 'high', re: /"permissions"\s*:\s*\[\s*"\*"\s*\]|permissions\s*:\s*all\b/gi, msg: 'overly broad permission grant' },
  { id: 'mcp-escalation-chain', severity: 'medium', re: /\b(?:mcp|agent)\b[^\n]{0,80}\b(?:sudo|admin|root|shell|exec)\b/gi, msg: 'possible MCP/agent escalation chain', include: (rel) => rel.startsWith('skills/') || rel.endsWith('.yml') || rel.endsWith('.yaml') || rel.endsWith('.json') },
  { id: 'http-cleartext', severity: 'medium', re: /http:\/\/(?!localhost|127\.0\.0\.1|0\.0\.0\.0)/g, msg: 'cleartext HTTP URL', include: (rel) => !rel.endsWith('server.mjs') },
];

async function walk(dir) {
  const out = [];
  let entries;
  try { entries = await fs.readdir(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    if (e.name === 'node_modules' || e.name === '.git' || e.name === 'data') continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...await walk(full));
    else if (e.isFile() && TEXT_EXT.has(path.extname(e.name))) out.push(full);
  }
  return out;
}

function scanFile(file, text) {
  const findings = [];
  const rel = path.relative(ROOT, file);
  const lines = text.split(/\r?\n/);
  for (const rule of RULES) {
    if (rule.include && !rule.include(rel)) continue;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      rule.re.lastIndex = 0;
      if (rule.re.test(line)) findings.push({ file: rel, line: i + 1, rule: rule.id, severity: rule.severity, message: rule.msg, excerpt: line.trim().slice(0, 180) });
    }
  }
  return findings;
}

async function main() {
  const files = [];
  for (const d of SCAN_DIRS) files.push(...await walk(path.join(ROOT, d)));
  for (const f of SCAN_FILES) {
    const p = path.join(ROOT, f);
    try { await fs.access(p); files.push(p); } catch {}
  }
  const findings = [];
  for (const f of files) {
    const text = await fs.readFile(f, 'utf8').catch(() => '');
    findings.push(...scanFile(f, text));
  }
  const critical = findings.filter((f) => f.severity === 'critical');
  const high = findings.filter((f) => f.severity === 'high');
  const medium = findings.filter((f) => f.severity === 'medium');
  const report = {
    ok: critical.length === 0,
    scannedFiles: files.length,
    summary: { critical: critical.length, high: high.length, medium: medium.length, total: findings.length },
    findings,
  };
  console.log(JSON.stringify(report, null, 2));
  if (critical.length > 0) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(2); });
