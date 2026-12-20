import { mkdtempSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { rolldown } from 'rolldown';

const testDir = dirname(fileURLToPath(import.meta.url));
const testEntry = resolve(testDir, 'unit.test.ts');
// Built inside the frontend folder (not the system temp dir) so the coverage report shows a
// short path, and removed in `finally` below.
const workDir = mkdtempSync(join(resolve(testDir, '..'), '.test-build-'));
const outFile = join(workDir, 'unit.bundle.mjs');

try {
  const bundle = await rolldown({
    input: testEntry,
    external: (id) => id.startsWith('node:'),
  });
  await bundle.write({
    file: outFile,
    format: 'esm',
    sourcemap: 'inline',
  });
  await bundle.close();

  const coverage = process.argv.includes('--coverage');
  const testArgs = coverage ? ['--test', '--experimental-test-coverage', outFile] : ['--test', outFile];
  const res = spawnSync(process.execPath, testArgs, {
    stdio: 'inherit',
  });
  process.exitCode = res.status ?? 1;
} finally {
  rmSync(workDir, { recursive: true, force: true });
}
