// UVS Battlefield — Main Frontend Controller (Solo AI, Hotseat, & LAN Multiplayer)

import { UVSEngine, canBlockZone } from '../engine/uvs-engine.js';
import { chooseAIAction } from '../engine/ai-opponent.js';
import { DeckManager, DeckbuilderUI } from './deckbuilder.js';

const deckManager = new DeckManager();
let localEngine = new UVSEngine();

const appState = {
  mode: null, // 'solo' | 'hotseat' | 'lan'
  view: null,
  lastMatchConfig: null,
  // Hotseat privacy curtain
  hotseatPrivacy: true,
  hotseatViewer: 0,
  lastCurtainPlayer: null,
  // Solo AI loop timer
  aiTimer: null,
  // LAN multiplayer session
  lanOnline: false,
  lanUrls: [],
  lan: {
    code: null,
    token: null,
    playerIndex: null,
    eventSource: null,
    room: null
  }
};

// ============================================================================
// TOASTS & UTILITIES
// ============================================================================

function showToast(message, variant = 'info') {
  const container = document.getElementById('toast-container');
  const el = document.createElement('div');
  el.className = `toast ${variant}`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => el.remove(), 3400);
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function getPerspectiveIndex(view) {
  if (!view) return 0;
  if (appState.mode === 'solo') return 0;
  if (appState.mode === 'lan') return appState.lan.playerIndex ?? 0;

  // Hotseat: automatically follow whoever currently has priority!
  if (view.pendingPrompt) return view.pendingPrompt.playerIndex;
  if (view.attackSequence?.active) {
    if (view.attackSequence.currentStep === 'Enhance') return view.attackSequence.currentEnhancePlayer;
    if (view.attackSequence.currentStep === 'Block') return view.attackSequence.defendingPlayer;
  }
  return view.activePlayer ?? 0;
}

// ============================================================================
// ACTION DISPATCHER (Unified for Solo, Hotseat, & LAN)
// ============================================================================

async function dispatchAction(playerIndex, action) {
  if (appState.mode === 'lan') {
    try {
      const res = await fetch(`/api/rooms/${appState.lan.code}/action`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: appState.lan.token, action })
      });
      const data = await res.json();
      if (!data.ok) {
        showToast(data.error || 'Action rejected.', 'error');
        return;
      }
      if (data.room?.state) {
        appState.view = data.room.state;
        renderGame();
      }
    } catch (err) {
      showToast(`Network error: ${err.message}`, 'error');
    }
    return;
  }

  // Local engine (Solo or Hotseat)
  const result = localEngine.dispatch(playerIndex, action);
  if (!result.ok) {
    showToast(result.error || 'Invalid action.', 'error');
    return;
  }

  const prevViewer = appState.hotseatViewer;
  appState.view = localEngine.getViewForPlayer(appState.mode === 'solo' ? 0 : null);

  if (appState.mode === 'hotseat' && appState.hotseatPrivacy && !appState.view.gameOver) {
    const nextViewer = getPerspectiveIndex(appState.view);
    if (nextViewer !== prevViewer) {
      appState.hotseatViewer = nextViewer;
      showHotseatCurtain(nextViewer);
      return;
    }
  }

  renderGame();
  scheduleAIIfNeeded();
}

function showHotseatCurtain(nextPlayerIdx) {
  const name = appState.view?.players[nextPlayerIdx]?.name || `Player ${nextPlayerIdx + 1}`;
  document.getElementById('curtain-title').textContent = `Pass Screen to ${name}`;
  document.getElementById('curtain-modal').classList.remove('hidden');
}

function scheduleAIIfNeeded() {
  if (appState.mode !== 'solo') return;
  if (appState.aiTimer) clearTimeout(appState.aiTimer);

  const state = localEngine.state;
  if (!state.gameStarted || state.gameOver) return;

  const aiAct = chooseAIAction(localEngine, 1);
  if (!aiAct) return;

  appState.aiTimer = setTimeout(() => {
    const nextAct = chooseAIAction(localEngine, 1);
    if (!nextAct) return;
    localEngine.dispatch(1, nextAct);
    appState.view = localEngine.getViewForPlayer(0);
    renderGame();
    scheduleAIIfNeeded();
  }, 650);
}

// ============================================================================
// CARD INSPECTOR & CARD ELEMENT BUILDER
// ============================================================================

function inspectCard(card) {
  const body = document.getElementById('inspector-body');
  if (!card || card.hidden) return;

  const statsChips = [];
  if (card.type === 'Character') {
    statsChips.push(`Vitality: ${card.vitality}`);
    statsChips.push(`Hand: ${card.handSize}`);
  } else {
    statsChips.push(`Diff: ${card.difficulty}`);
    statsChips.push(`Check: ${card.control}`);
  }
  if (card.attack) {
    statsChips.push(`ATK: ${card.attack.speed} ${(card.attack.zone || '').toUpperCase()} / ${card.attack.damage} DMG`);
  }
  if (card.block) {
    statsChips.push(`BLK: +${card.block.modifier} ${(card.block.zone || '').toUpperCase()}`);
  }

  const abilitiesHtml = (card.abilities || []).length
    ? card.abilities.map(a => `<div class="insp-ability-line">${escapeHtml(a)}</div>`).join('')
    : '<div class="insp-ability-line" style="opacity:0.65">No special abilities.</div>';

  body.innerHTML = `
    <div class="insp-top">
      ${card.image ? `<img class="insp-img" src="${escapeHtml(card.image)}" alt="${escapeHtml(card.name)}" onerror="this.style.display='none'">` : ''}
      <div class="insp-meta">
        <h4>${escapeHtml(card.name)}</h4>
        <div class="insp-type">${escapeHtml(card.type)} · ${(card.symbols || []).join(', ')}</div>
        <div class="insp-stats-grid">
          ${statsChips.map(s => `<span class="stat-chip">${escapeHtml(s)}</span>`).join('')}
        </div>
        ${(card.keywords || []).length ? `<div class="insp-keywords">${escapeHtml(card.keywords.join(' · '))}</div>` : ''}
      </div>
    </div>
    <div class="insp-abilities">${abilitiesHtml}</div>
  `;
}

