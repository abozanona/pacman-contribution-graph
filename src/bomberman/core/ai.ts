import { BombermanStore, PlayerModel, Position } from '../types';
import { chooseDuelAction, DUEL_DISTANCE, DuelWeights } from '../ai/duel';
import { duelWeights } from '../ai/weights';
import { Bomb } from '../entities/bomb';
import { cellIndex, getAdjacentPositions, isContributionCell, manhattan, samePosition } from './board';
import { AI_SCORE, BOMB_FUSE_FRAMES, ITEM_DROP_CHANCE_BY_LEVEL, MAX_FRAMES } from './constants';
import { copyBomb, forecastHazards } from './hazards';
import { GameState } from './state';
import {
	costsToTarget,
	escapeAfterPlanting,
	findEscapeStep,
	findRoutes,
	getPreviousPlayerPosition,
	Route,
	sortPathOptions
} from './pathfinding';

type Action = { step: Position | null; plant?: boolean };

const blocksBesidePath = (store: BombermanStore, path: Route) => {
	const blocks = new Set<number>();
	for (let route: Route | null = path; route; route = route.previous) {
		for (const neighbor of getAdjacentPositions(route.position)) {
			if (isContributionCell(store, neighbor)) blocks.add(cellIndex(neighbor));
		}
	}
	return blocks;
};

export class AiController {
	// Only offline matches pass null for the rule-based opponent.
	constructor(
		private readonly store: BombermanStore,
		readonly player: PlayerModel,
		private readonly weights: DuelWeights | null = duelWeights
	) {}

	shouldPlaceBomb() {
		return Boolean(this.plan().plant);
	}

	movePlayer(allowPlant = false) {
		const { step, plant } = this.plan(allowPlant);
		if (plant) this.player.placeBomb(this.store);
		if (!step) return;
		const direction = getAdjacentPositions(this.player).find((next) => samePosition(next, step))?.direction;
		if (!direction) return;
		const bomb = Bomb.findAt(this.store, step);
		if (!bomb || this.player.kickBomb(this.store, bomb, direction)) this.player.moveTo(step, direction);
	}

	private plan(allowPlant = true): Action {
		const { store, player, weights } = this;
		const state = GameState.from(store);
		const opponent = state.aliveOpponentOf(player.id);
		if (opponent && player.canKickBombs && store.bombs.length) {
			const kick = this.findKick(opponent);
			if (kick) return { step: kick };
		}
		const danger = forecastHazards(store);
		const distance = opponent ? manhattan(player, opponent) : 0;
		if (weights && opponent && distance <= DUEL_DISTANCE) {
			return chooseDuelAction(store, player, opponent, danger, allowPlant, weights);
		}
		const hasBomb = player.canPlaceBomb(store);
		const canPlant = allowPlant && hasBomb;
		// With less than one fuse per remaining square, prioritize opening a path over collecting items.
		const urgent = weights !== null && distance * BOMB_FUSE_FRAMES > MAX_FRAMES - store.frameCount;
		if (canPlant && opponent) {
			const bomb = player.previewBomb;
			// One follow-up bomb clears a path without forcing repeated retreats.
			const chain =
				urgent &&
				danger[cellIndex(player)] > 1 &&
				state.activeBombsOwnedBy(player.id).length === 1 &&
				bomb.wouldHitContribution(store);
			if ((chain || bomb.wouldHitOpponent(store)) && !bomb.wouldHitVisibleItem(store)) {
				const step = escapeAfterPlanting(store, player, player);
				if (step) return { step, plant: true };
			}
		}

		if (danger[cellIndex(player)]) return { step: findEscapeStep(store, player, danger) };
		if (!opponent) return { step: null };

		const { routes, direct } = findRoutes(store, player, opponent, danger);
		const visible = new Set<number>();
		const useful = new Set<number>();
		for (const item of store.items) {
			if (!item.visible) continue;
			visible.add(cellIndex(item));
			if (!player.canKickBombs || item.type !== 'bomb-kick') useful.add(cellIndex(item));
		}
		if (useful.size) {
			const item = routes.find(({ position }) => useful.has(cellIndex(position)));
			if (item && (!urgent || item.distance <= DUEL_DISTANCE) && (!direct || item.distance < direct.distance))
				return { step: item.firstStep };
		}

		if (direct && direct.distance <= 1) {
			// Don't pile up or wait in a dead end if a bomb here would trap us.
			const alternate = routes.find(({ distance, position }) => distance === 1 && !samePosition(position, opponent));
			return { step: alternate?.firstStep ?? null };
		}

		if (hasBomb) {
			const spot = this.findBombSpot(routes, opponent, direct, visible, danger, urgent);
			if (spot?.route.firstStep) return { step: spot.route.firstStep };
			if (spot) return canPlant ? { plant: true, step: spot.escape } : { step: null };
		}

		// When the opponent is in a blast lane, approach the closest safe square instead.
		const chase =
			direct ??
			routes.reduce((best, route) => (manhattan(route.position, opponent) < manhattan(best.position, opponent) ? route : best));
		return { step: chase.firstStep };
	}

