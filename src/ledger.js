// Parse the first iCost sheet without storing any of its rows.
const clean = value => String(value ?? '').trim().replace(/\s+/g, ' ');
export const monthOf = day => day.slice(0, 7);
const pad = number => String(number).padStart(2, '0');

function isoDay(value) {
  if (value instanceof Date && Number.isFinite(+value)) {
    return [value.getFullYear(), pad(value.getMonth() + 1), pad(value.getDate())].join('-');
  }
  if (typeof value === 'number' && value > 0 && value < 100000) {
    return new Date(Date.UTC(1899, 11, 30) + Math.floor(value) * 86400000).toISOString().slice(0, 10);
  }
  const parts = clean(value).match(/^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})/);
  if (!parts) return '';
  const day = [parts[1], pad(parts[2]), pad(parts[3])].join('-');
  const time = Date.parse(day);
  return Number.isFinite(time) && new Date(time).toISOString().startsWith(day) ? day : '';
}

function timeOf(value) {
  if (value instanceof Date) return value.getHours() * 3600 + value.getMinutes() * 60 + value.getSeconds();
  if (typeof value === 'number') return Math.round((value % 1) * 86400);
  const m = clean(value).match(/[T ](\d{1,2}):(\d{2})(?::(\d{2}))?/);
  return m ? +m[1] * 3600 + +m[2] * 60 + +(m[3] || 0) : 0;
}

function makeMatcher(aliases) {
  const terms = Object.entries(aliases).flatMap(([merchant, patterns]) =>
    patterns.map(pattern => {
      const text = pattern.replace(/[.*+?^$\x7b\x7d()|[\]\\]/g, '\\$&');
      // Short Latin names such as GU must not match inside another merchant's name.
      return { merchant, length: pattern.length, re: new RegExp(
        /^[a-z0-9]+$/i.test(pattern) ? '(?:^|[^a-z0-9])' + text + '(?:$|[^a-z0-9])' : text, 'i') };
    })).sort((a, b) => b.length - a.length);
  return name => terms.find(term => term.re.test(name))?.merchant || name || 'UNKNOWN';
}

const knownOnline = new Set(['AGODA','CHINA_EASTERN','EXPEDIA','JD','PINDUODUO','TAOBAO','MEITUAN','DIANPING','ELEME',
  'APPLE_MEDIA','GOOGLE_PLAY','DISNEY_PLUS','NETFLIX','SPOTIFY','YOUTUBE','HBO_MAX','HK_TICKETS']);
const knownForeign = new Set(['AGODA','CHINA_EASTERN','EXPEDIA','MEITUAN','JD','PINDUODUO','HEMA','SAMS_CLUB','WALMART']);

function paymentInfo(get, card, merchant, raw, region, profile) {
  const supplied = clean(get('Channel','Payment Channel','支付渠道','支付方式'));
  const mode = get('Store Type','场景','交易场景');
  const wallet = /alipay|wechat\s*pay|微信支付|支付宝|支付寶|电子钱包|電子錢包|paypal/i.test(supplied + ' ' + raw);
  const online = mode ? /online|網上|线上|線上|网购|网上/i.test(mode)
    : knownOnline.has(merchant) || /online|delivery|外卖|外賣|网购|网上|互联网|網購|網上/i.test(raw + ' ' + supplied);
  const defaultChannel = profile.defaultChannels[card.id]?.[region] || '';
  const via = supplied || (/apple\s*pay|云闪付|雲閃付|bo[cC]\s*pay\+?|google\s*pay|samsung\s*pay|huawei\s*pay|\bQR\b/i.exec(raw)?.[0]) || defaultChannel;
  const mobile = !wallet && /apple[_ ]?pay|google[_ ]?pay|huawei[_ ]?pay|samsung[_ ]?pay|mobile|手机|手機|云闪付|雲閃付|unionpay.qr|二维码|二維碼|QR|boc\s*pay|reward\+/i.test(via);
  const physical = !online && !wallet && (mode ? /physical|offline|实体|實體|线下|線下/i.test(mode)
    : mobile || /physical|card|实体|實體|刷卡|sales/i.test(via) || /restaurant|dining|supermarket|餐[飲饮]|堂食|门店|實體|实体|超市|百货|百貨/i.test(raw));
  return { wallet, online, physical, mobile, via, assumed: !supplied && via === defaultChannel && !!via && !wallet };
}

