import React, { createContext, useContext, useEffect, useState } from 'react';
import { getToken } from './api';
import { STATUS } from './lib';

const IP: Record<string, string> = { db: 'M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3zM4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3', home: 'M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z', folder: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z', plus: 'M12 5v14M5 12h14', alert: 'M12 3l9 16H3zM12 10v4M12 17h.01', check: 'M20 6L9 17l-5-5', chart: 'M4 20V10M10 20V4M16 20v-7M22 20H2', list: 'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01', mail: 'M4 5h16v14H4zM4 6l8 7 8-7', user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0', brief: 'M4 8h16v11H4zM9 8V5h6v3', users: 'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21a7 7 0 0 1 14 0M17 3a4 4 0 0 1 0 8M22 21a7 7 0 0 0-4-6.3', settings: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19 12h2M3 12h2M12 3v2M12 19v2M17 7l1.5-1.5M5.5 18.5L7 17M17 17l1.5 1.5M5.5 5.5L7 7', shield: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z', out: 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9', info: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 11v5M12 8h.01', lock: 'M5 11h14v10H5zM8 11V7a4 4 0 0 1 8 0v4', cpu: 'M7 7h10v10H7zM10 3v4M14 3v4M10 17v4M14 17v4M3 10h4M3 14h4M17 10h4M17 14h4', bell: 'M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.9 1.9 0 0 0 3.4 0', x: 'M18 6L6 18M6 6l12 12', camera: 'M4 8h3l2-3h6l2 3h3v11H4zM12 17a4 4 0 1 0 0-8 4 4 0 0 0 0 8z' };
export const Icon = ({ n }: { n: string }) => <svg className="i" viewBox="0 0 24 24" aria-hidden="true"><path d={IP[n]} /></svg>;

const AVC = ['#2f6f8f', '#7a5c99', '#3f7d5a', '#a0603a', '#5a6f9e', '#8c4f6b', '#4d7f84'];
const initials = (n: string) => String(n || '?').split(/\s+/).map(x => x[0]).slice(0, 2).join('').toUpperCase();
/* Profile photos: loaded with the sign-in token (not public) and kept in memory for this tab. */
const PHOTOS = new Map<string, Promise<string>>();
export function photoUrl(eid: number, v: string): Promise<string> {
  const k = eid + '@' + v;
  if (!PHOTOS.has(k)) PHOTOS.set(k, fetch(`/api/employees/${eid}/photo?v=${encodeURIComponent(v)}`, { headers: { Authorization: 'Bearer ' + getToken() } })
    .then(r => (r.ok ? r.blob() : Promise.reject(r.status))).then(b => URL.createObjectURL(b)).catch(() => { PHOTOS.delete(k); return ''; }));
  return PHOTOS.get(k)!;
}
export function Av({ n, size, e }: { n?: string; size?: number; e?: any }) {
  const [src, setSrc] = useState('');
  const v = e?.photo || '';
  useEffect(() => { let on = true; setSrc(''); if (e?.id && v) photoUrl(e.id, v).then(u => { if (on) setSrc(u); }); return () => { on = false; }; }, [e?.id, v]);
  let h = 0; for (const c of String(n || '')) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const st = size ? { width: size, height: size } : {};
  if (src) return <img className="av photo" src={src} alt={'Photo of ' + (n || 'the employee')} style={st} />;
  return <span className="av" style={{ background: AVC[h % AVC.length], ...st }}>{initials(n || '?')}</span>;
}
export function Alert({ k = 'info', children, style }: { k?: string; children: React.ReactNode; style?: React.CSSProperties }) {
  return <div className={'alert ' + k} role={k === 'bad' ? 'alert' : 'status'} style={style}><Icon n={k === 'ok' ? 'check' : k === 'bad' || k === 'warn' ? 'alert' : 'info'} /><div>{children}</div></div>;
}
export const Ph = ({ t, p, act }: { t: string; p?: React.ReactNode; act?: React.ReactNode }) => <div className="ph"><div><h1>{t}</h1>{p ? <p>{p}</p> : null}</div>{act}</div>;
export const Tag = ({ s }: { s: string }) => <span className={'pill ' + (STATUS[s]?.[1] || '')}>{STATUS[s]?.[0] || s}</span>;
export const Empty = ({ t }: { t: string }) => <p className="empty">{t}</p>;

export type Flash = { k: string; t: string } | null;
export type Ctx = {
  S: any; me: any; busy: boolean; route: string;
  go: (h: string) => void; refresh: () => Promise<void>;
  act: (fn: () => Promise<any>, opts?: { after?: (res: any) => void; inline?: (msg: string) => void }) => Promise<any>;
  setFlash: (f: Flash) => void;
};
export const AppCtx = createContext<Ctx>(null as any);
export const useApp = () => useContext(AppCtx);

/* Resize a chosen picture to 256 × 256 (centre crop) as JPEG, so it stays small (about 20 KB). */
export function resizePhoto(file: File): Promise<string> {
  return new Promise((res, rej) => {
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) return rej(new Error('Choose a JPEG, PNG or WebP picture.'));
    const img = new Image(); const url = URL.createObjectURL(file);
    img.onload = () => {
      const S = 256, c = document.createElement('canvas'); c.width = S; c.height = S;
      const m = Math.min(img.width, img.height), x = (img.width - m) / 2, y = (img.height - m) / 2;
      c.getContext('2d')!.drawImage(img, x, y, m, m, 0, 0, S, S); URL.revokeObjectURL(url);
      res(c.toDataURL('image/jpeg', 0.85));
    };
    img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('The picture could not be read.')); };
    img.src = url;
  });
}
