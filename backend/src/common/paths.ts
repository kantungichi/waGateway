import { isAbsolute, join, resolve } from 'node:path';

/** Akar repo (`waGateway/`); sama dari `src/common` maupun `dist/common`. */
export const REPO_ROOT = resolve(__dirname, '../../..');

export const resolveFromRoot = (p: string) => (isAbsolute(p) ? p : join(REPO_ROOT, p));
