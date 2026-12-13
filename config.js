/**
 * ICT & ORB 雙人交易科研與復盤日誌系統 V2.0 — 設定檔
 * ---------------------------------------------------------
 * 已保留 ict-study-record Firebase 即時雲端同步金鑰。
 * 交易員名稱已更新為「享逸」與「緯德」。
 */
window.HUB_CONFIG = {
  traders: ["享逸", "緯德"],

  // Firebase Firestore 免費專案設定（ict-study-record）
  firebase: {
    apiKey: "AIzaSyDCILzK5s5hqVG9D8BUfZKpNbuOdsTCsNo",
    authDomain: "ict-study-record.firebaseapp.com",
    projectId: "ict-study-record",
    storageBucket: "ict-study-record.firebasestorage.app",
    messagingSenderId: "464288975375",
    appId: "1:464288975375:web:359905c2cb1bbbc2a2b17a"
  },

  collectionName: "ict_orb_journal_hub",

  // 盤前今日偏見選項（單選）
  biasOptions: ["看多", "看空", "區間震盪 / 觀望"],

  // 盤前偏見依據要素（多選）
  biasEvidenceTags: [
    "1H/4H 結構延續",
    "已掃 BSL / PDH",
    "已掃 SSL / PDL",
    "進入 1H UOB / OB",
    "進入 FVG / BPR",
    "大週期 SMT",
    "ORG / NWOG 磁鐵",
    "波段折溢價對齊",
    "重大新聞避險"
  ],

  // 市場環境標籤（多選）
  marketEnvTags: [
    "正常交易日",
    "FOMC/CPI 重大數據日",
    "倫敦極點日",
    "單邊擴張盤",
    "區間震盪盤",
    "多空交界爆量互洗盤"
  ],

  // 交易時段
  sessions: [
    "亞盤/歐盤",
    "美盤開盤 (22:30-22:45)",
    "紐約銀彈 (22:45-00:30)",
    "美股午盤後"
  ],

  // 交易類型
  tradeTypes: [
    "實盤 (Vest/Topstep)",
    "Replay 盲測"
  ],

  // 交易定位
  tradeRoles: ["格局", "Scalp 剝頭皮"],

  // TP 參考依據
  tpBasisOptions: [
    "Stdv -2~-2.5",
    "Stdv -3.5~-4",
    "對側 1H FVG/UOB",
    "固定 1:2 剝頭皮",
    "低垂的奶子 (EQH/EQL)",
    "其他 / 盤中手動出場"
  ],

  // 1) 主要 Setup（可複選，已移除「順勢剝頭皮」，請於上方「交易定位」選擇）
  setupOptions: [
    "師大第一腿 (1m 1 clean)",
    "極點反轉 / PO3",
    "1H UOB / 獨角獸 (Unicorn)",
    "5m / 15m 嵌套 UOB",
    "15Min ORB 突破/回踩",
    "15Min ORB 假突破 (Judas)",
    "UOB 支阻轉換 (Breaker)"
  ],

  // 2) 額外共振 / Buff 條件（分組多選，且已將 1m SMT 與 5s SMT 拆開！）
  buffGroups: [
    {
      label: "🔑 觸發訊號 & 均線",
      items: [
        "1m SMT",
        "5s SMT",
        "爆量 Pin + ABR (吸收)",
        "量價 CISD",
        "爆量 K 假突破",
        "PB / 推進塊",
        "Vegas 通道共振",
        "底褲均線共振"
      ]
    },
    {
      label: "📍 關鍵位置 & 缺口",
      items: [
        "BPR 平衡價格區間",
        "IFVG 反轉缺口",
        "OTE (0.618-0.786)",
        "Rejection Block (RB)",
        "CE (50% 中心位尊重)",
        "折溢價區間 (0.5 上空下多)",
        "高低阻力 (LRLR 低阻力)"
      ]
    },
    {
      label: "💧 流動性 & 時間錨點",
      items: [
        "Session High/Low 掃蕩",
        "PDH/PDL/PWH/PWL 掃蕩",
        "低垂的奶子 (EQH/EQL)",
        "IDM 誘餌排雷",
        "9:30 Open / NMO",
        "ORG 四等分位",
        "NWOG / NDOG",
        "月光位 / Stdv (-2~-2.5)",
        "MMBM / MMSM"
      ]
    }
  ],

  // 結束後：有無移動預設點位（多選）
  movePointTags: [
    "未移動（照原計畫）",
    "推保本 (BE)",
    "移動止損 (Trail SL)",
    "提前平倉 / 手動出場",
    "分批止盈 (TP1/TP2)",
    "臨時修改 TP"
  ],

  // 盤後執行紀律違規細項（選填，多選）
  violationTags: [
    "追單 / 靈感單",
    "逆訂單流",
    "未等待確認",
    "過早推 BE",
    "恐懼提前止盈",
    "貪婪修改 TP",
    "擴大止損 / 扛單",
    "未掛 SL",
    "連損未停手 / 報復單",
    "受對方 Bias 影響",
    "疲勞 / 上課分心"
  ],

  // 錯失交易機會：未進場原因（多選）
  missedReasonTags: [
    "恐懼止損",
    "等待過多確認",
    "反應速度不足",
    "沒注意到關鍵位置",
    "受對方 Bias 影響",
    "前一單虧損影響",
    "下單平台延遲 / 滑點",
    "止損過大而放棄",
    "沒有回踩進場位",
    "正確遵守規則而放棄"
  ]
};
