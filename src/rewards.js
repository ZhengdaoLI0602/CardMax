import { monthOf } from './ledger.js';

const inPeriod = (day, rule) => !!rule && day >= rule.start && day <= rule.end;
const validOn = (day, rule, options) => inPeriod(day, rule) && (!rule.registration ||
  (inPeriod(options[rule.registration], rule) && day >= options[rule.registration]));
const validMonth = (day, rule, options) => inPeriod(day, rule) && (!rule.registration ||
  (options[rule.registration] && monthOf(day) >= options[rule.registration]));
const byDeadline = (tx, days) => !tx.posted || Date.parse(tx.posted) - Date.parse(tx.day) <= days * 86400000;
const isHSBC = t => ['hsbc_pulse','hsbc_red'].includes(t.card.id);
const hkNumber = t => t.mainland && t.card.id === 'hsbc_pulse' ? t.amount : t.amountHKD;
const numericMonth = key => +key.slice(0,4) * 12 + +key.slice(5);
const positive = value => Number.isFinite(+value) && +value > 0 ? +value : 0;
// Keep sub-cent precision for points, but remove float noise at thresholds.
const stable = n => Math.round(n * 1e8) / 1e8;
const pct = value => +(value * 100).toFixed(3) + '%';

function canCount(t) {
  return !t.wallet && !t.excluded && t.merchant !== 'OCTOPUS';
}

function guruEligible(t, rule, opt) {
  if (!isHSBC(t) || !canCount(t) || !inPeriod(t.day, rule) || !opt.guruFrom ||
      t.day < opt.guruFrom || (opt.guruUntil && t.day > opt.guruUntil)) return false;
  if (t.currency === 'HKD' || !t.nonLocal || t.online || ['no','0','false','否'].includes(t.guruEligible)) return false;
  return t.physical || ['yes','1','true','是'].includes(t.guruEligible);
}

// GO includes the transactions contributing to the first qualifying window.
// Only one active, user-confirmed tier period is modelled. Never auto-upgrade.
function guruWindow(rows, rule, opt, tier) {
  const eligible = new Set();
  const monthly = new Map();
  let firstMonth = tier && (opt.guruTier !== 'GO' || opt.guruUnlocked) ? 0 : Infinity;
  let rolling = 0;
  for (const t of rows) {
    if (!tier || !guruEligible(t, rule, opt) || t.amountHKD == null) continue;
    eligible.add(t);
    const m = numericMonth(t.month);
    monthly.set(m, (monthly.get(m) || 0) + t.amountHKD);
    if (firstMonth !== Infinity) continue;
    rolling = 0;
    for (let i = 0; i < tier.rollingMonths; i++) rolling += monthly.get(m - i) || 0;
    if (stable(rolling) >= tier.thresholdHKD) firstMonth = m - tier.rollingMonths + 1;
  }
  return { eligible, firstMonth, rolling };
}

function totalsByMonth(rows, r, settings) {
  const totals = new Map();
  for (const t of rows) {
    if (!totals.has(t.month)) totals.set(t.month, { mainland:0, chill:0, mm:0, hkGo:0 });
    if (!canCount(t) || t.amountHKD == null) continue;
    const sum = totals.get(t.month);
    if (isHSBC(t) && t.mainland && validOn(t.day,r.hsbc_pulse.dining,settings)) sum.mainland += hkNumber(t);
    if (t.card.id === 'bochk_chill' && t.physical) sum.chill += t.amountHKD;
    if (t.card.id === 'bochk_go' && !t.nonLocal) sum.hkGo += t.amountHKD;
    if (t.card.id === 'mmpower' && byDeadline(t, r.mmpower.postingDays)) sum.mm += t.amountHKD;
  }
  return totals;
}

