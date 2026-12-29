// Deckbuilder, Custom Deck Storage (localStorage + Server Sync), & JSON Importer

import {
  CARD_LIBRARY,
  PREBUILT_DECKS,
  SYMBOLS,
  getCardById,
  validateDeck,
  parseImportedDeck
} from '../data/card-library.js';

const STORAGE_KEY = 'uvs_battlefield_custom_decks_v1';

export class DeckManager {
  constructor() {
    this.customDecks = this._loadLocal();
  }

  _loadLocal() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  _saveLocal() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.customDecks));
    } catch {
      // ignore quota errors
    }
  }

  async syncFromServer() {
    try {
      const res = await fetch('/api/decks');
      if (!res.ok) return;
      const data = await res.json();
      if (data.ok && Array.isArray(data.decks)) {
        for (const d of data.decks) {
          this.customDecks = this.customDecks.filter(x => x.id !== d.id);
          this.customDecks.push(d);
        }
        this._saveLocal();
      }
    } catch {
      // Static mode — localStorage only
    }
  }

  getAllDecks() {
    return [...PREBUILT_DECKS, ...this.customDecks];
  }

  getDeckById(id) {
    return this.getAllDecks().find(d => d.id === id) || PREBUILT_DECKS[0];
  }

  async saveCustomDeck(deckObj) {
    const clean = parseImportedDeck(deckObj);
    this.customDecks = this.customDecks.filter(d => d.id !== clean.id);
    this.customDecks.push(clean);
    this._saveLocal();

    try {
      await fetch('/api/decks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deck: clean })
      });
    } catch {
      // Static mode
    }
    return clean;
  }
}

export class DeckbuilderUI {
  constructor({ deckManager, onDeckSaved, onInspectCard, showToast }) {
    this.deckManager = deckManager;
    this.onDeckSaved = onDeckSaved;
    this.onInspectCard = onInspectCard;
    this.showToast = showToast;

    this.modal = document.getElementById('deckbuilder-modal');
    this.templateSelect = document.getElementById('db-template-select');
    this.deckNameInput = document.getElementById('db-deck-name');
    this.searchInput = document.getElementById('db-search');
    this.typeFilter = document.getElementById('db-type-filter');
    this.symbolFilter = document.getElementById('db-symbol-filter');
    this.cardGrid = document.getElementById('db-card-grid');
    this.charBox = document.getElementById('db-char-box');
    this.statsBox = document.getElementById('db-stats');
    this.validationBox = document.getElementById('db-validation');
    this.deckListBox = document.getElementById('db-deck-list');
    this.importFileInput = document.getElementById('db-import-file');

    this.workingCharacter = PREBUILT_DECKS[0].character;
    this.workingCards = [...PREBUILT_DECKS[0].cards];
    this.workingDeckId = null;

    this._bind();
  }