function createCardElement(card, { size = 'normal', extraClass = '', onClick = null, effectiveAttack = null } = {}) {
  const el = document.createElement('div');
  const sizeCls = size === 'hand' ? 'hand-size' : size === 'char' ? 'char-size' : '';
  el.className = `uvs-card type-${card.type} ${sizeCls} ${card.committed ? 'committed' : ''} ${card.faceDown ? 'face-down' : ''} ${extraClass}`;

  const atkSpeed = effectiveAttack ? effectiveAttack.speed : card.attack?.speed;
  const atkDmg = effectiveAttack ? effectiveAttack.damage : card.attack?.damage;
  const atkZone = (effectiveAttack ? effectiveAttack.zone : card.attack?.zone || 'mid').toLowerCase();
  const blkZone = (card.block?.zone || 'mid').toLowerCase();

  el.innerHTML = `
    <div class="card-fallback-bg">
      <div class="card-fallback-name">${escapeHtml(card.name)}</div>
      <div class="card-fallback-type">${escapeHtml(card.type)}</div>
    </div>
    ${card.image && !card.faceDown ? `<img class="card-art-img" src="${escapeHtml(card.image)}" alt="${escapeHtml(card.name)}" onerror="this.remove()">` : ''}
    <div class="card-top-badges">
      <span class="badge-diff" title="Difficulty">${card.type === 'Character' ? (card.handSize ?? 6) : (card.difficulty ?? 0)}</span>
      <span class="badge-ctrl" title="Control Check">${card.type === 'Character' ? (card.vitality ?? 25) : (card.control ?? 0)}</span>
    </div>
    ${card.faceDown ? '<div class="state-overlay-tag">FLIPPED</div>' : card.committed ? '<div class="state-overlay-tag">COMMITTED</div>' : ''}
    <div class="card-bottom-strip">
      <div class="card-mini-title">${escapeHtml(card.name)}</div>
      <div class="card-stat-pills">
        ${card.attack ? `<span class="atk-pill zone-${atkZone}">${atkSpeed} ${atkZone[0].toUpperCase()} / ${atkDmg}</span>` : '<span></span>'}
        ${card.block ? `<span class="blk-pill zone-${blkZone}">🛡+${card.block.modifier}</span>` : ''}
      </div>
    </div>
  `;

  el.addEventListener('mouseenter', () => inspectCard(card));
  el.addEventListener('contextmenu', e => {
    e.preventDefault();
    inspectCard(card);
  });
  if (onClick) {
    el.addEventListener('click', onClick);
  }
  return el;
}

// ============================================================================
// MAIN RENDERER
// ============================================================================

function renderGame() {
  const view = appState.view;
  if (!view || !view.gameStarted) return;

  const selfIdx = getPerspectiveIndex(view);
  const oppIdx = 1 - selfIdx;
  const selfP = view.players[selfIdx];
  const oppP = view.players[oppIdx];
  const seq = view.attackSequence;

  // Top bar
  document.getElementById('top-turn').textContent = view.turn;
  document.getElementById('top-phase').textContent = view.phase;
  document.getElementById('top-step').textContent = view.step;

  // Determine who currently has priority
  let priorityPlayer = view.activePlayer;
  if (view.pendingPrompt) priorityPlayer = view.pendingPrompt.playerIndex;
  else if (seq.active && seq.currentStep === 'Enhance') priorityPlayer = seq.currentEnhancePlayer;
  else if (seq.active && seq.currentStep === 'Block') priorityPlayer = seq.defendingPlayer;

  const isMyPriority =
    appState.mode === 'hotseat'
      ? true
      : priorityPlayer === selfIdx;

  document.getElementById('self-area').classList.toggle('has-priority', priorityPlayer === selfIdx && !view.gameOver);
  document.getElementById('opp-area').classList.toggle('has-priority', priorityPlayer === oppIdx && !view.gameOver);

  // Player bars & HP
  renderPlayerHeader('self', selfP);
  renderPlayerHeader('opp', oppP);

  // Opponent hand backs
  const oppHandEl = document.getElementById('opp-hand');
  oppHandEl.innerHTML = '';
  for (let i = 0; i < oppP.handCount; i++) {
    const back = document.createElement('div');
    back.className = 'opp-hand-back';
    oppHandEl.appendChild(back);
  }

  // Pile counts
  document.getElementById('self-deck-count').textContent = selfP.deckCount;
  document.getElementById('self-discard-count').textContent = selfP.discard.length;
  document.getElementById('self-momentum-count').textContent = selfP.momentumCount;
  document.getElementById('self-removed-count').textContent = selfP.removed.length;

  document.getElementById('opp-deck-count').textContent = oppP.deckCount;
  document.getElementById('opp-discard-count').textContent = oppP.discard.length;
  document.getElementById('opp-momentum-count').textContent = oppP.momentumCount;
  document.getElementById('opp-removed-count').textContent = oppP.removed.length;

  // Hints
  const readyFnds = selfP.foundations.filter(f => !f.committed).length;
  document.getElementById('self-ready-hint').textContent = `(${readyFnds}/${selfP.foundations.length} Ready)`;
  document.getElementById('self-pool-hint').textContent = `(Progressive Diff +${selfP.cardPool.length}${selfP.breakerPenalty ? ` · Breaker +${selfP.breakerPenalty}` : ''})`;

  // Available abilities map for quick highlight
  const myAbilities = view.availableAbilitiesByPlayer?.[selfIdx] || [];
  const abilityByCardId = new Map();
  for (const ab of myAbilities) {
    if (!abilityByCardId.has(ab.cardUniqueId)) abilityByCardId.set(ab.cardUniqueId, []);
    abilityByCardId.get(ab.cardUniqueId).push(ab);
  }

  // Characters
  const selfCharSlot = document.getElementById('self-character');
  selfCharSlot.innerHTML = '';
  if (selfP.character) {
    const charAbilities = abilityByCardId.get(selfP.character.uniqueId) || [];
    const canUseChar = isMyPriority && !view.pendingPrompt && charAbilities.length > 0;
    selfCharSlot.appendChild(
      createCardElement(selfP.character, {
        size: 'char',
        extraClass: canUseChar ? 'enhanceable' : '',
        onClick: canUseChar
          ? () =>
              dispatchAction(selfIdx, {
                type: 'USE_ABILITY',
                cardUniqueId: selfP.character.uniqueId,
                location: 'character',
                abilityIndex: charAbilities[0].abilityIndex
              })
          : null
      })
    );
  }

  const oppCharSlot = document.getElementById('opp-character');
  oppCharSlot.innerHTML = '';
  if (oppP.character) {
    oppCharSlot.appendChild(createCardElement(oppP.character, { size: 'char' }));
  }

  // Render Foundations + Assets
  renderStageCards('self-foundations', selfP, selfIdx, abilityByCardId, isMyPriority && !view.pendingPrompt);
  renderStageCards('opp-foundations', oppP, oppIdx, new Map(), false);

  // Render Card Pools
  renderCardPool('self-cardpool', selfP, selfIdx, seq, view.effectiveAttack, abilityByCardId, isMyPriority && !view.pendingPrompt);
  renderCardPool('opp-cardpool', oppP, oppIdx, seq, view.effectiveAttack, new Map(), false);

  // Render Hand
  renderHand(selfP, selfIdx, view, abilityByCardId, isMyPriority);

  // Render Clash Bar (Priority, Attack Stats, Last Check, Action Buttons)
  renderClashBar(view, selfIdx, priorityPlayer, isMyPriority, myAbilities);

  // Render Right Sidebar: Available Abilities & Battle Log
  renderAbilitiesPanel(myAbilities, selfIdx, isMyPriority && !view.pendingPrompt);
  renderBattleLog(view.log);

  // Render Interactive Prompt or Game Over Modal
  renderPromptModal(view, selfIdx);
}

