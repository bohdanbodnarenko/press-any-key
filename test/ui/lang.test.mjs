// The page's language for a device, the choosing: node --test test/ui/lang.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { STR, deviceLang, hasLang } from '../../src/strings.js';

test('the first of the reader\'s languages that the page speaks wins, in the reader\'s own order', () => {
  assert.equal(deviceLang(['uk-UA', 'en-US']), 'uk');
  assert.equal(deviceLang(['en-US', 'uk-UA']), 'en');
  assert.equal(deviceLang(['pl-PL', 'uk-UA', 'en-US']), 'uk');
  assert.equal(deviceLang(['pl-PL', 'en-GB', 'uk-UA']), 'en');
  assert.equal(deviceLang(['de', 'fr', 'uk']), 'uk');
});

test('a tag is read whatever its case, region or script', () => {
  for (const tag of ['uk', 'UK', 'uk-UA', 'uk-ua', 'uk_UA', 'uk-Cyrl-UA']) assert.equal(deviceLang([tag]), 'uk', tag);
  for (const tag of ['en', 'en-GB', 'en-UA', 'EN-us', 'en_AU']) assert.equal(deviceLang([tag]), 'en', tag);
});

test('English when the page speaks none of the reader\'s languages, or the device names none', () => {
  for (const tags of [['de-DE'], ['pl', 'fr-FR'], [], undefined, null, [undefined], [''], ['ukr'], ['english']]) assert.equal(deviceLang(tags), 'en', JSON.stringify(tags));
});

test('only the page\'s own languages are languages', () => {
  assert.deepEqual(Object.keys(STR).sort(), ['en', 'uk']);
  for (const id of Object.keys(STR)) assert.equal(hasLang(id), true, id);
  for (const id of ['de', '', null, undefined, 'constructor', '__proto__', 'toString', 'EN']) assert.equal(hasLang(id), false, String(id));
});
