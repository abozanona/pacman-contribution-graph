import { AnimationData } from '../../shared/types';
import { SVG } from '../core/constants';

export type FrameValueChange = { frameIndex: number; value: string };
export type FrameWindow = { startFrame: number; endFrameExclusive: number };

// Input is in start-frame order. Reuse a track as soon as its last effect ends.
export const groupNonOverlapping = <T extends FrameWindow>(events: readonly T[]): T[][] => {
	const tracks: T[][] = [];
	for (const event of events) {
		const track = tracks.find((track) => track[track.length - 1].endFrameExclusive <= event.startFrame);
		if (track) track.push(event);
		else tracks.push([event]);
	}
	return tracks;
};

export const buildFrameValueAnimation = (
	totalFrames: number,
	initialValue: string,
	changes: readonly FrameValueChange[]
): AnimationData | null => {
	if (totalFrames <= 1 || changes.length === 0) return null;

	const keyTimes = [0];
	const values = [initialValue];
	const lastFrame = totalFrames - 1;
	for (const { frameIndex, value } of changes) {
		const time = Number((Math.min(frameIndex, lastFrame) / lastFrame).toFixed(SVG.PRECISION));
		// When one effect replaces another on the same frame, only the new value may be painted.
		if (time === keyTimes[keyTimes.length - 1]) {
			values[values.length - 1] = value;
		} else {
			keyTimes.push(time);
			values.push(value);
		}
	}

	if (values.every((value) => value === values[0])) return null;
	if (keyTimes[keyTimes.length - 1] !== 1) {
		keyTimes.push(1);
		values.push(values[values.length - 1]);
	}
	return { keyTimes: keyTimes.join(';'), values: values.join(';') };
};

export const buildWindowAnimation = <T extends FrameWindow>(
	totalFrames: number,
	windows: readonly T[],
	active: (event: T) => string,
	inactive: string
) => {
	const changes: FrameValueChange[] = [];
	for (const event of windows) {
		changes.push({ frameIndex: event.startFrame, value: active(event) });
		if (event.endFrameExclusive < totalFrames) {
			changes.push({ frameIndex: event.endFrameExclusive, value: inactive });
		}
	}
	return buildFrameValueAnimation(totalFrames, inactive, changes);
};

export const buildSampledAnimation = (values: readonly string[], mode: 'discrete' | 'linear') => {
	const changes: FrameValueChange[] = [];
	let lastChange = 0;
	for (let i = 1; i < values.length; i++) {
		if (values[i] === values[i - 1]) continue;
		// Hold a stationary player until the frame immediately before the next move.
		if (mode === 'linear' && i - 1 > lastChange) changes.push({ frameIndex: i - 1, value: values[i - 1] });
		changes.push({ frameIndex: i, value: values[i] });
		lastChange = i;
	}
	return buildFrameValueAnimation(values.length, values[0], changes);
};