function renderPlayerHeader(prefix, p) {
  document.getElementById(`${prefix}-name`).textContent = p.name;
  document.getElementById(`${prefix}-deck-label`).textContent = p.character?.name || p.deckName;
  document.getElementById(`${prefix}-hand-count`).textContent = p.handCount;
  const pct = Math.max(0, Math.min(100, (p.health / Math.max(1, p.maxHealth)) * 100));
  document.getElementById(`${prefix}-hp-bar`).style.width = `${pct}%`;
  document.getElementById(`${prefix}-hp-text`).textContent = `${p.health} / ${p.maxHealth}`;
}

function renderStageCards(containerId, player, playerIndex, abilityMap, canInteract) {
  const el = document.getElementById(containerId);
  el.innerHTML = '';

  const allStage = [
    ...player.foundations.map(c => ({ card: c, loc: 'foundations' })),
    ...player.assets.map(c => ({ card: c, loc: 'assets' }))
  ];

  for (const { card, loc } of allStage) {
    const abList = abilityMap.get(card.uniqueId) || [];
    const hasEnhance = canInteract && abList.length > 0;

    const cardEl = createCardElement(card, {
      extraClass: hasEnhance ? 'enhanceable' : '',
      onClick: () => {
        if (hasEnhance) {
          const ab = abList[0];
          dispatchAction(playerIndex, {
            type: 'USE_ABILITY',
            cardUniqueId: card.uniqueId,
            location: loc,
            abilityIndex: ab.abilityIndex
          });
        } else if (canInteract && loc === 'foundations' && !appState.view.attackSequence.active) {
          dispatchAction(playerIndex, { type: 'TOGGLE_FOUNDATION', cardUniqueId: card.uniqueId });
        }
      }
    });
    el.appendChild(cardEl);
  }
}

function renderCardPool(containerId, player, playerIndex, seq, effectiveAttack, abilityMap, canInteract) {
  const el = document.getElementById(containerId);
  el.innerHTML = '';

  for (const card of player.cardPool) {
    const isCurrentAtk = seq.active && seq.currentAttack?.uniqueId === card.uniqueId;
    const abList = (abilityMap.get(card.uniqueId) || []).filter(a => !a.keyword);
    const hasEnhance = canInteract && abList.length > 0;

    const cardEl = createCardElement(card, {
      extraClass: hasEnhance ? 'enhanceable' : '',
      effectiveAttack: isCurrentAtk ? effectiveAttack : null,
      onClick: hasEnhance
        ? () =>
            dispatchAction(playerIndex, {
              type: 'USE_ABILITY',
              cardUniqueId: card.uniqueId,
              location: 'cardPool',
              abilityIndex: abList[0].abilityIndex
            })
        : null
    });
    el.appendChild(cardEl);
  }
}

