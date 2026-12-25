import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyScan, makeCode, parseCode, parseManual, parseVideoInput, parseYouTubeUrl } from '../../public/js/core/codes.js';

const ID = 'F3bF-iNHxxE';

test('Kartencodes', () => {
  assert.equal(makeCode('M01', 7), 'MIX1-M01-0007');
  assert.deepEqual(parseCode(' mix1-m01-0007 '), { code: 'MIX1-M01-0007', edition: 'M01', number: 7 });
  for (const bad of ['MIX1-M01-0000', 'MIX1-M01-7', 'MIX2-M01-0007', 'MIX1-M01-00077', 'xMIX1-M01-0007', '', null]) assert.equal(parseCode(bad), null, String(bad));
});

test('Handeingabe kennt alte Kurznummern 01 bis 12 und Schreibweisen', () => {
  for (let i = 1; i <= 12; i++) assert.equal(parseManual(String(i).padStart(2, '0'), 'M01').code, makeCode('M01', i));
  for (const t of ['7', '07', '0007', 'M01-0007', 'm01 7', 'M01–7', 'MIX1-M01-0007']) assert.equal(parseManual(t, 'M01')?.code, 'MIX1-M01-0007', t);
  for (const t of ['', '0', 'abc', '12345', '7a', '-7']) assert.equal(parseManual(t, 'M01'), null, t);
});

test('übliche YouTube-Links werden erkannt', () => {
  const ok = {
    [`https://www.youtube.com/watch?v=${ID}`]: 0, [`https://youtube.com/watch?v=${ID}&list=PLx`]: 0, [`https://music.youtube.com/watch?v=${ID}&si=abc`]: 0,
    [`https://youtu.be/${ID}`]: 0, [`https://youtu.be/${ID}?t=42`]: 42, [`https://www.youtube.com/watch?v=${ID}&t=1m30s`]: 90,
    [`https://www.youtube.com/watch?t=95s&v=${ID}`]: 95, [`https://www.youtube.com/watch?v=${ID}&start=12`]: 12, [`https://www.youtube.com/watch?v=${ID}&t=1h2m3s`]: 3723, [`HTTPS://WWW.YOUTUBE.COM/watch?v=${ID}`]: 0,
  };
  for (const [url, start] of Object.entries(ok)) assert.deepEqual(parseYouTubeUrl(url), { videoId: ID, start }, url);
});

test('fremde und manipulierte Adressen werden abgelehnt', () => {
  for (const url of [
    `http://www.youtube.com/watch?v=${ID}`, `https://www.youtube.com.evil.example/watch?v=${ID}`, `https://evil.example/https://www.youtube.com/watch?v=${ID}`,
    `https://notyoutube.com/watch?v=${ID}`, `https://www.youtube.com@evil.example/watch?v=${ID}`, `https://user:pw@www.youtube.com/watch?v=${ID}`,
    `https://www.youtube.com:8443/watch?v=${ID}`, `https://www.youtube.com/redirect?q=https://evil.example&v=${ID}`, `https://www.youtube.com/watch?v=${ID}&v=xAgv1mAyxr8`,
    'https://www.youtube.com/watch?v=kurz', `https://www.youtube.com/watch?v=${ID}x`, 'https://www.youtube.com/watch', `https://youtu.be/${ID}/x`, `javascript:alert(1)//youtu.be/${ID}`,
    `https:\\\\www.youtube.com\\watch?v=${ID}`, `https://www.youtube.com/watch?v=${ID} https://evil.example`, `//www.youtube.com/watch?v=${ID}`, ID, '',
  ]) assert.equal(parseYouTubeUrl(url), null, url);
});

test('Einordnung gescannter Texte', () => {
  const kind = (t) => classifyScan(t).kind;
  assert.equal(kind('MIX1-M01-0001'), 'karte');
  assert.equal(kind('MIX1-TEST-0001'), 'test');
  assert.equal(kind(`https://youtu.be/${ID}`), 'youtube');
  assert.equal(kind('https://example.com/x'), 'fremdeAdresse');
  assert.equal(kind('www.example.com'), 'fremdeAdresse');
  assert.equal(kind('tel:+49123'), 'fremdeAdresse');
  assert.equal(kind('www.hitstergame.com/de/00123'), 'hitster');
  assert.equal(kind('https://hitstergame.com.evil.example/de/1'), 'fremdeAdresse');
  assert.equal(kind('Hallo'), 'unbekannt');
});

test('Eingabe in der Verwaltung: Link oder ID', () => {
  assert.deepEqual(parseVideoInput(ID), { videoId: ID, start: 0 });
  assert.equal(parseVideoInput('https://example.com'), null);
});
