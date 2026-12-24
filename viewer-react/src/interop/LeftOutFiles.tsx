import { useEffect, useState } from 'react';

import { dropLeftOut, leftOutFiles, putLeftOutBack, type LeftOutFile } from '../story/myMap.js';
import { InfoIcon } from '../ui/icons.js';
import { MemoryDialog } from '../ui/MemoryDialog.js';

/** After "Open without my files" (ui/AppStopped.tsx): the files that are not on the map, to remove or to put back. */
export function LeftOutFiles() {
  const [files, setFiles] = useState<LeftOutFile[]>([]);
  useEffect(() => { void leftOutFiles().then(setFiles); }, []);
  if (!files.length) return null;

  const close = () => setFiles([]);
  const remove = (file: LeftOutFile) => {
    setFiles((prev) => prev.filter((other) => other !== file));
    void dropLeftOut(file.number);
  };
  const putBack = () => {
    putLeftOutBack();
    window.location.reload();
  };

  return (
    <MemoryDialog title="Files not on the map" icon={<InfoIcon aria-hidden="true"/>} onClose={close}>
      <div className="mc-flow">
        <p>Atlas opened without these files. Nothing was deleted. Remove a file that stops Atlas, then put the others back.</p>
        <div className="mc-flow" role="list">
          {files.map((file) => (
            <div key={file.number} className="mc-code" role="listitem">
              <span style={{ flex: '1 1 0', overflowWrap: 'anywhere' }}>{file.fileName}</span>
              <button className="mc-secondary" type="button" aria-label={`Remove ${file.fileName}`} onClick={() => remove(file)}>Remove</button>
            </div>
          ))}
        </div>
        <button className="mc-primary" type="button" onClick={putBack}>Put back on the map</button>
        <button className="mc-secondary" type="button" onClick={close}>Not now</button>
      </div>
    </MemoryDialog>
  );
}
