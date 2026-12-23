import * as duel from '../ai/duel';
import { movement, play, seededRandom } from '../ai/matches';
import { reward } from '../ai/train';
import { duelWeights } from '../ai/weights';
import { MAX_FRAMES } from '../core/constants';
import { GameEngine } from '../core/game';
import { createStore } from '../core/store';
import { Bomb } from '../entities/bomb';
import { createDuelStore } from './duel-store';

afterEach(() => jest.restoreAllMocks());

it('charges the candidate for visible movement, especially immediate reversals', () => {
	const store = createDuelStore();
	const engine = new GameEngine(store);
	const [player] = store.players;
	for (const y of [0, 1, 0, 0]) {
		player.moveTo({ x: 1, y });
		engine.pushSnapshot();
	}
	store.frameCount = 3;
	expect(movement(store, 1)).toEqual({ moves: 2, reversals: 1 });
	expect(movement(store, 2)).toEqual({ moves: 0, reversals: 0 });
	const backtrack = reward(store, 1);
	expect(backtrack).toBeCloseTo(-60 - 40 / 3);
	expect(reward(store, 'both')).toBeCloseTo((backtrack + reward(store, 2)) / 2);
	store.gameHistory[0].players[0].y = 2;
	expect(reward(store, 1)).toBeGreaterThan(backtrack);
	expect(reward(store, 1)).toBeLessThan(reward(store, 2));
	player.kill();
	expect(reward(store, 1)).toBeLessThan(backtrack);
});

it('rewards an early win, never an early loss or an early draw', () => {
	const store = createDuelStore();
	const timeout = reward(store, 'both');
	expect(timeout).toBeLessThan(0);
	store.frameCount = MAX_FRAMES;
	expect(reward(store, 'both')).toBe(timeout);
	new Bomb(0, 2, 0, 0, 1).explode(store);
	const lateWin = reward(store, 2);
	const loss = reward(store, 1);
	expect(lateWin).toBeGreaterThan(-loss);
	expect(loss).toBeLessThan(timeout);
	expect(reward(store, 'both')).toBe(lateWin);
	store.frameCount = MAX_FRAMES / 2;
	expect(reward(store, 2)).toBeGreaterThan(lateWin);
	expect(reward(store, 'both')).toBe(reward(store, 2));
	expect(reward(store, 1)).toBe(loss);
});

it('scores each player separately and penalizes an own bomb more than an enemy hit', () => {
	const store = createDuelStore();
	const draw = reward(store, 1);
	new Bomb(0, 1, 0, 0, 1).explode(store);
	const self = reward(store, 1);
	expect(self).toBeLessThan(draw);
	expect(reward(store, 'both')).toBe(self);
	expect(reward(store, 2)).toBeGreaterThan(draw);

	const hit = createDuelStore();
	new Bomb(0, 2, 0, 0, 1).explode(hit);
	expect(reward(hit, 1)).toBeGreaterThan(self);
	expect(reward(hit, 1)).toBeLessThan(draw);
	expect(reward(hit, 2)).toBeGreaterThan(draw);
});

it('cannot earn a win from a double knockout', () => {
	const store = createDuelStore();
	const draw = reward(store, 'both');
	new Bomb(0, 1, 1, 0, 1).explode(store);
	expect(reward(store, 1)).toBeLessThan(reward(store, 2));
	expect(reward(store, 2)).toBeLessThan(draw);
	expect(reward(store, 'both')).toBeLessThan(draw);
});

it('swaps just the trained player and recreates the same board without leaking the seeded RNG', () => {
	const random = Math.random;
	const action = jest.spyOn(duel, 'chooseDuelAction');
	const left = play('streaks', 1523645, { 1: duelWeights, 2: null });
	expect(new Set(action.mock.calls.map(([, p]) => p.id))).toEqual(new Set([1]));
	action.mockClear();
	const right = play('streaks', 1523645, { 1: null, 2: duelWeights });
	expect(new Set(action.mock.calls.map(([, p]) => p.id))).toEqual(new Set([2]));
	expect(right.initialColors).toEqual(left.initialColors);
	expect(right.gameHistory[0]).toEqual(left.gameHistory[0]);
	expect(Math.random).toBe(random);
});

it('keeps the previous generation fixed when a candidate plays against it', () => {
	const action = jest.spyOn(duel, 'chooseDuelAction');
	const previous = { ...duelWeights, plant: -100 };
	const candidate = { ...duelWeights, plant: 100 };
	play('empty', 42, { 1: candidate, 2: previous });
	const decisions = action.mock.calls.map(([, player, , , , weights]) => [player.id, weights]);
	expect(decisions).toContainEqual([1, candidate]);
	expect(decisions).toContainEqual([2, previous]);
});

it('uses the saved model for both players and matches offline self-play', async () => {
	const random = jest.spyOn(Math, 'random').mockImplementation(seededRandom(42));
	const reference = createStore({ svgCallback: jest.fn() });
	new GameEngine(reference).simulate({ 1: duelWeights, 2: duelWeights });
	expect(reference.config.svgCallback).not.toHaveBeenCalled();

	random.mockImplementation(seededRandom(42));
	const action = jest.spyOn(duel, 'chooseDuelAction');
	const rendered = createStore({ svgCallback: jest.fn() });
	await new GameEngine(rendered).start();
	expect(new Set(action.mock.calls.map(([, player]) => player.id))).toEqual(new Set([1, 2]));
	expect(action.mock.calls.every((args) => args[5] === duelWeights)).toBe(true);
	expect(rendered.gameHistory.slice(0, reference.gameHistory.length)).toEqual(reference.gameHistory);
	expect(rendered.config.svgCallback).toHaveBeenCalledWith(expect.stringContaining('<svg'));
});
