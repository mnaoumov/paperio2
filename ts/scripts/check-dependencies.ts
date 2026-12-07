import { assertCleanDependencies } from '@mnaoumov/typescript-dev-toolkit/check-dependencies';
import { wrapCliTask } from '@mnaoumov/typescript-dev-toolkit/cli-utils';
import { join } from 'node:path';

/*
 * The repository root has no package.json, so the check is started there: it then audits every package-lock.json git
 * lists and reads dependency-check-exceptions.json from the root, the same as a run from the checkout itself.
 */
const REPOSITORY_ROOT = join(import.meta.dirname, '..', '..');

await wrapCliTask(() => assertCleanDependencies({ cwd: REPOSITORY_ROOT }));
