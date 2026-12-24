/**
 * The script policy written into the built page.
 *
 * Atlas draws content that other people wrote. Under this policy the browser runs only the app's
 * own script files and what they evaluate: no inline script, no event-handler attribute, no
 * `javascript:` link and no script from another host. It does not limit where the
 * app loads map data, pictures or anything else from, because a story may name any host.
 *
 * It is a meta tag so that every host of the build gets it: Cloudflare's asset layer, the Docker
 * image, a static file server and the mobile shells. The desktop shell already sends the same
 * `script-src` (desktop/src-tauri/tauri.conf.json), so a build made for it is left as it was. The
 * dev server is left alone too, since React's refresh needs an inline script.
 */
export const CONTENT_SECURITY_POLICY = [
  // `capacitor:` is named for the iOS shell, which serves the app from that scheme.
  "script-src 'self' 'unsafe-eval' 'wasm-unsafe-eval' blob: capacitor://localhost",
  "object-src 'none'",
  "base-uri 'self'",
].join('; ');

export function contentSecurityPolicy() {
  return {
    name: 'ci-atlas-content-security-policy',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler: () => (process.env.TAURI_ENV_PLATFORM ? [] : [{
        tag: 'meta',
        attrs: { 'http-equiv': 'Content-Security-Policy', content: CONTENT_SECURITY_POLICY },
        injectTo: 'head-prepend',
      }]),
    },
  };
}
