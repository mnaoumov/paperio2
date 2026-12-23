/**
 * @file
 *
 * The enemies a benchmark plays against, as its `--enemies` names them: `<mode>[:<vision>][+land][+cut]`, where
 * `+land` hands a killed unit's land to its killer, and `+cut` the parts a capture cuts off a territory to the cutter.
 */

import type { PageEnemySettings } from '../differential/page-instrumentation.ts';

const SUFFIX_MARK = '+';
const CUT_OFF_SUFFIX = 'cut';
const LAND_SUFFIX = 'land';

/**
 * Reads one `--enemies` entry.
 *
 * @param text - The entry.
 * @returns The settings it names.
 */
export function parseEnemies(text: string): PageEnemySettings {
  const [enemy = '', ...suffixes] = text.split(SUFFIX_MARK);
  const unknown = suffixes.find((suffix) => suffix !== LAND_SUFFIX && suffix !== CUT_OFF_SUFFIX);
  if (unknown !== undefined) {
    throw new Error(`Unknown enemies suffix +${unknown} in ${text}`);
  }
  const [mode = 'original', vision] = enemy.split(':');
  return { count: null, ...suffixes.includes(CUT_OFF_SUFFIX) ? { cutOff: 'cutter' } : {}, ...suffixes.includes(LAND_SUFFIX) ? { land: 'killer' } : {}, level: null, mode, vision: vision === 'blackbox' ? 'blackbox' : 'whitebox' };
}
