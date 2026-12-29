import test from 'node:test';
import assert from 'node:assert/strict';
import { UVSEngine, canBlockZone } from '../src/engine/uvs-engine.js';
import { chooseAIAction } from '../src/engine/ai-opponent.js';
import { PREBUILT_DECKS, validateDeck, parseImportedDeck } from '../src/data/card-library.js';
import { createUVSServer } from '../server.js';

function deterministicRng(seed = 42) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

test('Prebuilt decks are valid 50+ card UniVersus decks', () => {
  assert.equal(PREBUILT_DECKS.length, 4);
  for (const deck of PREBUILT_DECKS) {
    const res = validateDeck(deck.character, deck.cards);
    assert.equal(res.valid, true, `Deck ${deck.name} failed validation: ${res.errors.join(', ')}`);
    assert.ok(deck.cards.length >= 50);
  }
});

test('canBlockZone handles case-insensitive exact and adjacent zones properly', () => {
  assert.equal(canBlockZone('high', 'HIGH'), true);
  assert.equal(canBlockZone('High', 'mid'), true);
  assert.equal(canBlockZone('mid', 'LOW'), true);
  assert.equal(canBlockZone('low', 'Mid'), true);
  assert.equal(canBlockZone('high', 'low'), false);
  assert.equal(canBlockZone('LOW', 'high'), false);
});

test('Game setup, mulligan flow, and Turn 1 Start Phase skip', () => {
  const engine = new UVSEngine({ rng: deterministicRng(1) });
  engine.startGame({
    playerDecks: ['talim-wind-dancer', 'kaelen-iron-vanguard'],
    playerNames: ['Jason', 'Friend']
  });

  assert.equal(engine.state.players[0].health, 27); // Talim vitality
  assert.equal(engine.state.players[0].hand.length, 6); // Talim hand size
  assert.equal(engine.state.players[1].health, 29); // Kaelen vitality
  assert.equal(engine.state.pendingPrompt.type, 'MULLIGAN');
  assert.equal(engine.state.pendingPrompt.playerIndex, 0);

  // Player 0 keeps, Player 1 mulligans
  assert.equal(engine.dispatch(0, { type: 'KEEP_HAND' }).ok, true);
  assert.equal(engine.state.pendingPrompt.playerIndex, 1);
  assert.equal(engine.dispatch(1, { type: 'MULLIGAN' }).ok, true);

  // Turn 1 skips Start Phase directly into Combat Main
  assert.equal(engine.state.pendingPrompt, null);
  assert.equal(engine.state.phase, 'Combat');
  assert.equal(engine.state.step, 'Main');
  assert.equal(engine.state.activePlayer, 0);
});

test('Attack sequence: Enhance, Partial/Full Block, Throw, Damage, and End-of-Turn Momentum', () => {
  const engine = new UVSEngine({ rng: deterministicRng(7) });
  engine.startGame({ playerDecks: ['kaelen-iron-vanguard', 'vex-crimson-tempest'] });
  engine.dispatch(0, { type: 'KEEP_HAND' });
  engine.dispatch(1, { type: 'KEEP_HAND' });

  // Inject deterministic Throw attack in P0 hand and high control card on top of P0 deck
  const throwAtk = engine._cloneCardInstance({
    id: 'test_throw',
    name: 'Test Suplex',
    type: 'Attack',
    difficulty: 3,
    control: 5,
    keywords: ['Throw', 'Stun: 1'],
    attack: { speed: 3, damage: 5, zone: 'low' },
    block: { modifier: 1, zone: 'low' },
    abilities: []
  }, 0);
  const topCheck = engine._cloneCardInstance({
    id: 'top_chk',
    name: 'High Control',
    type: 'Foundation',
    difficulty: 0,
    control: 6
  }, 0);
  engine.state.players[0].hand.unshift(throwAtk);
  engine.state.players[0].deck.unshift(topCheck);

  // Give P1 a ready foundation (to verify Stun: 1 commits it) and a low block + high check
  const p1Fnd = engine._cloneCardInstance({ id: 'p1_f', name: 'P1 Fnd', type: 'Foundation', difficulty: 0, control: 5 }, 1);
  const p1Blk = engine._cloneCardInstance({
    id: 'p1_blk',
    name: 'Low Guard',
    type: 'Foundation',
    difficulty: 1,
    control: 5,
    block: { modifier: 1, zone: 'low' }
  }, 1);
  const p1Chk = engine._cloneCardInstance({ id: 'p1_chk', name: 'Block Check', type: 'Foundation', difficulty: 0, control: 6 }, 1);
  engine.state.players[1].foundations.push(p1Fnd);
  engine.state.players[1].hand.unshift(p1Blk);
  engine.state.players[1].deck.unshift(p1Chk);

  const startHp = engine.state.players[1].health;

  // Play the attack
  assert.equal(engine.dispatch(0, { type: 'PLAY_CARD', cardUniqueId: throwAtk.uniqueId }).ok, true);
  assert.equal(engine.state.attackSequence.active, true);
  assert.equal(p1Fnd.committed, true, 'Stun: 1 should commit 1 defender foundation');

  // Both players pass Enhance
  assert.equal(engine.dispatch(0, { type: 'PASS_ENHANCE' }).ok, true);
  assert.equal(engine.dispatch(1, { type: 'PASS_ENHANCE' }).ok, true);
  assert.equal(engine.state.attackSequence.currentStep, 'Block');

  // P1 completely blocks low vs low, but Throw still deals half damage rounded up: ceil(5/2) = 3!
  assert.equal(engine.dispatch(1, { type: 'ATTEMPT_BLOCK', cardUniqueId: p1Blk.uniqueId }).ok, true);
  assert.equal(engine.state.players[1].health, startHp - 3, 'Throw must deal half damage rounded up even on full block');
  assert.equal(throwAtk.dealtDamage, true, 'Attack card must retain dealtDamage flag for Momentum choice');

  // End Turn -> Momentum prompt offered!
  assert.equal(engine.dispatch(0, { type: 'END_TURN' }).ok, true);
  assert.equal(engine.state.pendingPrompt?.type, 'MOMENTUM_CHOICE');
  assert.equal(engine.dispatch(0, { type: 'RESOLVE_MOMENTUM', decisions: { [throwAtk.uniqueId]: 'momentum' } }).ok, true);
  assert.equal(engine.state.players[0].momentum.length, 1, 'Attack should be added to Momentum');
});