// Track cash-equivalent and spending limits in separate units. Every use returns
// only the part that fits, so the base rate still applies across a cap boundary.
function makePools() {
  const byPeriod = new Map();
  const visible = new Map();
  function take(month, id, title, value, cap, options = {}) {
    const { period = month, opening = 0, unit = 'HK$', note = '' } = options;
    const key = id + '/' + period;
    const old = byPeriod.get(key) ?? Math.min(cap, positive(opening));
    const increment = Math.min(Math.max(0, cap - old), Math.max(0, value));
    const used = stable(old + increment);
    byPeriod.set(key, used);
    if (!visible.has(month)) visible.set(month, new Map());
    visible.get(month).set(key, { id, title, used, cap, period, unit, note });
    return increment;
  }
  return { take, visible };
}

function goMerchant(t, rule) {
  if (/boc\s*pay/i.test(t.via) || /自助收[银銀]|self.checkout/i.test(t.raw)) return false;
  if (t.merchant === 'JD') return t.jdEligible;
  if (!rule.merchants.includes(t.merchant)) return false;
  if (['MEITUAN','DIANPING','DIDI'].includes(t.merchant)) {
    return t.mainland && !(t.merchant === 'DIDI' && /出租车|出租車|taxi/i.test(t.raw));
  }
  return !t.nonLocal && (t.merchant === 'KEETA' || !t.online);
}

function goRewards(t, r, o, sum, b) {
  const foreign = t.currency !== 'HKD' && !t.mainland;
  if (foreign) b.charge(r.foreignFeeRate);
  if (!inPeriod(t.day,r)) return b.note('Go 推广期外');
  if (foreign && t.physical && t.nonLocal && t.currency !== 'CNY' && validMonth(t.day,r.fxRebate,o) && byDeadline(t,r.postingDays)) {
    b.reimburse(b.fee,'海外实体手续费回赠');
  }
  if (goMerchant(t,r.designated)) {
    const d = r.designated;
    const band = b.take('goMerchant','Go 指定商户 · 总回赠',b.amount * d.grossRate,d.monthlyRewardCapHKD);
    b.add('Go 指定商户',band * (1 - r.baseRate / d.grossRate));
    return;
  }
  if (t.merchant === 'JD' && !t.jdEligible) b.note('京东港澳自营直绑未确认');
  const promo = r.mobile.find(p => inPeriod(t.day,p));
  const active = validMonth(t.day,promo,o);
  const overseas = t.nonLocal && foreign && t.currency !== 'CNY';
  const mobile = t.mobile && !/google|^boc\s*pay$/i.test(t.via);
  const eligible = mobile && (t.mainland || !t.nonLocal || overseas);
  if (active && byDeadline(t,r.postingDays) && ((eligible && promo[t.region]) || (overseas && promo.period === 'quarter'))) {
    const rate = eligible ? promo[t.region] : r.overseasRate;
    const shared = promo.period === 'quarter';
    b.extra('Go ' + (eligible ? '手机支付' : '海外') + '额外',
      'goMobile', shared ? 'Go 第四季 · 跨地区额外积分等值' : 'Go 手机支付 · 月度额外积分等值',
      rate - r.baseRate, promo.extraCapHKD, shared ? {period:promo.start, opening:o.goOpening, note:'10–12 月共用，含海外 2X'} : {});
  } else if (active && !byDeadline(t,r.postingDays)) {
    b.note('入账超过活动期限');
  } else if (eligible && (!overseas || sum.hkGo >= r.overseasLocalThreshold)) {
    const standard = r.standardMobile;
    const band = b.take('goStandard','Go 常规手机支付 · 积分等值',b.amount * standard.grossRate,standard.monthlyTotalCapHKD);
    b.add('Go 常规手机支付',band * (1 - r.baseRate / standard.grossRate));
  } else if (overseas) b.add('海外 2X',b.amount * (r.overseasRate-r.baseRate));
}

