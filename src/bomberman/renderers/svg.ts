import { AnimationData, GameTheme } from '../../shared/types';
import { Utils } from '../../shared/utils/utils';
import { cellIndex, inBounds, samePosition, translate } from '../core/board';
import { CELL_SIZE, DELTA_TIME, GAP_SIZE, GRID_HEIGHT, GRID_WIDTH, SPRITE_SETS, SVG } from '../core/constants';
import { ITEM_DEFINITIONS } from '../entities/item';
import { BombermanStore, Direction, ExplosionEvent, ItemState, PlayerState, Position } from '../types';
import {
	buildFrameValueAnimation,
	buildSampledAnimation,
	buildWindowAnimation,
	FrameValueChange,
	FrameWindow,
	groupNonOverlapping
} from './animation';

type SpriteFrame = {
	readonly width: number;
	readonly height: number;
	readonly data: string;
};

type SpriteSymbol = {
	id: string;
	frame: SpriteFrame;
	flipX?: boolean;
	preserveAspectRatio?: 'none';
};

type SpriteCycle = readonly SpriteSymbol[];
type BlastSpriteKind = 'center' | 'segment' | 'end';
type PlayerSpriteSet = typeof SPRITE_SETS.player | typeof SPRITE_SETS.plunderBomber;

type PlayerTimeline = {
	positions: string[];
	opacities: string[];
	spriteRefs: string[];
};
type SvgRenderContext = {
	store: BombermanStore;
	theme: GameTheme;
	spriteRef: (sprite: SpriteSymbol) => string;
	totalDurationMs: number;
};

interface SvgLayerRenderer {
	render(context: SvgRenderContext): string;
}

class MonthLabelsLayerRenderer implements SvgLayerRenderer {
	render({ store, theme }: SvgRenderContext) {
		if (store.config.showMonthLabels === false) return '';
		let svg = '';
		for (let x = 0; x < GRID_WIDTH; x++) {
			if (!store.monthLabels[x]) continue;
			const xPos = x * (CELL_SIZE + GAP_SIZE) + CELL_SIZE / 2;
			svg += `<text x="${xPos}" y="${SVG.MONTH_LABEL_Y}" text-anchor="middle" font-size="${SVG.MONTH_LABEL_FONT_SIZE}" fill="${theme.textColor}">${store.monthLabels[x]}</text>`;
		}
		return svg;
	}
}

class GridLayerRenderer implements SvgLayerRenderer {
	render(context: SvgRenderContext) {
		const { store, theme } = context;
		const step = CELL_SIZE + GAP_SIZE;
		const tile = `width="${CELL_SIZE}" height="${CELL_SIZE}" rx="${SVG.CELL_RADIUS}"`;
		const empty = theme.intensityColors[0];
		let svg = `<defs><pattern id="bm-grid" patternUnits="userSpaceOnUse" y="${SVG.HEADER_HEIGHT}" width="${step}" height="${step}"><rect ${tile} fill="${empty}"/></pattern></defs>`;
		svg += `<rect y="${SVG.HEADER_HEIGHT}" width="${GRID_WIDTH * step}" height="${GRID_HEIGHT * step}" fill="url(#bm-grid)"/>`;

		// A contribution can only be destroyed once. All cells cleared on the same tick
		// disappear together, exposing the repeating empty grid underneath.
		const clearedAt = new Map(store.cellEvents.map((event) => [cellIndex(event), event.frameIndex]));
		const groups = new Map<number, string[]>();
		for (let x = 0; x < GRID_WIDTH; x++) {
			for (let y = 0; y < GRID_HEIGHT; y++) {
				const color = store.initialColors[x]?.[y] ?? empty;
				if (color === empty) continue;
				const end = clearedAt.get(cellIndex({ x, y })) ?? store.gameHistory.length;
				const group = groups.get(end) ?? [];
				group.push(`<rect x="${toSvgX(x)}" y="${toSvgY(y)}" ${tile} fill="${color}"/>`);
				groups.set(end, group);
			}
		}

		for (const [end, cells] of groups) {
			if (end === store.gameHistory.length) svg += cells.join('');
			else if (end > 0) svg += `<g>${displayWindows(context, [{ startFrame: 0, endFrameExclusive: end }])}${cells.join('')}</g>`;
		}
		return svg;
	}
}