function renderHand(selfP, selfIdx, view, abilityMap, isMyPriority) {
  const handEl = document.getElementById('self-hand');
  const labelEl = document.getElementById('hand-header-label');
  const seq = view.attackSequence;

  let modeText = `${selfP.name}'s Hand (${selfP.hand.length})`;
  if (view.pendingPrompt?.type === 'REVIEW_STEP' && view.pendingPrompt.playerIndex === selfIdx) {
    modeText += ' — Click a card to Discard for Review Step, or Skip';
  } else if (seq.active && seq.currentStep === 'Block' && seq.defendingPlayer === selfIdx) {
    modeText += ' — Block Step: Click a highlighted card to Block';
  } else if (seq.active && seq.currentStep === 'Enhance' && seq.currentEnhancePlayer === selfIdx) {
    modeText += ' — Enhance Step: Play Action Enhances or use Stage Abilities';
  }
  labelEl.textContent = modeText;

  handEl.innerHTML = '';

  for (const card of selfP.hand) {
    let extraClass = '';
    let onClick = null;

    if (view.pendingPrompt?.type === 'REVIEW_STEP' && view.pendingPrompt.playerIndex === selfIdx) {
      extraClass = 'enhanceable';
      onClick = () => dispatchAction(selfIdx, { type: 'REVIEW_DISCARD', cardUniqueId: card.uniqueId });
    } else if (!view.pendingPrompt && !view.gameOver && isMyPriority) {
      if (seq.active && seq.currentStep === 'Block' && seq.defendingPlayer === selfIdx) {
        const atkZone = view.effectiveAttack?.zone || 'mid';
        if (card.block && canBlockZone(atkZone, card.block.zone)) {
          extraClass = 'blockable';
          onClick = () => dispatchAction(selfIdx, { type: 'ATTEMPT_BLOCK', cardUniqueId: card.uniqueId });
        } else {
          extraClass = 'disabled-card';
        }
      } else if (seq.active && seq.currentStep === 'Enhance' && seq.currentEnhancePlayer === selfIdx) {
        const abList = abilityMap.get(card.uniqueId) || [];
        if (card.type === 'Action' && abList.length > 0) {
          extraClass = 'enhanceable';
          onClick = () => dispatchAction(selfIdx, { type: 'PLAY_CARD', cardUniqueId: card.uniqueId });
        } else {
          extraClass = 'disabled-card';
        }
      } else if (!seq.active && view.phase === 'Combat' && view.activePlayer === selfIdx) {
        extraClass = 'playable';
        onClick = () => dispatchAction(selfIdx, { type: 'PLAY_CARD', cardUniqueId: card.uniqueId });
      } else {
        extraClass = 'disabled-card';
      }
    } else {
      extraClass = 'disabled-card';
    }

    handEl.appendChild(createCardElement(card, { size: 'hand', extraClass, onClick }));
  }
}

function renderClashBar(view, selfIdx, priorityPlayer, isMyPriority, myAbilities) {
  const banner = document.getElementById('priority-banner');
  const atkBanner = document.getElementById('attack-banner');
  const checkPill = document.getElementById('check-pill');
  const actionsEl = document.getElementById('action-buttons');
  const seq = view.attackSequence;

  const prioName = view.players[priorityPlayer]?.name || '';
  if (view.gameOver) {
    banner.textContent = `🏆 ${view.players[view.winner]?.name} Wins!`;
  } else if (view.pendingPrompt) {
    banner.textContent = `⏳ ${view.pendingPrompt.title}`;
  } else if (seq.active && seq.currentStep === 'Enhance') {
    banner.textContent = `✨ Enhance Step — ${prioName}'s Priority`;
  } else if (seq.active && seq.currentStep === 'Block') {
    banner.textContent = `🛡️ Block Step — ${prioName} to Block or Pass`;
  } else {
    banner.textContent = `⚔️ ${prioName}'s Combat Phase — Play cards or End Turn`;
  }

  if (seq.active && view.effectiveAttack) {
    const a = view.effectiveAttack;
    atkBanner.classList.remove('hidden');
    atkBanner.textContent = `${seq.currentAttack.name}: ${a.speed} ${a.zone.toUpperCase()} / ${a.damage} DMG`;
  } else {
    atkBanner.classList.add('hidden');
  }

  if (view.lastCheck) {
    const lc = view.lastCheck;
    checkPill.classList.remove('hidden', 'pass', 'fail');
    checkPill.classList.add(lc.passed ? 'pass' : 'fail');
    const commitTxt = lc.committedCount ? ` (+${lc.committedCount} committed)` : '';
    checkPill.textContent = `Check: ${lc.checkCard.name} (${lc.checkValue}) vs Diff ${lc.requiredDifficulty}${commitTxt} — ${lc.passed ? 'PASS' : 'FAIL'}`;
  } else {
    checkPill.classList.add('hidden');
  }

  actionsEl.innerHTML = '';
  if (view.gameOver) {
    const btn = document.createElement('button');
    btn.className = 'btn btn-primary';
    btn.textContent = '↻ Play Rematch';
    btn.onclick = () => restartCurrentMatch();
    actionsEl.appendChild(btn);
    return;
  }

  if (!isMyPriority) return;

  if (view.pendingPrompt?.type === 'REVIEW_STEP' && view.pendingPrompt.playerIndex === selfIdx) {
    const btn = document.createElement('button');
    btn.className = 'btn btn-secondary';
    btn.textContent = 'Skip Review & Draw';
    btn.onclick = () => dispatchAction(selfIdx, { type: 'REVIEW_SKIP' });
    actionsEl.appendChild(btn);
    return;
  }

  if (view.pendingPrompt) return;

  if (seq.active && seq.currentStep === 'Enhance' && seq.currentEnhancePlayer === selfIdx) {
    // Keyword Enhance quick buttons
    for (const kw of myAbilities.filter(a => a.keyword)) {
      const kBtn = document.createElement('button');
      kBtn.className = 'btn btn-primary';
      kBtn.textContent = kw.keyword === 'powerful' ? `🔥 Powerful +${kw.keywordValue} DMG` : `⚡ EX +${kw.keywordValue} SPD`;
      kBtn.onclick = () => dispatchAction(selfIdx, { type: 'USE_KEYWORD_ENHANCE', keyword: kw.keyword });
      actionsEl.appendChild(kBtn);
    }

    const passBtn = document.createElement('button');
    passBtn.className = 'btn btn-secondary';
    passBtn.textContent = 'Pass Enhance →';
    passBtn.onclick = () => dispatchAction(selfIdx, { type: 'PASS_ENHANCE' });
    actionsEl.appendChild(passBtn);
  } else if (seq.active && seq.currentStep === 'Block' && seq.defendingPlayer === selfIdx) {
    const passBtn = document.createElement('button');
    passBtn.className = 'btn btn-danger';
    passBtn.textContent = 'No Block (Take Damage)';
    passBtn.onclick = () => dispatchAction(selfIdx, { type: 'PASS_BLOCK' });
    actionsEl.appendChild(passBtn);
  } else if (!seq.active && view.phase === 'Combat' && view.activePlayer === selfIdx) {
    const endBtn = document.createElement('button');
    endBtn.className = 'btn btn-primary';
    endBtn.textContent = 'End Turn →';
    endBtn.onclick = () => dispatchAction(selfIdx, { type: 'END_TURN' });
    actionsEl.appendChild(endBtn);
  }
}

