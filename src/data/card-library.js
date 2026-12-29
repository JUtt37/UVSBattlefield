import { TALIM_DATA } from './talim-data.js';

export const SYMBOLS = [
  'air', 'all', 'chaos', 'death', 'earth',
  'evil', 'fire', 'good', 'life', 'order', 'void', 'water'
];

export function normalizeZone(zone) {
  if (!zone) return null;
  const z = String(zone).trim().toLowerCase();
  if (z === 'high' || z === 'mid' || z === 'low') return z;
  return z;
}

export function normalizeCard(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const typeRaw = String(raw.type || 'Foundation').trim();
  const type = typeRaw.charAt(0).toUpperCase() + typeRaw.slice(1).toLowerCase();

  let attack = null;
  if (raw.attack && typeof raw.attack === 'object') {
    attack = {
      speed: Number(raw.attack.speed ?? raw.speed ?? 0),
      damage: Number(raw.attack.damage ?? raw.damage ?? 0),
      zone: normalizeZone(raw.attack.zone ?? raw.zone ?? 'mid')
    };
  } else if (type === 'Attack') {
    attack = {
      speed: Number(raw.speed ?? 3),
      damage: Number(raw.damage ?? 4),
      zone: normalizeZone(raw.zone ?? 'mid')
    };
  }

  let block = null;
  if (raw.block && typeof raw.block === 'object' && raw.block.modifier !== undefined && raw.block.modifier !== null) {
    block = {
      modifier: Number(raw.block.modifier),
      zone: normalizeZone(raw.block.zone ?? raw.blockZone ?? 'mid')
    };
  } else if (typeof raw.block === 'number' && raw.block >= 0) {
    block = {
      modifier: Number(raw.block),
      zone: normalizeZone(raw.blockZone ?? 'mid')
    };
  }

  let image = '';
  if (typeof raw.image === 'string') {
    image = raw.image;
  } else if (raw.image && typeof raw.image.url === 'string') {
    image = raw.image.url;
  }

  let abilities = [];
  if (Array.isArray(raw.abilities)) {
    abilities = raw.abilities.filter(Boolean).map(String);
  } else if (typeof raw.text === 'string' && raw.text.trim()) {
    abilities = raw.text.split(/\n+/).map(s => s.trim()).filter(Boolean);
  }

  const keywords = Array.isArray(raw.keywords)
    ? raw.keywords.filter(Boolean).map(String)
    : typeof raw.keywords === 'string' && raw.keywords.trim()
      ? raw.keywords.split(/[;,]/).map(s => s.trim()).filter(Boolean)
      : [];

  const symbols = Array.isArray(raw.symbols)
    ? raw.symbols.map(s => String(s).toLowerCase())
    : ['all'];

  return {
    id: String(raw.id || `${type.toLowerCase()}_${String(raw.name || 'card').toLowerCase().replace(/[^a-z0-9]+/g, '_')}`),
    name: String(raw.name || 'Unnamed Card'),
    type,
    set: typeof raw.set === 'object' && raw.set !== null ? (raw.set.name || raw.set.code || 'Custom') : String(raw.set || 'UVS Battlefield'),
    number: raw.number ?? (raw.set && raw.set.number) ?? 0,
    difficulty: Number(raw.difficulty ?? raw.cost ?? 0),
    control: Number(raw.control ?? raw.check ?? 3),
    vitality: type === 'Character' ? Number(raw.vitality ?? raw.health ?? 25) : undefined,
    handSize: type === 'Character' ? Number(raw.handSize ?? 6) : undefined,
    symbols,
    keywords,
    abilities,
    attack,
    block,
    image,
    accentColor: raw.accentColor || null
  };
}

// ============================================================================
// ADDITIONAL ARCHETYPE CARDS (Earth/Order/Life, Fire/Chaos/Death, Void/Water/Order)
// Designed around authentic UniVersus mechanics, costs, keywords & responses.
// ============================================================================

