// Solo Practice AI Opponent for UVS Battlefield
// Evaluates sanitized or full engine state and returns one legal action at a time.

import { canBlockZone } from './uvs-engine.js';

export function chooseAIAction(engine, aiIndex = 1) {
  const state = engine.state;
  if (!state.gameStarted || state.gameOver) return null;

  const ai = state.players[aiIndex];
  const opp = state.players[1 - aiIndex];

  // 1. Handle Pending Prompts targeted at AI
  if (state.pendingPrompt) {
    const prompt = state.pendingPrompt;
    if (prompt.playerIndex !== aiIndex) return null;

    if (prompt.type === 'MULLIGAN') {
      const foundationCount = ai.hand.filter(c => c.type === 'Foundation').length;
      const avgDiff = ai.hand.reduce((s, c) => s + (c.difficulty || 0), 0) / Math.max(1, ai.hand.length);
      if (foundationCount <= 1 && avgDiff > 3) {
        return { type: 'MULLIGAN' };
      }
      return { type: 'KEEP_HAND' };
    }

    if (prompt.type === 'REVIEW_STEP') {
      // Discard highest-difficulty card if hand is near full and we lack foundations
      if (ai.hand.length >= 2 && ai.foundations.length < 3) {
        const sorted = [...ai.hand].sort((a, b) => (b.difficulty || 0) - (a.difficulty || 0));
        if ((sorted[0].difficulty || 0) >= 4) {
          return { type: 'REVIEW_DISCARD', cardUniqueId: sorted[0].uniqueId };
        }
      }
      return { type: 'REVIEW_SKIP' };
    }

    if (prompt.type === 'COMMIT_CHECK') {
      const ctx = prompt.context;
      if (ctx.kind === 'block') {
        const stats = engine.getEffectiveAttackStats();
        const incoming = stats ? stats.damage : 4;
        // Commit if block saves lethal or meaningful damage without overcommitting
        if (incoming >= ai.health || ctx.shortfall <= 3 || incoming >= 5) {
          return { type: 'COMMIT_FOR_CHECK', accept: true };
        }
        return { type: 'COMMIT_FOR_CHECK', accept: false };
      }
      // For play checks, generally commit so we don't forced-end our turn
      return { type: 'COMMIT_FOR_CHECK', accept: true };
    }

    if (prompt.type === 'ABILITY_CHOICE') {
      const seq = state.attackSequence;
      const isAttacking = seq.active && seq.attackingPlayer === aiIndex;
      // Prefer +damage/+speed when attacking, -damage/-speed when defending
      let bestIdx = 0;
      prompt.choices.forEach((c, idx) => {
        const l = c.label.toLowerCase();
        if (isAttacking && l.includes('+')) bestIdx = idx;
        if (!isAttacking && l.includes('-')) bestIdx = idx;
      });
      return { type: 'CHOOSE_OPTION', choiceIndex: bestIdx };
    }

    if (prompt.type === 'RESPONSE_WINDOW') {
      if (prompt.options && prompt.options.length > 0) {
        const opt = prompt.options[0];
        return {
          type: 'USE_RESPONSE',
          cardUniqueId: opt.cardUniqueId,
          abilityIndex: opt.abilityIndex
        };
      }
      return { type: 'PASS_RESPONSE' };
    }

    if (prompt.type === 'MOMENTUM_CHOICE') {
      const decisions = {};
      for (const c of prompt.cards || []) {
        decisions[c.uniqueId] = ai.momentum.length < 4 ? 'momentum' : 'discard';
      }
      return { type: 'RESOLVE_MOMENTUM', decisions };
    }

    return null;
  }

  // 2. Active Attack Sequence
  if (state.attackSequence.active) {
    const seq = state.attackSequence;

    // Enhance Step
    if (seq.currentStep === 'Enhance' && seq.currentEnhancePlayer === aiIndex) {
      const avail = engine.getAvailableAbilities(aiIndex);
      const isAttacker = seq.attackingPlayer === aiIndex;

      // Pick the highest-value enhance that helps our side
      let best = null;
      let bestScore = 0;

      for (const item of avail) {
        const txt = (item.ability.effectText || item.ability.rawText || '').toLowerCase();
        let score = 0;

        if (item.keyword === 'powerful' && isAttacker) score = 7 + (item.keywordValue || 2);
        else if (item.keyword === 'ex' && isAttacker) score = 6 + (item.keywordValue || 2);
        else if (isAttacker) {
          if (/\+\d+\s+damage/.test(txt)) score += 8;
          if (/\+\d+\s+speed/.test(txt)) score += 7;
          if (/draw\s+\d+/.test(txt)) score += 7;
          if (/add the top card.*momentum/.test(txt)) score += 6;
          if (/rival commits|rival discards|rival loses/.test(txt)) score += 6;
          if (/gain\s+\d+\s+(?:health|vitality)/.test(txt) && ai.health < ai.maxHealth - 2) score += 5;
          if (/-\d+\s+damage|-\d+\s+speed|reduce.*to 0/.test(txt)) score = -10; // don't debuff own attack
        } else {
          // Defending
          if (/-\d+\s+damage|reduce.*damage to 0/.test(txt)) score += 9;
          if (/-\d+\s+speed|reduce.*speed to 0/.test(txt)) score += 8;
          if (/gain\s+\d+\s+(?:health|vitality)/.test(txt) && ai.health < ai.maxHealth - 1) score += 7;
          if (/draw\s+\d+/.test(txt)) score += 6;
          if (/ready 1 of your committed/.test(txt)) score += 6;
          if (/\+\d+\s+damage|\+\d+\s+speed/.test(txt) && !/or/.test(txt)) score = -10;
        }

        // Slightly avoid destroying our own foundations unless defending lethal
        const isDestroy = (item.ability.costs || []).some(c => c.type === 'destroy_self' || c.type === 'destroy_foundation');
        if (isDestroy && ai.health > 10 && opp.health > 8) score -= 5;

        if (score > bestScore) {
          bestScore = score;
          best = item;
        }
      }

      if (best && bestScore >= 4) {
        if (best.keyword) {
          return { type: 'USE_KEYWORD_ENHANCE', keyword: best.keyword };
        }
        return {
          type: 'USE_ABILITY',
          cardUniqueId: best.cardUniqueId,
          location: best.location,
          abilityIndex: best.abilityIndex
        };
      }

      return { type: 'PASS_ENHANCE' };
    }

    // Block Step
    if (seq.currentStep === 'Block' && seq.defendingPlayer === aiIndex) {
      const stats = engine.getEffectiveAttackStats();
      const attackZone = stats.zone;
      const readyCount = ai.foundations.filter(f => !f.committed).length;
      const maxReasonableDiff = 4 + readyCount;

      const blockCandidates = ai.hand
        .filter(c => c.block && canBlockZone(attackZone, c.block.zone))
        .map(c => {
          const isFull = c.block.zone.toLowerCase() === attackZone.toLowerCase();
          const diff = stats.speed + c.block.modifier + ai.cardPool.length;
          return { card: c, isFull, diff };
        })
        .filter(b => b.diff <= maxReasonableDiff || stats.damage >= ai.health)
        .sort((a, b) => {
          if (a.isFull !== b.isFull) return a.isFull ? -1 : 1;
          return a.diff - b.diff;
        });

      if (blockCandidates.length > 0 && (stats.damage >= 3 || stats.damage >= ai.health)) {
        return { type: 'ATTEMPT_BLOCK', cardUniqueId: blockCandidates[0].card.uniqueId };
      }
      return { type: 'PASS_BLOCK' };
    }

    return null;
  }

  // 3. AI Combat Main Phase
  if (state.phase === 'Combat' && state.activePlayer === aiIndex) {
    // Check Form abilities first
    const forms = engine.getAvailableAbilities(aiIndex);
    if (forms.length > 0) {
      const f = forms[0];
      return {
        type: 'USE_ABILITY',
        cardUniqueId: f.cardUniqueId,
        location: f.location,
        abilityIndex: f.abilityIndex
      };
    }

    const readyCount = ai.foundations.filter(f => !f.committed).length;
    const poolCount = ai.cardPool.length;
    const maxSafeDiff = 3 + Math.floor(readyCount * 0.85);

    // Don't overextend card pool if difficulty is too risky
    if (poolCount >= 5) {
      return { type: 'END_TURN' };
    }

    // Play an Attack if we have at least 2 foundations built (or turn >= 2) and it's affordable
    const playableAttacks = ai.hand
      .filter(c => c.type === 'Attack' && (c.difficulty + poolCount) <= maxSafeDiff + 1)
      .sort((a, b) => (a.difficulty || 0) - (b.difficulty || 0));

    const playableFoundations = ai.hand
      .filter(c => c.type === 'Foundation' && (c.difficulty + poolCount) <= maxSafeDiff)
      .sort((a, b) => (a.difficulty || 0) - (b.difficulty || 0));

    const playableAssets = ai.hand
      .filter(c => c.type === 'Asset' && (c.difficulty + poolCount) <= maxSafeDiff)
      .sort((a, b) => (a.difficulty || 0) - (b.difficulty || 0));

    // Turn 1 / early game: prioritize building 3 foundations before swinging, or swing then build
    if (ai.foundations.length < 2 && playableFoundations.length > 0) {
      return { type: 'PLAY_CARD', cardUniqueId: playableFoundations[0].uniqueId };
    }

    // Launch attacks before playing foundations (progressive difficulty works best Attack -> Foundations)
    if (playableAttacks.length > 0 && poolCount <= 2) {
      // Leave at least 1 card in hand for defense unless opponent is low
      if (ai.hand.length > 2 || opp.health <= 8) {
        return { type: 'PLAY_CARD', cardUniqueId: playableAttacks[0].uniqueId };
      }
    }

    if (playableAssets.length > 0 && ai.assets.length < 2) {
      return { type: 'PLAY_CARD', cardUniqueId: playableAssets[0].uniqueId };
    }

    if (playableFoundations.length > 0 && ai.foundations.length < 8) {
      return { type: 'PLAY_CARD', cardUniqueId: playableFoundations[0].uniqueId };
    }

    return { type: 'END_TURN' };
  }

  return null;
}
