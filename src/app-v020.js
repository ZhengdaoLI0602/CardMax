import { parseRows } from './ledger.js';
import { evaluate } from './rewards.js';

const $ = selector => document.querySelector(selector);
const state = {
  region:'CN', monthKey:'', transactions:[], evaluated:[], lastResult:null,
  tableSort:{key:'date',direction:'asc'}
};
const textCollator = new Intl.Collator(['zh-Hans','en'],{numeric:true,sensitivity:'base'});
const key = 'cardmax:settings:v2';
const money = n => n == null ? '—' : (n < 0 ? '−' : '') + 'HK$' +
  Math.abs(n).toLocaleString('en-HK',{minimumFractionDigits:2,maximumFractionDigits:2});
const pct = n => +(100*n).toFixed(2) + '%';
const sum = (list,field) => list.reduce((s,t) => s + (t[field] || 0),0);

function element(tag, text, css) {
  const el = document.createElement(tag);
  if (css) el.className = css;
  if (text != null) el.textContent = text;
  return el;
}

function notices(current) {
  const month = state.monthKey;
  const o = state.options;
  const warnings = [];
  const first = state.transactions[0]?.month;
  const has = id => current.some(t => t.card.id === id);
  const q4 = month >= '2026-10' && month <= '2026-12';
  if (q4 && has('bochk_go')) {
    if (!o.goQ4 || o.goQ4 > month) warnings.push('Go 第四季手机活动未确认生效，按常规规则估算。');
    else if (first > o.goQ4 && !o.goOpening) warnings.push('Go 季度记录可能不完整，本次未计文件外的已用额度。');
  }
  if (has('aeon_purple')) {
    if (month >= '2026-11' && month <= '2026-12' && (!o.aeonTravel || o.aeonTravel > month))
      warnings.push('AEON 11–12 月跨境活动需独立登记，当前未计。');
    if (month >= '2026-09' && month <= '2027-02' && (!o.aeonLocal || o.aeonLocal > month))
      warnings.push('AEON 本地新一期登记未确认，当前未计额外奖励。');
  }
  if (has('hsbc_pulse') && first > '2026-07' && month <= '2026-12' && !o.pulseOpening)
    warnings.push('Pulse 半年进度未包含文件外的签账。');
  if (has('hsbc_pulse') && month.startsWith('2027') && (!o.pulse2027 || o.pulse2027.slice(0,7) > month)) warnings.push('2027 Pulse 登记未确认，未计额外手机支付回赠。');
  if (o.guruTier && !o.guruFrom) warnings.push('Travel Guru 缺少本级生效日，未计回赠。');
  if (o.guruTier && o.guruFrom && first > o.guruFrom.slice(0,7) && month <= '2026-12')
    warnings.push('Travel Guru 只核算导入记录和期初值。GO 滚动达标需要完整的相关月份。');
  if (month >= '2027-01') warnings.push('已截止的 2026 年推广不自动延续。未公布的新一期回赠不计。');
  const unpriced = state.transactions.filter(t => t.month <= month && t.amountHKD == null).length;
  if (unpriced) warnings.push(unpriced + ' 笔外币缺港币等值，未计入金额和共用额度。');
  if (current.some(t => t.approximate)) warnings.push('未提供港币等值的人民币按 1:1 估算，实际回赠以银行为准。');
  $('#notices').hidden = !warnings.length;
  $('#notices').replaceChildren(...warnings.map(msg => element('div',msg)));
}

function progress({title,used,cap,unit,note,period}) {
  const format = value => unit === '¥' ? unit + value.toFixed(2) : money(value);
  const article = element('article',null,'reward-card');
  const header = element('header');
  header.append(element('div',title,'reward-title'),element('div',format(used) + ' / ' + format(cap),'reward-rate'));
  const bar = element('div',null,'progress');
  const fill = element('span');
  fill.style.width = Math.min(100,100 * used / cap) + '%';
  bar.append(fill);
  article.append(header,bar,element('div',[note,'余额 ' + format(Math.max(0,cap-used))].filter(Boolean).join(' · '),'reward-meta'));
  return article;
}