const EXTRA_CARDS_RAW = [
  // ---- CHARACTERS ----
  {
    id: 'char_kaelen',
    name: 'Kaelen, Iron Vanguard',
    type: 'Character',
    set: 'UVS Battlefield Core',
    number: 1,
    difficulty: 6,
    control: 6,
    vitality: 29,
    handSize: 6,
    symbols: ['earth', 'order', 'life'],
    keywords: ['Unique'],
    abilities: [
      'Enhance Commit: Your opponent\'s attack gets -2 damage.',
      'Response Flip 1 foundation: After you completely block an attack, gain 2 health and draw 1 card.'
    ],
    accentColor: '#27ae60'
  },
  {
    id: 'char_vex',
    name: 'Vex, Crimson Tempest',
    type: 'Character',
    set: 'UVS Battlefield Core',
    number: 2,
    difficulty: 6,
    control: 6,
    vitality: 24,
    handSize: 7,
    symbols: ['fire', 'chaos', 'death'],
    keywords: ['Unique'],
    abilities: [
      'Enhance Discard 1 momentum: Your Fury or Punch attack gets +2 speed and +2 damage.',
      'Response: After your attack deals damage, your next check to play an attack gets +1.'
    ],
    accentColor: '#e74c3c'
  },
  {
    id: 'char_sora',
    name: 'Sora, Astral Tactician',
    type: 'Character',
    set: 'UVS Battlefield Core',
    number: 3,
    difficulty: 6,
    control: 6,
    vitality: 26,
    handSize: 6,
    symbols: ['void', 'water', 'order'],
    keywords: ['Unique'],
    abilities: [
      'Enhance Commit: Your Ranged attack gets +2 speed. If this attack deals damage, draw 1 card.',
      'First Form Discard 1 card: Draw 1 card and add the top card of your deck to your momentum.'
    ],
    accentColor: '#8e44ad'
  },

  // ---- EARTH / ORDER / LIFE (FORTRESS) FOUNDATIONS ----
  {
    id: 'fnd_iron_stance',
    name: 'Iron Stance',
    type: 'Foundation',
    difficulty: 0,
    control: 5,
    symbols: ['earth', 'order', 'life'],
    block: { modifier: 2, zone: 'mid' },
    abilities: ['Enhance Commit: This attack gets -1 speed.']
  },
  {
    id: 'fnd_bastion_guard',
    name: 'Bastion Guard',
    type: 'Foundation',
    difficulty: 1,
    control: 5,
    symbols: ['earth', 'order', 'life'],
    block: { modifier: 1, zone: 'high' },
    abilities: ['Enhance Commit: This attack gets -2 damage.']
  },
  {
    id: 'fnd_unyielding_vow',
    name: 'Unyielding Vow',
    type: 'Foundation',
    difficulty: 1,
    control: 5,
    symbols: ['earth', 'order', 'life'],
    block: { modifier: 1, zone: 'low' },
    abilities: ['Enhance Flip: Gain 2 health.']
  },
  {
    id: 'fnd_shield_wall',
    name: 'Shield Wall Formation',
    type: 'Foundation',
    difficulty: 2,
    control: 5,
    symbols: ['earth', 'order', 'life'],
    block: { modifier: 2, zone: 'mid' },
    abilities: ['Response Commit: After you block an attack, commit 1 rival foundation.']
  },
  {
    id: 'fnd_steady_breathing',
    name: 'Steady Breathing',
    type: 'Foundation',
    difficulty: 1,
    control: 5,
    symbols: ['earth', 'life', 'water'],
    block: { modifier: 2, zone: 'low' },
    abilities: ['Enhance Flip: Ready 1 of your committed foundations.']
  },
  {
    id: 'fnd_tactical_discipline',
    name: 'Tactical Discipline',
    type: 'Foundation',
    difficulty: 2,
    control: 4,
    symbols: ['earth', 'order', 'void'],
    block: { modifier: 1, zone: 'high' },
    abilities: ['Enhance Commit: Your next check to play a card gets +1.']
  },
  {
    id: 'fnd_stone_resolve',
    name: 'Stone Resolve',
    type: 'Foundation',
    difficulty: 0,
    control: 5,
    symbols: ['earth', 'order', 'life'],
    block: { modifier: 3, zone: 'mid' },
    abilities: ['Enhance Destroy: This attack gets -3 damage.']
  },
  {
    id: 'fnd_counter_footwork',
    name: 'Counter Footwork',
    type: 'Foundation',
    difficulty: 2,
    control: 5,
    symbols: ['earth', 'order', 'life'],
    block: { modifier: 2, zone: 'high' },
    abilities: ['Enhance Commit: Your Throw or Slam attack gets +2 damage.']
  },
  {
    id: 'fnd_sanctuary_bell',
    name: 'Sanctuary Bell',
    type: 'Foundation',
    difficulty: 2,
    control: 4,
    symbols: ['order', 'life', 'air'],
    block: { modifier: 2, zone: 'low' },
    abilities: ['Enhance Commit, flip: Gain 3 health.']
  },
  {
    id: 'fnd_grounded_roots',
    name: 'Grounded Roots',
    type: 'Foundation',
    difficulty: 1,
    control: 5,
    symbols: ['earth', 'life', 'order'],
    block: { modifier: 2, zone: 'low' },
    abilities: ['Enhance Commit: If your attack deals damage, add the top card of your deck to your momentum.']
  },

  // ---- EARTH / ORDER / LIFE ATTACKS, ACTIONS, ASSETS ----
  {
    id: 'atk_aegis_bash',
    name: 'Aegis Shield Bash',
    type: 'Attack',
    difficulty: 4,
    control: 3,
    symbols: ['earth', 'order', 'life'],
    keywords: ['Stun: 1', 'Breaker: 1', 'Slam'],
    attack: { speed: 4, damage: 5, zone: 'mid' },
    block: { modifier: 2, zone: 'mid' },
    abilities: ['Enhance: If this attack deals damage, gain 2 health.']
  },
  {
    id: 'atk_tectonic_throw',
    name: 'Tectonic Suplex',
    type: 'Attack',
    difficulty: 4,
    control: 3,
    symbols: ['earth', 'order', 'life'],
    keywords: ['Throw', 'Powerful: 2'],
    attack: { speed: 3, damage: 6, zone: 'low' },
    block: { modifier: 2, zone: 'low' },
    abilities: ['Enhance: Your rival commits 1 foundation.']
  },
  {
    id: 'atk_citadel_breaker',
    name: 'Citadel Breaker',
    type: 'Attack',
    difficulty: 5,
    control: 2,
    symbols: ['earth', 'order', 'life'],
    keywords: ['Breaker: 2', 'Stun: 2', 'Powerful: 3'],
    attack: { speed: 4, damage: 7, zone: 'high' },
    block: { modifier: 3, zone: 'high' },
    abilities: ['Enhance: If this attack is blocked, draw 1 card.']
  },
  {
    id: 'atk_vanguard_sweep',
    name: 'Vanguard Sweep',
    type: 'Attack',
    difficulty: 3,
    control: 4,
    symbols: ['earth', 'order', 'life'],
    keywords: ['Safe', 'Charge'],
    attack: { speed: 4, damage: 4, zone: 'low' },
    block: { modifier: 1, zone: 'low' },
    abilities: ['Enhance: Draw 1 card.']
  },
  {
    id: 'atk_judgment_hammer',
    name: 'Judgment Hammer',
    type: 'Attack',
    difficulty: 5,
    control: 3,
    symbols: ['earth', 'order', 'life'],
    keywords: ['Slam', 'EX: 2'],
    attack: { speed: 3, damage: 6, zone: 'mid' },
    block: { modifier: 2, zone: 'mid' },
    abilities: ['Enhance Discard 1 momentum: This attack gets +3 damage.']
  },
  {
    id: 'act_iron_parry',
    name: 'Iron Parry',
    type: 'Action',
    difficulty: 2,
    control: 5,
    symbols: ['earth', 'order', 'life'],
    block: { modifier: 1, zone: 'mid' },
    abilities: ['Enhance: This attack gets -2 speed and -2 damage. Draw 1 card.']
  },
  {
    id: 'ast_vanguard_banner',
    name: 'Vanguard Warbanner',
    type: 'Asset',
    difficulty: 2,
    control: 4,
    symbols: ['earth', 'order', 'life'],
    block: { modifier: 2, zone: 'high' },
    abilities: ['Enhance Commit: Your attack gets +1 speed and +1 damage.']
  },

  // ---- FIRE / CHAOS / DEATH (AGGRO) FOUNDATIONS ----
  {
    id: 'fnd_blazing_tempo',
    name: 'Blazing Tempo',
    type: 'Foundation',
    difficulty: 0,
    control: 5,
    symbols: ['fire', 'chaos', 'death'],
    block: { modifier: 3, zone: 'high' },
    abilities: ['Enhance Commit: Your attack gets +1 speed.']
  },
  {
    id: 'fnd_bloodlust_spark',
    name: 'Bloodlust Spark',
    type: 'Foundation',
    difficulty: 1,
    control: 5,
    symbols: ['fire', 'chaos', 'death'],
    block: { modifier: 3, zone: 'mid' },
    abilities: ['Enhance Commit: Your attack gets +1 damage.']
  },
  {
    id: 'fnd_reckless_charge',
    name: 'Reckless Charge',
    type: 'Foundation',
    difficulty: 1,
    control: 5,
    symbols: ['fire', 'chaos', 'death'],
    block: { modifier: 3, zone: 'low' },
    abilities: ['Enhance Flip: Your attack gets +2 speed.']
  },
  {
    id: 'fnd_ashes_to_power',
    name: 'Ashes to Power',
    type: 'Foundation',
    difficulty: 2,
    control: 4,
    symbols: ['fire', 'chaos', 'death'],
    block: { modifier: 2, zone: 'mid' },
    abilities: ['Enhance Destroy: Your attack gets +3 damage.']
  },
  {
    id: 'fnd_crimson_momentum',
    name: 'Crimson Momentum',
    type: 'Foundation',
    difficulty: 1,
    control: 5,
    symbols: ['fire', 'chaos', 'death'],
    block: { modifier: 2, zone: 'high' },
    abilities: ['Enhance Commit: If your attack deals damage, add the top card of your deck to your momentum.']
  },
  {
    id: 'fnd_relentless_pressure',
    name: 'Relentless Pressure',
    type: 'Foundation',
    difficulty: 2,
    control: 5,
    symbols: ['fire', 'chaos', 'death'],
    block: { modifier: 2, zone: 'low' },
    abilities: ['Enhance Flip: Your rival commits 1 foundation.']
  },
  {
    id: 'fnd_frenzied_draw',
    name: 'Frenzied Instinct',
    type: 'Foundation',
    difficulty: 2,
    control: 4,
    symbols: ['fire', 'chaos', 'death'],
    block: { modifier: 2, zone: 'mid' },
    abilities: ['Form Commit: Draw 1 card. Only playable if you have played an attack this turn.']
  },
  {
    id: 'fnd_scorch_mark',
    name: 'Scorch Mark',
    type: 'Foundation',
    difficulty: 0,
    control: 5,
    symbols: ['fire', 'chaos', 'death'],
    block: { modifier: 3, zone: 'low' },
    abilities: ['Enhance Commit: Your rival loses 1 vitality.']
  },
  {
    id: 'fnd_desperate_gambit',
    name: 'Desperate Gambit',
    type: 'Foundation',
    difficulty: 1,
    control: 5,
    symbols: ['fire', 'chaos', 'death'],
    block: { modifier: 2, zone: 'high' },
    abilities: ['Enhance Commit, flip: Add 1 card from your momentum to your hand.']
  },
  {
    id: 'fnd_wild_ignition',
    name: 'Wild Ignition',
    type: 'Foundation',
    difficulty: 1,
    control: 5,
    symbols: ['fire', 'chaos', 'air'],
    block: { modifier: 2, zone: 'mid' },
    abilities: ['Enhance Commit: Your next check to play an attack gets +1.']
  },

  // ---- FIRE / CHAOS / DEATH ATTACKS, ACTIONS, ASSETS ----
  {
    id: 'atk_inferno_jab',
    name: 'Inferno Jab',
    type: 'Attack',
    difficulty: 3,
    control: 4,
    symbols: ['fire', 'chaos', 'death'],
    keywords: ['Fury', 'Punch'],
    attack: { speed: 5, damage: 4, zone: 'high' },
    block: { modifier: 2, zone: 'high' },
    abilities: ['Enhance: This attack gets +1 speed.']
  },
  {
    id: 'atk_hellfire_kick',
    name: 'Hellfire Roundhouse',
    type: 'Attack',
    difficulty: 4,
    control: 3,
    symbols: ['fire', 'chaos', 'death'],
    keywords: ['Fury', 'Kick', 'Powerful: 2'],
    attack: { speed: 4, damage: 5, zone: 'low' },
    block: { modifier: 2, zone: 'low' },
    abilities: ['Enhance: If this attack deals damage, your rival discards 1 card.']
  },
  {
    id: 'atk_tempest_barrage',
    name: 'Tempest Barrage',
    type: 'Attack',
    difficulty: 4,
    control: 3,
    symbols: ['fire', 'chaos', 'death'],
    keywords: ['Fury', 'Punch', 'Multiple: 2'],
    attack: { speed: 5, damage: 4, zone: 'mid' },
    block: { modifier: 3, zone: 'mid' },
    abilities: ['Enhance: This attack gets +1 damage.']
  },
  {
    id: 'atk_cataclysm_uppercut',
    name: 'Cataclysm Uppercut',
    type: 'Attack',
    difficulty: 5,
    control: 2,
    symbols: ['fire', 'chaos', 'death'],
    keywords: ['Punch', 'Powerful: 3', 'EX: 2'],
    attack: { speed: 4, damage: 7, zone: 'high' },
    block: { modifier: 3, zone: 'high' },
    abilities: ['Enhance Discard 1 momentum: This attack gets +2 speed and +2 damage.']
  },
  {
    id: 'atk_cinder_rush',
    name: 'Cinder Knee Rush',
    type: 'Attack',
    difficulty: 3,
    control: 4,
    symbols: ['fire', 'chaos', 'death'],
    keywords: ['Charge', 'Kick', 'Stun: 1'],
    attack: { speed: 4, damage: 4, zone: 'mid' },
    block: { modifier: 2, zone: 'mid' },
    abilities: ['Enhance: If this attack deals damage, add the top card of your deck to your momentum.']
  },
  {
    id: 'act_overdrive_surge',
    name: 'Overdrive Surge',
    type: 'Action',
    difficulty: 2,
    control: 4,
    symbols: ['fire', 'chaos', 'death'],
    block: { modifier: 2, zone: 'high' },
    abilities: ['Enhance: Your attack gets +2 speed and +2 damage.']
  },
  {
    id: 'ast_ember_gauntlets',
    name: 'Ember Gauntlets',
    type: 'Asset',
    difficulty: 2,
    control: 4,
    symbols: ['fire', 'chaos', 'death'],
    block: { modifier: 3, zone: 'mid' },
    abilities: ['Enhance Commit: Your Punch or Fury attack gets +2 damage.']
  },

  // ---- VOID / WATER / ORDER (RANGED CONTROL) FOUNDATIONS ----
  {
    id: 'fnd_astral_sight',
    name: 'Astral Sight',
    type: 'Foundation',
    difficulty: 0,
    control: 5,
    symbols: ['void', 'water', 'order'],
    block: { modifier: 2, zone: 'high' },
    abilities: ['Enhance Commit: Draw 1 card. Discard 1 card.']
  },
  {
    id: 'fnd_tidal_flow',
    name: 'Tidal Flow',
    type: 'Foundation',
    difficulty: 1,
    control: 5,
    symbols: ['void', 'water', 'order'],
    block: { modifier: 2, zone: 'mid' },
    abilities: ['Enhance Flip: Ready 1 of your committed foundations.']
  },
  {
    id: 'fnd_void_anchor',
    name: 'Void Anchor',
    type: 'Foundation',
    difficulty: 1,
    control: 5,
    symbols: ['void', 'water', 'order'],
    block: { modifier: 1, zone: 'low' },
    abilities: ['Enhance Commit: This attack gets -2 speed.']
  },
  {
    id: 'fnd_arcane_calibration',
    name: 'Arcane Calibration',
    type: 'Foundation',
    difficulty: 1,
    control: 5,
    symbols: ['void', 'water', 'order'],
    block: { modifier: 2, zone: 'high' },
    abilities: ['Enhance Flip: Your next check to play a card gets +1. If that card is a Ranged attack it gets +2 instead.']
  },
  {
    id: 'fnd_mirror_pool',
    name: 'Mirror Pool',
    type: 'Foundation',
    difficulty: 2,
    control: 5,
    symbols: ['void', 'water', 'order'],
    block: { modifier: 2, zone: 'mid' },
    abilities: ['Enhance Flip: Shuffle up to 3 cards in your discard pile back into your deck.']
  },
  {
    id: 'fnd_starlight_focus',
    name: 'Starlight Focus',
    type: 'Foundation',
    difficulty: 0,
    control: 5,
    symbols: ['void', 'water', 'order'],
    block: { modifier: 2, zone: 'low' },
    abilities: ['Enhance Commit: Your Ranged attack gets +1 speed and +1 damage.']
  },
  {
    id: 'fnd_chrono_trap',
    name: 'Chrono Trap',
    type: 'Foundation',
    difficulty: 2,
    control: 4,
    symbols: ['void', 'water', 'order'],
    block: { modifier: 1, zone: 'mid' },
    abilities: ['Response Flip: After your rival plays an enhance ability, this attack gets -2 damage.']
  },
  {
    id: 'fnd_ethereal_step',
    name: 'Ethereal Step',
    type: 'Foundation',
    difficulty: 1,
    control: 5,
    symbols: ['void', 'water', 'air'],
    block: { modifier: 1, zone: 'high' },
    abilities: ['Enhance Commit: This attack gets -1 speed or +1 damage.']
  },
  {
    id: 'fnd_leyline_conduit',
    name: 'Leyline Conduit',
    type: 'Foundation',
    difficulty: 2,
    control: 5,
    symbols: ['void', 'water', 'order'],
    block: { modifier: 2, zone: 'low' },
    abilities: ['Enhance Commit: If your attack deals damage, add the top card of your deck to your momentum.']
  },
  {
    id: 'fnd_calm_horizon',
    name: 'Calm Horizon',
    type: 'Foundation',
    difficulty: 1,
    control: 5,
    symbols: ['void', 'water', 'order'],
    block: { modifier: 2, zone: 'mid' },
    abilities: ['Enhance Commit, flip: Add 1 card from your momentum to your hand.']
  },

  // ---- VOID / WATER / ORDER ATTACKS, ACTIONS, ASSETS ----
  {
    id: 'atk_starlight_bolt',
    name: 'Starlight Bolt',
    type: 'Attack',
    difficulty: 3,
    control: 4,
    symbols: ['void', 'water', 'order'],
    keywords: ['Ranged', 'Tech'],
    attack: { speed: 5, damage: 4, zone: 'high' },
    block: { modifier: 2, zone: 'high' },
    abilities: ['Enhance: Draw 1 card.']
  },
  {
    id: 'atk_abyssal_lance',
    name: 'Abyssal Lance',
    type: 'Attack',
    difficulty: 4,
    control: 3,
    symbols: ['void', 'water', 'order'],
    keywords: ['Ranged', 'Stun: 2', 'EX: 2'],
    attack: { speed: 4, damage: 5, zone: 'mid' },
    block: { modifier: 2, zone: 'mid' },
    abilities: ['Enhance: If this attack deals damage, your rival commits 1 foundation.']
  },
  {
    id: 'atk_riptide_pulse',
    name: 'Riptide Pulse',
    type: 'Attack',
    difficulty: 4,
    control: 3,
    symbols: ['void', 'water', 'order'],
    keywords: ['Ranged', 'Breaker: 1', 'Throw'],
    attack: { speed: 4, damage: 5, zone: 'low' },
    block: { modifier: 2, zone: 'low' },
    abilities: ['Enhance: If this attack is blocked, draw 1 card.']
  },
  {
    id: 'atk_singularity_beam',
    name: 'Singularity Beam',
    type: 'Attack',
    difficulty: 5,
    control: 2,
    symbols: ['void', 'water', 'order'],
    keywords: ['Ranged', 'Powerful: 3', 'Breaker: 2'],
    attack: { speed: 5, damage: 6, zone: 'high' },
    block: { modifier: 3, zone: 'high' },
    abilities: ['Enhance Discard 1 momentum: This attack gets +2 speed and +2 damage.']
  },
  {
    id: 'atk_phase_reversal',
    name: 'Phase Reversal',
    type: 'Attack',
    difficulty: 3,
    control: 4,
    symbols: ['void', 'water', 'order'],
    keywords: ['Ranged', 'Reversal', 'Safe'],
    attack: { speed: 5, damage: 4, zone: 'mid' },
    block: { modifier: 1, zone: 'mid' },
    abilities: ['Enhance: Ready 1 of your committed foundations.']
  },
  {
    id: 'act_astral_redirect',
    name: 'Astral Redirect',
    type: 'Action',
    difficulty: 2,
    control: 5,
    symbols: ['void', 'water', 'order'],
    block: { modifier: 1, zone: 'high' },
    abilities: ['Enhance: This attack gets -2 speed. Draw 1 card.']
  },
  {
    id: 'ast_celestial_orrery',
    name: 'Celestial Orrery',
    type: 'Asset',
    difficulty: 2,
    control: 4,
    symbols: ['void', 'water', 'order'],
    block: { modifier: 2, zone: 'low' },
    abilities: ['Enhance Commit: Your Ranged attack gets +1 speed and +1 damage.']
  }
];

