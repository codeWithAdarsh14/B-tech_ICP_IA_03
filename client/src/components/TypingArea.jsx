import React, { useEffect, useMemo, useRef, useState } from 'react';

function formatElapsed(ms) {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function TypingArea({
  targetText = '',
  typedText = '',
  charStates = [],
  netWpm = 0,
  grossWpm = 0,
  accuracy = 100,
  progress = 0,
  errorCount = 0,
  elapsedMs = 0,
  isEnabled = false,
  isCompleted = false,
  pasteWarning = false,
  onKeyDown,
  onInputChange,
  onPaste,
}) {
  const inputRef = useRef(null);
  const [isFocused, setIsFocused] = useState(false);

  const targetChars = useMemo(
    () => (typeof targetText === 'string' ? Array.from(targetText) : []),
    [targetText]
  );

  useEffect(() => {
    if (isEnabled && !isCompleted && inputRef.current) {
      inputRef.current.focus({ preventScroll: true });
    }
  }, [isEnabled, isCompleted]);

  const handleContainerClick = () => {
    if (isEnabled && !isCompleted && inputRef.current) {
      inputRef.current.focus({ preventScroll: true });
    }
  };

  return (
    <section className="tr-card tr-typing" aria-label="Typing arena">
      <div className="tr-typing__hud">
        <div className="tr-hud-item">
          <span className="tr-hud-label">Net WPM</span>
          <strong className="tr-hud-value tr-hud-value--primary">{Math.round(netWpm)}</strong>
        </div>
        <div className="tr-hud-item">
          <span className="tr-hud-label">Raw WPM</span>
          <strong className="tr-hud-value">{Math.round(grossWpm)}</strong>
        </div>
        <div className="tr-hud-item">
          <span className="tr-hud-label">Accuracy</span>
          <strong className="tr-hud-value tr-hud-value--success">{accuracy.toFixed(1)}%</strong>
        </div>
        <div className="tr-hud-item">
          <span className="tr-hud-label">Errors</span>
          <strong
            className={`tr-hud-value ${errorCount > 0 ? 'tr-hud-value--danger' : ''}`}
          >
            {errorCount}
          </strong>
        </div>
        <div className="tr-hud-item">
          <span className="tr-hud-label">Progress</span>
          <strong className="tr-hud-value">{Math.round(progress)}%</strong>
        </div>
        <div className="tr-hud-item">
          <span className="tr-hud-label">Time</span>
          <strong className="tr-hud-value">{formatElapsed(elapsedMs)}</strong>
        </div>
      </div>

      {pasteWarning && (
        <div className="tr-banner tr-banner--warn" role="alert">
          Pasting is disabled during live races and flagged by anti-cheat telemetry.
        </div>
      )}

      <div
        className={`tr-typing__box ${isEnabled ? 'is-active' : 'is-locked'} ${
          isFocused ? 'is-focused' : ''
        } ${isCompleted ? 'is-complete' : ''}`}
        onClick={handleContainerClick}
      >
        <input
          ref={inputRef}
          type="text"
          className="tr-typing__hidden-input"
          value={typedText}
          onKeyDown={onKeyDown}
          onChange={onInputChange}
          onPaste={onPaste}
          onFocus={() => setIsFocused(true)}
          onBlur={() => setIsFocused(false)}
          disabled={!isEnabled || isCompleted}
          autoCapitalize="off"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          aria-label="Type the race passage"
        />

        <div className="tr-typing__passage" aria-live="off">
          {targetChars.map((ch, index) => {
            const state = charStates[index] || 'upcoming';
            const displayChar = ch === ' ' && state === 'incorrect' ? '·' : ch;
            return (
              <span key={index} className={`tr-char tr-char--${state}`}>
                {displayChar}
              </span>
            );
          })}
        </div>

        {isEnabled && !isCompleted && !isFocused && (
          <div className="tr-typing__focus-overlay">
            <span>Click or tap here to focus and continue typing</span>
          </div>
        )}

        {isCompleted && (
          <div className="tr-typing__complete-banner">
            Passage complete! Waiting for remaining racers or final server verification...
          </div>
        )}
      </div>

      <div className="tr-typing__footer">
        <span className="tr-muted">
          {isCompleted
            ? 'All characters verified locally. Authoritative score comes from the server.'
            : isEnabled
              ? 'Type the highlighted passage cleanly. Use Backspace to fix mistakes.'
              : 'Typing unlocks automatically when the synchronized countdown ends.'}
        </span>
      </div>
    </section>
  );
}

export default TypingArea;
