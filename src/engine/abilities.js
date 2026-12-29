// Unified UVS Ability & Keyword Parser and Executor

export function parseKeywords(card) {
  const list = Array.isArray(card?.keywords) ? card.keywords : [];
  const lower = list.map(k => String(k).trim());

  const result = {
    raw: lower,
    stun: 0,
    breaker: 0,
    powerful: 0,
    ex: 0,
    multiple: 0,
    throw: false,
    ranged: false,
    weapon: false,
    slam: false,
    fury: false,
    punch: false,
    kick: false,
    charge: false,
    tech: false,
    safe: false,
    reversal: false,
    echo: false,
    terrain: false,
    unique: false,
    combo: null
  };

  for (const kw of lower) {
    const l = kw.toLowerCase();
    const stunM = l.match(/^stun(?:\s*:\s*(\d+))?$/);
    if (stunM) result.stun = Math.max(result.stun, Number(stunM[1] || 1));

    const breakerM = l.match(/^breaker(?:\s*:\s*(\d+))?$/);
    if (breakerM) result.breaker = Math.max(result.breaker, Number(breakerM[1] || 1));

    const powerfulM = l.match(/^powerful(?:\s*:\s*(\d+))?$/);
    if (powerfulM) result.powerful = Math.max(result.powerful, Number(powerfulM[1] || 1));

    const exM = l.match(/^ex(?:\s*:\s*(\d+))?$/);
    if (exM) result.ex = Math.max(result.ex, Number(exM[1] || 1));

    const multM = l.match(/^multiple(?:\s*:\s*(\d+))?$/);
    if (multM) result.multiple = Math.max(result.multiple, Number(multM[1] || 1));

    const comboM = kw.match(/^combo\s*\(([^)]+)\)/i);
    if (comboM) result.combo = comboM[1].trim().toLowerCase();

    if (l === 'throw') result.throw = true;
    if (l === 'ranged') result.ranged = true;
    if (l === 'weapon') result.weapon = true;
    if (l === 'slam') result.slam = true;
    if (l === 'fury') result.fury = true;
    if (l === 'punch') result.punch = true;
    if (l === 'kick') result.kick = true;
    if (l === 'charge') result.charge = true;
    if (l === 'tech') result.tech = true;
    if (l === 'safe') result.safe = true;
    if (l === 'reversal') result.reversal = true;
    if (l === 'echo') result.echo = true;
    if (l === 'terrain') result.terrain = true;
    if (l === 'unique') result.unique = true;
  }

  return result;
}

export function cardHasTrait(card, trait) {
  if (!card || !trait) return false;
  const kw = parseKeywords(card);
  const t = trait.toLowerCase();
  if (kw[t]) return true;
  return kw.raw.some(k => k.toLowerCase().includes(t));
}

