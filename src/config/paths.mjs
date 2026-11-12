import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Anchor runtime data paths to the repository, independently of the entrypoint folder.
export const projectRoot = resolve(fileURLToPath(new URL('../../', import.meta.url)));
