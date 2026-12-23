import { Utils } from '../../shared/utils/utils';
import { Renderer } from '../renderers/svg';
import { BombermanStore, PlayerId } from '../types';
import { DEATH_ANIMATION_FRAMES, MAX_FRAMES } from './constants';
import { AiController } from './ai';
import type { DuelWeights } from '../ai/duel';
import { Item } from '../entities/item';
import { clearPlayerSpawnAreas, placePlayers } from '../entities/player';
import { GameState } from './state';
import { advanceHazards, updateExplosions } from './hazards';

export type Lineup = Record<PlayerId, DuelWeights | null>;

export class GameEngine {
	constructor(private readonly store: BombermanStore) {}

	async start() {
		this.simulate();
		this.appendDeathAnimationSnapshots();
		this.finish();
	}

	simulate(lineup?: Lineup) {
		GameState.from(this.store).reset();

		this.store.grid = Utils.createGridFromData(this.store);
		clearPlayerSpawnAreas(this.store);
		this.store.initialColors = this.store.grid.map((col) => col.map((cell) => cell.color));
		Item.createHiddenItems(this.store);
		placePlayers(this.store);
		this.pushSnapshot();

		const bots = this.store.players.map((player) => new AiController(this.store, player, lineup?.[player.id]));
		while (bots.every((bot) => bot.player.alive) && this.store.frameCount < MAX_FRAMES) {
			this.update(bots);
		}
	}

	stop() {
		clearInterval(this.store.gameInterval as number);
	}

	pushSnapshot() {
		this.store.gameHistory.push({
			players: this.store.players.map((player) => ({ ...player })),
			bombs: this.store.bombs.map((bomb) => ({ ...bomb })),
			explosions: this.store.activeExplosions.map((explosion) => ({
				...explosion,
				affectedCells: explosion.affectedCells.map((cell) => ({ ...cell })),
				hitPlayerIds: [...explosion.hitPlayerIds]
			})),
			items: this.store.items.map((item) => ({ ...item }))
		});
	}

	private update(bots: AiController[]) {
		this.store.frameCount++;

		advanceHazards(this.store);
		this.killPlayersInActiveExplosions();

		for (const ai of bots) {
			const { player } = ai;
			if (!player.alive) continue;

			const moveCount = player.nextMoveCount();
			for (let moveIndex = 0; moveIndex < moveCount && player.alive; moveIndex++) {
				ai.movePlayer(moveIndex === 0);
				Item.collectVisibleAt(this.store, player);
				this.killPlayersInActiveExplosions();
			}
		}

		this.pushSnapshot();
	}

	private killPlayersInActiveExplosions() {
		for (const player of this.store.players) {
			if (!player.alive) continue;

			for (const explosion of this.store.activeExplosions) {
				if (!explosion.contains(player)) continue;

				player.kill();
				explosion.markPlayerHit(player.id);
				break;
			}
		}
	}

	private appendDeathAnimationSnapshots() {
		if (this.store.players.every((player) => player.alive)) return;

		for (let frame = 1; frame < DEATH_ANIMATION_FRAMES; frame++) {
			updateExplosions(this.store);
			this.pushSnapshot();
		}
	}

	private finish() {
		const svg = Renderer.generateAnimatedSVG(this.store);
		this.store.config.svgCallback(svg);

		if (this.store.config.gameStatsCallback) {
			this.store.config.gameStatsCallback({
				totalScore: this.store.cellEvents.length,
				steps: this.store.frameCount,
				ghostsEaten: 0
			});
		}

		this.store.config.gameOverCallback();
	}
}

const stopGame = async (store: BombermanStore) => new GameEngine(store).stop();

const startGame = async (store: BombermanStore) => new GameEngine(store).start();

export const Game = {
	startGame,
	stopGame
};
