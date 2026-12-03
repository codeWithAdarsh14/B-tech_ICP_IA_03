import React from 'react';

export function StatCard({ label, value, subtitle = null, tone = 'default' }) {
  return (
    <article className={`tr-stat-card tr-stat-card--${tone}`}>
      <span className="tr-stat-card__label">{label}</span>
      <strong className="tr-stat-card__value">{value}</strong>
      {subtitle && <span className="tr-stat-card__subtitle">{subtitle}</span>}
    </article>
  );
}

export default StatCard;
