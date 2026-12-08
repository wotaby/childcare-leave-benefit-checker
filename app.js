/* BL-068 育休給付・出生後休業支援・時短就業給付 手取り＆トラップ防衛チェッカー (vanilla JS) */
'use strict';

var STORAGE_KEY = 'childcare_leave_benefit_v1';
var R = { // 令和8年8月1日改定基準（参考目安）
  dailyMax: 16540, dailyMin: 3203,
  monthMax: 496200, monthMin: 96090,
  cap28_67: 310290, cap67: 332454, cap50: 248100, capSupport28: 60205,
  shortLimit: 484121, shortMinPay: 2562
};

function num(v) { var n = Number(v); return (isFinite(n) && n > 0) ? n : 0; }
function yen(n) { return Math.round(n).toLocaleString('ja-JP') + '円'; }

function defaultState() {
  return {
    salary: 300000, takeRate: 80, bonus: 600000, bonusRate: 15,
    days: 28, spouse: 'ok', workWage: 0,
    months: 12, bonusMode: 'long',
    shortSalary: 240000, shortTakeRate: 80
  };
}

/* 育児時短就業給付金 (式は設計書4.3) */
function shortBenefit(M0, W) {
  var b;
  if (W <= 0 || W >= M0 || W >= R.shortLimit) return { amount: 0, reason: W >= M0 && W > 0 ? 'full' : (W >= R.shortLimit ? 'limit' : 'none') };
  if (W * 10 <= M0 * 9) { b = Math.floor(W / 10); } // 90%以下: 10%
  else { b = Math.floor(9 * (M0 - W) / 10); } // 90%超: 調整率 (= 0.9*(M0-W))
  var reason = (W * 10 <= M0 * 9) ? 'normal' : 'adjust';
  if (W + b > R.shortLimit) { b = R.shortLimit - W; reason = 'capped'; }
  if (b <= R.shortMinPay) return { amount: 0, reason: 'floor' };
  return { amount: b, reason: reason };
}

