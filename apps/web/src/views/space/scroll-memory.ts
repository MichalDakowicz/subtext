import { createContext, type RefObject } from 'react';

/** How far down each view was left, by view. */
export const ScrollMemory = createContext<RefObject<Map<string, number>>>({ current: new Map() });
