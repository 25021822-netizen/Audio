import { useEffect, useRef } from 'react';

interface AudioVisualizerProps {
  analyser: AnalyserNode | null;
  isPlaying: boolean;
}

export function AudioVisualizer({ analyser, isPlaying }: AudioVisualizerProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const smoothedRef = useRef<Float32Array>(new Float32Array(48));

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let animationId = 0;
    const barCount = 48;
    const dataArray = analyser ? new Uint8Array(analyser.frequencyBinCount) : null;

    const renderFrame = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const rect = canvas.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) {
        animationId = requestAnimationFrame(renderFrame);
        return;
      }

      const targetWidth = Math.floor(rect.width * dpr);
      const targetHeight = Math.floor(rect.height * dpr);
      if (canvas.width !== targetWidth || canvas.height !== targetHeight) {
        canvas.width = targetWidth;
        canvas.height = targetHeight;
      }

      ctx.clearRect(0, 0, canvas.width, canvas.height);

      if (analyser && dataArray && isPlaying) {
        analyser.getByteFrequencyData(dataArray);
      }

      const paddingX = 2 * dpr;
      const usableWidth = canvas.width - paddingX * 2;
      const gap = Math.max(2 * dpr, usableWidth * 0.008);
      const barWidth = Math.max(2 * dpr, (usableWidth - gap * (barCount - 1)) / barCount);
      const maxBarHeight = canvas.height - 6 * dpr;

      for (let i = 0; i < barCount; i++) {
        let targetVal = 0.06;

        if (isPlaying && analyser && dataArray && !prefersReducedMotion) {
          // Logarithmic-leaning mapping across useful audible bins
          const binIndex = Math.min(
            dataArray.length - 1,
            Math.floor(Math.pow(i / barCount, 1.35) * (dataArray.length * 0.72))
          );
          const raw = dataArray[binIndex] / 255;
          targetVal = Math.max(0.07, raw);
        } else if (isPlaying && prefersReducedMotion) {
          targetVal = 0.25;
        }

        const prev = smoothedRef.current[i] ?? 0.06;
        const speed = targetVal > prev ? 0.36 : 0.14;
        const next = prev + (targetVal - prev) * speed;
        smoothedRef.current[i] = next;

        const barHeight = Math.max(3 * dpr, next * maxBarHeight);
        const x = paddingX + i * (barWidth + gap);
        const y = canvas.height - barHeight;

        const intensity = Math.min(1, next * 1.15);
        if (isPlaying) {
          const r = Math.round(156 + (229 - 156) * intensity);
          const g = Math.round(163 + (169 - 163) * intensity);
          const b = Math.round(175 + (60 - 175) * intensity);
          ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${0.35 + intensity * 0.65})`;
        } else {
          ctx.fillStyle = 'rgba(255, 255, 255, 0.12)';
        }

        const radius = Math.min(barWidth / 2, 2.5 * dpr);
        ctx.beginPath();
        ctx.roundRect(x, y, barWidth, barHeight, radius);
        ctx.fill();
      }

      if (isPlaying || smoothedRef.current.some((v) => v > 0.075)) {
        animationId = requestAnimationFrame(renderFrame);
      }
    };

    renderFrame();

    return () => {
      cancelAnimationFrame(animationId);
    };
  }, [analyser, isPlaying]);

  return (
    <div className="w-full h-14 flex items-end" aria-hidden="true">
      <canvas ref={canvasRef} className="w-full h-full block" />
    </div>
  );
}
