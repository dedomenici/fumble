// HTTP security headers and a CSRF origin check.
const CSP = [
  "default-src 'self'",
  "script-src 'self'",                 // all scripts are external files; no inline scripts
  "style-src 'self' 'unsafe-inline'",  // the UI uses a few inline style attributes
  "img-src 'self' data: blob: https: https://tile.openstreetmap.org https://*.tile.openstreetmap.org", // blob: = local upload previews; https: = photos from a hosted API
  "font-src 'self'",
  "connect-src 'self' https:",         // optional hosted API / brand.json
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "manifest-src 'self'",
].join('; ');

function securityHeaders({ isProd }) {
  return (req, res, next) => {
    res.set('Content-Security-Policy', CSP);
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('X-Frame-Options', 'DENY');
    res.set('Referrer-Policy', 'no-referrer');
    res.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=(self), payment=(), usb=(), interest-cohort=()');
    res.set('Cross-Origin-Opener-Policy', 'same-origin');
    res.set('X-Permitted-Cross-Domain-Policies', 'none');
    if (isProd || req.secure) res.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    next();
  };
}

// Browsers always send Origin on cross-site POST/PUT/DELETE (and on same-origin ones in modern browsers).
// Reject state-changing requests whose Origin is neither this host nor an explicitly allowed origin.
// Requests without Origin (curl, server-to-server) are allowed: they carry no ambient browser cookies from a victim.
function csrfGuard({ allowedOrigins, allowLocalhost = true }) {
  const local = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;
  return (req, res, next) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
    const origin = req.headers.origin;
    if (!origin) {
      // Fall back to Referer when a browser omits Origin.
      const ref = req.headers.referer;
      if (!ref) return next();
      try { return check(new URL(ref).origin, req, res, next); } catch { return deny(res); }
    }
    return check(origin, req, res, next);
  };
  function check(origin, req, res, next) {
    if (origin === 'null') return deny(res);
    let host;
    try { host = new URL(origin).host; } catch { return deny(res); }
    if (host === req.headers.host) return next();
    if (allowedOrigins.includes(origin) || (allowLocalhost && local.test(origin))) return next();
    return deny(res);
  }
  function deny(res) { res.status(403).json({ error: 'Cross-site request blocked.' }); }
};

module.exports = { securityHeaders, csrfGuard, CSP };
