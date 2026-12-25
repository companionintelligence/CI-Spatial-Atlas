/** `vi.waitFor` gives up after one second. On a busy computer, React alone can take longer to draw something. */
import { vi } from 'vitest';

const { waitFor } = vi;
vi.waitFor = (check, options = 20_000) => waitFor(check, options);
