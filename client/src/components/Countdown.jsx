import React from 'react';

export function Countdown({
  countdownMsLeft = 0,
  targetText = '',
  rttMs = null,
  isSynced = false,
}) {
  const secondsLeft = Math.max(0, Math.ceil(countdownMsLeft / 1000));
  const label = secondsLeft > 0 ? String(secondsLeft) : 'GO!';
  const preview =
    targetText.length > 110 ? `${targetText.slice(0, 110)}...` : targetText;

  return (
    <section className="tr-card tr-countdown" aria-live="assertive" aria-label="Race countdown">
      <div className="tr-countdown__ring">
        <span className="tr-countdown__number">{label}</span>
      </div>

      <div className="tr-countdown__info">
        <h2 className="tr-countdown__title">
          {secondsLeft > 0 ? 'Get Ready to Type' : 'Race Started!'}
        </h2>
        <p className="tr-muted">
          Synchronized server start{' '}
          {isSynced && typeof rttMs === 'number' ? `(RTT ~${rttMs} ms)` : '(syncing clock...)'}
        </p>

        {preview && (
          <div className="tr-countdown__preview">
            <span className="tr-countdown__preview-label">Passage Preview</span>
            <p>{preview}</p>
          </div>
        )}
      </div>
    </section>
  );
}

export default Countdown;
