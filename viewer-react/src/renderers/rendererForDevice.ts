import {
  chooseRenderer,
  isHandheld,
  parseRendererRequest,
  type DeviceFacts,
  type RendererChoice,
  type XRSupport,
} from './rendererChoice.js';

/** The part of `navigator.xr` this file uses. */
export interface XRLike {
  isSessionSupported(mode: string): Promise<boolean>;
}

const NO_XR: XRSupport = { immersiveVR: false, immersiveAR: false };

async function supports(xr: XRLike, mode: string): Promise<boolean> {
  try {
    return Boolean(await xr.isSessionSupported(mode));
  } catch {
    // A probe that throws counts as unsupported, which is what the VR check
    // has always done.
    return false;
  }
}

/** Ask the device which immersive sessions it can start. */
export async function probeXRSupport(xr: XRLike | null | undefined): Promise<XRSupport> {
  if (!xr) return NO_XR;
  const [immersiveVR, immersiveAR] = await Promise.all([
    supports(xr, 'immersive-vr'),
    supports(xr, 'immersive-ar'),
  ]);
  return { immersiveVR, immersiveAR };
}

interface UserAgentData {
  getHighEntropyValues(hints: string[]): Promise<{ formFactors?: string[] }>;
}

async function deviceFacts(): Promise<DeviceFacts> {
  const { userAgent, userAgentData } = navigator as Navigator & { userAgentData?: UserAgentData };
  const hints = await userAgentData?.getHighEntropyValues(['formFactors']).catch(() => undefined);
  return {
    userAgent,
    formFactors: hints?.formFactors,
    touchFirst: globalThis.matchMedia?.('(pointer: coarse)').matches ?? false,
  };
}

/**
 * Pick the renderer for this visit.
 *
 * The device is asked only when the answer can depend on it. A forced
 * `?renderer=` with no AR request is settled by the URL alone, as it always was.
 *
 * The parameters are there so the decision can be tested. `main.tsx` passes
 * none and gets the page's own query string, `navigator.xr` and this device.
 */
export async function rendererForDevice(
  search: string = window.location.search,
  xr: XRLike | null | undefined = (navigator as Navigator & { xr?: XRLike }).xr,
  facts: () => Promise<DeviceFacts> = deviceFacts,
): Promise<RendererChoice> {
  const request = parseRendererRequest(search);
  const needsDevice = request.wantsAR || request.forced === null;
  const support = needsDevice ? await probeXRSupport(xr) : NO_XR;
  // Only a device that says it can start VR has to say what it is.
  return chooseRenderer(request, support, support.immersiveVR && isHandheld(await facts()));
}
