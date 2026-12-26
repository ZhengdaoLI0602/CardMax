import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {parseRows} from '../src/ledger.js';
import {evaluate} from '../src/rewards.js';

const config = name => JSON.parse(readFileSync(new URL('../config/' + name + '.json',import.meta.url)));
const cards = config('cards'), aliases = config('merchant_aliases'), rules = config('rules');
const accounts = Object.fromEntries(Object.entries(cards).map(([k,v]) => [v.id,k]));
const [go,pulse,red,aeon,chill,mox,mm] = ['bochk_go','hsbc_pulse','hsbc_red','aeon_purple','bochk_chill','mox_credit','mmpower'];
const tx = (id,amount,opts={}) => ({
  Date:'2026-12-01',Ledger:rules.profile.ledgers[0],Type:'Expense','Account 1':accounts[id],
  Amount:-amount,Currency:'CNY',Remark:'Test store',...opts
});
const run = (data,opts={},list=cards) => evaluate(parseRows(data,{rules,aliases,cards:list}),rules,opts);
const amounts = (...args) => run(...args).evaluated.map(t => t.rewardHKD == null ? null : +t.rewardHKD.toFixed(4));
const shop = {'Store Type':'physical'};
const hk = {Currency:'HKD'};
const dining = {'First-Level Category':'Restaurant'};
const q4 = {goQ4:'2026-10'};
const guru = {guruTier:'GO',guruFrom:'2026-07-01'};

test('account whitelist, ledgers, dates and safe alias matching',()=>{
  assert.equal(accounts[aeon],'AEON 5772');
  const row = tx(aeon,300,{Ledger:rules.profile.ledgers[1],Date:'2026/08/03 12:01',Remark:'Guitar Centre'});
  const entries = run([row,{...row,Ledger:'unrelated'},{...row,Amount:50},{...row,Type:'Transfer'},
    {...row,'Account 1':'unknown'},{...row,Date:'2026-02-29'}]).evaluated;
  assert.equal(entries.length,1);
  assert.equal(entries[0].merchant,'Guitar Centre');
  assert.equal(entries[0].month,'2026-08');
  assert.equal(entries[0].rewardHKD,15);
});

test('Go Q3 resets by month, Q4 shares one pool across currencies, ledgers and months',()=>{
  const data = [tx(go,2000,{Date:'2026-08-01'}),tx(go,2000,{Date:'2026-09-01'}),
    tx(go,3000,{Date:'2026-10-08'}),tx(go,1000,{...hk,Date:'2026-11-10',Ledger:rules.profile.ledgers[1]}),
    tx(go,1000),tx(go,300,{Date:'2027-01-01'})];
  assert.deepEqual(amounts(data.reverse(),q4),[108,108,240,40,40,1.2]);
  assert.equal(run(data,q4).pools.get('2026-12').get('goMobile/2026-10-01').used,300);
  assert.deepEqual(amounts([tx(go,100)],{...q4,goOpening:299}),[1.4]);
});

test('Go merchant priority, JD constraints, wallet exclusion and registration',()=>{
  const data = [tx(go,2000,{Remark:'美团'}),tx(go,100,{Remark:'大众点评'}),
    tx(go,100,{Remark:'京东'}),tx(go,100,{Remark:'京东','JD Eligible':'yes'}),
    tx(go,100,{Channel:'WeChat Pay'}),tx(go,100,{Channel:'physical'})];
  assert.deepEqual(amounts(data,q4),[100,0.4,8,0.4,null,0.4]);
  assert.deepEqual(amounts([tx(go,100),tx(go,100,{Remark:'美团'})]),[1.2,5]);
  assert.deepEqual(amounts([tx(go,100,{Date:'2026-10-01'})],{goQ4:'2026-11'}),[1.2]);
});

test('Go foreign fee rebate is independent, not for online, and overseas 2X shares Q4 cap',()=>{
  const jp = {Currency:'JPY','HKD Amount':100,...shop};
  const data = [tx(go,2000,{...jp,Channel:'Apple Pay'}),tx(go,2000,jp),tx(go,2000,{...jp,'Store Type':'online'})];
  assert.deepEqual(amounts(data,{...q4,goFx:'2026-10'}),[4,0.8,-0.2]);
  assert.deepEqual(amounts(data,{...q4,goFx:'2026-10',goOpening:296}),[4,0.8,-0.6]);
});

