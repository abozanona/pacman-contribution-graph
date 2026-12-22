# Bomberman training

Offline [training](train.ts) tunes seven [weights](weights.ts) to reward quick wins and discourage self-hits and backtracking.

```mermaid
sequenceDiagram
    Game->>Controller: Request a move
    alt Close combat
        Controller->>Model: Board and hazards
        Model-->>Controller: Next step and whether to plant
    else Other situations
        Controller->>Controller: Choose a move using rules
    end
    Controller->>Game: Apply the move
```

Run from the repository root to train and print the weights.

```sh
pnpm exec tsc -p src/bomberman/ai
node node_modules/.cache/training/bomberman/ai/train.js
```

Optional flags for `train.js`

- `--write` saves the new weights to `weights.ts`.
- `--evaluate 2` compares the saved model with the rule-based bot using two seeds per scenario.
