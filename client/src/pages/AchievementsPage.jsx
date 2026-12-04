import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { statsApi } from '../services/apiClient';

export function AchievementsPage() {
  const [items, setItems] = useState([]); const [error, setError] = useState(''); const [loading, setLoading] = useState(true);
  const load = useCallback(async () => { setLoading(true); setError(''); try { const data = await statsApi.getMyAchievements(); setItems(data.achievements || []); } catch (err) { setError(err.message || 'Could not load achievements.'); } finally { setLoading(false); } }, []);
  useEffect(() => { load(); }, [load]);
  return <main className="tr-page"><div className="tr-arena-header"><div><span className="tr-eyebrow">Milestones</span><h1>Achievements</h1><p className="tr-muted">Earned from server-verified race results.</p></div><Link className="tr-btn tr-btn-secondary" to="/profile">Back to Profile</Link></div>
    {error && <div className="tr-banner tr-banner--error" role="alert">{error}</div>}
    {loading ? <section className="tr-card tr-state-box" role="status">Loading achievements…</section> : <section className="tr-achievement-grid">{items.map((item) => <article className={`tr-card tr-achievement-card ${item.unlocked ? 'is-unlocked' : ''}`} key={item.key}><span className="tr-achievement-card__icon" aria-hidden="true">{item.unlocked ? '🏅' : '◇'}</span><div><h2>{item.title}</h2><p className="tr-muted">{item.description}</p>{item.unlocked ? <span className="tr-badge tr-badge--done">Unlocked {item.unlockedAt ? new Date(item.unlockedAt).toLocaleDateString() : ''}</span> : item.progress && <><div className="tr-achievement-progress"><i style={{ width: `${item.progress.percent}%` }} /></div><small className="tr-muted">{item.progress.current} / {item.progress.target}</small></>}</div></article>)}</section>}
  </main>;
}

export default AchievementsPage;