function renderAbilitiesPanel(abilities, selfIdx, canClick) {
  const panel = document.getElementById('abilities-panel');
  const list = document.getElementById('abilities-list');
  const countBadge = document.getElementById('abilities-count');

  if (!canClick || abilities.length === 0) {
    panel.classList.add('hidden');
    return;
  }

  panel.classList.remove('hidden');
  countBadge.textContent = abilities.length;
  list.innerHTML = '';

  for (const item of abilities) {
    const btn = document.createElement('button');
    btn.className = 'ability-btn';
    btn.innerHTML = `
      <div class="ability-btn-head">${escapeHtml(item.cardName)} <small>(${escapeHtml(item.location)})</small></div>
      <div class="ability-btn-text">${escapeHtml(item.ability.rawText)}</div>
    `;
    btn.onclick = () => {
      if (item.keyword) {
        dispatchAction(selfIdx, { type: 'USE_KEYWORD_ENHANCE', keyword: item.keyword });
      } else {
        dispatchAction(selfIdx, {
          type: 'USE_ABILITY',
          cardUniqueId: item.cardUniqueId,
          location: item.location,
          abilityIndex: item.abilityIndex
        });
      }
    };
    list.appendChild(btn);
  }
}

function renderBattleLog(entries) {
  const el = document.getElementById('battle-log');
  el.innerHTML = (entries || [])
    .map(e => `<div class="log-entry cat-${e.category}">[T${e.turn}] ${escapeHtml(e.message)}</div>`)
    .join('');
}

// ============================================================================
// INTERACTIVE PROMPT MODAL
// ============================================================================

