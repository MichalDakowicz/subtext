import { config } from 'zod';

// Zod probes for eval to compile schemas, which the Content-Security-Policy reports. Imported before any schema is built.
config({ jitless: true });