function pulseRewards(t, r, o, b) {
  const macau = t.currency === 'MOP' && (!t.place || t.place === 'MO');
  const year = +t.day.slice(0,4);
  const allocation = Math.min(5,positive(o['world' + year]));
  if (r.world.years.includes(year) && allocation && t.nonLocal && t.currency !== 'HKD') {
    const covered = b.take('world','汇丰赏世界 · 年度签账',t.amountHKD,r.world.annualSpendCapHKD,{period:year});
    b.add('赏世界 ' + allocation + 'X',covered * allocation * r.world.ratePerX);
  }
  if ((!t.mainland && !macau) || !t.mobile || /huawei|boc\s*pay|aeon/i.test(t.via)) return;
  const h2 = r.mobile2026;
  const next = r.mobile2027;
  if (inPeriod(t.day,h2)) {
    const covered = b.take('pulseH2','Pulse 下半年 · 合资格签账',b.amount,h2.periodSpendCap,
      { period:h2.start, opening:o.pulseOpening, note:'7–12 月合并' });
    b.add('Pulse 手机支付',covered * h2.extraRate);
  } else if (validOn(t.day,next,o) && byDeadline(t,next.postingDays)) {
    const increment = b.take('pulseThreshold','Pulse · 月度门槛',b.amount,next.thresholdCNY,{unit:'¥'});
    // The transaction that crosses the threshold is not a subsequent transaction.
    if (increment > 0) b.note('本笔累计门槛，不追溯');
    else b.extra('Pulse 手机支付','pulse2027','Pulse · 月度额外回赠',next.extraRate,next.monthlyRewardCapHKD);
  } else if (inPeriod(t.day,next)) b.note('登记日期或入账期限未满足');
}

function redRewards(t, r, b) {
  if (t.currency !== 'HKD') b.charge(r.foreignFeeRate);
  else if (t.nonLocal) b.charge(r.nonLocalHKDFee);
  if (!inPeriod(t.day,r)) return b.note('Red 推广期外');
  const d = r.designated;
  const country = t.place || ({JPY:'JP', KRW:'KR'})[t.currency] || (!t.nonLocal ? 'HK' : '');
  const designated = d[country]?.includes(t.merchant) ||
    (country === 'KR' && t.merchant === (t.day < d.koreaChange ? 'WOWPASS' : 'OLIVE_YOUNG'));
  if (!designated && !t.online) return;
  const rule = designated ? d : r.online;
  const title = designated ? 'Red 指定商户' : 'Red 网购';
  const covered = b.take(designated ? 'redSpecial' : 'redOnline',title + ' · 入账月签账',b.amount,
    rule.monthlySpendCapHKD,{period:monthOf(t.posted || t.day),note:'以入账月计，缺失时用交易月'});
  b.add(title, covered * (rule.grossRate-r.baseRate));
}

function hsbcExtras(t, r, o, sum, window, tier, b) {
  const d = r.dining;
  if (t.mainland && t.dining && !['MEITUAN','ELEME'].includes(t.merchant) && validOn(t.day,d,o) && stable(sum.mainland) >= d.thresholdHKD) {
    b.extra('内地餐饮','hsbcDining','汇丰 · 内地餐饮额外回赠',d.extraRate,d.monthlyRewardCapHKD);
  }
  if (!window.eligible.has(t)) return;
  if (numericMonth(t.month) < window.firstMonth) return b.note('GO 未计入达标窗口');
  const bonus = b.take('guru','Travel Guru · ' + o.guruTier + ' 会籍回赠',t.amountHKD * tier.extraRate,
    tier.tierCapHKD,{period:o.guruFrom, opening:o.guruUsed, note:'按会籍跨卡合并，实体交易资格以银行为准'});
  b.add('Travel Guru ' + o.guruTier,bonus);
}