function renderPromptModal(view, selfIdx) {
  const modal = document.getElementById('prompt-modal');
  const titleEl = document.getElementById('prompt-title');
  const msgEl = document.getElementById('prompt-message');
  const bodyEl = document.getElementById('prompt-body');
  const actionsEl = document.getElementById('prompt-actions');

  // Game Over modal
  if (view.gameOver) {
    modal.classList.remove('hidden');
    titleEl.textContent = `🏆 ${view.players[view.winner]?.name} Wins!`;
    msgEl.textContent = view.winReason || 'Match complete.';
    bodyEl.innerHTML = '';
    actionsEl.innerHTML = '';

    const lobbyBtn = document.createElement('button');
    lobbyBtn.className = 'btn btn-secondary';
    lobbyBtn.textContent = 'Back to Lobby';
    lobbyBtn.onclick = () => {
      modal.classList.add('hidden');
      openLobby();
    };
    const rematchBtn = document.createElement('button');
    rematchBtn.className = 'btn btn-primary';
    rematchBtn.textContent = '↻ Play Rematch';
    rematchBtn.onclick = () => {
      modal.classList.add('hidden');
      restartCurrentMatch();
    };
    actionsEl.append(lobbyBtn, rematchBtn);
    return;
  }

  const prompt = view.pendingPrompt;
  // Review step is handled directly on the hand dock so player can inspect & click hand cards
  if (!prompt || prompt.type === 'REVIEW_STEP' || prompt.playerIndex !== selfIdx) {
    modal.classList.add('hidden');
    return;
  }

  modal.classList.remove('hidden');
  titleEl.textContent = prompt.title;
  msgEl.textContent = prompt.message;
  bodyEl.innerHTML = '';
  actionsEl.innerHTML = '';

  if (prompt.type === 'MULLIGAN') {
    const handRow = document.createElement('div');
    handRow.className = 'hand-cards-row';
    for (const card of view.players[selfIdx].hand) {
      handRow.appendChild(createCardElement(card, { size: 'normal' }));
    }
    bodyEl.appendChild(handRow);

    const mulBtn = document.createElement('button');
    mulBtn.className = 'btn btn-secondary';
    mulBtn.textContent = '🔄 Mulligan (Redraw Hand)';
    mulBtn.onclick = () => dispatchAction(selfIdx, { type: 'MULLIGAN' });

    const keepBtn = document.createElement('button');
    keepBtn.className = 'btn btn-primary';
    keepBtn.textContent = '✔ Keep Hand';
    keepBtn.onclick = () => dispatchAction(selfIdx, { type: 'KEEP_HAND' });

    actionsEl.append(mulBtn, keepBtn);
  } else if (prompt.type === 'COMMIT_CHECK') {
    const failBtn = document.createElement('button');
    failBtn.className = 'btn btn-danger';
    failBtn.textContent = 'Let Check Fail';
    failBtn.onclick = () => dispatchAction(selfIdx, { type: 'COMMIT_FOR_CHECK', accept: false });

    const commitBtn = document.createElement('button');
    commitBtn.className = 'btn btn-success';
    commitBtn.textContent = `Commit ${prompt.shortfall} Foundation(s) & Pass`;
    commitBtn.onclick = () => dispatchAction(selfIdx, { type: 'COMMIT_FOR_CHECK', accept: true });

    actionsEl.append(failBtn, commitBtn);
  } else if (prompt.type === 'ABILITY_CHOICE') {
    const list = document.createElement('div');
    list.className = 'prompt-options-list';
    prompt.choices.forEach((choice, idx) => {
      const btn = document.createElement('button');
      btn.className = 'btn btn-primary';
      btn.textContent = choice.label;
      btn.onclick = () => dispatchAction(selfIdx, { type: 'CHOOSE_OPTION', choiceIndex: idx });
      list.appendChild(btn);
    });
    bodyEl.appendChild(list);
  } else if (prompt.type === 'RESPONSE_WINDOW') {
    const list = document.createElement('div');
    list.className = 'prompt-options-list';
    for (const opt of prompt.options || []) {
      const btn = document.createElement('button');
      btn.className = 'ability-btn';
      btn.innerHTML = `
        <div class="ability-btn-head">⚡ ${escapeHtml(opt.cardName)}</div>
        <div class="ability-btn-text">${escapeHtml(opt.ability.rawText)}</div>
      `;
      btn.onclick = () =>
        dispatchAction(selfIdx, {
          type: 'USE_RESPONSE',
          cardUniqueId: opt.cardUniqueId,
          abilityIndex: opt.abilityIndex
        });
      list.appendChild(btn);
    }
    bodyEl.appendChild(list);

    const passBtn = document.createElement('button');
    passBtn.className = 'btn btn-secondary';
    passBtn.textContent = 'Pass Response';
    passBtn.onclick = () => dispatchAction(selfIdx, { type: 'PASS_RESPONSE' });
    actionsEl.appendChild(passBtn);
  } else if (prompt.type === 'MOMENTUM_CHOICE') {
    const decisions = {};
    const list = document.createElement('div');
    list.className = 'prompt-options-list';

    for (const c of prompt.cards || []) {
      decisions[c.uniqueId] = 'momentum';
      const row = document.createElement('div');
      row.className = 'momentum-row';
      row.innerHTML = `
        <strong>${escapeHtml(c.name)}</strong>
        <select class="mom-select">
          <option value="momentum" selected>Add to Momentum (Face-down)</option>
          <option value="discard">Send to Discard Pile</option>
        </select>
      `;
      row.querySelector('select').addEventListener('change', e => {
        decisions[c.uniqueId] = e.target.value;
      });
      list.appendChild(row);
    }
    bodyEl.appendChild(list);

    const confirmBtn = document.createElement('button');
    confirmBtn.className = 'btn btn-primary';
    confirmBtn.textContent = 'Confirm & End Turn';
    confirmBtn.onclick = () => dispatchAction(selfIdx, { type: 'RESOLVE_MOMENTUM', decisions });
    actionsEl.appendChild(confirmBtn);
  }
}

// ============================================================================
// ZONE VIEWER (Discard / Momentum)
// ============================================================================

function openZoneViewer(title, cards) {
  document.getElementById('zone-viewer-title').textContent = `${title} (${cards.length})`;
  const grid = document.getElementById('zone-viewer-grid');
  grid.innerHTML = '';
  if (cards.length === 0) {
    grid.innerHTML = '<div style="color:#94a3b8;padding:16px">Zone is empty.</div>';
  } else {
    for (const c of [...cards].reverse()) {
      grid.appendChild(createCardElement(c, { size: 'hand' }));
    }
  }
  document.getElementById('zone-viewer-modal').classList.remove('hidden');
}

// ============================================================================
// LOBBY, MODE LAUNCHERS, & LAN CLIENT
// ============================================================================

function populateDeckDropdowns() {
  const decks = deckManager.getAllDecks();
  const selects = ['solo-p1-deck', 'solo-ai-deck', 'hs-p1-deck', 'hs-p2-deck', 'lan-host-deck', 'lan-join-deck'];
  selects.forEach((id, idx) => {
    const el = document.getElementById(id);
    if (!el) return;
    const prev = el.value;
    el.innerHTML = decks
      .map(d => `<option value="${d.id}">${escapeHtml(d.name)} (${d.cards.length})</option>`)
      .join('');
    if (prev && decks.some(d => d.id === prev)) {
      el.value = prev;
    } else if (idx % 2 === 1 && decks.length > 1) {
      el.value = decks[1].id;
    }
  });
  renderSoloDeckPreview();
}

function renderSoloDeckPreview() {
  const d1 = deckManager.getDeckById(document.getElementById('solo-p1-deck').value);
  const d2 = deckManager.getDeckById(document.getElementById('solo-ai-deck').value);
  document.getElementById('solo-deck-preview').innerHTML = [d1, d2]
    .map(
      (d, i) => `
      <div class="deck-info-card">
        <h4>${i === 0 ? 'Your Deck' : 'AI Deck'}: ${escapeHtml(d.character.name)}</h4>
        <p>${escapeHtml(d.archetype)} · ${d.character.vitality} HP · Hand ${d.character.handSize}</p>
        <p style="margin-top:4px">${escapeHtml(d.description || '')}</p>
      </div>`
    )
    .join('');
}

function openLobby() {
  populateDeckDropdowns();
  document.getElementById('lobby-close-btn').classList.toggle('hidden', !appState.view?.gameStarted);
  document.getElementById('lobby-modal').classList.remove('hidden');
}

function closeLobby() {
  document.getElementById('lobby-modal').classList.add('hidden');
}

