# UVS Battlefield

A local digital UniVersus (UVS / UFS) card game with an MTG Arena-style interface, rules-enforced combat & ability engine, Solo AI practice opponent, Local Hotseat (with hand-hide privacy curtain), LAN Wi-Fi multiplayer, and a built-in Deckbuilder.

## Quick Start

Requires **Node.js 18+** (zero external npm packages needed).

```bash
npm start
```

Open the printed URL in your browser:
- **Solo vs. AI** or **Local Hotseat (2P)**: Open `http://localhost:8080`
- **LAN Multiplayer (Wi-Fi)**: Share the printed `http://192.168.x.x:8080` address with your friend on the same network, click **Create Room**, and share the 4-letter Room Code!

## Run Tests

```bash
npm test
```

## Features
- **4 Pre-Built 50+ Card Decks:** Jason's original 56-card **·Talim· (Wind Dancer)** deck plus **Kaelen (Iron Vanguard)**, **Vex (Crimson Tempest)**, and **Sora (Astral Tactician)**.
- **Full UVS Rules Engine:** Mulligans, Turn 1 Start Phase skip, Ready/Review/Draw steps, Progressive Difficulty & Control Checks, Foundation committing & forced turn ends, Attack/Enhance/Block/Damage sequence, case-insensitive High/Mid/Low full & partial blocking, `Throw`, `Stun`, `Breaker`, `Powerful`, `EX`, `Terrain`, Response windows, End-of-Turn Momentum choice, Deck Cycling, and Win Condition detection.
- **Deckbuilder & JSON Importer:** Search/filter cards, build & validate 50+ card decks, save custom decks locally, or import/export deck JSON files.
