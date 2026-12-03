// GBRT Games — serveur du quiz live TikTok
// 1) affiche le jeu (index.html)  2) lit ton live TikTok  3) envoie chat, cadeaux, likes, abonnements, partages au jeu
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { WebSocketServer } from 'ws';
import { TikTokLiveConnection, WebcastEvent, SignConfig } from 'tiktok-live-connector';

const USERNAME = (process.env.TIKTOK_USERNAME || '').replace(/^@/, '').trim();
const PORT = process.env.PORT || 3000;
if (process.env.EULER_API_KEY) SignConfig.apiKey = process.env.EULER_API_KEY;

const page = readFileSync(new URL('./index.html', import.meta.url));

// ---------- Page web + WebSocket /live ----------
const server = http.createServer((req, res) => {
  if (req.url === '/health') { res.writeHead(200, { 'content-type': 'text/plain' }); return res.end('ok'); }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' });
  res.end(page);
});
const wss = new WebSocketServer({ server, path: '/live' });
let live = false, viewers = 0;
const send = (ws, obj) => { try { ws.send(JSON.stringify(obj)); } catch {} };
const broadcast = obj => { const s = JSON.stringify(obj); for (const c of wss.clients) if (c.readyState === 1) c.send(s); };
wss.on('connection', ws => { send(ws, { type: 'status', live }); if (viewers) send(ws, { type: 'viewers', count: viewers }); });
// garde les connexions ouvertes (évite les coupures des hébergeurs)
setInterval(() => { for (const c of wss.clients) try { c.ping(); } catch {} }, 25000);

// ---------- Traduction des événements TikTok vers le format du jeu ----------
const who = u => ({
  user: u?.uniqueId || u?.userId || 'anonyme',
  nick: u?.nickname || u?.uniqueId || 'anonyme',
  avatar: u?.avatarThumb?.urlList?.[0] || u?.profilePicture?.url?.[0] || u?.profilePictureUrl || ''
});
export function mapGift(d) {
  const g = d.gift || d.giftDetails || {};
  const type = g.type ?? g.giftType;
  if (type === 1 && !d.repeatEnd) return null; // série en cours : on attend la fin de la série
  return { type: 'gift', ...who(d.user), gift: g.name || g.giftName || d.extendedGiftInfo?.name || 'un cadeau',
    diamonds: g.diamondCount ?? d.extendedGiftInfo?.diamond_count ?? 1, count: d.repeatCount || 1 };
}

// ---------- Connexion au live, avec reconnexion automatique ----------
function setLive(v) { if (live !== v) { live = v; broadcast({ type: 'status', live }); console.log(v ? 'Live connecté' : 'Live hors ligne'); } }
let conn = null, retry = null;
const schedule = ms => { clearTimeout(retry); retry = setTimeout(connectTikTok, ms); };
async function connectTikTok() {
  clearTimeout(retry);
  if (!USERNAME) { console.log('Ajoute la variable TIKTOK_USERNAME'); return; }
  if (conn) { try { conn.removeAllListeners(); conn.disconnect(); } catch {} }
  conn = new TikTokLiveConnection(USERNAME, { processInitialData: false, enableExtendedGiftInfo: true });
  conn.on(WebcastEvent.CHAT, d => broadcast({ type: 'chat', ...who(d.user), text: d.comment || '' }));
  conn.on(WebcastEvent.GIFT, d => { const g = mapGift(d); if (g) broadcast(g); });
  conn.on(WebcastEvent.LIKE, d => broadcast({ type: 'like', ...who(d.user), count: d.likeCount || 1 }));
  conn.on(WebcastEvent.FOLLOW, d => broadcast({ type: 'follow', ...who(d.user) }));
  conn.on(WebcastEvent.SHARE, d => broadcast({ type: 'share', ...who(d.user) }));
  conn.on(WebcastEvent.ROOM_USER, d => { viewers = d.viewerCount || viewers; broadcast({ type: 'viewers', count: viewers }); });
  conn.on(WebcastEvent.STREAM_END, () => { setLive(false); schedule(30000); });
  conn.on('disconnected', () => { setLive(false); schedule(15000); });
  conn.on('error', e => console.log('Erreur TikTok :', e?.info || e?.message || e));
  try {
    const st = await conn.connect();
    console.log('Connecté à la salle', st.roomId);
    setLive(true);
  } catch (e) {
    setLive(false);
    console.log('Pas encore en live (ou connexion refusée) :', e?.info || e?.message || e, '— nouvel essai dans 30 s');
    schedule(30000);
  }
}

server.listen(PORT, () => { console.log(`Jeu disponible sur le port ${PORT} — compte TikTok : @${USERNAME || '(non défini)'}`); connectTikTok(); });