const animate = (name: string, animation: AnimationData | null, duration: number, mode: 'discrete' | 'linear' = 'discrete') => {
	if (!animation) return '';
	const tag = name === 'transform' ? 'animateTransform type="translate"' : 'animate';
	return `<${tag} attributeName="${name}" calcMode="${mode}" dur="${duration}ms" repeatCount="indefinite" keyTimes="${animation.keyTimes}" values="${animation.values}"/>`;
};

const timeline = <T extends FrameWindow>(context: SvgRenderContext, track: T[], name: string, value: (event: T) => string) => {
	const changes: FrameValueChange[] = [];
	const initial = value(track[0]);
	let current = initial;
	for (let i = 1; i < track.length; i++) {
		const event = track[i];
		const next = value(event);
		if (current !== next) changes.push({ frameIndex: event.startFrame, value: next });
		current = next;
	}
	return animate(name, buildFrameValueAnimation(context.store.gameHistory.length, initial, changes), context.totalDurationMs);
};

const displayWindows = (context: SvgRenderContext, windows: FrameWindow[]) =>
	animate(
		'display',
		buildWindowAnimation(context.store.gameHistory.length, windows, () => 'inline', 'none'),
		context.totalDurationMs
	);

class BombLayerRenderer implements SvgLayerRenderer {
	render(context: SvgRenderContext) {
		const bombs = collectBombs(context.store);
		const tracks = groupNonOverlapping(bombs.filter((event) => !event.moves.length));
		let svg = '';
		// A single discrete translation both places and hides the sprite. A reused group
		// can never become visible at its previous position, even for one paint.
		const hidden = `0 ${-CELL_SIZE}`;
		const position = (event: BombRenderEvent) => `${event.x} ${event.y}`;
		for (const track of tracks) {
			const first = track[0];
			const initial = first.startFrame === 0 ? position(first) : hidden;
			svg += `<g id="bomb-${first.id}" transform="translate(${initial})">`;
			svg += animate(
				'transform',
				buildWindowAnimation(context.store.gameHistory.length, track, position, hidden),
				context.totalDurationMs
			);
			svg += renderBombPulse(context);
			svg += '</g>';
		}
		// Kicked bombs have their own continuous x/y animation, starting at the kick source.
		for (const bomb of bombs) {
			if (!bomb.moves.length) continue;
			svg += `<g id="bomb-${bomb.id}" display="${bomb.startFrame === 0 ? 'inline' : 'none'}">`;
			svg += displayWindows(context, [bomb]);
			svg += renderBombPulse(context, bomb);
			svg += '</g>';
		}
		return svg;
	}
}

class ItemLayerRenderer implements SvgLayerRenderer {
	render({ store, totalDurationMs, spriteRef }: SvgRenderContext) {
		let svg = '';
		const totalFrames = store.gameHistory.length;
		for (const event of collectItems(store)) {
			const { item, startFrame } = event;
			const opacityAnim = buildWindowAnimation(totalFrames, [event], () => '1', '0');
			const x = toSvgX(item.x) + (CELL_SIZE - SVG.ITEM_WIDTH) / 2;
			const y = toSvgY(item.y) + (CELL_SIZE - SVG.ITEM_HEIGHT) / 2;
			svg += `<use id="item-${item.id}" x="${x}" y="${y}" width="${SVG.ITEM_WIDTH}" height="${SVG.ITEM_HEIGHT}" href="${spriteRef(ITEM_SPRITES[item.type])}" opacity="${startFrame === 0 ? '1' : '0'}">`;
			svg += animate('opacity', opacityAnim, totalDurationMs);
			svg += `</use>`;
		}
		return svg;
	}
}

type BlastEvent = FrameWindow & {
	position: string;
	arms: Record<Direction, number>;
};

class ExplosionLayerRenderer implements SvgLayerRenderer {
	render(context: SvgRenderContext) {
		const events = context.store.explosionEvents.map((event) => ({
			startFrame: event.frameIndex,
			endFrameExclusive: event.frameIndex + event.remainingFrames,
			position: centerPosition(event.x, event.y),
			arms: getExplosionArmLengths(event)
		}));
		return groupNonOverlapping(events)
			.map((track, index) => this.renderTrack(context, track, index))
			.join('');
	}

