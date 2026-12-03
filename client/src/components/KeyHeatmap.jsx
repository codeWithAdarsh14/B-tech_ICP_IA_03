import React, { useMemo, useState } from 'react';

const KEYBOARD_ROWS = [
  [
    { key: '1', label: '1' },
    { key: '2', label: '2' },
    { key: '3', label: '3' },
    { key: '4', label: '4' },
    { key: '5', label: '5' },
    { key: '6', label: '6' },
    { key: '7', label: '7' },
    { key: '8', label: '8' },
    { key: '9', label: '9' },
    { key: '0', label: '0' },
    { key: '-', label: '-' },
    { key: '=', label: '=' },
  ],
  [
    { key: 'q', label: 'Q' },
    { key: 'w', label: 'W' },
    { key: 'e', label: 'E' },
    { key: 'r', label: 'R' },
    { key: 't', label: 'T' },
    { key: 'y', label: 'Y' },
    { key: 'u', label: 'U' },
    { key: 'i', label: 'I' },
    { key: 'o', label: 'O' },
    { key: 'p', label: 'P' },
  ],
  [
    { key: 'a', label: 'A' },
    { key: 's', label: 'S' },
    { key: 'd', label: 'D' },
    { key: 'f', label: 'F' },
    { key: 'g', label: 'G' },
    { key: 'h', label: 'H' },
    { key: 'j', label: 'J' },
    { key: 'k', label: 'K' },
    { key: 'l', label: 'L' },
    { key: ';', label: ';' },
    { key: "'", label: "'" },
  ],
  [
    { key: 'z', label: 'Z' },
    { key: 'x', label: 'X' },
    { key: 'c', label: 'C' },
    { key: 'v', label: 'V' },
    { key: 'b', label: 'B' },
    { key: 'n', label: 'N' },
    { key: 'm', label: 'M' },
    { key: ',', label: ',' },
    { key: '.', label: '.' },
    { key: '/', label: '/' },
  ],
  [{ key: ' ', label: 'SPACE', wide: true }],
];

function formatKeyLabel(ch) {
  if (ch === ' ') return 'Space';
  return ch;
}

function aggregateByBaseKey(keyStats = {}) {
  const aggregated = {};

  Object.entries(keyStats).forEach(([rawKey, stat]) => {
    if (!stat || typeof stat !== 'object') return;
    const baseKey = rawKey === ' ' ? ' ' : rawKey.toLowerCase();
    const prev = aggregated[baseKey] || {
      key: baseKey,
      attempts: 0,
      correct: 0,
      errors: 0,
      mistypedAs: {},
    };

    const nextMistyped = { ...prev.mistypedAs };
    Object.entries(stat.mistypedAs || {}).forEach(([wrong, count]) => {
      nextMistyped[wrong] = (nextMistyped[wrong] || 0) + (Number(count) || 0);
    });

    aggregated[baseKey] = {
      key: baseKey,
      attempts: prev.attempts + (stat.attempts || 0),
      correct: prev.correct + (stat.correct || 0),
      errors: prev.errors + (stat.errors || 0),
      mistypedAs: nextMistyped,
    };
  });

  Object.values(aggregated).forEach((entry) => {
    entry.accuracy =
      entry.attempts > 0 ? Math.round((entry.correct / entry.attempts) * 1000) / 10 : 100;
  });

  return aggregated;
}

function getHeatTone(stat) {
  if (!stat || stat.attempts === 0) return 'idle';
  if (stat.accuracy >= 96) return 'great';
  if (stat.accuracy >= 88) return 'good';
  if (stat.accuracy >= 75) return 'warn';
  return 'bad';
}

