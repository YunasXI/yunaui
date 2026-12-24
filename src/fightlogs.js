// yunaui.com FIGHT LOGS: characters, linkshells and fight logs uploaded from YunaUI's fight report.
// One Durable Object (SQLite) holds everything. Log in = with your character: the site shows a code, you type
// /yui link CODE in game, YunaUI sends it with your character, server and linkshells; the page is then logged in,
// and YunaUI keeps an upload key of its own. No passwords, no emails.
//
// Privacy: the uploader's own numbers always show. Other players show as "Party member (JOB)" unless they have
// linked their character too and allowed their name (Show my name in other people's logs). Trusts show by name.
// Each log is public, linkshell only or private, and its uploader can delete it.

const DAY = 86400000;
const MAX_LOG = 1_500_000;                                          // (bytes of one upload)
const SERVERS = ["CatsEyeXI"];
const JOBS = ["", "WAR", "MNK", "WHM", "BLM", "RDM", "THF", "PLD", "DRK", "BST", "BRD", "RNG", "SAM", "NIN", "DRG", "SMN", "BLU", "COR", "PUP", "DNC", "SCH", "GEO", "RUN"];

// The sections of the site: where a fight happened (from the CatsEyeXI wiki's content pages). A boss's name decides,
// except where the zone has to (Sky 2.0 has the same gods as Sky, in Escha - Ru'Aun); then the zone; else "Other".
const AREAS = [
  { id: "di", name: "Domain Invasion", zones: [261, 262, 263, 265, 266, 267],
    bosses: ["Colkhab", "Tchakka", "Achuka", "Yumcax", "Hurkan", "Kumhau", "Velkk Intruder", "Amphisbaena", "Tamandua", "Battosai", "Gensai", "Tortuga", "Cryptodira"] },
  { id: "sky", name: "Sky", zones: [130, 177, 178],
    bosses: ["Despot", "Faust", "Mother Globe", "Olla Grande", "Ullikummi", "Zipacna", "Byakko", "Genbu", "Kirin", "Seiryu", "Suzaku"] },
  { id: "sky2", name: "Sky 2.0", zones: [289], zoneFirst: true },
  { id: "sea", name: "Sea", zones: [33, 34, 35],
    bosses: ["Ix'aern (DRK)", "Jailer of Hope", "Jailer of Justice", "Jailer of Prudence", "Jailer of Love", "Absolute Virtue",
             "Al'Phuabo", "Al'Hpemde", "Al'Xzomit", "Al'Aern", "Al'Zdei", "Proto-Omega", "Proto-Ultima"] },
  { id: "abyssea", name: "Abyssea", zones: [15, 45, 132] },
  { id: "dynamis", name: "Dynamis 2.0", zones: [39, 40, 41, 42, 134, 135, 185, 186, 187, 188] },
  { id: "bahamut", name: "Bahamut 2.0", bosses: ["Bahamut"] },
  { id: "fomor", name: "Fomor Kings", bosses: ["Tethra", "Ethniu", "Lugh", "Elatha", "Buarainech"] },
  { id: "dragons", name: "Dragonslaying", bosses: ["Searing Eldrake", "Glacial Wyvern", "Blight Wyrm", "Venomous Drake",
             "Midgardsormr", "Arfarvegr", "Skrudningr", "Brjota"] },
  { id: "other", name: "Other" },
];
function areaOf(mob, zone) {
  zone = zone | 0;
  for (const a of AREAS) if (a.zoneFirst && a.zones.includes(zone)) return a.id;
  for (const a of AREAS) if (a.bosses && a.bosses.includes(mob)) return a.id;
  for (const a of AREAS) if (a.zones && a.zones.includes(zone)) return a.id;
  return "other";
}

function rnd(n, abc = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789") {
  const b = new Uint8Array(n); crypto.getRandomValues(b);
  return [...b].map(x => abc[x % abc.length]).join("");
}
const tok = () => rnd(40, "abcdefghijklmnopqrstuvwxyz0123456789");
const clean = (s, n = 40) => String(s ?? "").replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, n);
const json = (d, status = 200, h = {}) => new Response(JSON.stringify(d), { status, headers: { "content-type": "application/json", "cache-control": "no-store", ...h } });
const err = (m, status = 400) => json({ error: m }, status);
function cookie(req, name) {
  const m = (req.headers.get("cookie") || "").match(new RegExp("(?:^|;\\s*)" + name + "=([^;]+)"));
  return m ? m[1] : null;
}

const HIDDEN = "Hidden player";
function rename(fight, from, to) {                                  // (one name swapped everywhere in a fight)
  const r = n => n === from ? to : n;
  return { ...fight, members: fight.members.map(m => ({ ...m, name: r(m.name) })), ev: fight.ev.map(e => [e[0], r(e[1]), ...e.slice(2)]),
           deaths: fight.deaths.map(d => [d[0], r(d[1])]), heal: fight.heal.map(h => [h[0], r(h[1]), ...h.slice(2)]),
           hp: Object.fromEntries(Object.entries(fight.hp).map(([k, v]) => [r(k), v])) };
}

