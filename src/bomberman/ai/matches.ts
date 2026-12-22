import { generateScenarioContributions } from '../../shared/providers/scenarios';
import { SCENARIOS, Scenario } from '../../shared/types';
import { samePosition } from '../core/board';
import { GameEngine, Lineup } from '../core/game';
import { createStore } from '../core/store';
import type { BombermanStore, PlayerId } from '../types';
import type { DuelWeights } from './duel';

export function seededRandom(seed: number) {
	return () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
}

// Reset the random sequence for both board generation and the synchronous simulation.
export function play(scenario: Scenario, seed: number, lineup: Lineup) {
	const original = Math.random;
	try {
		Math.random = seededRandom(seed);
		const store = createStore({ platform: 'scenario' });
		store.contributions = generateScenarioContributions(scenario).contributions;
		new GameEngine(store).simulate(lineup);
		return store;
	} finally {
		Math.random = original;
	}
}

export function outcome({ players }: BombermanStore) {
	const survivors = players.filter((player) => player.alive);
	if (!survivors.length) return 'bothDead';
	if (survivors.length === 2) return 'timeouts';
	return survivors[0].id;
}

export function selfHits(game: BombermanStore) {
	return game.explosionEvents.filter((event) => event.hitPlayerIds.includes(event.ownerId)).map((event) => event.ownerId);
}

// The SVG sees one position per player per frame, even after a speed boost.
export function movement({ gameHistory, players }: BombermanStore, candidate: PlayerId | 'both') {
	let moves = 0;
	let reversals = 0;
	for (const [index, player] of players.entries()) {
		if (candidate !== 'both' && candidate !== player.id) continue;
		for (let i = 1; i < gameHistory.length; i++) {
			const current = gameHistory[i].players[index];
			if (samePosition(current, gameHistory[i - 1].players[index])) continue;
			moves++;
			if (i >= 2 && samePosition(current, gameHistory[i - 2].players[index])) reversals++;
		}
	}
	return { moves, reversals };
}

const emptyStats = { winners: 0, bothDead: 0, timeouts: 0, selfHits: 0, frames: 0, bombs: 0, moves: 0, reversals: 0 };

function recordPacing(stats: typeof emptyStats, game: BombermanStore) {
	const result = outcome(game);
	stats[typeof result === 'number' ? 'winners' : result]++;
	stats.selfHits += selfHits(game).length;
	stats.frames += game.frameCount;
	stats.bombs += game.nextBombId;
	const { moves, reversals } = movement(game, 'both');
	stats.moves += moves;
	stats.reversals += reversals;
}

export function evaluate(weights: DuelWeights, samples: number) {
	const baseline: Lineup = { 1: null, 2: null };
	const selfPlay: Lineup = { 1: weights, 2: weights };
	const strength = { rulesWins: 0, trainedWins: 0, bothDead: 0, timeouts: 0, rulesSelfHits: 0, trainedSelfHits: 0 };
	const rules = { ...emptyStats };
	const trained = { ...emptyStats };
	const games = SCENARIOS.length * samples;
	// Cycle through every scenario using seeds separate from training.
	for (let i = 0; i < games; i++) {
		const scenario = SCENARIOS[i % SCENARIOS.length];
		const seed = 1_000_000 + i * 104_729;
		for (const id of [1, 2] as const) {
			const game = play(scenario, seed, { ...baseline, [id]: weights });
			const result = outcome(game);
			if (typeof result === 'number') strength[result === id ? 'trainedWins' : 'rulesWins']++;
			else strength[result]++;
			for (const hit of selfHits(game)) strength[hit === id ? 'trainedSelfHits' : 'rulesSelfHits']++;
		}
		recordPacing(rules, play(scenario, seed, baseline));
		recordPacing(trained, play(scenario, seed, selfPlay));
	}
	const summary = ({ frames, bombs, moves, reversals, ...outcomes }: typeof rules) => ({
		...outcomes,
		avgFrames: +(frames / games).toFixed(1),
		bombsPer100Frames: +((100 * bombs) / frames).toFixed(1),
		movesPer100Frames: +((100 * moves) / (2 * frames)).toFixed(1),
		reversalsPer100Frames: +((100 * reversals) / (2 * frames)).toFixed(1)
	});
	return { games, strength, pacing: { rules: summary(rules), trained: summary(trained) } };
}