function startSoloMatch() {
  disconnectLan();
  const p1Name = document.getElementById('solo-p1-name').value.trim() || 'Player 1';
  const d1 = deckManager.getDeckById(document.getElementById('solo-p1-deck').value);
  const d2 = deckManager.getDeckById(document.getElementById('solo-ai-deck').value);

  appState.mode = 'solo';
  appState.lastMatchConfig = { playerDecks: [d1, d2], playerNames: [p1Name, `${d2.character.name} (AI)`] };
  document.getElementById('mode-badge').textContent = '🤖 Solo vs. AI';

  localEngine = new UVSEngine();
  localEngine.startGame(appState.lastMatchConfig);
  appState.view = localEngine.getViewForPlayer(0);
  closeLobby();
  renderGame();
  scheduleAIIfNeeded();
}

function startHotseatMatch() {
  disconnectLan();
  const p1Name = document.getElementById('hs-p1-name').value.trim() || 'Player 1';
  const p2Name = document.getElementById('hs-p2-name').value.trim() || 'Player 2';
  const d1 = deckManager.getDeckById(document.getElementById('hs-p1-deck').value);
  const d2 = deckManager.getDeckById(document.getElementById('hs-p2-deck').value);

  appState.mode = 'hotseat';
  appState.hotseatPrivacy = document.getElementById('hs-privacy-curtain').checked;
  appState.hotseatViewer = 0;
  appState.lastMatchConfig = { playerDecks: [d1, d2], playerNames: [p1Name, p2Name] };
  document.getElementById('mode-badge').textContent = '👥 Local Hotseat';

  localEngine = new UVSEngine();
  localEngine.startGame(appState.lastMatchConfig);
  appState.view = localEngine.getViewForPlayer(null);
  closeLobby();
  renderGame();
}