	private findBombSpot(
		routes: Route[],
		opponent: PlayerModel,
		direct: Route | undefined,
		visible: Set<number>,
		danger: Int16Array,
		urgent: boolean
	) {
		const { store, player } = this;
		if (direct && direct.distance <= player.blastRange + 1) return null;
		const besidePath = direct && blocksBesidePath(store, direct);
		if (besidePath?.size === 0) return null;
		const costs = direct ? null : costsToTarget(store, opponent);
		if (costs && costs[cellIndex(player)] === manhattan(player, opponent)) return null;
		const previous = getPreviousPlayerPosition(store, player.id);
		const candidates: { route: Route; score: number }[] = [];

		for (const route of routes) {
			const { position, firstStep, distance } = route;
			// Even a completely clear route through this site cannot beat the current path.
			if (costs && distance + manhattan(position, opponent) >= costs[cellIndex(player)]) continue;
			if (direct && distance >= direct.distance) break;
			const blast = Bomb.getBlastCells(store, position, player.blastRange);
			if (visible.size && blast.some((cell) => visible.has(cellIndex(cell)))) continue;
			const blocks = blast.filter((cell) => !danger[cellIndex(cell)] && isContributionCell(store, cell));
			if (!blocks.length) continue;

			let score = distance * AI_SCORE.ORIGIN_DISTANCE_WEIGHT - blocks.length * AI_SCORE.CONTRIBUTION_COUNT_REWARD;
			if (costs) {
				// Compare complete trips via the newly cleared cells, including the walk to the bomb site.
				const onward = Math.min(...blocks.map((block) => manhattan(position, block) + costs[cellIndex(block)]));
				if (distance + onward >= costs[cellIndex(player)]) continue;
				if (urgent) {
					score = distance + onward;
				} else {
					score += onward + manhattan(position, opponent) * AI_SCORE.OPPONENT_DISTANCE_WEIGHT;
					if (previous && firstStep && samePosition(firstStep, previous)) score += AI_SCORE.BACKTRACK_PENALTY;
				}
			} else {
				if (!blocks.some((block) => besidePath?.has(cellIndex(block)))) continue;
				for (const block of blocks) {
					score -= ITEM_DROP_CHANCE_BY_LEVEL[store.grid[block.x][block.y].level] * AI_SCORE.ITEM_DROP_CHANCE_REWARD;
				}
				score += Math.min(...blocks.map((block) => manhattan(block, opponent))) * AI_SCORE.OPPONENT_DISTANCE_WEIGHT;
			}
			candidates.push({ route, score });
		}

		// Escape previews are only necessary for contenders, in preference order.
		candidates.sort((a, b) => a.score - b.score || cellIndex(a.route.position) - cellIndex(b.route.position));
		for (const { route } of candidates) {
			const escape = escapeAfterPlanting(store, player, route.position);
			if (escape) return { route, escape };
		}
		return null;
	}

	private findKick(opponent: PlayerModel) {
		const { store, player } = this;
		const options = sortPathOptions(getAdjacentPositions(player), {
			attackSide: player.attackSide,
			origin: player,
			routePreference: player.routePreference,
			target: opponent
		});
		for (const next of options) {
			const bomb = Bomb.findAt(store, next);
			if (!bomb || samePosition(next, opponent) || manhattan(next, opponent) >= manhattan(player, opponent)) continue;
			const kicked = copyBomb(bomb);
			if (!kicked.kick(store, next.direction)) continue;
			const danger = forecastHazards(
				store,
				store.bombs.map((other) => (other === bomb ? kicked : other))
			);
			if (!danger[cellIndex(next)]) return next;
		}
		return null;
	}
}