test('HSBC dining shares threshold and cap across Red and Pulse and excludes prior transactions',()=>{
  const rows = [tx(pulse,400,dining),tx(red,800),tx(pulse,3000,dining),tx(red,100,dining)];
  assert.deepEqual(amounts(rows),[21.6,-12.4,140,-1.55]);
  assert.deepEqual(amounts(rows,{diningFrom:'2026-12-02'}),[9.6,-12.4,72,-1.55]);
  assert.deepEqual(amounts([tx(pulse,100,dining),tx(red,1100,{Channel:'Alipay'})]),[2.4,null]);
});

test('Pulse H2 2026 period cap and optional world allocation',()=>{
  assert.deepEqual(amounts([tx(pulse,79950,{Date:'2026-07-20'}),tx(pulse,100)]),[1918.8,1.4]);
  assert.deepEqual(amounts([tx(pulse,100)],{world2026:5}),[4.4]);
  assert.deepEqual(amounts([tx(pulse,100)],{pulseOpening:79999}),[0.42]);
  assert.deepEqual(amounts([tx(pulse,100,{Channel:'physical'})]),[0.4]);
});

test('2027 Pulse registration, crossing transaction, cap, posting deadline, monthly reset',()=>{
  const rows = ['01-01','01-02','01-03','01-04','01-05','02-01','02-02'].map((d,i) =>
    tx(pulse,[4000,2800,400,5000,1000,3000,500][i],{Date:'2027-'+d,...dining}));
  const opt = {pulse2027:'2027-01-02',...guru,guruUnlocked:true};
  assert.deepEqual(amounts(rows,opt),[16,11.2,1.6,120,4,12,15]);
  rows[6]['Posted Date'] = '2027-02-17';
  assert.deepEqual(amounts(rows.slice(-2),opt),[12,2]);
  assert.deepEqual(amounts(rows.slice(-2)),[12,2]);
});

test('Travel Guru rolling three calendar months, contributing transactions and exclusions',()=>{
  const rows = [tx(pulse,500,{Date:'2026-08-31'}),tx(pulse,3000,{Date:'2026-10-31'}),
    tx(pulse,3000,{Date:'2026-11-30'}),tx(red,2000,shop),tx(pulse,100),
    tx(pulse,100,{'Store Type':'online'}),tx(pulse,100,{Channel:'Alipay'}),
    tx(red,100,{...hk,...shop}),tx(pulse,100,{Date:'2027-01-01'})];
  assert.deepEqual(amounts(rows,guru),[12,162,162,29,5.4,2.4,null,0.4,0.4]);
  assert.deepEqual(amounts(rows.slice(0,3),guru),[12,72,72]);
  assert.deepEqual(amounts([tx(pulse,100)],{...guru,guruUnlocked:true}),[5.4]);
  assert.deepEqual(amounts([tx(pulse,100)],{guruTier:'GURU'}),[2.4]);
});

test('Travel Guru caps, validity and separate additive components',()=>{
  const opt = {...guru,guruTier:'GURU',guruUsed:2198,guruUntil:'2026-12-02'};
  assert.deepEqual(amounts([tx(pulse,100),tx(pulse,100)],opt),[4.4,2.4]);
  assert.deepEqual(amounts([tx(pulse,100,{Date:'2026-12-03'})],opt),[2.4]);
  assert.deepEqual(amounts([tx(pulse,100)],{...guru,guruTier:'GING'}),[6.4]);
  assert.deepEqual(amounts([tx(pulse,1200,dining)],{...guru,guruTier:'GURU'}),[136.8]);
});

test('AEON re-registration, shared near-market limit and separate physical fee reimbursement',()=>{
  const rows = [tx(aeon,100,{Date:'2026-10-31'}),tx(aeon,100,{Date:'2026-11-01'}),
    tx(aeon,2000,shop),tx(aeon,5000,{Currency:'TWD','HKD Amount':100,...shop}),
    tx(aeon,30,{Currency:'USD','HKD Amount':100,'Store Type':'online'}),tx(aeon,100,{Date:'2027-01-01'})];
  assert.deepEqual(amounts(rows,{aeonTravel:'2026-12',aeonFx:'2026-12'}),[5,-0.6,108,0.4,5,-0.6]);
});

test('AEON three separate local pools and expiry',()=>{
  const opts = {aeonLocal:'2026-09'};
  const rows = [tx(aeon,2000,{...hk,...dining}),tx(aeon,100,{...hk,Remark:'MTR'}),
    tx(aeon,100,{...hk,Remark:'AEON Stores'}),tx(aeon,100,{...hk,Remark:'MTR',Channel:'physical'}),
    tx(aeon,100,{...hk,...dining,Date:'2027-02-28'}),tx(aeon,100,{...hk,...dining,Date:'2027-03-01'})];
  assert.deepEqual(amounts(rows,opts),[108,6,6,2,6,0.4]);
  assert.deepEqual(amounts(rows.slice(0,1)),[8]);
});