	private renderTrack(context: SvgRenderContext, track: BlastEvent[], index: number) {
		const id = `bm-explosion-shape-${index}`;
		const thickness = SVG.BLAST_THICKNESS;
		// Each sprite phase has fixed references. Only its display windows change, shared by all four arms.
		const phases = BLAST_SPRITES.center.map((_, phase) => {
			const windows = track.flatMap(({ startFrame, endFrameExclusive }) => {
				const active: FrameWindow[] = [];
				for (
					let frame = startFrame + phase;
					frame < endFrameExclusive && frame < context.store.gameHistory.length;
					frame += BLAST_SPRITES.center.length
				) {
					active.push({ startFrame: frame, endFrameExclusive: frame + 1 });
				}
				return active;
			});
			return windows.length
				? { display: windows[0].startFrame === 0 ? 'inline' : 'none', animation: displayWindows(context, windows) }
				: null;
		});
		const symbol = (kind: BlastSpriteKind) => {
			const { width, height } = BLAST_SPRITES[kind][0].frame;
			const sprites = phases
				.map((phase, i) =>
					phase
						? `<use href="${context.spriteRef(BLAST_SPRITES[kind][i])}" width="${width}" height="${height}" display="${phase.display}">${phase.animation}</use>`
						: ''
				)
				.join('');
			return `<symbol id="${id}-${kind}" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none">${sprites}</symbol>`;
		};

		const arm = (direction: Direction, angle: number) => {
			const length = (event: BlastEvent) => event.arms[direction] * (CELL_SIZE + GAP_SIZE);
			if (!track.some(length)) return '';
			const width = (event: BlastEvent) => String(length(event));
			const tip = (event: BlastEvent) => String(length(event) - CELL_SIZE / 2);
			const display = (event: BlastEvent) => (length(event) ? 'inline' : 'none');
			return (
				`<g transform="rotate(${angle})" display="${display(track[0])}">${timeline(context, track, 'display', display)}` +
				`<use href="#${id}-segment" y="${-thickness / 2}" width="${width(track[0])}" height="${thickness}">${timeline(context, track, 'width', width)}</use>` +
				`<use href="#${id}-end" x="${tip(track[0])}" y="${-thickness / 2}" width="${CELL_SIZE}" height="${thickness}">${timeline(context, track, 'x', tip)}</use></g>`
			);
		};
		const connector = (angle: number) =>
			`<use href="#${id}-segment" transform="rotate(${angle})" x="${-CELL_SIZE / 2}" y="${-thickness / 2}" width="${CELL_SIZE}" height="${thickness}"/>`;
		return (
			`<defs>${symbol('center')}${symbol('segment')}${symbol('end')}</defs>` +
			`<g transform="translate(${track[0].position})" opacity="${SVG.EXPLOSION_OPACITY}">${timeline(context, track, 'transform', (event) => event.position)}` +
			arm('left', 180) +
			arm('right', 0) +
			arm('up', -90) +
			arm('down', 90) +
			connector(0) +
			connector(90) +
			`<use href="#${id}-center" x="${-thickness / 2}" y="${-thickness / 2}" width="${thickness}" height="${thickness}"/></g>`
		);
	}
}

class PlayerLayerRenderer implements SvgLayerRenderer {
	render({ store, totalDurationMs, spriteRef }: SvgRenderContext) {
		const animateSamples = (name: string, values: string[], mode: 'discrete' | 'linear' = 'discrete') =>
			animate(name, buildSampledAnimation(values, mode), totalDurationMs, mode);
		let svg = '';
		for (const player of store.players) {
			const { positions, opacities, spriteRefs } = getPlayerTimeline(store, player.id, spriteRef);
			svg += `<use id="player-${player.id}" x="${-SVG.PLAYER_SPRITE_WIDTH / 2}" y="${-SVG.PLAYER_SPRITE_HEIGHT + CELL_SIZE / 2}" width="${SVG.PLAYER_SPRITE_WIDTH}" height="${SVG.PLAYER_SPRITE_HEIGHT}" href="${spriteRefs[0] ?? spriteRef(PLAYER_SPRITE_CHAINS[player.id].down[0])}" opacity="${opacities[0] ?? '0'}" transform="translate(${positions[0] ?? '0 0'})">`;
			svg += animateSamples('href', spriteRefs);
			svg += animateSamples('opacity', opacities);
			svg += animateSamples('transform', positions, 'linear');
			svg += `</use>`;
		}
		return svg;
	}
}

