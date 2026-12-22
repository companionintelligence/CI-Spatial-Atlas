/** The picture the phone apps start with, which covers the page until the page asks it to go. */
import { nativePlugin } from './bridge.js';

/** Show the page. The apps do it by themselves after a while (SplashScreen in capacitor.config.ts). */
export function hideSplash(): void {
  void nativePlugin<{ hide(): Promise<void> }>('SplashScreen')?.hide().catch(() => {});
}
