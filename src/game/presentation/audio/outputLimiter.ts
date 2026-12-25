/**
 * The soft limiter at the end of the mix, as a WaveShaper curve. The signal is divided by
 * LIMITER_RANGE before it, so sums above full scale still land on the curve instead of being
 * cut off; below the knee the chain is transparent.
 */
import { LIMITER_CEILING, LIMITER_KNEE, LIMITER_RANGE } from './mixLevels';

export function limiterCurve(points = 8193): Float32Array<ArrayBuffer> {
  const curve = new Float32Array(points);
  const room = LIMITER_CEILING - LIMITER_KNEE;
  for (let i = 0; i < points; i++) {
    const value = (i / (points - 1) * 2 - 1) * LIMITER_RANGE;
    const size = Math.abs(value);
    curve[i] = size <= LIMITER_KNEE ? value
      : Math.sign(value) * (LIMITER_KNEE + room * Math.tanh((size - LIMITER_KNEE) / room));
  }
  return curve;
}