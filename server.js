// Conector WhatsApp do Painel de Facilities MG2 — conecta o WhatsApp como aparelho vinculado e expõe uma API mínima.
const http = require('http');
const crypto = require('crypto');
const zlib = require('zlib');
const fs = require('fs');
const path = require('path');
const pino = require('pino');
const QR = require('qrcode');
const { default: makeWASocket, useMultiFileAuthState, DisconnectReason, fetchLatestBaileysVersion, Browsers } = require('@whiskeysockets/baileys');

const KEY = process.env.API_KEY || '';
const PORT = Number(process.env.PORT || 3000);
const AUTH = path.join(__dirname, 'auth');
let sock = null, qr = null, conectado = false, me = null, erro = '', iniciando = false, trocando = false;
const CHAVE = crypto.createHash('sha256').update(KEY + '|wa-backup').digest();
const temSessao = () => { try { return JSON.parse(fs.readFileSync(path.join(AUTH, 'creds.json'), 'utf8')).registered === true; } catch (e) { return false; } };
/** Cópia criptografada (AES-256-GCM) da pasta de sessão, para sobreviver aos reinícios do servidor grátis. */
function backup() {
  const files = {};
  for (const f of fs.readdirSync(AUTH)) files[f] = fs.readFileSync(path.join(AUTH, f)).toString('base64');
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', CHAVE, iv);
  const dados = Buffer.concat([c.update(zlib.gzipSync(JSON.stringify(files))), c.final()]);
  return { blob: Buffer.concat([iv, c.getAuthTag(), dados]).toString('base64'), n: Object.keys(files).length };
}
function restaurar(blob) {
  const b = Buffer.from(String(blob), 'base64'), d = crypto.createDecipheriv('aes-256-gcm', CHAVE, b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  const files = JSON.parse(zlib.gunzipSync(Buffer.concat([d.update(b.subarray(28)), d.final()])).toString('utf8'));
  fs.rmSync(AUTH, { recursive: true, force: true }); fs.mkdirSync(AUTH, { recursive: true });
  for (const [f, v] of Object.entries(files)) if (/^[\w.@:+=-]+$/.test(f)) fs.writeFileSync(path.join(AUTH, f), Buffer.from(v, 'base64'));
  return Object.keys(files).length;
}

async function iniciar() {
  if (iniciando) return; iniciando = true;
  try {
    const { state, saveCreds } = await useMultiFileAuthState(AUTH);
    const { version } = await fetchLatestBaileysVersion();
    sock = makeWASocket({ version, auth: state, logger: pino({ level: 'silent' }), browser: Browsers.ubuntu('Painel MG2'), markOnlineOnConnect: false, syncFullHistory: false });
    sock.ev.on('creds.update', saveCreds);
    sock.ev.on('connection.update', async (u) => {
      if (u.qr) qr = await QR.toDataURL(u.qr, { margin: 1, width: 320 });
      if (u.connection === 'open') { conectado = true; qr = null; erro = ''; me = sock.user ? { id: sock.user.id, nome: sock.user.name || '' } : null; }
      if (u.connection === 'close') {
        conectado = false;
        const code = u.lastDisconnect && u.lastDisconnect.error && u.lastDisconnect.error.output ? u.lastDisconnect.error.output.statusCode : 0;
        erro = 'desconectado (' + code + ')';
        if (code === DisconnectReason.loggedOut) { fs.rmSync(AUTH, { recursive: true, force: true }); me = null; }
        iniciando = false; if (!trocando) setTimeout(iniciar, 4000);
      }
    });
  } catch (e) { erro = String(e && e.message || e); iniciando = false; setTimeout(iniciar, 10000); return; }
  iniciando = false;
}

const json = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(obj)); };
const corpo = (req) => new Promise((ok) => { let b = ''; req.on('data', (c) => { b += c; if (b.length > 8e6) req.destroy(); }); req.on('end', () => { try { ok(JSON.parse(b || '{}')); } catch (e) { ok({}); } }); });

http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/healthz') return json(res, 200, { ok: true });
    if (!KEY || req.headers['x-api-key'] !== KEY) return json(res, 401, { ok: false, erro: 'chave inválida' });
    if (req.method === 'GET' && url.pathname === '/status') return json(res, 200, { ok: true, conectado, qr, me, erro, sessao: temSessao() });
    if (req.method === 'POST' && url.pathname === '/restaurar') {
      if (conectado) return json(res, 409, { ok: false, erro: 'já conectado' });
      const b = await corpo(req);
      trocando = true;
      try { if (sock) { sock.ev.removeAllListeners('connection.update'); sock.end(undefined); } } catch (e) {}
      const n = restaurar(b.blob);
      trocando = false; iniciando = false; qr = null; setTimeout(iniciar, 500);
      return json(res, 200, { ok: true, arquivos: n });
    }
    if (!conectado) return json(res, 409, { ok: false, erro: 'WhatsApp não conectado' });
    if (req.method === 'GET' && url.pathname === '/backup') return json(res, 200, Object.assign({ ok: true }, backup()));
    if (req.method === 'GET' && url.pathname === '/grupos') {
      const g = await sock.groupFetchAllParticipating();
      return json(res, 200, { ok: true, grupos: Object.values(g).map((x) => ({ id: x.id, nome: x.subject, membros: (x.participants || []).length })).sort((a, b) => a.nome.localeCompare(b.nome)) });
    }
    if (req.method === 'POST' && url.pathname === '/enviar') {
      const b = await corpo(req);
      if (!/@g\.us$/.test(String(b.grupo || '')) || !String(b.texto || '').trim()) return json(res, 400, { ok: false, erro: 'grupo ou texto faltando' });
      const r = await sock.sendMessage(b.grupo, { text: String(b.texto).slice(0, 4000) });
      return json(res, 200, { ok: true, id: r && r.key ? r.key.id : '' });
    }
    if (req.method === 'POST' && url.pathname === '/sair') { await sock.logout(); return json(res, 200, { ok: true }); }
    return json(res, 404, { ok: false, erro: 'rota não existe' });
  } catch (e) { return json(res, 500, { ok: false, erro: String(e && e.message || e) }); }
}).listen(PORT, '0.0.0.0', () => iniciar());