export class FightLogs {
  constructor(state) {
    this.sql = state.storage.sql;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS chars (id INTEGER PRIMARY KEY, name TEXT, server TEXT, job INTEGER, created INTEGER, seen INTEGER,
        upkey TEXT UNIQUE, show_name INTEGER DEFAULT 0, UNIQUE(name, server));
      CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, char_id INTEGER, created INTEGER);
      CREATE TABLE IF NOT EXISTS codes (code TEXT PRIMARY KEY, poll TEXT UNIQUE, created INTEGER, char_id INTEGER);
      CREATE TABLE IF NOT EXISTS ls (id INTEGER PRIMARY KEY, name TEXT, server TEXT, created INTEGER, UNIQUE(name, server));
      CREATE TABLE IF NOT EXISTS ls_members (ls_id INTEGER, char_id INTEGER, seen INTEGER, PRIMARY KEY(ls_id, char_id));
      CREATE TABLE IF NOT EXISTS logs (id TEXT PRIMARY KEY, char_id INTEGER, server TEXT, mob TEXT, dur REAL, total INTEGER, dps REAL,
        my_dps REAL, my_job INTEGER, members INTEGER, best_ws INTEGER, best_ws_name TEXT, deaths INTEGER, created INTEGER, fought INTEGER,
        vis TEXT, ls_id INTEGER, data TEXT);
      CREATE INDEX IF NOT EXISTS logs_created ON logs(created);
      CREATE TABLE IF NOT EXISTS hits (k TEXT PRIMARY KEY, n INTEGER, t INTEGER);
    `);
    for (const c of ["my_ws INTEGER DEFAULT 0", "my_ws_name TEXT", "my_val REAL", "my_role TEXT", "my_heal REAL DEFAULT 0", "killed INTEGER DEFAULT 0", "kill_ls INTEGER", "zone INTEGER DEFAULT 0", "area TEXT"]) {          // (added later)
      try { this.sql.exec("ALTER TABLE logs ADD COLUMN " + c); } catch (e) {}
    }
    try { this.sql.exec("ALTER TABLE chars ADD COLUMN hide_name INTEGER DEFAULT 0"); } catch (e) {}   // (names show unless the player hides theirs)
    for (const r of this.sql.exec("SELECT id, mob, zone, area FROM logs").toArray()) {           // (every log's section, again: the lists can change)
      const ar = areaOf(r.mob, r.zone);
      if (ar !== r.area) this.sql.exec("UPDATE logs SET area = ? WHERE id = ?", ar, r.id);
    }
  }
  one(q, ...a) { return this.sql.exec(q, ...a).toArray()[0] || null; }
  all(q, ...a) { return this.sql.exec(q, ...a).toArray(); }

  limit(key, n, ms) {                                               // (true = too many: n per ms per key)
    const now = Date.now();
    const r = this.one("SELECT n, t FROM hits WHERE k = ?", key);
    if (!r || now - r.t > ms) { this.sql.exec("INSERT OR REPLACE INTO hits (k, n, t) VALUES (?, 1, ?)", key, now); return false; }
    if (r.n >= n) return true;
    this.sql.exec("UPDATE hits SET n = n + 1 WHERE k = ?", key);
    return false;
  }
  me(req) {
    const t = cookie(req, "yfl");
    if (!t) return null;
    const s = this.one("SELECT char_id, created FROM sessions WHERE token = ?", t);
    if (!s || Date.now() - s.created > 120 * DAY) return null;
    return this.one("SELECT id, name, server, job, hide_name FROM chars WHERE id = ?", s.char_id);
  }
  lsOf(charId) {
    return this.all("SELECT ls.id, ls.name FROM ls JOIN ls_members m ON m.ls_id = ls.id WHERE m.char_id = ? ORDER BY ls.name", charId);
  }
  canSee(log, me) {
    if (log.vis === "public") return true;
    if (!me) return false;
    if (me.id === log.char_id) return true;
    if (log.vis === "ls" && log.ls_id) return !!this.one("SELECT 1 FROM ls_members WHERE ls_id = ? AND char_id = ?", log.ls_id, me.id);
    return false;
  }

  async fetch(req) {
    const url = new URL(req.url);
    const p = url.pathname.replace(/^\/api\/fl/, "");
    const ip = req.headers.get("x-yfl-ip") || "?";
    const m = req.method;
    try {
      // ---- logging in with your character
      if (p === "/login/start" && m === "POST") {
        if (this.limit("start:" + ip, 20, 3600e3)) return err("Too many tries, wait a bit.", 429);
        this.sql.exec("DELETE FROM codes WHERE created < ?", Date.now() - 15 * 60e3);
        const code = "YUNA-" + rnd(4), poll = tok();
        this.sql.exec("INSERT INTO codes (code, poll, created) VALUES (?, ?, ?)", code, poll, Date.now());
        return json({ code, poll });
      }
      if (p === "/login/poll" && m === "GET") {
        const r = this.one("SELECT code, char_id, created FROM codes WHERE poll = ?", url.searchParams.get("id") || "");
        if (!r || Date.now() - r.created > 15 * 60e3) return json({ done: false, expired: true });
        if (!r.char_id) return json({ done: false });
        const t = tok();
        this.sql.exec("INSERT INTO sessions (token, char_id, created) VALUES (?, ?, ?)", t, r.char_id, Date.now());
        this.sql.exec("DELETE FROM codes WHERE code = ?", r.code);
        return json({ done: true }, 200, { "set-cookie": `yfl=${t}; Path=/; Max-Age=${120 * 86400}; HttpOnly; Secure; SameSite=Lax` });
      }
      if (p === "/logout" && m === "POST") {
        const t = cookie(req, "yfl");
        if (t) this.sql.exec("DELETE FROM sessions WHERE token = ?", t);
        return json({ ok: true }, 200, { "set-cookie": "yfl=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax" });
      }
      if (p === "/me" && m === "GET") {
        const me = this.me(req);
        if (!me) return json({ me: null });
        return json({ me: { ...me, job: JOBS[me.job] || "", ls: this.lsOf(me.id) } });
      }
      if (p === "/me" && m === "POST") {
        const me = this.me(req);
        if (!me) return err("Log in first.", 401);
        const b = await req.json();
        if (typeof b.hide_name === "boolean") this.sql.exec("UPDATE chars SET hide_name = ? WHERE id = ?", b.hide_name ? 1 : 0, me.id);
        return json({ ok: true });
      }

      // ---- from the game (YunaUI)
      if (p === "/game/link" && m === "POST") {
        if (this.limit("link:" + ip, 30, 3600e3)) return err("Too many tries, wait a bit.", 429);
        const b = await req.json();
        const code = clean(b.code, 12).toUpperCase();
        const name = clean(b.name, 16), server = clean(b.server, 24);
        if (!/^[A-Za-z]{3,15}$/.test(name)) return err("That character name doesn't look right.");
        if (!SERVERS.includes(server)) return err("Unknown server.");
        const c = this.one("SELECT code, created, char_id FROM codes WHERE code = ?", code);
        if (!c || Date.now() - c.created > 15 * 60e3) return err("That code is wrong or too old: get a new one on yunaui.com.");
        let ch = this.one("SELECT id, upkey FROM chars WHERE name = ? AND server = ?", name, server);
        const now = Date.now();
        if (!ch) {
          this.sql.exec("INSERT INTO chars (name, server, job, created, seen, upkey) VALUES (?, ?, ?, ?, ?, ?)", name, server, b.job | 0, now, now, tok());
          ch = this.one("SELECT id, upkey FROM chars WHERE name = ? AND server = ?", name, server);
        }
        this.sql.exec("UPDATE chars SET job = ?, seen = ?, upkey = ? WHERE id = ?", b.job | 0, now, tok(), ch.id);   // (a new key each link: an old one stops working)
        this.syncLs(ch.id, server, Array.isArray(b.linkshells) ? b.linkshells : []);
        this.sql.exec("UPDATE codes SET char_id = ? WHERE code = ?", ch.id, code);
        const key = this.one("SELECT upkey FROM chars WHERE id = ?", ch.id).upkey;
        return json({ ok: true, key, name, server });
      }
      if (p === "/game/upload" && m === "POST") {
        const key = req.headers.get("x-yuna-key") || "";
        const ch = key && this.one("SELECT id, name, server FROM chars WHERE upkey = ?", key);
        if (!ch) return err("Link your character first: yunaui.com/logs, Log in.", 401);
        if (this.limit("up:" + ch.id, 30, 3600e3)) return err("That's a lot of uploads: wait a bit.", 429);
        let raw = await req.text();
        if (raw.length > MAX_LOG) return err("That fight is too big to upload.", 413);
        const f = JSON.parse(raw);
        const arr = v => Array.isArray(v) ? v : [];                   // (YunaUI writes an empty list as {})
        f.ev = arr(f.ev); f.members = arr(f.members); f.deaths = arr(f.deaths); f.linkshells = arr(f.linkshells); f.heal = arr(f.heal);
        if (!f.hp || typeof f.hp !== "object" || Array.isArray(f.hp)) f.hp = {};
        const s = this.summary(f, ch);
        if (!s) return err("That fight has no damage in it.");
        const vis = ["public", "ls", "private"].includes(f.vis) ? f.vis : "public";
        let lsId = null;
        raw = JSON.stringify(f);
        this.syncLs(ch.id, ch.server, f.linkshells);
        if (vis === "ls" && f.linkshells && f.linkshells[0]) {
          const l = this.one("SELECT id FROM ls WHERE name = ? AND server = ?", clean(f.linkshells[0]), ch.server);
          lsId = l ? l.id : null;
        }
        // (the kill counts for the uploader's first linkshell: its kill-speed score)
        const kl = f.linkshells && f.linkshells[0] && this.one("SELECT id FROM ls WHERE name = ? AND server = ?", clean(f.linkshells[0]), ch.server);
        const id = rnd(8, "abcdefghijkmnpqrstuvwxyz23456789");
        this.sql.exec(`INSERT INTO logs (id, char_id, server, mob, dur, total, dps, my_dps, my_job, members, best_ws, best_ws_name, deaths, created, fought, vis, ls_id, data, my_ws, my_ws_name,
            my_val, my_role, my_heal, killed, kill_ls, zone, area)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          id, ch.id, ch.server, s.mob, s.dur, s.total, s.dps, s.my_dps, s.my_job, s.members, s.best_ws, s.best_ws_name, s.deaths,
          Date.now(), (f.fought | 0) * 1000 || Date.now(), vis, lsId, raw, s.my_ws, s.my_ws_name,
          s.my_val, s.my_role, s.my_heal, f.killed ? 1 : 0, kl ? kl.id : null, f.zone | 0, areaOf(s.mob, f.zone));
        return json({ ok: true, id, url: "/logs/?log=" + id });
      }

      // ---- reading
      if (p === "/logs" && m === "GET") {
        const me = this.me(req);
        const q = url.searchParams;
        const where = [], args = [];
        if (q.get("mine") === "1" && me) { where.push("l.char_id = ?"); args.push(me.id); }
        else if (q.get("ls")) {
          const lsId = q.get("ls") | 0;
          const inLs = me && this.one("SELECT 1 FROM ls_members WHERE ls_id = ? AND char_id = ?", lsId, me.id);
          // (the linkshell's members' public logs, and to its members also the ones shared with the linkshell)
          where.push("(l.char_id IN (SELECT char_id FROM ls_members WHERE ls_id = ?) AND (l.vis = 'public'" + (inLs ? " OR (l.vis = 'ls' AND l.ls_id = ?)" : "") + "))");
          args.push(lsId); if (inLs) args.push(lsId);
        } else where.push("l.vis = 'public'");
        if (q.get("server")) { where.push("l.server = ?"); args.push(clean(q.get("server"))); }
        if (q.get("job")) { const j = JOBS.indexOf(String(q.get("job")).toUpperCase()); if (j > 0) { where.push("l.my_job = ?"); args.push(j); } }
        if (q.get("area")) { where.push("l.area = ?"); args.push(clean(q.get("area"), 12)); }
        if (q.get("boss")) { where.push("l.mob = ?"); args.push(clean(q.get("boss"))); }
        if (q.get("mob")) { where.push("l.mob LIKE ?"); args.push("%" + clean(q.get("mob")).replace(/[%_]/g, "") + "%"); }
        if (q.get("before")) { where.push("l.created < ?"); args.push(q.get("before") | 0); }
        const rows = this.all(`SELECT l.id, l.mob, l.dur, l.total, l.dps, l.my_dps, l.my_job, l.members, l.best_ws, l.best_ws_name, l.deaths, l.created,
            l.fought, l.vis, l.server, l.my_role, l.char_id, c.hide_name, c.name AS who FROM logs l JOIN chars c ON c.id = l.char_id WHERE ${where.join(" AND ")} ORDER BY l.created DESC LIMIT 40`, ...args);
        { const me1 = this.me(req); rows.forEach(r => { if (r.hide_name && !(me1 && me1.id === r.char_id)) r.who = HIDDEN; delete r.hide_name; delete r.char_id; }); }
        if (rows.length) {                                            // (each card shows its fight's score)
          const sc = this.scored(0), ids = rows.map(r => r.id);
          const got = new Map(this.all(`SELECT id, score FROM (${sc.sql}) WHERE id IN (${ids.map(() => "?").join(",")})`, ...sc.args, ...ids).map(x => [x.id, x.score]));
          rows.forEach(r => r.score = got.has(r.id) ? got.get(r.id) : null);
        }
        rows.forEach(r => r.my_job = JOBS[r.my_job] || "");
        return json({ logs: rows });
      }
      const lm = p.match(/^\/logs\/([a-z0-9]{8})$/);
      if (lm) {
        const me = this.me(req);
        const log = this.one("SELECT l.*, c.name AS who, c.hide_name AS up_hidden FROM logs l JOIN chars c ON c.id = l.char_id WHERE l.id = ?", lm[1]);
        if (!log || !this.canSee(log, me)) return err("This log doesn't exist or isn't shared with you.", 404);
        const mine = me && me.id === log.char_id;
        if (m === "DELETE") {
          if (!mine) return err("Only its uploader can delete it.", 403);
          this.sql.exec("DELETE FROM logs WHERE id = ?", log.id);
          return json({ ok: true });
        }
        if (m === "POST") {
          if (!mine) return err("Only its uploader can change it.", 403);
          const b = await req.json();
          if (["public", "ls", "private"].includes(b.vis)) this.sql.exec("UPDATE logs SET vis = ? WHERE id = ?", b.vis, log.id);
          return json({ ok: true });
        }
        const f = JSON.parse(log.data);
        // (players who never linked show only to the uploader and to members of the uploader's linkshells;
        //  everyone else sees them folded into one "Rest of party")
        let full = !!mine;
        if (!full && me) {
          const names = (Array.isArray(f.linkshells) ? f.linkshells : []).map(x => clean(x)).filter(Boolean);
          const ids = names.map(nm => (this.one("SELECT id FROM ls WHERE name = ? AND server = ?", nm, log.server) || {}).id).filter(Boolean);
          if (log.ls_id) ids.push(log.ls_id);
          full = ids.some(id => this.one("SELECT 1 FROM ls_members WHERE ls_id = ? AND char_id = ?", id, me.id));
        }
        const sc = this.scored(0);
        const mysc = this.one(`SELECT score FROM (${sc.sql}) WHERE id = ?`, ...sc.args, log.id);
        let fight = this.privacy(f, log, full), who = log.who;
        if (log.up_hidden && !mine) { fight = rename(fight, log.who, HIDDEN); who = HIDDEN; }   // (an uploader who hid their name)
        return json({ id: log.id, who, server: log.server, vis: log.vis, mine: !!mine, created: log.created, fought: log.fought, area: log.area || "other",
                      score: mysc ? mysc.score : null, job: JOBS[log.my_job] || "",
                      ls: log.ls_id ? (this.one("SELECT name FROM ls WHERE id = ?", log.ls_id) || {}).name : null, limited: !full, fight });
      }
      const lsm = p.match(/^\/ls\/(\d+)$/);
      if (lsm && m === "GET") {
        const me = this.me(req);
        const l = this.one("SELECT id, name, server, created FROM ls WHERE id = ?", lsm[1] | 0);
        if (!l) return err("No such linkshell.", 404);
        const cs = this.charScores(0, 0);
        const mem = this.all(`SELECT c.id, c.name, c.job, c.hide_name, s.score, s.n FROM ls_members m JOIN chars c ON c.id = m.char_id
            LEFT JOIN (${cs.sql}) s ON s.char_id = c.id WHERE m.ls_id = ? ORDER BY s.score DESC, c.name`, ...cs.args, l.id);
        const inLs = me && this.one("SELECT 1 FROM ls_members WHERE ls_id = ? AND char_id = ?", l.id, me.id);
        const b = this.lsBoard(0).find(r => r.id === l.id) || {};
        // (each boss it killed: its fastest kill, how many times, and where that time ranks among all linkshells)
        const kills = this.all(`SELECT k.mob, k.area, k.fastest, k.n, k.log_id,
            (SELECT COUNT(*) FROM (SELECT kill_ls, MIN(dur) AS f FROM logs WHERE killed = 1 AND vis = 'public' AND kill_ls IS NOT NULL AND mob = k.mob GROUP BY kill_ls) o WHERE o.f < k.fastest) + 1 AS place,
            (SELECT COUNT(DISTINCT kill_ls) FROM logs WHERE killed = 1 AND vis = 'public' AND kill_ls IS NOT NULL AND mob = k.mob) AS of
            FROM (SELECT mob, area, MIN(dur) AS fastest, COUNT(*) AS n,
              (SELECT id FROM logs l2 WHERE l2.kill_ls = ? AND l2.mob = l.mob AND l2.killed = 1 AND l2.vis = 'public' ORDER BY dur LIMIT 1) AS log_id
              FROM logs l WHERE kill_ls = ? AND killed = 1 AND vis = 'public' GROUP BY mob) k ORDER BY k.n DESC`, l.id, l.id);
        return json({ ...l, count: mem.length, member: !!inLs, score: b.score ?? null, rank: b.rank ?? null, players: b.players ?? null, speed: b.speed ?? null,
                      kills, hidden: mem.filter(x => x.hide_name && !inLs).length,
                      members: mem.filter(x => !x.hide_name || inLs).map(x => ({ name: x.name, job: JOBS[x.job] || "", score: x.score ?? null, bosses: x.n || 0 })) });
      }
      // ---- leaderboards: only the uploader's own numbers, only public logs, fights of 30 s or more, each character once (their best)
      if (p === "/areas" && m === "GET") {                          // (the sections, and the bosses fought in each)
        const rows = this.all(`SELECT area, mob, COUNT(*) AS n, SUM(killed) AS kills, MIN(CASE WHEN killed = 1 THEN dur END) AS fastest,
            MAX(my_dps) AS top_dps, MAX(created) AS last FROM logs WHERE vis = 'public' GROUP BY area, mob ORDER BY n DESC`);
        const out = AREAS.map(a => ({ id: a.id, name: a.name, n: 0, bosses: [] }));
        for (const r of rows) { const a = out.find(x => x.id === (r.area || "other")) || out[out.length - 1]; a.n += r.n; a.bosses.push(r); }
        return json({ areas: out });
      }
      if (p === "/boards" && m === "GET") {
        const q = url.searchParams;
        const kind = q.get("kind") || "dps";
        const where = ["l.vis = 'public'", "l.dur >= 30"], args = [];
        const j = JOBS.indexOf(String(q.get("job") || "").toUpperCase());
        if (j > 0) { where.push("l.my_job = ?"); args.push(j); }
        if (q.get("mob")) { where.push("l.mob = ?"); args.push(clean(q.get("mob"))); }
        if (q.get("area")) { where.push("l.area = ?"); args.push(clean(q.get("area"), 12)); }
        const since = { week: 7, month: 30 }[q.get("since")];
        if (since) { where.push("l.created >= ?"); args.push(Date.now() - since * DAY); }
        if (q.get("server")) { where.push("l.server = ?"); args.push(clean(q.get("server"))); }
        if (kind === "score" || kind === "ls") {
          const cs = this.charScores(since, kind === "score" ? j : 0);
          if (kind === "score") {
            const rows = this.all(`SELECT c.name AS who, c.server, c.job AS jobn, s.score, s.n FROM (${cs.sql}) s JOIN chars c ON c.id = s.char_id AND c.hide_name = 0
              ORDER BY s.score DESC, s.n DESC LIMIT 50`, ...cs.args);
            rows.forEach(r => { r.my_job = JOBS[r.jobn] || ""; delete r.jobn; });
            return json({ rows });
          }
          return json({ rows: this.lsBoard(since).filter(r => r.score != null).slice(0, 50) });
        }
        if (kind === "kills") {                                     // (each linkshell's fastest kill of each boss)
          const w2 = ["l.killed = 1", "l.vis = 'public'", "l.kill_ls IS NOT NULL"], a2 = [];
          if (q.get("mob")) { w2.push("l.mob = ?"); a2.push(clean(q.get("mob"))); }
          if (q.get("area")) { w2.push("l.area = ?"); a2.push(clean(q.get("area"), 12)); }
          if (since) { w2.push("l.created >= ?"); a2.push(Date.now() - since * DAY); }
          const rows = this.all(`SELECT * FROM (SELECT l.id, l.mob, l.dur, l.created, ls.id AS ls_id, ls.name, ls.server, c.name AS who,
              ROW_NUMBER() OVER (PARTITION BY l.kill_ls, l.mob ORDER BY l.dur, l.created) AS rn
              FROM logs l JOIN ls ON ls.id = l.kill_ls JOIN chars c ON c.id = l.char_id AND c.hide_name = 0 WHERE ${w2.join(" AND ")}) WHERE rn = 1 ORDER BY mob, dur LIMIT 100`, ...a2);
          const mobs = this.all("SELECT mob, COUNT(*) AS n FROM logs WHERE killed = 1 AND vis = 'public' AND kill_ls IS NOT NULL GROUP BY mob ORDER BY n DESC LIMIT 60");
          return json({ rows, mobs });
        }
        const col = kind === "ws" ? "l.my_ws" : kind === "party" ? "l.dps" : kind === "heal" ? "l.my_heal" : kind === "tank" ? "COALESCE(l.my_val, l.my_dps)" : "l.my_dps";
        if (kind === "ws") where.push("l.my_ws > 0");
        if (kind === "heal") where.push("l.my_role = 'healer'");
        if (kind === "tank") where.push("l.my_role = 'tank'");
        if (kind === "dps") where.push("COALESCE(l.my_role, 'dps') = 'dps'");
        // (each character's best log: the highest value, then the newest)
        const rows = this.all(`SELECT * FROM (SELECT l.id, c.name AS who, l.server, l.mob, l.dur, l.my_job, l.my_ws_name, l.created, ${col} AS v,
            ROW_NUMBER() OVER (PARTITION BY l.char_id ORDER BY ${col} DESC, l.created DESC) AS rn
            FROM logs l JOIN chars c ON c.id = l.char_id AND c.hide_name = 0 WHERE ${where.join(" AND ")}) WHERE rn = 1 ORDER BY v DESC LIMIT 50`, ...args);
        if (rows.length) {                                            // (each row's parse)
          const sc = this.scored(0), ids = rows.map(r => r.id);
          const got = new Map(this.all(`SELECT id, score FROM (${sc.sql}) WHERE id IN (${ids.map(() => "?").join(",")})`, ...sc.args, ...ids).map(x => [x.id, x.score]));
          rows.forEach(r => r.score = got.has(r.id) ? got.get(r.id) : null);
        }
        rows.forEach(r => { r.my_job = JOBS[r.my_job] || ""; delete r.rn; });
        const mobs = this.all("SELECT mob, COUNT(*) AS n FROM logs WHERE vis = 'public' AND dur >= 30 GROUP BY mob ORDER BY n DESC LIMIT 60");
        return json({ rows, mobs });
      }
      if (p === "/char" && m === "GET") {                             // (a character's page: score, best per job, recent fights)
        const c = this.one("SELECT id, name, server, job, created, hide_name FROM chars WHERE name = ? AND server = ?", clean(url.searchParams.get("name"), 16), clean(url.searchParams.get("server") || "CatsEyeXI"));
        if (!c) return err("Nobody by that name has linked their character.", 404);
        const me0 = this.me(req);
        if (c.hide_name && !(me0 && me0.id === c.id)) return err("This player has chosen to hide their name.", 404);
        const cs = this.charScores(0), sc = this.scored(0);
        const mine = this.one(`SELECT score, n FROM (${cs.sql}) WHERE char_id = ?`, ...cs.args, c.id);
        const jobs = this.all(`SELECT my_job, MAX(my_dps) AS dps, MAX(score) AS score, COUNT(*) AS n FROM (${sc.sql}) WHERE char_id = ? GROUP BY my_job ORDER BY score DESC`, ...sc.args, c.id);
        jobs.forEach(r => r.my_job = JOBS[r.my_job] || "");
        const recent = this.all(`SELECT l.id, l.mob, l.dur, l.dps, l.my_dps, l.my_job, l.my_ws, l.my_ws_name, l.deaths, l.created, l.my_role, l.my_heal, s.score FROM logs l
            LEFT JOIN (${sc.sql}) s ON s.id = l.id WHERE l.char_id = ? AND l.vis = 'public' ORDER BY l.created DESC LIMIT 30`, ...sc.args, c.id);
        recent.forEach(r => r.my_job = JOBS[r.my_job] || "");
        const bosses = this.all(`SELECT l.mob, l.area, MAX(s.score) AS best, MAX(l.my_dps) AS dps, MAX(l.my_heal) AS hps, SUM(l.killed) AS kills, COUNT(*) AS n,
            MIN(CASE WHEN l.killed = 1 THEN l.dur END) AS fastest FROM logs l LEFT JOIN (${sc.sql}) s ON s.id = l.id
            WHERE l.char_id = ? AND l.vis = 'public' GROUP BY l.mob ORDER BY best DESC, n DESC`, ...sc.args, c.id);
        return json({ name: c.name, server: c.server, job: JOBS[c.job] || "", since: c.created, score: mine ? mine.score : null, scored: mine ? mine.n : 0,
                      jobs, recent, bosses, ls: this.lsOf(c.id) });
      }
      if (p === "/ls" && m === "GET") {                               // (every linkshell: rank, score, members, kills)
        const board = new Map(this.lsBoard(0).map(r => [r.id, r]));
        const rows = this.all(`SELECT ls.id, ls.name, ls.server, (SELECT COUNT(*) FROM ls_members m WHERE m.ls_id = ls.id) AS members,
            (SELECT COUNT(*) FROM logs l WHERE l.kill_ls = ls.id AND l.killed = 1 AND l.vis = 'public') AS kills,
            (SELECT COUNT(DISTINCT mob) FROM logs l WHERE l.kill_ls = ls.id AND l.killed = 1 AND l.vis = 'public') AS bosses FROM ls`)
          .map(r => { const b = board.get(r.id) || {}; return { ...r, score: b.score ?? null, rank: b.rank ?? null, players: b.players ?? null, speed: b.speed ?? null }; })
          .filter(r => r.members > 0 || r.kills > 0)
          .sort((a, b) => (a.rank ?? 1e9) - (b.rank ?? 1e9) || b.kills - a.kills || b.members - a.members || a.name.localeCompare(b.name));
        return json({ ls: rows });
      }
      return err("Not found.", 404);
    } catch (e) {
      return err("Something went wrong: " + (e && e.message || e), 500);
    }
  }

  // ---- linkshells: every one that has a scored member or a kill, best first (score null = not enough yet)
  lsBoard(since) {
    const cs = this.charScores(since, 0);
    const pl = this.all(`SELECT ls.id, ls.name, ls.server, CAST(ROUND(AVG(s.score)) AS INTEGER) AS players, COUNT(*) AS n,
        (SELECT c.name FROM (${cs.sql}) s2 JOIN chars c ON c.id = s2.char_id AND c.hide_name = 0 JOIN ls_members m2 ON m2.char_id = s2.char_id
         WHERE m2.ls_id = ls.id ORDER BY s2.score DESC LIMIT 1) AS top
      FROM ls JOIN ls_members m ON m.ls_id = ls.id JOIN (${cs.sql}) s ON s.char_id = m.char_id
      GROUP BY ls.id`, ...cs.args, ...cs.args);
    // (kill speed: for each boss, the share of other linkshells whose fastest kill is slower; 2 others at least.
    //  A linkshell's score: the average of its players' scores and its kill speed - either alone if it has one)
    const sp = this.speed(since);
    const by = new Map();
    for (const r of pl) by.set(r.id, { ...r, speed: null, bosses: 0 });
    for (const [lsId, v] of sp) {
      let r = by.get(lsId);
      if (!r) { const l = this.one("SELECT id, name, server FROM ls WHERE id = ?", lsId); if (!l) continue; r = { ...l, players: null, n: 0, top: null }; by.set(lsId, r); }
      r.speed = v.score; r.bosses = v.n;
    }
    const rows = [...by.values()].map(r => ({ ...r, score: Math.round(r.players != null && r.speed != null ? (r.players + r.speed) / 2 : (r.players ?? r.speed)) }))
      .map(r => isNaN(r.score) ? { ...r, score: null } : r).sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || b.n - a.n);
