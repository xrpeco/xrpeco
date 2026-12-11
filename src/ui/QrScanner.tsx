import { fbs } from 'fbtee';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { Button } from './Button.tsx';
import { TextArea } from './Input.tsx';

// Outside the component: the React Compiler cannot compile a component that holds an `import()`.
const loadScanner = () => import('qr-scanner').then(({ default: Scanner }) => Scanner);

// Without a camera (denied, or a desktop) the same text can be pasted, so every flow still works.
export default function QrScanner({ onScan }: { onScan: (text: string) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  // One state: a failed camera is not scanning, and pressing Scan again clears the old warning.
  const [mode, setMode] = useState<'failed' | 'idle' | 'scanning'>('idle');
  const [pasted, setPasted] = useState('');
  const handleScan = useEffectEvent(onScan);

  useEffect(() => {
    if (mode !== 'scanning' || !video.current) {
      return;
    }

    let stopped = false;
    let destroy = () => {};
    const element = video.current;
    loadScanner().then(
      (Scanner) => {
        if (stopped) {
          return;
        }

        const scanner = new Scanner(
          element,
          (result) => {
            setMode('idle');
            handleScan(result.data.trim());
          },
          { highlightScanRegion: true, returnDetailedScanResult: true },
        );

        destroy = () => scanner.destroy();
        scanner.start().catch(() => {
          setMode('failed');
        });
      },
      // The scanner's chunk did not load: the pasted code still works.
      () => {
        if (!stopped) {
          setMode('failed');
        }
      },
    );

    return () => {
      stopped = true;
      destroy();
    };
  }, [mode]);

  return (
    <div className="flex flex-col gap-4">
      {mode === 'scanning' ? (
        // A camera preview with no sound: there is nothing to caption.
        // react-doctor-disable-next-line react-doctor/media-has-caption
        <video
          className="aspect-square w-full max-w-sm rounded-box bg-black object-cover"
          ref={video}
        />
      ) : (
        <Button onClick={() => setMode('scanning')} variant="soft">
          <fbt desc="Scanner: start camera">Scan a QR code</fbt>
        </Button>
      )}
      {mode === 'failed' ? (
        <div className="alert alert-soft text-sm alert-warning" role="alert">
          <fbt desc="Scanner: camera unavailable">
            The camera is unavailable. Paste the code instead.
          </fbt>
        </div>
      ) : null}
      <form
        className="flex flex-col gap-2"
        onSubmit={(event) => {
          event.preventDefault();

          if (pasted.trim()) {
            onScan(pasted.trim());
            setPasted('');
          }
        }}
      >
        <TextArea
          aria-label={fbs('Paste a code', 'Scanner: paste field label')}
          className="min-h-16 font-mono text-xs"
          onChange={(e) => setPasted(e.target.value)}
          placeholder={fbs('…or paste the code here', 'Scanner: paste placeholder')}
          value={pasted}
        />
        <Button disabled={!pasted.trim()} size="sm" type="submit" variant="outline">
          <fbt desc="Scanner: read pasted code">Read</fbt>
        </Button>
      </form>
    </div>
  );
}