function aeonRewards(t, r, o, b) {
  const foreign = t.currency !== 'HKD';
  const crossBorder = t.nonLocal || foreign;
  const store = t.merchant === 'AEON_STORE';
  if (!crossBorder && store) b.base(r.HK.storeBaseRate);
  if (foreign) b.charge(r.foreignFeeRate);
  if (!crossBorder) {
    const local = r.local.find(p => inPeriod(t.day,p));
    if (!validMonth(t.day,local,o)) return b.note('本地活动未确认或已到期');
    const category = store ? '永旺' : t.online ? '' : t.dining ? '餐饮' : t.transport ? '交通' : '';
    if (!category) return;
    const rate = t.mobile ? r.HK.mobileRate : r.HK.physicalRate;
    b.extra('AEON ' + category + (t.mobile ? '手机' : '实体卡'),'aeon' + category,
      'AEON · 本地' + category, rate - (store ? r.HK.storeBaseRate : r.baseRate),r.HK.monthlyExtraCapHKD);
    return;
  }
  if (foreign && t.physical && validMonth(t.day,r.fxRebate,o)) {
    b.reimburse(b.take('aeonFee','AEON · 实体外币手续费回赠',b.fee,r.fxRebate.monthlyCapHKD),'手续费回赠');
  }
  if (!r.travel.some(p => validMonth(t.day,p,o))) return b.note('跨境活动未确认或已到期');
  const nearby = r.foreign.nearby.includes(t.currency) || (!foreign && ['CN','MO','TW'].includes(t.place));
  const label = nearby ? 'AEON 内地及澳台' : 'AEON 其他海外';
  b.extra(label,nearby ? 'aeonNear' : 'aeonOther',label + ' · 额外积分等值',
    r.foreign.grossRate - r.baseRate,nearby ? r.foreign.nearbyCapHKD : r.foreign.otherCapHKD);
}

function chillRewards(t, r, sum, b) {
  if (t.currency !== 'HKD') b.charge(r.foreignFeeRate);
  if (!inPeriod(t.day,r)) return b.note('Chill 推广期外');
  const special = (!t.nonLocal || r.digitalMerchants.includes(t.merchant)) && stable(sum.chill) >= r.physicalThresholdHKD && r.merchants.includes(t.merchant);
  if (!special && !t.online && !(t.nonLocal && t.currency !== 'HKD')) return;
  const rate = special ? r.merchantRate : r.standardRate;
  b.extra(special ? 'Chill 指定商户' : 'Chill 网购或海外','chill','Chill World · 共用额外回赠',
    rate - r.baseRate,r.monthlyExtraCapHKD,{note:'本月实体验证金额 HK$' + sum.chill.toFixed(2)});
}

function moxRewards(t, r, o, b) {
  const premium = o.moxPlus || (t.day >= r.payrollFrom && t.day < r.newCriteriaFrom && o.moxPayroll);
  const miles = o.moxMode === 'miles';
  const exempt = miles && inPeriod(t.day,r.milesWaiver) && (!t.posted || t.posted <= r.milesWaiver.settleBy);
  if (t.nonLocal || t.currency !== 'HKD') {
    if (exempt && t.nonLocal) b.note('里数模式 · 免手续费估算');
    else b.charge(r.foreignFeeRate);
  }
  if (miles) b.miles = b.amount / (premium ? r.plusHKDPerMile : r.hkdPerMile);
  else b.base(t.grocery ? r.groceryRate : premium ? r.plusCashRate : r.cashRate);
}

function mmRewards(t, r, o, sum, b) {
  if (t.currency !== 'HKD') b.charge(r.foreignFeeRate);
  if (!validMonth(t.day,r,o) || !byDeadline(t,r.postingDays) || (!o.mmStudent && stable(sum.mm) < r.thresholdHKD)) return;
  const designated = (r.designated.includes(t.merchant) && (!t.nonLocal || t.online)) ||
    t.online && (r.onlineEntertainment.includes(t.merchant) || /apparel|clothing|服饰|服飾/i.test(t.raw));
  const rate = designated ? r.designatedRate : t.online ? r.onlineRate :
    t.physical && t.nonLocal && t.currency !== 'HKD' ? r.overseasRate : 0;
  if (rate) b.extra('MMPOWER','mm','MMPOWER · 共用额外奖赏',rate - r.baseRate,r.monthlyExtraCapHKD);
}

