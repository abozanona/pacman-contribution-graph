import { AttackSide, BombermanStore, PlayerModel, Position, RoutePreference } from '../types';
import { PATH_BLAST_COST } from './constants';
import { Bomb } from '../entities/bomb';
import { CELL_COUNT, cellIndex, getAdjacentPositions, isContributionCell, isEmptyCell, manhattan, samePosition } from './board';
import { forecastHazards } from './hazards';
import { GameState } from './state';

export type Route = {
	position: Position;
	firstStep: Position | null;
	distance: number;
	previous: Route | null;
};

export type PathOptions = {
	avoidFirstStep?: Position | null;
	attackSide?: AttackSide;
	origin?: Position;
	routePreference?: RoutePreference;
	target?: Position;
};

export const getPreviousPlayerPosition = (store: BombermanStore, playerId: PlayerModel['id']): Position | null => {
	const previousFrame = store.gameHistory[store.gameHistory.length - 2];
	const previousPlayer = previousFrame?.players.find((candidate) => candidate.id === playerId);
	return previousPlayer ? { x: previousPlayer.x, y: previousPlayer.y } : null;
};

export const sortPathOptions = <T extends Position>(positions: readonly T[], options: PathOptions): T[] =>
	[...positions].sort((a, b) => {
		const aBacktracks = options.avoidFirstStep && samePosition(a, options.avoidFirstStep) ? 1 : 0;
		const bBacktracks = options.avoidFirstStep && samePosition(b, options.avoidFirstStep) ? 1 : 0;
		if (aBacktracks !== bBacktracks) return aBacktracks - bBacktracks;
		if (options.target) {
			const distanceDiff = manhattan(a, options.target) - manhattan(b, options.target);
			if (distanceDiff !== 0) return distanceDiff;

			const axisDiff = routeAxisRank(a, options) - routeAxisRank(b, options);
			if (axisDiff !== 0) return axisDiff;

			const sideDiff = attackSideRank(a, options) - attackSideRank(b, options);
			if (sideDiff !== 0) return sideDiff;
		}
		return 0;
	});

const routeAxisRank = (position: Position, options: PathOptions) => {
	if (!options.origin || !options.routePreference) return 0;

	const axis = position.x !== options.origin.x ? 'horizontal-first' : 'vertical-first';
	return axis === options.routePreference ? 0 : 1;
};

const attackSideRank = (position: Position, options: PathOptions) => {
	if (!options.attackSide || !options.target) return 0;

	if (options.attackSide === 'left') return position.x <= options.target.x ? 0 : 1;
	return position.x >= options.target.x ? 0 : 1;
};

// One breadth-first search supplies the nearest items, the chase path and possible bomb sites.
// Only the first step needs a tie-breaker, since the player plans again after each move.
export const findRoutes = (store: BombermanStore, player: PlayerModel, target: Position, danger: Int16Array) => {
	const visited = new Uint8Array(CELL_COUNT);
	visited[cellIndex(player)] = 1;
	const routes: Route[] = [{ position: player, firstStep: null, distance: 0, previous: null }];
	const firstSteps = sortPathOptions(getAdjacentPositions(player), {
		origin: player,
		avoidFirstStep: getPreviousPlayerPosition(store, player.id),
		attackSide: player.attackSide,
		routePreference: player.routePreference,
		target: player.routePreference || player.attackSide ? target : undefined
	});

	for (let head = 0; head < routes.length; head++) {
		const current = routes[head];
		for (const next of head === 0 ? firstSteps : getAdjacentPositions(current.position)) {
			const index = cellIndex(next);
			if (visited[index] || danger[index] || !isEmptyCell(store, next)) continue;
			visited[index] = 1;
			routes.push({ position: next, distance: current.distance + 1, firstStep: current.firstStep ?? next, previous: current });
		}
		// All nearer items and bomb sites are known by the time we reach the opponent.
		if (samePosition(current.position, target)) return { routes, direct: current };
	}
	return { routes, direct: undefined };
};

// Reverse Dijkstra. Entering a block costs PATH_BLAST_COST, walking costs 1. Each result
// excludes the cost of entering that cell, so a newly opened block only costs the walk to it.
export const costsToTarget = (store: BombermanStore, target: Position) => {
	const costs = new Float64Array(CELL_COUNT).fill(Infinity);
	costs[cellIndex(target)] = 0;
	const buckets: Position[][] = [[target]];
	for (let cost = 0; cost < buckets.length; cost++) {
		if (!buckets[cost]) continue;
		for (const current of buckets[cost]) {
			if (costs[cellIndex(current)] !== cost) continue;
			const nextCost = cost + (isContributionCell(store, current) ? PATH_BLAST_COST : 1);
			for (const neighbor of getAdjacentPositions(current)) {
				const index = cellIndex(neighbor);
				if (costs[index] <= nextCost) continue;
				costs[index] = nextCost;
				(buckets[nextCost] ??= []).push(neighbor);
			}
		}
	}
	return costs;
};

export const findEscapeStep = (
	store: BombermanStore,
	player: PlayerModel,
	danger: Int16Array,
	start: Position = player
): Position | null => {
	const opponent = GameState.from(store).aliveOpponentOf(player.id);
	let fallback: Position | null = null;
	const visited = new Uint8Array(CELL_COUNT);
	visited[cellIndex(start)] = 1;
	const queue = [{ position: start, firstStep: start, distance: 0 }];

	for (let head = 0; head < queue.length; head++) {
		const current = queue[head];
		const distance = current.distance + 1;
		const neighbors = getAdjacentPositions(current.position);
		// Prefer a separate escape lane, but keep the occupied square as a last resort.
		const steps = head === 0 && opponent ? sortPathOptions(neighbors, { avoidFirstStep: opponent }) : neighbors;
		for (const next of steps) {
			const index = cellIndex(next);
			if (visited[index] || !isEmptyCell(store, next)) continue;
			visited[index] = 1;
			const firstStep = head === 0 ? next : current.firstStep;
			// Bombs tick before the next move. A threatened cell is only usable in transit.
			if (!danger[index]) {
				if (!opponent || (!samePosition(firstStep, opponent) && !samePosition(next, opponent))) return firstStep;
				fallback ??= firstStep;
			}
			if (danger[index] > distance) queue.push({ position: next, firstStep, distance });
		}
	}
	return fallback;
};

export const escapeAfterPlanting = (store: BombermanStore, player: PlayerModel, position: Position) => {
	if (!isEmptyCell(store, position) || Bomb.findAt(store, position)) return null;
	const bomb = new Bomb(-1, player.id, position.x, position.y, player.blastRange);
	return findEscapeStep(store, player, forecastHazards(store, [...store.bombs, bomb]), position);
};