// Normalize Talim's original cards and extra cards into one master catalog
const TALIM_CHARACTER = normalizeCard(TALIM_DATA.character);
const TALIM_DECK_CARDS = (TALIM_DATA.all_cards || []).map(normalizeCard).filter(Boolean);
const EXTRA_CARDS = EXTRA_CARDS_RAW.map(normalizeCard).filter(Boolean);

const CARD_MAP = new Map();
[TALIM_CHARACTER, ...TALIM_DECK_CARDS, ...EXTRA_CARDS].forEach(c => {
  if (c && !CARD_MAP.has(c.id)) {
    CARD_MAP.set(c.id, c);
  }
});

export const CARD_LIBRARY = Array.from(CARD_MAP.values());

export function getCardById(id) {
  return CARD_MAP.get(String(id)) || null;
}

function buildListFromCounts(entries) {
  const result = [];
  for (const [id, count] of entries) {
    const card = getCardById(id);
    if (!card) continue;
    for (let i = 0; i < count; i++) {
      result.push({ ...card });
    }
  }
  return result;
}

export const PREBUILT_DECKS = [
  {
    id: 'talim-wind-dancer',
    name: '·Talim· — Wind Dancer (Original)',
    archetype: 'Combo / Weapon / Tempo',
    description: "Jason's original 56-card UniVersus deck built around Talim (Air / Chaos / Water) with Weapon, Slam, Ranged, and Multiple synergies.",
    character: TALIM_CHARACTER,
    cards: TALIM_DECK_CARDS
  },
  {
    id: 'kaelen-iron-vanguard',
    name: 'Kaelen — Iron Vanguard',
    archetype: 'Fortress / Stun / Throw',
    description: 'High-vitality (29) Earth / Order / Life defender with low-modifier blocks, health recovery, Stun, Breaker, and Throw finishers.',
    character: getCardById('char_kaelen'),
    cards: buildListFromCounts([
      ['fnd_iron_stance', 4],
      ['fnd_bastion_guard', 4],
      ['fnd_unyielding_vow', 4],
      ['fnd_shield_wall', 3],
      ['fnd_steady_breathing', 4],
      ['fnd_tactical_discipline', 3],
      ['fnd_stone_resolve', 3],
      ['fnd_counter_footwork', 3],
      ['fnd_sanctuary_bell', 2],
      ['fnd_grounded_roots', 3],
      ['atk_aegis_bash', 4],
      ['atk_tectonic_throw', 4],
      ['atk_citadel_breaker', 3],
      ['atk_vanguard_sweep', 4],
      ['atk_judgment_hammer', 3],
      ['act_iron_parry', 3],
      ['ast_vanguard_banner', 2]
    ])
  },
  {
    id: 'vex-crimson-tempest',
    name: 'Vex — Crimson Tempest',
    archetype: 'Aggro / Fury / Momentum',
    description: 'Explosive 7-hand-size Fire / Chaos / Death rushdown deck stacking fast Fury strings, Multiple attacks, and Powerful finishers.',
    character: getCardById('char_vex'),
    cards: buildListFromCounts([
      ['fnd_blazing_tempo', 4],
      ['fnd_bloodlust_spark', 4],
      ['fnd_reckless_charge', 4],
      ['fnd_ashes_to_power', 3],
      ['fnd_crimson_momentum', 4],
      ['fnd_relentless_pressure', 3],
      ['fnd_frenzied_draw', 3],
      ['fnd_scorch_mark', 3],
      ['fnd_desperate_gambit', 2],
      ['fnd_wild_ignition', 3],
      ['atk_inferno_jab', 4],
      ['atk_hellfire_kick', 4],
      ['atk_tempest_barrage', 4],
      ['atk_cataclysm_uppercut', 3],
      ['atk_cinder_rush', 4],
      ['act_overdrive_surge', 2],
      ['ast_ember_gauntlets', 2]
    ])
  },
  {
    id: 'sora-astral-tactician',
    name: 'Sora — Astral Tactician',
    archetype: 'Ranged / Control / Draw',
    description: 'Void / Water / Order ranged tactician focused on hand sculpting, check bonuses, speed disruption, and precision Ranged strikes.',
    character: getCardById('char_sora'),
    cards: buildListFromCounts([
      ['fnd_astral_sight', 4],
      ['fnd_tidal_flow', 4],
      ['fnd_void_anchor', 4],
      ['fnd_arcane_calibration', 3],
      ['fnd_mirror_pool', 3],
      ['fnd_starlight_focus', 4],
      ['fnd_chrono_trap', 3],
      ['fnd_ethereal_step', 3],
      ['fnd_leyline_conduit', 3],
      ['fnd_calm_horizon', 2],
      ['atk_starlight_bolt', 4],
      ['atk_abyssal_lance', 4],
      ['atk_riptide_pulse', 4],
      ['atk_singularity_beam', 3],
      ['atk_phase_reversal', 3],
      ['act_astral_redirect', 3],
      ['ast_celestial_orrery', 2]
    ])
  }
];

