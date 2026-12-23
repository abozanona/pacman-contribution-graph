import type { BombermanConfig, BombermanStore } from '../types';

export const createStore = (config: Partial<BombermanConfig> = {}): BombermanStore => ({
	frameCount: 0,
	contributions: [],
	grid: [],
	monthLabels: [],
	gameInterval: 0,
	nextBombId: 0,
	nextItemId: 0,
	players: [],
	bombs: [],
	activeExplosions: [],
	items: [],
	gameHistory: [],
	initialColors: [],
	cellEvents: [],
	explosionEvents: [],
	config: {
		platform: 'github',
		username: '',
		gameTheme: 'github',
		githubSettings: { accessToken: '' },
		svgCallback() {},
		gameOverCallback() {},
		pointsIncreasedCallback() {},
		...config
	}
});
