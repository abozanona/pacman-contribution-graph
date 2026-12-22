import { Direction, Position, BombermanStore } from '../types';
import { GRID_HEIGHT, GRID_WIDTH } from './constants';

export type DirectionVector = Position & { direction: Direction };

const offsets: Record<Direction, Position> = {
	up: { x: 0, y: -1 },
	down: { x: 0, y: 1 },
	left: { x: -1, y: 0 },
	right: { x: 1, y: 0 }
};

export const DIRECTIONS = Object.keys(offsets) as readonly Direction[];

export const translate = ({ x, y }: Position, direction: Direction, distance = 1): Position => {
	const offset = offsets[direction];
	return { x: x + offset.x * distance, y: y + offset.y * distance };
};

export const CELL_COUNT = GRID_WIDTH * GRID_HEIGHT;

export const cellIndex = ({ x, y }: Position) => x * GRID_HEIGHT + y;

export const samePosition = (a: Position, b: Position) => a.x === b.x && a.y === b.y;

export const manhattan = (a: Position, b: Position) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);

export const inBounds = ({ x, y }: Position) => x >= 0 && x < GRID_WIDTH && y >= 0 && y < GRID_HEIGHT;

export const isContributionCell = (store: BombermanStore, position: Position) =>
	inBounds(position) && store.grid[position.x][position.y].commitsCount > 0;

export const isEmptyCell = (store: BombermanStore, position: Position) =>
	inBounds(position) && store.grid[position.x][position.y].commitsCount === 0;

// The grid is fixed. Searches can share the geometry, but never the occupancy or ordering of a particular turn.
const neighbors = Array.from({ length: CELL_COUNT }, (_, index) => {
	const cell = { x: Math.floor(index / GRID_HEIGHT), y: index % GRID_HEIGHT };
	return DIRECTIONS.map((direction) => ({ ...translate(cell, direction), direction })).filter(inBounds);
});

export const getAdjacentPositions = (position: Position): readonly DirectionVector[] => neighbors[cellIndex(position)];
