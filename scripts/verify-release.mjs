#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const rootDir = process.cwd();

function runStep(label, cmd, args) {
  console.log(`\n==> [VERIFY] ${label}`);
  execFileSync(cmd, args, { cwd: rootDir, stdio: 'inherit' });
}

function collectFiles(dir, exts, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) collectFiles(full, exts, out);
    else if (exts.some(ext => entry.name.endsWith(ext))) out.push(full);
  }
  return out;
}

function auditHardcodedSecrets() {
  console.log('\n==> [VERIFY] Auditing source files for hardcoded secrets');
  const files = [
    ...collectFiles(path.join(rootDir, 'src'), ['.ts', '.tsx']),
    ...collectFiles(path.join(rootDir, 'server'), ['.ts']),
    path.join(rootDir, 'server.ts'),
  ].filter(f => fs.existsSync(f));

  const patterns = [
    { name: 'Telegram Bot Token literal', regex: /\b\d{8,10}:AA[A-Za-z0-9_-]{25,}\b/ },
    { name: 'Private Key PEM block', regex: /-----BEGIN (?:RSA |EC )?PRIVATE KEY-----/ },
  ];

  const findings = [];
  for (const filePath of files) {
    const content = fs.readFileSync(filePath, 'utf8');
    for (const p of patterns) {
      if (p.regex.test(content)) {
        findings.push(`${path.relative(rootDir, filePath)}: matched ${p.name}`);
      }
    }
  }

  if (findings.length > 0) {
    console.error('Security audit failed:\n' + findings.join('\n'));
    process.exit(1);
  }
  console.log(`Scanned ${files.length} files cleanly (0 hardcoded secret matches).`);
}

function recordReleaseSnapshot() {
  let gitCommit = 'untracked';
  let gitBranch = 'unknown';
  try {
    gitCommit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: rootDir, encoding: 'utf8' }).trim();
    gitBranch = execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], {
      cwd: rootDir,
      encoding: 'utf8',
    }).trim();
  } catch {
    // Workspace may not have .git initialized
  }

  const historyPath = path.join(rootDir, '.release-history.json');
  let history = [];
  if (fs.existsSync(historyPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(historyPath, 'utf8'));
      if (Array.isArray(parsed)) history = parsed;
    } catch {
      history = [];
    }
  }

  history.push({
    verifiedAt: new Date().toISOString(),
    gitCommit,
    gitBranch,
    nodeVersion: process.version,
  });

  fs.writeFileSync(historyPath, JSON.stringify(history.slice(-20), null, 2) + '\n', 'utf8');
  console.log(`\n==> [VERIFY] Release verification passed & recorded (commit: ${gitCommit}).`);
}

auditHardcodedSecrets();
runStep('Automated Test Suite (npm test)', 'npm', ['test']);
runStep('TypeScript Typecheck (npm run lint)', 'npm', ['run', 'lint']);
runStep('Production Vite Build (npm run build)', 'npm', ['run', 'build']);
recordReleaseSnapshot();
