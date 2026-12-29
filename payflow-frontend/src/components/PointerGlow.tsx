import { useEffect, useRef } from 'react';

// A soft light behind the page content that follows the mouse. It eases
// towards the pointer on every frame, so the motion stays smooth, and fades
// when the mouse leaves the window. Off for touch screens and reduced motion.
export default function PointerGlow() {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const glow = ref.current;
    if (!glow) return;
    if (
      !window.matchMedia('(pointer: fine)').matches ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    )
      return;

    const target = { x: window.innerWidth / 2, y: window.innerHeight / 2 };
    const now = { ...target };
    let frame = 0;

    const step = () => {
      now.x += (target.x - now.x) * 0.12;
      now.y += (target.y - now.y) * 0.12;
      glow.style.setProperty('--pf-mx', `${now.x}px`);
      glow.style.setProperty('--pf-my', `${now.y}px`);
      const settled =
        Math.abs(target.x - now.x) < 0.5 && Math.abs(target.y - now.y) < 0.5;
      frame = settled ? 0 : requestAnimationFrame(step);
    };
    const move = (e: PointerEvent) => {
      target.x = e.clientX;
      target.y = e.clientY;
      glow.style.opacity = '1';
      if (!frame) frame = requestAnimationFrame(step);
    };
    const leave = () => {
      glow.style.opacity = '0';
    };

    const root = document.documentElement;
    window.addEventListener('pointermove', move, { passive: true });
    root.addEventListener('pointerleave', leave);
    return () => {
      window.removeEventListener('pointermove', move);
      root.removeEventListener('pointerleave', leave);
      cancelAnimationFrame(frame);
    };
  }, []);

  return <div ref={ref} className="pf-pointer-glow" aria-hidden="true" />;
}
