import { useEffect, useRef } from 'react';

const STARS = 320;

/** Fixed starfield behind everything. It never moves, so it is drawn once per window size. */
export function Starfield() {
  const ref = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const c = ref.current;
    const x = c?.getContext('2d');
    if (!c || !x) return;
    const stars = Array.from({ length: STARS }, () => ({ x: Math.random(), y: Math.random(), r: Math.random() * 1.3 + 0.2, a: Math.random() * 0.5 + 0.15 }));
    const draw = () => {
      const w = c.width = innerWidth;
      const h = c.height = innerHeight;
      for (const s of stars.slice(0, Math.floor((w * h) / 6000))) {
        x.globalAlpha = s.a;
        x.fillStyle = s.r > 1 ? '#bfeaf0' : '#8fd6d0';
        x.beginPath();
        x.arc(s.x * w, s.y * h, s.r, 0, 7);
        x.fill();
      }
    };
    draw();
    addEventListener('resize', draw);
    return () => removeEventListener('resize', draw);
  }, []);
  return <canvas ref={ref} className="atlas-stars" aria-hidden="true" />;
}
