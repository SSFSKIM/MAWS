// A mod's look as the engine hands it over (`session.ui.renderSite` of `Theme`): the palette a mod's colour maker writes
// for a paper notebook, light and dark, and the scene of a small look. Colour values live here, not in the renderer's
// suites, which the token guard keeps free of them.

const light: Record<string, string> = {
  'gray-0': '#faf5e9', 'gray-10': '#f4ecdc', 'gray-20': '#efe6d3', 'gray-30': '#ebe2cf', 'gray-40': '#e8dfcc',
  'gray-50': '#e3dac7', 'gray-60': '#e0d6c4', 'gray-70': '#dcd3c0', 'gray-80': '#d9cfbd', 'gray-90': '#d5cbb9',
  'gray-100': '#d1c8b5', 'gray-150': '#bfb5a4', 'gray-200': '#aea392', 'gray-250': '#9c9281', 'gray-300': '#8b8070',
  'gray-350': '#7a6f5f', 'gray-400': '#6a5f50', 'gray-450': '#645a4b', 'gray-500': '#5f5446', 'gray-550': '#594f42',
  'gray-600': '#544a3d', 'gray-650': '#4d4337', 'gray-700': '#453d32', 'gray-750': '#3e362d', 'gray-800': '#373027',
  'gray-810': '#362f26', 'gray-820': '#352e25', 'gray-830': '#342d24', 'gray-840': '#322c23', 'gray-850': '#302a22',
  'gray-860': '#2f2921', 'gray-870': '#2e2820', 'gray-880': '#2d261f', 'gray-890': '#2b251e', 'gray-900': '#2a241d',
  'role-accent-50': '#eaf2f7', 'role-accent-100': '#d2e3f1', 'role-accent-250': '#94b9da',
  'role-accent-300': '#7facd3', 'role-accent-400': '#5490c6', 'role-accent-450': '#4782b9',
  'role-accent-600': '#2f5d8c', 'role-accent-700': '#1f4266', 'role-accent-800': '#0e273e',
  'role-accent-850': '#091928', 'role-accent-fill': '#4782b9', 'role-accent-fill-hover': '#4075a9',
  'role-accent-on': '#000000', 'role-danger-100': '#f9d5d3', 'role-danger-250': '#f0948e',
  'role-danger-300': '#ec7c75', 'role-danger-400': '#e65044', 'role-danger-450': '#d6463a',
  'role-danger-600': '#9f2e25', 'role-danger-700': '#73201a', 'role-danger-800': '#45120f',
  'role-danger-fill': '#c34136', 'role-danger-fill-hover': '#b1372d', 'role-danger-on': '#faf5e9',
  'role-success-100': '#d6e7cf', 'role-success-250': '#99c587', 'role-success-400': '#67a04f',
  'role-success-450': '#61964a', 'role-success-600': '#3e642e', 'role-success-700': '#2d4722',
  'role-success-800': '#1d2718', 'role-success-fill': '#61964a', 'role-success-fill-hover': '#51803d',
  'role-success-on': '#000000', 'role-warning-100': '#f9dca8', 'role-warning-200': '#fab332',
  'role-warning-250': '#f0a629', 'role-warning-300': '#e29c28', 'role-warning-600': '#784c10',
  'role-warning-700': '#553308', 'role-warning-800': '#321d03', 'role-warning-fill': '#fab332',
  'role-warning-fill-hover': '#e29c28', 'role-warning-on': '#2a241d', 'role-pro-100': '#e8dff0',
  'role-pro-250': '#c2aed5', 'role-pro-300': '#b39eca', 'role-pro-400': '#967bb7', 'role-pro-450': '#886ab0',
  'role-pro-600': '#614686', 'role-pro-700': '#44305f', 'role-pro-800': '#281b39', 'role-pro-fill': '#886ab0',
  'role-pro-fill-hover': '#7b5ba6', 'role-pro-on': '#000000', 'role-tooltip-bg': '#1f1a15',
  'role-tooltip-fg': '#fbf3e4', 'fill-git-added': '#1a8633', 'fill-git-modified': '#8b751c',
  'text-git-added': '#1e9e3c', 'text-git-removed': '#cd2054', 'text-git-modified': '#98801f',
  'text-git-merged': '#8e6bd9', 'text-git-closed': '#ff3a30', 'text-git-conflicting': '#c5621b',
  'text-git-draft': '#737373',
};

