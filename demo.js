// GitterNachschub – Beispieldaten (frei erfunden) für den Betrieb ohne Xentral-Token
'use strict';
const SUP=[
 {id:'ros',nm:'Rostwerk Steiner GmbH',k:'RS',c:'#475569',lt:21,mov:1500,ff:4000,mail:'einkauf@rostwerk-steiner.example',ap:'Fr. Huber',tt:92,kanal:'Mail'},
 {id:'dra',nm:'Drahtwerk Leitha',k:'DL',c:'#0f766e',lt:10,mov:800,ff:2500,mail:'verkauf@drahtwerk-leitha.example',ap:'Hr. Novak',tt:97,kanal:'Mail'},
 {id:'zau',nm:'ZaunTec Süd GmbH',k:'ZT',c:'#15803d',lt:14,mov:2000,ff:6000,mail:'order@zauntec-sued.example',ap:'Hr. Gruber',tt:84,kanal:'Portal',lkw:24000},
 {id:'ble',nm:'Bleche & Profile Weber KG',k:'BW',c:'#a16207',lt:7,mov:500,ff:1500,mail:'anfrage@weber-bleche.example',ap:'Fr. Wimmer',tt:95,kanal:'Mail'},
 {id:'bef',nm:'Befestigung Pichler',k:'BP',c:'#7c3aed',lt:5,mov:250,ff:400,mail:'shop@pichler-befestigung.example',ap:'Hr. Pichler',tt:99,kanal:'Mail'}
];
// [Nr, Name, Lieferant, Lief.-Art.-Nr., Einheit, Lager, reserviert, bestellt, VPE, Mindestmenge, Preis, kg/Einheit, Absatz Dez..Nov, Staffel [ab, Preis]]
const RAW=[
 ['100412','Pressrost 30/30 · 1000×500 · verz.','ros','PR-3030-1005','Stk',18,6,0,1,10,58.4,19.5,[22,18,20,26,31,34,30,28,33,36,31,29],[[50,54.9]]],
 ['100413','Pressrost 30/30 · 1000×1000 · verz.','ros','PR-3030-1010','Stk',9,4,0,1,10,104.9,38,[12,10,11,14,17,18,17,15,19,20,16,18],[[30,99.5]]],
 ['100420','Pressrost 33/11 · 1000×600 · verz.','ros','PR-3311-1006','Stk',31,2,0,1,10,71.2,24,[8,7,9,10,12,12,11,10,12,13,11,10],[]],
 ['100431','Stufe 30/30 · 800×240 · R11','ros','ST-3030-0824','Stk',44,10,0,5,20,39.8,9.2,[14,11,13,18,22,24,20,21,23,24,22,19],[[60,37.2]]],
 ['200105','Schweißgitter 50×50×4 · Rolle 1×25 m','dra','SG-5050-4-R','Rolle',6,2,0,1,5,186,62,[6,4,5,9,12,14,13,11,10,9,8,7],[[10,176]]],
 ['200118','Schweißgitter 20×20×2 · Platte 1000×2000','dra','SG-2020-2-P','Stk',52,8,40,10,20,27.9,4.1,[30,26,28,35,40,44,41,38,42,45,40,38],[[100,25.6]]],
 ['200131','Wellengitter 30×30×4 · 1000×2000','dra','WG-3030-4','Stk',14,5,0,5,10,48.6,11.8,[9,8,9,12,15,16,15,13,16,17,14,15],[[40,45.9]]],
 ['200140','Schweißgitter 25×25×3 · 1000×2000','dra','SG-2525-3-P','Stk',60,4,0,10,20,31.5,6.4,[12,10,11,14,16,17,15,14,16,15,14,13],[]],
 ['300210','Doppelstabmatte 6/5/6 · 2500×1230 · RAL 6005','zau','DSM-656-1230-GR','Stk',96,40,0,25,100,34.9,21.6,[60,40,55,140,210,240,230,190,170,150,120,90],[[300,32.4],[600,30.9]]],
 ['300212','Doppelstabmatte 6/5/6 · 2500×1830 · RAL 6005','zau','DSM-656-1830-GR','Stk',58,12,0,25,100,49.5,31.9,[35,24,30,80,120,140,128,110,96,84,70,55],[[300,46.2]]],
 ['300230','Doppelstabmatte 8/6/8 · 2500×1630 · verz.','zau','DSM-868-1630-VZ','Stk',22,6,0,25,50,61.8,36.4,[10,7,9,18,26,30,28,24,22,20,17,14],[]],
 ['300310','Zaunpfosten 60×40 · 1900 · RAL 6005','zau','ZP-6040-1900-GR','Stk',140,60,0,20,100,18.6,5.4,[70,50,62,160,230,260,250,205,190,165,130,100],[[400,17.1]]],
 ['300330','Tor 1-flg. 1000×1230 · RAL 6005','zau','TOR1-1000-1230','Stk',4,1,2,1,1,389,46,[1,1,1,3,4,5,4,4,3,3,2,2],[]],
 ['400050','Lochblech Rv 5-8 · 1000×2000×2 · verz.','ble','LB-RV58-2-VZ','Tafel',12,3,0,1,5,79.4,26,[8,7,8,9,10,10,9,9,11,10,9,10],[[20,74.9]]],
 ['400061','Streckmetall 43-13-3-2 · 1000×2000','ble','SM-4313-32','Tafel',7,1,0,1,5,92.1,24.4,[4,3,4,5,6,6,5,6,6,5,6,5],[]],
 ['400072','Lochblech Qg 10-15 · 1000×2000×1,5 · Alu','ble','LB-QG1015-AL','Tafel',3,0,0,1,3,104.5,7.9,[1,1,2,2,2,3,2,2,3,2,2,2],[]],
 ['500010','Befestigungsklammer DSM · RAL 6005 (100 Stk)','bef','BK-DSM-GR-100','Pack',9,3,0,1,5,38.5,2.1,[6,4,5,12,16,18,17,14,13,11,9,7],[[20,35.9]]],
 ['500022','Rostbefestigung Typ B · verz. (50 Stk)','bef','RB-B-50','Pack',5,1,0,1,3,54,3.4,[3,2,3,4,5,5,4,4,5,5,4,4],[]],
 ['500031','Sechskantschraube M8×25 A2 (200 Stk)','bef','SKS-M825-A2','Pack',14,0,0,1,5,21.8,2.4,[2,2,2,3,3,3,3,3,3,3,3,2],[]]
];

