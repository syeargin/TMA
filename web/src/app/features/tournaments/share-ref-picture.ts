import type { RefMatchView } from '../../core/models';
import { BAND, NAVY, RED, whiteLogo } from '../stats/share-results';

/**
 * A ref group's jobs as a picture for the team group chat (1080 wide, as tall as the jobs need, up
 * to 1920), and the same as text. By match, the way refs read it on the court.
 */
export type RefCard = { kicker: string; title: string; when: string; matches: RefMatchView[]; off: string[]; link: string; colors?: { primary: string; accent: string } };

const W = 1080, P = 72;

export function refText(c: RefCard): string {
  const lines = [`${c.title} · ${c.when}`, ''];
  for (const m of c.matches) {
    lines.push(`${[m.label, m.time, m.court ? `Ct ${m.court}` : ''].filter(Boolean).join(' · ') || 'Time TBD'}${m.teams ? ` (${m.teams})` : ''}`);
    if (!m.jobs.length) lines.push('Jobs not assigned yet');
    for (const j of m.jobs) lines.push(`${j.job}: ${j.who}`);
    lines.push('');
  }
  if (c.off.length) lines.push(`Off: ${c.off.join(', ')}`);
  lines.push('Be at the court 10 minutes early.');
  if (c.link) lines.push(c.link);
  return lines.join('\n');
}

export async function drawRefCard(c: RefCard): Promise<Blob> {
  const fam = { display: '"Big Shoulders Display", "Arial Narrow", sans-serif', cond: '"Barlow Condensed", "Arial Narrow", sans-serif', body: 'Barlow, system-ui, sans-serif' };
  try { await Promise.all(['800 40px "Big Shoulders Display"', '700 40px "Barlow Condensed"', '600 40px Barlow'].map((f) => document.fonts.load(f))); } catch { /* falls back */ }
  const head = 300, rowH = 58, gap = 34, matchHead = 74;
  const body = c.matches.reduce((n, m) => n + matchHead + Math.max(1, m.jobs.length) * rowH + gap, 0);
  const H = Math.min(1920, Math.max(720, head + body + 110 + BAND));
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const g = cv.getContext('2d')!;
  const top = c.colors?.primary && /^#[0-9a-f]{6}$/i.test(c.colors.primary) ? c.colors.primary : NAVY;
  g.fillStyle = '#F3F5F9'; g.fillRect(0, 0, W, H);
  g.fillStyle = top; g.fillRect(0, 0, W, head - 40);
  g.fillStyle = RED; g.fillRect(0, head - 48, W, 8);
  const fit = (text: string, font: (px: number) => string, max: number, start: number) => {
    let px = start; g.font = font(px);
    while (g.measureText(text).width > max && px > 18) { px -= 2; g.font = font(px); }
  };
  g.fillStyle = 'rgba(255,255,255,.85)'; fit(c.kicker.toUpperCase(), (px) => `600 ${px}px ${fam.cond}`, W - 2 * P, 32);
  g.fillText(c.kicker.toUpperCase(), P, 92);
  g.fillStyle = '#FFFFFF'; fit(c.title.toUpperCase(), (px) => `800 ${px}px ${fam.display}`, W - 2 * P, 96);
  g.fillText(c.title.toUpperCase(), P, 188);
  g.fillStyle = 'rgba(255,255,255,.85)'; g.font = `600 32px ${fam.body}`;
  g.fillText(c.when, P, 236);

  let y = head + 10;
  const bottom = H - BAND - 100;
  let shown = 0;
  for (const m of c.matches) {
    const h = matchHead + Math.max(1, m.jobs.length) * rowH;
    if (y + h > bottom) break;
    g.fillStyle = '#FFFFFF'; g.strokeStyle = '#D5DBE5'; g.lineWidth = 2;
    g.beginPath(); g.roundRect(P - 24, y, W - 2 * P + 48, h + 10, 18); g.fill(); g.stroke();
    g.fillStyle = '#101B2E';
    fit([m.label, m.time, m.court ? `Court ${m.court}` : ''].filter(Boolean).join(' · '), (px) => `700 ${px}px ${fam.body}`, 620, 36);
    g.fillText([m.label, m.time, m.court ? `Court ${m.court}` : ''].filter(Boolean).join(' · '), P, y + 52);
    g.fillStyle = '#47546C'; g.textAlign = 'right'; fit(m.teams, (px) => `600 ${px}px ${fam.body}`, 300, 28);
    g.fillText(m.teams, W - P, y + 50); g.textAlign = 'left';
    let ry = y + matchHead;
    if (!m.jobs.length) { g.fillStyle = '#47546C'; g.font = `600 30px ${fam.body}`; g.fillText('Jobs not assigned yet', P, ry + 38); }
    for (const j of m.jobs) {
      g.strokeStyle = '#E6EAF1'; g.beginPath(); g.moveTo(P, ry); g.lineTo(W - P, ry); g.stroke();
      g.fillStyle = '#47546C'; g.font = `600 30px ${fam.body}`; g.fillText(j.job, P, ry + 40);
      g.fillStyle = '#101B2E'; g.textAlign = 'right'; fit(j.who, (px) => `700 ${px}px ${fam.body}`, W - 2 * P - 300, 32);
      g.fillText(j.who, W - P, ry + 40); g.textAlign = 'left';
      ry += rowH;
    }
    y += h + gap;
    shown++;
  }
  g.fillStyle = '#47546C'; g.font = `600 30px ${fam.body}`;
  const foot = [shown < c.matches.length ? `+ ${c.matches.length - shown} more at the link` : '', c.off.length ? `Off: ${c.off.join(', ')}` : '', 'Be at the court 10 minutes early'].filter(Boolean).join(' · ');
  fit(foot, (px) => `600 ${px}px ${fam.body}`, W - 2 * P, 30);
  g.fillText(foot, P, H - BAND - 46);
  g.fillStyle = NAVY; g.fillRect(0, H - BAND, W, BAND);
  g.fillStyle = RED; g.fillRect(0, H - BAND, W, 8);
  const img = await whiteLogo();
  if (img) g.drawImage(img, P - 10, H - BAND + 30, 260, 91);
  else { g.fillStyle = '#FFFFFF'; g.font = `800 52px ${fam.display}`; g.fillText('TEEM HUB', P, H - 50); }
  const free = () => { cv.width = 0; cv.height = 0; };
  return new Promise((resolve, reject) => cv.toBlob((b) => { free(); if (b) resolve(b); else reject(new Error('no image')); }, 'image/png'));
}