const dark: Record<string, string> = {
  'gray-0': '#fbf3e4', 'gray-10': '#f9f1e1', 'gray-20': '#f7eedf', 'gray-30': '#f5ecdd', 'gray-40': '#f3eada',
  'gray-50': '#f0e7d7', 'gray-60': '#eee5d5', 'gray-70': '#ece2d2', 'gray-80': '#e9e0d0', 'gray-90': '#e7decd',
  'gray-100': '#e5dbcb', 'gray-150': '#dad0be', 'gray-200': '#cfc4b2', 'gray-250': '#c6bba9', 'gray-300': '#bdb29f',
  'gray-350': '#b4a996', 'gray-400': '#aca08d', 'gray-450': '#9d9180', 'gray-500': '#8e8372', 'gray-550': '#7f7565',
  'gray-600': '#716759', 'gray-650': '#63594c', 'gray-700': '#554c40', 'gray-750': '#483f35', 'gray-800': '#3a3229',
  'gray-810': '#372f27', 'gray-820': '#342d24', 'gray-830': '#312a22', 'gray-840': '#2d271f', 'gray-850': '#28221b',
  'gray-860': '#26201a', 'gray-870': '#241f19', 'gray-880': '#231d17', 'gray-890': '#211c16', 'gray-900': '#1f1a15',
  'role-accent-50': '#eaf2f7', 'role-accent-100': '#d2e3f1', 'role-accent-250': '#94b9da',
  'role-accent-300': '#7facd3', 'role-accent-400': '#5490c6', 'role-accent-450': '#4782b9',
  'role-accent-600': '#2f5d8c', 'role-accent-700': '#1f4266', 'role-accent-800': '#0e273e',
  'role-accent-850': '#091928', 'role-accent-fill': '#4782b9', 'role-accent-fill-hover': '#4075a9',
  'role-accent-on': '#000000', 'role-danger-100': '#f9d5d3', 'role-danger-250': '#f0948e',
  'role-danger-300': '#ec7c75', 'role-danger-400': '#e65044', 'role-danger-450': '#d6463a',
  'role-danger-600': '#9f2e25', 'role-danger-700': '#73201a', 'role-danger-800': '#45120f',
  'role-danger-fill': '#d6463a', 'role-danger-fill-hover': '#c34136', 'role-danger-on': '#000000',
  'role-success-100': '#d6e7cf', 'role-success-250': '#99c587', 'role-success-400': '#67a04f',
  'role-success-450': '#61964a', 'role-success-600': '#3e642e', 'role-success-700': '#2d4722',
  'role-success-800': '#1d2718', 'role-success-fill': '#61964a', 'role-success-fill-hover': '#51803d',
  'role-success-on': '#000000', 'role-warning-100': '#f9dca8', 'role-warning-200': '#fab332',
  'role-warning-250': '#f0a629', 'role-warning-300': '#e29c28', 'role-warning-600': '#784c10',
  'role-warning-700': '#553308', 'role-warning-800': '#321d03', 'role-warning-fill': '#fab332',
  'role-warning-fill-hover': '#e29c28', 'role-warning-on': '#1f1a15', 'role-pro-100': '#e8dff0',
  'role-pro-250': '#c2aed5', 'role-pro-300': '#b39eca', 'role-pro-400': '#967bb7', 'role-pro-450': '#886ab0',
  'role-pro-600': '#614686', 'role-pro-700': '#44305f', 'role-pro-800': '#281b39', 'role-pro-fill': '#886ab0',
  'role-pro-fill-hover': '#7b5ba6', 'role-pro-on': '#000000', 'role-tooltip-bg': '#1f1a15',
  'role-tooltip-fg': '#fbf3e4', 'fill-git-added': '#32d74b', 'fill-git-modified': '#ffd014',
  'text-git-added': '#32d74b', 'text-git-removed': '#ff2c56', 'text-git-modified': '#ffd014',
  'text-git-merged': '#b796ff', 'text-git-closed': '#ff6159', 'text-git-conflicting': '#fa832e',
  'text-git-draft': '#a6a6a6',
};

export const PAPER = { inputs: { light, dark } };
export const PAPER_DARK_ONLY = { inputs: { dark } };
/** What the probe mod of the engine's fixtures writes: ramps where the design system takes one name per step. */
export const WRONG_SHAPE = { inputs: { light: { gray: { anchors: ['#ffffff', '#000000'] } } } };
/** Grey words on a grey page. */
export const UNREADABLE = { inputs: { light: { ...light, 'gray-900': '#9a9a9a', 'gray-10': '#8f8f8f', 'gray-20': '#8f8f8f', 'gray-0': '#8f8f8f' } } };
export const SKY = { type: 'linear', angle: 160, stops: [{ color: '#f7d9b0', at: 0 }, { color: '#c9b7e0', at: 1 }] };
export const hashOf = (letter: string): string => letter.repeat(64);
