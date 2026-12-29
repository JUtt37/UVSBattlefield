// Authoritative UniVersus (UVS) Rules Engine
// Shared identically by local Hotseat, Solo AI, and the LAN Multiplayer Server.

import { getPrebuiltDeckById, normalizeCard } from '../data/card-library.js';
import {
  parseKeywords,
  cardHasTrait,
  getCardAbilities,
  canPayAbilityCosts,
  meetsAbilityConditions,
  payAbilityCosts,
  executeAbilityEffect
} from './abilities.js';

export function canBlockZone(attackZone, blockZone) {
  if (!attackZone || !blockZone) return false;
  const a = String(attackZone).toLowerCase();
  const b = String(blockZone).toLowerCase();
  if (a === b) return true;
  if (a === 'mid' || b === 'mid') return true;
  return false;
}

export class UVSEngine {
  constructor(options = {}) {
    this.rng = options.rng || Math.random;
    this._uidCounter = 1;
    this._logCounter = 1;
    this._lastMilled = [];
    this.state = this._createEmptyState();
  }

  _nextUid(prefix) {
    return `${prefix}_${this._uidCounter++}`;
  }

  _createEmptyState() {
    return {
      gameStarted: false,
      gameOver: false,
      winner: null,
      winReason: null,
      turn: 1,
      activePlayer: 0,
      phase: 'Lobby', // Lobby | Mulligan | Start | Combat | End | GameOver
      step: 'Setup',  // Setup | Ready | Review | Draw | Main | Enhance | Block | Damage | Cleanup
      players: [this._createEmptyPlayer(0, 'Player 1'), this._createEmptyPlayer(1, 'Player 2')],
      attackSequence: this._createEmptyAttackSequence(),
      pendingPrompt: null,
      lastCheck: null,
      usedAbilitiesThisTurn: [],
      turnFlags: {
        attackPlayedThisTurn: false,
        attacksPlayedNames: {}
      },
      log: []
    };
  }

  _createEmptyPlayer(id, name) {
    return {
      id,
      name,
      deckId: null,
      deckName: '',
      health: 25,
      maxHealth: 25,
      handSize: 6,
      character: null,
      deck: [],
      hand: [],
      cardPool: [],
      foundations: [],
      assets: [],
      discard: [],
      momentum: [],
      removed: [],
      mulliganDone: false,
      nextCheckBonus: [],   // [{ bonus, rangedBonus, attackOnly, source }]
      turnCheckBonuses: [], // [{ trait, bonus, source }]
      breakerPenalty: 0
    };
  }

  _createEmptyAttackSequence() {
    return {
      active: false,
      currentAttack: null,
      attackingPlayer: null,
      defendingPlayer: null,
      currentStep: null, // Enhance | Block | Damage
      currentEnhancePlayer: null,
      enhancePasses: 0,
      speedModifier: 0,
      damageModifier: 0,
      blockAttempted: false,
      blockSuccess: false,
      blockType: null, // 'full' | 'partial' | null
      blockCard: null,
      damageDealt: 0,
      powerfulUsed: 0,
      exUsed: 0,
      onDamageEffects: [],
      onBlockedEffects: []
    };
  }

