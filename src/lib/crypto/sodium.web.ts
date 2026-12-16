/**
 * libsodium in the browser: the official WebAssembly build, in its fuller "sumo" form for
 * Argon2id, which makes the key that the PIN locks the saved data with (report H1).
 */
import sodium from 'libsodium-wrappers-sumo';

import type { Sodium } from './sodium-type';

export default sodium as unknown as Sodium;