test('Win condition triggers cleanly when vitality reaches 0', () => {
  const engine = new UVSEngine({ rng: deterministicRng(9) });
  engine.startGame({ playerDecks: ['vex-crimson-tempest', 'sora-astral-tactician'] });
  engine.dispatch(0, { type: 'KEEP_HAND' });
  engine.dispatch(1, { type: 'KEEP_HAND' });

  engine.state.players[1].health = 4;
  const lethalAtk = engine._cloneCardInstance({
    id: 'lethal',
    name: 'Finishing Blow',
    type: 'Attack',
    difficulty: 2,
    control: 5,
    attack: { speed: 5, damage: 6, zone: 'high' }
  }, 0);
  engine.state.players[0].hand.unshift(lethalAtk);
  engine.state.players[0].deck.unshift(engine._cloneCardInstance({ id: 'chk', name: 'Chk', type: 'Foundation', control: 6 }, 0));

  engine.dispatch(0, { type: 'PLAY_CARD', cardUniqueId: lethalAtk.uniqueId });
  engine.dispatch(0, { type: 'PASS_ENHANCE' });
  engine.dispatch(1, { type: 'PASS_ENHANCE' });
  engine.dispatch(1, { type: 'PASS_BLOCK' });

  assert.equal(engine.state.gameOver, true);
  assert.equal(engine.state.winner, 0);
  assert.equal(engine.state.players[1].health, 0);
});

test('AI vs AI full match completes cleanly with no stuck states', () => {
  const engine = new UVSEngine({ rng: deterministicRng(123) });
  engine.startGame({
    playerDecks: ['talim-wind-dancer', 'vex-crimson-tempest'],
    playerNames: ['AI-1', 'AI-2']
  });

  let steps = 0;
  while (!engine.state.gameOver && steps < 400) {
    const a0 = chooseAIAction(engine, 0);
    const a1 = chooseAIAction(engine, 1);
    const acted = a0 ? engine.dispatch(0, a0) : a1 ? engine.dispatch(1, a1) : null;
    assert.ok(acted && acted.ok, `AI stalled or produced invalid action at step ${steps}: ${JSON.stringify({ a0, a1, err: acted?.error })}`);
    steps++;
  }

  assert.ok(steps > 10, 'Match should play through multiple turns/actions');
  assert.ok(engine.state.turn >= 2, 'Match should advance turns cleanly');
});

test('Deck importer accepts Jason GAME_DATA format', () => {
  const imported = parseImportedDeck({
    character: PREBUILT_DECKS[0].character,
    all_cards: PREBUILT_DECKS[0].cards
  });
  assert.equal(imported.character.name, '·Talim·');
  assert.equal(imported.cards.length, 56);
});

test('LAN Multiplayer Server creates room, joins Player 2, enforces private hands, and runs actions', async () => {
  const server = createUVSServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    // Host creates room
    const r1 = await fetch(`${base}/api/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ playerName: 'Jason', deckId: 'talim-wind-dancer' })
    }).then(r => r.json());
    assert.equal(r1.ok, true);
    assert.equal(r1.code.length, 4);

    // Friend joins room
    const r2 = await fetch(`${base}/api/rooms/${r1.code}/join`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ playerName: 'Friend', deckId: 'kaelen-iron-vanguard' })
    }).then(r => r.json());
    assert.equal(r2.ok, true);
    assert.equal(r2.playerIndex, 1);

    // Start match
    const started = await fetch(`${base}/api/rooms/${r1.code}/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: r1.token })
    }).then(r => r.json());
    assert.equal(started.ok, true);
    assert.equal(started.room.gameStarted, true);

    // Verify P0 can see P0's hand but NOT P1's hand!
    const p0View = started.room.state;
    assert.equal(p0View.players[0].hand[0].hidden, undefined);
    assert.equal(p0View.players[1].hand[0].hidden, true);

    // P1 cannot act out of turn during P0's mulligan
    const badAct = await fetch(`${base}/api/rooms/${r1.code}/action`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: r2.token, action: { type: 'KEEP_HAND' } })
    }).then(r => r.json());
    assert.equal(badAct.ok, false);

    // P0 keeps hand, then P1 keeps hand
    const ok0 = await fetch(`${base}/api/rooms/${r1.code}/action`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: r1.token, action: { type: 'KEEP_HAND' } })
    }).then(r => r.json());
    assert.equal(ok0.ok, true);

    const ok1 = await fetch(`${base}/api/rooms/${r1.code}/action`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: r2.token, action: { type: 'KEEP_HAND' } })
    }).then(r => r.json());
    assert.equal(ok1.ok, true);
    assert.equal(ok1.room.state.phase, 'Combat');
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
