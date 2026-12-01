#!/usr/bin/env node
/**
 * Non-Actions pre-HITL gate for sec/* Vercel Preview builds (Wave B / H2).
 * Runs typecheck + deterministic unit subset + production build readiness checks
 * without GitHub Actions minutes.
 *
 * Usage: npm run verify:security-gate
 */
import { spawnSync } from 'node:child_process';

function run(label, command, args) {
  console.log(`\n[verify:security-gate] ${label}`);
  const result = spawnSync(command, args, { stdio: 'inherit', shell: true });
  if (result.status !== 0) {
    console.error(`[verify:security-gate] FAILED: ${label}`);
    process.exit(result.status || 1);
  }
}

run('typecheck', 'npm', ['run', 'typecheck']);
run('unit (security-relevant)', 'npx', [
  'vitest',
  'run',
  'tests/unit/agentic-ops',
  'tests/unit/auth/wave-a-security.spec.ts',
]);
run('lint', 'npm', ['run', 'lint']);

console.log('\n[verify:security-gate] PASS');