const SVG_LAYERS: readonly SvgLayerRenderer[] = [
	new MonthLabelsLayerRenderer(),
	new GridLayerRenderer(),
	new BombLayerRenderer(),
	new ItemLayerRenderer(),
	new ExplosionLayerRenderer(),
	new PlayerLayerRenderer()
];

const createPlayerChains = (playerId: PlayerState['id'], sprites: PlayerSpriteSet) => {
	const chain = (prefix: string, frames: SpriteFrame[], flipX = false) =>
		frames.map((frame, i) => ({ id: `bm-player-${playerId}-${prefix}-${i}`, frame, flipX }));
	const horizontal = [
		sprites.walkRight0,
		sprites.walkRight1,
		sprites.walkRight2,
		sprites.walkRight3,
		sprites.walkRight4,
		sprites.walkRight5
	];
	const death: SpriteFrame[] = [sprites.death0, sprites.death1, sprites.death2, sprites.death3];
	if ('death4' in sprites) death.push(sprites.death4);
	return {
		down: chain('down', [sprites.walkDown0, sprites.walkDown1, sprites.walkDown2, sprites.walkDown3]),
		up: chain('up', [sprites.walkUp0, sprites.walkUp1, sprites.walkUp2, sprites.walkUp3]),
		left: chain('left', horizontal, true),
		right: chain('right', horizontal),
		death: chain('death', death)
	};
};

const PLAYER_SPRITE_CHAINS = {
	1: createPlayerChains(1, SPRITE_SETS.player),
	2: createPlayerChains(2, SPRITE_SETS.plunderBomber)
};

const BOMB_SPRITE: SpriteSymbol = { id: 'bm-bomb', frame: SPRITE_SETS.explosions.bombs.fuse0 };

const BLAST_SPRITES: Record<BlastSpriteKind, SpriteCycle> = {
	center: SPRITE_SETS.explosions.blast.center.map((frame, index) => ({
		id: `bm-blast-center-${index}`,
		frame,
		preserveAspectRatio: 'none'
	})),
	segment: SPRITE_SETS.explosions.blast.segment.map((frame, index) => ({
		id: `bm-blast-segment-${index}`,
		frame,
		preserveAspectRatio: 'none'
	})),
	end: SPRITE_SETS.explosions.blast.end.map((frame, index) => ({
		id: `bm-blast-end-${index}`,
		frame,
		preserveAspectRatio: 'none'
	}))
};

const ITEM_SPRITES = Object.fromEntries(
	Object.entries(ITEM_DEFINITIONS).map(([type, definition]) => [type, { id: `bm-item-${type}`, frame: definition.sprite }])
) as Record<ItemState['type'], SpriteSymbol>;

const toSvgX = (gx: number) => gx * (CELL_SIZE + GAP_SIZE);
const toSvgY = (gy: number) => gy * (CELL_SIZE + GAP_SIZE) + SVG.HEADER_HEIGHT;

const generateAnimatedSVG = (store: BombermanStore): string => {
	const svgWidth = GRID_WIDTH * (CELL_SIZE + GAP_SIZE);
	const svgHeight = GRID_HEIGHT * (CELL_SIZE + GAP_SIZE) + SVG.HEADER_HEIGHT;
	const totalFrames = store.gameHistory.length;
	const totalDurationMs = Math.max((totalFrames * DELTA_TIME) / SVG.DURATION_SPEED_DIVISOR, SVG.MIN_DURATION_MS);
	const theme = Utils.getCurrentTheme(store);
	const symbols = new Set<SpriteSymbol>();
	const spriteRef = (sprite: SpriteSymbol) => {
		symbols.add(sprite);
		return `#${sprite.id}`;
	};
	const context = { store, theme, spriteRef, totalDurationMs };
	const layers = SVG_LAYERS.map((layer) => layer.render(context)).join('');

	let svg = `<svg width="${svgWidth}" height="${svgHeight}" xmlns="http://www.w3.org/2000/svg" shape-rendering="crispEdges" color-interpolation="sRGB">`;
	svg += `<style>image { image-rendering: pixelated; image-rendering: -moz-crisp-edges; }</style>`;
	svg += buildSpriteDefs(symbols);
	svg += `<rect width="100%" height="100%" fill="${theme.gridBackground}"/>`;

	return svg + layers + '</svg>';
};