rows.forEach((r, i) => r.rank = r.score == null ? null : i + 1);
return rows;
  }

  // ---- a log as seen from outside the uploader's linkshells: the uploader, trusts and every player who LINKED their
  // character (linking = agreeing to be shown; not if they ticked Hide my name) as they are; every other player folded
  // into one "Rest of party" line, so party totals and the graph still make sense but nobody unlinked is singled out
  onlyMine(f, log) {
    const REST = "Rest of party";
    const keep = new Set([log.who]);
    const ms = Array.isArray(f.members) ? f.members : [];
    for (const x of ms) {
      if (x.trust) { keep.add(String(x.name)); continue; }
      const c = this.one("SELECT hide_name FROM chars WHERE name = ? AND server = ?", String(x.name), log.server);
      if (c && !c.hide_name) keep.add(String(x.name));
    }
    const nm = s => keep.has(s) ? s : REST;
    const others = ms.filter(x => !keep.has(String(x.name)));
    const members = ms.filter(x => keep.has(String(x.name))).map(x => ({ name: String(x.name), job: JOBS[x.job] || "", trust: !!x.trust, me: String(x.name) === log.who }));
    if (others.length) members.push({ name: REST, job: others.length + " players", trust: false, me: false, rest: true });
    return {
      mob: f.mob, dur: f.dur, taken: f.taken | 0, limited: true,
      members,
      ev: (f.ev || []).map(e => [e[0], nm(String(e[1])), e[2], e[3], e[4], keep.has(String(e[1])) ? e[5] : "", e[6]]),
      deaths: (f.deaths || []).filter(d => keep.has(String(d[1]))).map(d => [d[0], String(d[1])]),
      heal: (Array.isArray(f.heal) ? f.heal : []).map(h => [h[0], nm(String(h[1])), h[2], keep.has(String(h[1])) ? h[3] : ""]), killed: !!f.killed,
      hp: Object.fromEntries(Object.entries(f.hp || {}).filter(([k]) => keep.has(k))),
      others: others.length,
    };
  }

  // ---- parses (as Warcraft Logs): each public fight of 30 s or more gets a 0-100 parse ON ITS BOSS: the share of OTHER
  // characters on that boss, job and role whose best fight it beats (100 = better than all of them); none until 3 others
  // have fights there. A character's score is the average of their best parse on each boss.
  scored(since, job) {
    const w = ["vis = 'public'", "dur >= 30", "my_job > 0"], a = [];
    if (since) { w.push("created >= ?"); a.push(Date.now() - since * DAY); }
    const base = w.join(" AND "), ba = [...a];
    if (job > 0) { w.push("my_job = ?"); a.push(job); }
    // (the value: my_val, by role - boss damage a second, or healing a second for healers; older logs: their DPS.
    //  Compared with the same job in the same role: a WHM healer with WHM healers, a PLD with PLDs.)
    return { sql: `SELECT l.id, l.char_id, l.my_job, COALESCE(l.my_role, 'dps') AS my_role, COALESCE(l.my_val, l.my_dps) AS my_val, l.my_dps, l.mob, l.created, l.dur,
        (SELECT CASE WHEN COUNT(*) >= 3 THEN CAST(ROUND(100.0 * SUM(b.b < COALESCE(l.my_val, l.my_dps)) / COUNT(*)) AS INTEGER) END
           FROM (SELECT char_id, mob, my_job, COALESCE(my_role, 'dps') AS my_role, MAX(COALESCE(my_val, my_dps)) AS b FROM logs WHERE ${base} GROUP BY char_id, mob, my_job, COALESCE(my_role, 'dps')) b
           WHERE b.mob = l.mob AND b.my_job = l.my_job AND b.my_role = COALESCE(l.my_role, 'dps') AND b.char_id != l.char_id) AS score
        FROM logs l WHERE ${w.map(x => "l." + x).join(" AND ")}`, args: [...ba, ...a] };
  }
  speed(since) {                                                    // (linkshell id -> { score, n bosses }: kill speed)
    const w = ["killed = 1", "vis = 'public'", "kill_ls IS NOT NULL", "dur >= 10"], a = [];
    if (since) { w.push("created >= ?"); a.push(Date.now() - since * DAY); }
    const best = this.all(`SELECT kill_ls, mob, MIN(dur) AS t FROM logs WHERE ${w.join(" AND ")} GROUP BY kill_ls, mob`, ...a);
    const per = {};
    for (const b of best) (per[b.mob] = per[b.mob] || []).push(b);
    const acc = new Map();
    for (const list of Object.values(per)) {
      if (list.length < 3) continue;                                 // (the linkshell and 2 others at least)
      for (const b of list) {
        const others = list.filter(o => o.kill_ls !== b.kill_ls);
        const sc = 100 * others.filter(o => o.t > b.t).length / others.length;
        const v = acc.get(b.kill_ls) || { sum: 0, n: 0 }; v.sum += sc; v.n++; acc.set(b.kill_ls, v);
      }
    }
    return new Map([...acc].map(([k, v]) => [k, { score: Math.round(v.sum / v.n), n: v.n }]));
  }
  charScores(since, job) {                                          // (job: that job's fights only)
    const s = this.scored(since, job);
    // (as Warcraft Logs: the average of each boss's best parse - n = how many bosses)
    return { sql: `SELECT char_id, CAST(ROUND(AVG(best)) AS INTEGER) AS score, COUNT(*) AS n FROM (SELECT char_id, mob, MAX(score) AS best
        FROM (${s.sql}) WHERE score IS NOT NULL GROUP BY char_id, mob) GROUP BY char_id`, args: s.args };
  }

  syncLs(charId, server, names) {                                   // (the linkshells YunaUI saw you in: you join them, leave the others)
    if (!Array.isArray(names)) return;
    const now = Date.now();
    const keep = [];
    for (const n0 of names.slice(0, 2)) {
      const n = clean(n0, 20);
      if (!/^[A-Za-z0-9 ]{2,20}$/.test(n)) continue;
      this.sql.exec("INSERT OR IGNORE INTO ls (name, server, created) VALUES (?, ?, ?)", n, server, now);
      const l = this.one("SELECT id FROM ls WHERE name = ? AND server = ?", n, server);
      this.sql.exec("INSERT OR REPLACE INTO ls_members (ls_id, char_id, seen) VALUES (?, ?, ?)", l.id, charId, now);
      keep.push(l.id);
    }
    this.sql.exec(`DELETE FROM ls_members WHERE char_id = ? ${keep.length ? "AND ls_id NOT IN (" + keep.join(",") + ")" : ""}`, charId);
  }

  summary(f, ch) {                                                   // (the numbers the list shows, worked out once)
    if (!f || !Array.isArray(f.ev)) return null;
    const dur = Math.max(1, +f.dur || 1);
    const by = {};
    let total = 0, best = null, mine = null;
    for (const e of f.ev) {
      if (!Array.isArray(e) || e[6] || e[4] === "miss") continue;
      const d = +e[3] || 0; if (d <= 0) continue;
      by[e[1]] = (by[e[1]] || 0) + d; total += d;
      if (e[2] === "Weapon skill" && (!best || d > best[0])) best = [d, String(e[5] || "Weapon skill")];
      if (e[2] === "Weapon skill" && e[1] === ch.name && (!mine || d > mine[0])) mine = [d, String(e[5] || "Weapon skill")];
    }
    if (total <= 0) return null;
    const meM = (f.members || []).find(x => x.me) || {};
    // (the uploader's score value, by role: damage on the BOSS for damage dealers and tanks (tanks are only ever compared
    //  with tanks), healing for healers. A healer is whoever healed more than they hit, so a healing RDM and a melee RDM
    //  are compared separately; PLD and RUN are always tanks, WHM always a healer.)
    let bossMine = 0, heal = 0;
    for (const e of f.ev) if (Array.isArray(e) && !e[6] && e[4] !== "miss" && e[1] === ch.name && (f.boss_known ? e[7] : true)) bossMine += +e[3] || 0;
    for (const h of (f.heal || [])) if (Array.isArray(h) && h[1] === ch.name) heal += +h[2] || 0;
    const job = meM.job | 0;
    const role = [7, 22].includes(job) ? "tank" : (job === 3 || heal > (by[ch.name] || 0)) ? "healer" : "dps";   // (WHM: always a healer)
    return { mob: clean(f.mob || "Fight", 40), dur, total: Math.round(total), dps: total / dur, my_dps: (by[ch.name] || 0) / dur,
             my_job: meM.job | 0, members: Object.keys(by).length, best_ws: best ? Math.round(best[0]) : 0,
             best_ws_name: best ? clean(best[1], 40) : null, my_ws: mine ? Math.round(mine[0]) : 0, my_ws_name: mine ? clean(mine[1], 40) : null, deaths: Array.isArray(f.deaths) ? f.deaths.length : 0,
             my_role: role, my_heal: heal / dur, my_val: (role === "healer" ? heal : bossMine) / dur };
  }

  privacy(f, log, full = true) {                                     // (names show, except players who chose to hide theirs)
    if (!full) return this.onlyMine(f, log);
    const map = {};
    let n = 0;
    const tot = {};                                                  // (numbered by damage dealt: Party member 1 did the most)
    for (const e of (f.ev || [])) if (!e[6] && e[4] !== "miss") tot[e[1]] = (tot[e[1]] || 0) + (+e[3] || 0);
    const members = (Array.isArray(f.members) ? [...f.members] : []).sort((a, b) => (tot[b.name] || 0) - (tot[a.name] || 0));
    for (const x of members) {
      const name = String(x.name || "");
      if (name === log.who || x.trust) { map[name] = name; continue; }
      const c = this.one("SELECT hide_name FROM chars WHERE name = ? AND server = ?", name, log.server);
      map[name] = c && c.hide_name ? `Party member ${++n}` : name;
    }
    const nm = s => (s in map) ? map[s] : (s === log.who ? s : (map[s] = `Party member ${++n}`));
    return {
      mob: f.mob, dur: f.dur, taken: f.taken | 0,
      members: members.map(x => ({ name: nm(String(x.name || "")), job: JOBS[x.job] || "", trust: !!x.trust, me: String(x.name) === log.who })),
      ev: (f.ev || []).map(e => [e[0], nm(String(e[1])), e[2], e[3], e[4], e[5], e[6]]),
      deaths: (f.deaths || []).map(d => [d[0], nm(String(d[1]))]),
      heal: (Array.isArray(f.heal) ? f.heal : []).map(h => [h[0], nm(String(h[1])), h[2], h[3]]), killed: !!f.killed,
      hp: Object.fromEntries(Object.entries(f.hp || {}).map(([k, v]) => [nm(k), v])),
    };
  }
}
