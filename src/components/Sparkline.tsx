interface SparklineProps {
  values: number[];
  max: number;
  strokeClass?: string;
  fillClass?: string;
  height?: number;
}

export function Sparkline({
  values,
  max,
  strokeClass = 'stroke-emerald-500',
  fillClass = 'fill-emerald-500/12',
  height = 36,
}: SparklineProps) {
  const width = 140;
  const safeMax = Math.max(max, 1);
  const data = values.length > 1 ? values : [0, values[0] ?? 0];

  const points = data.map((val, idx) => {
    const x = (idx / Math.max(data.length - 1, 1)) * width;
    const clamped = Math.max(0, Math.min(safeMax, val));
    const y = height - 2 - (clamped / safeMax) * (height - 4);
    return { x, y };
  });

  const linePath = points
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
    .join(' ');
  const areaPath = `${linePath} L ${width} ${height} L 0 ${height} Z`;

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className="w-full h-9 overflow-visible"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <path d={areaPath} className={fillClass} />
      <path
        d={linePath}
        fill="none"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
        className={strokeClass}
      />
    </svg>
  );
}