function calc(s) {
  var M = num(s.salary);
  var take = num(s.takeRate) / 100;
  var rawDaily = Math.floor(M / 30);
  var daily = Math.min(Math.max(rawDaily, M > 0 ? R.dailyMin : 0), R.dailyMax);
  var capped = rawDaily > R.dailyMax;
  var Mcap = daily * 30;
  var out = { daily: daily, capped: capped, alerts: [] };

  /* Phase 1: 最初の28日間 */
  var d = Math.min(Math.floor(num(s.days)), 28);
  var spouseOk = (s.spouse === 'ok' || s.spouse === 'exception');
  var eligible = d >= 14 && spouseOk;
  var base = daily * d;
  var b67 = Math.floor(base * 0.67);
  var sup = eligible ? Math.floor(base * 0.13) : 0;
  var W = num(s.workWage);
  var ratio = base > 0 ? W / base : 0;
  var workLevel = 'none';
  if (base > 0 && W > 0) {
    if (ratio >= 0.8) { b67 = 0; sup = 0; workLevel = 'zero'; }
    else if (ratio > 0.13) {
      var allowed = Math.max(0, Math.floor(0.8 * base - W));
      var total = Math.min(allowed, b67 + sup);
      var nb = Math.min(b67, total);
      sup = total - nb; b67 = nb; workLevel = 'reduced';
    }
  }
  var normalTake = (M / 30) * d * take;
  var p1Total = b67 + sup;
  out.phase1 = {
    days: d, base67: b67, support: sup, total: p1Total, eligibleSupport: eligible, workLevel: workLevel,
    takeRatio: normalTake > 0 ? (p1Total + W * take) / normalTake : 0,
    capCut: capped
  };

  /* Phase 2: 〜180日目 / 181日目〜 */
  var m67 = Math.floor(Mcap * 0.67);
  var m50 = Math.floor(Mcap * 0.5);
  var D = Math.floor(num(s.months)) * 30;
  var cum = 0;
  if (D > 0) {
    var rest67 = Math.max(0, Math.min(D, 180) - d);
    cum = p1Total + Math.floor(daily * 0.67 * rest67) + Math.floor(daily * 0.5 * Math.max(0, D - 180));
  }
  out.phase2 = { monthly67: m67, monthly50: m50, cumulative: cum, months: Math.floor(num(s.months)),
    over180: D > 180, ratio67: take > 0 && M > 0 ? m67 / (M * take) : 0, ratio50: take > 0 && M > 0 ? m50 / (M * take) : 0 };

  /* Phase 3: 時短復帰 vs フルタイム */
  var M0 = Mcap;
  var SW = num(s.shortSalary);
  var sb = shortBenefit(M0, SW);
  var stake = num(s.shortTakeRate) / 100;
  var shortTake = SW * stake + sb.amount;
  var fullTake = M * take;
  out.phase3 = { M0: M0, shortWage: SW, benefit: sb.amount, reason: sb.reason, shortTake: shortTake,
    fullTake: fullTake, maintain: fullTake > 0 ? shortTake / fullTake : 0 };

  /* 賞与社保免除 */
  var bonusSocial = Math.floor(num(s.bonus) * num(s.bonusRate) / 100);
  var exempt = s.bonusMode === 'long';
  out.bonus = { socialAmount: bonusSocial, exempt: exempt, loss: s.bonusMode === 'short' ? bonusSocial : 0,
    saved: exempt ? bonusSocial : 0, mode: s.bonusMode };

  /* アラート */
  var a = out.alerts;
  if (!eligible) {
    if (d < 14) a.push({ id: 'support14', level: 'red', text: '本人の取得が14日未満のため、出生後休業支援給付金（+13%）は不支給です。' });
    else a.push({ id: 'support14', level: 'red', text: '配偶者の育休取得が14日未満（例外該当なし）のため、出生後休業支援給付金（+13%）は不支給です。' });
  }
  if (capped) a.push({ id: 'cap', level: 'orange', text: '賃金月額上限' + yen(R.monthMax) + 'によりカットされます。28日間でも手取り10割には届きません（上限）。' });
  if (workLevel === 'reduced') a.push({ id: 'work13', level: 'red', text: '休業中の就労賃金が13%を超えたため、給付が減額されました（賃金＋給付が80%に調整）。' });
  if (workLevel === 'zero') a.push({ id: 'work80', level: 'red', text: '休業中の就労賃金が80%以上のため、育児休業給付・出生後休業支援給付はいずれも不支給（0円）です。' });
  if (s.bonusMode === 'short') a.push({ id: 'bonus', level: 'red', text: '賞与月の末日を含む「連続1か月超」の育休ではないため、賞与の社会保険料免除の対象外です。追加負担見込 ' + yen(out.bonus.loss) + '。' });
  if (SW > 0 || M > 0) {
    if (sb.reason === 'floor') a.push({ id: 'short', level: 'orange', text: '時短就業給付の算定額が最低限度額' + yen(R.shortMinPay) + '以下のため不支給（0円）です。' });
    else if (sb.reason === 'full' || sb.reason === 'limit') a.push({ id: 'short', level: 'orange', text: '時短中の賃金が開始時賃金月額以上、または支給限度額' + yen(R.shortLimit) + '以上のため時短就業給付は不支給です。' });
    else if (sb.reason === 'adjust') a.push({ id: 'short', level: 'orange', text: '時短中の賃金が開始時賃金月額の90%超のため、支給率が調整（低下）されています。' });
    else if (sb.reason === 'capped') a.push({ id: 'short', level: 'orange', text: '賃金＋給付が支給限度額' + yen(R.shortLimit) + 'を超えるため、給付が減額されています。' });
  }
  if (out.phase2.over180) a.push({ id: 'd181', level: 'orange', text: '育休開始181日目以降は給付率が67%→50%（月額上限' + yen(R.cap50) + '）に下がります。復帰後3か月の「育児休業等終了時改定」の申請漏れにも注意してください。' });
  a.push({ id: 'tax', level: 'blue', text: '育休中の給付は非課税のため、ふるさと納税・iDeCo・住宅ローン控除などの控除枠が減る点に注意してください。' });
  return out;
}

function checklistText(s, r) {
  return [
    '【育休・出生後休業支援・時短就業給付 申請・手続き防衛チェックリスト】',
    '□ 配偶者の14日以上育休の証明書類（または専業主婦(夫)・自営業・ひとり親等の例外申立書類）を準備した',
    '□ 休業中に就労する場合、賃金が休業開始時賃金の13%/80%を超えないか確認した',
    '□ 賞与月の末日を含む「連続1か月超」の育休になっているか、カレンダーで確認した（想定賞与社保 ' + yen(r.bonus.socialAmount) + '）',
    '□ 復帰後3か月の「育児休業等終了時改定」を会社に申請した',
    '□ 年金の「養育期間標準報酬月額特例」の申出を会社経由で行った',
    '□ 時短勤務の賃金が開始時賃金月額の90%超／最低限度額2,562円以下になっていないか確認した',
    '※参考目安（2026年12月時点・令和8年8月改定基準）。最終確認はハローワーク・勤務先・年金事務所で行ってください。'
  ].join('\n');
}

