import { writeFileSync } from 'node:fs';
import type { Scenario } from '../../shared/types';
import { MAX_FRAMES } from '../core/constants';
import type { BombermanStore, PlayerId } from '../types';
import type { DuelWeights } from './duel';
import { evaluate, movement, outcome, play, seededRandom, selfHits } from './matches';
import { duelWeights } from './weights';

const ROUNDS = 8;
const CANDIDATES = 12;
const TOP_CANDIDATES = 3;

function train() {
	const random = seededRandom(42);
	const mean: DuelWeights = { approach: 4, move: -2, reverse: -3, item: 3, exits: 0, plant: -3, attack: 4 };
	const keys = Object.keys(mean) as (keyof DuelWeights)[];
	const history: DuelWeights[] = [];

	for (let round = 1; round <= ROUNDS; round++) {
		// Every candidate faces the rule-based bot and, from round two, one earlier model.
		const previous = history[Math.floor(random() * history.length)];
		const rivals = previous ? [null, previous] : [null];
		const mutation = 5 * 0.85 ** (round - 1);
		const candidates = Array.from({ length: CANDIDATES }, () => {
			const weights = { ...mean };
			for (const key of keys) weights[key] += (random() - 0.5) * mutation;
			return { weights, score: scoreCandidate(weights, rivals, round) };
		});

		const best = candidates.sort((a, b) => b.score - a.score).slice(0, TOP_CANDIDATES);
		for (const key of keys) mean[key] = best.reduce((sum, bot) => sum + bot.weights[key], 0) / best.length;
		history.push({ ...mean });
		console.log(`Round ${round}  best mean reward ${best[0].score.toFixed(1)}`);
	}
	for (const key of keys) mean[key] = Number(mean[key].toFixed(3));
	return mean;
}

function scoreCandidate(candidate: DuelWeights, rivals: (DuelWeights | null)[], round: number) {
	const scenarios: Scenario[] = ['random', 'checkerboard', round % 2 ? 'streaks' : 'empty'];
	let score = 0;
	for (const [index, scenario] of scenarios.entries()) {
		const seed = 10_000 * round + index;
		score += reward(play(scenario, seed, { 1: candidate, 2: candidate }), 'both');

		// Each pair of swapped games counts as much as one self-play game.
		for (const rival of rivals) {
			const left = play(scenario, seed, { 1: candidate, 2: rival });
			const right = play(scenario, seed, { 1: rival, 2: candidate });
			score += (reward(left, 1) + reward(right, 2)) / 2;
		}
	}
	return score / (scenarios.length * (1 + rivals.length));
}

export function reward(game: BombermanStore, candidate: PlayerId | 'both') {
	if (selfHits(game).some((id) => candidate === 'both' || candidate === id)) return -400;
	const result = outcome(game);
	if (result === 'bothDead' || (typeof result === 'number' && candidate !== 'both' && result !== candidate)) return -100;

	// A reversal costs three ordinary steps. Even at 30 points, a timeout still beats a loss.
	const { moves, reversals } = movement(game, candidate);
	const playerFrames = Math.max(1, game.frameCount) * (candidate === 'both' ? 2 : 1);
	const motionCost = (10 * (moves + 2 * reversals)) / playerFrames;
	const score = result === 'timeouts' ? -60 : 300 + 50 * (1 - game.frameCount / MAX_FRAMES);
	return score - motionCost;
}

function report(weights: DuelWeights, samples: number) {
	const { games, strength, pacing } = evaluate(weights, samples);
	console.log(`Head-to-head strength (${2 * games} games with sides swapped)`);
	console.table([strength]);
	console.log(`Self-play pacing (${games} games per mode)`);
	console.table(pacing);
}

if (require.main === module) {
	const [command, count, extra] = process.argv.slice(2);
	if (command === '--evaluate') {
		const samples = Number(count ?? 10);
		if (!Number.isSafeInteger(samples) || samples < 1 || extra !== undefined)
			throw new Error('Expected --evaluate [positive seed count]');
		report(duelWeights, samples);
	} else {
		if (command !== undefined && (command !== '--write' || count !== undefined))
			throw new Error('Expected --write or --evaluate [seed count]');
		const weights = train();
		report(weights, 2);
		const values = Object.entries(weights).map(([key, value]) => `\t${key}: ${value}`);
		const model = `export const duelWeights = {\n${values.join(',\n')}\n};\n`;
		console.log(model);
		if (command === '--write') writeFileSync('src/bomberman/ai/weights.ts', model);
	}
}
