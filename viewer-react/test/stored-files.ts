import type { KeptFile } from '../src/story/myMap.js';

/** Files on a device as the first builds stored them: numbered from 1, and there twice when they were opened twice. */
export const storeAsBefore = (...stored: KeptFile[]): Promise<void> => new Promise((resolve, reject) => {
  const request = indexedDB.open('companion-atlas-my-map', 1);
  request.onupgradeneeded = () => {
    const files = request.result.createObjectStore('files', { autoIncrement: true });
    files.createIndex('fileName', 'fileName');
    for (const file of stored) files.add(file);
  };
  request.onsuccess = () => { request.result.close(); resolve(); };
  request.onerror = () => reject(request.error);
});