export function parseAbility(rawText, index = 0) {
  if (!rawText || typeof rawText !== 'string') return null;
  const text = rawText.trim();
  if (!text) return null;

  // Determine ability kind (Enhance, Response, First Form, Form, Static)
  let kind = 'static';
  let header = '';
  let effectText = text;

  const colonIdx = text.indexOf(':');
  const prefix = colonIdx > -1 ? text.slice(0, colonIdx).trim() : '';
  const body = colonIdx > -1 ? text.slice(colonIdx + 1).trim() : text;

  const prefixLower = prefix.toLowerCase();
  if (
    /^(?:[\w\s\[\]]+\s+)?(?:e|enhance)\b/i.test(prefix) &&
    !prefixLower.startsWith('response') &&
    !prefixLower.startsWith('r ')
  ) {
    kind = 'enhance';
    header = prefix;
    effectText = body;
  } else if (/^(?:[\w\s\[\]]+\s+)?(?:r|response)\b/i.test(prefix)) {
    kind = 'response';
    header = prefix;
    effectText = body;
  } else if (/\bfirst\s+form\b/i.test(prefix)) {
    kind = 'first_form';
    header = prefix;
    effectText = body;
  } else if (/^(?:[\w\s\[\]]+\s+)?(?:f|form)\b/i.test(prefix)) {
    kind = 'form';
    header = prefix;
    effectText = body;
  }

  // Parse costs from header
  const costs = [];
  if (kind !== 'static') {
    const h = header.toLowerCase();

    const destroyFnd = h.match(/destroy\s+(\d+)\s+foundation/);
    if (destroyFnd) {
      costs.push({ type: 'destroy_foundation', amount: Number(destroyFnd[1]) });
    } else if (/\bdestroy\b/.test(h)) {
      costs.push({ type: 'destroy_self', amount: 1 });
    }

    const flipFnd = h.match(/flip\s+(\d+)\s+foundation/);
    if (flipFnd) {
      costs.push({ type: 'flip_foundation', amount: Number(flipFnd[1]) });
    } else if (/\bflip\b/.test(h)) {
      costs.push({ type: 'flip_self', amount: 1 });
    }

    const commitFnd = h.match(/commit\s+(\d+)\s+foundation/);
    if (commitFnd) {
      costs.push({ type: 'commit_foundation', amount: Number(commitFnd[1]) });
    } else if (/\bcommit\b/.test(h)) {
      costs.push({ type: 'commit_self', amount: 1 });
    }

    if (/\bremove\b/.test(h)) {
      costs.push({ type: 'remove_self', amount: 1 });
    }

    const discMom = h.match(/discard\s+(\d+)\s+momentum/);
    if (discMom) {
      costs.push({ type: 'discard_momentum', amount: Number(discMom[1]) });
    }

    const discCard = h.match(/discard\s+(\d+)\s+card/);
    if (discCard) {
      costs.push({ type: 'discard_hand', amount: Number(discCard[1]) });
    }

    const discTop = h.match(/discard\s+the\s+top\s+(\d+)\s+card/);
    if (discTop) {
      costs.push({ type: 'mill', amount: Number(discTop[1]) });
    }
  }

  const playableWhileCommitted = /playable while committed|\[tenacious\]/i.test(text);

  // Detect response trigger
  let trigger = null;
  if (kind === 'response') {
    const eLower = effectText.toLowerCase();
    if (/after\s+you\s+completely\s+block/.test(eLower)) trigger = 'attack_completely_blocked';
    else if (/after\s+you\s+block/.test(eLower)) trigger = 'attack_blocked';
    else if (/after\s+your\s+attack\s+deals\s+damage|after\s+this\s+attack\s+deals\s+damage/.test(eLower)) trigger = 'attack_deals_damage';
    else if (/after\s+a\s+weapon\s+attack\s+is\s+played/.test(eLower)) trigger = 'weapon_attack_played';
    else if (/after\s+a\s+multiple\s+attack\s+is\s+played/.test(eLower)) trigger = 'multiple_attack_played';
    else if (/after\s+your\s+rival\s+plays\s+an\s+enhance/.test(eLower)) trigger = 'rival_enhance_played';
    else if (/after\s+a\s+rival\s+foundation\s+is\s+committed/.test(eLower)) trigger = 'rival_foundation_committed';
    else if (/after\s+an\s+action\s+card\s+is\s+played/.test(eLower)) trigger = 'action_played';
    else if (/after\s+a\s+multiple\s+copy/.test(eLower)) trigger = 'multiple_resolves';
    else if (/after\s+.*attack\s+is\s+played/.test(eLower)) trigger = 'attack_played';
  }

  // Detect explicit two-way choices
  let choices = null;
  const effLower = effectText.toLowerCase();
  if (/-1 speed or \+1 damage/.test(effLower)) {
    choices = [
      { label: '-1 Speed', effect: { speed: -1 } },
      { label: '+1 Damage', effect: { damage: +1 } }
    ];
  } else if (/\+2 or -1 damage/.test(effLower)) {
    choices = [
      { label: '+2 Damage', effect: { damage: +2 } },
      { label: '-1 Damage', effect: { damage: -1 } }
    ];
  } else if (/\+2 or -2 damage/.test(effLower)) {
    choices = [
      { label: '+2 Damage', effect: { damage: +2 } },
      { label: '-2 Damage', effect: { damage: -2 } }
    ];
  }

  return {
    index,
    rawText: text,
    kind,
    header,
    effectText,
    costs,
    playableWhileCommitted,
    trigger,
    choices
  };
}

export function getCardAbilities(card) {
  if (!card || !Array.isArray(card.abilities)) return [];
  return card.abilities.map((txt, idx) => parseAbility(txt, idx)).filter(Boolean);
}