  _bind() {
    // Populate symbol filter
    SYMBOLS.forEach(sym => {
      const opt = document.createElement('option');
      opt.value = sym;
      opt.textContent = sym.charAt(0).toUpperCase() + sym.slice(1);
      this.symbolFilter.appendChild(opt);
    });

    document.getElementById('deckbuilder-close').addEventListener('click', () => this.close());

    this.templateSelect.addEventListener('change', () => {
      const deck = this.deckManager.getDeckById(this.templateSelect.value);
      this.loadDeck(deck);
    });

    this.searchInput.addEventListener('input', () => this.renderLibrary());
    this.typeFilter.addEventListener('change', () => this.renderLibrary());
    this.symbolFilter.addEventListener('change', () => this.renderLibrary());

    document.getElementById('db-save-btn').addEventListener('click', async () => {
      const name = this.deckNameInput.value.trim() || `${this.workingCharacter.name} Custom`;
      const check = validateDeck(this.workingCharacter, this.workingCards);
      if (!check.valid) {
        this.showToast(check.errors[0], 'error');
        return;
      }
      const saved = await this.deckManager.saveCustomDeck({
        id: this.workingDeckId && this.workingDeckId.startsWith('custom_') ? this.workingDeckId : `custom_${Date.now()}`,
        name,
        archetype: 'Custom Deck',
        description: `Custom ${this.workingCards.length}-card deck led by ${this.workingCharacter.name}.`,
        character: this.workingCharacter,
        cards: this.workingCards
      });
      this.workingDeckId = saved.id;
      this._refreshTemplates(saved.id);
      this.showToast(`Saved "${saved.name}"!`, 'success');
      if (this.onDeckSaved) this.onDeckSaved(saved);
    });

    document.getElementById('db-export-btn').addEventListener('click', () => {
      const payload = {
        name: this.deckNameInput.value.trim() || `${this.workingCharacter.name} Export`,
        character: this.workingCharacter,
        cards: this.workingCards
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${payload.name.replace(/[^a-z0-9]+/gi, '_').toLowerCase()}.json`;
      a.click();
      URL.revokeObjectURL(url);
      this.showToast('Deck exported as JSON!', 'success');
    });

    document.getElementById('db-import-btn').addEventListener('click', () => {
      this.importFileInput.click();
    });

    this.importFileInput.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        const imported = parseImportedDeck(text);
        this.loadDeck(imported);
        this.showToast(`Imported "${imported.name}" (${imported.cards.length} cards). Click Save Deck to keep it!`, 'success');
      } catch (err) {
        this.showToast(`Import failed: ${err.message}`, 'error');
      } finally {
        this.importFileInput.value = '';
      }
    });
  }

  _refreshTemplates(selectedId = null) {
    const decks = this.deckManager.getAllDecks();
    this.templateSelect.innerHTML = decks
      .map(d => `<option value="${d.id}">${d.name} (${d.cards.length})</option>`)
      .join('');
    if (selectedId) this.templateSelect.value = selectedId;
  }

  loadDeck(deck) {
    this.workingDeckId = deck.id;
    this.workingCharacter = { ...deck.character };
    this.workingCards = deck.cards.map(c => ({ ...c }));
    this.deckNameInput.value = deck.id.startsWith('custom_') ? deck.name : `${deck.character.name} Custom`;
    this.renderAll();
  }

  open() {
    this._refreshTemplates(this.workingDeckId);
    this.renderAll();
    this.modal.classList.remove('hidden');
  }

  close() {
    this.modal.classList.add('hidden');
  }

  _countInDeck(cardName) {
    return this.workingCards.filter(c => c.name === cardName).length;
  }

  addCard(card) {
    if (card.type === 'Character') {
      this.workingCharacter = { ...card };
      this.renderRoster();
      return;
    }
    if (this._countInDeck(card.name) >= 4) {
      this.showToast(`Max 4 copies of ${card.name} allowed.`, 'error');
      return;
    }
    this.workingCards.push({ ...card });
    this.renderAll();
  }

  removeCardByName(cardName) {
    const idx = this.workingCards.findIndex(c => c.name === cardName);
    if (idx >= 0) {
      this.workingCards.splice(idx, 1);
      this.renderAll();
    }
  }

  renderAll() {
    this.renderLibrary();
    this.renderRoster();
  }

  renderLibrary() {
    const q = this.searchInput.value.trim().toLowerCase();
    const type = this.typeFilter.value;
    const sym = this.symbolFilter.value;

    const filtered = CARD_LIBRARY.filter(c => {
      if (type && c.type !== type) return false;
      if (sym && !(c.symbols || []).includes(sym)) return false;
      if (q) {
        const hay = `${c.name} ${c.type} ${(c.keywords || []).join(' ')} ${(c.abilities || []).join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    this.cardGrid.innerHTML = '';
    for (const card of filtered) {
      const count = this._countInDeck(card.name);
      const item = document.createElement('div');
      item.className = 'db-lib-item';
      const stats =
        card.type === 'Character'
          ? `HP ${card.vitality} · Hand ${card.handSize}`
          : card.type === 'Attack'
            ? `Diff ${card.difficulty} · Ctrl ${card.control} · ${card.attack?.speed} ${(card.attack?.zone || '').toUpperCase()}/${card.attack?.damage}`
            : `Diff ${card.difficulty} · Ctrl ${card.control}${card.block ? ` · Blk +${card.block.modifier} ${card.block.zone}` : ''}`;

      item.innerHTML = `
        <div>
          <h5>${card.name}</h5>
          <div class="db-lib-meta">${card.type} · ${(card.symbols || []).join(', ')}</div>
          <div class="db-lib-meta">${stats}</div>
        </div>
        <div class="db-lib-actions">
          <span class="db-lib-meta">${card.type === 'Character' ? (this.workingCharacter.name === card.name ? 'Active' : '') : `In deck: ${count}/4`}</span>
          <button class="btn btn-sm btn-primary">${card.type === 'Character' ? 'Set Leader' : '+ Add'}</button>
        </div>
      `;

      item.addEventListener('mouseenter', () => this.onInspectCard && this.onInspectCard(card));
      item.querySelector('button').addEventListener('click', () => this.addCard(card));
      this.cardGrid.appendChild(item);
    }
  }

  renderRoster() {
    const c = this.workingCharacter;
    this.charBox.innerHTML = `
      <strong>Leader: ${c.name}</strong>
      <div class="db-lib-meta">Vitality: ${c.vitality} · Hand Size: ${c.handSize} · Symbols: ${(c.symbols || []).join(', ')}</div>
    `;

    const countsByType = { Foundation: 0, Attack: 0, Action: 0, Asset: 0 };
    let totalCtrl = 0;
    this.workingCards.forEach(card => {
      countsByType[card.type] = (countsByType[card.type] || 0) + 1;
      totalCtrl += card.control || 0;
    });
    const avgCtrl = this.workingCards.length ? (totalCtrl / this.workingCards.length).toFixed(2) : '0.00';

    this.statsBox.innerHTML = `
      <span><b>Total:</b> ${this.workingCards.length}</span>
      <span><b>Fnd:</b> ${countsByType.Foundation}</span>
      <span><b>Atk:</b> ${countsByType.Attack}</span>
      <span><b>Act:</b> ${countsByType.Action}</span>
      <span><b>Ast:</b> ${countsByType.Asset}</span>
      <span><b>Avg Ctrl:</b> ${avgCtrl}</span>
    `;

    const val = validateDeck(this.workingCharacter, this.workingCards);
    this.validationBox.innerHTML = [
      ...val.errors.map(e => `<div class="err">✖ ${e}</div>`),
      ...val.warnings.map(w => `<div class="warn">⚠ ${w}</div>`),
      val.valid ? '<div class="ok">✔ Deck is tournament-legal (ready to play!)</div>' : ''
    ].join('');

    // Group cards by name
    const grouped = new Map();
    for (const card of this.workingCards) {
      if (!grouped.has(card.name)) grouped.set(card.name, { card, count: 0 });
      grouped.get(card.name).count++;
    }

    const sorted = Array.from(grouped.values()).sort((a, b) => {
      if (a.card.type !== b.card.type) return a.card.type.localeCompare(b.card.type);
      return a.card.name.localeCompare(b.card.name);
    });

    this.deckListBox.innerHTML = '';
    for (const { card, count } of sorted) {
      const row = document.createElement('div');
      row.className = 'db-deck-row';
      row.innerHTML = `
        <span><b>${count}x</b> ${card.name} <small style="color:#94a3b8">(${card.type})</small></span>
        <div>
          <button class="btn btn-sm btn-ghost btn-minus">−</button>
          <button class="btn btn-sm btn-ghost btn-plus">+</button>
        </div>
      `;
      row.addEventListener('mouseenter', () => this.onInspectCard && this.onInspectCard(card));
      row.querySelector('.btn-minus').addEventListener('click', () => this.removeCardByName(card.name));
      row.querySelector('.btn-plus').addEventListener('click', () => this.addCard(card));
      this.deckListBox.appendChild(row);
    }
  }
}