function renderSummary(result) {
  const panel = $('#summaryPanel');
  const current = state.evaluated;
  const month = state.monthKey;
  const list = current.filter(t => t.region === state.region);
  const totals = result.totals.get(month);
  const o = result.options;
  const r = state.rules.cards;
  const title = element('h2',month + ' · ' + ({CN:'内地',HK:'香港',OVERSEAS:'海外'})[state.region] + '回赠估算');
  const cards = element('div',null,'reward-list');
  panel.classList.remove('empty-state');
  panel.replaceChildren(title,cards);
  if (!list.length) cards.append(element('div','本月该地区无匹配流水。','muted'));
  for (const id of new Set(list.map(t => t.card.id))) {
    const rows = list.filter(t => t.card.id === id);
    const card = element('article',null,'reward-card');
    const header = element('header');
    const priced = rows.filter(t => t.rewardHKD != null);
    const miles = sum(rows,'miles');
    const gross = sum(priced,'grossHKD');
    const fees = sum(priced,'feeHKD');
    const net = sum(priced,'rewardHKD');
    const value = !priced.length ? '—' : miles ? Math.floor(miles) + ' 里' : money(net);
    header.append(element('div',rows[0].card.name,'reward-title'),element('div',value,'reward-rate'));
    const stats = element('div',null,'reward-stats');
    const items = [['已估算笔数',priced.length + ' / ' + rows.length],['消费等值',money(sum(priced,'amountHKD'))],
      ['奖励等值',money(gross)],['净手续费',money(fees)]];
    for (const [label,n] of items) {
      const cell = element('div',null,'reward-stat');
      cell.append(element('span',label),element('strong',n));
      stats.append(cell);
    }
    card.append(header,stats);
    cards.append(card);
  }

  const shared = element('div',null,'reward-list');
  panel.append(element('h3','跨地区额度与门槛'),shared);
  if (totals && month >= r.hsbc_pulse.dining.start.slice(0,7) && month <= r.hsbc_pulse.dining.end.slice(0,7) &&
      current.some(t => t.card.id.startsWith('hsbc_') && t.mainland)) {
    const target = r.hsbc_pulse.dining.thresholdHKD;
    shared.append(progress({title:'汇丰内地签账 · 餐饮门槛',used:totals.mainland,cap:target,
      note:!o.diningFrom || month < o.diningFrom.slice(0,7) ? '未登记' : totals.mainland >= target ? '已达标' : '未达标'}));
  }
  if (o.guruTier && month <= r.hsbc_pulse.travelGuru.end.slice(0,7) && o.guruFrom && month >= o.guruFrom.slice(0,7)) {
    const tier = r.hsbc_pulse.travelGuru[o.guruTier];
    if (tier?.thresholdHKD && result.guru.firstMonth === Infinity)
      shared.append(progress({title:'Travel Guru GO · 最近达标窗口',used:result.guru.rolling,cap:tier.thresholdHKD,
        note:'按导入文件中最后一笔合资格交易所在月计算'}));
  }
  for (const pool of result.pools.get(month)?.values() || []) shared.append(progress(pool));
  if (!shared.children.length) shared.append(element('div','本月没有匹配到已生效的奖励额度。','muted'));
}

function sortValue(tx, key) {
  switch (key) {
    case 'date': return Date.parse(tx.day) + tx.time * 1000;
    case 'card': return tx.card?.name ?? '';
    case 'ledger': return tx.ledger;
    case 'merchant': return tx.merchant;
    case 'region': return tx.region;
    case 'amount': return tx.amount;
    case 'rule': return tx.label;
    case 'reward': return tx.rewardHKD;
    default: return '';
  }
}

function sortEvaluated(evaluated) {
  const { key, direction } = state.tableSort;
  const multiplier = direction === 'asc' ? 1 : -1;
  return [...evaluated].sort((a, b) => {
    const av = sortValue(a, key);
    const bv = sortValue(b, key);
    const aNull = av == null || Number.isNaN(av);
    const bNull = bv == null || Number.isNaN(bv);
    if (aNull && bNull) return a.sourceIndex - b.sourceIndex;
    if (aNull) return 1;
    if (bNull) return -1;
    if (typeof av === 'number' && typeof bv === 'number') {
      const diff = av - bv;
      return diff === 0 ? a.sourceIndex - b.sourceIndex : diff * multiplier;
    }
    const diff = textCollator.compare(String(av), String(bv));
    return diff === 0 ? a.sourceIndex - b.sourceIndex : diff * multiplier;
  });
}

function updateSortHeaders() {
  document.querySelectorAll('th[data-sort-key]').forEach(th => {
    const indicator = th.querySelector('.sort-indicator');
    const active = th.dataset.sortKey === state.tableSort.key;
    th.classList.toggle('sort-active', active);
    if (indicator) indicator.textContent = active ? (state.tableSort.direction === 'asc' ? '▲' : '▼') : '↕';
    th.setAttribute('aria-sort', active ? (state.tableSort.direction === 'asc' ? 'ascending' : 'descending') : 'none');
  });
}

function renderTransactions(evaluated) {
  const body = $('#transactionTableBody');
  body.replaceChildren();
  if (!evaluated.length) {
    const cell = body.insertRow().insertCell();
    cell.colSpan = 8;
    cell.textContent = '没有符合条件的信用卡消费。';
  }
  for (const tx of sortEvaluated(evaluated)) {
    const row = body.insertRow();
    let reward = money(tx.rewardHKD);
    if (tx.miles != null) reward = tx.miles.toFixed(1) + ' 里' + (tx.feeHKD ? ' / ' + reward : '');
    for (const val of [tx.day.slice(5),tx.card.name,tx.ledger,tx.merchant,tx.region,
        tx.currency + ' ' + tx.amount.toFixed(2),tx.label,reward]) row.insertCell().textContent = val;
    if (tx.originalMerchant !== tx.merchant) row.cells[3].append(element('div',tx.originalMerchant || '—','muted'));
    if (tx.netRate != null) row.cells[6].append(element('div','净 ' + pct(tx.netRate),'muted'));
  }
  updateSortHeaders();
}

