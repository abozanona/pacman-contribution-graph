import { Providers } from '../shared/providers/providers';
import { Utils } from '../shared/utils/utils';
import { Game } from './core/game';
import { createStore } from './core/store';
import type { BombermanConfig, BombermanStore } from './types';

export { BombermanConfig } from './types';

export class BombermanRenderer {
	store!: BombermanStore;

	constructor(public conf: BombermanConfig) {}

	public async start() {
		this.store = createStore(this.conf);
		this.store.contributions = await Providers.fetchContributions(this.store);

		Utils.buildMonthLabels(this.store);

		await Game.startGame(this.store);
		return this.store;
	}

	public stop() {
		Game.stopGame(this.store);
	}
}