function entry(tx, amount, pools) {
  const parts = [];
  const remarks = [];
  return {
    amount, parts, fee:0, miles:null,
    note: msg => remarks.push(msg),
    base: rate => { parts[0] = { label:'基本', value:amount * rate }; },
    take: (...args) => pools.take(tx.month,...args),
    charge(rate) { this.fee = amount * rate; },
    reimburse(value, title) {
      this.fee = Math.max(0,this.fee - value);
      if (value > 0) remarks.push(title + ' HK$' + value.toFixed(2));
    },
    add(label,value) {
      if (value > 0) parts.push({label,value});
      else remarks.push(label + ' · 额度用完');
    },
    extra(label,id,title,rate,cap,options) {
      this.add(label,this.take(id,title,this.amount * rate,cap,options));
    },
    finish() {
      const gross = parts.reduce((total,item) => total + item.value,0);
      const net = stable(gross - this.fee);
      const description = parts.map(item => item.label + ' ' + pct(item.value / amount));
      if (this.miles != null) description.push('Asia Miles');
      if (this.fee) remarks.push('手续费 HK$' + this.fee.toFixed(2));
      if (tx.assumed) remarks.push('渠道按默认值');
      if (tx.approximate) remarks.push('人民币按 1:1 估算');
      return {...tx, parts, feeHKD:this.fee, miles:this.miles, grossHKD:gross, rewardHKD:net,
        netRate:this.miles == null ? net / amount : null, label:[...description,...remarks].join(' · ')};
    }
  };
}

export function evaluate(rows, rules, settings = {}) {
  const o = {...rules.profile.settings,...settings};
  const r = rules.cards;
  const pools = makePools();
  const totals = totalsByMonth(rows,r,o);
  const guru = r.hsbc_pulse.travelGuru;
  const tier = ['GO','GING','GURU'].includes(o.guruTier) ? guru[o.guruTier] : null;
  const window = guruWindow(rows,guru,o,tier);
  const evaluated = rows.map(t => {
    const id = t.card.id;
    const rule = r[id];
    const amount = (id === 'bochk_go' || id === 'hsbc_pulse') && t.mainland ? t.amount : t.amountHKD;
    const octopus = id === 'hsbc_red' && t.merchant === 'OCTOPUS' && !t.wallet;
    if (!rule || amount == null || (!canCount(t) && !octopus)) {
      const label = !rule ? '规则未配置' : t.wallet ? '电子钱包 · 不估算活动回赠' :
        !canCount(t) ? '排除交易 · 请核对基本回赠' : '缺少港币等值 · 未计入额度';
      return {...t,parts:[],miles:null,netRate:null,rewardHKD:null,grossHKD:null,feeHKD:null,label};
    }
    const b = entry(t,amount,pools);
    const sum = totals.get(t.month);
    if (rule.baseRate) b.base(rule.baseRate);
    if (octopus) { b.note('八达通 · 仅计基本奖赏'); return b.finish(); }
    switch (id) {
      case 'bochk_go': goRewards(t,rule,o,sum,b); break;
      case 'hsbc_pulse': pulseRewards(t,rule,o,b); break;
      case 'hsbc_red': redRewards(t,rule,b); break;
      case 'aeon_purple': aeonRewards(t,rule,o,b); break;
      case 'bochk_chill': chillRewards(t,rule,sum,b); break;
      case 'mox_credit': moxRewards(t,rule,o,b); break;
      case 'mmpower': mmRewards(t,rule,o,sum,b); break;
    }
    if (isHSBC(t)) hsbcExtras(t,r.hsbc_pulse,o,sum,window,tier,b);
    return b.finish();
  });
  return { evaluated, pools:pools.visible, totals, guru:window, options:o };
}