async function restartCurrentMatch() {
  if (appState.mode === 'lan' && appState.lan.code) {
    await fetch(`/api/rooms/${appState.lan.code}/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: appState.lan.token })
    });
    return;
  }
  if (!appState.lastMatchConfig) {
    openLobby();
    return;
  }
  localEngine = new UVSEngine();
  localEngine.startGame(appState.lastMatchConfig);
  appState.view = localEngine.getViewForPlayer(appState.mode === 'solo' ? 0 : null);
  appState.hotseatViewer = 0;
  renderGame();
  scheduleAIIfNeeded();
}

// ---- LAN MULTIPLAYER ----

async function checkLanServer() {
  const statusEl = document.getElementById('lan-server-status');
  try {
    const res = await fetch('/api/info');
    if (!res.ok) throw new Error('offline');
    const info = await res.json();
    appState.lanOnline = true;
    appState.lanUrls = info.lanUrls || [];
    const wifiUrl = appState.lanUrls.find(u => !u.includes('localhost')) || appState.lanUrls[0] || window.location.origin;
    statusEl.classList.remove('offline');
    statusEl.innerHTML = `🟢 Local Multiplayer Server connected! Friends on the same Wi-Fi can open: <strong>${escapeHtml(wifiUrl)}</strong>`;
  } catch {
    appState.lanOnline = false;
    statusEl.classList.add('offline');
    statusEl.innerHTML = `🔴 LAN server not detected. Start it with <code>node server.js</code> (or <code>npm start</code>) to play across separate laptops on Wi-Fi. Solo &amp; Hotseat still work offline!`;
  }
}

function disconnectLan() {
  if (appState.lan.eventSource) {
    appState.lan.eventSource.close();
  }
  appState.lan = { code: null, token: null, playerIndex: null, eventSource: null, room: null };
  document.getElementById('lan-setup-view').classList.remove('hidden');
  document.getElementById('lan-room-view').classList.add('hidden');
}

function connectLanStream(code, token) {
  if (appState.lan.eventSource) appState.lan.eventSource.close();
  const es = new EventSource(`/api/rooms/${code}/stream?token=${encodeURIComponent(token)}`);
  appState.lan.eventSource = es;

  es.onmessage = event => {
    try {
      const msg = JSON.parse(event.data);
      if (msg.type === 'room_update' && msg.room) {
        handleLanRoomUpdate(msg.room);
      }
    } catch {
      // ignore keepalives
    }
  };
}

function handleLanRoomUpdate(room) {
  appState.lan.room = room;
  document.getElementById('lan-setup-view').classList.add('hidden');
  document.getElementById('lan-room-view').classList.remove('hidden');
  document.getElementById('lan-room-code').textContent = room.code;

  const shareEl = document.getElementById('lan-share-urls');
  shareEl.innerHTML = (appState.lanUrls.length ? appState.lanUrls : [window.location.origin])
    .map(u => `<div>Share URL: <strong>${escapeHtml(u)}</strong></div>`)
    .join('');

  const slotsEl = document.getElementById('lan-room-slots');
  slotsEl.innerHTML = [0, 1]
    .map(idx => {
      const p = room.players[idx];
      if (!p) {
        return `<div class="room-slot"><strong>Player ${idx + 1}</strong><div style="color:#94a3b8;margin-top:4px">Waiting for friend to join...</div></div>`;
      }
      return `
        <div class="room-slot joined">
          <strong>${escapeHtml(p.name)} ${idx === room.playerIndex ? '(You)' : ''}</strong>
          <div style="color:#fbbf24;font-size:12px;margin-top:4px">${escapeHtml(p.characterName || p.deckName)}</div>
          <div style="color:${p.connected ? '#6ee7b7' : '#fca5a5'};font-size:11px;margin-top:2px">${p.connected ? '● Connected' : '○ Reconnecting...'}</div>
        </div>
      `;
    })
    .join('');

  const startBtn = document.getElementById('btn-lan-start');
  const bothJoined = Boolean(room.players[0] && room.players[1]);
  startBtn.disabled = !bothJoined;
  startBtn.textContent = bothJoined ? '⚔️ Start LAN Match' : 'Waiting for Player 2...';

  if (room.gameStarted && room.state) {
    appState.mode = 'lan';
    appState.view = room.state;
    document.getElementById('mode-badge').textContent = `🌐 LAN Room ${room.code}`;
    closeLobby();
    renderGame();
  }
}

async function createLanRoom() {
  if (!appState.lanOnline) {
    showToast('Run "node server.js" first to host a LAN room.', 'error');
    return;
  }
  const playerName = document.getElementById('lan-host-name').value.trim() || 'Player 1';
  const deck = deckManager.getDeckById(document.getElementById('lan-host-deck').value);

  const res = await fetch('/api/rooms', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      playerName,
      deckId: deck.id,
      customDeck: deck.id.startsWith('custom_') ? deck : undefined
    })
  });
  const data = await res.json();
  if (!data.ok) {
    showToast(data.error || 'Could not create room.', 'error');
    return;
  }
  appState.lan.code = data.code;
  appState.lan.token = data.token;
  appState.lan.playerIndex = data.playerIndex;
  handleLanRoomUpdate(data.room);
  connectLanStream(data.code, data.token);
}

async function joinLanRoom() {
  if (!appState.lanOnline) {
    showToast('Run "node server.js" first to join a LAN room.', 'error');
    return;
  }
  const code = document.getElementById('lan-join-code').value.trim().toUpperCase();
  if (code.length !== 4) {
    showToast('Enter a valid 4-character room code.', 'error');
    return;
  }
  const playerName = document.getElementById('lan-join-name').value.trim() || 'Player 2';
  const deck = deckManager.getDeckById(document.getElementById('lan-join-deck').value);

  const res = await fetch(`/api/rooms/${code}/join`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      playerName,
      deckId: deck.id,
      customDeck: deck.id.startsWith('custom_') ? deck : undefined
    })
  });
  const data = await res.json();
  if (!data.ok) {
    showToast(data.error || 'Could not join room.', 'error');
    return;
  }
  appState.lan.code = data.code;
  appState.lan.token = data.token;
  appState.lan.playerIndex = data.playerIndex;
  handleLanRoomUpdate(data.room);
  connectLanStream(data.code, data.token);
}

async function startLanMatch() {
  const res = await fetch(`/api/rooms/${appState.lan.code}/start`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: appState.lan.token })
  });
  const data = await res.json();
  if (!data.ok) showToast(data.error || 'Could not start match.', 'error');
}

// ============================================================================
// INIT & EVENT WIRING
// ============================================================================

async function init() {
  await deckManager.syncFromServer();
  populateDeckDropdowns();
  checkLanServer();

  const deckbuilder = new DeckbuilderUI({
    deckManager,
    onDeckSaved: () => populateDeckDropdowns(),
    onInspectCard: card => inspectCard(card),
    showToast
  });

  // Topbar buttons
  document.getElementById('btn-deckbuilder').addEventListener('click', () => deckbuilder.open());
  document.getElementById('lobby-open-deckbuilder-1').addEventListener('click', () => deckbuilder.open());
  document.getElementById('lobby-open-deckbuilder-2').addEventListener('click', () => deckbuilder.open());
  document.getElementById('btn-lobby').addEventListener('click', () => openLobby());
  document.getElementById('lobby-close-btn').addEventListener('click', () => closeLobby());
  document.getElementById('btn-restart').addEventListener('click', () => restartCurrentMatch());

  // Lobby tabs
  document.querySelectorAll('#lobby-tabs .tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#lobby-tabs .tab-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      const target = btn.dataset.tab;
      ['solo', 'hotseat', 'lan'].forEach(t => {
        document.getElementById(`tab-${t}`).classList.toggle('hidden', t !== target);
      });
    });
  });

  document.getElementById('solo-p1-deck').addEventListener('change', renderSoloDeckPreview);
  document.getElementById('solo-ai-deck').addEventListener('change', renderSoloDeckPreview);

  document.getElementById('btn-start-solo').addEventListener('click', startSoloMatch);
  document.getElementById('btn-start-hotseat').addEventListener('click', startHotseatMatch);
  document.getElementById('btn-lan-create').addEventListener('click', createLanRoom);
  document.getElementById('btn-lan-join').addEventListener('click', joinLanRoom);
  document.getElementById('btn-lan-start').addEventListener('click', startLanMatch);
  document.getElementById('btn-lan-leave').addEventListener('click', disconnectLan);

  // Hotseat curtain reveal
  document.getElementById('btn-curtain-reveal').addEventListener('click', () => {
    document.getElementById('curtain-modal').classList.add('hidden');
    renderGame();
  });

  // Zone viewers
  document.getElementById('self-discard-box').addEventListener('click', () => {
    if (!appState.view) return;
    const idx = getPerspectiveIndex(appState.view);
    openZoneViewer('Your Discard Pile', appState.view.players[idx].discard);
  });
  document.getElementById('self-momentum-box').addEventListener('click', () => {
    if (!appState.view) return;
    const idx = getPerspectiveIndex(appState.view);
    openZoneViewer('Your Momentum', appState.view.players[idx].momentum);
  });
  document.getElementById('opp-discard-box').addEventListener('click', () => {
    if (!appState.view) return;
    const idx = 1 - getPerspectiveIndex(appState.view);
    openZoneViewer("Opponent's Discard Pile", appState.view.players[idx].discard);
  });
  document.getElementById('zone-viewer-close').addEventListener('click', () => {
    document.getElementById('zone-viewer-modal').classList.add('hidden');
  });

  // Keyboard Escape closes secondary modals
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      document.getElementById('zone-viewer-modal').classList.add('hidden');
      deckbuilder.close();
    }
  });

  openLobby();
}

init();