test('Red designated and online buckets, posting dates, net cross-border fees',()=>{
  const rows = [tx(red,1300,{...hk,Remark:'Bakehouse'}),tx(red,10000,{...hk,Remark:'Online'}),
    tx(red,100,{...hk,Remark:'Online'}),tx(red,100,{...hk,Remark:'Online','Posting Date':'2027-01-02'}),
    tx(red,100,{...hk,Remark:'Agoda'}),tx(red,100,{...hk,Remark:'Online',Date:'2027-01-02'})];
  assert.deepEqual(amounts(rows),[100.2,400,0.4,4,-0.6,0.4]);
});

test('Chill merchant threshold applied retrospectively and extra cap shared with online',()=>{
  const rows = [tx(chill,1000,{...hk,...shop,Remark:'IKEA'}),tx(chill,500,{...hk,...shop}),tx(chill,2000,{...hk,Remark:'Online'})];
  assert.deepEqual(amounts(rows),[100,2,62]);
  assert.deepEqual(amounts(rows.slice(0,1)),[4]);
  assert.deepEqual(amounts([tx(chill,100,shop)]),[3.05]);
});

test('Mox cash and miles never stack, payroll changes in September and FX waiver expires',()=>{
  const data = [tx(mox,100,{Date:'2026-08-31'}),tx(mox,100),tx(mox,100,{Date:'2027-01-01'})];
  const entries = run(data,{moxPayroll:true}).evaluated;
  assert.deepEqual(entries.map(t => t.miles),[20,10,10]);
  assert.deepEqual(entries.map(t => t.feeHKD),[0,0,1.95]);
  assert.deepEqual(amounts([tx(mox,100,hk),tx(mox,100,{...hk,Remark:'Wellcome'})],{moxMode:'cash'}),[1,3]);
  assert.deepEqual(amounts([tx(mox,100,hk)],{moxMode:'cash',moxPlus:true}),[2]);
});

test('MMPOWER is disabled unless mapped, student waiver does not replace registration',()=>{
  const data = [tx(mm,1000,{...hk,Remark:'Taobao'}),tx(mm,1000,{...hk,Remark:'Online'})];
  const enabled = {...cards,MMPOWER:{...cards.MMPOWER,enabled:true}};
  assert.deepEqual(amounts(data),[]);
  assert.deepEqual(amounts(data,{},enabled),[4,4]);
  assert.deepEqual(amounts(data,{mmFrom:'2026-04',mmStudent:false},enabled),[4,4]);
  assert.deepEqual(amounts(data,{mmFrom:'2026-04'},enabled),[80,50]);
});

test('missing HKD amount does not consume a pool or invent FX',()=>{
  assert.deepEqual(amounts([tx(go,5000,{Currency:'JPY',Channel:'Apple Pay'}),tx(go,100)],q4),[null,8]);
});

test('online delivery cannot inherit Travel Guru from a default mobile channel',()=>{
  const opt = {...guru,guruTier:'GURU'};
  const rows = [tx(pulse,1200,{...dining,Remark:'Meituan Beijing'}),tx(pulse,100,{...shop,'Guru Eligible':'no'}),
    tx(red,100,{...hk,Remark:'Octopus top up'})];
  assert.deepEqual(amounts(rows,opt),[28.8,2.4,0.4]);
});

test('MOP and TWD join CNY for AEON, while the fee rebate has its own monthly cap',()=>{
  const rows = [tx(aeon,2000,shop),tx(aeon,1000,{...shop,Currency:'MOP','HKD Amount':1000}),
    tx(aeon,10000,{...shop,Currency:'USD','HKD Amount':10000})];
  assert.deepEqual(amounts(rows,{aeonTravel:'2026-11',aeonFx:'2026-11'}),[108,4,210]);
});

test('Chill digital merchant overlaps with online without double counting',()=>{
  const rows = [tx(chill,1500,{...hk,...shop}),tx(chill,10,{Currency:'USD','HKD Amount':100,Remark:'Netflix'})];
  assert.deepEqual(amounts(rows),[6,8.05]);
});

test('Go drops late postings and Pulse omits the 2027 bonus before registration',()=>{
  const goRow = tx(go,100,{'Posted Date':'2026-12-09'});
  assert.deepEqual(amounts([goRow],q4),[0.4]);
  const rows = [tx(pulse,3000,{Date:'2027-02-01'}),tx(pulse,100,{Date:'2027-02-02'})];
  assert.deepEqual(amounts(rows,{pulse2027:'2027-02-02'}),[12,0.4]);
});