SUP.push({id:'gwm',nm:'Gitterwerk Mähren s.r.o.',k:'GM',lt:28,mov:3000,ff:8000,mail:'export@gitterwerk-maehren.example',ap:'Hr. Dvořák',tt:88,kanal:'Mail',lkw:24000},{id:'sho',nm:'Stahlhandel Ost GmbH',k:'SO',lt:4,mov:300,ff:1200,mail:'verkauf@stahlhandel-ost.example',ap:'Fr. Berger',tt:96,kanal:'Mail'});
// weitere Angebote: [Artikel, Lieferant, Lief.-Art.-Nr., Preis, Mindestmenge, VPE, Staffel]
const ALT=[['100412','gwm','GM-P3030-105',49.9,40,10,[[100,47.5]]],['100413','gwm','GM-P3030-110',92,20,10,[]],['100420','gwm','GM-P3311-106',63.5,20,10,[]],['300210','gwm','GM-DSM656-1230',31.2,200,50,[[500,29.8]]],['300212','gwm','GM-DSM656-1830',44.9,200,50,[]],['200118','sho','SO-SG2020',31.9,1,1,[]],['200105','sho','SO-SG5050R',205,1,1,[]],['200131','sho','SO-WG3030',52.4,1,1,[]],['400050','sho','SO-LB58',84,1,1,[]],['500010','sho','SO-BK-DSM',41,1,1,[]]];
const BIG=[
 {nr:'100412',m:9,q:60,kunde:'Bauträger, Tiefgarage Floridsdorf',au:'AU-26-4471',f:8},
 {nr:'300212',m:10,q:250,kunde:'Gemeinde, Sportplatz-Einzäunung',au:'AU-26-5102',f:11},
 {nr:'200118',m:11,q:120,kunde:'Maschinenbau, Schutzgitter Halle 3',au:'AU-26-5530',f:6},
 {nr:'300310',m:7,q:300,kunde:'Logistikpark, Außenzaun',au:'AU-26-3318',f:9},
 {nr:'400050',m:10,q:14,kunde:'Fassadenbauer, Sonderanfertigung',au:'AU-26-5077',f:4}
];
const GRP=nr=>nr.startsWith('1004')?'Pressroste':nr.startsWith('2001')?'Schweiß- & Wellengitter':nr.startsWith('3002')?'Doppelstabmatten':nr.startsWith('3003')?'Pfosten & Tore':nr.startsWith('400')?'Lochblech & Streckmetall':'Befestigung';

function demoDaten() {
  const raw = JSON.parse(JSON.stringify(RAW));
  for (const b of BIG) raw.find((r) => r[0] === b.nr)[12][b.m] += b.q;
  const artikel = raw.map((r) => ({ pid: r[0], nr: r[0], nm: r[1], grp: GRP(r[0]), eh: r[4], lager: r[5], res: r[6], best: r[7], kg: r[11], hist: r[12], akt: Math.round(r[12][11] * (new Date().getDate() - 1) / 30),
    offers: [{ sup: r[2], snr: r[3], preis: r[10], moq: r[9], vpe: r[8], staf: r[13] }, ...ALT.filter((x) => x[0] === r[0]).map((x) => ({ sup: x[1], snr: x[2], preis: x[3], moq: x[4], vpe: x[5], staf: x[6] }))],
    big: BIG.filter((b) => b.nr === r[0]).map(({ nr, ...b }) => b) }));
  const lieferanten = SUP.map(({ c, ...s }) => s);
  return { artikel, lieferanten, bestellungen: [], schritte: [], hinweise: [] };
}
const DEMO_VG = [
 {id:'AN-1041',art:'anfrage',sup:'dra',st:1,dat:'14.12.2026',pos:[['200131',30],['200105',10]],wert:943.8},
 {id:'BE-2026-0388',art:'bestellung',sup:'dra',st:4,dat:'09.12.2026',pos:[['200118',40]],wert:1116,liefer:'18.12.2026',imLager:1},
 {id:'BE-2026-0381',art:'bestellung',sup:'zau',st:4,dat:'25.11.2026',pos:[['300330',2]],wert:778,liefer:'11.12.2026',ueber:true,imLager:1}
];
module.exports = { demoDaten, DEMO_VG };
