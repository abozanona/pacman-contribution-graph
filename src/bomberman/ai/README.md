# Bomberman training

Both players use the seven saved [weights](weights.ts) in every rendered game. Training runs offline in Node.js. The rule-based bot serves as a fixed opponent for training and evaluation.

## Where the model fits

The [controller](../core/ai.ts) plans each move. A safe bomb kick takes priority. Otherwise, the controller calls the [duel model](duel.ts) when the opponent is within four grid steps.

```mermaid
sequenceDiagram
    participant Game as Game engine
    participant Bot as Controller
    participant Model as Duel model

    Game->>Bot: Request the next move
    alt Close combat
        Bot->>Model: Current board and hazards
        Model-->>Bot: Where to step and whether to plant
    else Other situations
        Bot->>Bot: Choose a move using rules
    end
    Bot->>Game: Apply the chosen move
```

Both paths return the same kind of action. For example, if the model chooses to plant a bomb and step left, the controller places the bomb and moves the bot left. The [game engine](../core/game.ts) then continues with the updated board.

## Run locally

Run these commands from the repository root with the development dependencies installed. Compile the trainer before the first run and whenever the source or saved weights change.

```sh
pnpm exec tsc -p src/bomberman/ai
node node_modules/.cache/training/bomberman/ai/train.js --evaluate 2
```

Choose one of the following commands to train. Each run starts from the same initial weights and random seed.

```sh
# Train, evaluate and print the weights
node node_modules/.cache/training/bomberman/ai/train.js

# Train, evaluate and replace weights.ts
node node_modules/.cache/training/bomberman/ai/train.js --write
```

After saving new weights, rebuild the package and demo. The [training tests](../tests/training.test.ts) cover scoring and reproducibility. The [duel tests](../tests/duel.test.ts) cover movement, attacks and escapes.

```sh
pnpm exec jest src/bomberman/tests --runInBand
pnpm build
pnpm exec webpack --config webpack.dev.js --no-watch
```

## Read the evaluation

`--evaluate` takes the number of seeds per scenario and leaves the saved weights unchanged. Use `--evaluate 50` for 1,200 games across the six built-in scenarios. Each seed produces the same board, items and starting preferences for four games in [matches.ts](matches.ts).

- **Head-to-head strength** compares the model with the rule-based bot, swapping starting sides.
- **Self-play pacing** compares two trained bots with two rule-based bots. Check winners, timeouts and deaths from the player's own bombs alongside the animation metrics. Bombs are counted per game per 100 frames. Moves and immediate returns (A → B → A) are counted per player per 100 frames. Only changes between frame snapshots count, even with speed upgrades.

## Follow one training round

1. [`train`](train.ts) creates twelve variations of the seven weights. The variations get smaller over eight rounds.
2. `scoreCandidate` tests each variation on the same Random, Checkerboard and alternating Streaks or Empty boards. Self-play counts once. Each rival also counts once, averaging both starting sides. Rivals include the rule-based bot and, from round two, one earlier model.
3. `reward` gives 300 points for a win plus up to 50 for time remaining. A timeout costs 60. For wins and timeouts, subtract `10 × (moves + 2 × reversals) / frames` per player, averaging both in self-play. An immediate return costs three ordinary moves. A loss or double knockout costs 100. A self-hit costs 400 and overrides the result.
4. `train` averages the top three candidates for the next round.

## How the bots play

Within four grid steps, [duel.ts](duel.ts) uses the weights to score movement, distance to the opponent, backtracking, items, open exits, planting and attack opportunities. A bot can plant only if the pathfinder finds an escape with the proposed bomb in the hazard forecast. It takes the first escape step immediately.

At longer distances, [the controller](../core/ai.ts) plans routes. When less than one bomb fuse per grid step remains, bots limit item detours to four steps and prioritize short routes through blocks. They can add one follow-up bomb to clear blocks in a chain reaction. This limits repeated retreats on dense boards.