/* ---------- UI ---------- */
var state = null;
function el(id) { return document.getElementById(id); }
function loadState() {
  try { var raw = window.localStorage.getItem(STORAGE_KEY); if (raw) { var o = JSON.parse(raw); return Object.assign(defaultState(), o); } } catch (e) { /* ignore */ }
  return defaultState();
}
function saveState() { try { window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (e) { /* ignore */ } }
var NUM_FIELDS = ['salary', 'takeRate', 'bonus', 'bonusRate', 'days', 'workWage', 'months', 'shortSalary', 'shortTakeRate'];
var SEL_FIELDS = ['spouse', 'bonusMode'];
function pct(x) { return (x * 100).toFixed(1) + '%'; }

function renderResult() {
  var r = calc(state);
  var p1 = r.phase1, p2 = r.phase2, p3 = r.phase3;
  el('p1').innerHTML = '育児休業給付(67%): <b>' + yen(p1.base67) + '</b><br>出生後休業支援(13%): <b>' + yen(p1.support) + '</b><br>合計: <b>' + yen(p1.total) + '</b><br>通常手取り比: <b>' + pct(p1.takeRatio) + '</b>' + (p1.capCut ? ' <span class="tag">上限カット</span>' : '');
  el('p2').innerHTML = '〜180日目 月額(67%): <b>' + yen(p2.monthly67) + '</b>（通常手取り比 ' + pct(p2.ratio67) + '）<br>181日目〜 月額(50%): <b>' + yen(p2.monthly50) + '</b>（' + pct(p2.ratio50) + '）<br>' + p2.months + 'か月の累計給付目安: <b>' + yen(p2.cumulative) + '</b>';
  el('p3').innerHTML = '時短中賃金: ' + yen(p3.shortWage) + ' ＋ 時短就業給付: <b>' + yen(p3.benefit) + '</b>（非課税）<br>時短 実質手取り月額: <b>' + yen(p3.shortTake) + '</b><br>フルタイム手取り月額: <b>' + yen(p3.fullTake) + '</b><br>手取り維持率: <b>' + pct(p3.maintain) + '</b>';
  el('bonusOut').innerHTML = '想定賞与の社会保険料: ' + yen(r.bonus.socialAmount) + '<br>' + (r.bonus.exempt ? '免除見込（節約額 <b>' + yen(r.bonus.saved) + '</b>）' : (r.bonus.mode === 'short' ? '免除対象外（追加負担 <b>' + yen(r.bonus.loss) + '</b>）' : '賞与月と重ならないため対象外'));
  var al = el('alerts'); al.innerHTML = '';
  r.alerts.forEach(function (x) { var d = document.createElement('div'); d.className = 'alert ' + x.level; d.setAttribute('data-alert', x.id); d.textContent = x.text; al.appendChild(d); });
  el('checklist').value = checklistText(state, r);
}

function render() {
  NUM_FIELDS.forEach(function (k) { el(k).value = state[k]; });
  SEL_FIELDS.forEach(function (k) { el(k).value = state[k]; });
  renderResult();
}

function init() {
  state = loadState();
  NUM_FIELDS.forEach(function (k) { el(k).addEventListener('input', function () { state[k] = num(el(k).value); saveState(); renderResult(); }); });
  SEL_FIELDS.forEach(function (k) { el(k).addEventListener('change', function () { state[k] = el(k).value; saveState(); renderResult(); }); });
  el('reset').addEventListener('click', function () { try { window.localStorage.removeItem(STORAGE_KEY); } catch (e) { /* ignore */ } state = defaultState(); render(); });
  el('copy').addEventListener('click', function () {
    var t = el('checklist'); t.select();
    try { if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(t.value); else document.execCommand('copy'); el('copyMsg').textContent = 'コピーしました'; }
    catch (e) { el('copyMsg').textContent = '選択状態です。手動でコピーしてください'; }
  });
  render();
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { calc: calc, shortBenefit: shortBenefit, defaultState: defaultState, STORAGE_KEY: STORAGE_KEY, R: R };
}
if (typeof document !== 'undefined') { document.addEventListener('DOMContentLoaded', init); }
