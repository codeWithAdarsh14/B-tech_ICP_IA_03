import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { statsApi } from '../services/apiClient';

export function RaceHistoryPage() {
  const [history, setHistory] = useState(null);
  const [report, setReport] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const load = useCallback(async () => {
    setLoading(true); setError('');
    try { setHistory(await statsApi.getMyRaceHistory({ page, limit: 20 })); }
    catch (err) { setError(err.message || 'Could not load race history.'); }
    finally { setLoading(false); }
  }, [page]);
  useEffect(() => { load(); }, [load]);
  const openReport = async (raceId) => {
    try { setReport(await statsApi.getMyRaceReport(raceId)); setError(''); }
    catch (err) { setError(err.message || 'Could not load race report.'); }
  };
  return <main className="tr-page"><div className="tr-arena-header"><div><span className="tr-eyebrow">Your Competition Record</span><h1>Race History</h1><p className="tr-muted">Completed and abandoned races saved to your account.</p></div><Link className="tr-btn tr-btn-secondary" to="/profile">Back to Profile</Link></div>
    {error && <div className="tr-banner tr-banner--error" role="alert">{error}</div>}
    <section className="tr-card">{loading ? <div className="tr-state-box" role="status">Loading race history…</div> : !history?.entries?.length ? <div className="tr-state-box">No saved races yet. Complete a race to start your history.</div> : <><div className="tr-table-wrap"><table className="tr-table"><thead><tr><th>Date</th><th>Room</th><th>Place</th><th>Net WPM</th><th>Accuracy</th><th>Score</th><th>Report</th></tr></thead><tbody>{history.entries.map((row, index) => <tr key={`${row.raceId}-${index}`}><td>{row.completedAt ? new Date(row.completedAt).toLocaleString() : '—'}</td><td>{row.roomCode || '—'}</td><td>{row.placement ? `#${row.placement}` : '—'}</td><td>{Number(row.netWpm || 0).toFixed(1)}</td><td>{Number(row.accuracy || 0).toFixed(1)}%</td><td>{row.score || 0}</td><td><button className="tr-btn tr-btn-sm tr-btn-secondary" type="button" disabled={!row.raceId} onClick={() => openReport(row.raceId)}>View race</button></td></tr>)}</tbody></table></div><div className="tr-pagination"><span className="tr-muted">Page {history.pagination?.page || page} of {history.pagination?.totalPages || 1}</span><div className="tr-pagination__actions"><button className="tr-btn tr-btn-sm tr-btn-secondary" type="button" disabled={page <= 1} onClick={() => setPage((value) => value - 1)}>Previous</button><button className="tr-btn tr-btn-sm tr-btn-secondary" type="button" disabled={page >= (history.pagination?.totalPages || 1)} onClick={() => setPage((value) => value + 1)}>Next</button></div></div></>}</section>
    {report && <section className="tr-card tr-race-history-report"><div className="tr-arena-header"><div><span className="tr-eyebrow">Race Report</span><h2>{report.results?.[0]?.roomCode ? `Room ${report.results[0].roomCode}` : 'Saved race'}</h2><p className="tr-muted">{report.race?.startedAt ? new Date(report.race.startedAt).toLocaleString() : ''}</p></div><button type="button" className="tr-btn tr-btn-sm tr-btn-secondary" onClick={() => setReport(null)}>Close</button></div><div className="tr-table-wrap"><table className="tr-table"><thead><tr><th>Rank</th><th>Player</th><th>Net WPM</th><th>Raw WPM</th><th>Accuracy</th><th>Characters</th><th>Errors</th><th>Duration</th><th>Score</th></tr></thead><tbody>{(report.results || []).map((row) => <tr key={row.userId}><td>#{row.place || '—'}</td><td>{row.username}</td><td>{Number(row.netWpm || 0).toFixed(1)}</td><td>{Number(row.rawWpm || 0).toFixed(1)}</td><td>{Number(row.accuracy || 0).toFixed(1)}%</td><td>{row.typedCharacters}</td><td>{row.errors}</td><td>{(row.durationMs / 1000).toFixed(2)}s</td><td>{row.score}</td></tr>)}</tbody></table></div></section>}
  </main>;
}

export default RaceHistoryPage;
