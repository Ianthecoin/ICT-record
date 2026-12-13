/* ============================================================================
   ICT 雙人交易科研與復盤日誌系統 V2.6 — Application Logic
   享逸 × 緯德 | 3-Stage Trade Lifecycle + Missed Trades + AI Review + Sync
   ============================================================================ */

(() => {
  "use strict";

  const CFG = window.HUB_CONFIG || {};
  const TRADERS = CFG.traders || ["享逸", "緯德"];
  const STORAGE_KEY = "ict_orb_hub_state_v2";
  const FB_OVERRIDE_KEY = "ict_orb_hub_fb_override_v2";
  const GEMINI_KEY_STORAGE = "ict_orb_hub_gemini_key_v1";
  const LAST_USD_PER_PT_KEY = "ict_orb_hub_usd_per_pt_v1";
  const WIN_OUTCOMES = new Set(["TP", "TP1", "TP2", "TS"]);

  function getLastUsdPerPt() {
    try {
      const v = localStorage.getItem(LAST_USD_PER_PT_KEY);
      return v !== null && v !== "" ? v : "";
    } catch { return ""; }
  }

  function saveLastUsdPerPt(val) {
    try {
      if (val !== null && val !== undefined && val !== "" && Number(val) > 0) {
        localStorage.setItem(LAST_USD_PER_PT_KEY, String(val));
      }
    } catch {}
  }

  function getTradeRiskMeta(entry, sl, usdPerPt) {
    const e = parseFloat(entry), s = parseFloat(sl), u = parseFloat(usdPerPt);
    const slDistPts = (Number.isFinite(e) && Number.isFinite(s) && Math.abs(e - s) > 0) ? Number(Math.abs(e - s).toFixed(2)) : null;
    const validU = Number.isFinite(u) && u > 0 ? u : null;
    const riskUsd = (slDistPts !== null && validU !== null) ? Number((slDistPts * validU).toFixed(2)) : null;
    return { slDistPts, usdPerPt: validU, riskUsd };
  }

  function getTradeOutcomes(t) {
    if (Array.isArray(t.outcomes) && t.outcomes.length) return t.outcomes;
    if (t.outcome && t.outcome !== "OPEN") {
      return String(t.outcome).split(/[+,/|\s]+/).map((s) => s.trim()).filter(Boolean);
    }
    return [];
  }

  function isWinTrade(t) {
    const outs = getTradeOutcomes(t);
    return outs.some((o) => WIN_OUTCOMES.has(o)) || Number(t.rValue || 0) > 0;
  }

  function getTodayStr() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }

  function addDaysStr(baseStr, delta) {
    const d = new Date(baseStr + "T12:00:00");
    d.setDate(d.getDate() + delta);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }

  function uid(prefix = "id") {
    return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  }

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function csvCell(val) {
    const s = String(val ?? "").replace(/\r?\n/g, " / ");
    return /[",]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }

  // Image Upload Compression (JPEG <= 1100px, fits Firestore 1MB limit!)
  let pendingUploadInputId = null;

  function compressImageToDataUrl(file, maxWidth = 1100, quality = 0.72) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error("讀取圖片失敗"));
      reader.onload = (ev) => {
        const img = new Image();
        img.onerror = () => reject(new Error("圖片格式不支援"));
        img.onload = () => {
          const scale = img.width > maxWidth ? maxWidth / img.width : 1;
          const canvas = document.createElement("canvas");
          canvas.width = Math.round(img.width * scale);
          canvas.height = Math.round(img.height * scale);
          const ctx = canvas.getContext("2d");
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          resolve(canvas.toDataURL("image/jpeg", quality));
        };
        img.src = ev.target.result;
      };
      reader.readAsDataURL(file);
    });
  }

  function isImageDataOrUrl(val) {
    return typeof val === "string" && /^data:image\//i.test(val.trim());
  }

  function openLightbox(src) {
    document.getElementById("lightbox-img").src = src;
    document.getElementById("lightbox-modal").classList.add("open");
  }

  const PREVIEW_MAP = {
    "note-chart-url": "note-chart-preview",
    "trade-screenshot": "trade-screenshot-preview",
    "settle-screenshot": "settle-screenshot-preview",
    "miss-url": "miss-url-preview"
  };

  function renderShotPreview(inputId) {
    const val = (document.getElementById(inputId)?.value || "").trim();
    const wrap = document.getElementById(PREVIEW_MAP[inputId]);
    if (!wrap) return;
    if (isImageDataOrUrl(val)) {
      wrap.style.display = "inline-flex";
      wrap.innerHTML = `<img src="${val}" class="shot-thumb" alt="截圖預覽" /><button type="button" class="btn btn-sm btn-ghost" style="color:#FDA4AF; padding:2px 6px;" data-clear-shot="${inputId}">移除</button>`;
      wrap.querySelector("img").addEventListener("click", () => openLightbox(val));
      wrap.querySelector("[data-clear-shot]").addEventListener("click", () => {
        document.getElementById(inputId).value = "";
        renderShotPreview(inputId);
        if (inputId === "note-chart-url") toggleLinkBtn("note-chart-open", "");
      });
    } else {
      wrap.style.display = "none";
      wrap.innerHTML = "";
    }
  }

  function formatShotLinkHtml(val, label = "查看截圖") {
    if (!val) return "";
    if (isImageDataOrUrl(val)) {
      return `<button type="button" class="btn btn-sm btn-ghost" style="padding:1px 6px; font-size:11.5px; color:#60A5FA;" data-lightbox="${val}">🖼️ ${label}</button>`;
    }
    if (/^https?:\/\//i.test(val)) {
      return `<a href="${escapeHtml(val)}" target="_blank" rel="noopener">${label} ↗</a>`;
    }
    return "";
  }

  function fmtR(val) {
    const n = Number(val || 0);
    return `${n > 0 ? "+" : ""}${n.toFixed(1)}R`;
  }

  function rClass(val) {
    const n = Number(val || 0);
    if (n > 0) return "val-pos";
    if (n < 0) return "val-neg";
    return "val-zero";
  }

  function getTradeSetups(t) {
    if (Array.isArray(t.setups)) return t.setups.filter(Boolean);
    if (t.setup) return [t.setup];
    return [];
  }

  function getAllBuffItems() {
    const groups = CFG.buffGroups || [];
    const base = groups.flatMap((g) => g.items || []);
    const custom = Array.isArray(state.customBuffs) ? state.customBuffs : [];
    return [...new Set([...base, ...custom])];
  }

  function buildSampleData() {
    const today = getTodayStr();
    const d1 = addDaysStr(today, -1);
    const d2 = addDaysStr(today, -2);
    return {
      customBuffs: [],
      notes: {
        [`${d1}_${TRADERS[0]}`]: {
          id: `${d1}_${TRADERS[0]}`, date: d1, trader: TRADERS[0],
          bias: "看空",
          biasEvidence: ["1H/4H 結構延續", "已掃 BSL / PDH", "進入 1H UOB / OB"],
          envTags: ["正常交易日", "單邊擴張盤"],
          preMarket: "[範例] 偏見看空。若 10:00 PO3 上衝 1H UOB 出 1m SMT → 空到 Stdv -2；若實體站穩 26850 則反轉看多。",
          postMarket: "[範例] 照計畫等 SMT 才進場，TP1 先落袋，剩餘追蹤止利。",
          chartUrl: "", isSample: true, updatedAt: Date.now()
        },
        [`${d2}_${TRADERS[1]}`]: {
          id: `${d2}_${TRADERS[1]}`, date: d2, trader: TRADERS[1],
          bias: "看多",
          biasEvidence: ["已掃 SSL / PDL", "進入 FVG / BPR", "大週期 SMT"],
          envTags: ["倫敦極點日", "單邊擴張盤"],
          preMarket: "[範例] 亞盤與倫敦低點已掃，回踩師大第一腿做多目標對側 1H UOB。",
          postMarket: "[範例] 進場不錯但過早推 BE，少吃一大段。",
          chartUrl: "", isSample: true, updatedAt: Date.now()
        }
      },
      trades: [
        {
          id: "sample_t1", date: d1, trader: TRADERS[0],
          tradeType: "實盤 (Vest/Topstep)", symbol: "MNQ", session: "紐約銀彈 (22:45-00:30)",
          uobTf: "1H", smtTf: "1m", role: "格局", direction: "SHORT",
          entry: 26640, sl: 26660, tp1: 26595, tp2: 26540,
          setups: ["S2-A 原始 UOB 回踩", "S5 AMD / PO3 操縱派發"],
          buffs: ["1m SMT", "Unicorn 獨角獸 (Breaker+FVG)", "爆量 Pin + ABR (吸收)", "PDH/PDL/PWH/PWL 掃蕩"],
          tp1Basis: "低垂的奶子 (EQH/EQL)", tp2Basis: "Stdv -2~-2.5",
          status: "CLOSED", outcome: "TP2",
          rValue: 3.0, mfeR: 3.5, points: 60, usd: 45,
          movePoints: ["分批止盈 (TP1/TP2)", "推保本 (BE)"],
          discipline: "計畫內標準執行", violations: [],
          incomplete: false, screenshot: "", note: "[範例] 10:00 PO3 踩 1H UOB + 1m SMT",
          isSample: true, createdAt: Date.now() - 86400000
        },
        {
          id: "sample_t2", date: d1, trader: TRADERS[0],
          tradeType: "實盤 (Vest/Topstep)", symbol: "MNQ", session: "美盤開盤 (22:30-22:45)",
          uobTf: "無 / 未用", smtTf: "5s", role: "Scalp 剝頭皮", direction: "LONG",
          entry: 26520, sl: 26500, tp1: 26560, tp2: "",
          setups: ["S4 Breakaway Gap 突破"],
          buffs: ["5s SMT", "底褲均線共振"],
          tp1Basis: "固定 1:2 剝頭皮", tp2Basis: "無 / 單一 TP",
          status: "CLOSED", outcome: "SL",
          rValue: -1.0, mfeR: 0.6, points: -20, usd: -15,
          movePoints: ["未移動（照原計畫）"],
          discipline: "情緒追單或違規", violations: ["逆訂單流", "未等待確認"],
          incomplete: false, screenshot: "", note: "[範例] 逆勢搶反彈被打損",
          isSample: true, createdAt: Date.now() - 86000000
        },
        {
          id: "sample_t3", date: d2, trader: TRADERS[1],
          tradeType: "Replay 盲測", symbol: "MNQ", session: "紐約銀彈 (22:45-00:30)",
          uobTf: "5m", smtTf: "1m", role: "格局", direction: "LONG",
          entry: 26445, sl: 26425, tp1: 26500, tp2: 26580,
          setups: ["S3 師大第一腿 (1m 1 clean)"],
          buffs: ["1m SMT", "OTE (0.618-0.786)", "低垂的奶子 (EQH/EQL)"],
          tp1Basis: "低垂的奶子 (EQH/EQL)", tp2Basis: "對側 1H FVG/UOB",
          status: "CLOSED", outcome: "TS",
          rValue: 1.8, mfeR: 4.2, points: 36, usd: 27,
          movePoints: ["移動止損 (Trail SL)"],
          discipline: "情緒追單或違規", violations: ["過早推 BE"],
          incomplete: false, screenshot: "", note: "[範例] 追蹤止損太緊只吃到 1.8R",
          isSample: true, createdAt: Date.now() - 172800000
        },
        {
          id: "sample_open_1", date: today, trader: TRADERS[0],
          tradeType: "Replay 盲測", symbol: "MNQ", session: "紐約銀彈 (22:45-00:30)",
          uobTf: "15m", smtTf: "1m", role: "格局", direction: "SHORT",
          entry: 26680, sl: 26700, tp1: 26620, tp2: 26550,
          setups: ["S1 極點反轉"],
          buffs: ["1m SMT", "量價 CISD"],
          tp1Basis: "低垂的奶子 (EQH/EQL)", tp2Basis: "Stdv -2~-2.5",
          status: "OPEN", outcome: "OPEN",
          rValue: 0, mfeR: null, points: 0, usd: 0,
          movePoints: [], discipline: "", violations: [],
          incomplete: false, screenshot: "", note: "[範例] 示範執行中卡片，可點「結束平倉」體驗結算流程",
          isSample: true, createdAt: Date.now() - 1200000
        }
      ],
      missed: [
        {
          id: "sample_m1", date: d1, trader: TRADERS[0],
          direction: "SHORT", matchPlan: "是", entry: 26685,
          outcome: "TP", simR: 2.5,
          reasons: ["前一單虧損影響", "等待過多確認"],
          url: "", note: "[範例] 剛做完前單沒切換過來，錯過 26685 反轉空",
          isSample: true, createdAt: Date.now() - 80000000
        }
      ]
    };
  }

  let state = { trades: [], notes: {}, missed: [], customBuffs: [] };

  let ui = {
    activeTab: "daily",
    globalTrader: "ALL",
    activeDate: getTodayStr(),
    noteTrader: TRADERS[0],
    noteBias: "看空",
    noteBiasEvidence: [],
    noteEnvTags: [],
    tradeForm: {
      trader: TRADERS[0],
      direction: "LONG",
      setups: [],
      buffs: []
    },
    editingTradeId: null,
    settleState: {
      outcomes: ["TP"],
      movePoints: [],
      discipline: "計畫內標準執行",
      violations: []
    },
    missReasons: []
  };

  let charts = { outcomePie: null, envBar: null, sessionBar: null };
  let db = null, fbReady = false;
  let unsubs = [];

  // ========================================================================
  // Persistence
  // ========================================================================
  function loadLocalState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const p = JSON.parse(raw);
        state.trades = Array.isArray(p.trades) ? p.trades : [];
        state.notes = p.notes && typeof p.notes === "object" ? p.notes : {};
        state.missed = Array.isArray(p.missed) ? p.missed : [];
        state.customBuffs = Array.isArray(p.customBuffs) ? p.customBuffs : [];
        return;
      }
    } catch (e) { console.warn(e); }
    state = buildSampleData();
    saveLocalState();
  }

  function saveLocalState() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (e) {}
  }

  function showToast(msg, type = "success") {
    const wrap = document.getElementById("toast-container");
    const el = document.createElement("div");
    el.className = `toast ${type}`;
    el.textContent = msg;
    wrap.appendChild(el);
    setTimeout(() => {
      el.style.opacity = "0";
      el.style.transition = "opacity 0.25s ease";
      setTimeout(() => el.remove(), 260);
    }, 2600);
  }

  // ========================================================================
  // Firebase Real-Time Sync
  // ========================================================================
  function getEffectiveFbConfig() {
    try {
      const o = JSON.parse(localStorage.getItem(FB_OVERRIDE_KEY) || "null");
      if (o && o.projectId && o.apiKey) return o;
    } catch (e) {}
    const fb = CFG.firebase || {};
    if (fb.projectId && fb.apiKey) return { ...fb, collectionName: CFG.collectionName || "ict_orb_journal_hub" };
    return null;
  }

  function setSyncUI(status, text) {
    const dot = document.getElementById("sync-dot");
    dot.className = "sync-dot" + (status === "online" ? " online" : status === "error" ? " error" : "");
    document.getElementById("sync-status-text").textContent = text;
    const m = document.getElementById("modal-sync-status");
    if (m) m.textContent = text;
  }

  function initFirebase() {
    unsubs.forEach((fn) => fn && fn());
    unsubs = [];
    const fbCfg = getEffectiveFbConfig();
    if (!fbCfg || typeof firebase === "undefined") {
      fbReady = false; db = null;
      setSyncUI("local", "本機模式 (LocalStorage)");
      return;
    }
    try {
      if (!firebase.apps.length) {
        firebase.initializeApp({
          apiKey: fbCfg.apiKey,
          authDomain: fbCfg.authDomain || `${fbCfg.projectId}.firebaseapp.com`,
          projectId: fbCfg.projectId,
          storageBucket: fbCfg.storageBucket || "",
          messagingSenderId: fbCfg.messagingSenderId || "",
          appId: fbCfg.appId || ""
        });
      }
      db = firebase.firestore();
      const col = fbCfg.collectionName || "ict_orb_journal_hub";
      fbReady = true;
      setSyncUI("online", `雲端同步中 (${fbCfg.projectId})`);

      unsubs.push(db.collection(`${col}_trades`).onSnapshot((snap) => {
        const arr = [];
        snap.forEach((d) => arr.push({ id: d.id, ...d.data() }));
        arr.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
        state.trades = arr;
        saveLocalState();
        renderAll();
      }, () => setSyncUI("error", "雲端權限或連線錯誤")));

      unsubs.push(db.collection(`${col}_notes`).onSnapshot((snap) => {
        const map = {};
        snap.forEach((d) => { map[d.id] = { id: d.id, ...d.data() }; });
        state.notes = map;
        saveLocalState();
        loadNoteIntoForm();
        renderAnalytics();
        renderDatabase();
      }));

      unsubs.push(db.collection(`${col}_missed`).onSnapshot((snap) => {
        const arr = [];
        snap.forEach((d) => arr.push({ id: d.id, ...d.data() }));
        arr.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
        state.missed = arr;
        saveLocalState();
        renderMissed();
      }));

      unsubs.push(db.collection(`${col}_meta`).doc("settings").onSnapshot((doc) => {
        if (doc.exists && Array.isArray(doc.data().customBuffs)) {
          state.customBuffs = doc.data().customBuffs;
          saveLocalState();
          renderBuffGroups();
        }
      }));
    } catch (e) {
      fbReady = false; db = null;
      setSyncUI("error", "Firebase 初始化失敗");
    }
  }

  function colPrefix() {
    const c = getEffectiveFbConfig();
    return (c && c.collectionName) || CFG.collectionName || "ict_orb_journal_hub";
  }

  async function cloudPut(sub, id, data) {
    if (!fbReady || !db) return;
    try { await db.collection(`${colPrefix()}_${sub}`).doc(id).set(data); } catch (e) {}
  }
  async function cloudDel(sub, id) {
    if (!fbReady || !db) return;
    try { await db.collection(`${colPrefix()}_${sub}`).doc(id).delete(); } catch (e) {}
  }

  async function pushAllLocalToCloud() {
    if (!fbReady || !db) return showToast("尚未連線至 Firebase", "error");
    try {
      const col = colPrefix();
      const batch = db.batch();
      state.trades.forEach((t) => batch.set(db.collection(`${col}_trades`).doc(t.id), t));
      Object.values(state.notes).forEach((n) => batch.set(db.collection(`${col}_notes`).doc(n.id), n));
      state.missed.forEach((m) => batch.set(db.collection(`${col}_missed`).doc(m.id), m));
      batch.set(db.collection(`${col}_meta`).doc("settings"), { customBuffs: state.customBuffs, updatedAt: Date.now() }, { merge: true });
      await batch.commit();
      showToast("已將本機全部資料同步至 Firebase 雲端！");
    } catch (e) {
      showToast("上傳失敗：" + e.message, "error");
    }
  }

  // ========================================================================
  // Helpers for Bias & Trend/Counter-Trend
  // ========================================================================
  function getNoteKey(date, trader) { return `${date}_${trader}`; }

  function findNoteForDate(date, trader) {
    return (
      state.notes[getNoteKey(date, trader)] ||
      state.notes[getNoteKey(date, TRADERS[0])] ||
      state.notes[getNoteKey(date, TRADERS[1])] ||
      null
    );
  }

  function isTrendTrade(trade) {
    const note = findNoteForDate(trade.date, trade.trader);
    if (!note || !note.bias) return null;
    if (note.bias === "看多") return trade.direction === "LONG";
    if (note.bias === "看空") return trade.direction === "SHORT";
    return null;
  }

  function filterTrades(opts = {}) {
    return state.trades.filter((t) => {
      if (ui.globalTrader !== "ALL" && t.trader !== ui.globalTrader) return false;
      if (opts.status && t.status !== opts.status) return false;
      if (opts.tradeType && opts.tradeType !== "ALL" && t.tradeType !== opts.tradeType) return false;
      if (opts.role && opts.role !== "ALL" && t.role !== opts.role) return false;
      if (opts.outcome && opts.outcome !== "ALL" && !getTradeOutcomes(t).includes(opts.outcome)) return false;
      if (opts.search) {
        const q = opts.search.toLowerCase();
        const note = findNoteForDate(t.date, t.trader);
        const hay = [
          t.symbol, t.trader, t.tradeType, t.session, t.role, ...getTradeSetups(t),
          t.note, t.tpBasis, t.tp1Basis, t.tp2Basis, ...(t.buffs || []), ...(t.violations || []),
          note ? (note.bias || "") + " " + (note.preMarket || "") : ""
        ].join(" ").toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  // ========================================================================
  // UI Render: Static Selects & Chips
  // ========================================================================
  function populateSelects() {
    const fill = (id, arr) => {
      document.getElementById(id).innerHTML = (arr || []).map((v) => `<option value="${escapeHtml(v)}">${escapeHtml(v)}</option>`).join("");
    };
    fill("trade-type", CFG.tradeTypes);
    fill("trade-session", CFG.sessions);
    fill("trade-role", CFG.tradeRoles);
    fill("trade-tp1-basis", CFG.tpBasisOptions);
    fill("trade-tp2-basis", CFG.tpBasisOptions);
  }

  function renderChipToggleGroup(containerId, items, selectedArr, extraCls, onToggle, removableSet = null, onRemove = null) {
    const wrap = document.getElementById(containerId);
    wrap.innerHTML = items.map((item) => {
      const active = selectedArr.includes(item) ? "active" : "";
      const rm = removableSet && removableSet.has(item)
        ? `<span class="chip-remove" data-rm="${escapeHtml(item)}">&times;</span>` : "";
      return `<button type="button" class="chip ${extraCls} ${active}" data-val="${escapeHtml(item)}">${escapeHtml(item)}${rm}</button>`;
    }).join("");
    wrap.querySelectorAll(".chip").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        if (e.target.classList.contains("chip-remove") && onRemove) {
          e.stopPropagation();
          onRemove(e.target.dataset.rm);
          return;
        }
        onToggle(btn.dataset.val);
      });
    });
  }

  function renderSetupChips() {
    const items = CFG.setupOptions || [];
    const wrap = document.getElementById("setup-chips-container");
    wrap.innerHTML = items.map((s) =>
      `<button type="button" class="chip setup ${ui.tradeForm.setups.includes(s) ? "active" : ""}" data-val="${escapeHtml(s)}">${escapeHtml(s)}</button>`
    ).join("");
    wrap.querySelectorAll(".chip").forEach((btn) => {
      btn.addEventListener("click", () => {
        const val = btn.dataset.val;
        ui.tradeForm.setups = ui.tradeForm.setups.includes(val)
          ? ui.tradeForm.setups.filter((x) => x !== val)
          : [...ui.tradeForm.setups, val];
        renderSetupChips();
      });
    });
    document.getElementById("selected-setup-label").textContent = `已選 ${ui.tradeForm.setups.length} 項`;
  }

  function renderBuffGroups() {
    const wrap = document.getElementById("buff-groups-container");
    const groups = [...(CFG.buffGroups || [])];
    if (state.customBuffs.length) {
      groups.push({ label: "✨ 自訂標籤", items: state.customBuffs });
    }
    const customSet = new Set(state.customBuffs);

    wrap.innerHTML = groups.map((g, idx) => `
      <div class="buff-group-box">
        <div class="buff-group-label">${escapeHtml(g.label)}</div>
        <div class="chip-group" id="buff-grp-${idx}"></div>
      </div>
    `).join("");

    groups.forEach((g, idx) => {
      renderChipToggleGroup(
        `buff-grp-${idx}`,
        g.items,
        ui.tradeForm.buffs,
        "",
        (val) => {
          ui.tradeForm.buffs = ui.tradeForm.buffs.includes(val)
            ? ui.tradeForm.buffs.filter((x) => x !== val)
            : [...ui.tradeForm.buffs, val];
          renderBuffGroups();
        },
        customSet,
        (rmVal) => {
          state.customBuffs = state.customBuffs.filter((x) => x !== rmVal);
          ui.tradeForm.buffs = ui.tradeForm.buffs.filter((x) => x !== rmVal);
          saveLocalState();
          cloudPut("meta", "settings", { customBuffs: state.customBuffs, updatedAt: Date.now() });
          renderBuffGroups();
        }
      );
    });
    document.getElementById("selected-buff-count").textContent = `已選 ${ui.tradeForm.buffs.length} 項`;
  }

  // ========================================================================
  // Tab 1: Pre-market Notes & Stage-1 Open Trade Entry
  // ========================================================================
  function loadNoteIntoForm() {
    document.getElementById("note-date-label").textContent = ui.activeDate;
    document.getElementById("note-trader-label").textContent = ui.noteTrader;
    const note = state.notes[getNoteKey(ui.activeDate, ui.noteTrader)] || null;

    ui.noteBias = note ? (note.bias || "看空") : "看空";
    ui.noteBiasEvidence = note && Array.isArray(note.biasEvidence) ? [...note.biasEvidence] : [];
    ui.noteEnvTags = note && Array.isArray(note.envTags) ? [...note.envTags] : [];

    document.querySelectorAll("#note-bias-seg .seg-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.val === ui.noteBias);
    });
    renderChipToggleGroup("bias-evidence-container", CFG.biasEvidenceTags || [], ui.noteBiasEvidence, "", (val) => {
      ui.noteBiasEvidence = ui.noteBiasEvidence.includes(val)
        ? ui.noteBiasEvidence.filter((x) => x !== val)
        : [...ui.noteBiasEvidence, val];
      loadNoteIntoFormKeepText();
    });
    renderChipToggleGroup("env-tags-container", CFG.marketEnvTags || [], ui.noteEnvTags, "env", (val) => {
      ui.noteEnvTags = ui.noteEnvTags.includes(val)
        ? ui.noteEnvTags.filter((x) => x !== val)
        : [...ui.noteEnvTags, val];
      loadNoteIntoFormKeepText();
    });

    document.getElementById("note-premarket").value = note ? (note.preMarket || "") : "";
    document.getElementById("note-postmarket").value = note ? (note.postMarket || "") : "";
    const url = note ? (note.chartUrl || "") : "";
    document.getElementById("note-chart-url").value = url;
    toggleLinkBtn("note-chart-open", url);
    renderShotPreview("note-chart-url");
  }

  function loadNoteIntoFormKeepText() {
    renderChipToggleGroup("bias-evidence-container", CFG.biasEvidenceTags || [], ui.noteBiasEvidence, "", (val) => {
      ui.noteBiasEvidence = ui.noteBiasEvidence.includes(val)
        ? ui.noteBiasEvidence.filter((x) => x !== val)
        : [...ui.noteBiasEvidence, val];
      loadNoteIntoFormKeepText();
    });
    renderChipToggleGroup("env-tags-container", CFG.marketEnvTags || [], ui.noteEnvTags, "env", (val) => {
      ui.noteEnvTags = ui.noteEnvTags.includes(val)
        ? ui.noteEnvTags.filter((x) => x !== val)
        : [...ui.noteEnvTags, val];
      loadNoteIntoFormKeepText();
    });
  }

  function toggleLinkBtn(id, url) {
    const a = document.getElementById(id);
    if (url && /^https?:\/\//i.test(url.trim())) {
      a.href = url.trim();
      a.style.display = "inline-flex";
    } else {
      a.style.display = "none";
    }
  }

  async function saveCurrentNote() {
    const key = getNoteKey(ui.activeDate, ui.noteTrader);
    const noteObj = {
      id: key, date: ui.activeDate, trader: ui.noteTrader,
      bias: ui.noteBias,
      biasEvidence: [...ui.noteBiasEvidence],
      envTags: [...ui.noteEnvTags],
      preMarket: document.getElementById("note-premarket").value.trim(),
      postMarket: document.getElementById("note-postmarket").value.trim(),
      chartUrl: document.getElementById("note-chart-url").value.trim(),
      isSample: false, updatedAt: Date.now()
    };
    state.notes[key] = noteObj;
    saveLocalState();
    await cloudPut("notes", key, noteObj);
    showToast(`已儲存 ${ui.activeDate}（${ui.noteTrader}）盤前劇本！`);
    renderDatabase();
    renderAnalytics();
  }

  function insertNoteTemplate() {
    const pre = document.getElementById("note-premarket");
    const tpl =
`【做多劇本】：若往下掃 ____ 進入 ____ UOB 出 1m SMT → 做多，TP1 ____ / TP2 ____
【做空劇本】：若上衝 ____ 進入 ____ UOB 出 1m SMT → 做空，TP1 ____ / TP2 ____
【劇本反轉條件】：若 15m 實體突破/跌破 ____ → 原偏見失效改換邊`;
    if (pre.value.trim() && !confirm("確定覆蓋目前劇本文字？")) return;
    pre.value = tpl;
    showToast("已帶入多空雙劇本模板", "info");
  }

  function syncTradeFormSegs() {
    document.querySelectorAll("#trade-trader-seg .seg-btn").forEach((b) => b.classList.toggle("active", b.dataset.val === ui.tradeForm.trader));
    document.querySelectorAll("#trade-dir-seg .seg-btn").forEach((b) => b.classList.toggle("active", b.dataset.val === ui.tradeForm.direction));
  }

  function resetTradeForm() {
    ui.editingTradeId = null;
    document.getElementById("editing-trade-id").value = "";
    document.getElementById("btn-reset-trade-form").style.display = "none";
    document.getElementById("btn-submit-trade").innerHTML = `<i data-lucide="play-circle"></i> 送出開單（加入「執行中」）`;
    ["trade-entry", "trade-sl", "trade-tp1", "trade-tp2", "trade-screenshot", "trade-note"].forEach((id) => {
      document.getElementById(id).value = "";
    });
    renderShotPreview("trade-screenshot");
    document.getElementById("trade-symbol").value = "MNQ";
    document.getElementById("trade-usd-per-pt").value = getLastUsdPerPt();
    updateTradeRiskPreview();
    ui.tradeForm.setups = [];
    ui.tradeForm.buffs = [];
    syncTradeFormSegs();
    renderSetupChips();
    renderBuffGroups();
    if (window.lucide) lucide.createIcons();
  }

  function editTradeInForm(trade) {
    switchTab("daily");
    ui.activeDate = trade.date;
    document.getElementById("active-date-input").value = trade.date;
    ui.editingTradeId = trade.id;
    document.getElementById("editing-trade-id").value = trade.id;
    document.getElementById("btn-reset-trade-form").style.display = "inline-flex";
    document.getElementById("btn-submit-trade").innerHTML = `<i data-lucide="save"></i> 更新進場資訊`;

    ui.tradeForm.trader = trade.trader || TRADERS[0];
    ui.tradeForm.direction = trade.direction || "LONG";
    ui.tradeForm.setups = [...getTradeSetups(trade)];
    ui.tradeForm.buffs = Array.isArray(trade.buffs) ? [...trade.buffs] : [];

    document.getElementById("trade-type").value = trade.tradeType || CFG.tradeTypes[0];
    document.getElementById("trade-symbol").value = trade.symbol || "MNQ";
    document.getElementById("trade-session").value = trade.session || CFG.sessions[0];
    document.getElementById("trade-role").value = trade.role || CFG.tradeRoles[0];
    document.getElementById("trade-entry").value = trade.entry ?? "";
    document.getElementById("trade-sl").value = trade.sl ?? "";
    document.getElementById("trade-tp1").value = trade.tp1 ?? "";
    document.getElementById("trade-tp2").value = trade.tp2 ?? "";
    document.getElementById("trade-usd-per-pt").value = trade.usdPerPt ?? getLastUsdPerPt();
    updateTradeRiskPreview();
    document.getElementById("trade-tp1-basis").value = trade.tp1Basis || trade.tpBasis || CFG.tpBasisOptions[0];
    document.getElementById("trade-tp2-basis").value = trade.tp2Basis || CFG.tpBasisOptions[0];
    document.getElementById("trade-screenshot").value = trade.screenshot || "";
    renderShotPreview("trade-screenshot");
    document.getElementById("trade-note").value = trade.note || "";

    syncTradeFormSegs();
    renderSetupChips();
    renderBuffGroups();
    loadNoteIntoForm();
    if (window.lucide) lucide.createIcons();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function handleTradeSubmit(e) {
    e.preventDefault();
    const existing = ui.editingTradeId ? state.trades.find((t) => t.id === ui.editingTradeId) : null;
    const tradeObj = {
      ...(existing || {}),
      id: existing ? existing.id : uid("t"),
      date: ui.activeDate,
      trader: ui.tradeForm.trader,
      tradeType: document.getElementById("trade-type").value,
      symbol: (document.getElementById("trade-symbol").value || "MNQ").trim().toUpperCase(),
      session: document.getElementById("trade-session").value,
      role: document.getElementById("trade-role").value,
      direction: ui.tradeForm.direction,
      entry: document.getElementById("trade-entry").value,
      sl: document.getElementById("trade-sl").value,
      tp1: document.getElementById("trade-tp1").value,
      tp2: document.getElementById("trade-tp2").value,
      usdPerPt: document.getElementById("trade-usd-per-pt").value === "" ? null : parseFloat(document.getElementById("trade-usd-per-pt").value),
      setups: [...ui.tradeForm.setups],
      setup: ui.tradeForm.setups.join(" | "),
      buffs: [...ui.tradeForm.buffs],
      tp1Basis: document.getElementById("trade-tp1-basis").value,
      tp2Basis: document.getElementById("trade-tp2-basis").value,
      tpBasis: [document.getElementById("trade-tp1-basis").value, document.getElementById("trade-tp2-basis").value].filter((v) => v && v !== "無 / 單一 TP").join(" / "),
      screenshot: document.getElementById("trade-screenshot").value.trim(),
      note: document.getElementById("trade-note").value.trim(),
      status: existing ? existing.status : "OPEN",
      outcome: existing ? existing.outcome : "OPEN",
      rValue: existing ? existing.rValue : 0,
      mfeR: existing ? existing.mfeR : null,
      points: existing ? existing.points : 0,
      usd: existing ? existing.usd : 0,
      movePoints: existing ? (existing.movePoints || []) : [],
      discipline: existing ? (existing.discipline || "") : "",
      violations: existing ? (existing.violations || []) : [],
      incomplete: existing ? Boolean(existing.incomplete) : false,
      isSample: false,
      createdAt: existing ? existing.createdAt : Date.now()
    };

    saveLastUsdPerPt(tradeObj.usdPerPt);
    if (existing) {
      state.trades = state.trades.map((t) => (t.id === existing.id ? tradeObj : t));
      showToast("已更新交易進場資訊");
    } else {
      state.trades.unshift(tradeObj);
      showToast(`已送出開單至「執行中 (OPEN)」：${tradeObj.symbol} ${tradeObj.direction}`);
    }
    saveLocalState();
    await cloudPut("trades", tradeObj.id, tradeObj);
    resetTradeForm();
    renderAll();
    if (!existing) switchTab("open");
  }

  async function deleteTrade(id) {
    if (!confirm("確定刪除這筆交易紀錄？")) return;
    state.trades = state.trades.filter((t) => t.id !== id);
    saveLocalState();
    await cloudDel("trades", id);
    renderAll();
    showToast("已刪除紀錄", "warn");
  }

  // ========================================================================
  // Tab 2: OPEN Trades & Settle Modal
  // ========================================================================
  function renderTradeStrip(t, mode = "open") {
    const dirBadge = t.direction === "LONG"
      ? `<span class="badge badge-TP">LONG 多</span>`
      : `<span class="badge badge-SL">SHORT 空</span>`;
    const setupBadges = getTradeSetups(t).map((s) => `<span class="badge badge-setup">${escapeHtml(s)}</span>`).join("");
    const buffHtml = (t.buffs || []).map((b) => `<span class="mini-tag">${escapeHtml(b)}</span>`).join("");
    const tpInfo = [
      t.tp1Basis && t.tp1Basis !== "無 / 單一 TP" ? `TP1依據: ${t.tp1Basis}` : "",
      t.tp2Basis && t.tp2Basis !== "無 / 單一 TP" ? `TP2依據: ${t.tp2Basis}` : ""
    ].filter(Boolean).join(" ｜ ");
    const planLevels = [
      t.entry ? `進場 ${t.entry}` : "",
      t.sl ? `SL ${t.sl}` : "",
      t.tp1 ? `TP1 ${t.tp1}` : "",
      t.tp2 ? `TP2 ${t.tp2}` : "",
      tpInfo
    ].filter(Boolean).join(" ｜ ");
    const trendFlag = isTrendTrade(t);
    const trendBadge = trendFlag === true
      ? `<span class="badge badge-TP">順勢</span>`
      : trendFlag === false
      ? `<span class="badge badge-BE">逆勢</span>` : "";
    const incBadge = t.incomplete ? `<span class="badge badge-INCOMPLETE">待補齊</span>` : "";

    const actionBtns = mode === "open"
      ? `<button class="btn btn-sm btn-emerald" data-settle="${escapeHtml(t.id)}">結束平倉</button>
         <button class="btn btn-sm btn-ghost" data-edit="${escapeHtml(t.id)}">編輯</button>
         <button class="btn btn-sm btn-ghost" data-del="${escapeHtml(t.id)}" style="color:#FDA4AF;">刪除</button>`
      : `<button class="btn btn-sm btn-amber" data-settle="${escapeHtml(t.id)}">${t.incomplete ? "補齊結果" : "改結果"}</button>
         <button class="btn btn-sm btn-ghost" data-edit="${escapeHtml(t.id)}">改條件</button>
         <button class="btn btn-sm btn-ghost" data-del="${escapeHtml(t.id)}" style="color:#FDA4AF;">刪除</button>`;

    const resultInfo = mode === "open"
      ? `<span class="badge badge-OPEN">OPEN 執行中</span>`
      : `${getTradeOutcomes(t).map((o) => `<span class="badge badge-${escapeHtml(o)}">${escapeHtml(o)}</span>`).join("")}
         <span class="${rClass(t.rValue)}" style="font-size:13px;">${fmtR(t.rValue)}</span>
         <span style="font-size:11.5px; color:var(--text-muted);">${Math.round(Number(t.points || 0))}pt / ${Number(t.usd || 0) >= 0 ? "+" : ""}$${Number(t.usd || 0).toFixed(1)}</span>`;

    const d1Info = (t.d1Pct || t.d1R !== null && t.d1R !== undefined && t.d1R !== "")
      ? `D1: ${t.d1Pct ?? 0}% / ${fmtR(t.d1R || 0)}`
      : "";

    const riskMeta = getTradeRiskMeta(t.entry, t.sl, t.usdPerPt);
    const riskTxt = riskMeta.riskUsd !== null ? ` ｜ 每點 $${riskMeta.usdPerPt} (1R=$${riskMeta.riskUsd})` : (t.usdPerPt ? ` ｜ 每點 $${t.usdPerPt}` : "");
    const extraClosed = mode === "closed"
      ? [
          d1Info,
          (t.movePoints || []).length ? `點位調整: ${t.movePoints.join("、")}` : "",
          t.discipline ? t.discipline : "",
          (t.violations || []).length ? `違規: ${t.violations.join("、")}` : "",
          t.mfeR ? `兌現率: ${((Number(t.rValue || 0) / Number(t.mfeR)) * 100).toFixed(0)}%` : ""
        ].filter(Boolean).join(" ｜ ")
      : riskTxt;

    const shot = formatShotLinkHtml(t.screenshot, "截圖");

    return `
      <div class="trade-strip ${mode === "open" ? "is-open" : ""} ${t.incomplete ? "is-incomplete" : ""}">
        <div class="trade-strip-top">
          <div class="trade-strip-meta">
            <span class="badge badge-trader">${escapeHtml(t.trader)}</span>
            <strong>${escapeHtml(t.symbol)}</strong>
            ${dirBadge}
            ${trendBadge}
            <span class="badge badge-type">${escapeHtml(t.role || "格局")}</span>
            ${resultInfo}
            ${incBadge}
            ${setupBadges}
          </div>
          <div style="display:flex; gap:5px; align-items:center; flex-wrap:wrap;">${actionBtns}</div>
        </div>
        ${buffHtml ? `<div class="trade-strip-chips">${buffHtml}</div>` : ""}
        <div class="trade-strip-bottom">
          <span>${escapeHtml(t.session)}${planLevels ? " ｜ " + escapeHtml(planLevels) : ""}${extraClosed ? " ｜ " + escapeHtml(extraClosed) : ""}</span>
          <span style="display:flex; gap:10px; align-items:center;">${t.note ? `<span>${escapeHtml(t.note)}</span>` : ""}${shot}</span>
        </div>
      </div>
    `;
  }

  function bindStripButtons(container) {
    container.querySelectorAll("[data-settle]").forEach((b) => {
      b.addEventListener("click", () => openSettleModal(b.dataset.settle));
    });
    container.querySelectorAll("[data-edit]").forEach((b) => {
      b.addEventListener("click", () => {
        const t = state.trades.find((x) => x.id === b.dataset.edit);
        if (t) editTradeInForm(t);
      });
    });
    container.querySelectorAll("[data-del]").forEach((b) => {
      b.addEventListener("click", () => deleteTrade(b.dataset.del));
    });
    container.querySelectorAll("[data-lightbox]").forEach((b) => {
      b.addEventListener("click", () => openLightbox(b.dataset.lightbox));
    });
  }

  function renderOpenTrades() {
    const openList = filterTrades({ status: "OPEN" });
    document.getElementById("badge-open-count").textContent = openList.length;
    document.getElementById("open-count-badge").textContent = `${openList.length} 筆執行中`;
    document.getElementById("badge-total-count").textContent = state.trades.filter((t) => t.status === "CLOSED").length;

    const wrap = document.getElementById("open-trades-container");
    if (!openList.length) {
      wrap.innerHTML = `<div class="empty-state">目前沒有執行中的交易。到「盤前劇本與快速開單」送出一筆單後就會出現在這裡！</div>`;
      return;
    }
    wrap.innerHTML = openList.map((t) => renderTradeStrip(t, "open")).join("");
    bindStripButtons(wrap);
  }

  function renderSettleChips() {
    renderChipToggleGroup("settle-move-container", CFG.movePointTags || [], ui.settleState.movePoints, "move", (val) => {
      ui.settleState.movePoints = ui.settleState.movePoints.includes(val)
        ? ui.settleState.movePoints.filter((x) => x !== val)
        : [...ui.settleState.movePoints, val];
      renderSettleChips();
    });
    renderChipToggleGroup("settle-violations-container", CFG.violationTags || [], ui.settleState.violations, "viol", (val) => {
      ui.settleState.violations = ui.settleState.violations.includes(val)
        ? ui.settleState.violations.filter((x) => x !== val)
        : [...ui.settleState.violations, val];
      renderSettleChips();
    });
  }

  function computePlannedR(entry, sl, target) {
    const e = parseFloat(entry), s = parseFloat(sl), t = parseFloat(target);
    if (!Number.isFinite(e) || !Number.isFinite(s) || !Number.isFinite(t)) return null;
    const risk = Math.abs(e - s);
    if (risk <= 0) return null;
    return Number((Math.abs(t - e) / risk).toFixed(2));
  }

  function updateSplitCalcVisuals() {
    const outs = ui.settleState.outcomes || [];
    const d1Pct = parseFloat(document.getElementById("calc-d1-pct").value || "0") || 0;
    const tp1Pct = parseFloat(document.getElementById("calc-tp1-pct").value || "0") || 0;
    const tp2Pct = parseFloat(document.getElementById("calc-tp2-pct").value || "0") || 0;
    const remPct = parseFloat(document.getElementById("calc-rem-pct").value || "0") || 0;

    const map = [
      ["calc-col-d1", outs.includes("D1") || d1Pct > 0],
      ["calc-col-tp1", outs.includes("TP1") || outs.includes("TP") || tp1Pct > 0],
      ["calc-col-tp2", outs.includes("TP2") || tp2Pct > 0],
      ["calc-col-rem", outs.includes("SL") || outs.includes("BE") || outs.includes("TS") || remPct > 0]
    ];
    map.forEach(([id, active]) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.classList.toggle("is-active", active);
      el.classList.toggle("is-dim", !active);
    });
  }

  function updateTradeRiskPreview() {
    const el = document.getElementById("trade-risk-preview");
    if (!el) return;
    const entry = document.getElementById("trade-entry").value;
    const sl = document.getElementById("trade-sl").value;
    const u = document.getElementById("trade-usd-per-pt").value;
    const m = getTradeRiskMeta(entry, sl, u);
    if (m.riskUsd !== null) {
      el.innerHTML = `止損 <strong>${m.slDistPts} pt</strong> × ${m.usdPerPt} U/pt = 1R 風險 <strong>$${m.riskUsd.toFixed(2)}</strong>`;
    } else if (m.slDistPts !== null) {
      el.innerHTML = `止損 <strong>${m.slDistPts} pt</strong>（填入每點 U 即可算 1R 金額）`;
    } else {
      el.textContent = "填入「進場價 / SL / 每點 U」自動算 1R 風險";
    }
  }

  let activeSettleTrade = null;

  function updateSettleRiskInfo() {
    const el = document.getElementById("settle-risk-info");
    if (!el || !activeSettleTrade) return;
    const u = document.getElementById("settle-usd-per-pt").value;
    const m = getTradeRiskMeta(activeSettleTrade.entry, activeSettleTrade.sl, u);
    if (m.riskUsd !== null) {
      el.innerHTML = `1R = <strong>${m.slDistPts} pt</strong> = <strong>$${m.riskUsd.toFixed(2)}</strong>（改 R / pt / USD 自動互算）`;
    } else if (m.usdPerPt !== null) {
      el.innerHTML = `每點 <strong>$${m.usdPerPt}</strong>（改 pt / USD 自動互算；補進場/SL 可算 R）`;
    } else if (m.slDistPts !== null) {
      el.innerHTML = `1R = <strong>${m.slDistPts} pt</strong>（填入每點 U 即可自動算 USD）`;
    } else {
      el.textContent = "改 R / 點數 / USD 會自動互算";
    }
  }

  function syncSettleMetrics(source) {
    if (!activeSettleTrade) return;
    const uVal = document.getElementById("settle-usd-per-pt").value;
    const m = getTradeRiskMeta(activeSettleTrade.entry, activeSettleTrade.sl, uVal);
    updateSettleRiskInfo();

    const rEl = document.getElementById("settle-r");
    const pEl = document.getElementById("settle-points");
    const dEl = document.getElementById("settle-usd");

    if (source === "r" || source === "unit") {
      if (rEl.value !== "") {
        const r = parseFloat(rEl.value);
        if (Number.isFinite(r)) {
          if (m.slDistPts !== null && source === "r") pEl.value = Math.round(r * m.slDistPts);
          if (m.riskUsd !== null) dEl.value = (r * m.riskUsd).toFixed(1);
          else if (m.usdPerPt !== null && pEl.value !== "") dEl.value = (parseFloat(pEl.value) * m.usdPerPt).toFixed(1);
        }
      } else if (source === "unit" && m.usdPerPt !== null && pEl.value !== "") {
        dEl.value = (parseFloat(pEl.value) * m.usdPerPt).toFixed(1);
      }
    } else if (source === "points") {
      if (pEl.value !== "") {
        const pts = parseFloat(pEl.value);
        if (Number.isFinite(pts)) {
          if (m.usdPerPt !== null) dEl.value = (pts * m.usdPerPt).toFixed(1);
          if (m.slDistPts !== null) rEl.value = (pts / m.slDistPts).toFixed(1);
        }
      }
    } else if (source === "usd") {
      if (dEl.value !== "") {
        const usd = parseFloat(dEl.value);
        if (Number.isFinite(usd)) {
          if (m.usdPerPt !== null) pEl.value = Math.round(usd / m.usdPerPt);
          if (m.riskUsd !== null) rEl.value = (usd / m.riskUsd).toFixed(1);
        }
      }
    }
  }

  function calcSplitR(opts = {}) {
    const { autoFillRem = false, applyToSettleR = true, toast = false } = opts;
    const pdRaw = document.getElementById("calc-d1-pct").value;
    const p1Raw = document.getElementById("calc-tp1-pct").value;
    const p2Raw = document.getElementById("calc-tp2-pct").value;
    const prRaw = document.getElementById("calc-rem-pct").value;

    const pd = pdRaw === "" ? 0 : (parseFloat(pdRaw) || 0);
    const p1 = p1Raw === "" ? 0 : (parseFloat(p1Raw) || 0);
    const p2 = p2Raw === "" ? 0 : (parseFloat(p2Raw) || 0);

    let pr = prRaw === "" ? 0 : (parseFloat(prRaw) || 0);
    if (autoFillRem) {
      const rem = Math.max(0, Number((100 - pd - p1 - p2).toFixed(1)));
      document.getElementById("calc-rem-pct").value = rem;
      pr = rem;
    }

    const rdRaw = document.getElementById("calc-d1-r").value;
    const r1Raw = document.getElementById("calc-tp1-r").value;
    const r2Raw = document.getElementById("calc-tp2-r").value;
    const rrRaw = document.getElementById("calc-rem-r").value;

    const rd = rdRaw === "" ? 0 : (parseFloat(rdRaw) || 0);
    const r1 = r1Raw === "" ? 0 : (parseFloat(r1Raw) || 0);
    const r2 = r2Raw === "" ? 0 : (parseFloat(r2Raw) || 0);
    const rr = rrRaw === "" ? 0 : (parseFloat(rrRaw) || 0);

    const sumPct = Number((pd + p1 + p2 + pr).toFixed(1));
    const hasAnyInput = (pdRaw !== "" || p1Raw !== "" || p2Raw !== "" || prRaw !== "" || rdRaw !== "" || r1Raw !== "" || r2Raw !== "" || rrRaw !== "");
    const totalR = Number((((pd / 100) * rd) + ((p1 / 100) * r1) + ((p2 / 100) * r2) + ((pr / 100) * rr)).toFixed(2));

    const summaryEl = document.getElementById("split-calc-summary");
    const statusEl = document.getElementById("split-calc-pct-status");
    const previewEl = document.getElementById("split-calc-r-preview");
    if (summaryEl && statusEl && previewEl) {
      if (!hasAnyInput) {
        summaryEl.classList.remove("is-error");
        statusEl.textContent = "目前合計：0%";
        previewEl.textContent = "—";
        previewEl.className = "";
      } else if (sumPct > 100.01) {
        summaryEl.classList.add("is-error");
        statusEl.textContent = `⚠️ 倉位合計 ${sumPct}%（超過 100%）`;
        previewEl.textContent = `${totalR >= 0 ? "+" : ""}${totalR.toFixed(2)}R`;
        previewEl.className = rClass(totalR);
      } else if (Math.abs(sumPct - 100) > 0.01) {
        summaryEl.classList.remove("is-error");
        statusEl.textContent = `目前合計：${sumPct}%（尚差 ${(100 - sumPct).toFixed(1)}%）`;
        previewEl.textContent = `${totalR >= 0 ? "+" : ""}${totalR.toFixed(2)}R`;
        previewEl.className = rClass(totalR);
      } else {
        summaryEl.classList.remove("is-error");
        statusEl.textContent = `✅ 倉位合計：100%`;
        previewEl.textContent = `${totalR >= 0 ? "+" : ""}${totalR.toFixed(2)}R`;
        previewEl.className = rClass(totalR);
      }
    }

    updateSplitCalcVisuals();
    if (applyToSettleR && hasAnyInput && (pd + p1 + p2 + pr) > 0) {
      document.getElementById("settle-r").value = totalR.toFixed(1);
      syncSettleMetrics("r");
    }
    if (toast) {
      showToast(`已套用加權實現 R：${totalR >= 0 ? "+" : ""}${totalR.toFixed(2)}R（合計 ${sumPct}%）`, sumPct > 100.01 ? "warn" : "info");
    }
  }

  function openSettleModal(tradeId) {
    const t = state.trades.find((x) => x.id === tradeId);
    if (!t) return;
    activeSettleTrade = t;
    document.getElementById("settle-trade-id").value = t.id;
    document.getElementById("settle-trade-summary").textContent =
      `${t.date} ｜ ${t.trader} ｜ ${t.symbol} ${t.direction} ｜ Setup: ${getTradeSetups(t).join(" / ") || "未選"} ｜ 進場 ${t.entry || "-"} / SL ${t.sl || "-"} / TP1 ${t.tp1 || "-"} / TP2 ${t.tp2 || "-"}`;
    document.getElementById("settle-usd-per-pt").value = t.usdPerPt ?? getLastUsdPerPt();
    updateSettleRiskInfo();

    const existingOuts = getTradeOutcomes(t);
    ui.settleState.outcomes = existingOuts.length ? [...existingOuts] : ["TP"];
    ui.settleState.movePoints = Array.isArray(t.movePoints) ? [...t.movePoints] : [];
    ui.settleState.discipline = t.discipline || "計畫內標準執行";
    ui.settleState.violations = Array.isArray(t.violations) ? [...t.violations] : [];

    // Auto-calculate planned TP1 / TP2 R from Entry/SL/TP if not already saved
    const autoTp1R = computePlannedR(t.entry, t.sl, t.tp1);
    const autoTp2R = computePlannedR(t.entry, t.sl, t.tp2);
    const tp1Tag = document.getElementById("calc-tp1-auto-tag");
    const tp2Tag = document.getElementById("calc-tp2-auto-tag");
    if (tp1Tag) tp1Tag.textContent = autoTp1R !== null ? `計畫 ${autoTp1R}R` : "";
    if (tp2Tag) tp2Tag.textContent = autoTp2R !== null ? `計畫 ${autoTp2R}R` : "";

    document.getElementById("calc-d1-pct").value = t.d1Pct ?? "";
    document.getElementById("calc-d1-r").value = t.d1R ?? "";
    document.getElementById("calc-tp1-pct").value = t.tp1Pct ?? "";
    document.getElementById("calc-tp1-r").value = (t.tp1R !== null && t.tp1R !== undefined && t.tp1R !== "") ? t.tp1R : (autoTp1R ?? "");
    document.getElementById("calc-tp2-pct").value = t.tp2Pct ?? "";
    document.getElementById("calc-tp2-r").value = (t.tp2R !== null && t.tp2R !== undefined && t.tp2R !== "") ? t.tp2R : (autoTp2R ?? "");
    document.getElementById("calc-rem-pct").value = t.remPct ?? "";
    document.getElementById("calc-rem-r").value = t.remR ?? "";

    document.getElementById("settle-r").value = t.status === "CLOSED" ? (t.rValue ?? "") : "";
    document.getElementById("settle-points").value = t.status === "CLOSED" ? (t.points ?? "") : "";
    document.getElementById("settle-usd").value = t.status === "CLOSED" ? (t.usd ?? "") : "";
    document.getElementById("settle-mfe").value = t.mfeR ?? "";
    document.getElementById("settle-screenshot").value = t.screenshot || "";
    renderShotPreview("settle-screenshot");
    document.getElementById("settle-note").value = t.note || "";

    document.querySelectorAll("#settle-outcome-seg .outcome-btn").forEach((b) => b.classList.toggle("active", ui.settleState.outcomes.includes(b.dataset.val)));
    document.querySelectorAll("#settle-discipline-seg .seg-btn").forEach((b) => b.classList.toggle("active", b.dataset.val === ui.settleState.discipline));
    renderSettleChips();
    calcSplitR({ autoFillRem: false, applyToSettleR: false });
    document.getElementById("close-modal").classList.add("open");
  }

  async function saveSettle(isIncomplete) {
    const id = document.getElementById("settle-trade-id").value;
    const t = state.trades.find((x) => x.id === id);
    if (!t) return;

    const rRaw = document.getElementById("settle-r").value;
    const ptsRaw = document.getElementById("settle-points").value;
    const usdRaw = document.getElementById("settle-usd").value;
    const mfeRaw = document.getElementById("settle-mfe").value;
    const usdPerPtRaw = document.getElementById("settle-usd-per-pt").value;
    const usdPerPtVal = usdPerPtRaw === "" ? null : parseFloat(usdPerPtRaw);
    saveLastUsdPerPt(usdPerPtVal);

    const d1PctRaw = document.getElementById("calc-d1-pct").value;
    const d1RRaw = document.getElementById("calc-d1-r").value;
    const tp1PctRaw = document.getElementById("calc-tp1-pct").value;
    const tp1RRaw = document.getElementById("calc-tp1-r").value;
    const tp2PctRaw = document.getElementById("calc-tp2-pct").value;
    const tp2RRaw = document.getElementById("calc-tp2-r").value;
    const remPctRaw = document.getElementById("calc-rem-pct").value;
    const remRRaw = document.getElementById("calc-rem-r").value;
    const outs = ui.settleState.outcomes.length ? [...ui.settleState.outcomes] : ["TP"];
    const isOnlySl = outs.length === 1 && outs[0] === "SL";

    const updated = {
      ...t,
      status: "CLOSED",
      outcomes: outs,
      outcome: outs.join("+"),
      d1Pct: d1PctRaw === "" ? null : parseFloat(d1PctRaw),
      d1R: d1RRaw === "" ? null : parseFloat(d1RRaw),
      tp1Pct: tp1PctRaw === "" ? null : parseFloat(tp1PctRaw),
      tp1R: tp1RRaw === "" ? null : parseFloat(tp1RRaw),
      tp2Pct: tp2PctRaw === "" ? null : parseFloat(tp2PctRaw),
      tp2R: tp2RRaw === "" ? null : parseFloat(tp2RRaw),
      remPct: remPctRaw === "" ? null : parseFloat(remPctRaw),
      remR: remRRaw === "" ? null : parseFloat(remRRaw),
      usdPerPt: usdPerPtVal,
      rValue: rRaw === "" ? (isOnlySl ? -1 : 0) : parseFloat(rRaw),
      points: ptsRaw === "" ? 0 : Math.round(parseFloat(ptsRaw)),
      usd: usdRaw === "" ? 0 : parseFloat(usdRaw),
      mfeR: mfeRaw === "" ? null : parseFloat(mfeRaw),
      movePoints: [...ui.settleState.movePoints],
      discipline: ui.settleState.discipline,
      violations: ui.settleState.discipline === "計畫內標準執行" ? [] : [...ui.settleState.violations],
      screenshot: document.getElementById("settle-screenshot").value.trim(),
      note: document.getElementById("settle-note").value.trim(),
      incomplete: Boolean(isIncomplete || rRaw === "")
    };

    state.trades = state.trades.map((x) => (x.id === id ? updated : x));
    saveLocalState();
    await cloudPut("trades", id, updated);
    document.getElementById("close-modal").classList.remove("open");
    renderAll();
    showToast(updated.incomplete ? "已暫存（標記為「待補齊」），稍後可於每日歷史補完！" : "交易已結算並歸檔！", updated.incomplete ? "info" : "success");
  }

  // ========================================================================
  // Tab 3: Missed Opportunities
  // ========================================================================
  function renderMissed() {
    const list = state.missed.filter((m) => ui.globalTrader === "ALL" || m.trader === ui.globalTrader);
    document.getElementById("badge-missed-count").textContent = list.length;

    const simRSum = list.filter((m) => m.outcome === "TP").reduce((a, b) => a + Number(b.simR || 0), 0);
    document.getElementById("missed-summary-text").textContent =
      `累計 ${list.length} 筆 ｜ 若按計畫執行可多賺 ${fmtR(simRSum)}`;

    const reasonCount = {};
    list.forEach((m) => (m.reasons || []).forEach((r) => { reasonCount[r] = (reasonCount[r] || 0) + 1; }));
    const reasonEntries = Object.entries(reasonCount).sort((a, b) => b[1] - a[1]);
    document.getElementById("missed-reason-stats").innerHTML = reasonEntries
      .map(([k, v]) => `<span class="badge badge-BE">${escapeHtml(k)}：${v} 次</span>`).join("");

    const wrap = document.getElementById("missed-list-container");
    if (!list.length) {
      wrap.innerHTML = `<div class="empty-state">尚無錯失機會紀錄。</div>`;
      return;
    }
    wrap.innerHTML = list.map((m) => `
      <div class="trade-strip">
        <div class="trade-strip-top">
          <div class="trade-strip-meta">
            <span class="badge badge-trader">${escapeHtml(m.trader)}</span>
            <strong>${escapeHtml(m.date)}</strong>
            <span class="badge ${m.direction === "LONG" ? "badge-TP" : "badge-SL"}">${m.direction === "LONG" ? "多" : "空"}</span>
            <span class="badge badge-${escapeHtml(m.outcome)}">模擬 ${escapeHtml(m.outcome)} (${fmtR(m.simR)})</span>
            <span class="badge badge-type">符劇本: ${escapeHtml(m.matchPlan)}</span>
          </div>
          <button class="btn btn-sm btn-ghost" data-del-miss="${escapeHtml(m.id)}" style="color:#FDA4AF;">刪除</button>
        </div>
        <div class="trade-strip-chips">${(m.reasons || []).map((r) => `<span class="mini-tag">${escapeHtml(r)}</span>`).join("")}</div>
        <div class="trade-strip-bottom">
          <span>進場價 ${escapeHtml(m.entry || "-")} ${m.note ? "｜ " + escapeHtml(m.note) : ""}</span>
          ${formatShotLinkHtml(m.url, "截圖")}
        </div>
      </div>
    `).join("");

    wrap.querySelectorAll("[data-del-miss]").forEach((b) => {
      b.addEventListener("click", async () => {
        if (!confirm("確定刪除這筆錯失紀錄？")) return;
        state.missed = state.missed.filter((x) => x.id !== b.dataset.delMiss);
        saveLocalState();
        await cloudDel("missed", b.dataset.delMiss);
        renderMissed();
      });
    });
    wrap.querySelectorAll("[data-lightbox]").forEach((b) => {
      b.addEventListener("click", () => openLightbox(b.dataset.lightbox));
    });
  }

  // ========================================================================
  // Tab 4: Analytics & AI Review Assistant
  // ========================================================================
  function computeStats(list) {
    const total = list.length;
    const counts = { TP: 0, TP1: 0, TP2: 0, D1: 0, TS: 0, BE: 0, SL: 0 };
    let totalR = 0, totalUsd = 0, totalPts = 0, winCnt = 0, winR = 0, lossCnt = 0, lossR = 0;
    const realArr = [];

    list.forEach((t) => {
      const outs = getTradeOutcomes(t);
      outs.forEach((o) => { if (counts[o] !== undefined) counts[o] += 1; });
      const r = Number(t.rValue || 0);
      totalR += r;
      totalUsd += Number(t.usd || 0);
      totalPts += Number(t.points || 0);
      const isWin = isWinTrade(t);
      if (isWin) { winCnt += 1; winR += r; }
      else if (outs.includes("SL")) { lossCnt += 1; lossR += Math.abs(r); }
      if (t.mfeR && Number(t.mfeR) > 0 && isWin) {
        realArr.push((r / Number(t.mfeR)) * 100);
      }
    });

    const winRate = total ? (winCnt / total) * 100 : 0;
    const effTotal = winCnt + lossCnt;
    const effWinRate = effTotal ? (winCnt / effTotal) * 100 : 0;
    const avgR = total ? totalR / total : 0;
    const avgReal = realArr.length ? realArr.reduce((a, b) => a + b, 0) / realArr.length : null;
    return { total, counts, totalR, totalUsd, totalPts, winCnt, lossCnt, winR, lossR, winRate, effWinRate, avgR, avgReal };
  }

  function renderAnalytics() {
    const tradeType = document.getElementById("analytics-type-filter").value;
    const role = document.getElementById("analytics-role-filter").value;
    const list = filterTrades({ status: "CLOSED", tradeType, role });
    const s = computeStats(list);

    document.getElementById("analytics-scope-label").textContent =
      `${ui.globalTrader === "ALL" ? "全部總覽" : ui.globalTrader}（已結算 ${s.total} 筆）`;

    const allTp = s.counts.TP + s.counts.TP1 + s.counts.TP2;
    document.getElementById("kpi-total-trades").textContent = s.total;
    document.getElementById("kpi-total-breakdown").textContent = `TP ${allTp} / D1 ${s.counts.D1} / TS ${s.counts.TS} / BE ${s.counts.BE} / SL ${s.counts.SL}`;
    document.getElementById("kpi-win-rate").textContent = `${s.winRate.toFixed(1)}%`;
    document.getElementById("kpi-win-rate").className = `kpi-value ${s.winRate >= 50 ? "val-pos" : s.total ? "val-neg" : ""}`;
    document.getElementById("kpi-win-sub").textContent = `不含 BE 有效勝率：${s.effWinRate.toFixed(1)}%`;
    document.getElementById("kpi-avg-r").textContent = fmtR(s.avgR);
    document.getElementById("kpi-avg-r").className = `kpi-value ${rClass(s.avgR)}`;
    document.getElementById("kpi-expectancy-sub").textContent = `累計總 R：${fmtR(s.totalR)}`;
    document.getElementById("kpi-realization").textContent = s.avgReal === null ? "—" : `${s.avgReal.toFixed(0)}%`;
    document.getElementById("kpi-total-usd").textContent = `${s.totalUsd >= 0 ? "+" : "-"}$${Math.abs(s.totalUsd).toFixed(2)}`;
    document.getElementById("kpi-total-usd").className = `kpi-value ${rClass(s.totalUsd)}`;
    document.getElementById("kpi-total-pts").textContent = `累計點數：${Math.round(s.totalPts)} pt`;

    renderOutcomePie(s.counts, s.total);
    renderStrategyRanking(list);
    renderComparisons(list);
    renderViolations(list);
    renderEnvBar(list);
    renderSessionBar(list);
  }

  function renderOutcomePie(counts, total) {
    const ctx = document.getElementById("chart-outcome-pie");
    if (!ctx || typeof Chart === "undefined") return;
    if (charts.outcomePie) charts.outcomePie.destroy();
    const tpTotal = counts.TP + counts.TP1 + counts.TP2;
    const arr = [tpTotal, counts.D1, counts.TS, counts.BE, counts.SL];
    const tagTotal = arr.reduce((a, b) => a + b, 0) || total;
    charts.outcomePie = new Chart(ctx, {
      type: "doughnut",
      data: {
        labels: ["TP/TP1/TP2", "D1 危險位", "TS 追蹤止利", "BE 保本", "SL 止損"],
        datasets: [{ data: tagTotal ? arr : [1], backgroundColor: tagTotal ? ["#10B981", "#F97316", "#3B82F6", "#F59E0B", "#F43F5E"] : ["rgba(255,255,255,0.08)"], borderColor: "#131722", borderWidth: 2 }]
      },
      options: { responsive: true, maintainAspectRatio: false, cutout: "62%", plugins: { legend: { display: false } } }
    });
    const meta = [
      { label: "TP/TP1/TP2", c: tpTotal, color: "#10B981" },
      { label: "D1 危險位", c: counts.D1, color: "#F97316" },
      { label: "TS 追蹤", c: counts.TS, color: "#3B82F6" },
      { label: "BE 保本", c: counts.BE, color: "#F59E0B" },
      { label: "SL 止損", c: counts.SL, color: "#F43F5E" }
    ];
    document.getElementById("outcome-legend-grid").innerHTML = meta.map((m) => `
      <div class="legend-item">
        <span style="display:flex;align-items:center;gap:6px;"><span style="width:9px;height:9px;border-radius:50%;background:${m.color};"></span>${m.label}</span>
        <strong>${m.c} (${total ? ((m.c / total) * 100).toFixed(0) : 0}%)</strong>
      </div>
    `).join("");
  }

  function renderStrategyRanking(list) {
    const map = {};
    list.forEach((t) => {
      const isWin = isWinTrade(t);
      const r = Number(t.rValue || 0);
      getTradeSetups(t).forEach((s) => {
        const k = `SETUP::${s}`;
        if (!map[k]) map[k] = { name: s, isSetup: true, total: 0, wins: 0, sumR: 0 };
        map[k].total += 1; if (isWin) map[k].wins += 1; map[k].sumR += r;
      });
      (t.buffs || []).forEach((b) => {
        const k = `BUFF::${b}`;
        if (!map[k]) map[k] = { name: b, isSetup: false, total: 0, wins: 0, sumR: 0 };
        map[k].total += 1; if (isWin) map[k].wins += 1; map[k].sumR += r;
      });
    });

    const rows = Object.values(map).map((x) => ({
      ...x, winRate: x.total ? (x.wins / x.total) * 100 : 0, avgR: x.total ? x.sumR / x.total : 0
    })).sort((a, b) => (b.sumR - a.sumR) || (b.wins - a.wins));

    document.getElementById("strategy-ranking-tbody").innerHTML = rows.length
      ? rows.map((r) => `
        <tr>
          <td>${r.isSetup ? `<span class="badge badge-setup">${escapeHtml(r.name)}</span>` : escapeHtml(r.name)}</td>
          <td>${r.total}</td>
          <td class="val-pos">${r.wins}</td>
          <td style="font-weight:700;color:${r.winRate >= 50 ? "#34D399" : "#FB7185"};">${r.winRate.toFixed(0)}%</td>
          <td><div class="progress-track"><div class="progress-fill" style="width:${r.winRate}%;"></div></div></td>
          <td class="${rClass(r.sumR)}">${fmtR(r.sumR)}</td>
          <td class="${rClass(r.avgR)}">${fmtR(r.avgR)}</td>
        </tr>`).join("")
      : `<tr><td colspan="7" class="empty-state">尚無已結算資料</td></tr>`;
  }

  function renderComparisons(list) {
    const subsets = [
      { label: "順勢單（與當日 Bias 同向）", items: list.filter((t) => isTrendTrade(t) === true) },
      { label: "逆勢單（與當日 Bias 反向）", items: list.filter((t) => isTrendTrade(t) === false) },
      { label: "含 15m SMT 共振", items: list.filter((t) => (t.buffs || []).includes("15m SMT")) },
      { label: "含 1m SMT 共振", items: list.filter((t) => (t.buffs || []).includes("1m SMT")) },
      { label: "含 5s SMT 共振", items: list.filter((t) => (t.buffs || []).includes("5s SMT")) },
      { label: "計畫內標準執行", items: list.filter((t) => t.discipline === "計畫內標準執行") },
      { label: "情緒追單 / 有違規", items: list.filter((t) => t.discipline === "情緒追單或違規") }
    ];
    document.getElementById("compare-tbody").innerHTML = subsets.map((s) => {
      const st = computeStats(s.items);
      return `
        <tr>
          <td style="color:var(--text-main);font-weight:600;">${s.label}</td>
          <td>${st.total}</td>
          <td>${st.total ? st.winRate.toFixed(0) + "%" : "—"}</td>
          <td class="${rClass(st.totalR)}">${st.total ? fmtR(st.totalR) : "—"}</td>
          <td class="${rClass(st.avgR)}">${st.total ? fmtR(st.avgR) : "—"}</td>
        </tr>`;
    }).join("");
  }

  function renderViolations(list) {
    const map = {};
    list.forEach((t) => (t.violations || []).forEach((v) => {
      if (!map[v]) map[v] = { name: v, count: 0, sumR: 0 };
      map[v].count += 1; map[v].sumR += Number(t.rValue || 0);
    }));
    const rows = Object.values(map).sort((a, b) => (a.sumR - b.sumR) || (b.count - a.count));
    document.getElementById("violation-tbody").innerHTML = rows.length
      ? rows.map((r) => `<tr><td style="color:#FDA4AF;font-weight:600;">${escapeHtml(r.name)}</td><td>${r.count} 次</td><td class="${rClass(r.sumR)}">${fmtR(r.sumR)}</td></tr>`).join("")
      : `<tr><td colspan="3" class="empty-state">太棒了！目前無違規紀錄</td></tr>`;
  }

  function renderBar(key, id, rows) {
    const ctx = document.getElementById(id);
    if (!ctx || typeof Chart === "undefined") return;
    if (charts[key]) charts[key].destroy();
    charts[key] = new Chart(ctx, {
      type: "bar",
      data: {
        labels: rows.map((r) => r.label),
        datasets: [{
          data: rows.map((r) => Number(r.sumR.toFixed(1))),
          backgroundColor: rows.map((r) => r.sumR >= 0 ? "rgba(16,185,129,0.75)" : "rgba(244,63,94,0.75)"),
          borderRadius: 6
        }]
      },
      options: {
        responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } },
        scales: { x: { ticks: { color: "#94A3B8", font: { size: 11 } }, grid: { display: false } }, y: { ticks: { color: "#94A3B8", callback: (v) => `${v}R` }, grid: { color: "rgba(255,255,255,0.06)" } } }
      }
    });
  }

  function renderEnvBar(list) {
    const map = {};
    list.forEach((t) => {
      const note = findNoteForDate(t.date, t.trader);
      const tags = note && note.envTags && note.envTags.length ? note.envTags : ["未標記"];
      tags.forEach((tag) => { if (!map[tag]) map[tag] = { label: tag, sumR: 0 }; map[tag].sumR += Number(t.rValue || 0); });
    });
    renderBar("envBar", "chart-env-bar", Object.values(map).sort((a, b) => b.sumR - a.sumR));
  }

  function renderSessionBar(list) {
    const map = {};
    list.forEach((t) => {
      const s = t.session || "未指定";
      if (!map[s]) map[s] = { label: s, sumR: 0 };
      map[s].sumR += Number(t.rValue || 0);
    });
    renderBar("sessionBar", "chart-session-bar", Object.values(map).sort((a, b) => b.sumR - a.sumR));
  }

  // Built-in Zero-Key AI Diagnostic Report + Optional Gemini Q&A
  function buildAiReportText() {
    const list = filterTrades({ status: "CLOSED" });
    const s = computeStats(list);
    const scope = ui.globalTrader === "ALL" ? "雙人總覽" : ui.globalTrader;
    if (!s.total) return `目前「${scope}」尚無已結算交易，請先新增並結算幾筆交易後再產出報告。`;

    const trendStats = computeStats(list.filter((t) => isTrendTrade(t) === true));
    const counterStats = computeStats(list.filter((t) => isTrendTrade(t) === false));
    const smt15m = computeStats(list.filter((t) => (t.buffs || []).includes("15m SMT")));
    const smt1m = computeStats(list.filter((t) => (t.buffs || []).includes("1m SMT")));
    const smt5s = computeStats(list.filter((t) => (t.buffs || []).includes("5s SMT")));

    const setupMap = {};
    list.forEach((t) => {
      getTradeSetups(t).forEach((s) => {
        if (!setupMap[s]) setupMap[s] = { name: s, r: 0, cnt: 0, w: 0 };
        setupMap[s].cnt += 1; setupMap[s].r += Number(t.rValue || 0);
        if (isWinTrade(t)) setupMap[s].w += 1;
      });
    });
    const bestSetup = Object.values(setupMap).sort((a, b) => b.r - a.r)[0];

    const vMap = {};
    list.forEach((t) => (t.violations || []).forEach((v) => {
      if (!vMap[v]) vMap[v] = { name: v, cnt: 0, r: 0 };
      vMap[v].cnt += 1; vMap[v].r += Number(t.rValue || 0);
    }));
    const worstV = Object.values(vMap).sort((a, b) => a.r - b.r)[0];
    const missList = state.missed.filter((m) => (ui.globalTrader === "ALL" || m.trader === ui.globalTrader) && m.outcome === "TP");
    const missR = missList.reduce((a, b) => a + Number(b.simR || 0), 0);

    return [
      `📊 【ICT 科研診斷報告｜${scope}】(${getTodayStr()})`,
      `• 整體戰績：${s.total} 筆｜勝率 ${s.winRate.toFixed(1)}%（不含 BE ${s.effWinRate.toFixed(1)}%）｜累計 ${fmtR(s.totalR)}（平均 ${fmtR(s.avgR)}）｜USD ${s.totalUsd >= 0 ? "+" : ""}$${s.totalUsd.toFixed(2)}`,
      s.avgReal !== null ? `• 獲利兌現率：平均 ${s.avgReal.toFixed(0)}%（${s.avgReal < 55 ? "偏低，留意是否過早推 BE 或恐懼提前止盈" : "良好，出場節奏健康"}）` : `• 獲利兌現率：尚未填寫 MFE (R)，建議結算時順手填入以追蹤抱單能力`,
      `• 順勢 vs 逆勢：順勢 ${trendStats.total} 筆 (${fmtR(trendStats.totalR)})｜逆勢 ${counterStats.total} 筆 (${fmtR(counterStats.totalR)})`,
      `• SMT 權重驗證：15m ${smt15m.total} 筆 (${smt15m.total ? smt15m.winRate.toFixed(0) + "% / " + fmtR(smt15m.totalR) : "無資料"})｜1m ${smt1m.total} 筆 (${smt1m.total ? smt1m.winRate.toFixed(0) + "% / " + fmtR(smt1m.totalR) : "無資料"})｜5s ${smt5s.total} 筆 (${smt5s.total ? smt5s.winRate.toFixed(0) + "% / " + fmtR(smt5s.totalR) : "無資料"})`,
      bestSetup ? `• 最強主 Setup：${bestSetup.name}（${bestSetup.cnt} 筆，勝率 ${((bestSetup.w / bestSetup.cnt) * 100).toFixed(0)}%，總計 ${fmtR(bestSetup.r)}）` : `• 最強主 Setup：尚未標記 Setup`,
      worstV ? `• 最傷荷包的違規：${worstV.name}（發生 ${worstV.cnt} 次，累計 ${fmtR(worstV.r)}）→ 本週優先砍掉此習慣！` : `• 紀律表現：目前零違規紀錄，繼續保持！`,
      missList.length ? `• 錯失機會：共 ${missList.length} 筆看對沒做到（模擬錯失 +${missR.toFixed(1)}R）` : `• 錯失機會：尚無紀錄`
    ].join("\n");
  }

  async function askGeminiAi() {
    const q = document.getElementById("ai-question-input").value.trim();
    if (!q) return showToast("請先輸入你想問 AI 的問題", "warn");
    const key = localStorage.getItem(GEMINI_KEY_STORAGE) || "";
    const box = document.getElementById("ai-report-box");
    if (!key) {
      box.textContent = buildAiReportText() + "\n\n💡 提示：若要自由問答，請點左下角「雲端與 AI 設定」填入免費 Google Gemini API Key（僅存於本機瀏覽器，不影響 GitHub 公開倉庫）。";
      return showToast("已用內建診斷模式回覆；填入 Gemini Key 可開啟自由對話", "info");
    }
    box.textContent = "🤖 AI 分析中，請稍候...";
    try {
      const ctx = buildAiReportText();
      const recent = filterTrades({ status: "CLOSED" }).slice(0, 20).map((t) =>
        `${t.date} ${t.trader} ${t.symbol} ${t.direction} Setup:${t.setup} Outcome:${t.outcome} R:${t.rValue} MFE:${t.mfeR} 違規:${(t.violations || []).join("/")}`
      ).join("\n");
      const resp = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(key)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts: [{ text: `你是專業 ICT 期貨交易教練，請用繁體中文簡潔、犀利、務實地回答交易員的問題。\n\n目前統計摘要：\n${ctx}\n\n最近交易明細：\n${recent}\n\n交易員提問：${q}` }] }]
        })
      });
      const data = await resp.json();
      const reply = data?.candidates?.[0]?.content?.parts?.[0]?.text || JSON.stringify(data.error || data);
      box.textContent = reply;
    } catch (e) {
      box.textContent = "AI 連線失敗：" + e.message;
    }
  }

  // ========================================================================
  // Tab 5: History Grouped by Day + CSV / JSON Export
  // ========================================================================
  function renderDatabase() {
    const search = document.getElementById("db-search-input").value.trim();
    const tradeType = document.getElementById("db-type-filter").value;
    const outcome = document.getElementById("db-outcome-filter").value;
    const list = filterTrades({ status: "CLOSED", search, tradeType, outcome })
      .sort((a, b) => b.date.localeCompare(a.date) || (b.createdAt || 0) - (a.createdAt || 0));

    const wrap = document.getElementById("db-day-groups-container");
    if (!list.length) {
      wrap.innerHTML = `<div class="card empty-state">找不到符合條件的已結算交易紀錄</div>`;
      return;
    }

    const byDate = {};
    list.forEach((t) => {
      if (!byDate[t.date]) byDate[t.date] = [];
      byDate[t.date].push(t);
    });

    const dates = Object.keys(byDate).sort((a, b) => b.localeCompare(a));
    wrap.innerHTML = dates.map((date) => {
      const trades = byDate[date];
      const dayR = trades.reduce((a, t) => a + Number(t.rValue || 0), 0);
      const longs = trades.filter((t) => t.direction === "LONG").length;
      const shorts = trades.filter((t) => t.direction === "SHORT").length;
      const trendTrades = trades.filter((t) => isTrendTrade(t) === true);
      const counterTrades = trades.filter((t) => isTrendTrade(t) === false);
      const note = findNoteForDate(date, ui.globalTrader === "ALL" ? trades[0].trader : ui.globalTrader);
      const bias = note && note.bias ? note.bias : "未填 Bias";
      const biasCls = bias === "看多" ? "badge-TP" : bias === "看空" ? "badge-SL" : "badge-BE";
      const envHtml = note && (note.envTags || []).length
        ? note.envTags.map((e) => `<span class="mini-tag">${escapeHtml(e)}</span>`).join("") : "";
      const trendText = `順勢 ${trendTrades.length} / 逆勢 ${counterTrades.length}`;

      return `
        <div class="day-group-card">
          <div class="day-group-head">
            <div class="day-group-title">
              <span>📅 ${escapeHtml(date)}</span>
              <span class="badge ${biasCls}">當日偏見：${escapeHtml(bias)}</span>
              ${envHtml}
            </div>
            <div class="day-group-stats">
              <span class="badge badge-type">多 ${longs} ｜ 空 ${shorts}</span>
              <span class="badge badge-type">${trendText}</span>
              <span class="badge badge-type">${trades.length} 筆</span>
              <span class="${rClass(dayR)}" style="font-size:14px;">${fmtR(dayR)}</span>
            </div>
          </div>
          ${trades.map((t) => renderTradeStrip(t, "closed")).join("")}
        </div>
      `;
    }).join("");

    bindStripButtons(wrap);
  }

  function exportExcelCsv() {
    const list = filterTrades({ status: "CLOSED" }).sort((a, b) => a.date.localeCompare(b.date));
    if (!list.length) return showToast("目前沒有已結算交易可匯出", "warn");

    const allSetups = CFG.setupOptions || [];
    const allBuffs = getAllBuffItems();
    const baseHeaders = [
      "日期", "交易員", "交易類型", "交易定位", "品種", "時段", "方向", "當日Bias", "順逆勢",
      "進場價", "預期SL", "預期TP1", "預期TP2", "每點U", "初始風險USD", "主要Setup", "Buff條件組合",
      "結束方式", "有無移動預設點位", "實現R", "D1_倉位%", "D1_R", "TP1_倉位%", "TP1_R", "TP2_倉位%", "TP2_R", "尾倉_倉位%", "尾倉_R",
      "最大浮盈MFE_R", "獲利兌現率_%", "點數", "USD",
      "TP1依據", "TP2依據", "執行紀律", "違規細項", "市場環境標籤", "盤前劇本摘要", "盤後復盤摘要", "單筆備註", "截圖"
    ];
    const headers = [...baseHeaders, ...allSetups.map((s) => `Setup_${s}`), ...allBuffs.map((b) => `Buff_${b}`)];
    const lines = [headers.map(csvCell).join(",")];

    list.forEach((t) => {
      const note = findNoteForDate(t.date, t.trader);
      const tf = isTrendTrade(t);
      const trendStr = tf === true ? "順勢" : tf === false ? "逆勢" : "未判定";
      const realPct = t.mfeR && Number(t.mfeR) > 0 ? ((Number(t.rValue || 0) / Number(t.mfeR)) * 100).toFixed(1) : "";
      const setupArr = getTradeSetups(t);
      const setupSet = new Set(setupArr);
      const buffSet = new Set(t.buffs || []);
      const row = [
        t.date, t.trader, t.tradeType, t.role || "", t.symbol, t.session,
        t.direction === "LONG" ? "做多" : "做空",
        note ? (note.bias || "") : "", trendStr,
        t.entry || "", t.sl || "", t.tp1 || "", t.tp2 || "",
        t.usdPerPt ?? "", getTradeRiskMeta(t.entry, t.sl, t.usdPerPt).riskUsd ?? "",
        setupArr.join(" | "), (t.buffs || []).join(" | "),
        getTradeOutcomes(t).join(" | "), (t.movePoints || []).join(" | "),
        t.rValue, t.d1Pct ?? "", t.d1R ?? "", t.tp1Pct ?? "", t.tp1R ?? "", t.tp2Pct ?? "", t.tp2R ?? "", t.remPct ?? "", t.remR ?? "",
        t.mfeR ?? "", realPct, t.points, t.usd,
        t.tp1Basis || t.tpBasis || "", t.tp2Basis || "", t.discipline || "", (t.violations || []).join(" | "),
        note ? (note.envTags || []).join(" | ") : "",
        note ? (note.preMarket || "") : "", note ? (note.postMarket || "") : "",
        t.note || "", isImageDataOrUrl(t.screenshot) ? "[已上傳圖片截圖]" : (t.screenshot || "")
      ];
      lines.push([
        ...row,
        ...allSetups.map((s) => (setupSet.has(s) ? 1 : 0)),
        ...allBuffs.map((b) => (buffSet.has(b) ? 1 : 0))
      ].map(csvCell).join(","));
    });

    const blob = new Blob(["\uFEFF" + lines.join("\r\n")], { type: "text/csv;charset=utf-8;" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `ICT_Journal_V2_${ui.globalTrader}_${getTodayStr()}.csv`;
    document.body.appendChild(a); a.click(); a.remove();
    showToast(`已匯出 ${list.length} 筆 Excel CSV（UTF-8 BOM + Setup/Buff 1/0 欄位）！`);
  }

  function exportJsonBackup() {
    const blob = new Blob([JSON.stringify({ exportedAt: new Date().toISOString(), version: "2.0", data: state }, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `ICT_Backup_V2_${getTodayStr()}.json`;
    document.body.appendChild(a); a.click(); a.remove();
    showToast("已下載 JSON 完整備份！");
  }

  function importJsonBackup(file) {
    const reader = new FileReader();
    reader.onload = async (ev) => {
      try {
        const parsed = JSON.parse(ev.target.result);
        const data = parsed.data || parsed;
        if (!Array.isArray(data.trades)) throw new Error("JSON 格式不符");
        state.trades = data.trades;
        state.notes = data.notes || {};
        state.missed = Array.isArray(data.missed) ? data.missed : [];
        state.customBuffs = Array.isArray(data.customBuffs) ? data.customBuffs : [];
        saveLocalState();
        renderAll();
        showToast(`成功匯入 ${state.trades.length} 筆交易！`);
      } catch (err) {
        showToast("匯入失敗：" + err.message, "error");
      }
    };
    reader.readAsText(file, "utf-8");
  }

  // ========================================================================
  // Navigation & Global Binding
  // ========================================================================
  function switchTab(tab) {
    ui.activeTab = tab;
    document.querySelectorAll(".nav-item").forEach((b) => b.classList.toggle("active", b.dataset.tab === tab));
    document.querySelectorAll(".tab-panel").forEach((p) => p.classList.toggle("active", p.id === `panel-${tab}`));
    const meta = {
      daily: ["盤前劇本與快速開單", "先選條件與 TP1/TP2，結束後到「執行中」按結算"],
      open: ["執行中交易 (OPEN)", "長條顯示所有未平倉交易，平倉後點擊「結束平倉」"],
      missed: ["錯失交易機會紀錄", "統計看對沒做到的模擬 R 與原因"],
      analytics: ["雙人儀表板與 AI 復盤", "KPI、1m vs 5s SMT、順逆勢與 AI 診斷報告"],
      database: ["每日歷史與 CSV 匯出", "依日期區塊區隔，顯示當日偏見與順逆勢比例"]
    };
    document.getElementById("topbar-title").textContent = meta[tab][0];
    document.getElementById("topbar-sub").textContent = meta[tab][1];
    document.getElementById("sidebar").classList.remove("open");
    if (tab === "analytics") renderAnalytics();
    if (tab === "database") renderDatabase();
    if (tab === "open") renderOpenTrades();
    if (tab === "missed") renderMissed();
  }

  function renderAll() {
    const hasSample = state.trades.some((t) => t.isSample) || state.missed.some((m) => m.isSample) || Object.values(state.notes).some((n) => n.isSample);
    document.getElementById("sample-banner").style.display = hasSample ? "flex" : "none";
    renderSetupChips();
    renderBuffGroups();
    loadNoteIntoForm();
    renderOpenTrades();
    renderMissed();
    renderAnalytics();
    renderDatabase();
    if (window.lucide) lucide.createIcons();
  }

  function bindEvents() {
    document.querySelectorAll(".nav-item").forEach((b) => b.addEventListener("click", () => switchTab(b.dataset.tab)));
    document.getElementById("btn-mobile-menu").addEventListener("click", () => document.getElementById("sidebar").classList.toggle("open"));

    document.querySelectorAll("#global-trader-switcher .trader-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        ui.globalTrader = btn.dataset.trader;
        document.querySelectorAll("#global-trader-switcher .trader-btn").forEach((b) => b.classList.toggle("active", b.dataset.trader === ui.globalTrader));
        if (ui.globalTrader !== "ALL") {
          ui.noteTrader = ui.globalTrader;
          ui.tradeForm.trader = ui.globalTrader;
          document.querySelectorAll("#note-trader-seg .seg-btn").forEach((b) => b.classList.toggle("active", b.dataset.val === ui.noteTrader));
          document.getElementById("miss-trader").value = ui.globalTrader;
          syncTradeFormSegs();
        }
        renderAll();
      });
    });

    const dateInp = document.getElementById("active-date-input");
    dateInp.value = ui.activeDate;
    dateInp.addEventListener("change", () => {
      ui.activeDate = dateInp.value || getTodayStr();
      loadNoteIntoForm();
    });

    document.querySelectorAll("#note-trader-seg .seg-btn").forEach((b) => b.addEventListener("click", () => {
      ui.noteTrader = b.dataset.val;
      document.querySelectorAll("#note-trader-seg .seg-btn").forEach((x) => x.classList.toggle("active", x.dataset.val === ui.noteTrader));
      loadNoteIntoForm();
    }));
    document.querySelectorAll("#note-bias-seg .seg-btn").forEach((b) => b.addEventListener("click", () => {
      ui.noteBias = b.dataset.val;
      document.querySelectorAll("#note-bias-seg .seg-btn").forEach((x) => x.classList.toggle("active", x.dataset.val === ui.noteBias));
    }));
    document.getElementById("note-chart-url").addEventListener("input", (e) => toggleLinkBtn("note-chart-open", e.target.value));
    document.getElementById("btn-note-template").addEventListener("click", insertNoteTemplate);
    document.getElementById("btn-save-note").addEventListener("click", saveCurrentNote);

    document.querySelectorAll("#trade-trader-seg .seg-btn").forEach((b) => b.addEventListener("click", () => { ui.tradeForm.trader = b.dataset.val; syncTradeFormSegs(); }));
    document.querySelectorAll("#trade-dir-seg .seg-btn").forEach((b) => b.addEventListener("click", () => { ui.tradeForm.direction = b.dataset.val; syncTradeFormSegs(); }));

    const addCustomBuff = () => {
      const inp = document.getElementById("custom-buff-input");
      const val = inp.value.trim();
      if (!val) return;
      if (!getAllBuffItems().includes(val)) {
        state.customBuffs.push(val);
        saveLocalState();
        cloudPut("meta", "settings", { customBuffs: state.customBuffs, updatedAt: Date.now() });
      }
      if (!ui.tradeForm.buffs.includes(val)) ui.tradeForm.buffs.push(val);
      inp.value = "";
      renderBuffGroups();
      showToast(`已新增並勾選：${val}`, "info");
    };
    document.getElementById("btn-add-buff-chip").addEventListener("click", addCustomBuff);
    document.getElementById("custom-buff-input").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); addCustomBuff(); } });

    document.getElementById("trade-form").addEventListener("submit", handleTradeSubmit);
    document.getElementById("btn-reset-trade-form").addEventListener("click", resetTradeForm);

    // Settle Modal (multi-select outcomes + live auto calculator)
    document.querySelectorAll("#settle-outcome-seg .outcome-btn").forEach((b) => b.addEventListener("click", () => {
      const val = b.dataset.val;
      const cur = ui.settleState.outcomes;
      let added = false;
      if (cur.includes(val)) {
        if (cur.length === 1) return showToast("至少需保留一個實際結果", "warn");
        ui.settleState.outcomes = cur.filter((x) => x !== val);
      } else {
        ui.settleState.outcomes = [...cur, val];
        added = true;
      }
      document.querySelectorAll("#settle-outcome-seg .outcome-btn").forEach((x) => x.classList.toggle("active", ui.settleState.outcomes.includes(x.dataset.val)));
      // Smart default for remainder R when selecting SL or BE
      const remRInput = document.getElementById("calc-rem-r");
      if (added && val === "SL" && remRInput.value === "") remRInput.value = "-1";
      else if (added && val === "BE" && !ui.settleState.outcomes.includes("SL") && remRInput.value === "") remRInput.value = "0";
      calcSplitR({ autoFillRem: false, applyToSettleR: true });
    }));
    document.querySelectorAll("#settle-discipline-seg .seg-btn").forEach((b) => b.addEventListener("click", () => {
      ui.settleState.discipline = b.dataset.val;
      document.querySelectorAll("#settle-discipline-seg .seg-btn").forEach((x) => x.classList.toggle("active", x.dataset.val === ui.settleState.discipline));
    }));
    const closeSettle = () => document.getElementById("close-modal").classList.remove("open");
    document.getElementById("btn-close-settle-modal").addEventListener("click", closeSettle);
    document.getElementById("btn-settle-later").addEventListener("click", () => saveSettle(true));
    document.getElementById("btn-settle-confirm").addEventListener("click", () => saveSettle(false));
    document.getElementById("btn-calc-split-r").addEventListener("click", () => calcSplitR({ autoFillRem: false, applyToSettleR: true, toast: true }));

    // Live auto-fill remainder % when editing D1 / TP1 / TP2 %
    ["calc-d1-pct", "calc-tp1-pct", "calc-tp2-pct"].forEach((id) => {
      document.getElementById(id).addEventListener("input", () => calcSplitR({ autoFillRem: true, applyToSettleR: true }));
    });
    // Live recalc when editing remainder % or any R field
    ["calc-rem-pct", "calc-d1-r", "calc-tp1-r", "calc-tp2-r", "calc-rem-r"].forEach((id) => {
      document.getElementById(id).addEventListener("input", () => calcSplitR({ autoFillRem: false, applyToSettleR: true }));
    });
    // Live 1R risk preview on Open Trade form
    ["trade-entry", "trade-sl", "trade-usd-per-pt"].forEach((id) => {
      document.getElementById(id).addEventListener("input", updateTradeRiskPreview);
    });
    document.getElementById("trade-usd-per-pt").value = getLastUsdPerPt();
    updateTradeRiskPreview();

    // Live bidirectional sync in Settle Modal (R <-> points <-> USD <-> U/pt)
    document.getElementById("settle-usd-per-pt").addEventListener("input", () => syncSettleMetrics("unit"));
    document.getElementById("settle-r").addEventListener("input", () => syncSettleMetrics("r"));
    document.getElementById("settle-points").addEventListener("input", () => syncSettleMetrics("points"));
    document.getElementById("settle-usd").addEventListener("input", () => syncSettleMetrics("usd"));

    // Quick percentage presets
    document.querySelectorAll(".split-preset-btn").forEach((btn) => btn.addEventListener("click", () => {
      const p = btn.dataset.preset;
      const setP = (d1, tp1, tp2, rem) => {
        document.getElementById("calc-d1-pct").value = d1;
        document.getElementById("calc-tp1-pct").value = tp1;
        document.getElementById("calc-tp2-pct").value = tp2;
        document.getElementById("calc-rem-pct").value = rem;
      };
      if (p === "100") setP(0, 0, 0, 100);
      else if (p === "50-50") setP(0, 50, 50, 0);
      else if (p === "25-25-50") setP(0, 25, 25, 50);
      else if (p === "d1-20-30-50") setP(20, 30, 0, 50);
      calcSplitR({ autoFillRem: false, applyToSettleR: true });
    }));

    // Missed form
    const renderMissReasons = () => renderChipToggleGroup("miss-reasons-container", CFG.missedReasonTags || [], ui.missReasons, "miss", (v) => {
      ui.missReasons = ui.missReasons.includes(v) ? ui.missReasons.filter((x) => x !== v) : [...ui.missReasons, v];
      renderMissReasons();
    });
    renderMissReasons();
    document.getElementById("missed-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const obj = {
        id: uid("m"), date: ui.activeDate,
        trader: document.getElementById("miss-trader").value,
        direction: document.getElementById("miss-dir").value,
        matchPlan: document.getElementById("miss-match").value,
        entry: document.getElementById("miss-entry").value,
        outcome: document.getElementById("miss-outcome").value,
        simR: parseFloat(document.getElementById("miss-r").value || "0") || 0,
        reasons: [...ui.missReasons],
        url: document.getElementById("miss-url").value.trim(),
        note: document.getElementById("miss-note").value.trim(),
        isSample: false, createdAt: Date.now()
      };
      state.missed.unshift(obj);
      saveLocalState();
      await cloudPut("missed", obj.id, obj);
      ui.missReasons = [];
      renderMissReasons();
      document.getElementById("miss-entry").value = "";
      document.getElementById("miss-r").value = "";
      document.getElementById("miss-url").value = "";
      renderShotPreview("miss-url");
      document.getElementById("miss-note").value = "";
      renderMissed();
      showToast("已記錄錯失機會！");
    });

    // Clear samples
    document.getElementById("btn-clear-samples").addEventListener("click", async () => {
      if (!confirm("確定清除所有 [範例] 演示資料？")) return;
      const tIds = state.trades.filter((t) => t.isSample).map((t) => t.id);
      const mIds = state.missed.filter((m) => m.isSample).map((m) => m.id);
      const nIds = Object.keys(state.notes).filter((k) => state.notes[k].isSample);
      state.trades = state.trades.filter((t) => !t.isSample);
      state.missed = state.missed.filter((m) => !m.isSample);
      nIds.forEach((k) => delete state.notes[k]);
      saveLocalState();
      for (const id of tIds) await cloudDel("trades", id);
      for (const id of mIds) await cloudDel("missed", id);
      for (const id of nIds) await cloudDel("notes", id);
      renderAll();
      showToast("已清除所有範例資料！");
    });

    // Analytics & AI
    document.getElementById("analytics-type-filter").addEventListener("change", renderAnalytics);
    document.getElementById("analytics-role-filter").addEventListener("change", renderAnalytics);
    document.getElementById("btn-ai-diagnose").addEventListener("click", () => {
      document.getElementById("ai-report-box").textContent = buildAiReportText();
      showToast("已產出最新科研診斷報告！");
    });
    document.getElementById("btn-ai-copy").addEventListener("click", () => {
      navigator.clipboard.writeText(document.getElementById("ai-report-box").textContent);
      showToast("已複製報告，可直接貼至 Discord！");
    });
    document.getElementById("btn-ai-ask").addEventListener("click", askGeminiAi);

    // DB & Exports
    document.getElementById("db-search-input").addEventListener("input", renderDatabase);
    document.getElementById("db-type-filter").addEventListener("change", renderDatabase);
    document.getElementById("db-outcome-filter").addEventListener("change", renderDatabase);
    document.getElementById("btn-export-csv").addEventListener("click", exportExcelCsv);
    document.getElementById("btn-sidebar-export-csv").addEventListener("click", exportExcelCsv);
    document.getElementById("btn-export-json").addEventListener("click", exportJsonBackup);
    document.getElementById("btn-trigger-import-json").addEventListener("click", () => document.getElementById("import-json-file").click());
    document.getElementById("import-json-file").addEventListener("change", (e) => {
      if (e.target.files[0]) importJsonBackup(e.target.files[0]);
      e.target.value = "";
    });

    // Shared Image Upload Buttons + Lightbox
    document.querySelectorAll("[data-upload-target]").forEach((btn) => {
      btn.addEventListener("click", () => {
        pendingUploadInputId = btn.dataset.uploadTarget;
        document.getElementById("shared-image-input").click();
      });
    });
    document.getElementById("shared-image-input").addEventListener("change", async (e) => {
      const file = e.target.files[0];
      if (!file || !pendingUploadInputId) return;
      try {
        const dataUrl = await compressImageToDataUrl(file, 1100, 0.72);
        const inp = document.getElementById(pendingUploadInputId);
        inp.value = dataUrl;
        renderShotPreview(pendingUploadInputId);
        if (pendingUploadInputId === "note-chart-url") toggleLinkBtn("note-chart-open", "");
        showToast("截圖已壓縮並附加完成！");
      } catch (err) {
        showToast("圖片處理失敗：" + err.message, "error");
      }
      e.target.value = "";
    });
    Object.keys(PREVIEW_MAP).forEach((id) => {
      const el = document.getElementById(id);
      if (el) {
        el.addEventListener("input", () => renderShotPreview(id));
        el.addEventListener("paste", async (e) => {
          const items = e.clipboardData?.items || [];
          const imgItem = Array.from(items).find((it) => it.type && it.type.startsWith("image/"));
          if (!imgItem) return;
          e.preventDefault();
          const file = imgItem.getAsFile();
          if (!file) return;
          try {
            const dataUrl = await compressImageToDataUrl(file, 1100, 0.72);
            el.value = dataUrl;
            renderShotPreview(id);
            if (id === "note-chart-url") toggleLinkBtn("note-chart-open", "");
            showToast("已直接貼上並壓縮截圖！");
          } catch (err) {
            showToast("貼上圖片失敗：" + err.message, "error");
          }
        });
      }
    });
    // Global paste convenience: if Settle Modal is open and user presses Ctrl+V with an image anywhere in it
    document.addEventListener("paste", async (e) => {
      if (PREVIEW_MAP[document.activeElement?.id]) return;
      const items = e.clipboardData?.items || [];
      const imgItem = Array.from(items).find((it) => it.type && it.type.startsWith("image/"));
      if (!imgItem) return;
      let targetId = null;
      if (document.getElementById("close-modal")?.classList.contains("open")) {
        targetId = "settle-screenshot";
      } else if (ui.activeTab === "missed") {
        targetId = "miss-url";
      } else if (ui.activeTab === "daily") {
        targetId = "trade-screenshot";
      }
      if (!targetId) return;
      e.preventDefault();
      const file = imgItem.getAsFile();
      if (!file) return;
      try {
        const dataUrl = await compressImageToDataUrl(file, 1100, 0.72);
        document.getElementById(targetId).value = dataUrl;
        renderShotPreview(targetId);
        showToast("已貼上截圖！");
      } catch (err) {
        showToast("貼上圖片失敗：" + err.message, "error");
      }
    });
    const lbModal = document.getElementById("lightbox-modal");
    document.getElementById("btn-close-lightbox").addEventListener("click", () => lbModal.classList.remove("open"));
    lbModal.addEventListener("click", (e) => { if (e.target === lbModal) lbModal.classList.remove("open"); });

    // Settings Modal
    const cModal = document.getElementById("cloud-modal");
    document.getElementById("btn-open-cloud-modal").addEventListener("click", () => {
      const cur = getEffectiveFbConfig() || {};
      document.getElementById("ai-gemini-key").value = localStorage.getItem(GEMINI_KEY_STORAGE) || "";
      document.getElementById("fb-projectId").value = cur.projectId || "";
      document.getElementById("fb-apiKey").value = cur.apiKey || "";
      document.getElementById("fb-authDomain").value = cur.authDomain || "";
      document.getElementById("fb-collection").value = cur.collectionName || CFG.collectionName || "ict_orb_journal_hub";
      cModal.classList.add("open");
    });
    const closeCloud = () => cModal.classList.remove("open");
    document.getElementById("btn-close-cloud-modal").addEventListener("click", closeCloud);
    document.getElementById("btn-cancel-cloud-modal").addEventListener("click", closeCloud);
    document.getElementById("btn-push-local-cloud").addEventListener("click", pushAllLocalToCloud);
    document.getElementById("btn-save-settings").addEventListener("click", () => {
      const gKey = document.getElementById("ai-gemini-key").value.trim();
      if (gKey) localStorage.setItem(GEMINI_KEY_STORAGE, gKey);
      else localStorage.removeItem(GEMINI_KEY_STORAGE);

      const pid = document.getElementById("fb-projectId").value.trim();
      const akey = document.getElementById("fb-apiKey").value.trim();
      if (pid && akey) {
        localStorage.setItem(FB_OVERRIDE_KEY, JSON.stringify({
          projectId: pid, apiKey: akey,
          authDomain: document.getElementById("fb-authDomain").value.trim() || `${pid}.firebaseapp.com`,
          collectionName: document.getElementById("fb-collection").value.trim() || "ict_orb_journal_hub"
        }));
      }
      initFirebase();
      closeCloud();
      showToast("設定已儲存！");
    });
  }

  document.addEventListener("DOMContentLoaded", () => {
    loadLocalState();
    populateSelects();
    bindEvents();
    syncTradeFormSegs();
    renderAll();
    initFirebase();
  });
})();
