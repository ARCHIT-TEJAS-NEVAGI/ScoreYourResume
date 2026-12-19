import { useState } from 'react';
import { Minus, Sparkles, TrendingDown, TrendingUp } from 'lucide-react';
import type { GenerationHistoryItem } from '../types';

interface ScoreTrendCardProps {
  generations: GenerationHistoryItem[];
}

interface DataPoint {
  id: string;
  score: number;
  label: string;
  company: string;
  dateStr: string;
}

function getToneMeta(score: number) {
  if (score >= 88) {
    return { label: 'Interview Ready', color: '#1F5143', bg: 'bg-forest-soft', border: 'border-forest-border', text: 'text-forest' };
  }
  if (score >= 74) {
    return { label: 'Strong Momentum', color: '#3B3934', bg: 'bg-linen', border: 'border-rule', text: 'text-ink' };
  }
  if (score >= 60) {
    return { label: 'Getting Close', color: '#9A6310', bg: 'bg-ochre-soft', border: 'border-ochre-border', text: 'text-ochre' };
  }
  return { label: 'Needs Polish', color: '#C24124', bg: 'bg-terracotta-soft', border: 'border-terracotta-border', text: 'text-terracotta' };
}

export function ScoreTrendCard({ generations }: ScoreTrendCardProps) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  // Chronological order (oldest -> newest) for natural left-to-right trend reading
  const points: DataPoint[] = [...generations]
    .filter((g) => g.status === 'completed' && typeof g.atsScore === 'number')
    .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime())
    .slice(-12)
    .map((g) => ({
      id: g.id,
      score: Math.max(0, Math.min(100, Math.round(g.atsScore || 0))),
      label: g.jobTitle || 'Role',
      company: g.companyName || 'Company',
      dateStr: new Date(g.createdAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }),
    }));

  // Compute recurring missing keywords across completed runs
  const missingFreq = new Map<string, { label: string; count: number }>();
  for (const g of generations) {
    if (g.status !== 'completed' || !Array.isArray(g.missingKeywords)) continue;
    for (const kw of g.missingKeywords) {
      const clean = kw.trim();
      if (!clean) continue;
      const key = clean.toLowerCase();
      const prev = missingFreq.get(key);
      if (prev) prev.count += 1;
      else missingFreq.set(key, { label: clean, count: 1 });
    }
  }
  const topMissing = Array.from(missingFreq.values())
    .sort((a, b) => b.count - a.count)
    .slice(0, 5);
  const maxMissingCount = topMissing[0]?.count || 1;

  if (points.length === 0) {
    return null;
  }

  const firstScore = points[0]!.score;
  const latestScore = points[points.length - 1]!.score;
  const delta = latestScore - firstScore;
  const avgScore = Math.round(points.reduce((sum, p) => sum + p.score, 0) / points.length);
  const latestTone = getToneMeta(latestScore);

  const headline =
    points.length === 1
      ? `Your first tailored edition scored ${latestScore}/100 — ${latestTone.label.toLowerCase()}.`
      : delta >= 5
        ? `Steady climb: up ${delta} points from your first run.`
        : delta <= -5
          ? `Latest role was a tighter match (${delta} pts) — check missing skills to close the gap.`
          : `Consistent performance around ${avgScore}/100 across your recent applications.`;

  const TrendIcon = delta > 2 ? TrendingUp : delta < -2 ? TrendingDown : Minus;

  // Responsive SVG geometry
  const W = 680;
  const H = 220;
  const padL = 40;
  const padR = 22;
  const padT = 22;
  const padB = 34;
  const innerW = W - padL - padR;
  const innerH = H - padT - padB;

  const yFor = (score: number) => padT + ((100 - score) / 100) * innerH;
  const xFor = (idx: number) =>
    points.length === 1 ? padL + innerW / 2 : padL + (idx / (points.length - 1)) * innerW;

  const coords = points.map((p, i) => ({ x: xFor(i), y: yFor(p.score), point: p }));
  const linePath = coords.map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`).join(' ');
  const areaPath =
    coords.length > 1
      ? `${linePath} L ${coords[coords.length - 1]!.x.toFixed(1)} ${(padT + innerH).toFixed(1)} L ${coords[0]!.x.toFixed(1)} ${(padT + innerH).toFixed(1)} Z`
      : '';

  const activeCoord = hoveredIdx !== null ? coords[hoveredIdx] : coords[coords.length - 1];

  return (
    <section className="paper-card rounded-2xl p-6 space-y-5">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-rule pb-4">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.14em] text-terracotta">
            <Sparkles className="w-3.5 h-3.5" />
            ATS Score Journey
          </div>
          <h2 className="font-serif text-3xl text-ink leading-tight">{headline}</h2>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <span
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border text-xs font-semibold ${latestTone.bg} ${latestTone.border} ${latestTone.text}`}
          >
            <TrendIcon className="w-3.5 h-3.5" />
            {latestTone.label}
          </span>
          {points.length > 1 && (
            <span className="font-mono text-xs font-semibold px-2.5 py-1.5 rounded-full bg-paper border border-rule text-ink">
              {delta >= 0 ? `+${delta}` : delta} pts
            </span>
          )}
        </div>
      </div>

      <div className={`grid gap-6 ${topMissing.length > 0 ? 'lg:grid-cols-12' : 'grid-cols-1'}`}>
        {/* Warm Tonal SVG Trend Chart */}
        <div className={topMissing.length > 0 ? 'lg:col-span-8' : ''}>
          <div className="rounded-xl border border-rule bg-paper/55 p-3 sm:p-4">
            <svg
              viewBox={`0 0 ${W} ${H}`}
              className="w-full h-auto overflow-visible"
              role="img"
              aria-label="ATS Score Trend over recent resume generations"
            >
              <defs>
                <linearGradient id="scoreAreaWarm" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#1F5143" stopOpacity="0.24" />
                  <stop offset="70%" stopColor="#C24124" stopOpacity="0.06" />
                  <stop offset="100%" stopColor="#F5F0E6" stopOpacity="0" />
                </linearGradient>
              </defs>

              {/* Soft horizontal comfort bands */}
              <rect
                x={padL}
                y={yFor(100)}
                width={innerW}
                height={yFor(88) - yFor(100)}
                fill="#1F5143"
                opacity="0.06"
                rx="4"
              />
              <rect
                x={padL}
                y={yFor(74)}
                width={innerW}
                height={yFor(60) - yFor(74)}
                fill="#9A6310"
                opacity="0.06"
              />

              {/* Subtle grid ticks */}
              {[0, 25, 50, 75, 100].map((tick) => (
                <g key={tick}>
                  <line
                    x1={padL}
                    x2={padL + innerW}
                    y1={yFor(tick)}
                    y2={yFor(tick)}
                    stroke="#DDD4C3"
                    strokeDasharray={tick === 75 ? '4 4' : undefined}
                    strokeWidth="1"
                  />
                  <text
                    x={padL - 8}
                    y={yFor(tick) + 3.5}
                    textAnchor="end"
                    fontSize="10"
                    fill="#666157"
                    fontFamily="'JetBrains Mono', monospace"
                  >
                    {tick}
                  </text>
                </g>
              ))}

              {/* Band labels on right */}
              <text
                x={padL + innerW - 4}
                y={yFor(94) + 3}
                textAnchor="end"
                fontSize="9"
                fill="#1F5143"
                opacity="0.75"
                fontFamily="'JetBrains Mono', monospace"
              >
                INTERVIEW READY
              </text>

              {/* Filled area */}
              {areaPath && <path d={areaPath} fill="url(#scoreAreaWarm)" />}

              {/* Main trend line */}
              {coords.length > 1 && (
                <path
                  d={linePath}
                  fill="none"
                  stroke="#1F5143"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              )}

              {/* Interactive points */}
              {coords.map((c, idx) => {
                const isActive =
                  hoveredIdx === idx || (hoveredIdx === null && idx === coords.length - 1);
                const meta = getToneMeta(c.point.score);
                return (
                  <g
                    key={c.point.id}
                    className="cursor-pointer"
                    onMouseEnter={() => setHoveredIdx(idx)}
                    onMouseLeave={() => setHoveredIdx(null)}
                  >
                    <circle cx={c.x} cy={c.y} r="14" fill="transparent" />
                    {isActive && (
                      <circle cx={c.x} cy={c.y} r="9" fill={meta.color} opacity="0.16" />
                    )}
                    <circle
                      cx={c.x}
                      cy={c.y}
                      r={isActive ? 5.5 : 4}
                      fill="#FFFDFA"
                      stroke={meta.color}
                      strokeWidth="2.5"
                    />
                    <text
                      x={c.x}
                      y={H - 12}
                      textAnchor="middle"
                      fontSize="10"
                      fill={isActive ? '#161614' : '#666157'}
                      fontWeight={isActive ? '700' : '400'}
                      fontFamily="'JetBrains Mono', monospace"
                    >
                      {c.point.dateStr}
                    </text>
                  </g>
                );
              })}
            </svg>

            {/* Human-friendly active point caption */}
            {activeCoord && (
              <div className="mt-2 pt-3 border-t border-rule/80 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-ink-soft">
                  <strong className="text-ink">{activeCoord.point.label}</strong> at{' '}
                  <strong className="text-ink">{activeCoord.point.company}</strong>{' '}
                  <span className="text-ink-muted">({activeCoord.point.dateStr})</span>
                </span>
                <span className="font-mono font-bold text-ink">
                  {activeCoord.point.score}/100 · {getToneMeta(activeCoord.point.score).label}
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Recurring Missing Skills */}
        {topMissing.length > 0 && (
          <div className="lg:col-span-4 rounded-xl border border-rule bg-cream p-4 space-y-3">
            <div>
              <h3 className="text-xs font-mono uppercase tracking-[0.12em] text-ink-muted">
                Skills Worth Adding Next
              </h3>
              <p className="text-xs text-ink-muted mt-0.5 leading-relaxed">
                Most common gaps spotted across your recent job descriptions.
              </p>
            </div>
            <div className="space-y-2.5">
              {topMissing.map((item) => (
                <div key={item.label} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-ink truncate pr-2">{item.label}</span>
                    <span className="font-mono text-[11px] text-ochre shrink-0">
                      {item.count} {item.count === 1 ? 'role' : 'roles'}
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-paper overflow-hidden border border-rule/60">
                    <div
                      className="h-full rounded-full bg-ochre/80"
                      style={{ width: `${Math.max(18, Math.round((item.count / maxMissingCount) * 100))}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
