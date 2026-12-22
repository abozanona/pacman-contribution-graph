import { Bomb } from '../entities/bomb';
import { Explosion } from '../entities/explosion';
import { BombModel, BombermanStore, Position } from '../types';
import { CELL_COUNT, cellIndex, manhattan } from './board';

export const updateExplosions = (store: BombermanStore) => {
	store.activeExplosions = store.activeExplosions.filter((explosion) => explosion.tick() > 0);
};

export const advanceHazards = (store: BombermanStore) => {
	updateExplosions(store);
	for (const bomb of store.bombs) bomb.tick(store);
	for (const bomb of store.bombs) {
		if (!bomb.exploded && bomb.timer <= 0) bomb.explode(store);
	}
	store.bombs = store.bombs.filter((bomb) => !bomb.exploded);
};

export const copyBomb = (bomb: BombModel) =>
	new Bomb(bomb.id, bomb.ownerId, bomb.x, bomb.y, bomb.blastRange, bomb.timer, bomb.exploded, bomb.kickDirection, bomb.kickMoveCooldown);

// -1 blocks movement now, 0 stays safe, positive values are ticks until the first blast.
export const forecastHazards = (store: BombermanStore, bombs = store.bombs) => {
	const danger = new Int16Array(CELL_COUNT);
	const markBlast = (cells: Position[], tick: number) => {
		for (const cell of cells) {
			const index = cellIndex(cell);
			if (!danger[index]) danger[index] = tick;
		}
	};

	for (const explosion of store.activeExplosions) markBlast(explosion.affectedCells, -1);
	const active = bombs.filter((bomb) => !bomb.exploded);
	for (const bomb of active) danger[cellIndex(bomb)] = -1;
	// Separated stationary blasts cannot trigger one another or open a shared wall.
	const independent = active.every(
		(bomb, i) =>
			!bomb.kickDirection && active.every((other, j) => j <= i || manhattan(bomb, other) > bomb.blastRange + other.blastRange)
	);
	if (independent) {
		for (const bomb of active) markBlast(bomb.getBlastCells(store), Math.max(1, bomb.timer));
		return danger;
	}

	// Run the actual roll, wall removal and chain rules in isolation. Blasts replace grid cells
	// and append events, so no player, item, score callback or history from the real game participates.
	const preview: BombermanStore = {
		...store,
		config: { ...store.config, pointsIncreasedCallback: () => {} },
		grid: store.grid.map((column) => column.slice()),
		bombs: active.map(copyBomb),
		activeExplosions: store.activeExplosions.map(
			(e) => new Explosion(e.bombId, e.ownerId, e.x, e.y, e.blastRange, e.affectedCells, e.remainingFrames, [])
		),
		players: [],
		items: [],
		gameHistory: [],
		cellEvents: [],
		explosionEvents: []
	};
	for (let tick = 1; preview.bombs.length; tick++) {
		advanceHazards(preview);
		for (const explosion of preview.explosionEvents) markBlast(explosion.affectedCells, tick);
		preview.explosionEvents.length = 0;
	}
	return danger;
};