export function getPrebuiltDeckById(deckId) {
  return PREBUILT_DECKS.find(d => d.id === deckId) || PREBUILT_DECKS[0];
}

export function validateDeck(character, cards) {
  const errors = [];
  const warnings = [];
  if (!character || character.type !== 'Character') {
    errors.push('Deck must have a valid Character card.');
  }
  const list = Array.isArray(cards) ? cards : [];
  if (list.length < 50) {
    errors.push(`Deck has ${list.length} cards (minimum 50 required in UniVersus).`);
  }

  // Max 4 copies per card name
  const counts = {};
  for (const c of list) {
    counts[c.name] = (counts[c.name] || 0) + 1;
    if (counts[c.name] > 4) {
      errors.push(`Too many copies of "${c.name}" (max 4 allowed).`);
    }
  }

  // Symbol attunement check (at least 1 shared symbol across the deck)
  if (character && Array.isArray(character.symbols) && character.symbols.length > 0) {
    const charSymbols = character.symbols.map(s => s.toLowerCase());
    const validCommonSymbols = charSymbols.filter(sym =>
      list.every(c => {
        const syms = (c.symbols || []).map(s => s.toLowerCase());
        return syms.includes('all') || syms.includes(sym) || syms.length === 0;
      })
    );
    if (validCommonSymbols.length === 0 && list.length > 0) {
      warnings.push(`Cards do not all share a single common symbol with ${character.name} (${charSymbols.join(', ')}).`);
    }
  }

  return {
    valid: errors.length === 0,
    errors: [...new Set(errors)],
    warnings
  };
}

export function parseImportedDeck(input) {
  const data = typeof input === 'string' ? JSON.parse(input) : input;
  if (!data || typeof data !== 'object') {
    throw new Error('Invalid deck JSON.');
  }

  const character = normalizeCard(data.character);
  if (!character) {
    throw new Error('Imported JSON is missing a "character" object.');
  }
  character.type = 'Character';

  let rawCards = [];
  if (Array.isArray(data.cards)) {
    rawCards = data.cards;
  } else if (Array.isArray(data.all_cards)) {
    rawCards = data.all_cards;
  } else if (data.deck && typeof data.deck === 'object') {
    rawCards = [
      ...(data.deck.foundations || []),
      ...(data.deck.attacks || []),
      ...(data.deck.actions || []),
      ...(data.deck.assets || [])
    ];
  } else {
    throw new Error('Imported JSON must contain "cards", "all_cards", or "deck".');
  }

  const cards = rawCards.map(normalizeCard).filter(Boolean);
  return {
    id: data.id || `custom_${Date.now()}`,
    name: data.name || `${character.name} (Imported)`,
    archetype: data.archetype || 'Custom Deck',
    description: data.description || `Custom imported deck (${cards.length} cards).`,
    character,
    cards
  };
}
