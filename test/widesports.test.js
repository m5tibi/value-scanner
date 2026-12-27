import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig, WIDE_LEAGUES } from '../src/config.js';
import { countryFor } from '../src/tippmix/feed.js';

test('széles lefedés: alapból a bővített ligalista, WIDE_SPORTS felülírja, üres = kikapcsolva', () => {
  const cfg = loadConfig({});
  assert.ok(cfg.wideSports.includes('soccer_england_league1'));
  assert.ok(cfg.wideSports.includes('soccer_italy_serie_b'));
  assert.equal(cfg.discoverTop, 35);
  assert.deepEqual(loadConfig({ WIDE_SPORTS: 'soccer_japan_j_league' }).wideSports, ['soccer_japan_j_league']);
  assert.deepEqual(loadConfig({ WIDE_SPORTS: '' }).wideSports, []);
});

test('minden széles ligához van TippmixPro-ország (különben nincs TMP-összevetés)', () => {
  for (const k of WIDE_LEAGUES.split(',')) assert.ok(countryFor(k)?.name, `nincs ország: ${k}`);
});
