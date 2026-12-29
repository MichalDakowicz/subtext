import { secureHeaders } from 'hono/secure-headers';
import type { ServerConfig } from './config.js';

/** Headers of every answer. Whatever the web app loads from another site has to be named here. */
export function securityHeaders(config: ServerConfig) {
  const supabase = config.supabasePublicUrl ? [new URL(config.supabasePublicUrl).origin] : [];
  return secureHeaders({
    contentSecurityPolicy: {
      defaultSrc: ["'self'"],
      connectSrc: ["'self'", ...supabase],
      imgSrc: ["'self'", 'data:', 'https://image.tmdb.org'],
      frameAncestors: ["'none'"],
      baseUri: ["'none'"],
      objectSrc: ["'none'"],
      formAction: ["'self'"],
    },
    referrerPolicy: 'strict-origin-when-cross-origin',
    strictTransportSecurity: 'max-age=31536000',
    xFrameOptions: 'DENY',
    permissionsPolicy: { camera: [], microphone: [], geolocation: [], payment: [], usb: [] },
  });
}