export function canPayAbilityCosts(state, playerIndex, card, location, ability) {
  const player = state.players[playerIndex];
  if (!player) return false;

  if (card.faceDown) return false;

  // Committed stage cards cannot activate abilities unless playableWhileCommitted
  const inStage = location === 'foundations' || location === 'assets' || location === 'character';
  if (inStage && card.committed && !ability.playableWhileCommitted) {
    return false;
  }

  for (const cost of ability.costs) {
    if (cost.type === 'commit_self') {
      if (card.committed) return false;
    } else if (cost.type === 'flip_self') {
      if (card.faceDown) return false;
    } else if (cost.type === 'destroy_self' || cost.type === 'remove_self') {
      if (location === 'character') return false;
    } else if (cost.type === 'discard_momentum') {
      if (player.momentum.length < cost.amount) return false;
    } else if (cost.type === 'discard_hand') {
      const eligibleHand = player.hand.filter(c => c.uniqueId !== card.uniqueId);
      if (eligibleHand.length < cost.amount) return false;
    } else if (cost.type === 'mill') {
      if (player.deck.length < cost.amount) return false;
    } else if (cost.type === 'destroy_foundation') {
      if (player.foundations.length < cost.amount) return false;
    } else if (cost.type === 'flip_foundation') {
      const faceUp = player.foundations.filter(f => !f.faceDown);
      if (faceUp.length < cost.amount) return false;
    } else if (cost.type === 'commit_foundation') {
      const ready = player.foundations.filter(f => !f.committed);
      if (ready.length < cost.amount) return false;
    }
  }

  return true;
}