  _shuffle(arr) {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(this.rng() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }

  _log(message, category = 'info', playerIndex = null) {
    this.state.log.unshift({
      id: this._logCounter++,
      turn: this.state.turn,
      phase: this.state.phase,
      category, // info | check | attack | enhance | block | damage | response | system | win
      playerIndex,
      message,
      ts: Date.now()
    });
    if (this.state.log.length > 160) {
      this.state.log.length = 160;
    }
  }

  _cloneCardInstance(rawCard, ownerIndex) {
    const norm = normalizeCard(rawCard);
    return {
      ...norm,
      uniqueId: this._nextUid(`p${ownerIndex}`),
      owner: ownerIndex,
      committed: false,
      faceDown: false,
      dealtDamage: false
    };
  }

  startGame({ playerDecks, playerNames = ['Player 1', 'Player 2'], startingPlayer = 0 } = {}) {
    this.state = this._createEmptyState();
    this.state.gameStarted = true;
    this.state.activePlayer = startingPlayer;
    this.state.turn = 1;
    this.state.phase = 'Mulligan';
    this.state.step = 'Mulligan';

    for (let pIdx = 0; pIdx < 2; pIdx++) {
      const spec = (playerDecks && playerDecks[pIdx]) || getPrebuiltDeckById(pIdx === 0 ? 'talim-wind-dancer' : 'kaelen-iron-vanguard');
      const deckObj = typeof spec === 'string' ? getPrebuiltDeckById(spec) : spec;
      const player = this.state.players[pIdx];
      player.name = playerNames[pIdx] || `Player ${pIdx + 1}`;
      player.deckId = deckObj.id || `deck_${pIdx}`;
      player.deckName = deckObj.name || deckObj.character?.name || 'Custom Deck';

      const charCard = this._cloneCardInstance(deckObj.character, pIdx);
      charCard.type = 'Character';
      player.character = charCard;
      player.maxHealth = charCard.vitality || 25;
      player.health = player.maxHealth;
      player.handSize = charCard.handSize || 6;

      player.deck = (deckObj.cards || []).map(c => this._cloneCardInstance(c, pIdx));
      this._shuffle(player.deck);

      // Draw initial hand
      this._drawCards(pIdx, player.handSize, true);
    }

    this._log(
      `Match started: ${this.state.players[0].name} (${this.state.players[0].character.name}) vs ${this.state.players[1].name} (${this.state.players[1].character.name}).`,
      'system'
    );

    this.state.pendingPrompt = {
      type: 'MULLIGAN',
      playerIndex: startingPlayer,
      title: `${this.state.players[startingPlayer].name} — Mulligan Decision`,
      message: 'Keep your opening hand or shuffle it back and draw a fresh hand.'
    };

    return this.state;
  }

  _popTopDeck(playerIndex) {
    const player = this.state.players[playerIndex];
    if (player.deck.length === 0) {
      if (player.discard.length === 0) {
        return null;
      }
      // UVS Cycling rule: shuffle discard into deck and lose 10 vitality
      player.deck = player.discard.splice(0, player.discard.length).map(c => ({
        ...c,
        committed: false,
        faceDown: false,
        dealtDamage: false
      }));
      this._shuffle(player.deck);
      this._log(`${player.name} cycled their deck! Discard shuffled into deck (-10 vitality).`, 'damage', playerIndex);
      this._dealDamage(playerIndex, 10, 'Deck cycling penalty');
      if (this.state.gameOver) return null;
    }
    return player.deck.shift() || null;
  }

  _drawCards(playerIndex, count, silent = false) {
    const player = this.state.players[playerIndex];
    const drawn = [];
    for (let i = 0; i < count; i++) {
      if (this.state.gameOver) break;
      const card = this._popTopDeck(playerIndex);
      if (!card) break;
      player.hand.push(card);
      drawn.push(card);
    }
    if (!silent && drawn.length > 0) {
      this._log(`${player.name} drew ${drawn.length} card(s).`, 'info', playerIndex);
    }
    return drawn;
  }

  _dealDamage(targetPlayerIndex, amount, sourceLabel = 'damage') {
    if (amount <= 0 || this.state.gameOver) return;
    const target = this.state.players[targetPlayerIndex];
    target.health = Math.max(0, target.health - amount);
    if (target.health <= 0) {
      const winnerIdx = 1 - targetPlayerIndex;
      this.state.gameOver = true;
      this.state.winner = winnerIdx;
      this.state.phase = 'GameOver';
      this.state.step = 'GameOver';
      this.state.pendingPrompt = null;
      this.state.attackSequence = this._createEmptyAttackSequence();
      this.state.winReason = `${target.name} dropped to 0 vitality from ${sourceLabel}.`;
      this._log(`🏆 ${this.state.players[winnerIdx].name} WINS! (${this.state.winReason})`, 'win', winnerIdx);
    }
  }

  _removeCardFromLocation(playerIndex, cardUniqueId, location) {
    const player = this.state.players[playerIndex];
    const arr = player[location];
    if (!Array.isArray(arr)) return null;
    const idx = arr.findIndex(c => c.uniqueId === cardUniqueId);
    if (idx < 0) return null;
    return arr.splice(idx, 1)[0];
  }

  _findCard(playerIndex, cardUniqueId, location) {
    const player = this.state.players[playerIndex];
    if (location === 'character') {
      return player.character && player.character.uniqueId === cardUniqueId ? player.character : null;
    }
    const arr = player[location];
    if (!Array.isArray(arr)) return null;
    return arr.find(c => c.uniqueId === cardUniqueId) || null;
  }

  getActiveTerrainModifiers() {
    let speedMod = 0;
    let damageMod = 0;
    for (const p of this.state.players) {
      const stageCards = [...p.foundations, ...p.assets];
      for (const c of stageCards) {
        if (c.faceDown) continue;
        if (cardHasTrait(c, 'terrain')) {
          const text = (c.abilities || []).join(' ').toLowerCase();
          if (text.includes('-1 speed and -1 damage')) {
            speedMod -= 1;
            damageMod -= 1;
          }
        }
      }
    }
    return { speedMod, damageMod };
  }

  getEffectiveAttackStats() {
    const seq = this.state.attackSequence;
    if (!seq.active || !seq.currentAttack) return null;
    const baseSpeed = seq.currentAttack.attack?.speed ?? 0;
    const baseDamage = seq.currentAttack.attack?.damage ?? 0;
    const terrain = this.getActiveTerrainModifiers();
    return {
      speed: Math.max(0, baseSpeed + seq.speedModifier + terrain.speedMod),
      damage: Math.max(0, baseDamage + seq.damageModifier + terrain.damageMod),
      zone: seq.currentAttack.attack?.zone || 'mid',
      baseSpeed,
      baseDamage
    };
  }

  getAvailableAbilities(playerIndex) {
    const state = this.state;
    if (!state.gameStarted || state.gameOver) return [];

    const player = state.players[playerIndex];
    const results = [];

    const scan = (cards, location) => {
      for (const card of cards) {
        if (!card) continue;
        const abilities = getCardAbilities(card);
        for (const ab of abilities) {
          if (state.attackSequence.active && state.attackSequence.currentStep === 'Enhance') {
            if (state.attackSequence.currentEnhancePlayer !== playerIndex) continue;
            if (ab.kind !== 'enhance') continue;
            // In card pool, only Attacks & Actions (not Foundations waiting to build) can enhance
            if (location === 'cardPool' && card.type !== 'Attack' && card.type !== 'Action') continue;
            // In hand, only Actions can be played as enhances
            if (location === 'hand' && card.type !== 'Action') continue;
          } else if (!state.attackSequence.active && state.phase === 'Combat' && state.activePlayer === playerIndex) {
            if (ab.kind !== 'form' && ab.kind !== 'first_form') continue;
            if (location === 'hand' && card.type !== 'Action') continue;
            if (location === 'cardPool') continue;
          } else {
            continue;
          }

          if (!canPayAbilityCosts(state, playerIndex, card, location, ab)) continue;
          if (!meetsAbilityConditions(state, playerIndex, card, location, ab)) continue;

          results.push({
            cardUniqueId: card.uniqueId,
            cardName: card.name,
            cardType: card.type,
            location,
            abilityIndex: ab.index,
            ability: ab
          });
        }
      }
    };

    scan([player.character], 'character');
    scan(player.foundations, 'foundations');
    scan(player.assets, 'assets');
    scan(player.cardPool, 'cardPool');
    scan(player.hand, 'hand');

    // Keyword Enhances on current attack (Powerful: X, EX: X)
    if (
      state.attackSequence.active &&
      state.attackSequence.currentStep === 'Enhance' &&
      state.attackSequence.currentEnhancePlayer === playerIndex &&
      state.attackSequence.attackingPlayer === playerIndex &&
      player.momentum.length > 0
    ) {
      const atk = state.attackSequence.currentAttack;
      const kw = parseKeywords(atk);
      if (kw.powerful > 0) {
        results.push({
          cardUniqueId: atk.uniqueId,
          cardName: atk.name,
          cardType: 'Keyword',
          location: 'cardPool',
          keyword: 'powerful',
          keywordValue: kw.powerful,
          ability: {
            kind: 'enhance',
            rawText: `Powerful: ${kw.powerful} — Discard 1 momentum: +${kw.powerful} damage.`,
            effectText: `+${kw.powerful} damage`
          }
        });
      }
      if (kw.ex > 0) {
        results.push({
          cardUniqueId: atk.uniqueId,
          cardName: atk.name,
          cardType: 'Keyword',
          location: 'cardPool',
          keyword: 'ex',
          keywordValue: kw.ex,
          ability: {
            kind: 'enhance',
            rawText: `EX: ${kw.ex} — Discard 1 momentum: +${kw.ex} speed.`,
            effectText: `+${kw.ex} speed`
          }
        });
      }
    }

    return results;
  }

  _collectResponses(triggerType, triggerPlayerIndex) {
    const state = this.state;
    const candidates = [];

    for (let pIdx = 0; pIdx < 2; pIdx++) {
      const player = state.players[pIdx];
      const isTriggerOwner = pIdx === triggerPlayerIndex;
      const zones = [
        { cards: [player.character], location: 'character' },
        { cards: player.foundations, location: 'foundations' },
        { cards: player.assets, location: 'assets' }
      ];

      for (const { cards, location } of zones) {
        for (const card of cards) {
          if (!card) continue;
          const abilities = getCardAbilities(card);
          for (const ab of abilities) {
            if (ab.kind !== 'response') continue;
            if (ab.trigger !== triggerType) continue;

            // Ownership filtering for responses
            if (triggerType === 'attack_deals_damage' && !isTriggerOwner) continue;
            if ((triggerType === 'attack_blocked' || triggerType === 'attack_completely_blocked') && !isTriggerOwner) continue;
            if (triggerType === 'rival_enhance_played' && isTriggerOwner) continue;

            if (!canPayAbilityCosts(state, pIdx, card, location, ab)) continue;
            const usageKey = `${card.uniqueId}:${ab.index}`;
            if (state.usedAbilitiesThisTurn.includes(usageKey)) continue;

            candidates.push({
              playerIndex: pIdx,
              cardUniqueId: card.uniqueId,
              cardName: card.name,
              location,
              abilityIndex: ab.index,
              ability: ab
            });
          }
        }
      }
    }

    return candidates;
  }

  _openResponseWindow(triggerType, triggerPlayerIndex, onComplete) {
    const options = this._collectResponses(triggerType, triggerPlayerIndex);
    if (options.length === 0) {
      onComplete();
      return;
    }

    const responder = options[0].playerIndex;
    const playerOptions = options.filter(o => o.playerIndex === responder);
    this._afterResponseCallback = onComplete;
    this.state.pendingPrompt = {
      type: 'RESPONSE_WINDOW',
      playerIndex: responder,
      triggerType,
      title: `${this.state.players[responder].name} — Response Window`,
      message: `A trigger occurred (${triggerType.replace(/_/g, ' ')}). Activate a Response or Pass.`,
      options: playerOptions
    };
  }

  // ============================================================================
  // MAIN ACTION DISPATCHER
  // ============================================================================

  dispatch(playerIndex, action) {
    if (!action || typeof action !== 'object') {
      return { ok: false, error: 'Invalid action.' };
    }

    const state = this.state;

    if (action.type === 'NEW_GAME') {
      this.startGame(action);
      return { ok: true, state: this.state };
    }

    if (!state.gameStarted) {
      return { ok: false, error: 'Game has not started.' };
    }
    if (state.gameOver) {
      return { ok: false, error: 'Game is already over.' };
    }

    // Handle pending prompts first (strictly scoped to prompted player)
    if (state.pendingPrompt) {
      if (state.pendingPrompt.playerIndex !== playerIndex) {
        return { ok: false, error: `Waiting for ${state.players[state.pendingPrompt.playerIndex].name}.` };
      }
      return this._handlePromptAction(playerIndex, action);
    }

    // Normal gameplay actions
    switch (action.type) {
      case 'PLAY_CARD':
        return this._handlePlayCard(playerIndex, action.cardUniqueId);
      case 'USE_ABILITY':
        return this._handleUseAbility(playerIndex, action);
      case 'USE_KEYWORD_ENHANCE':
        return this._handleKeywordEnhance(playerIndex, action.keyword);
      case 'PASS_ENHANCE':
        return this._handlePassEnhance(playerIndex);
      case 'ATTEMPT_BLOCK':
        return this._handleAttemptBlock(playerIndex, action.cardUniqueId);
      case 'PASS_BLOCK':
        return this._handlePassBlock(playerIndex);
      case 'TOGGLE_FOUNDATION':
        return this._handleToggleFoundation(playerIndex, action.cardUniqueId);
      case 'END_TURN':
        return this._handleEndTurn(playerIndex);
      default:
        return { ok: false, error: `Unknown action: ${action.type}` };
    }
  }

  _handlePromptAction(playerIndex, action) {
    const prompt = this.state.pendingPrompt;

    // 1. MULLIGAN
    if (prompt.type === 'MULLIGAN') {
      if (action.type !== 'KEEP_HAND' && action.type !== 'MULLIGAN') {
        return { ok: false, error: 'Must Keep Hand or Mulligan.' };
      }
      const player = this.state.players[playerIndex];
      if (action.type === 'MULLIGAN') {
        player.deck.push(...player.hand);
        player.hand = [];
        this._shuffle(player.deck);
        this._drawCards(playerIndex, player.handSize, true);
        this._log(`${player.name} mulliganed and drew a fresh hand of ${player.hand.length}.`, 'system', playerIndex);
      } else {
        this._log(`${player.name} kept their opening hand.`, 'system', playerIndex);
      }
      player.mulliganDone = true;

      const other = 1 - playerIndex;
      if (!this.state.players[other].mulliganDone) {
        this.state.pendingPrompt = {
          type: 'MULLIGAN',
          playerIndex: other,
          title: `${this.state.players[other].name} — Mulligan Decision`,
          message: 'Keep your opening hand or shuffle it back and draw a fresh hand.'
        };
      } else {
        this.state.pendingPrompt = null;
        // Turn 1: First player skips Start Phase directly into Combat Phase
        this.state.phase = 'Combat';
        this.state.step = 'Main';
        this._log(`Mulligans complete! Turn 1 begins — ${this.state.players[this.state.activePlayer].name} skips the Start Phase on Turn 1.`, 'system', this.state.activePlayer);
      }
      return { ok: true, state: this.state };
    }

    // 2. REVIEW STEP
    if (prompt.type === 'REVIEW_STEP') {
      const player = this.state.players[playerIndex];
      if (action.type === 'REVIEW_DISCARD') {
        const idx = player.hand.findIndex(c => c.uniqueId === action.cardUniqueId);
        if (idx < 0) return { ok: false, error: 'Card not found in hand.' };
        const discarded = player.hand.splice(idx, 1)[0];
        player.discard.push(discarded);
        this._log(`${player.name} discarded ${discarded.name} during Review Step.`, 'info', playerIndex);
      } else if (action.type === 'REVIEW_SKIP') {
        this._log(`${player.name} skipped Review Step.`, 'info', playerIndex);
      } else {
        return { ok: false, error: 'Must discard 1 card or skip Review Step.' };
      }

      this.state.pendingPrompt = null;
      this._finishStartPhaseDraw(playerIndex);
      return { ok: true, state: this.state };
    }

    // 3. COMMIT FOR CHECK (Play Card or Block)
    if (prompt.type === 'COMMIT_CHECK') {
      if (action.type !== 'COMMIT_FOR_CHECK') {
        return { ok: false, error: 'Must choose whether to commit foundations for the check.' };
      }
      const accept = Boolean(action.accept);
      const ctx = prompt.context;
      this.state.pendingPrompt = null;

      if (ctx.kind === 'play_card') {
        if (accept) {
          this._commitFoundations(playerIndex, ctx.shortfall);
          this.state.lastCheck.committedCount = ctx.shortfall;
          this.state.lastCheck.passed = true;
          this._log(`${this.state.players[playerIndex].name} committed ${ctx.shortfall} foundation(s) to pass the check for ${ctx.card.name}.`, 'check', playerIndex);
          this._completePlayCardSuccess(playerIndex, ctx.card, ctx.asActionEnhance);
        } else {
          this._completePlayCardFailure(playerIndex, ctx.card);
        }
      } else if (ctx.kind === 'block') {
        if (accept) {
          this._commitFoundations(playerIndex, ctx.shortfall);
          this.state.lastCheck.committedCount = ctx.shortfall;
          this.state.lastCheck.passed = true;
          this._log(`${this.state.players[playerIndex].name} committed ${ctx.shortfall} foundation(s) to complete the block with ${ctx.card.name}!`, 'block', playerIndex);
          this._completeBlockSuccess(playerIndex, ctx.card);
        } else {
          this._completeBlockFailure(playerIndex, ctx.card);
        }
      }
      return { ok: true, state: this.state };
    }

    // 4. ABILITY CHOICE
    if (prompt.type === 'ABILITY_CHOICE') {
      if (action.type !== 'CHOOSE_OPTION') {
        return { ok: false, error: 'Must select an option.' };
      }
      const choiceIndex = Number(action.choiceIndex || 0);
      const { cardUniqueId, location, abilityIndex, isResponse } = prompt.context;
      this.state.pendingPrompt = null;

      const card = this._findCard(playerIndex, cardUniqueId, location);
      const ability = getCardAbilities(card)[abilityIndex];
      if (card && ability) {
        this._finalizeAbilityExecution(playerIndex, card, location, ability, choiceIndex, isResponse);
      }
      return { ok: true, state: this.state };
    }

    // 5. RESPONSE WINDOW
    if (prompt.type === 'RESPONSE_WINDOW') {
      if (action.type === 'PASS_RESPONSE') {
        const cb = this._afterResponseCallback;
        this._afterResponseCallback = null;
        this.state.pendingPrompt = null;
        if (cb) cb();
        return { ok: true, state: this.state };
      }
      if (action.type === 'USE_RESPONSE') {
        const opt = prompt.options.find(
          o => o.cardUniqueId === action.cardUniqueId && o.abilityIndex === action.abilityIndex
        );
        if (!opt) return { ok: false, error: 'Invalid response option.' };
        const card = this._findCard(playerIndex, opt.cardUniqueId, opt.location);
        const ability = getCardAbilities(card)[opt.abilityIndex];
        this.state.pendingPrompt = null;

        if (ability.choices && action.choiceIndex === undefined) {
          this.state.pendingPrompt = {
            type: 'ABILITY_CHOICE',
            playerIndex,
            title: `${card.name} — Choose Effect`,
            message: ability.rawText,
            choices: ability.choices,
            context: { cardUniqueId: opt.cardUniqueId, location: opt.location, abilityIndex: opt.abilityIndex, isResponse: true }
          };
          return { ok: true, state: this.state };
        }

        this._finalizeAbilityExecution(playerIndex, card, opt.location, ability, action.choiceIndex || 0, true);
        return { ok: true, state: this.state };
      }
      return { ok: false, error: 'Must use a Response or Pass.' };
    }

    // 6. MOMENTUM CHOICE (End of Turn)
    if (prompt.type === 'MOMENTUM_CHOICE') {
      if (action.type !== 'RESOLVE_MOMENTUM') {
        return { ok: false, error: 'Must resolve end-of-turn momentum choices.' };
      }
      const decisions = action.decisions || {}; // { [uniqueId]: 'momentum' | 'discard' }
      this.state.pendingPrompt = null;
      this._finishEndTurnDistribution(playerIndex, decisions);
      return { ok: true, state: this.state };
    }

    return { ok: false, error: 'Unhandled prompt state.' };
  }

  _commitFoundations(playerIndex, count) {
    const player = this.state.players[playerIndex];
    let committed = 0;
    for (const f of player.foundations) {
      if (!f.committed && committed < count) {
        f.committed = true;
        committed++;
      }
    }
    return committed;
  }

  _calculateDifficulty(playerIndex, card) {
    const player = this.state.players[playerIndex];
    let diff = (card.difficulty || 0) + player.cardPool.length;

    // Apply Breaker penalty from opponent's blocked attack
    if (player.breakerPenalty > 0) {
      diff += player.breakerPenalty;
    }

    // Calculate check bonuses
    let bonus = 0;
    if (player.nextCheckBonus.length > 0) {
      const next = player.nextCheckBonus[0];
      if (!next.attackOnly || card.type === 'Attack') {
        bonus += card.type === 'Attack' && cardHasTrait(card, 'ranged') ? next.rangedBonus : next.bonus;
      }
    }
    for (const tb of player.turnCheckBonuses) {
      if (card.type === 'Attack' && cardHasTrait(card, tb.trait)) {
        bonus += tb.bonus;
      }
    }

    return { requiredDifficulty: Math.max(0, diff), bonus };
  }

  _consumeNextCheckBonus(playerIndex, card) {
    const player = this.state.players[playerIndex];
    player.breakerPenalty = 0;
    if (player.nextCheckBonus.length > 0) {
      const next = player.nextCheckBonus[0];
      if (!next.attackOnly || card.type === 'Attack') {
        player.nextCheckBonus.shift();
      }
    }
  }

  _handlePlayCard(playerIndex, cardUniqueId) {
    const state = this.state;
    const player = state.players[playerIndex];

    // Can play normal cards during Combat Main (active player), OR Action cards during Enhance Step (priority player)
    const isEnhanceActionWindow =
      state.attackSequence.active &&
      state.attackSequence.currentStep === 'Enhance' &&
      state.attackSequence.currentEnhancePlayer === playerIndex;

    const isNormalCombatWindow =
      !state.attackSequence.active &&
      state.phase === 'Combat' &&
      state.activePlayer === playerIndex;

    if (!isEnhanceActionWindow && !isNormalCombatWindow) {
      return { ok: false, error: 'Cannot play cards right now.' };
    }

    const idx = player.hand.findIndex(c => c.uniqueId === cardUniqueId);
    if (idx < 0) return { ok: false, error: 'Card not found in hand.' };
    const card = player.hand[idx];

    if (isEnhanceActionWindow) {
      if (card.type !== 'Action' || !getCardAbilities(card).some(a => a.kind === 'enhance')) {
        return { ok: false, error: 'During Enhance Step you can only play Action cards with Enhance abilities from hand.' };
      }
    }

    if (player.cardPool.length >= 10) {
      return { ok: false, error: 'Card Pool is full (max 10 cards).' };
    }

    // Perform control check
    const { requiredDifficulty, bonus } = this._calculateDifficulty(playerIndex, card);
    const checkCard = this._popTopDeck(playerIndex);
    if (this.state.gameOver) return { ok: true, state: this.state };
    if (!checkCard) {
      return { ok: false, error: 'No cards left in deck or discard to perform control check.' };
    }

    player.discard.push(checkCard);
    const rawControl = checkCard.control ?? 0;
    const checkValue = rawControl + bonus;
    this._consumeNextCheckBonus(playerIndex, card);

    this.state.lastCheck = {
      playerIndex,
      cardName: card.name,
      checkCard: { name: checkCard.name, control: rawControl, image: checkCard.image, type: checkCard.type },
      bonus,
      checkValue,
      requiredDifficulty,
      passed: checkValue >= requiredDifficulty,
      committedCount: 0,
      kind: isEnhanceActionWindow ? 'action_enhance' : 'play',
      ts: Date.now()
    };

    if (checkValue >= requiredDifficulty) {
      this._log(
        `${player.name} checked ${checkCard.name} (${checkValue}${bonus ? ` w/ +${bonus}` : ''}) vs Diff ${requiredDifficulty} — PASSED! Played ${card.name}.`,
        'check',
        playerIndex
      );
      this._completePlayCardSuccess(playerIndex, card, isEnhanceActionWindow);
      return { ok: true, state: this.state };
    }

    // Shortfall — check if player has enough ready foundations
    const shortfall = requiredDifficulty - checkValue;
    const readyFoundations = player.foundations.filter(f => !f.committed);

    if (readyFoundations.length >= shortfall) {
      this.state.pendingPrompt = {
        type: 'COMMIT_CHECK',
        playerIndex,
        title: `Control Check Short by ${shortfall}`,
        message: `Checked ${checkCard.name} (${checkValue}) vs Difficulty ${requiredDifficulty} for ${card.name}. Commit ${shortfall} ready foundation(s) to pass?`,
        shortfall,
        canCommit: true,
        context: { kind: 'play_card', card, shortfall, asActionEnhance: isEnhanceActionWindow }
      };
      return { ok: true, state: this.state };
    }

    // Cannot cover shortfall → failure
    this._completePlayCardFailure(playerIndex, card, isEnhanceActionWindow);
    return { ok: true, state: this.state };
  }

  _completePlayCardSuccess(playerIndex, card, asActionEnhance = false) {
    const player = this.state.players[playerIndex];
    const idx = player.hand.findIndex(c => c.uniqueId === card.uniqueId);
    if (idx >= 0) player.hand.splice(idx, 1);
    player.cardPool.push(card);

    if (asActionEnhance) {
      const enhanceAb = getCardAbilities(card).find(a => a.kind === 'enhance');
      if (enhanceAb) {
        if (enhanceAb.choices) {
          this.state.pendingPrompt = {
            type: 'ABILITY_CHOICE',
            playerIndex,
            title: `${card.name} — Choose Enhance Effect`,
            message: enhanceAb.rawText,
            choices: enhanceAb.choices,
            context: { cardUniqueId: card.uniqueId, location: 'cardPool', abilityIndex: enhanceAb.index, isResponse: false }
          };
          return;
        }
        this._finalizeAbilityExecution(playerIndex, card, 'cardPool', enhanceAb, 0, false);
      }
      return;
    }

    if (card.type === 'Attack') {
      this.state.turnFlags.attackPlayedThisTurn = true;
      this.state.turnFlags.attacksPlayedNames[card.name] = (this.state.turnFlags.attacksPlayedNames[card.name] || 0) + 1;
      this._startAttackSequence(playerIndex, card);
    } else if (card.type === 'Action') {
      // Check for Form ability on Action played in main phase
      const formAb = getCardAbilities(card).find(a => a.kind === 'form' || a.kind === 'first_form');
      if (formAb) {
        const logs = executeAbilityEffect(this, playerIndex, card, formAb, 0);
        logs.forEach(l => this._log(`${card.name}: ${l}`, 'enhance', playerIndex));
      }
    }
  }

  _completePlayCardFailure(playerIndex, card, asActionEnhance = false) {
    const player = this.state.players[playerIndex];
    const idx = player.hand.findIndex(c => c.uniqueId === card.uniqueId);
    if (idx >= 0) {
      player.discard.push(player.hand.splice(idx, 1)[0]);
    }
    this._log(`${player.name} FAILED the check for ${card.name}! Card discarded.`, 'check', playerIndex);

    if (asActionEnhance) {
      // Failed action enhance during attack does not force-end an opponent's turn; just passes priority or returns to enhance
      return;
    }

    // Active player failed a play check -> Forced End Turn (classic UVS rule)
    this._log(`Forced Turn End for ${player.name}!`, 'system', playerIndex);
    this._handleEndTurn(playerIndex, true);
  }

  _startAttackSequence(attackerIndex, attackCard) {
    const defenderIndex = 1 - attackerIndex;
    const kw = parseKeywords(attackCard);

    this.state.attackSequence = {
      ...this._createEmptyAttackSequence(),
      active: true,
      currentAttack: attackCard,
      attackingPlayer: attackerIndex,
      defendingPlayer: defenderIndex,
      currentStep: 'Enhance',
      currentEnhancePlayer: attackerIndex,
      enhancePasses: 0
    };
    this.state.step = 'Enhance';

    const stats = this.getEffectiveAttackStats();
    this._log(
      `⚔️ ${this.state.players[attackerIndex].name} attacks with ${attackCard.name} (${stats.speed} ${stats.zone.toUpperCase()} / ${stats.damage} DMG${kw.raw.length ? ` · ${kw.raw.join(', ')}` : ''})!`,
      'attack',
      attackerIndex
    );

    // Apply Stun: X immediately when attack is played
    if (kw.stun > 0) {
      const committed = this._commitFoundations(defenderIndex, kw.stun);
      if (committed > 0) {
        this._log(`Stun: ${kw.stun} committed ${committed} of ${this.state.players[defenderIndex].name}'s foundation(s)!`, 'attack', attackerIndex);
      }
    }

    // Check Response windows for Weapon / Multiple attacks
    const triggerType = kw.weapon ? 'weapon_attack_played' : kw.multiple > 0 ? 'multiple_attack_played' : 'attack_played';
    this._openResponseWindow(triggerType, attackerIndex, () => {
      // Continue cleanly in Enhance Step
    });
  }

  _handleUseAbility(playerIndex, { cardUniqueId, location, abilityIndex, choiceIndex }) {
    const state = this.state;
    const card = this._findCard(playerIndex, cardUniqueId, location);
    if (!card) return { ok: false, error: 'Card not found.' };

    const abilities = getCardAbilities(card);
    const ability = abilities[abilityIndex];
    if (!ability) return { ok: false, error: 'Ability not found.' };

    const isEnhanceStep =
      state.attackSequence.active &&
      state.attackSequence.currentStep === 'Enhance' &&
      state.attackSequence.currentEnhancePlayer === playerIndex;

    const isFormWindow =
      !state.attackSequence.active &&
      state.phase === 'Combat' &&
      state.activePlayer === playerIndex;

    if (ability.kind === 'enhance' && !isEnhanceStep) {
      return { ok: false, error: 'Cannot play an Enhance right now.' };
    }
    if ((ability.kind === 'form' || ability.kind === 'first_form') && !isFormWindow) {
      return { ok: false, error: 'Cannot play a Form right now.' };
    }

    // If playing an Action card from hand as an enhance, route through PLAY_CARD check!
    if (location === 'hand' && card.type === 'Action' && ability.kind === 'enhance') {
      return this._handlePlayCard(playerIndex, cardUniqueId);
    }

    if (!canPayAbilityCosts(state, playerIndex, card, location, ability)) {
      return { ok: false, error: 'Cannot pay ability costs.' };
    }
    if (!meetsAbilityConditions(state, playerIndex, card, location, ability)) {
      return { ok: false, error: 'Ability conditions not met or already used this turn.' };
    }

    if (ability.choices && choiceIndex === undefined) {
      state.pendingPrompt = {
        type: 'ABILITY_CHOICE',
        playerIndex,
        title: `${card.name} — Choose Effect`,
        message: ability.rawText,
        choices: ability.choices,
        context: { cardUniqueId, location, abilityIndex, isResponse: false }
      };
      return { ok: true, state: this.state };
    }

    this._finalizeAbilityExecution(playerIndex, card, location, ability, choiceIndex || 0, false);
    return { ok: true, state: this.state };
  }

  _finalizeAbilityExecution(playerIndex, card, location, ability, choiceIndex, isResponse) {
    payAbilityCosts(this, playerIndex, card, location, ability);
    this.state.usedAbilitiesThisTurn.push(`${card.uniqueId}:${ability.index}`);
    const logs = executeAbilityEffect(this, playerIndex, card, ability, choiceIndex);
    this._log(
      `${isResponse ? '⚡ Response' : ability.kind === 'enhance' ? '✨ Enhance' : '📜 Form'} — ${this.state.players[playerIndex].name} uses ${card.name}: ${logs.join(' ')}`,
      isResponse ? 'response' : 'enhance',
      playerIndex
    );

    if (this.state.gameOver) return;

    if (isResponse) {
      const cb = this._afterResponseCallback;
      this._afterResponseCallback = null;
      if (cb) cb();
      return;
    }

    if (ability.kind === 'enhance' && this.state.attackSequence.active && this.state.attackSequence.currentStep === 'Enhance') {
      // Check if rival has a Response to enhance played
      this._openResponseWindow('rival_enhance_played', playerIndex, () => {
        if (!this.state.attackSequence.active || this.state.gameOver) return;
        this.state.attackSequence.enhancePasses = 0;
        this.state.attackSequence.currentEnhancePlayer = 1 - playerIndex;
      });
    }
  }

  _handleKeywordEnhance(playerIndex, keyword) {
    const seq = this.state.attackSequence;
    if (!seq.active || seq.currentStep !== 'Enhance' || seq.currentEnhancePlayer !== playerIndex || seq.attackingPlayer !== playerIndex) {
      return { ok: false, error: 'Cannot use keyword enhance right now.' };
    }
    const player = this.state.players[playerIndex];
    if (player.momentum.length === 0) {
      return { ok: false, error: 'Need at least 1 momentum.' };
    }
    const kw = parseKeywords(seq.currentAttack);
    if (keyword === 'powerful' && kw.powerful > 0) {
      player.discard.push(player.momentum.pop());
      seq.damageModifier += kw.powerful;
      seq.powerfulUsed++;
      this._log(`🔥 ${player.name} triggered Powerful: ${kw.powerful} (discarded 1 momentum) → +${kw.powerful} damage!`, 'enhance', playerIndex);
    } else if (keyword === 'ex' && kw.ex > 0) {
      player.discard.push(player.momentum.pop());
      seq.speedModifier += kw.ex;
      seq.exUsed++;
      this._log(`⚡ ${player.name} triggered EX: ${kw.ex} (discarded 1 momentum) → +${kw.ex} speed!`, 'enhance', playerIndex);
    } else {
      return { ok: false, error: `Attack does not have ${keyword}.` };
    }

    seq.enhancePasses = 0;
    seq.currentEnhancePlayer = 1 - playerIndex;
    return { ok: true, state: this.state };
  }

  _handlePassEnhance(playerIndex) {
    const seq = this.state.attackSequence;
    if (!seq.active || seq.currentStep !== 'Enhance') {
      return { ok: false, error: 'Not in Enhance Step.' };
    }
    if (seq.currentEnhancePlayer !== playerIndex) {
      return { ok: false, error: 'Not your priority to pass.' };
    }

    seq.enhancePasses++;
    this._log(`${this.state.players[playerIndex].name} passed Enhance.`, 'info', playerIndex);

    if (seq.enhancePasses >= 2) {
      seq.currentStep = 'Block';
      this.state.step = 'Block';
      const stats = this.getEffectiveAttackStats();
      this._log(
        `🛡️ Block Step — ${this.state.players[seq.defendingPlayer].name} may block ${seq.currentAttack.name} (${stats.speed} ${stats.zone.toUpperCase()} / ${stats.damage} DMG).`,
        'block',
        seq.defendingPlayer
      );
    } else {
      seq.currentEnhancePlayer = 1 - playerIndex;
    }

    return { ok: true, state: this.state };
  }

  _handleAttemptBlock(playerIndex, cardUniqueId) {
    const seq = this.state.attackSequence;
    if (!seq.active || seq.currentStep !== 'Block' || seq.defendingPlayer !== playerIndex) {
      return { ok: false, error: 'Not your Block Step.' };
    }
    if (seq.blockAttempted) {
      return { ok: false, error: 'Block already attempted.' };
    }

    const defender = this.state.players[playerIndex];
    const idx = defender.hand.findIndex(c => c.uniqueId === cardUniqueId);
    if (idx < 0) return { ok: false, error: 'Block card not found in hand.' };

    const blockCard = defender.hand[idx];
    if (!blockCard.block || blockCard.block.modifier === null || blockCard.block.modifier === undefined) {
      return { ok: false, error: 'That card has no block modifier.' };
    }

    const attackZone = seq.currentAttack.attack?.zone || 'mid';
    const blockZone = blockCard.block.zone;
    if (!canBlockZone(attackZone, blockZone)) {
      return { ok: false, error: `Cannot block a ${attackZone.toUpperCase()} attack with a ${blockZone.toUpperCase()} block!` };
    }

    // Block difficulty = modified attack speed + block modifier + defender's existing card pool count
    const stats = this.getEffectiveAttackStats();
    const blockDifficulty = Math.max(0, stats.speed + blockCard.block.modifier + defender.cardPool.length);

    const checkCard = this._popTopDeck(playerIndex);
    if (this.state.gameOver) return { ok: true, state: this.state };
    if (!checkCard) return { ok: false, error: 'No cards left for block check.' };

    defender.discard.push(checkCard);
    const checkValue = checkCard.control ?? 0;

    this.state.lastCheck = {
      playerIndex,
      cardName: `Block (${blockCard.name})`,
      checkCard: { name: checkCard.name, control: checkValue, image: checkCard.image, type: checkCard.type },
      bonus: 0,
      checkValue,
      requiredDifficulty: blockDifficulty,
      passed: checkValue >= blockDifficulty,
      committedCount: 0,
      kind: 'block',
      ts: Date.now()
    };

    if (checkValue >= blockDifficulty) {
      this._log(
        `${defender.name} checked ${checkCard.name} (${checkValue}) vs Block Diff ${blockDifficulty} — BLOCK PASSED with ${blockCard.name}!`,
        'block',
        playerIndex
      );
      this._completeBlockSuccess(playerIndex, blockCard);
      return { ok: true, state: this.state };
    }

    const shortfall = blockDifficulty - checkValue;
    const ready = defender.foundations.filter(f => !f.committed);

    if (ready.length >= shortfall) {
      this.state.pendingPrompt = {
        type: 'COMMIT_CHECK',
        playerIndex,
        title: `Block Check Short by ${shortfall}`,
        message: `Checked ${checkCard.name} (${checkValue}) vs Block Difficulty ${blockDifficulty} for ${blockCard.name}. Commit ${shortfall} foundation(s) to block?`,
        shortfall,
        canCommit: true,
        context: { kind: 'block', card: blockCard, shortfall }
      };
      return { ok: true, state: this.state };
    }

    this._completeBlockFailure(playerIndex, blockCard);
    return { ok: true, state: this.state };
  }

  _completeBlockSuccess(defenderIndex, blockCard) {
    const seq = this.state.attackSequence;
    const defender = this.state.players[defenderIndex];
    const idx = defender.hand.findIndex(c => c.uniqueId === blockCard.uniqueId);
    if (idx >= 0) defender.hand.splice(idx, 1);
    defender.cardPool.push(blockCard);

    const attackZone = (seq.currentAttack.attack?.zone || 'mid').toLowerCase();
    const blockZone = (blockCard.block?.zone || 'mid').toLowerCase();

    seq.blockAttempted = true;
    seq.blockSuccess = true;
    seq.blockCard = blockCard;
    seq.blockType = attackZone === blockZone ? 'full' : 'partial';

    // Apply Breaker: X penalty to attacker's next check
    const kw = parseKeywords(seq.currentAttack);
    if (kw.breaker > 0) {
      this.state.players[seq.attackingPlayer].breakerPenalty += kw.breaker;
      this._log(`Breaker: ${kw.breaker} — ${this.state.players[seq.attackingPlayer].name}'s next check gets +${kw.breaker} difficulty!`, 'block', defenderIndex);
    }

    // Resolve any queued "If this attack is blocked" effects
    for (const eff of seq.onBlockedEffects) {
      this._resolveConditionalClause(eff.playerIndex, eff.source, eff.clause);
    }

    const trigger = seq.blockType === 'full' ? 'attack_completely_blocked' : 'attack_blocked';
    this._openResponseWindow(trigger, defenderIndex, () => {
      this._resolveDamageStep();
    });
  }

  _completeBlockFailure(defenderIndex, blockCard) {
    const seq = this.state.attackSequence;
    const defender = this.state.players[defenderIndex];
    const idx = defender.hand.findIndex(c => c.uniqueId === blockCard.uniqueId);
    if (idx >= 0) defender.discard.push(defender.hand.splice(idx, 1)[0]);

    seq.blockAttempted = true;
    seq.blockSuccess = false;
    seq.blockType = null;
    this._log(`${defender.name}'s block with ${blockCard.name} FAILED!`, 'block', defenderIndex);
    this._resolveDamageStep();
  }

  _handlePassBlock(playerIndex) {
    const seq = this.state.attackSequence;
    if (!seq.active || seq.currentStep !== 'Block' || seq.defendingPlayer !== playerIndex) {
      return { ok: false, error: 'Not your Block Step.' };
    }
    seq.blockAttempted = true;
    seq.blockSuccess = false;
    this._log(`${this.state.players[playerIndex].name} chose not to block.`, 'block', playerIndex);
    this._resolveDamageStep();
    return { ok: true, state: this.state };
  }

  _resolveDamageStep() {
    if (this.state.gameOver) return;
    const seq = this.state.attackSequence;
    seq.currentStep = 'Damage';
    this.state.step = 'Damage';

    const attackerIndex = seq.attackingPlayer;
    const defenderIndex = seq.defendingPlayer;
    const attackCard = seq.currentAttack;
    const stats = this.getEffectiveAttackStats();
    const kw = parseKeywords(attackCard);

    let damage = stats.damage;
    let summary = '';

    if (seq.blockSuccess) {
      if (seq.blockType === 'full') {
        if (kw.throw) {
          damage = Math.ceil(damage / 2);
          summary = `Completely blocked, but Throw deals ${damage} half damage (rounded up)!`;
        } else {
          damage = 0;
          summary = `Completely blocked! 0 damage dealt.`;
        }
      } else {
        damage = Math.ceil(damage / 2);
        summary = `Partially blocked! ${damage} damage dealt (half, rounded up).`;
      }
    } else {
      summary = `Unblocked! ${damage} damage dealt to ${this.state.players[defenderIndex].name}.`;
    }

    seq.damageDealt = damage;

    if (damage > 0) {
      attackCard.dealtDamage = true;
      this._log(`💥 ${attackCard.name}: ${summary}`, 'damage', attackerIndex);
      this._dealDamage(defenderIndex, damage, attackCard.name);
      if (this.state.gameOver) return;

      // Resolve queued conditional on-damage effects
      for (const eff of seq.onDamageEffects) {
        this._resolveConditionalClause(eff.playerIndex, eff.source, eff.clause);
      }

      // Open Response window for "After your attack deals damage"
      this._openResponseWindow('attack_deals_damage', attackerIndex, () => {
        this._finishAttackSequence();
      });
      return;
    }

    this._log(`🛡️ ${attackCard.name}: ${summary}`, 'block', defenderIndex);
    this._finishAttackSequence();
  }

  _resolveConditionalClause(playerIndex, sourceName, clause) {
    const fakeAb = { effectText: clause, choices: null };
    const logs = executeAbilityEffect(this, playerIndex, { name: sourceName }, fakeAb, 0);
    if (logs.length > 0) {
      this._log(`Triggered (${sourceName}): ${logs.join(' ')}`, 'enhance', playerIndex);
    }
  }

  _finishAttackSequence() {
    if (this.state.gameOver) return;
    this.state.attackSequence = this._createEmptyAttackSequence();
    this.state.step = 'Main';
    this._log(`Attack resolved. Returning to ${this.state.players[this.state.activePlayer].name}'s Combat Phase.`, 'info', this.state.activePlayer);
  }

  _handleToggleFoundation(playerIndex, cardUniqueId) {
    if (this.state.activePlayer !== playerIndex || this.state.attackSequence.active) {
      return { ok: false, error: 'Can only manually toggle foundations during your own Combat Main.' };
    }
    const player = this.state.players[playerIndex];
    const f = player.foundations.find(c => c.uniqueId === cardUniqueId);
    if (!f) return { ok: false, error: 'Foundation not found.' };
    f.committed = !f.committed;
    return { ok: true, state: this.state };
  }

  _handleEndTurn(playerIndex, forced = false) {
    if (!forced && (this.state.activePlayer !== playerIndex || this.state.attackSequence.active)) {
      return { ok: false, error: 'Cannot end turn right now.' };
    }

    const active = this.state.players[playerIndex];
    const momentumEligible = active.cardPool.filter(c => c.type === 'Attack' && c.dealtDamage);

    if (momentumEligible.length > 0) {
      this.state.phase = 'End';
      this.state.step = 'Cleanup';
      this.state.pendingPrompt = {
        type: 'MOMENTUM_CHOICE',
        playerIndex,
        title: 'End Phase — Add Attacks to Momentum?',
        message: 'Attacks that dealt damage this turn may be added face-down to your Momentum or sent to Discard.',
        cards: momentumEligible.map(c => ({ uniqueId: c.uniqueId, name: c.name, image: c.image }))
      };
      return { ok: true, state: this.state };
    }

    this._finishEndTurnDistribution(playerIndex, {});
    return { ok: true, state: this.state };
  }

  _finishEndTurnDistribution(playerIndex, momentumDecisions = {}) {
    const active = this.state.players[playerIndex];
    const defender = this.state.players[1 - playerIndex];

    let builtF = 0;
    let builtA = 0;
    let toMom = 0;
    let toDisc = 0;

    for (const card of active.cardPool) {
      card.committed = false;
      if (card.type === 'Foundation') {
        card.faceDown = false;
        active.foundations.push(card);
        builtF++;
      } else if (card.type === 'Asset') {
        card.faceDown = false;
        active.assets.push(card);
        builtA++;
      } else if (card.type === 'Attack' && card.dealtDamage && momentumDecisions[card.uniqueId] !== 'discard') {
        card.dealtDamage = false;
        active.momentum.push(card);
        toMom++;
      } else {
        card.dealtDamage = false;
        active.discard.push(card);
        toDisc++;
      }
    }
    active.cardPool = [];

    // Clear defending player's card pool to discard
    if (defender.cardPool.length > 0) {
      defender.discard.push(...defender.cardPool);
      defender.cardPool = [];
    }

    // Reset per-turn modifiers
    active.turnCheckBonuses = [];
    active.breakerPenalty = 0;
    defender.turnCheckBonuses = [];
    defender.breakerPenalty = 0;
    this.state.usedAbilitiesThisTurn = [];
    this.state.turnFlags = { attackPlayedThisTurn: false, attacksPlayedNames: {} };
    this.state.attackSequence = this._createEmptyAttackSequence();

    const parts = [];
    if (builtF) parts.push(`${builtF} foundation(s) built`);
    if (builtA) parts.push(`${builtA} asset(s) built`);
    if (toMom) parts.push(`${toMom} attack(s) → Momentum`);
    if (toDisc) parts.push(`${toDisc} card(s) → Discard`);
    if (parts.length > 0) {
      this._log(`End Phase (${active.name}): ${parts.join(', ')}.`, 'info', playerIndex);
    }

    // Advance to next player's turn
    const nextPlayer = 1 - playerIndex;
    this.state.activePlayer = nextPlayer;
    this.state.turn++;
    this._beginStartPhase(nextPlayer);
  }

  _beginStartPhase(playerIndex) {
    const player = this.state.players[playerIndex];
    this.state.phase = 'Start';
    this.state.step = 'Ready';

    // 1. Ready Step
    let readied = 0;
    if (player.character && player.character.committed) {
      player.character.committed = false;
      readied++;
    }
    for (const f of player.foundations) {
      if (f.committed) {
        f.committed = false;
        readied++;
      }
    }
    for (const a of player.assets) {
      if (a.committed) {
        a.committed = false;
        readied++;
      }
    }

    this._log(`--- Turn ${this.state.turn}: ${player.name}'s Start Phase (${readied} card(s) readied) ---`, 'system', playerIndex);

    // 2. Review Step (if player has cards in hand)
    if (player.hand.length > 0) {
      this.state.step = 'Review';
      this.state.pendingPrompt = {
        type: 'REVIEW_STEP',
        playerIndex,
        title: `${player.name} — Review Step`,
        message: 'You may discard 1 card from your hand before drawing up to your Hand Size, or skip.'
      };
      return;
    }

    // Otherwise go straight to Draw Step
    this._finishStartPhaseDraw(playerIndex);
  }

  _finishStartPhaseDraw(playerIndex) {
    const player = this.state.players[playerIndex];
    this.state.step = 'Draw';
    const needed = Math.max(0, player.handSize - player.hand.length);
    if (needed > 0) {
      this._drawCards(playerIndex, needed);
    }
    if (this.state.gameOver) return;

    this.state.phase = 'Combat';
    this.state.step = 'Main';
  }

  // ============================================================================
  // PERSPECTIVE-SANITIZED VIEW (For Private LAN Hands & Clean UI Rendering)
  // ============================================================================

  getViewForPlayer(viewerIndex) {
    // viewerIndex = 0, 1, or null (hotseat omniscient view)
    const state = this.state;
    const hideOther = viewerIndex === 0 || viewerIndex === 1;

    const sanitizePlayer = (p, idx) => {
      const isPrivateOpponent = hideOther && idx !== viewerIndex;
      return {
        id: p.id,
        name: p.name,
        deckId: p.deckId,
        deckName: p.deckName,
        health: p.health,
        maxHealth: p.maxHealth,
        handSize: p.handSize,
        character: p.character,
        deckCount: p.deck.length,
        handCount: p.hand.length,
        hand: isPrivateOpponent ? p.hand.map((_, i) => ({ uniqueId: `hidden_${idx}_${i}`, hidden: true })) : p.hand,
        cardPool: p.cardPool,
        foundations: p.foundations,
        assets: p.assets,
        discard: p.discard,
        momentumCount: p.momentum.length,
        momentum: isPrivateOpponent ? p.momentum.map((_, i) => ({ uniqueId: `hidden_m_${idx}_${i}`, hidden: true })) : p.momentum,
        removed: p.removed,
        mulliganDone: p.mulliganDone,
        breakerPenalty: p.breakerPenalty,
        nextCheckBonus: p.nextCheckBonus
      };
    };

    const availableAbilitiesByPlayer = [
      !hideOther || viewerIndex === 0 ? this.getAvailableAbilities(0) : [],
      !hideOther || viewerIndex === 1 ? this.getAvailableAbilities(1) : []
    ];

    return {
      gameStarted: state.gameStarted,
      gameOver: state.gameOver,
      winner: state.winner,
      winReason: state.winReason,
      turn: state.turn,
      activePlayer: state.activePlayer,
      phase: state.phase,
      step: state.step,
      players: state.players.map(sanitizePlayer),
      attackSequence: state.attackSequence,
      effectiveAttack: this.getEffectiveAttackStats(),
      pendingPrompt: state.pendingPrompt,
      lastCheck: state.lastCheck,
      usedAbilitiesThisTurn: state.usedAbilitiesThisTurn,
      availableAbilitiesByPlayer,
      log: state.log.slice(0, 80)
    };
  }
}
