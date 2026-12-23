import { Utils } from '../../shared/utils/utils';
import { createStore } from '../core/store';
import { Player } from '../entities/player';

export const createDuelStore = () => {
	const store = createStore({ platform: 'scenario' });
	store.players = [new Player(1, 'A', 1, 0, 'right'), new Player(2, 'B', 2, 0, 'left')];
	Utils.buildGrid(store);
	return store;
};
