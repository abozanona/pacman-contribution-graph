import { chooseDuelAction } from '../ai/duel';
import { duelWeights } from '../ai/weights';
import { AiController } from '../core/ai';
import { cellIndex } from '../core/board';
import { MAX_FRAMES } from '../core/constants';
import { forecastHazards } from '../core/hazards';
import { Bomb } from '../entities/bomb';
import { Item } from '../entities/item';
import { createDuelStore } from './duel-store';

afterEach(() => jest.restoreAllMocks());

it('waits beside the opponent and follows when the opponent moves away', () => {
	jest.spyOn(Math, 'random').mockReturnValue(0.5);
	const store = createDuelStore();
	const [player, opponent] = store.players;
	const ai = new AiController(store, player);

	ai.movePlayer();
	expect(player).toMatchObject({ x: 1, y: 0 });
	opponent.moveTo({ x: 4, y: 0 });
	ai.movePlayer();
	expect(player).toMatchObject({ x: 2, y: 0 });
});

it('keeps blocked cells and the opponent out of the action space and respects the planting limit', () => {
	const store = createDuelStore();
	const [player, opponent] = store.players;
	store.grid[0][0].commitsCount = 1;
	const danger = forecastHazards(store);
	danger[cellIndex({ x: 1, y: 1 })] = -1;
	const weights = { ...duelWeights, move: 100, plant: 100 };
	expect(chooseDuelAction(store, player, opponent, danger, false, weights)).toEqual({ step: null, plant: false });
});

it('refuses a guaranteed attack if a chain reaction cuts off the escape', () => {
	const store = createDuelStore();
	const [player, opponent] = store.players;
	opponent.moveTo({ x: 1, y: 1 });
	const enemy = new Bomb(1, 2, 2, 0, 1, 1);
	store.bombs.push(enemy);
	const ai = new AiController(store, player, { ...duelWeights, plant: 100 });
	jest.spyOn(Math, 'random').mockReturnValue(0.5);
	expect(ai.shouldPlaceBomb()).toBe(false);
	expect(enemy.timer).toBe(1);

	enemy.timer = 3;
	ai.movePlayer(true);
	expect(store.bombs[1]).toMatchObject({ x: 1, y: 0 });
	expect(player).toMatchObject({ x: 0, y: 0 });
	ai.movePlayer(false);
	expect(forecastHazards(store)[cellIndex(player)]).toBe(0);
});

it('escapes imminent fire even if the learned policy would prefer to wait', () => {
	const store = createDuelStore();
	const [player] = store.players;
	store.bombs.push(new Bomb(1, 2, 0, 0, 1, 1));
	new AiController(store, player, { ...duelWeights, move: -100 }).movePlayer(false);
	expect(player).toMatchObject({ x: 1, y: 1 });
});

it('can cross a future blast lane only while there is time to step back', () => {
	const store = createDuelStore();
	const [player, opponent] = store.players;
	store.grid[0][0].commitsCount = 1;
	const bomb = new Bomb(1, 2, 1, 2, 1, 2);
	store.bombs.push(bomb);
	jest.spyOn(Math, 'random').mockReturnValue(0.5);
	const choose = () => chooseDuelAction(store, player, opponent, forecastHazards(store), false, { ...duelWeights, move: 100 });
	expect(choose().step).toMatchObject({ x: 1, y: 1 });
	bomb.ownerId = player.id;
	expect(choose().step).toBeNull();
	bomb.ownerId = opponent.id;
	bomb.timer = 1;
	expect(choose().step).toBeNull();
	player.moveTo({ x: 1, y: 1 });
	expect(choose().step).toMatchObject({ x: 1, y: 0 });
});

it('uses spare capacity to clear a path under time pressure only with an escape', () => {
	const store = createDuelStore();
	const [player, opponent] = store.players;
	opponent.moveTo({ x: 12, y: 0 });
	player.increaseBombCapacity();
	store.grid[2][0].commitsCount = 1;
	store.bombs.push(new Bomb(1, 1, 0, 0, 1, 3));
	const ai = new AiController(store, player);
	expect(ai.shouldPlaceBomb()).toBe(false);
	store.frameCount = MAX_FRAMES - 40;
	expect(new AiController(store, player, null).shouldPlaceBomb()).toBe(false);
	expect(ai.shouldPlaceBomb()).toBe(true);
	player.increaseBombCapacity();
	store.bombs.push(new Bomb(2, 1, 0, 5, 1, 3));
	expect(ai.shouldPlaceBomb()).toBe(false);
	store.bombs.pop();
	store.grid[1][1].commitsCount = 1;
	expect(ai.shouldPlaceBomb()).toBe(false);
});

it('skips a distant item detour when running out of time', () => {
	const store = createDuelStore();
	const [player, opponent] = store.players;
	opponent.moveTo({ x: 12, y: 0 });
	store.items = [new Item(1, 'speed', 1, 5, false)];
	const ai = new AiController(store, player);
	ai.movePlayer();
	expect(player).toMatchObject({ x: 1, y: 1 });
	player.moveTo({ x: 1, y: 0 });
	store.frameCount = MAX_FRAMES - 40;
	ai.movePlayer();
	expect(player).toMatchObject({ x: 2, y: 0 });
});