function showMonth() {
  state.monthKey = $('#month').value;
  state.evaluated = state.lastResult.evaluated.filter(t => t.month === state.monthKey);
  $('#transactionCount').textContent = state.evaluated.length + ' 笔';
  notices(state.evaluated);
  renderTransactions(state.evaluated);
  renderSummary(state.lastResult);
}

function recalculate() {
  state.lastResult = evaluate(state.transactions,state.rules,state.options);
  showMonth();
}

async function handleWorkbook(file) {
  if (!window.XLSX) throw new Error('无法加载表格解析组件，请联网后重新打开页面。');
  const workbook = XLSX.read(await file.arrayBuffer(),{type:'array',cellDates:true,dense:true});
  const rows = XLSX.utils.sheet_to_json(workbook.Sheets[workbook.SheetNames[0]],{defval:''});
  const parsed = parseRows(rows,state);
  if (!parsed.length) throw new Error('未找到匹配的信用卡支出，请检查账户名和账本。');
  state.transactions = parsed;
  const months = [...new Set(parsed.map(t => t.month))].reverse();
  $('#month').replaceChildren(...months.map(m => new Option(m,m)));
  $('#month').disabled = false;
  $('#dataUpdated').textContent = file.name + ' · ' + months.length + ' 个月';
  $('#filterNote').textContent = '已纳入 ' + state.rules.profile.ledgers.join(' + ') + '，流水含所选月全部地区';
  recalculate();
}

function configure() {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(key) || '{}'); } catch {}
  const form = $('#options');
  state.options = {...state.rules.profile.settings,...saved};
  $('#mmOptions').hidden = !Object.values(state.cards).some(c => c.id === 'mmpower' && c.enabled);
  for (const [name,value] of Object.entries(state.options)) {
    const field = form.elements.namedItem(name);
    if (!field) continue;
    if (field.type === 'checkbox') field.checked = !!value;
    else field.value = value;
  }
  form.addEventListener('input',() => { $('#saved').textContent = '尚未保存'; });
  form.addEventListener('submit',event => {
    event.preventDefault();
    const next = {};
    for (const name of Object.keys(state.rules.profile.settings)) {
      const el = form.elements.namedItem(name);
      next[name] = el.type === 'checkbox' ? el.checked : el.type === 'number' ? Number(el.value) : el.value;
    }
    if (next.guruTier && (!next.guruFrom || (next.guruUntil && next.guruUntil < next.guruFrom))) {
      $('#saved').textContent = '请核对会籍起止日期';
      return;
    }
    state.options = next;
    try {
      localStorage.setItem(key,JSON.stringify(next));
      $('#saved').textContent = '已保存' + (state.lastResult ? '并重算' : '');
    } catch { $('#saved').textContent = '仅本次生效，浏览器未允许本机保存'; }
    if (state.lastResult) recalculate();
  });
  $('#month').addEventListener('change',showMonth);
}

function wireUI() {
  $('#syncButton').addEventListener('click', () => $('#fileInput').click());
  $('#fileInput').addEventListener('change', async (event) => {
    const [file] = event.target.files;
    if (!file) return;
    try {
      $('#syncButton').textContent = '读取中…';
      $('#syncButton').disabled = true;
      await handleWorkbook(file);
    } catch (error) {
      console.error(error);
      alert(`无法读取 iCost XLSX：${error.message}`);
    } finally {
      $('#syncButton').textContent = '同步 iCost';
      $('#syncButton').disabled = false;
      event.target.value = '';
    }
  });

  document.querySelectorAll('.region-tab').forEach(button => {
    button.addEventListener('click', () => {
      document.querySelectorAll('.region-tab').forEach(b => b.classList.remove('active'));
      button.classList.add('active');
      state.region = button.dataset.region;
      if (state.lastResult) renderSummary(state.lastResult);
    });
  });

  document.querySelectorAll('th[data-sort-key]').forEach(th => {
    th.addEventListener('click', () => {
      const key = th.dataset.sortKey;
      if (state.tableSort.key === key) {
        state.tableSort.direction = state.tableSort.direction === 'asc' ? 'desc' : 'asc';
      } else {
        state.tableSort = { key, direction: 'asc' };
      }
      renderTransactions(state.evaluated);
    });
    th.addEventListener('keydown', event => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        th.click();
      }
    });
  });
  updateSortHeaders();
}

async function boot() {
  const [cards,aliases,rules] = await Promise.all(['cards','merchant_aliases','rules'].map(async name => {
    const response = await fetch('./config/' + name + '.json',{cache:'no-store'});
    if (!response.ok) throw new Error(name);
    return response.json();
  }));
  Object.assign(state,{cards,aliases,rules});
  $('#rulesVersion').textContent = rules.version;
  configure();
  wireUI();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(console.warn);
}

boot().catch(error => {
  console.error(error);
  $('#rulesVersion').textContent = '规则加载失败，请刷新';
});
