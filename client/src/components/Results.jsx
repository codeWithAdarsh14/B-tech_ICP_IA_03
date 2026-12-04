import React from 'react';

function formatDuration(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return '—';
  return `${(ms / 1000).toFixed(2)}s`;
}

function placeLabel(place) {
  return place ? `#${place}` : '—';
}

function BarCompare({ title, field, results, suffix = '' }) {
  const max = Math.max(1, ...results.map((row) => Number(row[field]) || 0));
  return (
    <div className="tr-compare-card">
      <h3>{title}</h3>
      {results.map((row) => {
        const value = Number(row[field]) || 0;
        return (
          <div className="tr-compare-row" key={`${field}-${row.userId}`}>
            <span title={row.username}>{row.username}</span>
            <div className="tr-compare-track"><i style={{ width: `${Math.max(2, (value / max) * 100)}%` }} /></div>
            <strong>{value.toFixed(field === 'accuracy' ? 1 : 0)}{suffix}</strong>
          </div>
        );
      })}
    </div>
  );
}

export function Results({ resultsPayload = null, localUserId = null, onPlayAgain = null, onBackToLobby = null, isActionLoading = false }) {
  const results = Array.isArray(resultsPayload?.results) ? resultsPayload.results : [];
  const winner = results.find((entry) => entry.place === 1) || results[0] || null;
  const tiedFirst = results.filter((entry) => entry.place === winner?.place).length > 1;
  const selfResult = results.find((entry) => localUserId && String(entry.userId) === String(localUserId));

  return (
    <section className="tr-card tr-results" aria-label="Race results">
      <div className="tr-results__header">
        <div><span className="tr-eyebrow">Official Server Standings</span><h2 className="tr-results__title">Race Complete</h2>
          {resultsPayload?.roomCode && <p className="tr-muted">Room {resultsPayload.roomCode}</p>}</div>
        <div className="tr-results__actions">
          {onPlayAgain && <button type="button" className="tr-btn tr-btn-primary" onClick={onPlayAgain} disabled={isActionLoading}>{isActionLoading ? 'Preparing room…' : 'RACE AGAIN'}</button>}
          {onBackToLobby && <button type="button" className="tr-btn tr-btn-secondary" onClick={onBackToLobby} disabled={isActionLoading}>Return to Lobby</button>}
        </div>
      </div>

      {winner && <div className="tr-winner-card">
        {winner.avatar ? <img src={winner.avatar} alt="" /> : <span className="tr-winner-card__trophy" aria-hidden="true">🏆</span>}
        <div><span className="tr-eyebrow">{tiedFirst ? 'Top place tie' : 'Race winner'}</span><h3>{tiedFirst ? `${winner.username} and others` : winner.username}</h3>
          <p>{Number(winner.netWpm || 0).toFixed(1)} Net WPM · {Number(winner.accuracy || 0).toFixed(1)}% accuracy · {formatDuration(winner.timeMs)}</p></div>
      </div>}

      {selfResult?.isPersonalBest && <div className="tr-banner tr-banner--info" role="status">Personal best achieved{Object.entries(selfResult.personalBests || {}).filter(([, value]) => value).map(([key]) => ` · ${key}`).join('')}.</div>}
      {selfResult?.newAchievements?.length > 0 && <div className="tr-achievement-notice" role="status"><strong>Achievement unlocked</strong>{selfResult.newAchievements.map((item) => <span key={item.key}>{item.title}</span>)}</div>}

      {!results.length ? <div className="tr-empty-inline">No finalized results reported yet.</div> : <>
        {selfResult && <div className="tr-results__summary-grid">
          <div className="tr-summary-tile"><span className="tr-summary-tile__label">Placement</span><strong className="tr-summary-tile__value">{placeLabel(selfResult.place)}</strong></div>
          <div className="tr-summary-tile"><span className="tr-summary-tile__label">Net / Raw WPM</span><strong className="tr-summary-tile__value tr-text-primary">{Number(selfResult.netWpm || 0).toFixed(1)} / {Number(selfResult.grossWpm || 0).toFixed(1)}</strong></div>
          <div className="tr-summary-tile"><span className="tr-summary-tile__label">Accuracy</span><strong className="tr-summary-tile__value tr-text-success">{Number(selfResult.accuracy || 0).toFixed(1)}%</strong></div>
          <div className="tr-summary-tile"><span className="tr-summary-tile__label">Score</span><strong className="tr-summary-tile__value">{selfResult.score ?? 0}</strong></div>
        </div>}

        <div className="tr-table-wrap"><table className="tr-table"><thead><tr><th>Rank</th><th>Player</th><th>Net WPM</th><th>Raw WPM</th><th>Accuracy</th><th>Errors</th><th>Time</th><th>Score</th></tr></thead>
          <tbody>{results.map((entry) => {
            const isSelf = localUserId && String(entry.userId) === String(localUserId);
            const tone = entry.place === 1 ? 'gold' : entry.place === 2 ? 'silver' : entry.place === 3 ? 'bronze' : 'neutral';
            return <tr key={entry.userId} className={isSelf ? 'tr-table__row--self' : ''}>
              <td><span className={`tr-rank-pill tr-rank-pill--${tone}`}>{placeLabel(entry.place)}</span></td>
              <td><div className="tr-racer-cell">{entry.avatar && <img className="tr-player-avatar" src={entry.avatar} alt="" />}<strong>{entry.username || 'Player'}</strong>{isSelf && <span className="tr-badge tr-badge--self">YOU</span>}{entry.isGuest && <span className="tr-badge tr-badge--muted">GUEST</span>}</div></td>
              <td>{Number(entry.netWpm || 0).toFixed(1)}</td><td>{Number(entry.grossWpm || 0).toFixed(1)}</td><td>{Number(entry.accuracy || 0).toFixed(1)}%</td>
              <td>{entry.errors ?? entry.totalErrors ?? 0}</td><td>{formatDuration(entry.timeMs)}</td><td>{entry.score ?? 0}</td>
            </tr>;
          })}</tbody></table></div>

        <div className="tr-results__comparisons"><BarCompare title="Net WPM comparison" field="netWpm" results={results} /><BarCompare title="Accuracy comparison" field="accuracy" results={results} suffix="%" /><BarCompare title="Errors comparison" field="errors" results={results} /><BarCompare title="Completion time comparison" field="timeMs" results={results} suffix="ms" /></div>

        <div className="tr-report-grid"><h3 className="tr-report-grid__title">Individual player reports</h3>{results.map((entry) => <details className="tr-player-report" key={`report-${entry.userId}`} open={String(entry.userId) === String(localUserId)}>
          <summary>{placeLabel(entry.place)} · {entry.username || 'Player'} — {Number(entry.netWpm || 0).toFixed(1)} WPM</summary>
          <div className="tr-player-report__body"><span>Raw WPM <b>{Number(entry.grossWpm || 0).toFixed(1)}</b></span><span>Accuracy <b>{Number(entry.accuracy || 0).toFixed(1)}%</b></span><span>Characters <b>{entry.typedCharacters ?? entry.totalCharacters ?? 0}</b></span><span>Correct <b>{entry.correctCharacters ?? 0}</b></span><span>Incorrect <b>{entry.incorrectCharacters ?? 0}</b></span><span>Total errors <b>{entry.totalErrors ?? entry.errors ?? 0}</b></span><span>Words <b>{entry.wordsCompleted ?? 0}</b></span><span>Duration <b>{formatDuration(entry.timeMs)}</b></span><span>Finished at <b>{entry.completedAt ? new Date(entry.completedAt).toLocaleTimeString() : '—'}</b></span><span>Status <b>{entry.completionStatus || (entry.isFinished ? 'Completed' : 'Did not finish')}</b></span><span>Score <b>{entry.score ?? 0}</b></span><span>Personal best <b>{entry.isPersonalBest ? 'Yes' : 'No'}</b></span></div>
          {entry.flagged && <p className="tr-muted">Result is flagged for review.</p>}
        </details>)}</div>
      </>}
    </section>
  );
}

export default Results;
