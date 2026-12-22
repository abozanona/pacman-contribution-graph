import type { BombermanStore, PlayerModel, Position } from '../types';
import { cellIndex, getAdjacentPositions, isEmptyCell, manhattan, samePosition } from '../core/board';
import { escapeAfterPlanting, findEscapeStep, getPreviousPlayerPosition } from '../core/pathfinding';
import { Item } from '../entities/item';
import type { duelWeights } from './weights';

export type DuelWeights = typeof duelWeights;
export const DUEL_DISTANCE = 4;

// Gumbel-max samples a softmax policy without building a probability table.
const noise = () => -Math.log(-Math.log(Math.max(Number.MIN_VALUE, Math.random())));

export function chooseDuelAction(
	store: BombermanStore,
	player: PlayerModel,
	opponent: PlayerModel,
	danger: Int16Array,
	allowPlant: boolean,
	weights: DuelWeights
) {
	// Planting and taking the first step of the checked escape route are one action.
	if (allowPlant && player.canPlaceBomb(store)) {
		const bomb = player.previewBomb;
		const score = weights.plant + (bomb.wouldHitOpponent(store) ? weights.attack : 0);
		if (score + noise() > noise() && !bomb.wouldHitVisibleItem(store)) {
			const step = escapeAfterPlanting(store, player, player);
			if (step && !samePosition(step, opponent)) return { step, plant: true };
		}
	}
	if (danger[cellIndex(player)]) return { step: findEscapeStep(store, player, danger), plant: false };

	const open = (cell: Position) => isEmptyCell(store, cell) && !samePosition(cell, opponent);
	const safe = (cell: Position) => !danger[cellIndex(cell)] && open(cell);
	const previous = getPreviousPlayerPosition(store, player.id);
	let step: Position | null = null;
	let best = -Infinity;
	for (const next of [player, ...getAdjacentPositions(player)]) {
		if (next !== player && !open(next)) continue;
		// Only cross an enemy's blast lane with enough time to step back to this safe square.
		const blast = danger[cellIndex(next)];
		if (blast && (blast <= 1 || player.isInOwnFutureBlast(store, next))) continue;
		let score = noise() - weights.approach * manhattan(next, opponent);
		if (next !== player) score += weights.move;
		if (next !== player && previous && samePosition(next, previous)) score += weights.reverse;
		if (Item.hasVisibleAt(store, next)) score += weights.item;
		score += weights.exits * getAdjacentPositions(next).filter(safe).length;
		if (score > best) {
			best = score;
			step = next === player ? null : next;
		}
	}
	return { step, plant: false };
}