export function KeyHeatmap({
  keyStats = {},
  title = 'Key Accuracy Heatmap',
  subtitle = 'Per-key accuracy and most frequently mistyped characters.',
}) {
  const [selectedKey, setSelectedKey] = useState(null);

  const normalizedMap = useMemo(() => aggregateByBaseKey(keyStats), [keyStats]);

  const topMistyped = useMemo(() => {
    return Object.values(normalizedMap)
      .filter((item) => item.errors > 0)
      .sort((a, b) => {
        if (b.errors !== a.errors) return b.errors - a.errors;
        return a.accuracy - b.accuracy;
      })
      .slice(0, 8);
  }, [normalizedMap]);

  const totalAttempts = useMemo(
    () => Object.values(normalizedMap).reduce((sum, item) => sum + item.attempts, 0),
    [normalizedMap]
  );

  const activeStat = selectedKey ? normalizedMap[selectedKey] || { key: selectedKey, attempts: 0, correct: 0, errors: 0, accuracy: 100, mistypedAs: {} } : null;

  return (
    <section className="tr-card tr-key-heatmap" aria-label={title}>
      <div className="tr-key-heatmap__header">
        <div>
          <h3 className="tr-card-title">{title}</h3>
          <p className="tr-muted">{subtitle}</p>
        </div>

        <div className="tr-key-legend" aria-label="Accuracy color legend">
          <span className="tr-legend-chip tr-legend-chip--great">96–100%</span>
          <span className="tr-legend-chip tr-legend-chip--good">88–95%</span>
          <span className="tr-legend-chip tr-legend-chip--warn">75–87%</span>
          <span className="tr-legend-chip tr-legend-chip--bad">&lt;75%</span>
        </div>
      </div>

      {totalAttempts === 0 ? (
        <div className="tr-empty-inline">
          Complete a race to generate your per-key accuracy heatmap and mistype analysis.
        </div>
      ) : (
        <>
          <div className="tr-keyboard" role="group" aria-label="QWERTY accuracy heatmap">
            {KEYBOARD_ROWS.map((row, rowIndex) => (
              <div key={rowIndex} className={`tr-keyboard__row tr-keyboard__row--${rowIndex}`}>
                {row.map((cell) => {
                  const stat = normalizedMap[cell.key];
                  const tone = getHeatTone(stat);
                  const isSelected = selectedKey === cell.key;

                  return (
                    <button
                      key={cell.key}
                      type="button"
                      onClick={() => setSelectedKey(cell.key)}
                      className={`tr-keycap tr-keycap--${tone} ${
                        cell.wide ? 'tr-keycap--wide' : ''
                      } ${isSelected ? 'is-selected' : ''}`}
                      title={
                        stat
                          ? `${cell.label}: ${stat.accuracy}% accuracy (${stat.errors} errors / ${stat.attempts} hits)`
                          : `${cell.label}: No hits recorded`
                      }
                    >
                      <span className="tr-keycap__label">{cell.label}</span>
                      {stat && stat.attempts > 0 && (
                        <span className="tr-keycap__acc">{Math.round(stat.accuracy)}%</span>
                      )}
                    </button>
                  );
                })}
              </div>
            ))}
          </div>

          <div className="tr-key-heatmap__bottom">
            <div className="tr-mistyped-panel">
              <h4>Frequently Mistyped Keys</h4>
              {topMistyped.length === 0 ? (
                <p className="tr-muted">Zero mistyped keys recorded. Clean accuracy!</p>
              ) : (
                <div className="tr-mistyped-list">
                  {topMistyped.map((item) => {
                    const topWrong = Object.entries(item.mistypedAs || {}).sort(
                      (a, b) => b[1] - a[1]
                    )[0];

                    return (
                      <button
                        key={item.key}
                        type="button"
                        className="tr-mistyped-chip"
                        onClick={() => setSelectedKey(item.key)}
                      >
                        <span className="tr-mistyped-chip__key">{formatKeyLabel(item.key)}</span>
                        <span className="tr-mistyped-chip__meta">
                          {item.errors} err · {item.accuracy}%
                          {topWrong ? ` (→ ${formatKeyLabel(topWrong[0])})` : ''}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {activeStat && (
              <div className="tr-key-inspector">
                <h4>Key Details: {formatKeyLabel(activeStat.key)}</h4>
                <div className="tr-key-inspector__metrics">
                  <span>Attempts: <strong>{activeStat.attempts}</strong></span>
                  <span>Correct: <strong>{activeStat.correct}</strong></span>
                  <span>Errors: <strong>{activeStat.errors}</strong></span>
                  <span>Accuracy: <strong>{activeStat.accuracy}%</strong></span>
                </div>
                {Object.keys(activeStat.mistypedAs || {}).length > 0 && (
                  <p className="tr-muted">
                    Mistyped as:{' '}
                    {Object.entries(activeStat.mistypedAs)
                      .sort((a, b) => b[1] - a[1])
                      .slice(0, 4)
                      .map(([k, count]) => `"${formatKeyLabel(k)}" (${count}x)`)
                      .join(', ')}
                  </p>
                )}
              </div>
            )}
          </div>
        </>
      )}
    </section>
  );
}

export default KeyHeatmap;
