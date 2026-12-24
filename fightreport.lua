-- YunaUI - Copyright (C) 2026 Yunas - https://github.com/YunasXI/yunaui
-- GPL-3.0 with an attribution term: keep this credit (see NOTICE and LICENSE).
-- Fight report: part of the Damage Meter (dps.lua). Each fight the meter keeps also keeps its timeline here - every
-- hit, weapon skill, skillchain and hit taken with its second, everyone's HP each second and who fell - and the
-- report draws it: damage over time for each party member, weapon skills and skillchains marked on it, an HP lane for
-- each member, deaths, and the fight's highlights. dps.lua gives it its ImGui, colours and helpers (FR.init).

local FR = { show = { false }, seg = nil, sel = nil, hov = nil };
local X;                                                             -- (what dps.lua hands over: imgui, C, JOB_COL, U4, DL, fmt, ...)

local EV_MAX, HP_MAX = 9000, 1800;                                   -- (a long fight keeps its first 9000 lines / 30 minutes of HP)
-- Skillchain names by the message that carried their damage (the meter's SC_MSG); others are just "Skillchain"
FR.SC = { [288] = 'Light', [289] = 'Darkness', [290] = 'Gravitation', [291] = 'Fragmentation', [292] = 'Distortion',
          [293] = 'Fusion', [294] = 'Compression', [295] = 'Liquefaction', [296] = 'Induration', [297] = 'Reverberation',
          [298] = 'Transfixion', [299] = 'Scission', [300] = 'Detonation', [301] = 'Impaction', [767] = 'Radiance', [768] = 'Umbra' };
-- One colour per member line, picked by their place in the damage list: clear apart on the dark panel
FR.PAL = { { 0.96, 0.74, 0.32 }, { 0.42, 0.72, 1.00 }, { 1.00, 0.44, 0.60 }, { 0.40, 0.88, 0.62 }, { 0.72, 0.54, 1.00 },
           { 1.00, 0.58, 0.30 }, { 0.36, 0.86, 0.90 }, { 0.92, 0.90, 0.56 }, { 0.86, 0.56, 0.86 }, { 0.62, 0.80, 0.46 },
           { 0.70, 0.70, 0.78 }, { 0.98, 0.70, 0.70 } };

function FR.init(x) X = x; end

----------------------------------------------------------------------------------------------------
-- Recording (called by dps.lua)
----------------------------------------------------------------------------------------------------
local function tl(seg)
    local f = seg.fr;
    if f == nil then
        f = { ev = {}, hp = {}, deaths = {}, hp_t = 0 }; seg.fr = f;
        pcall(function() f.zone = AshitaCore:GetMemoryManager():GetParty():GetMemberZone(0); end);   -- (the site sorts fights by zone)
    end
    return f;
end
-- A line of damage dealt (taken = false) or taken (true) at t: { second, name, category, damage, kind, ability, taken }
function FR.hit(seg, t, who, cat, dmg, kind, abil, taken, tsid)
    if seg == nil or who == nil then return; end
    local f = tl(seg);
    if #f.ev >= EV_MAX then return; end
    f.ev[#f.ev + 1] = { t - seg.start, who.name or '?', cat, dmg or 0, kind, abil, taken and true or false, who.job, (not taken) and tsid or nil };
    FR.note(f, who.name, who.job, type(who.key) == 'number' and who.key >= 0x01000000, who.me);
end
function FR.note(f, name, job, trust, me)                            -- (the party as the fight saw it: job, trust or player, you)
    if not name or name == '' then return; end
    f.mem = f.mem or {};
    local m = f.mem[name];
    if m == nil then m = {}; f.mem[name] = m; end
    if job and job > 0 then m.job = job; end
    if trust then m.trust = true; end
    if me then m.me = true; end
end
-- A cure that landed on someone in the party / alliance: the healers' part of the fight
function FR.heal(seg, t, who, amt, spell)
    if seg == nil or who == nil or not amt or amt <= 0 then return; end
    local f = tl(seg);
    f.heal = f.heal or {};
    if #f.heal >= EV_MAX then return; end
    f.heal[#f.heal + 1] = { t - seg.start, who.name or '?', amt, spell };
    FR.note(f, who.name, who.job, type(who.key) == 'number' and who.key >= 0x01000000, who.me);
end
-- A party member fell (twice in 3 s is the same death: "defeats" and "falls to the ground")
function FR.death(seg, t, name)
    if seg == nil or name == nil then return; end
    local f = tl(seg);
    local s0 = t - seg.start;
    for _, d in ipairs(f.deaths) do if d[2] == name and math.abs(d[1] - s0) < 3 then return; end end
    f.deaths[#f.deaths + 1] = { s0, name };
end
-- Everyone's HP % once a second while the fight goes on (the HP lanes and "close calls")
function FR.tick(seg, t, BREAK)
    if seg == nil or t - seg.last >= BREAK or seg.done_at then return; end   -- (no HP samples once the boss is dead)
    local f = tl(seg);
    if t - f.hp_t < 1 then return; end
    f.hp_t = t;
    local s0 = t - seg.start;
    pcall(function()
        local pm = AshitaCore:GetMemoryManager():GetParty();
        local zone = pm:GetMemberZone(0);
        for i = 0, 17 do
            if pm:GetMemberIsActive(i) == 1 and pm:GetMemberServerId(i) ~= 0 and (i == 0 or pm:GetMemberZone(i) == zone) then
                local name = pm:GetMemberName(i);
                if name and name ~= '' then
                    local h = f.hp[name];
                    if h == nil then h = { job = pm:GetMemberMainJob(i) }; f.hp[name] = h; end
                    local sid = pm:GetMemberServerId(i) or 0;
                    FR.note(f, name, pm:GetMemberMainJob(i), sid >= 0x01000000, i == 0);
                    if #h < HP_MAX then h[#h + 1] = { s0, pm:GetMemberHPPercent(i) or 0 }; end
                end
            end
        end
    end);
end

----------------------------------------------------------------------------------------------------
-- The numbers the report shows (worked out once per fight and again while it's still going)
----------------------------------------------------------------------------------------------------
function FR.crunch(seg)
    local f = seg.fr or { ev = {}, hp = {}, deaths = {} };
    local dur = math.max(1, (seg.ended or seg.last) - seg.start);
    local key = #f.ev .. ':' .. #f.deaths .. ':' .. math.floor(dur);
    if f.cache and f.cache_key == key then return f.cache; end
    local n = math.max(1, math.ceil(dur));
    local who, order = {}, {};
    local best_hit, best_ws, sc = nil, nil, {};
    local taken = {};
    for _, e in ipairs(f.ev) do
        local s0, name, cat, d, kind = e[1], e[2], e[3], e[4], e[5];
        if e[7] then
            if kind ~= 'miss' then taken[name] = (taken[name] or 0) + d; end
        elseif kind ~= 'miss' and d > 0 then
            local w = who[name];
            if w == nil then w = { name = name, job = e[8], total = 0, sec = {}, ws = {}, hits = 0, crits = 0 }; who[name] = w; order[#order + 1] = w; end
            local b = math.min(n, math.floor(s0) + 1);
            w.sec[b] = (w.sec[b] or 0) + d;
            w.total = w.total + d;
            if e[8] and e[8] > 0 then w.job = e[8]; end
            if cat == 'Melee' or cat == 'Ranged' then w.hits = w.hits + 1; if kind == 'crit' then w.crits = w.crits + 1; end end
            if not best_hit or d > best_hit[3] then best_hit = { name, (cat == 'Skillchain') and ((e[6] or '') .. ' skillchain') or (e[6] or cat), d, s0 }; end
            if cat == 'Weapon skill' then
                w.ws[#w.ws + 1] = { s0, e[6] or 'Weapon skill', d };
                if not best_ws or d > best_ws[3] then best_ws = { name, e[6] or 'Weapon skill', d, s0 }; end
            elseif cat == 'Skillchain' then
                sc[#sc + 1] = { s0, e[6] or 'Skillchain', d, name };
            end
        end
    end
    table.sort(order, function(a, b) return a.total > b.total; end);
    local top = 1;
    for i, w in ipairs(order) do
        w.col = FR.PAL[(i - 1) % #FR.PAL + 1];
        w.dps = w.total / dur;
        -- the line: damage per second over the 6 seconds up to each second (FFXI hits come in bursts: a raw second is spiky)
        local line, acc, win = {}, 0, 6;
        for b = 1, n do
            acc = acc + (w.sec[b] or 0) - (w.sec[b - win] or 0);
            line[b] = acc / math.min(win, b);
            if line[b] > top then top = line[b]; end
        end
        w.line = line;
    end
    local low = nil;                                                 -- (the closest call: the lowest HP anyone came back from)
    local fell = {};
    for _, d in ipairs(f.deaths or {}) do fell[d[2]] = true; end
    for name, h in pairs(f.hp) do if not fell[name] then
        for _, p in ipairs(h) do
            if p[2] > 0 and (not low or p[2] < low[2]) then low = { name, p[2], p[1] }; end
        end
    end end
    local tk_top = nil;
    for name, d in pairs(taken) do if not tk_top or d > tk_top[2] then tk_top = { name, d }; end end
    local sum = 0;
    for _, w in ipairs(order) do sum = sum + w.total; end
    local c = { dur = dur, n = n, who = order, top = top, best_hit = best_hit, best_ws = best_ws, sc = sc, low = low,
                taken = taken, tk_top = tk_top, sum = sum, deaths = f.deaths, hp = f.hp };
    f.cache, f.cache_key = c, key;
    return c;
end

----------------------------------------------------------------------------------------------------
-- Drawing
----------------------------------------------------------------------------------------------------
----------------------------------------------------------------------------------------------------
-- yunaui.com FIGHT LOGS: /yui link CODE (from the site's Log in) and the report's Upload
----------------------------------------------------------------------------------------------------
FR.web = { state = nil, msg = nil, url = nil, vis = 'public' };
function FR.base()                                                   -- (/dps web test: the site running on this PC, for testing; /dps web live: yunaui.com)
    if type(rawget(_G, 'YUI_WEB_BASE')) == 'string' then return YUI_WEB_BASE; end
    local S = X and X.settings and X.settings();
    if S and S.web_test then return 'http://127.0.0.1:8787'; end
    return 'https://www.yunaui.com';
end
function FR.why(ok, res, d)                                          -- (what went wrong, in words)
    if type(d) == 'table' and d.error then return tostring(d.error); end
    if not ok then return 'could not reach ' .. FR.base() .. ' (' .. tostring(res) .. ')'; end
    if res and res.status then return FR.base() .. ' answered ' .. tostring(res.status) .. ' (is Fight logs on that site yet?)'; end
    return 'no answer';
end
local function can_web() local v = rawget(_G, 'vana'); return type(v) == 'table' and type(v.http) == 'table' and type(v.async) == 'function'; end
local function me_info()
    local name, job, ls = nil, 0, {};
    pcall(function()
        local pm = AshitaCore:GetMemoryManager():GetParty();
        name, job = pm:GetMemberName(0), pm:GetMemberMainJob(0) or 0;
    end);
    for sl = 1, 2 do
        pcall(function() local r = vana.game.linkshell(sl); if type(r) == 'table' and type(r.name) == 'string' and r.name ~= '' then ls[#ls + 1] = r.name; end end);
    end
    return name, job, ls;
end
function FR.link(code)
    if not can_web() then X.msg('Linking needs VanaCore.'); return; end
    code = tostring(code or ''):upper():gsub('%s', '');
    if not code:match('^YUNA%-%w+$') then X.msg('Type the code yunaui.com shows: /yui link YUNA-XXXX (on yunaui.com/logs, press Log in).'); return; end
    local name, job, ls = me_info();
    if not name or name == '' then X.msg('Log in to a character first.'); return; end
    X.msg('Linking ' .. name .. ' to ' .. FR.base() .. '...');
    vana.async(function()
        local ok, res = pcall(function()
            return vana.http.post(FR.base() .. '/api/fl/game/link', { code = code, name = name, server = 'CatsEyeXI', job = job, linkshells = ls }, { timeout = 20 }):await();
        end);
        local d = nil;
        if ok and res then pcall(function() d = res:json(); end); end
        if type(d) == 'table' and d.key then
            local S = X.settings();
            S.web_key, S.web_char = d.key, name;
            X.save();
            X.msg('Linked! ' .. name .. ' is logged in on ' .. FR.base():gsub('^https?://', ''):gsub('^www%.', '') .. ', and the fight report can Upload now.');
        else
            X.msg('Could not link: ' .. FR.why(ok, res, d));
        end
    end);
end
function FR.payload(seg)                                             -- (the fight as the site wants it)
    local f = seg.fr or {};
    local boss = seg.mob_sid and seg.mob_sid[X.label(seg)];        -- (the 8th field: was this hit on the boss? scores count those)
    local ev = {};
    for i, e in ipairs(f.ev or {}) do
        ev[i] = { math.floor(e[1] * 10 + 0.5) / 10, e[2], e[3], e[4], e[5] or 'hit', e[6] or '', e[7] and true or false, (boss ~= nil and e[9] == boss) and true or false };
    end
    local heal = {};
    for i, h in ipairs(f.heal or {}) do heal[i] = { math.floor(h[1] * 10 + 0.5) / 10, h[2], h[3], tostring(h[4] or '') }; end
    local members = {};
    for name, m in pairs(f.mem or {}) do members[#members + 1] = { name = name, job = m.job or 0, trust = m.trust or false, me = m.me or false }; end
    local hp = {};
    for name, h in pairs(f.hp or {}) do
        local t = {};
        for i, p in ipairs(h) do t[i] = { math.floor(p[1]), p[2] }; end
        if #t > 0 then hp[name] = t; end
    end
    local deaths = {};
    for i, d in ipairs(f.deaths or {}) do deaths[i] = { math.floor(d[1]), d[2] }; end
    local _, _, ls = me_info();
    return { v = 1, mob = X.label(seg), dur = math.max(1, (seg.ended or seg.last) - seg.start), taken = math.floor((seg.taken and seg.taken.sum) or 0),
             fought = os.time() - math.floor(X.now() - seg.start), vis = FR.web.vis, linkshells = ls,
             members = members, ev = ev, deaths = deaths, hp = hp, heal = heal, killed = seg.done_at ~= nil, boss_known = boss ~= nil, zone = f.zone or 0 };
end
function FR.upload(seg)
    local W = FR.web;
    local S = X.settings();
    if not can_web() then W.state, W.msg = 'err', 'Uploading needs VanaCore.'; return; end
    if type(S.web_key) ~= 'string' or S.web_key == '' then
        W.state, W.msg = 'err', 'Log in on yunaui.com/logs first, then type the /yui link code it shows.';
        pcall(vana.system.open_url, FR.base() .. '/logs/');
        return;
    end
    if seg.fr and seg.fr.uploaded then W.state, W.msg, W.url = 'done', 'Already uploaded.', seg.fr.uploaded; return; end
    W.state, W.msg, W.url = 'busy', 'Uploading...', nil;
    local body = FR.payload(seg);
    vana.async(function()
        local ok, res = pcall(function()
            return vana.http.post(FR.base() .. '/api/fl/game/upload', body, { timeout = 30, headers = { ['x-yuna-key'] = S.web_key } }):await();
        end);
        local d = nil;
        if ok and res then pcall(function() d = res:json(); end); end
        if type(d) == 'table' and d.id then
            W.state, W.msg, W.url = 'done', 'Uploaded!', FR.base() .. tostring(d.url);
            if seg.fr then seg.fr.uploaded = W.url; end
        else
            W.state, W.msg = 'err', 'Upload failed: ' .. FR.why(ok, res, d);
        end
    end);
end

function FR.open(seg)
    if seg == nil then
        local list = X and X.fights and X.fights() or {};
        seg = list[1];
    end
    if seg == nil then if X and X.msg then X.msg('No fights yet: the report fills in as you fight.'); end return; end
    FR.seg, FR.show[1], FR.sel, FR.place = seg, true, nil, true;
end

local function nice_step(span, want)                                 -- (a round step for the axis: 1, 2, 5, 10, 20, 50...)
    local raw = span / math.max(1, want);
    local m = 10 ^ math.floor(math.log10(math.max(raw, 1e-9)));
    for _, k in ipairs({ 1, 2, 5, 10 }) do if raw <= k * m then return k * m; end end
    return 10 * m;
end
local function short(n)                                              -- (12345 -> "12.3k")
    if n >= 1e6 then return string.format('%.1fM', n / 1e6); end
    if n >= 1e4 then return string.format('%.0fk', n / 1e3); end
    if n >= 1e3 then return string.format('%.1fk', n / 1e3); end
    return tostring(math.floor(n + 0.5));
end
local function pt(v, w)                                             -- (an ImVec2 as a table, userdata or two numbers -> x, y)
    if type(v) == 'number' then return v, w; end
    if type(v) == 'table' then return v.x or v[1], v.y or v[2]; end
    local ok, x, y = pcall(function() return v.x, v.y; end);
    if ok then return x, y; end
    return 0, 0;
end

-- A glass card with a thin top light (the meter's own look)
function FR.card(dl, x1, y1, x2, y2, k, accent)
    local U4, DL = X.U4, X.DL;
    DL.RF(dl, x1, y1, x2, y2, U4(0.085, 0.080, 0.115, 0.92), 8 * k);
    DL.RFM(dl, x1 + 1, y1 + 1, x2 - 1, y1 + 24 * k, U4(1, 1, 1, 0.045), U4(1, 1, 1, 0.045), U4(1, 1, 1, 0), U4(1, 1, 1, 0));
    DL.R(dl, x1, y1, x2, y2, U4(1, 1, 1, 0.07), 8 * k, 0, 1);
    if accent then DL.L(dl, x1 + 10 * k, y1 + 0.5, x2 - 10 * k, y1 + 0.5, U4(accent[1], accent[2], accent[3], 0.55), 1); end
end

function FR.draw()
    if not FR.show[1] or FR.seg == nil or X == nil then return; end
    local imgui, C, U4, DL = X.imgui, X.C, X.U4, X.DL;
    local seg = FR.seg;
    local R = FR.crunch(seg);
    local k = FR.k or 1;                                             -- (sizes follow the text: worked out inside the window)
    if FR.place then
        local sw, sh = 1920, 1080;
        pcall(function() local d = imgui.GetIO().DisplaySize; sw, sh = pt(d); end);
        local w, h = math.floor(math.min(sw * 0.9, 1040 * k)), math.floor(math.min(sh * 0.86, 640 * k));
        imgui.SetNextWindowSize({ w, h }, ImGuiCond_Always);
        imgui.SetNextWindowPos({ math.floor((sw - w) / 2), math.floor((sh - h) / 2) }, ImGuiCond_Always);
        FR.place = false;
    end
    imgui.SetNextWindowSizeConstraints({ 760 * k, 470 * k }, { 4000, 4000 });
    if imgui.Begin('Fight Report##ym_fr', FR.show, bit.bor(ImGuiWindowFlags_NoTitleBar, ImGuiWindowFlags_NoCollapse,
            ImGuiWindowFlags_NoScrollbar, ImGuiWindowFlags_NoScrollWithMouse)) then
        imgui.SetWindowFontScale(1.0);
        local k2 = math.max(0.7, (tonumber(imgui.GetTextLineHeight()) or 16) / 16);
        if not FR.k or math.abs(FR.k - k2) > 0.03 then FR.k, FR.place = k2, true; end   -- (placed again at the right size)
        k = k2;
        local dl = imgui.GetWindowDrawList();
        local wx, wy = pt(imgui.GetWindowPos());
        local ww, wh = pt(imgui.GetWindowSize());
        local acc = C.gold;
        DL.R(dl, wx + 0.5, wy + 0.5, wx + ww - 0.5, wy + wh - 0.5, U4(acc[1], acc[2], acc[3], 0.35), 10 * k, 0, 1);
        local mx, my = pt(imgui.GetMousePos());
        local pad = 16 * k;

        -- HEADER: the fight's name and clock; its numbers as chips on the right; < > to the other fights; X
        local list = X.fights();
        local at = 1;
        for i, f in ipairs(list) do if f == seg then at = i; end end
        X.put_text(wx + pad, wy + 12 * k, C.muted, 'FIGHT REPORT');
        imgui.SetCursorScreenPos({ wx + pad, wy + 28 * k });
        imgui.SetWindowFontScale(1.55);
        imgui.TextColored(C.text, X.label(seg));
        imgui.SetWindowFontScale(1.0);
        local live = (seg == list[1]) and not seg.ended and (X.now() - seg.last < X.BREAK);
        local sub = string.format('%s  -  %s%s', X.clock_text(R.dur), (at == 1) and 'latest fight' or (at - 1) .. ' fight' .. ((at > 2) and 's' or '') .. ' before',
            live and '  -  still going' or '');
        X.put_text(wx + pad, wy + 62 * k, C.muted, sub);

        local chips = { { 'PARTY DAMAGE', X.fmt(R.sum) }, { 'PARTY DPS', X.fmt(R.sum / R.dur) },
                        { 'TAKEN', X.fmt((seg.taken and seg.taken.sum) or 0) }, { 'DEATHS', tostring(#R.deaths) } };
        local cx = wx + ww - pad - 40 * k;
        for i = #chips, 1, -1 do
            local ch = chips[i];
            local cw = math.max(X.text_w(ch[1]), X.text_w(ch[2]) * 1.25) + 22 * k;
            cx = cx - cw - 8 * k;
            FR.card(dl, cx, wy + 12 * k, cx + cw, wy + 66 * k, k, (i == 4 and #R.deaths > 0) and C.red or acc);
            X.put_text(cx + 11 * k, wy + 17 * k, C.muted, ch[1]);
            imgui.SetCursorScreenPos({ cx + 11 * k, wy + 37 * k });
            imgui.SetWindowFontScale(1.2);
            imgui.TextColored((i == 4 and #R.deaths > 0) and C.red or C.text, ch[2]);
            imgui.SetWindowFontScale(1.0);
        end
        -- UPLOAD to yunaui.com (with who can see it), and what came of it
        local W = FR.web;
        local VIS = { public = 'Public', ls = 'Linkshell', private = 'Only me' };
        local NEXT = { public = 'ls', ls = 'private', private = 'public' };
        local up_x = wx + pad + math.max(X.text_w(X.label(seg)) * 1.55, X.text_w(sub)) + 28 * k;
        local ux2 = cx - 10 * k;
        if ux2 - up_x > 170 * k then
            imgui.SetCursorScreenPos({ ux2 - 96 * k, wy + 16 * k });
            local busy = W.state == 'busy';
            local done = W.state == 'done' and W.seg == seg and W.url;
            if X.ghost((busy and 'Uploading' or done and 'Open' or 'Upload') .. '##ym_fr_up', { 96 * k, 22 * k }) and not busy then
                if done then pcall(vana.system.open_url, W.url); else W.seg = seg; FR.upload(seg); end
            end
            if imgui.IsItemHovered() then imgui.SetTooltip(done and 'Open this fight on yunaui.com.' or 'Put this fight on yunaui.com (Fight logs). Other players show as "Party member" unless they allowed their name.'); end
            imgui.SetCursorScreenPos({ ux2 - 96 * k, wy + 40 * k });
            if X.ghost(VIS[W.vis] .. '##ym_fr_vis', { 96 * k, 22 * k }) then W.vis = NEXT[W.vis] or 'public'; end
            if imgui.IsItemHovered() then imgui.SetTooltip('Who can see it on the site: Public, your Linkshell, or Only me. Click to change.'); end
            if W.msg and W.seg == seg then                           -- (what came of it: on the fight's own line, at the right)
                local col = (W.state == 'err') and C.red or ((W.state == 'done') and C.green or C.muted);
                local m_ = W.msg;
                while #m_ > 4 and X.text_w(m_) > ux2 - up_x do m_ = m_:sub(1, #m_ - 2); end
                if m_ ~= W.msg then m_ = m_ .. '..'; end
                X.put_text(ux2 - X.text_w(m_), wy + 66 * k, col, m_);
                if m_ ~= W.msg and mx >= ux2 - X.text_w(m_) and mx <= ux2 and my >= wy + 66 * k and my <= wy + 84 * k then imgui.SetTooltip(W.msg); end
            end
        end
        -- < > : the fight before / after (newest first)
        imgui.SetCursorScreenPos({ wx + ww - pad - 32 * k, wy + 14 * k });
        if X.ghost('X##ym_fr_x', { 28 * k, 24 * k }) then FR.show[1] = false; end
        imgui.SetCursorScreenPos({ wx + ww - pad - 32 * k, wy + 40 * k });
        if at < #list then
            if X.ghost('<##ym_fr_prev', { 14 * k, 22 * k }) then FR.seg = list[at + 1]; FR.sel = nil; end
            if imgui.IsItemHovered() then imgui.SetTooltip('The fight before'); end
        else imgui.Dummy({ 14 * k, 22 * k }); end
        imgui.SameLine(0, 0);
        if at > 1 then
            if X.ghost('>##ym_fr_next', { 14 * k, 22 * k }) then FR.seg = list[at - 1]; FR.sel = nil; end
            if imgui.IsItemHovered() then imgui.SetTooltip('The fight after'); end
        end

        -- BODY: the party on the left, the graph to the right, the highlights along the bottom
        local top = wy + 92 * k;
        local cards_h = 84 * k;
        local bottom = wy + wh - pad - cards_h - 10 * k;
        local lw = 236 * k;
        FR.card(dl, wx + pad, top, wx + pad + lw, bottom, k, acc);
        local hov_name = nil;
        local ry = top + 10 * k;
        X.put_text(wx + pad + 12 * k, ry, C.muted, 'PARTY');
        ry = ry + 22 * k;
        local best = (R.who[1] and R.who[1].total) or 1;
        for i, w in ipairs(R.who) do
            if ry + 42 * k > bottom then break; end
            local x1, x2 = wx + pad + 8 * k, wx + pad + lw - 8 * k;
            local over = mx >= x1 and mx <= x2 and my >= ry - 3 * k and my < ry + 40 * k;
            if over then hov_name = w.name; end
            local on = FR.sel == w.name;
            if on or over then DL.RF(dl, x1, ry - 3 * k, x2, ry + 40 * k, U4(1, 1, 1, on and 0.08 or 0.045), 6 * k); end
            local c = w.col;
            DL.CF(dl, x1 + 10 * k, ry + 8 * k, 4.5 * k, U4(c[1], c[2], c[3], 1));
            local jb = (w.job and X.JOBS[w.job]) or '';
            X.put_text(x1 + 22 * k, ry, C.text, w.name);
            if jb ~= '' then X.put_text(x1 + 26 * k + X.text_w(w.name), ry, C.muted, jb); end
            local dt = X.fmt(w.total);
            X.put_text(x2 - 6 * k - X.text_w(dt), ry, C.text, dt);
            local sub2 = string.format('%s DPS  -  %d%%', X.fmt(w.dps), math.floor(w.total * 100 / math.max(1, R.sum) + 0.5));
            X.put_text(x1 + 22 * k, ry + 17 * k, C.muted, sub2);
            local bx1, bx2 = x1 + 22 * k, x2 - 6 * k;
            DL.RF(dl, bx1, ry + 36 * k, bx2, ry + 38 * k, U4(1, 1, 1, 0.06), 1);
            DL.RF(dl, bx1, ry + 36 * k, bx1 + (bx2 - bx1) * w.total / best, ry + 38 * k, U4(c[1], c[2], c[3], 0.9), 1);
            if over and imgui.IsMouseClicked(0) then FR.sel = (FR.sel == w.name) and nil or w.name; end
            ry = ry + 48 * k;
        end
        if #R.who == 0 then X.put_text(wx + pad + 12 * k, ry, C.muted, 'Nobody dealt damage.'); end
        local focus = FR.sel or hov_name;

        -- the graph
        local gx1, gy1, gx2, gy2 = wx + pad + lw + 12 * k, top, wx + ww - pad, bottom;
        FR.card(dl, gx1, gy1, gx2, gy2, k, acc);
        X.put_text(gx1 + 12 * k, gy1 + 10 * k, C.muted, 'DAMAGE PER SECOND');
        local lanes = {};                                            -- (an HP lane for each member under the graph)
        local seen = {};
        for _, w in ipairs(R.who) do if R.hp[w.name] then lanes[#lanes + 1] = { name = w.name, h = R.hp[w.name] }; seen[w.name] = true; end end
        for name, h in pairs(R.hp) do if not seen[name] then lanes[#lanes + 1] = { name = name, h = h }; end end
        local lane_h, lane_gap = 9 * k, 7 * k;
        local lanes_h = math.min(#lanes, 6) * (lane_h + lane_gap);
        local px1, py1, px2 = gx1 + 56 * k, gy1 + 40 * k, gx2 - 18 * k;
        local py2 = gy2 - 28 * k - (lanes_h > 0 and (lanes_h + 30 * k) or 0);
        local n = R.n;
        local function X_(s0) return px1 + (px2 - px1) * math.max(0, math.min(1, s0 / R.dur)); end
        local topv = R.top * 1.12;
        local function Y_(v) return py2 - (py2 - py1) * math.max(0, math.min(1, v / topv)); end
        -- grid: DPS across, time along
        local ys = nice_step(topv, 4);
        local v = 0;
        while v <= topv do
            local y = Y_(v);
            DL.L(dl, px1, y, px2, y, U4(1, 1, 1, v == 0 and 0.12 or 0.05), 1);
            if v > 0 then
                local lab = short(v);
                X.put_text(px1 - 8 * k - X.text_w(lab), y - 8 * k, C.muted, lab);
            end
            v = v + ys;
        end
        local xs = nice_step(R.dur, 8);
        if xs < 5 then xs = 5; end
        local s0 = 0;
        while s0 <= R.dur + 0.01 do
            local x = X_(s0);
            DL.L(dl, x, py2, x, py2 + 4 * k, U4(1, 1, 1, 0.18), 1);
            local lab = X.clock_text(s0);
            X.put_text(x - X.text_w(lab) / 2, py2 + 6 * k, C.muted, lab);
            s0 = s0 + xs;
        end
        -- skillchains: a gold line top to bottom with its name
        for _, s in ipairs(R.sc) do
            local x = X_(s[1]);
            for yy = py1, py2, 6 * k do DL.L(dl, x, yy, x, math.min(py2, yy + 3 * k), U4(1, 0.82, 0.45, 0.45), 1); end
            DL.TF(dl, x - 4 * k, py1 - 6 * k, x + 4 * k, py1 - 6 * k, x, py1, U4(1, 0.82, 0.45, 0.9));
        end
        -- deaths: a red line and a mark
        for _, d in ipairs(R.deaths) do
            local x = X_(d[1]);
            DL.L(dl, x, py1, x, py2, U4(1, 0.35, 0.35, 0.35), 1.5);
            DL.CF(dl, x, py2, 5 * k, U4(1, 0.35, 0.35, 1));
            DL.L(dl, x - 2.5 * k, py2 - 2.5 * k, x + 2.5 * k, py2 + 2.5 * k, U4(0.1, 0, 0, 1), 1.5);
            DL.L(dl, x - 2.5 * k, py2 + 2.5 * k, x + 2.5 * k, py2 - 2.5 * k, U4(0.1, 0, 0, 1), 1.5);
        end
        -- each member's line (the one picked or under the mouse on top, with a soft fill under it)
        local step = math.max(1, math.floor(n / math.max(60, (px2 - px1) / (2 * k))));
        local function draw_line(w, a, thick, fill)
            local c, L = w.col, w.line;
            local lx, ly = nil, nil;
            for b = 1, n, step do
                local x, y = X_(b - 0.5), Y_(L[b] or 0);
                if lx then
                    if fill then DL.RFM(dl, lx, math.min(ly, y), x, py2, U4(c[1], c[2], c[3], 0.16), U4(c[1], c[2], c[3], 0.16), U4(c[1], c[2], c[3], 0), U4(c[1], c[2], c[3], 0)); end
                    DL.L(dl, lx, ly, x, y, U4(c[1], c[2], c[3], a), thick);
                end
                lx, ly = x, y;
            end
        end
        for i = #R.who, 1, -1 do
            local w = R.who[i];
            if w.name ~= focus then draw_line(w, focus and 0.25 or 0.85, 1.6 * k, false); end
        end
        local fw = nil;
        for _, w in ipairs(R.who) do if w.name == focus then fw = w; end end
        if fw then draw_line(fw, 1, 2.6 * k, true); end
        -- weapon skills: a diamond on the member's line
        local tip = nil;
        for _, w in ipairs(R.who) do
            if not focus or w.name == focus then
                local c = w.col;
                for _, e in ipairs(w.ws) do
                    local x = X_(e[1]);
                    local y = Y_(w.line[math.min(n, math.floor(e[1]) + 1)] or 0);
                    local r = (w.name == focus and 5.5 or 4.5) * k;
                    DL.TF(dl, x, y - r, x + r, y, x, y + r, U4(c[1], c[2], c[3], 1));
                    DL.TF(dl, x, y - r, x - r, y, x, y + r, U4(c[1], c[2], c[3], 1));
                    DL.L(dl, x, y - r, x + r, y, U4(1, 1, 1, 0.8), 1); DL.L(dl, x + r, y, x, y + r, U4(1, 1, 1, 0.8), 1);
                    DL.L(dl, x, y + r, x - r, y, U4(1, 1, 1, 0.8), 1); DL.L(dl, x - r, y, x, y - r, U4(1, 1, 1, 0.8), 1);
                    if math.abs(mx - x) < r + 2 and math.abs(my - y) < r + 2 then
                        tip = string.format('%s  %s\n%s damage  at %s', w.name, e[2], X.fmt(e[3]), X.clock_text(e[1]));
                    end
                end
            end
        end
        -- the HP lanes: green to red, with the name at the left
        if lanes_h > 0 then
            local ly = py2 + 46 * k;
            X.put_text(gx1 + 12 * k, ly - 24 * k, C.muted, 'HP');
            for i = 1, math.min(#lanes, 6) do
                local L = lanes[i];
                local nm = L.name;
                local lab = nm; while #lab > 2 and X.text_w(lab) > 36 * k do lab = lab:sub(1, #lab - 1); end
                X.put_text(px1 - 8 * k - X.text_w(lab), ly + lane_h / 2 - 8 * k, (nm == focus) and C.text or C.muted, lab);
                DL.RF(dl, px1, ly, px2, ly + lane_h, U4(1, 1, 1, 0.04), 2 * k);
                local h = L.h;
                for j = 1, #h do
                    local p = h[j];
                    local q = h[j + 1];
                    local x1, x2 = X_(p[1]), X_(q and q[1] or (p[1] + 1));
                    local f = math.max(0, math.min(100, p[2])) / 100;
                    local r, g = (f < 0.5) and 1 or (1 - (f - 0.5) * 1.3), (f < 0.5) and (0.25 + f * 1.3) or 0.9;
                    local a = (f >= 0.75) and 0.35 or 0.9;
                    if p[2] <= 0 then r, g, a = 0.35, 0.1, 0.9; end
                    DL.RF(dl, x1, ly, math.max(x1 + 1, x2), ly + lane_h, U4(r, g, 0.32, a));
                    if my >= ly and my <= ly + lane_h and mx >= x1 and mx < x2 then tip = string.format('%s  %d%% HP  at %s', nm, p[2], X.clock_text(p[1])); end
                end
                ly = ly + lane_h + lane_gap;
            end
        end
        -- the mouse over the graph: a line at that second and everyone's DPS there
        if not tip and mx >= px1 and mx <= px2 and my >= py1 and my <= py2 then
            local s1 = (mx - px1) / (px2 - px1) * R.dur;
            local b = math.max(1, math.min(n, math.floor(s1) + 1));
            DL.L(dl, mx, py1, mx, py2, U4(1, 1, 1, 0.22), 1);
            local lines = { X.clock_text(s1) };
            for _, w in ipairs(R.who) do
                local vv = w.line[b] or 0;
                if vv > 0 then lines[#lines + 1] = string.format('%s  %s DPS', w.name, X.fmt(vv)); DL.CF(dl, mx, Y_(vv), 3 * k, U4(w.col[1], w.col[2], w.col[3], 1)); end
            end
            for _, s in ipairs(R.sc) do if math.abs(s[1] - s1) < R.dur / 80 + 0.5 then lines[#lines + 1] = string.format('Skillchain: %s  %s (%s)', s[2], X.fmt(s[3]), s[4]); end end
            for _, d in ipairs(R.deaths) do if math.abs(d[1] - s1) < R.dur / 80 + 0.5 then lines[#lines + 1] = d[2] .. ' fell'; end end
            tip = table.concat(lines, '\n');
        end
        if tip then imgui.SetTooltip(tip); end
        if #R.who == 0 then X.put_text((px1 + px2) / 2 - 60 * k, (py1 + py2) / 2, C.muted, 'No damage in this fight'); end

        -- HIGHLIGHTS
        local cy1, cy2 = wy + wh - pad - cards_h, wy + wh - pad;
        local hl = {
            { 'BIGGEST HIT', R.best_hit and X.fmt(R.best_hit[3]) or '-', R.best_hit and (R.best_hit[1] .. '  ' .. R.best_hit[2]) or 'no hits', acc },
            { 'BEST WEAPON SKILL', R.best_ws and X.fmt(R.best_ws[3]) or '-', R.best_ws and (R.best_ws[1] .. '  ' .. R.best_ws[2]) or 'none used', acc },
            { 'SKILLCHAINS', tostring(#R.sc), (function()
                local b = nil; for _, s in ipairs(R.sc) do if not b or s[3] > b[3] then b = s; end end
                return b and ('best: ' .. b[2] .. '  ' .. X.fmt(b[3])) or 'none this fight'; end)(), { 1, 0.82, 0.45 } },
            { 'CLOSE CALL', R.low and (R.low[2] .. '% HP') or '-', R.low and (R.low[1] .. '  at ' .. X.clock_text(R.low[3])) or 'nobody got hurt', C.red },
            { 'TOOK THE MOST', R.tk_top and X.fmt(R.tk_top[2]) or '-', R.tk_top and R.tk_top[1] or 'no damage taken', C.red },
        };
        local nc = #hl;
        local cw = (ww - 2 * pad - (nc - 1) * 10 * k) / nc;
        for i, h in ipairs(hl) do
            local x1 = wx + pad + (i - 1) * (cw + 10 * k);
            FR.card(dl, x1, cy1, x1 + cw, cy2, k, h[4]);
            X.put_text(x1 + 12 * k, cy1 + 9 * k, C.muted, h[1]);
            imgui.SetCursorScreenPos({ x1 + 12 * k, cy1 + 29 * k });
            imgui.SetWindowFontScale(1.3);
            imgui.TextColored(C.text, h[2]);
            imgui.SetWindowFontScale(1.0);
            local sub3 = h[3];
            while #sub3 > 3 and X.text_w(sub3) > cw - 22 * k do sub3 = sub3:sub(1, #sub3 - 2); end
            if sub3 ~= h[3] then sub3 = sub3 .. '..'; end
            X.put_text(x1 + 12 * k, cy1 + 58 * k, C.muted, sub3);
        end
    end
    imgui.End();
end

-- A pretend fight to look at (/dps fights demo): six players, weapon skills, two skillchains, a close call and a death
function FR.demo()
    local t0 = X.now() - 140;
    local seg = { start = t0, last = t0 + 132, ended = t0 + 132, sum = 0, mobs = { ['Demo Behemoth'] = 1 }, taken = { sum = 18450 } };
    local party = { { 'Yunas', 16, 190, 'Chant du Cygne' }, { 'Slayern', 12, 160, 'Tachi: Fudo' }, { 'Ninjy', 13, 120, 'Blade: Hi' },
                    { 'Corsi', 17, 105, 'Leaden Salute' }, { 'Tankie', 7, 60, 'Savage Blade' }, { 'Bardo', 10, 25, nil } };
    math.randomseed(7);
    for _, m in ipairs(party) do
        local who = { name = m[1], job = m[2] };
        for sec = 2, 130, 3 do
            local d = math.floor(m[3] * 3 * (0.6 + math.random() * 0.8) * (sec > 60 and sec < 80 and 0.4 or 1));
            FR.hit(seg, t0 + sec, who, 'Melee', d, (math.random() < 0.15) and 'crit' or 'hit', nil, false);
            seg.sum = seg.sum + d;
        end
        if m[4] then
            for _, sec in ipairs({ 20 + #m[1], 52 + #m[1] * 2, 96, 118 - #m[1] }) do
                local d = math.floor(m[3] * 14 * (0.7 + math.random() * 0.6));
                FR.hit(seg, t0 + sec, who, 'Weapon skill', d, 'hit', m[4], false);
                seg.sum = seg.sum + d;
            end
        end
    end
    FR.hit(seg, t0 + 97, { name = 'Slayern', job = 12 }, 'Skillchain', 4210, 'hit', 'Light', false);
    FR.hit(seg, t0 + 55, { name = 'Ninjy', job = 13 }, 'Skillchain', 2380, 'hit', 'Fragmentation', false);
    FR.hit(seg, t0 + 70, { name = 'Tankie', job = 7 }, 'TP move', 1830, 'hit', 'Heavy Stomp', true);
    FR.death(seg, t0 + 74, 'Bardo');
    local f = tl(seg);
    for _, m in ipairs(party) do
        local h = { job = m[2] };
        for sec = 0, 132 do
            local hp = 100;
            if m[1] == 'Tankie' then hp = math.floor(100 - 55 * math.max(0, 1 - math.abs(sec - 72) / 14)); end
            if m[1] == 'Bardo' then hp = (sec >= 74 and sec < 100) and 0 or ((sec > 64 and sec < 74) and math.floor(100 - (sec - 64) * 10) or 100); end
            if m[1] == 'Yunas' and sec > 30 and sec < 40 then hp = 68; end
            h[#h + 1] = { sec, hp };
        end
        f.hp[m[1]] = h;
    end
    FR.seg, FR.show[1], FR.sel, FR.place = seg, true, nil, true;
end

return FR;
