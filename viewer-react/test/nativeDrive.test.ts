import { describe, expect, it } from 'vitest';
import { drivingMap } from '../src/offline/nativeDrive';

describe('Offline driving maps in the phone app', () => {
  it('displays the installed region from the native driver', () => {
    expect(drivingMap({ enabled: true, regions: ['Andorra'] })).toBe('Andorra');
    expect(drivingMap({ enabled: true, regions: ['North', 'South'] })).toBe('2 driving regions');
  });

  it('distinguishes an older driver from a missing map', () => {
    expect(drivingMap({ enabled: true })).toBe('Driving map on this device');
    expect(drivingMap({ enabled: true, regions: [' '] })).toBe('Driving map on this device');
    expect(drivingMap({ enabled: false, regions: ['Andorra'] })).toBeNull();
  });
});