type BombRenderEvent = FrameWindow &
	Position & {
		id: number;
		kickDirection?: Direction;
		moves: (Position & { frameIndex: number; startFrame: number })[];
	};

const collectBombs = (store: BombermanStore) => {
	const bombs = new Map<number, BombRenderEvent>();
	store.gameHistory.forEach((frame, frameIndex) => {
		for (const bomb of frame.bombs) {
			const existing = bombs.get(bomb.id);
			if (existing) {
				existing.endFrameExclusive = frameIndex + 1;
				const previousMove = existing.moves[existing.moves.length - 1];
				const last = previousMove ?? existing;
				const x = toSvgX(bomb.x) + CELL_SIZE / 2;
				const y = toSvgY(bomb.y) + CELL_SIZE / 2;
				if (last.x !== x || last.y !== y) {
					// Hold still until a kick, then interpolate across the rolling cooldown frames.
					const newKick = bomb.kickDirection && bomb.kickDirection !== existing.kickDirection;
					const startFrame = newKick ? frameIndex - 1 : (previousMove?.frameIndex ?? existing.startFrame);
					existing.moves.push({ startFrame, frameIndex, x, y });
				}
				existing.kickDirection = bomb.kickDirection;
			} else {
				const source = bomb.kickDirection && translate(bomb, bomb.kickDirection, -1);
				const position = source && inBounds(source) ? source : bomb;
				bombs.set(bomb.id, {
					id: bomb.id,
					kickDirection: bomb.kickDirection,
					x: toSvgX(position.x) + CELL_SIZE / 2,
					y: toSvgY(position.y) + CELL_SIZE / 2,
					startFrame: frameIndex,
					endFrameExclusive: frameIndex + 1,
					moves: []
				});
			}
		}
	});
	return Array.from(bombs.values());
};

type ItemRenderEvent = FrameWindow & { item: ItemState };

const collectItems = (store: BombermanStore): ItemRenderEvent[] => {
	const items = new Map<number, ItemRenderEvent>();

	for (let frameIndex = 0; frameIndex < store.gameHistory.length; frameIndex++) {
		const frame = store.gameHistory[frameIndex];
		for (const item of frame.items) {
			if (item.hidden || item.collected || item.destroyed) continue;

			const existing = items.get(item.id);
			if (existing) {
				existing.endFrameExclusive = frameIndex + 1;
			} else {
				items.set(item.id, {
					item,
					startFrame: frameIndex,
					endFrameExclusive: frameIndex + 1
				});
			}
		}
	}

	return Array.from(items.values());
};

const getPlayerTimeline = (
	store: BombermanStore,
	playerId: PlayerState['id'],
	spriteRef: SvgRenderContext['spriteRef']
): PlayerTimeline => {
	const chains = PLAYER_SPRITE_CHAINS[playerId];
	const positions: string[] = [];
	const opacities: string[] = [];
	const spriteRefs: string[] = [];
	let previous: PlayerState | undefined;
	let deathFrameIndex: number | null = null;

	store.gameHistory.forEach((frame, frameIndex) => {
		const player = frame.players.find((candidate) => candidate.id === playerId);
		positions.push(player ? centerPosition(player.x, player.y) : '0 0');
		if (previous?.alive && player && !player.alive) deathFrameIndex = frameIndex;

		if (player?.alive) {
			const moving = previous && !samePosition(previous, player);
			const cycle = chains[player.direction];
			const spriteIndex = moving ? Math.floor(frameIndex / SVG.PLAYER_SPRITE_FRAME_INTERVAL) % cycle.length : 0;
			opacities.push('1');
			spriteRefs.push(spriteRef(cycle[spriteIndex]));
		} else if (player && deathFrameIndex !== null) {
			const deathFrame = frameIndex - deathFrameIndex;
			opacities.push(deathFrame < chains.death.length ? '1' : '0');
			spriteRefs.push(spriteRef(chains.death[Math.min(deathFrame, chains.death.length - 1)]));
		} else {
			opacities.push('0');
			spriteRefs.push(spriteRef(chains.down[0]));
		}
		previous = player;
	});

	return { positions, opacities, spriteRefs };
};

