import { SPRING } from "./tokens.ts";

export type SpringState = { x: number; v: number };

export type SpringTokens = { stiffness: number; damping: number; mass: number };

/**
 * One step of a damped spring. Same inputs always return the same state.
 * Callers change application state first. This only moves a spatial value.
 */
export function stepSpring(
  state: SpringState,
  target: number,
  dt: number,
  tokens: SpringTokens = SPRING,
): SpringState {
  const step = Math.min(Math.max(dt, 0), 0.05);
  const force = -tokens.stiffness * (state.x - target) - tokens.damping * state.v;
  const v = state.v + (force / tokens.mass) * step;
  return { x: state.x + v * step, v };
}

/** Integrate until the value is at the target, or `frames` is exhausted. */
export function settleSpring(from: number, to: number, frames = 90, dt = 1 / 60): SpringState {
  let state: SpringState = { x: from, v: 0 };
  for (let i = 0; i < frames; i += 1) state = stepSpring(state, to, dt);
  return state;
}