export function parseRows(rows, { cards, aliases, rules }) {
  const profile = rules.profile;
  const ledgers = new Set(profile.ledgers.map(name => name.toLowerCase()));
  const normalize = makeMatcher(aliases);
  const parsed = [];
  for (const [index, row] of rows.entries()) {
    const values = new Map(Object.entries(row).map(([key, value]) => [clean(key).toLowerCase(), value]));
    const get = (...names) => names.map(name => values.get(name.toLowerCase())).find(v => clean(v)) ?? '';
    const account = clean(get('Account 1','账户1','Account'));
    const card = cards[account];
    const ledger = clean(get('Ledger','账本'));
    const signed = Number(get('Amount','金额'));
    const date = get('Date','日期');
    const day = isoDay(date);
    const currency = clean(get('Currency','币种')).toUpperCase();
    if (!day || !currency || !card?.enabled || !ledgers.has(ledger.toLowerCase()) ||
        clean(get('Type','类型')).toLowerCase() !== 'expense' || !Number.isFinite(signed) || signed >= 0) continue;
    const region = profile.regionByCurrency[currency] || profile.regionByCurrency['*'];
    const originalMerchant = clean(get('Merchant','商户','Remark','备注'));
    const merchant = normalize(originalMerchant);
    const raw = [originalMerchant, get('Remark','备注'), get('First-Level Category','一级分类'),
      get('Second-Level Category','二级分类')].join(' ');
    const amount = -signed;
    const converted = Math.abs(Number(get('HKD Amount','Amount HKD','港币等值','港幣等值')));
    const amountHKD = currency === 'HKD' ? amount : converted > 0 && Number.isFinite(converted) ? converted
      : currency === 'CNY' ? amount : null;
    const location = clean(get('Merchant Country','商户地区','Country Code')).toUpperCase();
    const place = ({HKG:'HK',CHN:'CN',MAC:'MO',TWN:'TW',JPN:'JP',KOR:'KR','中国内地':'CN',
      '内地':'CN','香港':'HK','澳门':'MO','台湾':'TW','日本':'JP','韩国':'KR'})[location] || location;
    const nonLocal = place ? place !== 'HK' : currency !== 'HKD' || knownForeign.has(merchant)
      || /china|chn|beijing|shanghai|shenzhen|japan|tokyo|osaka|australia|perth|singapore|taiwan|macau/i.test(get('Address','地址'));
    const info = paymentInfo(get, card, merchant, raw, region, profile);
    const posted = isoDay(get('Posted Date','Posting Date','入账日期','入賬日期'));
    const excluded = /充值|增值|top.?up|转账|轉賬|繳費|缴费|bill payment|保费|保費|保险|insurance|交稅|交税/i.test(raw);
    parsed.push({
      day, posted, time: timeOf(date), month: monthOf(day), sourceIndex: index + 2,
      ledger, account, card, currency, region, place, nonLocal, amount, amountHKD,
      approximate: currency === 'CNY' && !converted, originalMerchant, merchant, raw, ...info, excluded,
      mainland: currency === 'CNY' && (!place || place === 'CN'),
      dining: /restaurant|dining|餐[飲饮]|正餐|美食|快餐|烧烤|火锅|食肆|堂食/i.test(raw)
        && !/delivery|外卖|外賣|宴会|宴會|酒店餐|会所|會所/i.test(raw),
      transport: merchant === 'MTR' || /transport|traffic|taxi|uber|metro|rail|\bbus\b|tram|ferry|交通|出行|港铁|地铁|巴士|公交|的士|出租车|高铁|隧道|电车|渡轮|港鐵/i.test(raw),
      grocery: /supermarket|grocery|超市|杂货|雜貨/i.test(raw) || ['WELLCOME','MARKET_PLACE','PARKNSHOP'].includes(merchant),
      jdEligible: /^(yes|true|1|是)$/i.test(clean(get('JD Eligible','京东港澳自营直绑'))),
      guruEligible: clean(get('Guru Eligible','旅人合资格')).toLowerCase()
    });
  }
  return parsed.sort((a,b) => a.day.localeCompare(b.day) || a.time - b.time || a.sourceIndex - b.sourceIndex);
}