export function meetsAbilityConditions(state, playerIndex, card, location, ability) {
  const player = state.players[playerIndex];
  const rival = state.players[1 - playerIndex];
  const attack = state.attackSequence.active ? state.attackSequence.currentAttack : null;
  const isAttacker = state.attackSequence.active && state.attackSequence.attackingPlayer === playerIndex;
  const eff = ability.effectText.toLowerCase();

  // Check once-per-turn usage
  const usageKey = `${card.uniqueId}:${ability.index}`;
  if (state.usedAbilitiesThisTurn.includes(usageKey)) {
    return false;
  }

  // First Form check
  if (ability.kind === 'first_form') {
    if (player.cardPool.length > 0 || state.attackSequence.active) return false;
  }
  if (ability.kind === 'form') {
    if (state.attackSequence.active) return false;
    if (/only playable if you have played an attack this turn/.test(eff)) {
      if (!state.turnFlags.attackPlayedThisTurn) return false;
    }
  }

  // Attack-trait requirements for enhances
  if (ability.kind === 'enhance' && attack) {
    if (/your\s+ranged\s+attack/.test(eff) && (!isAttacker || !cardHasTrait(attack, 'ranged'))) return false;
    if (/your\s+weapon\s+attack/.test(eff) && (!isAttacker || !cardHasTrait(attack, 'weapon'))) return false;
    if (/your\s+slam\s+attack/.test(eff) && (!isAttacker || !cardHasTrait(attack, 'slam'))) return false;
    if (/your\s+fury\s+or\s+punch\s+attack/.test(eff) && (!isAttacker || (!cardHasTrait(attack, 'fury') && !cardHasTrait(attack, 'punch')))) return false;
    if (/your\s+throw\s+or\s+slam\s+attack/.test(eff) && (!isAttacker || (!cardHasTrait(attack, 'throw') && !cardHasTrait(attack, 'slam')))) return false;
    if (/your\s+opponent's\s+attack/.test(eff) && isAttacker) return false;
    if (/^your\s+attack\s+gets/.test(eff) && !isAttacker) return false;
    if (/only playable if it shares at least 2 symbols/.test(eff)) {
      const charSyms = new Set(player.character.symbols || []);
      const shared = (attack.symbols || []).filter(s => charSyms.has(s)).length;
      if (shared < 2) return false;
    }
    if (/if your rival has no ready foundations/.test(eff)) {
      if (rival.foundations.some(f => !f.committed)) return false;
    }
    if (/add 1 card from your momentum to your hand/.test(eff) && player.momentum.length === 0) {
      return false;
    }
    if (/ready 1 of your committed foundations/.test(eff) && !player.foundations.some(f => f.committed)) {
      return false;
    }
    if (/shuffle up to \d+ cards/.test(eff) && player.discard.length === 0) {
      return false;
    }
    if (/add 1 slam attack from your discard/.test(eff)) {
      if (!player.discard.some(c => c.type === 'Attack' && cardHasTrait(c, 'slam'))) return false;
    }
  }

  return true;
}

export function payAbilityCosts(engine, playerIndex, card, location, ability) {
  const player = engine.state.players[playerIndex];

  for (const cost of ability.costs) {
    if (cost.type === 'commit_self') {
      card.committed = true;
    } else if (cost.type === 'flip_self') {
      card.faceDown = true;
    } else if (cost.type === 'destroy_self') {
      engine._removeCardFromLocation(playerIndex, card.uniqueId, location);
      player.discard.push(card);
    } else if (cost.type === 'remove_self') {
      engine._removeCardFromLocation(playerIndex, card.uniqueId, location);
      player.removed.push(card);
    } else if (cost.type === 'discard_momentum') {
      for (let i = 0; i < cost.amount && player.momentum.length > 0; i++) {
        player.discard.push(player.momentum.pop());
      }
    } else if (cost.type === 'discard_hand') {
      for (let i = 0; i < cost.amount && player.hand.length > 0; i++) {
        const idx = player.hand.findIndex(c => c.uniqueId !== card.uniqueId);
        if (idx >= 0) {
          player.discard.push(player.hand.splice(idx, 1)[0]);
        }
      }
    } else if (cost.type === 'mill') {
      const milled = [];
      for (let i = 0; i < cost.amount && player.deck.length > 0; i++) {
        const c = player.deck.shift();
        player.discard.push(c);
        milled.push(c);
      }
      engine._lastMilled = milled;
    } else if (cost.type === 'destroy_foundation') {
      for (let i = 0; i < cost.amount && player.foundations.length > 0; i++) {
        // Prefer destroying a committed foundation first
        let idx = player.foundations.findIndex(f => f.committed && f.uniqueId !== card.uniqueId);
        if (idx < 0) idx = player.foundations.findIndex(f => f.uniqueId !== card.uniqueId);
        if (idx < 0) idx = 0;
        player.discard.push(player.foundations.splice(idx, 1)[0]);
      }
    } else if (cost.type === 'flip_foundation') {
      for (let i = 0; i < cost.amount; i++) {
        const target = player.foundations.find(f => !f.faceDown);
        if (target) target.faceDown = true;
      }
    } else if (cost.type === 'commit_foundation') {
      for (let i = 0; i < cost.amount; i++) {
        const target = player.foundations.find(f => !f.committed);
        if (target) target.committed = true;
      }
    }
  }
}

export function executeAbilityEffect(engine, playerIndex, card, ability, choiceIndex = 0) {
  const state = engine.state;
  const player = state.players[playerIndex];
  const rival = state.players[1 - playerIndex];
  const eff = ability.effectText;
  const effLower = eff.toLowerCase();
  const logs = [];

  // 1. Handle explicit choice abilities first
  if (ability.choices && ability.choices[choiceIndex]) {
    const chosen = ability.choices[choiceIndex];
    if (state.attackSequence.active) {
      if (chosen.effect.speed) {
        state.attackSequence.speedModifier += chosen.effect.speed;
        logs.push(`Attack gets ${chosen.effect.speed > 0 ? '+' : ''}${chosen.effect.speed} speed.`);
      }
      if (chosen.effect.damage) {
        state.attackSequence.damageModifier += chosen.effect.damage;
        logs.push(`Attack gets ${chosen.effect.damage > 0 ? '+' : ''}${chosen.effect.damage} damage.`);
      }
    }
    return logs;
  }

  // 2. Conditional "If this/your attack deals damage, ..."
  const dmgCondMatch = effLower.match(/if\s+(?:this|your)\s+attack\s+deals\s+damage,\s*([^.]+)/);
  if (dmgCondMatch && state.attackSequence.active) {
    const clause = dmgCondMatch[1].trim();
    state.attackSequence.onDamageEffects.push({
      playerIndex,
      source: card.name,
      clause
    });
    logs.push(`Queued on-damage effect: "${clause}".`);
  }

  // Conditional "If this attack is blocked, ..."
  const blkCondMatch = effLower.match(/if\s+(?:this|it|your)\s+(?:attack\s+)?is\s+blocked,\s*([^.]+)/);
  if (blkCondMatch && state.attackSequence.active) {
    const clause = blkCondMatch[1].trim();
    state.attackSequence.onBlockedEffects.push({
      playerIndex,
      source: card.name,
      clause
    });
    logs.push(`Queued on-blocked effect: "${clause}".`);
  }

  // Strip conditional clauses so we don't execute them immediately
  const immediateText = effLower
    .replace(/if\s+(?:this|your)\s+attack\s+deals\s+damage,\s*[^.]+\.?/g, '')
    .replace(/if\s+(?:this|it|your)\s+(?:attack\s+)?is\s+blocked,\s*[^.]+\.?/g, '');

  // 3. Speed & Damage modifiers (when attack is active)
  if (state.attackSequence.active) {
    if (/reduce\s+this\s+attack's\s+speed\s+to\s+0/.test(immediateText)) {
      const base = state.attackSequence.currentAttack.attack?.speed || 0;
      state.attackSequence.speedModifier = -base;
      logs.push('Attack speed reduced to 0!');
    }
    if (/reduce\s+this\s+attack's\s+damage\s+to\s+0/.test(immediateText)) {
      const base = state.attackSequence.currentAttack.attack?.damage || 0;
      state.attackSequence.damageModifier = -base;
      logs.push('Attack damage reduced to 0!');
    }

    const spdMatches = [...immediateText.matchAll(/([+-]\d+)\s+speed/g)];
    for (const m of spdMatches) {
      const val = Number(m[1]);
      state.attackSequence.speedModifier += val;
      logs.push(`Attack gets ${val > 0 ? '+' : ''}${val} speed.`);
    }

    const dmgMatches = [...immediateText.matchAll(/([+-]\d+)\s+damage/g)];
    for (const m of dmgMatches) {
      const val = Number(m[1]);
      state.attackSequence.damageModifier += val;
      logs.push(`Attack gets ${val > 0 ? '+' : ''}${val} damage.`);
    }
  }

  // 4. Draw cards
  const drawMatch = immediateText.match(/draw\s+(\d+)\s+card/);
  if (drawMatch) {
    const count = Number(drawMatch[1]);
    const drawn = engine._drawCards(playerIndex, count);
    logs.push(`Drew ${drawn.length} card(s).`);
  }

  // Conditional discard if no momentum
  if (/if you have no momentum,\s*discard 1 card/.test(immediateText)) {
    if (player.momentum.length === 0 && player.hand.length > 0) {
      const d = player.hand.pop();
      player.discard.push(d);
      logs.push(`No momentum — discarded ${d.name}.`);
    }
  } else {
    const selfDisc = immediateText.match(/(?<!rival\s)discard\s+(\d+)\s+card/);
    if (selfDisc && player.hand.length > 0) {
      const amt = Math.min(Number(selfDisc[1]), player.hand.length);
      for (let i = 0; i < amt; i++) {
        player.discard.push(player.hand.pop());
      }
      logs.push(`Discarded ${amt} card(s).`);
    }
  }

  // 5. Rival discards
  const rivalDisc = immediateText.match(/(?:your\s+)?rival\s+discards\s+(\d+)\s+card/);
  if (rivalDisc && rival.hand.length > 0) {
    const amt = Math.min(Number(rivalDisc[1]), rival.hand.length);
    for (let i = 0; i < amt; i++) {
      rival.discard.push(rival.hand.pop());
    }
    logs.push(`Rival discarded ${amt} card(s).`);
  }

  // 6. Health gain / loss
  const gainHp = immediateText.match(/gain\s+(\d+)\s+(?:health|vitality)/);
  if (gainHp) {
    const amt = Number(gainHp[1]);
    const maxHp = player.character.vitality || 25;
    const before = player.health;
    player.health = Math.min(maxHp, player.health + amt);
    logs.push(`Gained ${player.health - before} health (now ${player.health}).`);
  }

  const rivalLose = immediateText.match(/rival\s+loses\s+(\d+)\s+(?:health|vitality)/);
  if (rivalLose) {
    const amt = Number(rivalLose[1]);
    engine._dealDamage(1 - playerIndex, amt, `${card.name} ability`);
    logs.push(`Rival loses ${amt} vitality!`);
  }

  // 7. Foundations commit / ready / flip
  const rivalCommit = immediateText.match(/(?:commit\s+(\d+)\s+rival\s+foundation|rival\s+commits\s+(\d+)\s+foundation)/);
  if (rivalCommit) {
    const amt = Number(rivalCommit[1] || rivalCommit[2] || 1);
    let committed = 0;
    for (const f of rival.foundations) {
      if (!f.committed && committed < amt) {
        f.committed = true;
        committed++;
      }
    }
    if (committed > 0) logs.push(`Committed ${committed} rival foundation(s).`);
  }

  const rivalFlip = immediateText.match(/rival\s+flips\s+(\d+)\s+foundation/);
  if (rivalFlip) {
    const amt = Number(rivalFlip[1] || 1);
    let flipped = 0;
    for (const f of rival.foundations) {
      if (!f.faceDown && flipped < amt) {
        f.faceDown = true;
        flipped++;
      }
    }
    if (flipped > 0) logs.push(`Rival flipped ${flipped} foundation(s) face-down.`);
  }

  if (/ready\s+(?:1\s+of\s+your\s+committed\s+foundation|this\s+card)/.test(immediateText)) {
    if (/ready\s+this\s+card/.test(immediateText)) {
      card.committed = false;
      logs.push(`Readied ${card.name}.`);
    } else {
      const f = player.foundations.find(x => x.committed);
      if (f) {
        f.committed = false;
        logs.push(`Readied ${f.name}.`);
      }
    }
  }

  // 8. Momentum & Discard manipulation
  if (/add\s+the\s+top\s+card\s+of\s+your\s+deck\s+to\s+your\s+momentum/.test(immediateText)) {
    const top = engine._popTopDeck(playerIndex);
    if (top) {
      player.momentum.push(top);
      logs.push(`Added top card of deck to momentum.`);
    }
  }

  if (/add\s+1\s+card\s+from\s+your\s+momentum\s+to\s+your\s+hand/.test(immediateText)) {
    if (player.momentum.length > 0) {
      const mCard = player.momentum.pop();
      player.hand.push(mCard);
      logs.push(`Added ${mCard.name} from momentum to hand.`);
    }
  }

  if (/add\s+1\s+slam\s+attack\s+from\s+your\s+discard\s+pile\s+to\s+your\s+momentum/.test(immediateText)) {
    const idx = player.discard.findIndex(c => c.type === 'Attack' && cardHasTrait(c, 'slam'));
    if (idx >= 0) {
      const slamCard = player.discard.splice(idx, 1)[0];
      player.momentum.push(slamCard);
      logs.push(`Added ${slamCard.name} from discard to momentum.`);
    }
  }

  if (/add\s+1\s+ranged\s+attack\s+discarded\s+this\s+way\s+to\s+your\s+hand/.test(immediateText)) {
    const milled = engine._lastMilled || [];
    const ranged = milled.find(c => c.type === 'Attack' && cardHasTrait(c, 'ranged'));
    if (ranged) {
      const idx = player.discard.findIndex(c => c.uniqueId === ranged.uniqueId);
      if (idx >= 0) {
        player.hand.push(player.discard.splice(idx, 1)[0]);
        logs.push(`Added milled Ranged attack ${ranged.name} to hand.`);
      }
    } else {
      logs.push('No Ranged attack found among milled cards.');
    }
  }

  const shufMatch = immediateText.match(/shuffle\s+up\s+to\s+(\d+)\s+cards/);
  if (shufMatch && player.discard.length > 0) {
    const count = Math.min(Number(shufMatch[1]), player.discard.length);
    const moved = player.discard.splice(-count);
    player.deck.push(...moved);
    engine._shuffle(player.deck);
    logs.push(`Shuffled ${count} card(s) from discard back into deck.`);
  }

  if (/build\s+1\s+foundation.*from\s+your\s+discard/.test(immediateText)) {
    const idx = player.discard.findIndex(c => c.type === 'Foundation');
    if (idx >= 0) {
      const fnd = player.discard.splice(idx, 1)[0];
      fnd.committed = false;
      fnd.faceDown = false;
      player.foundations.push(fnd);
      logs.push(`Built ${fnd.name} from discard pile.`);
    }
  }

  // 9. Check bonuses
  if (/next\s+check\s+to\s+play\s+a\s+card\s+gets\s+\+1/.test(immediateText)) {
    const rangedBonus = /ranged\s+attack\s+it\s+gets\s+\+2/.test(immediateText) ? 2 : 1;
    player.nextCheckBonus.push({
      bonus: 1,
      rangedBonus,
      attackOnly: false,
      source: card.name
    });
    logs.push(`Next check gets +1${rangedBonus > 1 ? ' (+2 for Ranged attacks)' : ''}.`);
  } else if (/next\s+check\s+to\s+play\s+an\s+attack\s+gets\s+\+1/.test(immediateText)) {
    player.nextCheckBonus.push({
      bonus: 1,
      rangedBonus: 1,
      attackOnly: true,
      source: card.name
    });
    logs.push('Next check to play an attack gets +1.');
  } else if (/checks\s+to\s+play\s+weapon\s+attacks\s+get\s+\+1\s+for\s+the\s+rest\s+of\s+this\s+turn/.test(immediateText)) {
    player.turnCheckBonuses.push({ trait: 'weapon', bonus: 1, source: card.name });
    logs.push('Weapon attack checks get +1 for the rest of this turn.');
  }

  if (logs.length === 0) {
    logs.push(`Resolved "${eff}".`);
  }

  return logs;
}
