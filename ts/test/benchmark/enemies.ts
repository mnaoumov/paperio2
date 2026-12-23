/**
 * @file
 *
 * The enemies a benchmark plays against, as its `--enemies` names them: `<mode>[:<vision>][+land]`, where `+land` hands
 * a killed unit's land to its killer.
 */

import type { PageEnemySettings } from '../differential/page-instrumentation.ts';

const LAND_SUFFIX = '+land';

/**
 * Reads one `--enemies` entry.
 *
 * @param text - The entry.
 * @returns The settings it names.
 */
export function parseEnemies(text: string): PageEnemySettings {
  const hasLand = text.endsWith(LAND_SUFFIX);
  const [mode = 'original', vision] = (hasLand ? text.slice(0, -LAND_SUFFIX.length) : text).split(':');
  return { count: null, ...hasLand ? { land: 'killer' } : {}, level: null, mode, vision: vision === 'blackbox' ? 'blackbox' : 'whitebox' };
}
