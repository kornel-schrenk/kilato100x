// Optional features, one line each. To cut one, delete its line here and its file. See api.ts.
import type { Feature } from './api.ts';
import { openNow } from './open-now.ts';
import { kinds } from './kinds.ts';
import { directions } from './directions.ts';

export const FEATURES: Feature[] = [kinds, openNow, directions];