const centerPosition = (x: number, y: number) => `${toSvgX(x) + CELL_SIZE / 2} ${toSvgY(y) + CELL_SIZE / 2}`;

const renderBombPulse = ({ store, totalDurationMs, spriteRef }: SvgRenderContext, bomb?: BombRenderEvent) => {
	const coordinate = (value: number) => String(Number(value.toFixed(SVG.PRECISION)));
	const positionAnimation = (axis: 'x' | 'y', offset: number) => {
		if (!bomb) return '';
		const initial = coordinate(bomb[axis] + offset);
		const changes: FrameValueChange[] = [];
		let previous = { frameIndex: 0, value: initial };
		for (const move of bomb.moves) {
			const value = coordinate(move[axis] + offset);
			if (value === previous.value) continue;
			if (move.startFrame > previous.frameIndex) changes.push({ frameIndex: move.startFrame, value: previous.value });
			previous = { frameIndex: move.frameIndex, value };
			changes.push(previous);
		}
		const animation = buildFrameValueAnimation(store.gameHistory.length, initial, changes);
		return animate(axis, animation, totalDurationMs, 'linear');
	};
	const sprite = (scale: number, active: boolean) => {
		const width = SVG.BOMB_WIDTH * scale;
		const height = SVG.BOMB_HEIGHT * scale;
		const x = SVG.BOMB_X - (width - SVG.BOMB_WIDTH) / 2;
		const y = SVG.BOMB_Y - (height - SVG.BOMB_HEIGHT) / 2;
		const pulse = { keyTimes: '0;0.5;1', values: active ? '1;0;1' : '0;1;0' };
		return (
			`<use x="${coordinate((bomb?.x ?? 0) + x)}" y="${coordinate((bomb?.y ?? 0) + y)}" width="${coordinate(width)}" height="${coordinate(height)}" href="${spriteRef(BOMB_SPRITE)}" opacity="${active ? 1 : 0}">` +
			positionAnimation('x', x) +
			positionAnimation('y', y) +
			animate('opacity', pulse, SVG.BOMB_PULSE_DURATION_MS) +
			'</use>'
		);
	};
	return sprite(1, true) + sprite(SVG.BOMB_PULSE_SCALE, false);
};

const getExplosionArmLengths = (explosion: ExplosionEvent) => {
	let left = 0;
	let right = 0;
	let up = 0;
	let down = 0;

	for (const cell of explosion.affectedCells) {
		if (cell.y === explosion.y) {
			if (cell.x < explosion.x) left = Math.max(left, explosion.x - cell.x);
			if (cell.x > explosion.x) right = Math.max(right, cell.x - explosion.x);
		}
		if (cell.x === explosion.x) {
			if (cell.y < explosion.y) up = Math.max(up, explosion.y - cell.y);
			if (cell.y > explosion.y) down = Math.max(down, cell.y - explosion.y);
		}
	}

	return { left, right, up, down };
};

const buildSpriteDefs = (symbols: Set<SpriteSymbol>) => {
	// Left and right walking frames use the same PNG, mirrored around its centre.
	const images = new Map<SpriteFrame, string>();
	let defs = '';
	for (const { id, frame, flipX, preserveAspectRatio } of symbols) {
		const { width, height, data } = frame;
		const imageId = images.get(frame);
		const image = imageId ? `<use href="#${imageId}"/>` : `<image id="${id}-img" width="${width}" height="${height}" href="${data}"/>`;
		if (!imageId) images.set(frame, `${id}-img`);
		defs += `<symbol id="${id}" viewBox="0 0 ${width} ${height}" overflow="visible"${preserveAspectRatio ? ' preserveAspectRatio="none"' : ''}>`;
		defs += flipX ? `<g transform="translate(${width} 0) scale(-1 1)">${image}</g>` : image;
		defs += '</symbol>';
	}
	return `<defs>${defs}</defs>`;
};

export const Renderer = {
	generateAnimatedSVG
};
